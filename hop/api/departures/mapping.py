"""Departures from stops, mapped from MOTIS stop times."""

import asyncio

from datetime import datetime, timedelta, UTC
from enum import StrEnum
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, Field

from hop.api.operators.mapping import Operator, operator_from
from hop.api.stops.matching import matches_word_prefixes, words
from hop.motis import ESTIMATED_DELAY_DATASETS, JsonObject, MotisClient, MotisNotFoundError, stop_dataset, TtlCache

# Trip stop lists change only with real-time cancellations of single stops; a short lifetime keeps them current.
TRIP_STOPS_TTL_SECONDS = 300
TRIP_STOPS_MAX_ENTRIES = 5000
TRIP_FETCH_CONCURRENCY = 8

_RAIL_MODES = {
    "RAIL",
    "HIGHSPEED_RAIL",
    "LONG_DISTANCE",
    "NIGHT_RAIL",
    "REGIONAL_FAST_RAIL",
    "REGIONAL_RAIL",
    "SUBURBAN",
}
_BUS_MODES = {"BUS", "COACH"}


class TransportMode(StrEnum):
    """Kind of vehicle."""

    RAIL = "rail"
    BUS = "bus"
    TRAM = "tram"
    OTHER = "other"


class DelaySource(StrEnum):
    """Where a delay comes from: the operator's real-time data, riders' shared positions, or an estimate."""

    OFFICIAL = "official"
    RIDERS = "riders"
    ESTIMATE = "estimate"


def delay_source(delay: int | None, trip_id: str | None) -> DelaySource | None:
    """
    Source of a real-time delay of the trip `trip_id` (`20261127_08:56_ijpp_465929`, the dataset tag third): an
    estimate for the datasets whose real-time feed predicts delays from vehicle positions, else the operator's data;
    None without a delay. A trip merged from several datasets is labelled by the dataset of its trip id.
    """
    if delay is None:
        return None
    parts = (trip_id or "").split("_", 3)
    dataset = parts[2] if len(parts) > 2 else ""
    return DelaySource.ESTIMATE if dataset in ESTIMATED_DELAY_DATASETS else DelaySource.OFFICIAL


class Departure(BaseModel):
    """One departure of a vehicle from a stop."""

    stop_id: str = Field(
        description=(
            "Id of the stop the vehicle departs from: the requested stop, one of its child stops (a platform), or a "
            "stop of the same station in another dataset."
        )
    )
    stop_name: str = Field(description="Name of that stop.")
    trip_id: str = Field(description="Trip id; contains the service date, so it is valid for that day only.")
    mode: TransportMode = Field(description="Kind of vehicle.")
    line: str = Field(description="Line or train name and number as the operator shows it (`EC 214`, `LPV 2415`).")
    headsign: str = Field(description="Destination shown on the vehicle.")
    operator: Operator | None = Field(description="Operator that runs the trip; null when the timetable names none.")
    scheduled_departure: datetime = Field(description="Departure time in the timetable, in the stop's time zone.")
    expected_departure: datetime | None = Field(
        description="Departure time expected from real-time data, in the stop's time zone; null without real-time data."
    )
    time_zone: str = Field(
        description=(
            "IANA time zone of the stop (`Europe/Ljubljana`), in which the times are local transport time; `UTC` when "
            "the timetable names no known zone."
        )
    )
    delay_minutes: int | None = Field(
        description="Expected minus scheduled departure in whole minutes (negative when early); null when unknown."
    )
    delay_source: DelaySource | None = Field(description="Source of `delay_minutes`; null when it is null.")
    platform: str | None = Field(description="Platform or track; null when the timetable publishes none.")
    next_stops: list[str] = Field(description="Names of the later stops where passengers may alight, in order.")
    cancelled: bool = Field(
        description=(
            "Whether the departure does not take place: the ride is cancelled, or it no longer calls at the stop. "
            "Always false unless `include_cancelled` is true."
        )
    )


def transport_mode(route_type: int | None, motis_mode: str | None) -> TransportMode:
    """Kind of vehicle from the GTFS route type (basic or extended), else from the MOTIS mode."""
    if route_type is not None:
        if route_type == 2 or 100 <= route_type < 200:
            return TransportMode.RAIL
        if route_type in (3, 11) or 200 <= route_type < 300 or 700 <= route_type < 900:
            return TransportMode.BUS
        if route_type == 0 or 900 <= route_type < 1000:
            return TransportMode.TRAM
        return TransportMode.OTHER
    if motis_mode in _RAIL_MODES:
        return TransportMode.RAIL
    if motis_mode in _BUS_MODES:
        return TransportMode.BUS
    if motis_mode == "TRAM":
        return TransportMode.TRAM
    return TransportMode.OTHER


def place_modes(motis_modes: list[str] | None) -> list[TransportMode]:
    """Kinds of vehicle of the MOTIS modes of a place, each once, in the order of `TransportMode`; [] when unknown."""
    found = {transport_mode(None, motis_mode) for motis_mode in motis_modes or []}
    return [mode for mode in TransportMode if mode in found]


