import asyncio
import copy
import json

from datetime import datetime, timedelta, UTC
from pathlib import Path

import pytest

from hop.api.departures.mapping import (
    calls_at,
    delay_source,
    DelaySource,
    departs_from,
    departure_from,
    departures,
    departures_from_stops,
    is_line,
    place_modes,
    stop_names,
    stops_after,
    transport_mode,
    TransportMode,
    trip_stops,
    TripStops,
    UnknownStopError,
)
from hop.motis import motis_time, MotisNotFoundError, stop_dataset, TtlCache

SAMPLES = Path(__file__).parents[3] / "motis" / "samples"
LJUBLJANA = "ijpp_1122804"
NOW = datetime(2026, 11, 27, 10, 0, tzinfo=UTC)


def sample(name: str):
    return json.loads((SAMPLES / name).read_text(encoding="utf-8"))


class FakeMotis:
    """Answers stop times and trips from the samples and counts the calls."""

    def __init__(self, stop_times: dict | None = None, other_stops: dict[str, dict] | None = None):
        self.stop_times_responses = {LJUBLJANA: stop_times or sample("stoptimes.json"), **(other_stops or {})}
        self.trip_calls: list[str] = []
        self.stop_time_calls: list[str] = []
        self.starts: list[datetime] = []

    async def stop_times(self, stop_id, start, window_seconds):  # noqa: ARG002
        self.stop_time_calls.append(stop_id)
        self.starts.append(start)
        if stop_id not in self.stop_times_responses:
            raise MotisNotFoundError(stop_id)
        return copy.deepcopy(self.stop_times_responses[stop_id])

    async def trip(self, trip_id):
        self.trip_calls.append(trip_id)
        return sample("trip.json")


def test_departure_with_real_time_data():
    stop_time = sample("stoptimes.json")["stopTimes"][0]
    departure = departure_from(stop_time, stop_names(stop_time["nextStops"]))
    assert departure.trip_id == "20261127_08:56_ijpp_465929"
    assert departure.stop_id == LJUBLJANA
    assert departure.stop_name == "Ljubljana"
    assert departure.mode is TransportMode.RAIL
    assert departure.line == "EC 214"
    assert departure.headsign == "Dobova - Jesenice"
    assert departure.scheduled_departure.isoformat() == "2026-11-27T11:08:00+01:00"
    assert departure.expected_departure.isoformat() == "2026-11-27T11:12:00+01:00"
    assert departure.delay_minutes == 4
    assert departure.delay_source is DelaySource.ESTIMATE
    assert departure.platform is None
    assert departure.next_stops == ["Kranj", "Lesce-Bled", "Jesenice", "Villach Hbf"]


def test_departure_without_real_time_data():
    stop_time = sample("stoptimes.json")["stopTimes"][1]
    departure = departure_from(stop_time, [])
    assert departure.line == "MV 431"
    assert departure.scheduled_departure.isoformat() == "2026-11-27T11:20:00+01:00"
    assert departure.expected_departure is None
    assert departure.delay_minutes is None
    assert departure.delay_source is None


def test_departure_serialises_times_with_offset():
    stop_time = sample("stoptimes.json")["stopTimes"][0]
    data = departure_from(stop_time, []).model_dump(mode="json")
    assert data["scheduled_departure"] == "2026-11-27T11:08:00+01:00"
    assert data["mode"] == "rail"
    assert data["delay_source"] == "estimate"


def test_departure_names_the_time_zone_of_the_stop():
    stop_time = sample("stoptimes.json")["stopTimes"][0]
    stop_time["place"]["tz"] = "Europe/Ljubljana"
    data = departure_from(stop_time, []).model_dump(mode="json")
    assert data["time_zone"] == "Europe/Ljubljana"
    assert data["scheduled_departure"] == "2026-11-27T11:08:00+01:00"


