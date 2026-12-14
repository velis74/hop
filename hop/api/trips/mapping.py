"""One ride of a vehicle (a trip) with all its stops, mapped from a MOTIS trip itinerary."""

from datetime import datetime, UTC
from enum import StrEnum
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field

from hop.api.departures.mapping import delay_source, DelaySource, stop_zone, transport_mode, TransportMode
from hop.api.geometry import simplify
from hop.api.journeys.mapping import decode_polyline
from hop.api.operators.mapping import Operator, operator_from
from hop.api.tickets import ticket_service_url
from hop.motis import JsonObject


class TripStop(BaseModel):
    """One call of the vehicle at a stop."""

    id: str = Field(description="Stop id, as `/stops` returns it.")
    name: str = Field(description="Name of the stop as the timetable publishes it.")
    lat: float = Field(description="Latitude (WGS 84).")
    lon: float = Field(description="Longitude (WGS 84).")
    scheduled_arrival: datetime | None = Field(
        description="Arrival in the timetable, in the stop's time zone; null at the first stop."
    )
    expected_arrival: datetime | None = Field(
        description="Arrival expected from real-time data, in the stop's time zone; null without real-time data."
    )
    scheduled_departure: datetime | None = Field(
        description="Departure in the timetable, in the stop's time zone; null at the last stop."
    )
    expected_departure: datetime | None = Field(
        description="Departure expected from real-time data, in the stop's time zone; null without real-time data."
    )
    time_zone: str = Field(
        description=(
            "IANA time zone of the stop (`Europe/Ljubljana`), in which the times are local transport time; `UTC` when "
            "the timetable names no known zone."
        )
    )
    delay_minutes: int | None = Field(
        description=(
            "Expected minus scheduled departure in whole minutes (the arrival where there is no departure, as at "
            "the last stop; negative when early); null when unknown."
        )
    )
    delay_source: DelaySource | None = Field(description="Source of `delay_minutes`; null when it is null.")
    platform: str | None = Field(description="Platform or track; null when the timetable publishes none.")
    cancelled: bool = Field(description="Whether the vehicle no longer calls at this stop.")
    passed: bool = Field(
        description=(
            "Whether the vehicle has left the stop: its departure (the arrival at the last stop), expected where "
            "known, else scheduled, is in the past."
        )
    )


class Trip(BaseModel):
    """One ride of a vehicle from its first to its last stop."""

    trip_id: str = Field(description="Trip id; contains the service date, so it is valid for that day only.")
    mode: TransportMode = Field(description="Kind of vehicle.")
    line: str = Field(description="Line or train name and number as the operator shows it (`IC 502`, `LPV 2415`).")
    headsign: str = Field(description="Destination shown on the vehicle.")
    operator: Operator | None = Field(description="Operator that runs the trip; null when the timetable names none.")
    cancelled: bool = Field(description="Whether the whole ride is cancelled.")
    bikes_allowed: bool | None = Field(
        description=(
            "True when the timetable states that bicycles may be taken on the vehicle; null when it does not state "
            "it (the timetable does not tell that apart from bicycles not being allowed)."
        )
    )
    wheelchair_accessible: bool | None = Field(
        description=(
            "True when the timetable states that the vehicle takes wheelchairs; null when it does not state it (the "
            "timetable does not tell that apart from the vehicle not being accessible)."
        )
    )
    ticket_url: str | None = Field(
        description=(
            "Start page of the ticket service where a ticket for the ride can be bought; null when the timetable "
            "names no ticket service."
        )
    )
    geometry: list[tuple[float, float]] = Field(description="Path of the ride as `[lat, lon]` points.")
    stops: list[TripStop] = Field(description="Every stop of the ride, in order.")


def _time(value: str | None, zone: ZoneInfo) -> datetime | None:
    return datetime.fromisoformat(value).astimezone(zone) if value else None


def _minutes(expected: datetime | None, scheduled: datetime | None) -> int | None:
    if expected is None or scheduled is None:
        return None
    return round((expected - scheduled).total_seconds() / 60)


