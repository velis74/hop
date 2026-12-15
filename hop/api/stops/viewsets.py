"""Stop search (`/stops`), one stop (`/stops/{id}`) and nearby stops (`/stops/nearby`), read from MOTIS."""

import asyncio
import math

from typing import Any

from fastapi_viewsets.context import Context
from fastapi_viewsets.decorators import ViewSetRouter
from fastapi_viewsets.endpoint_docs import endpoint_docs
from fastapi_viewsets.list_query import ListQuery
from fastapi_viewsets.mixins import ListMixin
from fastapi_viewsets.response_classes import error_entry
from pydantic import BaseModel, Field

from hop.api.departures.mapping import place_modes, stop_zone, TransportMode
from hop.api.departures.viewsets import StopNotFoundError
from hop.api.stops.directions import (
    DIRECTION_WINDOW_SECONDS,
    MIN_DIRECTION_DEPARTURES,
    MIN_DIRECTION_SHARE,
    NEXT_STOPS_COUNTED,
    stop_directions,
)
from hop.api.stops.linking import distance_m, LINK_DISTANCE_M, linked_groups, METRES_PER_DEGREE_LAT
from hop.api.stops.matching import matches_word_prefixes
from hop.motis import (
    get_motis,
    JsonObject,
    MOTIS_UNAVAILABLE_RESPONSE,
    MotisClient,
    MotisNotFoundError,
    MotisUnavailableError,
    TtlCache,
)

NEARBY_LIMIT = 10
SEARCH_LIMIT = 20
# Candidates asked from MOTIS's fuzzy search before the word-prefix match narrows them to SEARCH_LIMIT.
SEARCH_CANDIDATES = 100
LINKED_STOPS_TTL_SECONDS = 300
LINKED_STOPS_MAX_ENTRIES = 5000
ONE_STOP_PER_STATION = "A station published by several timetables is listed once."
DIRECTION_RULE = (
    f"the next stop (among the first {NEXT_STOPS_COUNTED} stops of its departures in the next "
    f"{DIRECTION_WINDOW_SECONDS // 3600} hours) whose share of the stop's departures leads the stops of the same name "
    f"in this result the most, when it is at least {MIN_DIRECTION_SHARE:.0%} of at least {MIN_DIRECTION_DEPARTURES} "
    "departures; on a near tie the one further along the trip; null otherwise. It depends on the stops in the result "
    "and on the time of day"
)
STOP_NOT_FOUND_RESPONSE = error_entry(
    404,
    "The timetable has no stop with the id (`detail_params.stop_id`): `hop.stop_not_found`.",
    StopNotFoundError("ijpp_0"),
)


class Stop(BaseModel):
    """A public transport stop."""

    id: str = Field(description="Stop id, prefixed with its dataset (`ijpp_1122804`).")
    name: str = Field(description="Name of the stop as the timetable publishes it.")
    lat: float = Field(description="Latitude (WGS 84).")
    lon: float = Field(description="Longitude (WGS 84).")
    modes: list[TransportMode] = Field(
        description="Kinds of vehicle that serve the stop, in the order rail, bus, tram, other; empty when unknown."
    )
    time_zone: str = Field(
        description=(
            "IANA time zone of the stop (`Europe/Ljubljana`), in which times at the stop are local time; `UTC` when "
            "the timetable names no known zone."
        )
    )


class NearbyStop(Stop):
    """A stop near the requested position."""

    distance_m: int = Field(description="Distance from the requested position in metres.")
    direction: str | None = Field(
        description=(
            "For a stop whose name another stop of the result shares (the two sides of a road): "
            f"{DIRECTION_RULE}. Null for a stop with a unique name in the result and when the timetable service does "
            "not answer in time."
        )
    )


class NearbyStopsFilter(BaseModel):
    lat: float = Field(ge=-90, le=90, description="Latitude of the position (WGS 84).")
    lon: float = Field(ge=-180, le=180, description="Longitude of the position (WGS 84).")
    radius_m: int = Field(1000, ge=1, le=5000, description="Search radius in metres.")


class StopSearchFilter(BaseModel):
    q: str = Field(
        min_length=2,
        description=(
            "Search text. Every word of it must be the start of a word of the stop's name, ignoring case and "
            "accents (`lj zel` finds `Ljubljana Železna`)."
        ),
    )