@pytest.mark.parametrize("zone", [None, "", "Nowhere/Atlantis"])
def test_departure_without_a_known_time_zone_is_in_utc(zone):
    stop_time = sample("stoptimes.json")["stopTimes"][0]
    stop_time["place"]["tz"] = zone
    departure = departure_from(stop_time, [])
    assert departure.time_zone == "UTC"
    assert departure.scheduled_departure.isoformat() == "2026-11-27T10:08:00+00:00"


def test_early_departure_has_negative_delay():
    stop_time = sample("stoptimes.json")["stopTimes"][0]
    stop_time["place"]["departure"] = "2026-11-27T10:07:00Z"
    assert departure_from(stop_time, []).delay_minutes == -1


def test_platform_from_track():
    stop_time = sample("stoptimes.json")["stopTimes"][0]
    stop_time["place"]["scheduledTrack"] = "3"
    assert departure_from(stop_time, []).platform == "3"
    stop_time["place"]["track"] = "4"
    assert departure_from(stop_time, []).platform == "4"


@pytest.mark.parametrize("flag", ["cancelled", "tripCancelled"])
def test_cancelled_departure_is_marked(flag):
    stop_time = sample("stoptimes.json")["stopTimes"][0]
    stop_time[flag] = True
    assert departure_from(stop_time, []).cancelled is True


def test_cancelled_stop_is_marked():
    stop_time = sample("stoptimes.json")["stopTimes"][0]
    stop_time["place"]["cancelled"] = True
    assert departure_from(stop_time, []).cancelled is True


def test_departure_that_takes_place_is_not_cancelled():
    assert departure_from(sample("stoptimes.json")["stopTimes"][0], []).cancelled is False


def test_departure_without_a_departure_time_is_left_out():
    stop_time = sample("stoptimes.json")["stopTimes"][0]
    del stop_time["place"]["scheduledDeparture"]
    assert departure_from(stop_time, []) is None


@pytest.mark.parametrize(
    ("route_type", "motis_mode", "expected"),
    [
        (2, "BUS", TransportMode.RAIL),
        (109, None, TransportMode.RAIL),
        (3, None, TransportMode.BUS),
        (11, None, TransportMode.BUS),
        (204, None, TransportMode.BUS),
        (700, None, TransportMode.BUS),
        (0, None, TransportMode.TRAM),
        (900, None, TransportMode.TRAM),
        (4, None, TransportMode.OTHER),
        (1, None, TransportMode.OTHER),
        (None, "REGIONAL_RAIL", TransportMode.RAIL),
        (None, "COACH", TransportMode.BUS),
        (None, "TRAM", TransportMode.TRAM),
        (None, "FERRY", TransportMode.OTHER),
        (None, None, TransportMode.OTHER),
    ],
)
def test_transport_mode(route_type, motis_mode, expected):
    assert transport_mode(route_type, motis_mode) is expected


def test_stop_names_skip_stops_without_alighting():
    places = [
        {"name": "Kranj", "dropoffType": "NORMAL"},
        {"name": "Podnart", "dropoffType": "NOT_ALLOWED"},
        {"name": "Radovljica", "cancelled": True},
        {"name": "Jesenice"},
    ]
    assert stop_names(places) == ["Kranj", "Jesenice"]


def test_trip_stops_and_stops_after():
    stops = trip_stops(sample("trip.json"))
    names = [stop["name"] for stop in stops]
    assert names[0] == "Zagreb Glavni kolodvor"
    assert names[-1] == "Villach Hbf"
    later = stops_after(stops, LJUBLJANA, "2026-11-27T10:08:00Z")
    assert stop_names(later) == ["Kranj", "Lesce-Bled", "Jesenice", "Villach Hbf"]


def test_stops_after_a_stop_the_trip_does_not_call_at():
    assert stops_after(trip_stops(sample("trip.json")), "ijpp_0", None) == []