def trip_stop(place: JsonObject, real_time: bool, now: datetime, trip_id: str | None = None) -> TripStop:
    """
    The call at a MOTIS place of a trip leg of the trip `trip_id`; `real_time` is whether the leg carries real-time
    data.
    """
    zone = stop_zone(place.get("tz"))
    scheduled_arrival = _time(place.get("scheduledArrival"), zone)
    scheduled_departure = _time(place.get("scheduledDeparture"), zone)
    expected_arrival = _time(place.get("arrival"), zone) if real_time else None
    expected_departure = _time(place.get("departure"), zone) if real_time else None
    delay = _minutes(expected_departure, scheduled_departure)
    if delay is None:
        delay = _minutes(expected_arrival, scheduled_arrival)
    leaves = expected_departure or scheduled_departure or expected_arrival or scheduled_arrival
    return TripStop(
        id=place.get("stopId") or "",
        name=place.get("name") or "",
        lat=place["lat"],
        lon=place["lon"],
        scheduled_arrival=scheduled_arrival,
        expected_arrival=expected_arrival,
        scheduled_departure=scheduled_departure,
        expected_departure=expected_departure,
        time_zone=zone.key,
        delay_minutes=delay,
        delay_source=delay_source(delay, trip_id),
        platform=place.get("track") or place.get("scheduledTrack") or None,
        cancelled=bool(place.get("cancelled")),
        passed=leaves is not None and leaves < now,
    )


def _merge(stops: list[TripStop], stop: TripStop) -> None:
    """Appends `stop`; the arrival leg's end and the next leg's start at the same stop become one call."""
    last = stops[-1] if stops else None
    if last is None or last.id != stop.id:
        stops.append(stop)
        return
    stops[-1] = TripStop.model_validate(
        last.model_dump()
        | {
            key: value
            for key, value in stop.model_dump().items()
            if key in ("scheduled_departure", "expected_departure", "delay_minutes", "delay_source", "passed")
        }
        | {"platform": last.platform or stop.platform, "cancelled": last.cancelled and stop.cancelled}
    )


def trip_from(trip: JsonObject, trip_id: str, now: datetime | None = None) -> Trip | None:
    """The ride of a MOTIS trip itinerary; None for one without legs."""
    legs = trip.get("legs") or []
    if not legs:
        return None
    now = now or datetime.now(UTC)
    first = legs[0]
    stops: list[TripStop] = []
    geometry: list[tuple[float, float]] = []
    for leg in legs:
        real_time = bool(leg.get("realTime"))
        for place in (leg["from"], *(leg.get("intermediateStops") or []), leg["to"]):
            _merge(stops, trip_stop(place, real_time, now, leg.get("tripId") or trip_id))
        path = leg.get("legGeometry") or {}
        points = decode_polyline(path.get("points") or "", path.get("precision", 5))
        geometry.extend(points[1:] if geometry and points and points[0] == geometry[-1] else points)
    return Trip(
        trip_id=trip_id,
        mode=transport_mode(first.get("routeType"), first.get("mode")),
        line=first.get("displayName") or first.get("routeShortName") or first.get("tripShortName") or "",
        headsign=first.get("headsign") or (first.get("tripTo") or {}).get("name") or stops[-1].name,
        operator=operator_from(first),
        cancelled=any(leg.get("cancelled") or leg.get("tripCancelled") for leg in legs),
        # GTFS "no information" reaches the timetable answer as false / NOT_ACCESSIBLE, so only a positive value is
        # known.
        bikes_allowed=True if all(leg.get("bikesAllowed") is True for leg in legs) else None,
        wheelchair_accessible=True if all(leg.get("wheelchairAccessible") == "ACCESSIBLE" for leg in legs) else None,
        # The trip's ticket link is the one from its first stop, so only its ticket service is passed on.
        ticket_url=next(
            (url for leg in legs if (url := ticket_service_url((leg.get("ticketUrls") or {}).get("web")))), None
        ),
        geometry=simplify(geometry),
        stops=stops,
    )


class RideState(StrEnum):
    """Where a ride is between the boarding and the exit stop."""

    UPCOMING = "upcoming"
    DEPARTED = "departed"
    ARRIVED = "arrived"
    CANCELLED = "cancelled"