def bounding_box(lat: float, lon: float, radius_m: float) -> tuple[float, float, float, float]:
    """`(lat_min, lon_min, lat_max, lon_max)` of a box that contains the circle of `radius_m` around the position."""
    d_lat = radius_m / METRES_PER_DEGREE_LAT
    d_lon = radius_m / (METRES_PER_DEGREE_LAT * max(math.cos(math.radians(lat)), 0.01))
    return max(lat - d_lat, -90.0), max(lon - d_lon, -180.0), min(lat + d_lat, 90.0), min(lon + d_lon, 180.0)


def group_modes(group: list[JsonObject]) -> list[TransportMode]:
    """Kinds of vehicle that serve any stop of the group."""
    return place_modes([mode for place in group for mode in place.get("modes") or []])


def nearby_stops(places: list[JsonObject], lat: float, lon: float, radius_m: int) -> list[NearbyStop]:
    """
    MOTIS map stops within `radius_m` of the position, one per station (`linked_groups`), nearest first, at most
    `NEARBY_LIMIT`.
    """
    stops: list[NearbyStop] = []
    for group in linked_groups(places):
        place = group[0]
        distance = distance_m(lat, lon, place["lat"], place["lon"])
        if distance <= radius_m:
            stops.append(
                NearbyStop(
                    id=place["stopId"],
                    name=place["name"],
                    lat=place["lat"],
                    lon=place["lon"],
                    modes=group_modes(group),
                    time_zone=stop_zone(place.get("tz")).key,
                    distance_m=round(distance),
                    direction=None,
                )
            )
    return sorted(stops, key=lambda stop: stop.distance_m)[:NEARBY_LIMIT]


def matching_stops(matches: list[JsonObject], query: str) -> list[Stop]:
    """MOTIS geocode matches whose name matches `query` word by word, in MOTIS's order, each stop once."""
    stops: dict[str, Stop] = {}
    for match in matches:
        stop_id = match.get("id")
        if match.get("type") != "STOP" or not stop_id or stop_id in stops:
            continue
        if matches_word_prefixes(match["name"], query):
            stops[stop_id] = Stop(
                id=stop_id,
                name=match["name"],
                lat=match["lat"],
                lon=match["lon"],
                modes=place_modes(match.get("modes")),
                time_zone=stop_zone(match.get("tz")).key,
            )
    return list(stops.values())[:SEARCH_LIMIT]


def place_stop(place: JsonObject) -> Stop:
    """The stop of a MOTIS `Place`."""
    return Stop(
        id=place["stopId"],
        name=place["name"],
        lat=place["lat"],
        lon=place["lon"],
        modes=place_modes(place.get("modes")),
        time_zone=stop_zone(place.get("tz")).key,
    )


def station_stop(stop: Stop, places: list[JsonObject]) -> Stop:
    """
    The stop of `stop`'s station among the MOTIS map stops around it (`linked_groups`): the stop of the dataset that
    comes first in the manifest, with the kinds of vehicle of the whole station and `stop`'s time zone (map stops
    name another zone of the same offset).
    """
    found = {"stopId": stop.id, "lat": stop.lat, "lon": stop.lon}
    group = next(group for group in linked_groups([found, *places]) if any(p["stopId"] == stop.id for p in group))
    found_modes = set(stop.modes) | set(group_modes(group))
    modes = [mode for mode in TransportMode if mode in found_modes]
    kept = group[0]
    if kept is found:
        return stop.model_copy(update={"modes": modes})
    return stop.model_copy(
        update={"id": kept["stopId"], "name": kept["name"], "lat": kept["lat"], "lon": kept["lon"], "modes": modes}
    )


linked_stops_cache = TtlCache(LINKED_STOPS_TTL_SECONDS, LINKED_STOPS_MAX_ENTRIES)
"""MOTIS map stops within `LINK_DISTANCE_M` of a stop, by stop id."""


async def resolve_station_stop(motis: MotisClient, stop: Stop) -> Stop:
    """`station_stop` of `stop`; `stop` itself when MOTIS does not answer its surroundings."""
    try:
        places = await linked_stops_cache.get_or_load(
            stop.id, lambda: motis.stops_in_box(*bounding_box(stop.lat, stop.lon, LINK_DISTANCE_M))
        )
    except MotisUnavailableError:
        return stop
    return station_stop(stop, places)


