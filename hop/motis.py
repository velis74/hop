"""Async client of the MOTIS API (stops, stop search, departures, trips, journey planning)."""

import asyncio
import json
import re
import time
import weakref

from collections import OrderedDict
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta, UTC
from pathlib import Path
from typing import Any

import httpx

from fastapi_viewsets.exceptions import DfViewSetError
from fastapi_viewsets.response_classes import error_entry

ERROR_NAMESPACE = "hop"

JsonObject = dict[str, Any]

DATA_SOURCES: JsonObject = json.loads((Path(__file__).parent / "data_sources.json").read_text(encoding="utf-8"))
"""Timetable and real-time data sources (generated from `motis/feeds.json` by `scripts/motis_feeds.py docs`)."""


def _link(text: str, url: str | None) -> str:
    return f"[{text}]({url})" if url else text


def _data_attribution(sources: list[JsonObject]) -> str:
    """
    One Markdown list item per licence, naming the attribution of every source under it and the kind of data the
    licence covers (timetable, real-time or both).
    """
    by_licence: dict[str, tuple[JsonObject, list[str], set[bool]]] = {}
    for source in sources:
        _, names, kinds = by_licence.setdefault(source["licence"]["id"], (source["licence"], [], set()))
        kinds.update(label["real_time"] for label in source["names"])
        for item in source["attribution"]:
            text = _link(item["text"], item.get("url"))
            if text not in names:
                names.append(text)
    data = {frozenset({False}): "Timetable data", frozenset({True}): "Real-time data"}
    return "\n".join(
        f"- {data.get(frozenset(kinds), 'Timetable and real-time data')} under "
        f"{_link(licence['name'], licence['url'])}: {'; '.join(names)}"
        for licence, names, kinds in by_licence.values()
    )


DATA_ATTRIBUTION = _data_attribution(DATA_SOURCES["sources"])
"""The sources of the timetable and real-time data grouped by licence, a Markdown list."""

ESTIMATED_DELAY_DATASETS = frozenset(DATA_SOURCES["estimated_delays"])
"""Dataset tags whose real-time delays are predictions from vehicle positions, not the operator's data."""

DATASET_ORDER: dict[str, int] = {tag: index for index, tag in enumerate(DATA_SOURCES["datasets"])}
"""Position of each dataset tag of the manifest, without the timetable year."""


def stop_dataset(stop_id: str) -> str:
    """The dataset tag of a MOTIS stop or trip id: the part before the first `_` (`ijpp_1122811` -> `ijpp`)."""
    return stop_id.partition("_")[0]


def dataset_rank(stop_id: str) -> tuple[int, int]:
    """
    Sort key of the id's dataset: its position in the manifest, datasets not in the manifest after all listed ones,
    then the later timetable year first (`at-rail-2028` before `at-rail-2027`), whose ids stay valid longer.
    """
    dataset, year = re.fullmatch(r"(.*?)(?:-(\d{4}))?", stop_dataset(stop_id), re.DOTALL).groups()
    return DATASET_ORDER.get(dataset, len(DATASET_ORDER)), -int(year or 0)


MAP_ATTRIBUTION = (
    "- Streets and walking routes: © OpenStreetMap contributors, "
    "[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)"
)
"""The source of the street network and its licence, a Markdown list item."""

DATA_NOTICE = (
    "**Using the data.** hop! combines the data of the sources below and converts it into its own form, so the answers "
    "are changed from the original data. The data comes without a warranty of any kind; the data providers accept no "
    "liability for it. Whoever passes the data on must meet the terms of each source's licence.\n\n"
    "The licence of the Austrian data (Mobilitätsverbünde Österreich OG) requires whoever passes it on, also in "
    "changed form, to credit the source, link the licence, keep the notice about liability, say that the data was "
    "changed and bind the recipients to the same terms. The data must not be used to sell tickets nor, except for "
    "statistics, research and development and other scientific purposes, after its period of validity."
)
"""How the data differs from the original and what its licences require of whoever passes it on, in Markdown."""