class RideStatus(BaseModel):
    """The state of one ride between a boarding and an exit stop."""

    trip_id: str = Field(
        description="The requested trip id, also for a through-running train whose part has another trip id."
    )
    state: RideState = Field(
        description=(
            "`cancelled` when the ride or the boarding stop is cancelled; else `arrived` when the expected (else "
            "scheduled) arrival at the exit stop is not after now; else `departed` when the expected (else scheduled) "
            "departure from the boarding stop is not after now; else `upcoming`. A cancelled exit stop does not "
            "change it (see `exit.cancelled`)."
        )
    )
    cancelled: bool = Field(description="Whether the whole ride is cancelled.")
    real_time: bool = Field(
        description=(
            "Whether real-time data covers the ride; false for a ride that has arrived, which then carries its "
            "scheduled times."
        )
    )
    ticket_url: str | None = Field(
        description=(
            "Start page of the ticket service where a ticket for the ride can be bought; null when the timetable "
            "names no ticket service."
        )
    )
    boarding: TripStop = Field(description="The call at the boarding stop.")
    exit: TripStop = Field(description="The call at the exit stop.")


class StopNotOnTripError(Exception):
    """The ride does not call at `stop_id` (for the exit stop: not after the boarding stop)."""

    def __init__(self, stop_id: str):
        super().__init__(stop_id)
        self.stop_id = stop_id


def _departs_at(stop: TripStop, at: datetime) -> bool:
    return (stop.scheduled_departure or stop.scheduled_arrival) == at


def boarding_index(trip: Trip, stop_id: str, at: datetime | None) -> int:
    """
    The index of the call at `stop_id` scheduled to depart at `at`, else of the first call there (a ride may call at
    a stop twice); without a call at `stop_id`, the call scheduled to depart at `at` (a station the ride calls at by
    another stop id). Raises `StopNotOnTripError` when neither exists.
    """
    visits = [index for index, stop in enumerate(trip.stops) if stop.id == stop_id]
    timed = [index for index, stop in enumerate(trip.stops) if at is not None and _departs_at(stop, at)]
    if visits:
        return ([index for index in visits if index in timed] or visits)[0]
    if timed:
        return timed[0]
    raise StopNotOnTripError(stop_id)


def exit_index(trip: Trip, stop_id: str | None, boarding: int) -> int:
    """
    The index of the first call at `stop_id` after `boarding`, the last stop when `stop_id` is None; matched by id
    only. Raises `StopNotOnTripError` when the ride does not call at `stop_id` after `boarding`.
    """
    if stop_id is None:
        return len(trip.stops) - 1
    index = next((index for index in range(boarding + 1, len(trip.stops)) if trip.stops[index].id == stop_id), None)
    if index is None:
        raise StopNotOnTripError(stop_id)
    return index


def ride_state(trip: Trip, boarding: TripStop, exit_stop: TripStop, now: datetime) -> RideState:
    """The state of the ride between `boarding` and `exit_stop` at `now` (see `RideStatus.state`)."""
    if trip.cancelled or boarding.cancelled:
        return RideState.CANCELLED
    arrives = (
        exit_stop.expected_arrival
        or exit_stop.scheduled_arrival
        or exit_stop.expected_departure
        or exit_stop.scheduled_departure
    )
    if arrives is not None and arrives <= now:
        return RideState.ARRIVED
    departs = (
        boarding.expected_departure
        or boarding.scheduled_departure
        or boarding.expected_arrival
        or boarding.scheduled_arrival
    )
    if departs is not None and departs <= now:
        return RideState.DEPARTED
    return RideState.UPCOMING


def ride_status_from(
    trip: JsonObject,
    trip_id: str,
    from_stop_id: str,
    to_stop_id: str | None = None,
    at: datetime | None = None,
    now: datetime | None = None,
) -> RideStatus | None:
    """
    The state of the ride of a MOTIS trip itinerary from `from_stop_id` (the call departing at `at` when it calls
    there twice or not at all, see `boarding_index`) to `to_stop_id` (the last stop when None); None for an itinerary
    without legs. Raises `StopNotOnTripError` for a stop the ride does not call at.
    """
    now = now or datetime.now(UTC)
    ride = trip_from(trip, trip_id, now)
    if ride is None:
        return None
    start = boarding_index(ride, from_stop_id, at)
    boarding = ride.stops[start]
    exit_stop = ride.stops[exit_index(ride, to_stop_id, start)]
    return RideStatus(
        trip_id=trip_id,
        state=ride_state(ride, boarding, exit_stop, now),
        cancelled=ride.cancelled,
        real_time=any(leg.get("realTime") for leg in trip.get("legs") or []),
        ticket_url=ride.ticket_url,
        boarding=boarding,
        exit=exit_stop,
    )
