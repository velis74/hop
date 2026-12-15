import asyncio
import copy

from datetime import datetime, timedelta, timezone, UTC

import httpx
import pytest

from django.conf import settings

from hop.motis import get_motis, merge_stop_times, MotisClient, MotisNotFoundError, MotisUnavailableError


class RecordingTransport(httpx.MockTransport):
    def __init__(self, handler):
        super().__init__(handler)
        self.closed = False

    async def aclose(self) -> None:
        self.closed = True


def test_closing_the_client_closes_its_transport():
    transport = RecordingTransport(lambda _request: httpx.Response(200, json=[]))
    client = MotisClient("http://motis.test", transport=transport)

    async def scenario():
        assert await client.stops_in_box(46.0, 14.4, 46.1, 14.6) == []
        await client.aclose()

    asyncio.run(scenario())
    assert transport.closed


def test_unknown_trip_raises_not_found_and_other_errors_unavailable():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404 if request.url.path == "/api/v6/trip" else 502, text="error")

    client = MotisClient("http://motis.test", transport=httpx.MockTransport(handler))

    with pytest.raises(MotisNotFoundError):
        asyncio.run(client.trip("20261127_08:56_ijpp_0"))
    with pytest.raises(MotisUnavailableError) as error:
        asyncio.run(client.geocode_stops("ljub", 10))
    assert error.value.status_code == 502


def test_one_client_per_event_loop_for_the_configured_url(motis):
    motis.answer("/api/v6/map/stops", [])

    async def twice():
        first, second = get_motis(), get_motis()
        await first.stops_in_box(46.0, 14.4, 46.1, 14.6)
        return first, second

    first, second = asyncio.run(twice())
    other, _ = asyncio.run(twice())

    assert first is second
    assert other is not first
    assert all(str(request.url).startswith(f"{settings.MOTIS_URL}/api/v6/map/stops") for request in motis.requests)


def plan_client(requests: list[httpx.Request], status: int = 200) -> MotisClient:
    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if status == 404:
            return httpx.Response(404, json={"error": 'Could not find timetable location "ijpp_0"'})
        return httpx.Response(status, json={"itineraries": []})

    return MotisClient("http://motis.test", transport=httpx.MockTransport(handler))


def test_plan_asks_for_the_places_time_and_page():
    requests: list[httpx.Request] = []
    client = plan_client(requests)

    answer = asyncio.run(
        client.plan(
            "46.0584,14.5127",
            "ijpp_1122816",
            at=datetime(2026, 11, 27, 17, 30, 15, 500, tzinfo=timezone(timedelta(hours=1))),
            arrive_by=True,
            page_cursor="LATER|1795797720",
            max_transfers=2,
        )
    )

    assert answer == {"itineraries": []}
    (request,) = requests
    assert request.url.path == "/api/v5/plan"
    assert dict(request.url.params) == {
        "fromPlace": "46.0584,14.5127",
        "toPlace": "ijpp_1122816",
        "arriveBy": "true",
        "time": "2026-11-27T16:30:15Z",
        "pageCursor": "LATER|1795797720",
        "maxTransfers": "2",
        "directModes": "WALK",
        "maxDirectTime": "3600",
    }


def test_plan_leaves_out_what_is_not_given():
    requests: list[httpx.Request] = []

    asyncio.run(plan_client(requests).plan("ijpp_1122804", "ijpp_1122816"))

    assert dict(requests[0].url.params) == {
        "fromPlace": "ijpp_1122804",
        "toPlace": "ijpp_1122816",
        "arriveBy": "false",
        "directModes": "WALK",
        "maxDirectTime": "3600",
    }


def test_plan_asks_for_the_walking_connection_up_to_an_hour():
    requests: list[httpx.Request] = []

    asyncio.run(plan_client(requests).plan("46.062,14.513", "ijpp_1122804", arrive_by=True))

    params = requests[0].url.params
    assert (params["directModes"], params["maxDirectTime"]) == ("WALK", "3600")


def test_plan_of_an_unknown_stop_raises_not_found():
    with pytest.raises(MotisNotFoundError) as error:
        asyncio.run(plan_client([], status=404).plan("ijpp_0", "ijpp_1122816"))
    assert "ijpp_0" in str(error.value)
    with pytest.raises(MotisUnavailableError):
        asyncio.run(plan_client([], status=500).plan("ijpp_1122804", "ijpp_1122816"))


TOO_MANY_DATAPOINTS = {"error": "requesting for more than 1024 datapoints is not allowed"}


def stop_times_client(
    requests: list[httpx.Request], refuse_above_seconds: int, answer=None, stop_times=None
) -> MotisClient:
    """
    MOTIS refusing stop times windows longer than `refuse_above_seconds` for too many datapoints; an accepted window
    answers the stop times of `stop_times` that depart within it, and the first later one.
    """

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        window = int(request.url.params["window"])
        if window > refuse_above_seconds:
            return httpx.Response(422, json=answer or TOO_MANY_DATAPOINTS)
        begin = datetime.fromisoformat(request.url.params["time"])
        end = begin + timedelta(seconds=window)
        later = [st for st in stop_times or [] if datetime.fromisoformat(st["place"]["departure"]) >= begin]
        found = [st for st in later if datetime.fromisoformat(st["place"]["departure"]) <= end] or later[:1]
        return httpx.Response(200, json={"stopTimes": found, "window": request.url.params["window"]})

    return MotisClient("http://motis.test", transport=httpx.MockTransport(handler))