async def station_stops(motis: MotisClient, stops: list[Stop]) -> list[Stop]:
    """Every stop replaced by `station_stop`, each stop once; a stop whose surroundings MOTIS does not answer stays."""
    unique: dict[str, Stop] = {}
    for stop in await asyncio.gather(*(resolve_station_stop(motis, stop) for stop in stops)):
        unique.setdefault(stop.id, stop)
    return list(unique.values())


@endpoint_docs(
    {
        "list_items": {
            "summary": "Stops near a position",
            "description": (
                f"Stops within `radius_m` of the position, nearest first, at most {NEARBY_LIMIT}. "
                f"{ONE_STOP_PER_STATION} Stops of the same name are told apart by `direction`: {DIRECTION_RULE}."
            ),
            "response_description": "The stops, nearest first.",
            "parameters": {"sort": "Ordering; nearest first when omitted."},
            "responses": MOTIS_UNAVAILABLE_RESPONSE,
        }
    }
)
class NearbyStopsViewSet(ListMixin[NearbyStop, NearbyStopsFilter]):
    """Stops near a position."""

    async def get_list(self, context: Context, query: ListQuery) -> Any:
        fltr: NearbyStopsFilter = query.fltr
        motis = get_motis()
        places = await motis.stops_in_box(*bounding_box(fltr.lat, fltr.lon, fltr.radius_m))
        records = nearby_stops(places, fltr.lat, fltr.lon, fltr.radius_m)
        directions = await stop_directions(motis, [(stop.id, stop.name) for stop in records])
        records = [stop.model_copy(update={"direction": directions[stop.id]}) for stop in records]
        records = await self.apply_sort(context, query, records)
        return await self.apply_pagination(context, query, records)


@endpoint_docs(
    {
        "retrieve": {
            "summary": "One stop",
            "description": (
                "The stop with the id, as `/stops`, `/stops/nearby`, departures and journey legs name it. `modes` "
                "lists the kinds of vehicle of its whole station (stops of other timetables within "
                f"{LINK_DISTANCE_M} m). Public: no login needed."
            ),
            "response_description": "The stop.",
            "parameters": {"pk": "Stop id, prefixed with its dataset (`ijpp_1122804`)."},
            "responses": MOTIS_UNAVAILABLE_RESPONSE,
        },
        "list_items": {
            "summary": "Search stops by name",
            "description": (
                f"Stops whose name matches `q`, best match first, at most {SEARCH_LIMIT}. Used to choose a stop or "
                f"a destination. {ONE_STOP_PER_STATION}"
            ),
            "response_description": "The matching stops, best match first.",
            "parameters": {"sort": "Ordering; best match first when omitted."},
            "responses": MOTIS_UNAVAILABLE_RESPONSE,
        },
    }
)
class StopsViewSet(ListMixin[Stop, StopSearchFilter]):
    """Public transport stops: search by name, one stop by id and stops near a position."""

    __router = ViewSetRouter()
    __router.sub_viewset("nearby", NearbyStopsViewSet)

    async def get_list(self, context: Context, query: ListQuery) -> Any:
        fltr: StopSearchFilter = query.fltr
        motis = get_motis()
        matches = await motis.geocode_stops(fltr.q, SEARCH_CANDIDATES)
        records = await station_stops(motis, matching_stops(matches, fltr.q))
        records = await self.apply_sort(context, query, records)
        return await self.apply_pagination(context, query, records)

    # Own route instead of `RetrieveMixin`: a 404 the route declares replaces the mixin's
    # `fastapi-viewsets.not_found`, which this endpoint never answers.
    @__router.get("{pk}", responses=STOP_NOT_FOUND_RESPONSE)
    async def retrieve(self, pk: str) -> Stop:
        motis = get_motis()
        try:
            found = place_stop((await motis.stop(pk))["place"])
        except MotisNotFoundError:
            raise StopNotFoundError(pk) from None
        station = await resolve_station_stop(motis, found)
        return found.model_copy(update={"modes": station.modes})