def stop_zone(name: str | None) -> ZoneInfo:
    """The time zone named by a MOTIS place (`tz`); UTC when it is missing or unknown."""
    try:
        return ZoneInfo(name) if name else ZoneInfo("UTC")
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


def _time(value: str | None, zone: ZoneInfo) -> datetime | None:
    return datetime.fromisoformat(value).astimezone(zone) if value else None


def _alights(place: JsonObject) -> bool:
    return place.get("dropoffType") != "NOT_ALLOWED" and not place.get("cancelled", False)


def stop_names(places: list[JsonObject]) -> list[str]:
    """Names of the places where passengers may alight."""
    return [place["name"] for place in places if _alights(place)]


def trip_stops(trip: JsonObject) -> list[JsonObject]:
    """Every stop of a MOTIS trip itinerary in order: each leg's `from`, `intermediateStops` and `to`, once."""
    stops: list[JsonObject] = []
    for leg in trip.get("legs", []):
        for place in (leg["from"], *leg.get("intermediateStops", []), leg["to"]):
            last = stops[-1] if stops else None
            if last is None or last.get("stopId") != place.get("stopId"):
                stops.append(place)
    return stops


def stops_after(stops: list[JsonObject], stop_id: str, scheduled_departure: str | None) -> list[JsonObject]:
    """
    The stops after the visit of `stop_id` that departs at `scheduled_departure` (a trip may call at a stop twice);
    after the first visit when no visit departs then, and none when the trip does not call at `stop_id`.
    """
    visits = [index for index, place in enumerate(stops) if place.get("stopId") == stop_id]
    if not visits:
        return []
    timed = [index for index in visits if stops[index].get("scheduledDeparture") == scheduled_departure]
    return stops[(timed or visits)[0] + 1 :]


def departs_from(stop_time: JsonObject, stop_id: str) -> bool:
    """
    Whether the MOTIS stop time belongs to the departures of `stop_id`: it departs from `stop_id`, from one of its
    child stops, or from a stop of another dataset (MOTIS links the stops of one station across datasets). Stop times
    of other stops of the dataset of `stop_id` (the other side of the road) do not.
    """
    place = stop_time.get("place") or {}
    departs_stop = place.get("stopId") or ""
    return stop_id in (departs_stop, place.get("parentId")) or stop_dataset(departs_stop) != stop_dataset(stop_id)


def departure_from(stop_time: JsonObject, next_stops: list[str]) -> Departure | None:
    """The departure of a MOTIS stop time from its place; None for one without a departure time."""
    place = stop_time["place"]
    cancelled = bool(stop_time.get("cancelled") or stop_time.get("tripCancelled") or place.get("cancelled"))
    zone = stop_zone(place.get("tz"))
    scheduled = _time(place.get("scheduledDeparture"), zone)
    if scheduled is None:
        return None
    expected = _time(place.get("departure"), zone) if stop_time.get("realTime") else None
    delay = round((expected - scheduled).total_seconds() / 60) if expected else None
    return Departure(
        stop_id=place.get("stopId") or "",
        stop_name=place.get("name") or "",
        trip_id=stop_time["tripId"],
        mode=transport_mode(stop_time.get("routeType"), stop_time.get("mode")),
        line=stop_time.get("displayName") or stop_time.get("routeShortName") or stop_time.get("tripShortName") or "",
        headsign=stop_time.get("headsign") or (stop_time.get("tripTo") or {}).get("name") or "",
        operator=operator_from(stop_time),
        scheduled_departure=scheduled,
        expected_departure=expected,
        time_zone=zone.key,
        delay_minutes=delay,
        delay_source=delay_source(delay, stop_time.get("tripId")),
        platform=place.get("track") or place.get("scheduledTrack") or None,
        next_stops=next_stops,
        cancelled=cancelled,
    )


def departure_time(departure: Departure) -> datetime:
    """The expected departure, else the scheduled one; the scheduled one of a cancelled departure."""
    if departure.cancelled:
        return departure.scheduled_departure
    return departure.expected_departure or departure.scheduled_departure


def _compact(text: str) -> str:
    return "".join(text.split()).casefold()


def is_line(departure: Departure, line: str) -> bool:
    """
    Whether the departure's line is `line`, ignoring case and spaces; a `line` of digits only also matches the last
    word of the departure's line.
    """
    wanted = _compact(line)
    if _compact(departure.line) == wanted:
        return True
    last_words = departure.line.split()[-1:]
    return wanted.isdecimal() and last_words == [wanted]


def calls_at(departure: Departure, destination: str) -> bool:
    """Whether a later stop of the departure matches `destination` word by word, ignoring case and accents."""
    return any(matches_word_prefixes(name, destination) for name in departure.next_stops)