START = datetime(2026, 11, 27, 10, 0, tzinfo=UTC)


def motis_stop_time(trip_id: str, departure: str) -> dict:
    return {
        "tripId": trip_id,
        "place": {"stopId": "ijpp_1122804", "departure": departure, "scheduledDeparture": departure},
    }


def requested_windows(requests: list[httpx.Request]) -> list[tuple[str, str]]:
    return [(request.url.params["time"], request.url.params["window"]) for request in requests]


def test_stop_times_split_the_window_motis_refuses_for_too_many_datapoints():
    requests: list[httpx.Request] = []
    stop_times = [
        motis_stop_time("t1", "2026-11-27T10:10:00Z"),
        motis_stop_time("t2", "2026-11-27T11:30:00Z"),
        motis_stop_time("t3", "2026-11-27T12:00:00Z"),
        motis_stop_time("t4", "2026-11-27T13:50:00Z"),
    ]

    answer = asyncio.run(
        stop_times_client(requests, 3600, stop_times=stop_times).stop_times("ijpp_1122804", START, 4 * 3600)
    )

    assert [stop_time["tripId"] for stop_time in answer["stopTimes"]] == ["t1", "t2", "t3", "t4"]
    assert answer["window"] == "3600"
    assert sorted(requested_windows(requests)) == [
        ("2026-11-27T10:00:00Z", "14400"),
        ("2026-11-27T10:00:00Z", "3600"),
        ("2026-11-27T10:00:00Z", "7200"),
        ("2026-11-27T11:00:00Z", "3600"),
        ("2026-11-27T12:00:00Z", "3600"),
        ("2026-11-27T12:00:00Z", "7200"),
        ("2026-11-27T13:00:00Z", "3600"),
    ]


def test_stop_times_split_down_to_15_minutes():
    requests: list[httpx.Request] = []

    asyncio.run(stop_times_client(requests, 900).stop_times("ijpp_1122804", START, 1500))

    assert sorted(requested_windows(requests)) == [
        ("2026-11-27T10:00:00Z", "1500"),
        ("2026-11-27T10:00:00Z", "900"),
        ("2026-11-27T10:15:00Z", "600"),
    ]


def test_stop_times_refused_at_15_minutes_are_unavailable():
    requests: list[httpx.Request] = []

    with pytest.raises(MotisUnavailableError) as error:
        asyncio.run(stop_times_client(requests, 60).stop_times("ijpp_1122804", START, 1800))

    assert error.value.params == {"reason": "http_422"}
    assert requested_windows(requests)[:2] == [("2026-11-27T10:00:00Z", "1800"), ("2026-11-27T10:00:00Z", "900")]


def test_stop_times_of_split_windows_are_listed_once():
    requests: list[httpx.Request] = []
    # The empty first half answers the first departure after it, which the second half answers too.
    stop_times = [motis_stop_time("t1", "2026-11-27T10:50:00Z")]

    answer = asyncio.run(
        stop_times_client(requests, 1800, stop_times=stop_times).stop_times("ijpp_1122804", START, 3600)
    )

    assert [stop_time["tripId"] for stop_time in answer["stopTimes"]] == ["t1"]
    assert len(requests) == 3


def test_merge_stop_times_in_time_order_without_duplicates():
    late = motis_stop_time("t1", "2026-11-27T10:50:00Z")
    early = motis_stop_time("t2", "2026-11-27T10:10:00Z")
    same_trip_later = motis_stop_time("t1", "2026-11-27T11:30:00Z")

    merged = merge_stop_times(
        {"place": {"stopId": "ijpp_1122804"}, "stopTimes": [late]},
        {"stopTimes": [early, copy.deepcopy(late), same_trip_later]},
    )

    assert merged["place"] == {"stopId": "ijpp_1122804"}
    assert merged["stopTimes"] == [early, late, same_trip_later]


def test_stop_times_request_at_most_two_pieces_at_a_time():
    running = 0
    most = 0

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal running, most
        running += 1
        most = max(most, running)
        await asyncio.sleep(0.01)
        running -= 1
        if int(request.url.params["window"]) > 900:
            return httpx.Response(422, json=TOO_MANY_DATAPOINTS)
        return httpx.Response(200, json={"stopTimes": []})

    client = MotisClient("http://motis.test", transport=httpx.MockTransport(handler))
    asyncio.run(client.stop_times("ijpp_1122804", START, 4 * 3600))

    assert most == 2


def test_stop_times_other_422_is_not_retried():
    requests: list[httpx.Request] = []

    with pytest.raises(MotisUnavailableError) as error:
        asyncio.run(
            stop_times_client(requests, 60, answer={"error": "invalid time"}).stop_times("ijpp_1122804", START, 3600)
        )

    assert error.value.params == {"reason": "http_422"}
    assert len(requests) == 1


def test_stop_times_of_an_unknown_stop_raise_not_found():
    client = MotisClient("http://motis.test", transport=httpx.MockTransport(lambda _: httpx.Response(404, text="x")))

    with pytest.raises(MotisNotFoundError):
        asyncio.run(client.stop_times("ijpp_0", START, 3600))