def attribution_section(*items: str) -> str:
    """The Markdown section "Data sources and licences" with the lists `items`."""
    return "**Data sources and licences**\n\n" + "\n".join(items)


class MotisUnavailableError(DfViewSetError):
    """MOTIS did not answer, or answered with an error the request cannot be served from."""

    def __init__(self, reason: str):
        super().__init__(
            502, "The timetable service is unavailable", f"{ERROR_NAMESPACE}.timetable_unavailable", {"reason": reason}
        )


MOTIS_UNAVAILABLE_RESPONSE = error_entry(
    502,
    "The timetable service did not answer: `hop.timetable_unavailable`.",
    MotisUnavailableError("ConnectError"),
)


class MotisNotFoundError(Exception):
    """MOTIS answered that the stop or trip it was asked about does not exist (404, or 400 for a malformed trip id)."""


def motis_time(moment: datetime) -> str:
    """`moment` in the form MOTIS parses: UTC, whole seconds, `Z` (fractional seconds make MOTIS ignore it)."""
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


MAX_DIRECT_WALK_SECONDS = 3600
"""Longest walking-only connection a plan answers (`maxDirectTime`)."""

MIN_STOP_TIMES_WINDOW_SECONDS = 15 * 60
"""Shortest piece `stop_times` splits a window into when MOTIS refuses it for too many datapoints."""

STOP_TIMES_PIECE_CONCURRENCY = 2
"""Most pieces of one split stop times window requested from MOTIS at a time."""


def _stop_time_moment(stop_time: JsonObject) -> datetime:
    place = stop_time.get("place") or {}
    for key in ("departure", "scheduledDeparture", "arrival", "scheduledArrival"):
        if place.get(key):
            return datetime.fromisoformat(place[key])
    return datetime.min.replace(tzinfo=UTC)


def _stop_time_identity(stop_time: JsonObject) -> tuple[Any, ...]:
    place = stop_time.get("place") or {}
    return stop_time.get("tripId"), place.get("stopId"), place.get("scheduledDeparture"), place.get("scheduledArrival")


def merge_stop_times(*answers: JsonObject) -> JsonObject:
    """
    The first MOTIS stop times answer with the stop times of all `answers` in time order; a stop time of the same trip
    at the same stop and time is kept once (adjacent windows may both answer it).
    """
    merged: dict[tuple[Any, ...], JsonObject] = {}
    for answer in answers:
        for stop_time in answer.get("stopTimes", []):
            merged.setdefault(_stop_time_identity(stop_time), stop_time)
    return {**answers[0], "stopTimes": sorted(merged.values(), key=_stop_time_moment)}


class MotisTooManyDatapointsError(Exception):
    """MOTIS refused the request because its answer would hold more datapoints than MOTIS allows (422)."""


def _is_too_many_datapoints(response: httpx.Response) -> bool:
    if response.status_code != 422:
        return False
    try:
        error = response.json().get("error")
    except (ValueError, AttributeError):
        return False
    return isinstance(error, str) and "datapoints is not allowed" in error


