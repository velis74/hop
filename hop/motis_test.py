import asyncio

from datetime import datetime, timedelta, timezone, UTC

import httpx
import pytest

from django.conf import settings

from hop.motis import get_motis, MotisClient, MotisNotFoundError, MotisUnavailableError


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


def stop_times_client(requests: list[httpx.Request], refuse_above_seconds: int, answer=None) -> MotisClient:
    """MOTIS refusing stop times windows longer than `refuse_above_seconds` for too many datapoints."""

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if int(request.url.params["window"]) > refuse_above_seconds:
            return httpx.Response(422, json=answer or TOO_MANY_DATAPOINTS)
        return httpx.Response(200, json={"stopTimes": [], "window": request.url.params["window"]})

    return MotisClient("http://motis.test", transport=httpx.MockTransport(handler))


START = datetime(2026, 11, 27, 10, 0, tzinfo=UTC)


def test_stop_times_halve_the_window_motis_refuses_for_too_many_datapoints():
    requests: list[httpx.Request] = []

    answer = asyncio.run(stop_times_client(requests, 3600).stop_times("ijpp_1122804", START, 4 * 3600))

    assert answer == {"stopTimes": [], "window": "3600"}
    assert [request.url.params["window"] for request in requests] == ["14400", "7200", "3600"]
    assert {request.url.params["time"] for request in requests} == {"2026-11-27T10:00:00Z"}


def test_stop_times_shrink_the_window_down_to_15_minutes():
    requests: list[httpx.Request] = []

    answer = asyncio.run(stop_times_client(requests, 900).stop_times("ijpp_1122804", START, 1500))

    assert answer["window"] == "900"
    assert [request.url.params["window"] for request in requests] == ["1500", "900"]


def test_stop_times_refused_at_15_minutes_are_unavailable():
    requests: list[httpx.Request] = []

    with pytest.raises(MotisUnavailableError) as error:
        asyncio.run(stop_times_client(requests, 60).stop_times("ijpp_1122804", START, 3600))

    assert error.value.params == {"reason": "http_422"}
    assert [request.url.params["window"] for request in requests] == ["3600", "1800", "900"]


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