def test_stops_after_picks_the_visit_by_departure_time():
    stops = [
        {"stopId": "a", "name": "A", "scheduledDeparture": "t1"},
        {"stopId": "b", "name": "B", "scheduledDeparture": "t2"},
        {"stopId": "a", "name": "A", "scheduledDeparture": "t3"},
        {"stopId": "c", "name": "C"},
    ]
    assert [stop["name"] for stop in stops_after(stops, "a", "t3")] == ["C"]
    assert [stop["name"] for stop in stops_after(stops, "a", "t9")] == ["B", "A", "C"]


@pytest.mark.parametrize(("destination", "expected"), [("Kranj", True), ("kranj", True), ("lesce bled", True)])
def test_calls_at_any_later_stop(destination, expected):
    stop_time = sample("stoptimes.json")["stopTimes"][0]
    departure = departure_from(stop_time, stop_names(stop_time["nextStops"]))
    assert calls_at(departure, destination) is expected


@pytest.mark.parametrize("destination", ["Dobova", "Ljubljana", "anj"])
def test_does_not_call_at(destination):
    stop_time = sample("stoptimes.json")["stopTimes"][0]
    departure = departure_from(stop_time, stop_names(stop_time["nextStops"]))
    assert not calls_at(departure, destination)


def run_departures(motis, **kwargs):
    kwargs.setdefault("destination", None)
    kwargs.setdefault("window_minutes", 60)
    kwargs.setdefault("trips", TripStops())
    kwargs.setdefault("start", NOW)
    return asyncio.run(departures(motis, LJUBLJANA, **kwargs))


def test_departures_in_order_of_departure():
    found = run_departures(FakeMotis())
    assert [departure.line for departure in found] == ["EC 214", "MV 431", "LP 3211"]


def test_departures_order_by_expected_time():
    response = sample("stoptimes.json")
    response["stopTimes"][0]["place"]["departure"] = "2026-11-27T10:30:00Z"
    found = run_departures(FakeMotis(response))
    assert [departure.line for departure in found] == ["MV 431", "EC 214", "LP 3211"]


def test_departures_within_the_window():
    found = run_departures(FakeMotis(), window_minutes=15)
    assert [departure.line for departure in found] == ["EC 214"]


def test_departures_to_a_destination():
    found = run_departures(FakeMotis(), destination="kranj")
    assert [departure.line for departure in found] == ["EC 214"]
    found = run_departures(FakeMotis(), destination="Škofljica")
    assert [departure.line for departure in found] == ["LP 3211"]
    found = run_departures(FakeMotis(), destination="Celje")
    assert found == []


def test_blank_destination_does_not_filter():
    found = run_departures(FakeMotis(), destination="  ")
    assert len(found) == 3


def test_unknown_stop():
    with pytest.raises(MotisNotFoundError):
        asyncio.run(departures(FakeMotis(), "ijpp_0", destination=None, window_minutes=60, start=NOW))


def test_later_stops_from_the_trip_when_motis_leaves_them_out():
    response = sample("stoptimes.json")
    response["stopTimes"] = response["stopTimes"][:1]
    del response["stopTimes"][0]["nextStops"]
    motis = FakeMotis(response)
    trips = TripStops()

    found = run_departures(motis, trips=trips)
    assert found[0].next_stops == ["Kranj", "Lesce-Bled", "Jesenice", "Villach Hbf"]
    run_departures(motis, trips=trips)
    assert motis.trip_calls == ["20261127_08:56_ijpp_465929"]


def test_departure_names_the_stop_it_departs_from():
    stop_time = sample("stoptimes.json")["stopTimes"][0]
    stop_time["place"].update(stopId="ijpp_1", name="Ljubljana peron 1", parentId=LJUBLJANA)
    departure = departure_from(stop_time, [])
    assert (departure.stop_id, departure.stop_name) == ("ijpp_1", "Ljubljana peron 1")


def test_departures_name_the_stop_of_each_stop_time():
    response = sample("stoptimes.json")
    response["place"]["name"] = "Ljubljana železniška postaja"
    found = run_departures(FakeMotis(response))
    assert {(departure.stop_id, departure.stop_name) for departure in found} == {(LJUBLJANA, "Ljubljana")}