class MotisClient:
    """Reads the MOTIS API at `base_url`; every failure to get an answer raises `MotisUnavailableError`."""

    def __init__(self, base_url: str, *, timeout: float = 10.0, transport: httpx.AsyncBaseTransport | None = None):
        self._http = httpx.AsyncClient(base_url=base_url, timeout=timeout, transport=transport)

    async def aclose(self) -> None:
        await self._http.aclose()

    async def _get(
        self, path: str, params: dict[str, Any], *, not_found: tuple[int, ...] = (), too_many_datapoints: bool = False
    ) -> Any:
        """
        GET `path`; a status in `not_found` raises `MotisNotFoundError`, MOTIS's 422 for more than its datapoint
        limit `MotisTooManyDatapointsError` when `too_many_datapoints`, any other error `MotisUnavailableError`.
        """
        try:
            response = await self._http.get(path, params=params)
        except httpx.HTTPError as error:
            raise MotisUnavailableError(type(error).__name__) from error
        if response.status_code in not_found:
            raise MotisNotFoundError(response.text)
        if too_many_datapoints and _is_too_many_datapoints(response):
            raise MotisTooManyDatapointsError(response.text)
        if response.is_error:
            raise MotisUnavailableError(f"http_{response.status_code}")
        try:
            return response.json()
        except ValueError as error:
            raise MotisUnavailableError("invalid_json") from error

    async def stops_in_box(self, lat_min: float, lon_min: float, lat_max: float, lon_max: float) -> list[JsonObject]:
        """Stops inside the bounding box (MOTIS `Place` objects)."""
        return await self._get("/api/v6/map/stops", {"min": f"{lat_min},{lon_min}", "max": f"{lat_max},{lon_max}"})

    async def geocode_stops(self, text: str, num_results: int) -> list[JsonObject]:
        """Stops whose name matches `text` (MOTIS `Match` objects, best first; may repeat a stop)."""
        return await self._get("/api/v1/geocode", {"text": text, "type": "STOP", "numResults": num_results})

    async def geocode(
        self, text: str, num_results: int, *, bias: tuple[float, float] | None = None, bias_weight: float = 1
    ) -> list[JsonObject]:
        """
        Stops, addresses and OSM places whose name matches `text` (MOTIS `Match` objects, best first; may repeat a
        match). `bias` is a `(lat, lon)` the order favours, by `bias_weight` (`placeBias`).
        """
        params: dict[str, Any] = {"text": text, "numResults": num_results}
        if bias is not None:
            params["place"] = f"{bias[0]},{bias[1]}"
            params["placeBias"] = bias_weight
        return await self._get("/api/v1/geocode", params)

    async def reverse_geocode(
        self, lat: float, lon: float, num_results: int, *, match_type: str | None = None
    ) -> list[JsonObject]:
        """
        Matches nearest to the position (MOTIS `Match` objects), of `match_type` (`STOP`, `ADDRESS`, `PLACE`) or of
        every type when it is None.
        """
        params: dict[str, Any] = {"place": f"{lat},{lon}", "numResults": num_results}
        if match_type is not None:
            params["type"] = match_type
        return await self._get("/api/v1/reverse-geocode", params)

    async def stop(self, stop_id: str) -> JsonObject:
        """
        The stop `stop_id` (`place`, a MOTIS `Place`) and the routes serving it (`routes`). Raises
        `MotisNotFoundError` for an unknown stop: MOTIS answers 404 for an unknown timetable prefix and 400 for an
        unknown stop of a known timetable.
        """
        return await self._get("/api/v6/stop", {"stopId": stop_id}, not_found=(400, 404))

    async def stop_times(self, stop_id: str, start: datetime, window_seconds: int) -> JsonObject:
        """
        Departures from `start` on, with each trip's later stops (`nextStops`). MOTIS answers the stop times of
        `stop_id`, of its child stops and of its equivalents: stops with a similar name and the stops of the same
        station in other datasets; `place.stopId` of each stop time is the stop the vehicle departs from. MOTIS
        returns at least one departure, which may lie beyond the window. When the window holds more stop times than
        MOTIS answers (422), its two halves are read instead, each split again down to `MIN_STOP_TIMES_WINDOW_SECONDS`,
        and merged by `merge_stop_times`; a refused shortest piece raises `MotisUnavailableError`. Raises
        `MotisNotFoundError` for an unknown stop.
        """
        semaphore = asyncio.Semaphore(STOP_TIMES_PIECE_CONCURRENCY)

        async def piece(piece_start: datetime, seconds: int) -> JsonObject:
            try:
                async with semaphore:
                    return await self._get(
                        "/api/v6/stoptimes",
                        {
                            "stopId": stop_id,
                            "time": motis_time(piece_start),
                            "window": seconds,
                            "n": 1,
                            "fetchStops": "true",
                            "withAlerts": "false",
                        },
                        not_found=(404,),
                        too_many_datapoints=True,
                    )
            except MotisTooManyDatapointsError:
                if seconds <= MIN_STOP_TIMES_WINDOW_SECONDS:
                    raise MotisUnavailableError("http_422") from None
            first = max(seconds // 2, MIN_STOP_TIMES_WINDOW_SECONDS)
            halves = await asyncio.gather(
                piece(piece_start, first), piece(piece_start + timedelta(seconds=first), seconds - first)
            )
            return merge_stop_times(*halves)

        return await piece(start, window_seconds)

    async def trip(self, trip_id: str) -> JsonObject:
        """
        The trip as an itinerary (`legs[]` with `from`, `intermediateStops`, `to`) without the paths. Raises
        `MotisNotFoundError` for an unknown trip and for a malformed trip id (MOTIS answers 400 to it).
        """
        return await self._get("/api/v6/trip", {"tripId": trip_id, "detailedLegs": "false"}, not_found=(400, 404))

    async def trip_details(self, trip_id: str) -> JsonObject:
        """
        The trip as an itinerary with each leg's path (`legGeometry`). Raises `MotisNotFoundError` for an unknown trip
        and for a malformed trip id (MOTIS answers 400 to it).
        """
        return await self._get("/api/v6/trip", {"tripId": trip_id}, not_found=(400, 404))

    async def plan(
        self,
        from_place: str,
        to_place: str,
        *,
        at: datetime | None = None,
        arrive_by: bool = False,
        page_cursor: str | None = None,
        max_transfers: int | None = None,
    ) -> JsonObject:
        """
        Itineraries from `from_place` to `to_place` (a stop id or `lat,lon`). `at` is the departure, or the latest
        arrival when `arrive_by`; MOTIS takes the current time when it is None. `page_cursor` is a
        `previousPageCursor` or `nextPageCursor` of an earlier answer. `max_transfers` limits the transfers of every
        itinerary; MOTIS's own limit applies when it is None. The walking-only connection up to
        `MAX_DIRECT_WALK_SECONDS` is answered in `direct`. Raises `MotisNotFoundError` for an unknown stop.
        """
        params: dict[str, Any] = {
            "fromPlace": from_place,
            "toPlace": to_place,
            "arriveBy": str(arrive_by).lower(),
            "directModes": "WALK",
            "maxDirectTime": MAX_DIRECT_WALK_SECONDS,
        }
        if at is not None:
            params["time"] = motis_time(at)
        if page_cursor:
            params["pageCursor"] = page_cursor
        if max_transfers is not None:
            params["maxTransfers"] = max_transfers
        return await self._get("/api/v5/plan", params, not_found=(404,))


_clients: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, MotisClient]" = weakref.WeakKeyDictionary()


def get_motis() -> MotisClient:
    """The client for `settings.MOTIS_URL`, one per event loop."""
    from django.conf import settings

    loop = asyncio.get_running_loop()
    client = _clients.get(loop)
    if client is None:
        client = _clients[loop] = MotisClient(settings.MOTIS_URL)
    return client


class TtlCache:
    """In-memory cache of awaited values with a lifetime and a size bound (oldest entries evicted first)."""

    def __init__(self, ttl_seconds: float, max_entries: int, clock: Callable[[], float] = time.monotonic):
        self.ttl_seconds = ttl_seconds
        self.max_entries = max_entries
        self._clock = clock
        self._entries: OrderedDict[str, tuple[float, Any]] = OrderedDict()

    async def get_or_load(self, key: str, load: Callable[[], Awaitable[Any]]) -> Any:
        now = self._clock()
        entry = self._entries.get(key)
        if entry is not None and entry[0] > now:
            return entry[1]
        value = await load()
        self._entries[key] = (now + self.ttl_seconds, value)
        self._entries.move_to_end(key)
        while len(self._entries) > self.max_entries:
            self._entries.popitem(last=False)
        return value
