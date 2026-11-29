from datetime import datetime, timedelta, UTC

import pytest

from hopwatch.api.geometry import simplify
from hopwatch.api.journeys.mapping import decode_polyline
from hopwatch.api.trips.mapping import ride_status_from, RideState, StopNotOnTripError, trip_from
from hopwatch.conftest import sample

TRIP_ID = "20261127_15:05_ijpp_462146"
# The detailed sample is IC 502 Koper - Hodoš, 6 minutes late from Pivka on.
BEFORE_LJUBLJANA = datetime(2026, 11, 27, 16, 30, tzinfo=UTC)


def detailed() -> dict:
    return sample("trip-detailed.json")


def test_every_stop_in_order_with_times_and_delays():
    trip = trip_from(detailed(), TRIP_ID, now=BEFORE_LJUBLJANA)

    assert [stop.name for stop in trip.stops][:3] == ["Koper", "Hrpelje-Kozina", "Divača"]
    assert trip.stops[-1].name == "Hodoš"
    assert len(trip.stops) == 25
    first, ljubljana, last = trip.stops[0], trip.stops[8], trip.stops[-1]
    assert first.scheduled_arrival is None
    assert first.scheduled_departure is not None
    assert last.scheduled_departure is None
    assert last.scheduled_arrival is not None
    assert ljubljana.name == "Ljubljana"
    assert ljubljana.scheduled_departure == datetime(2026, 11, 27, 16, 50, tzinfo=UTC)
    assert ljubljana.expected_departure - ljubljana.scheduled_departure == timedelta(minutes=6)
    assert ljubljana.expected_arrival - ljubljana.scheduled_arrival == timedelta(minutes=6)
    assert ljubljana.scheduled_departure.utcoffset() == timedelta(hours=1)
    assert (ljubljana.delay_minutes, ljubljana.delay_source) == (6, "estimate")
    assert (first.delay_minutes, first.delay_source) == (0, "estimate")
    assert last.delay_minutes == 6  # from the arrival


def test_passed_stops_by_expected_departure():
    trip = trip_from(detailed(), TRIP_ID, now=BEFORE_LJUBLJANA)

    passed = [stop.name for stop in trip.stops if stop.passed]
    # Borovnica departs at 16:18 scheduled, 16:24 expected; Ljubljana at 16:56 expected.
    assert passed[-1] == "Borovnica"
    assert not trip.stops[8].passed
    assert not trip.stops[-1].passed


def test_passed_by_scheduled_time_without_real_time_data():
    data = detailed()
    data["legs"][0]["realTime"] = False

    trip = trip_from(data, TRIP_ID, now=datetime(2026, 11, 27, 16, 51, tzinfo=UTC))

    ljubljana = trip.stops[8]
    assert ljubljana.passed
    assert ljubljana.expected_departure is None
    assert ljubljana.expected_arrival is None
    assert ljubljana.delay_minutes is None
    assert ljubljana.delay_source is None


def test_ride_attributes():
    trip = trip_from(detailed(), TRIP_ID)

    assert trip.trip_id == TRIP_ID
    assert (trip.mode, trip.line, trip.headsign) == ("rail", "IC 502", "Koper - Hodoš")
    assert trip.operator.id == "1161"
    assert trip.cancelled is False
    assert trip.ticket_url is None
    leg_geometry = detailed()["legs"][0]["legGeometry"]
    full = decode_polyline(leg_geometry["points"], leg_geometry["precision"])
    assert trip.geometry == simplify(full)
    assert (trip.geometry[0], trip.geometry[-1]) == (full[0], full[-1])
    assert 100 < len(trip.geometry) < len(full) / 4


def test_amenities_only_when_the_timetable_states_them():
    data = detailed()
    assert trip_from(data, TRIP_ID).bikes_allowed is None  # bikesAllowed false: not stated
    assert trip_from(data, TRIP_ID).wheelchair_accessible is None  # NOT_ACCESSIBLE: not stated

    data["legs"][0] |= {"bikesAllowed": True, "wheelchairAccessible": "ACCESSIBLE"}
    trip = trip_from(data, TRIP_ID)

    assert (trip.bikes_allowed, trip.wheelchair_accessible) == (True, True)