LESCE_NORTH = "ijpp_1126805"
LESCE_SOUTH = "ijpp_1126806"


def lesce_stop_time(stop_id: str, trip_id: str, line: str, departure: str) -> dict:
    """A bus stop time at one of the two "Lesce ŽP" stops on opposite sides of the road."""
    return {
        "place": {
            "name": "Lesce ŽP",
            "stopId": stop_id,
            "tz": "Europe/Ljubljana",
            "departure": departure,
            "scheduledDeparture": departure,
        },
        "mode": "BUS",
        "realTime": False,
        "headsign": "Bled" if stop_id == LESCE_NORTH else "Radovljica",
        "tripId": trip_id,
        "routeType": 3,
        "displayName": line,
        "nextStops": [],
    }


def lesce_answer(requested: str) -> dict:
    """MOTIS's answer for either "Lesce ŽP" stop: the stop times of both, as MOTIS matches stops by name."""
    return {
        "place": {"name": "Lesce ŽP", "stopId": requested, "tz": "Europe/Ljubljana"},
        "stopTimes": [
            lesce_stop_time(LESCE_NORTH, "20261127_09:50_ijpp_1", "RG 1", "2026-11-27T10:05:00Z"),
            lesce_stop_time(LESCE_SOUTH, "20261127_09:55_ijpp_2", "RG 2", "2026-11-27T10:10:00Z"),
            # The same line calls at the other side of the road later on its way back.
            lesce_stop_time(LESCE_SOUTH, "20261127_09:50_ijpp_1", "RG 1", "2026-11-27T10:40:00Z"),
        ],
    }


def lesce_motis() -> FakeMotis:
    return FakeMotis(other_stops={stop_id: lesce_answer(stop_id) for stop_id in (LESCE_NORTH, LESCE_SOUTH)})


def test_departures_of_a_stop_leave_out_the_stops_of_the_same_name():
    north = asyncio.run(
        departures(lesce_motis(), LESCE_NORTH, destination=None, window_minutes=60, start=NOW, trips=TripStops())
    )
    south = asyncio.run(
        departures(lesce_motis(), LESCE_SOUTH, destination=None, window_minutes=60, start=NOW, trips=TripStops())
    )

    assert [(d.stop_id, d.line, d.scheduled_departure.isoformat()) for d in north] == [
        (LESCE_NORTH, "RG 1", "2026-11-27T11:05:00+01:00")
    ]
    assert [(d.stop_id, d.line, d.scheduled_departure.isoformat()) for d in south] == [
        (LESCE_SOUTH, "RG 2", "2026-11-27T11:10:00+01:00"),
        (LESCE_SOUTH, "RG 1", "2026-11-27T11:40:00+01:00"),
    ]


def test_departures_of_a_station_include_its_child_stops():
    response = sample("stoptimes.json")
    first, second, third = response["stopTimes"]
    first["place"].update(stopId="ijpp_11", name="Ljubljana 1", parentId=LJUBLJANA)
    second["place"].update(stopId="ijpp_12", name="Ljubljana 2", parentId=LJUBLJANA)
    third["place"].update(stopId="ijpp_13", name="Ljubljana AP", parentId="ijpp_14")

    found = run_departures(FakeMotis(response))

    assert [(d.stop_id, d.stop_name, d.line) for d in found] == [
        ("ijpp_11", "Ljubljana 1", "EC 214"),
        ("ijpp_12", "Ljubljana 2", "MV 431"),
    ]


MUENCHEN = "ijpp_INTL-8000261"


def muenchen_stop_time(stop_id: str, name: str, line: str, departure: str, parent_id: str | None = None) -> dict:
    stop_time = lesce_stop_time(stop_id, f"20261127_{line}_{stop_dataset(stop_id)}", line, departure)
    stop_time["place"].update(name=name, tz="Europe/Berlin", parentId=parent_id)
    return stop_time