class TripStops:
    """Stop lists of trips read from MOTIS, cached for `TRIP_STOPS_TTL_SECONDS`."""

    def __init__(self, cache: TtlCache | None = None):
        self.cache = cache or TtlCache(TRIP_STOPS_TTL_SECONDS, TRIP_STOPS_MAX_ENTRIES)

    async def of(self, motis: MotisClient, trip_id: str) -> list[JsonObject]:
        async def load() -> list[JsonObject]:
            try:
                return trip_stops(await motis.trip(trip_id))
            except MotisNotFoundError:
                return []

        return await self.cache.get_or_load(trip_id, load)


trip_stops_cache = TripStops()


async def later_stops(motis: MotisClient, stop_times: list[JsonObject], trips: TripStops) -> list[list[str]]:
    """
    Names of the later stops of every stop time: from its `nextStops`, or, when MOTIS left them out, from the trip's
    stop list.
    """
    semaphore = asyncio.Semaphore(TRIP_FETCH_CONCURRENCY)

    async def names(stop_time: JsonObject) -> list[str]:
        if stop_time.get("nextStops") is not None:
            return stop_names(stop_time["nextStops"])
        async with semaphore:
            stops = await trips.of(motis, stop_time["tripId"])
        place = stop_time["place"]
        return stop_names(stops_after(stops, place.get("stopId"), place.get("scheduledDeparture")))

    return list(await asyncio.gather(*(names(stop_time) for stop_time in stop_times)))


async def departures(
    motis: MotisClient,
    stop_id: str,
    *,
    destination: str | None,
    window_minutes: int,
    start: datetime | None = None,
    line: str | None = None,
    include_cancelled: bool = False,
    trips: TripStops = trip_stops_cache,
) -> list[Departure]:
    """
    Departures from `stop_id`, its child stops and the stops of the same station in other datasets whose
    `departure_time` lies from `start` (now when None) to `window_minutes` later, in order of departure; optionally
    only those of `line`, those calling at `destination` later, and with the cancelled ones. A blank `line` or
    `destination` does not filter. Each stop time MOTIS answers is kept or dropped by its own stop, as `departs_from`
    decides. Raises `MotisNotFoundError` for an unknown stop.
    """
    start = start or datetime.now(UTC)
    line = line if line and line.strip() else None
    response: dict[str, Any] = await motis.stop_times(stop_id, start, window_minutes * 60)
    end = start + timedelta(minutes=window_minutes)
    kept: list[tuple[JsonObject, Departure]] = []
    for stop_time in response.get("stopTimes", []):
        if not departs_from(stop_time, stop_id):
            continue
        departure = departure_from(stop_time, [])
        if departure is None or not start <= departure_time(departure) <= end:
            continue
        if (departure.cancelled and not include_cancelled) or (line and not is_line(departure, line)):
            continue
        kept.append((stop_time, departure))
    names = await later_stops(motis, [stop_time for stop_time, _ in kept], trips)
    found = [
        departure.model_copy(update={"next_stops": next_stops})
        for (_, departure), next_stops in zip(kept, names, strict=True)
    ]
    if destination and words(destination):
        found = [departure for departure in found if calls_at(departure, destination)]
    return sorted(found, key=departure_order)


def departure_order(departure: Departure) -> tuple[datetime, datetime]:
    """Sort key: expected (else scheduled) departure, then scheduled departure."""
    return departure_time(departure), departure.scheduled_departure


class UnknownStopError(Exception):
    """MOTIS does not know the stop `stop_id`."""

    def __init__(self, stop_id: str):
        super().__init__(stop_id)
        self.stop_id = stop_id


async def departures_from_stops(
    motis: MotisClient,
    stop_ids: list[str],
    *,
    destination: str | None,
    window_minutes: int,
    start: datetime | None = None,
    line: str | None = None,
    include_cancelled: bool = False,
    trips: TripStops = trip_stops_cache,
) -> list[Departure]:
    """
    Departures from every stop of `stop_ids` (each read once) merged in order of departure, as `departures` selects
    them; a departure that two of the stops answer (a station and its platform) is listed once. Raises
    `UnknownStopError` for the first stop of `stop_ids` that MOTIS does not know.
    """
    start = start or datetime.now(UTC)
    unique = list(dict.fromkeys(stop_ids))

    async def of(stop_id: str) -> list[Departure] | None:
        try:
            return await departures(
                motis,
                stop_id,
                destination=destination,
                window_minutes=window_minutes,
                start=start,
                line=line,
                include_cancelled=include_cancelled,
                trips=trips,
            )
        except MotisNotFoundError:
            return None

    results = await asyncio.gather(*(of(stop_id) for stop_id in unique))
    found: dict[tuple[str, str, datetime], Departure] = {}
    for stop_id, stop_departures in zip(unique, results, strict=True):
        if stop_departures is None:
            raise UnknownStopError(stop_id)
        for departure in stop_departures:
            found.setdefault((departure.trip_id, departure.stop_id, departure.scheduled_departure), departure)
    return sorted(found.values(), key=departure_order)