def test_cancellations_platform_and_ticket():
    data = detailed()
    leg = data["legs"][0]
    leg["intermediateStops"][0] |= {"cancelled": True, "track": "3"}
    leg["ticketUrls"] = {"web": "https://tickets.example/ic502"}
    assert trip_from(data, TRIP_ID).cancelled is False

    leg["cancelled"] = True
    trip = trip_from(data, TRIP_ID)

    assert trip.cancelled is True
    assert trip.stops[1].cancelled is True
    assert trip.stops[1].platform == "3"
    assert trip.stops[2].cancelled is False
    assert trip.stops[2].platform is None
    assert trip.ticket_url == "https://tickets.example/ic502"


def test_legs_joined_at_the_shared_stop():
    data = sample("trip.json")
    (leg,) = data["legs"]
    middle = leg["intermediateStops"][4]
    first_half = leg | {"to": middle, "intermediateStops": leg["intermediateStops"][:4]}
    second_half = leg | {"from": middle, "intermediateStops": leg["intermediateStops"][5:]}
    split = data | {"legs": [first_half, second_half]}

    whole, joined = trip_from(data, "t"), trip_from(split, "t")

    assert [stop.model_dump() for stop in joined.stops] == [stop.model_dump() for stop in whole.stops]


def test_stops_name_their_time_zone():
    data = detailed()
    data["legs"][0]["to"]["tz"] = "Europe/Budapest"
    data["legs"][0]["intermediateStops"][0]["tz"] = "Nowhere/Atlantis"

    trip = trip_from(data, TRIP_ID, now=BEFORE_LJUBLJANA)

    assert trip.stops[0].time_zone == "Europe/Belgrade"
    assert trip.stops[1].time_zone == "UTC"
    assert trip.stops[1].scheduled_departure.utcoffset() == timedelta(0)
    assert trip.stops[-1].time_zone == "Europe/Budapest"


def test_no_legs():
    assert trip_from({"legs": []}, TRIP_ID) is None


LJUBLJANA = "ijpp_1122804"
CELJE = "ijpp_1122888"
KOPER = "ijpp_1123012"
# Expected times: Ljubljana departs 16:56, Celje arrives 18:19 (UTC).


def status(now: datetime, from_stop_id: str = LJUBLJANA, to_stop_id: str | None = CELJE, **kwargs):
    return ride_status_from(detailed(), TRIP_ID, from_stop_id, to_stop_id, now=now, **kwargs)


def test_status_names_the_boarding_and_exit_calls():
    ride = status(BEFORE_LJUBLJANA)

    assert ride.trip_id == TRIP_ID
    assert ride.state is RideState.UPCOMING
    assert (ride.cancelled, ride.real_time, ride.ticket_url) == (False, True, None)
    assert (ride.boarding.id, ride.boarding.name) == (LJUBLJANA, "Ljubljana")
    assert ride.boarding.delay_minutes == 6
    assert ride.boarding.passed is False
    assert ride.exit.name == "Celje"
    assert ride.exit.scheduled_arrival == datetime(2026, 11, 27, 18, 13, tzinfo=UTC)


@pytest.mark.parametrize(
    ("now", "state"),
    [
        (datetime(2026, 11, 27, 16, 55, tzinfo=UTC), RideState.UPCOMING),  # scheduled 16:50 is past, expected 16:56 not
        (datetime(2026, 11, 27, 16, 56, tzinfo=UTC), RideState.DEPARTED),
        (datetime(2026, 11, 27, 18, 18, tzinfo=UTC), RideState.DEPARTED),
        (datetime(2026, 11, 27, 18, 19, tzinfo=UTC), RideState.ARRIVED),
    ],
)
def test_state_by_expected_times(now, state):
    assert status(now).state is state


def test_state_by_scheduled_times_without_real_time_data():
    data = detailed()
    data["legs"][0]["realTime"] = False

    ride = ride_status_from(data, TRIP_ID, LJUBLJANA, CELJE, now=datetime(2026, 11, 27, 16, 50, tzinfo=UTC))

    assert ride.state is RideState.DEPARTED
    assert ride.real_time is False
    assert ride.boarding.expected_departure is None


def test_cancelled_ride_or_boarding_stop():
    data = detailed()
    data["legs"][0]["cancelled"] = True
    assert ride_status_from(data, TRIP_ID, LJUBLJANA, CELJE, now=BEFORE_LJUBLJANA).state is RideState.CANCELLED
    assert ride_status_from(data, TRIP_ID, LJUBLJANA, CELJE, now=BEFORE_LJUBLJANA).cancelled is True

    data = detailed()
    ljubljana = next(place for place in data["legs"][0]["intermediateStops"] if place["stopId"] == LJUBLJANA)
    ljubljana["cancelled"] = True
    ride = ride_status_from(data, TRIP_ID, LJUBLJANA, CELJE, now=BEFORE_LJUBLJANA)
    assert ride.state is RideState.CANCELLED
    assert ride.cancelled is False
    assert ride.boarding.cancelled is True