def muenchen_answer() -> dict:
    """MOTIS's answer for München Hbf of the ijpp dataset: stop times only at the de-delfi stops of the station."""
    return {
        "place": {"name": "München Hbf", "stopId": MUENCHEN, "tz": "Europe/Berlin"},
        "stopTimes": [
            muenchen_stop_time(
                "de-delfi_de:09162:100:40:81",
                "München Hbf Gl.26",
                "RE 1",
                "2026-11-27T10:05:00Z",
                parent_id="de-delfi_de:09162:100",
            ),
            muenchen_stop_time("de-delfi_de:09162:6:40", "Hauptbahnhof", "S 2", "2026-11-27T10:10:00Z"),
            # A stop of the requested dataset with a similar name, not part of the station.
            muenchen_stop_time("ijpp_INTL-8000262", "München Hbf Nord", "IC 3", "2026-11-27T10:15:00Z"),
        ],
    }


def test_departures_of_a_stop_include_the_stops_of_the_station_in_other_datasets():
    motis = FakeMotis(other_stops={MUENCHEN: muenchen_answer()})

    found = asyncio.run(departures(motis, MUENCHEN, destination=None, window_minutes=60, start=NOW, trips=TripStops()))

    assert [(d.stop_id, d.stop_name, d.line) for d in found] == [
        ("de-delfi_de:09162:100:40:81", "München Hbf Gl.26", "RE 1"),
        ("de-delfi_de:09162:6:40", "Hauptbahnhof", "S 2"),
    ]


@pytest.mark.parametrize(
    ("place", "expected"),
    [
        ({"stopId": LESCE_NORTH}, True),
        ({"stopId": "ijpp_1", "parentId": LESCE_NORTH}, True),
        ({"stopId": "de-delfi_de:09162:6:40"}, True),
        ({"stopId": "de-delfi_de:09162:100:40:81", "parentId": "de-delfi_de:09162:100"}, True),
        ({"stopId": LESCE_SOUTH}, False),
        ({"stopId": "ijpp_1", "parentId": LESCE_SOUTH}, False),
    ],
)
def test_departs_from(place, expected):
    assert departs_from({"place": place}, LESCE_NORTH) is expected


def test_departures_from_stops_list_a_departure_once():
    found = run_departures_from_stops(lesce_motis(), [LESCE_NORTH, LESCE_SOUTH])

    assert [(d.stop_id, d.trip_id, d.scheduled_departure.isoformat()) for d in found] == [
        (LESCE_NORTH, "20261127_09:50_ijpp_1", "2026-11-27T11:05:00+01:00"),
        (LESCE_SOUTH, "20261127_09:55_ijpp_2", "2026-11-27T11:10:00+01:00"),
        (LESCE_SOUTH, "20261127_09:50_ijpp_1", "2026-11-27T11:40:00+01:00"),
    ]


def test_departures_of_a_station_and_its_platform_list_each_departure_once():
    station = sample("stoptimes.json")
    for stop_time in station["stopTimes"]:
        stop_time["place"].update(stopId="ijpp_11", name="Ljubljana 1", parentId=LJUBLJANA)
    platform = copy.deepcopy(station)
    platform["place"].update(stopId="ijpp_11", name="Ljubljana 1")

    found = run_departures_from_stops(FakeMotis(station, other_stops={"ijpp_11": platform}), [LJUBLJANA, "ijpp_11"])

    assert [(d.stop_id, d.line) for d in found] == [
        ("ijpp_11", "EC 214"),
        ("ijpp_11", "MV 431"),
        ("ijpp_11", "LP 3211"),
    ]


@pytest.mark.parametrize(
    ("motis_modes", "expected"),
    [
        (["BUS", "REGIONAL_RAIL"], [TransportMode.RAIL, TransportMode.BUS]),
        (["COACH", "BUS"], [TransportMode.BUS]),
        (["FERRY", "TRAM"], [TransportMode.TRAM, TransportMode.OTHER]),
        ([], []),
        (None, []),
    ],
)
def test_place_modes(motis_modes, expected):
    assert place_modes(motis_modes) == expected