def test_cancelled_exit_stop_keeps_the_state():
    data = detailed()
    celje = next(place for place in data["legs"][0]["intermediateStops"] if place["stopId"] == CELJE)
    celje["cancelled"] = True

    ride = ride_status_from(data, TRIP_ID, LJUBLJANA, CELJE, now=BEFORE_LJUBLJANA)

    assert ride.state is RideState.UPCOMING
    assert ride.exit.cancelled is True


def test_exit_is_the_last_stop_without_to_stop_id():
    ride = status(BEFORE_LJUBLJANA, to_stop_id=None)

    assert ride.exit.name == "Hodoš"
    assert ride.exit.scheduled_departure is None


def test_requested_trip_id_is_kept():
    ride = ride_status_from(detailed(), "20261127_15:05_ijpp_other", LJUBLJANA, CELJE, now=BEFORE_LJUBLJANA)

    assert ride.trip_id == "20261127_15:05_ijpp_other"


def test_stop_the_ride_does_not_call_at():
    with pytest.raises(StopNotOnTripError) as error:
        status(BEFORE_LJUBLJANA, from_stop_id="ijpp_1168813")
    assert error.value.stop_id == "ijpp_1168813"

    with pytest.raises(StopNotOnTripError) as error:
        status(BEFORE_LJUBLJANA, to_stop_id="ijpp_0")
    assert error.value.stop_id == "ijpp_0"


def test_exit_stop_called_at_only_before_the_boarding_stop():
    with pytest.raises(StopNotOnTripError) as error:
        status(BEFORE_LJUBLJANA, from_stop_id=CELJE, to_stop_id=KOPER)
    assert error.value.stop_id == KOPER


def test_boarding_stop_by_departure_time_when_the_ride_does_not_call_at_the_stop_id():
    departs = datetime(2026, 11, 27, 16, 50, tzinfo=UTC)  # Ljubljana

    ride = status(BEFORE_LJUBLJANA, from_stop_id="ijpp_station", at=departs)

    assert (ride.boarding.id, ride.boarding.name) == (LJUBLJANA, "Ljubljana")
    assert ride.exit.name == "Celje"
    with pytest.raises(StopNotOnTripError) as error:
        status(BEFORE_LJUBLJANA, from_stop_id="ijpp_station", at=datetime(2026, 11, 27, 12, 0, tzinfo=UTC))
    assert error.value.stop_id == "ijpp_station"


def loop_trip() -> dict:
    """The detailed sample calling at Ljubljana again at Laško's place, at Laško's times."""
    data = detailed()
    lasko = next(place for place in data["legs"][0]["intermediateStops"] if place["name"] == "Laško")
    lasko.update(stopId=LJUBLJANA, name="Ljubljana")
    return data


def test_boarding_call_picked_by_scheduled_departure():
    second = datetime(2026, 11, 27, 18, 5, tzinfo=UTC)

    ride = ride_status_from(loop_trip(), TRIP_ID, LJUBLJANA, CELJE, at=second, now=BEFORE_LJUBLJANA)
    assert ride.boarding.scheduled_departure == second

    first = ride_status_from(loop_trip(), TRIP_ID, LJUBLJANA, CELJE, now=BEFORE_LJUBLJANA)
    assert first.boarding.scheduled_departure == datetime(2026, 11, 27, 16, 50, tzinfo=UTC)
    other = datetime(2026, 11, 27, 12, 0, tzinfo=UTC)
    assert ride_status_from(loop_trip(), TRIP_ID, LJUBLJANA, CELJE, at=other, now=BEFORE_LJUBLJANA).boarding == (
        first.boarding
    )


def test_exit_after_the_chosen_boarding_call():
    second = datetime(2026, 11, 27, 18, 5, tzinfo=UTC)

    ride = ride_status_from(loop_trip(), TRIP_ID, LJUBLJANA, None, at=second, now=BEFORE_LJUBLJANA)
    assert ride.exit.name == "Hodoš"
    with pytest.raises(StopNotOnTripError):
        ride_status_from(loop_trip(), TRIP_ID, LJUBLJANA, "ijpp_1122797", at=second, now=BEFORE_LJUBLJANA)  # Litija


def test_status_of_a_trip_without_legs():
    assert ride_status_from({"legs": []}, TRIP_ID, LJUBLJANA) is None