def bus_station() -> dict:
    """The stop times sample at another stop, each departure one minute later."""
    response = sample("stoptimes.json")
    response["place"].update(stopId="ijpp_2", name="Ljubljana AP")
    for stop_time in response["stopTimes"]:
        stop_time["tripId"] += "_bus"
        stop_time["displayName"] = "B " + stop_time["displayName"]
        place = stop_time["place"]
        place.update(stopId="ijpp_2", name="Ljubljana AP")
        for key in ("departure", "scheduledDeparture"):
            moved = datetime.fromisoformat(place[key]) + timedelta(minutes=1)
            place[key] = motis_time(moved)
    return response


def run_departures_from_stops(motis, stop_ids, **kwargs):
    return asyncio.run(
        departures_from_stops(
            motis, stop_ids, destination=None, window_minutes=60, start=NOW, trips=TripStops(), **kwargs
        )
    )


def test_departures_from_stops_merged_in_order_of_departure():
    found = run_departures_from_stops(FakeMotis(other_stops={"ijpp_2": bus_station()}), [LJUBLJANA, "ijpp_2"])
    assert [(departure.stop_name, departure.line) for departure in found] == [
        ("Ljubljana", "EC 214"),
        ("Ljubljana AP", "B EC 214"),
        ("Ljubljana", "MV 431"),
        ("Ljubljana AP", "B MV 431"),
        ("Ljubljana", "LP 3211"),
        ("Ljubljana AP", "B LP 3211"),
    ]


def test_departures_from_stops_reads_each_stop_once():
    motis = FakeMotis()
    found = run_departures_from_stops(motis, [LJUBLJANA, LJUBLJANA])
    assert len(found) == 3
    assert motis.stop_time_calls == [LJUBLJANA]


def test_departures_from_stops_names_the_first_unknown_stop():
    with pytest.raises(UnknownStopError) as error:
        run_departures_from_stops(FakeMotis(), ["ijpp_8", LJUBLJANA, "ijpp_9"])
    assert error.value.stop_id == "ijpp_8"


def test_ttl_cache_expires_and_evicts():
    now = [0.0]
    cache = TtlCache(10, 2, clock=lambda: now[0])
    loads: list[str] = []

    def loader(key):
        async def load():
            loads.append(key)
            return key.upper()

        return load

    async def scenario():
        assert await cache.get_or_load("a", loader("a")) == "A"
        assert await cache.get_or_load("a", loader("a")) == "A"
        now[0] = 11
        await cache.get_or_load("a", loader("a"))
        await cache.get_or_load("b", loader("b"))
        await cache.get_or_load("c", loader("c"))
        await cache.get_or_load("a", loader("a"))

    asyncio.run(scenario())
    assert loads == ["a", "a", "b", "c", "a"]


def test_motis_time_is_utc_whole_seconds():
    assert motis_time(datetime(2026, 11, 27, 10, 20, 5, 123456, tzinfo=UTC)) == "2026-11-27T10:20:05Z"


def test_departure_names_its_operator():
    stop_time = sample("stoptimes.json")["stopTimes"][0]
    departure = departure_from(stop_time, [])
    assert (departure.operator.id, departure.operator.name) == ("1161", "SŽ - Potniški promet, d.o.o.")


def test_departure_without_an_operator():
    stop_time = sample("stoptimes.json")["stopTimes"][0]
    del stop_time["agencyId"]
    assert departure_from(stop_time, []).operator is None


def test_delays_are_estimates_only_for_datasets_whose_real_time_predicts_them():
    assert delay_source(3, "20261127_08:56_ijpp_465929") is DelaySource.ESTIMATE
    assert delay_source(3, "20261127_08:56_de-delfi_2489_1") is DelaySource.OFFICIAL
    assert delay_source(3, None) is DelaySource.OFFICIAL
    assert delay_source(None, "20261127_08:56_ijpp_465929") is None


def test_departures_from_a_start():
    start = datetime(2026, 11, 27, 10, 10, tzinfo=UTC)
    motis = FakeMotis()

    found = run_departures(motis, start=start, window_minutes=20)

    assert motis.starts == [start]
    # EC 214 is scheduled at 10:08 but expected at 10:12; LP 3211 at 10:41 is beyond the window.
    assert [departure.line for departure in found] == ["EC 214", "MV 431"]


def test_departures_before_the_start_are_left_out():
    found = run_departures(FakeMotis(), start=datetime(2026, 11, 27, 10, 13, tzinfo=UTC))
    assert [departure.line for departure in found] == ["MV 431", "LP 3211"]


def cancelled_ec_214() -> dict:
    """The stop times sample with EC 214 (scheduled 10:08, expected 10:12) cancelled."""
    response = sample("stoptimes.json")
    response["stopTimes"][0]["tripCancelled"] = True
    return response


def test_cancelled_departures_are_left_out_by_default():
    found = run_departures(FakeMotis(cancelled_ec_214()))
    assert [departure.line for departure in found] == ["MV 431", "LP 3211"]
    assert not any(departure.cancelled for departure in found)


def test_cancelled_departures_on_request():
    found = run_departures(FakeMotis(cancelled_ec_214()), include_cancelled=True)
    assert [(departure.line, departure.cancelled) for departure in found] == [
        ("EC 214", True),
        ("MV 431", False),
        ("LP 3211", False),
    ]


def test_cancelled_departure_counts_by_its_scheduled_departure():
    found = run_departures(
        FakeMotis(cancelled_ec_214()),
        include_cancelled=True,
        start=datetime(2026, 11, 27, 10, 9, tzinfo=UTC),
        window_minutes=60,
    )
    assert [departure.line for departure in found] == ["MV 431", "LP 3211"]
    found = run_departures(FakeMotis(cancelled_ec_214()), include_cancelled=True, window_minutes=10)
    assert [departure.line for departure in found] == ["EC 214"]


def test_later_stops_are_read_only_for_kept_departures():
    response = sample("stoptimes.json")
    for stop_time in response["stopTimes"]:
        del stop_time["nextStops"]
    motis = FakeMotis(response)

    run_departures(motis, line="MV 431")

    assert motis.trip_calls == ["20261127_11:20_ijpp_453057"]


@pytest.mark.parametrize(
    ("line", "expected"),
    [
        ("MV 431", ["MV 431"]),
        ("mv431", ["MV 431"]),
        (" Mv  431 ", ["MV 431"]),
        ("431", ["MV 431"]),
        ("3211", ["LP 3211"]),
        ("31", []),
        ("ZZZ 99999", []),
        ("  ", ["EC 214", "MV 431", "LP 3211"]),
    ],
)
def test_departures_of_a_line(line, expected):
    found = run_departures(FakeMotis(), line=line)
    assert [departure.line for departure in found] == expected


@pytest.mark.parametrize(
    ("departure_line", "line", "expected"),
    [
        ("LPV 2418", "LPV 2418", True),
        ("LPV 2418", "lpv2418", True),
        ("LPV 2418", "2418", True),
        ("RG 210", "210", True),
        ("48", "48", True),
        ("148", "48", False),
        ("LPV 2418", "418", False),
        ("LPV 2418", "LPV", False),
        ("IC 502 Pohorje", "502", False),
        ("", "48", False),
    ],
)
def test_is_line(departure_line, line, expected):
    departure = departure_from(sample("stoptimes.json")["stopTimes"][0], []).model_copy(update={"line": departure_line})
    assert is_line(departure, line) is expected


def test_departures_from_stops_pass_the_selection_on():
    response = cancelled_ec_214()
    found = run_departures_from_stops(
        FakeMotis(response, other_stops={"ijpp_2": bus_station()}),
        [LJUBLJANA, "ijpp_2"],
        line="EC 214",
        include_cancelled=True,
    )
    assert [(departure.stop_name, departure.line, departure.cancelled) for departure in found] == [
        ("Ljubljana", "EC 214", True)
    ]
