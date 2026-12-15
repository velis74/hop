import asyncio

from datetime import datetime

import pytest

from hop.api.stops import directions
from hop.api.stops.directions import direction, next_stop_counts, NextStops, stop_directions
from hop.motis import MotisNotFoundError, MotisUnavailableError, TtlCache

EAST, WEST = "ijpp_1126805", "ijpp_1126806"


def stop_time(stop_id: str, *next_names: str, parent_id: str | None = None, **next_stop) -> dict:
    place = {"stopId": stop_id, "name": "Lesce ŽP"}
    if parent_id:
        place["parentId"] = parent_id
    return {"place": place, "nextStops": [{"name": name, **next_stop} for name in next_names]}


# Both sides of the road answer the stop times of both: MOTIS adds the stops of a similar name.
LESCE_ZP = {
    "stopTimes": [
        stop_time(EAST, "Bled Union", "Bled Petrol", "Vrba", "Žirovnica"),
        stop_time(WEST, "Lesce", "Radovljica zahod", "Radovljica"),
        stop_time(EAST, "Lesce", "Bled Union", "Bled Petrol"),
        stop_time(WEST, "Lesce", "Radovljica zahod", "Radovljica"),
        stop_time(EAST, "Bled Union", "Bled Petrol", "Vrba"),
        stop_time(WEST, "Radovljica zahod", "Radovljica"),
    ]
}


class FakeMotis:
    def __init__(self, answers: dict, delay: float = 0):
        self.answers = answers
        self.delay = delay
        self.asked: list[tuple[str, int]] = []

    async def stop_times(self, stop_id: str, _start: datetime, window_seconds: int) -> dict:
        self.asked.append((stop_id, window_seconds))
        await asyncio.sleep(self.answers.get(f"{stop_id}:delay", self.delay))
        answer = self.answers[stop_id]
        if isinstance(answer, Exception):
            raise answer
        return answer


@pytest.fixture(autouse=True)
def cache(monkeypatch):
    fresh = TtlCache(directions.DIRECTION_TTL_SECONDS, directions.DIRECTION_MAX_ENTRIES)
    monkeypatch.setattr(directions, "direction_cache", fresh)
    return fresh


def test_counts_the_departures_and_the_first_three_next_stops_of_the_stops_own_departures():
    assert next_stop_counts(EAST, "Lesce ŽP", LESCE_ZP["stopTimes"]) == NextStops(
        3, {"Bled Union": (3, 1), "Bled Petrol": (3, 2), "Vrba": (2, 2), "Lesce": (1, 0)}
    )


def test_counts_departures_of_child_stops_and_skips_the_stops_own_name_and_stops_without_alighting():
    stop_times = [
        stop_time("ijpp_platform_1", "Lesce ŽP", "Bled", parent_id=EAST),
        stop_time(EAST, "Vrba", dropoffType="NOT_ALLOWED"),
        stop_time("ijpp_other", "Bled"),
    ]
    assert next_stop_counts(EAST, "Lesce ŽP", stop_times) == NextStops(2, {"Bled": (1, 0)})


def test_direction_is_the_next_stop_with_the_largest_lead_over_the_siblings_the_furthest_on_a_tie():
    east = next_stop_counts(EAST, "Lesce ŽP", LESCE_ZP["stopTimes"])
    west = next_stop_counts(WEST, "Lesce ŽP", LESCE_ZP["stopTimes"])
    assert direction(east, [west]) == "Bled Petrol"
    assert direction(west, [east]) == "Radovljica"


def test_a_next_stop_the_siblings_call_at_less_often_still_gives_the_direction():
    # Loop lines of the other side also call at Radovljica, in a smaller share of their departures.
    west = NextStops(20, {"Lesce": (20, 0), "Radovljica zahod": (20, 1), "Radovljica": (20, 2)})
    east = NextStops(30, {"Bled Union": (22, 0), "Lesce": (6, 0), "Radovljica zahod": (6, 1), "Radovljica": (6, 2)})
    assert direction(west, [east]) == "Radovljica"
    assert direction(east, [west]) == "Bled Union"


def test_shares_within_the_margin_tie_then_the_later_stop_then_alphabetically():
    assert direction(NextStops(20, {"Bled": (20, 0), "Vrba": (19, 2)}), []) == "Vrba"
    assert direction(NextStops(20, {"Bled": (20, 0), "Vrba": (15, 2)}), []) == "Bled"
    assert direction(NextStops(3, {"Vrba": (3, 1), "Bled": (3, 1)}), []) == "Bled"


def test_no_direction_when_the_siblings_call_at_every_next_stop_as_often():
    assert direction(NextStops(3, {"Lesce": (3, 0)}), [NextStops(1, {"Lesce": (1, 0), "Bled": (1, 1)})]) is None
    assert direction(NextStops(0, {}), []) is None


def test_no_direction_for_a_stop_served_in_several_directions():
    # Kranj AP: buses leave towards Ljubljana, Škofja Loka and Tržič; the other Kranj AP stop serves none of them.
    kranj = NextStops(
        10,
        {"Kranj Primskovo": (5, 0), "Ljubljana": (5, 2), "Stražišče": (3, 0), "Škofja Loka": (3, 2), "Tržič": (2, 2)},
    )
    assert direction(kranj, [NextStops(4, {"Kokrica": (4, 0)})]) is None


def test_a_direction_needs_the_share_and_the_departures():
    assert direction(NextStops(5, {"Bled": (3, 0), "Vrba": (2, 1)}), []) == "Bled"
    assert direction(NextStops(5, {"Bled": (2, 0), "Vrba": (2, 1), "Lesce": (1, 0)}), []) is None
    assert direction(NextStops(2, {"Bled": (2, 0)}), []) is None


def test_stops_of_the_same_name_get_directions_from_one_request_per_name():
    motis = FakeMotis({EAST: LESCE_ZP})
    found = asyncio.run(stop_directions(motis, [(EAST, "Lesce ŽP"), ("ijpp_1", "Lesce"), (WEST, "Lesce ŽP")]))
    assert found == {EAST: "Bled Petrol", "ijpp_1": None, WEST: "Radovljica"}
    assert motis.asked == [(EAST, directions.DIRECTION_WINDOW_SECONDS)]
    assert directions.DIRECTION_WINDOW_SECONDS == 2 * 3600


def test_a_stop_without_stop_times_in_the_answer_counts_no_departures():
    third = "ijpp_1126807"
    motis = FakeMotis({EAST: LESCE_ZP})
    stops = [(EAST, "Lesce ŽP"), (WEST, "Lesce ŽP"), (third, "Lesce ŽP")]
    assert asyncio.run(stop_directions(motis, stops)) == {EAST: "Bled Petrol", WEST: "Radovljica", third: None}


def test_names_are_looked_up_concurrently():
    both_asked = asyncio.Event()
    bled = [("ijpp_b1", "Bled"), ("ijpp_b2", "Bled")]

    class SlowMotis(FakeMotis):
        async def stop_times(self, stop_id: str, start: datetime, window_seconds: int) -> dict:
            answer = await super().stop_times(stop_id, start, window_seconds)
            if len(self.asked) == 2:
                both_asked.set()
            await asyncio.wait_for(both_asked.wait(), 1)
            return answer

    motis = SlowMotis({EAST: LESCE_ZP, "ijpp_b1": {"stopTimes": []}})
    found = asyncio.run(stop_directions(motis, [(EAST, "Lesce ŽP"), (WEST, "Lesce ŽP"), *bled]))
    assert found == {EAST: "Bled Petrol", WEST: "Radovljica", "ijpp_b1": None, "ijpp_b2": None}


def test_counts_are_cached_per_stop():
    motis = FakeMotis({EAST: LESCE_ZP, WEST: LESCE_ZP})
    stops = [(EAST, "Lesce ŽP"), (WEST, "Lesce ŽP")]
    asyncio.run(stop_directions(motis, stops))
    asyncio.run(stop_directions(motis, stops))
    assert len(motis.asked) == 1
    # A stop of the name not counted yet asks MOTIS once more, for the first stop of the name.
    third = "ijpp_1126807"
    asyncio.run(stop_directions(motis, [*stops, (third, "Lesce ŽP")]))
    assert motis.asked == [(EAST, directions.DIRECTION_WINDOW_SECONDS)] * 2


@pytest.mark.parametrize("error", [MotisUnavailableError("http_422"), MotisNotFoundError("unknown stop")])
def test_a_failed_lookup_leaves_the_name_without_directions_and_is_not_cached(error):
    motis = FakeMotis({EAST: error})
    stops = [(EAST, "Lesce ŽP"), (WEST, "Lesce ŽP")]
    assert asyncio.run(stop_directions(motis, stops)) == {EAST: None, WEST: None}
    motis.answers[EAST] = LESCE_ZP
    assert asyncio.run(stop_directions(motis, stops)) == {EAST: "Bled Petrol", WEST: "Radovljica"}


def test_names_not_done_by_the_deadline_get_none_and_are_not_cached(monkeypatch):
    monkeypatch.setattr(directions, "DIRECTION_DEADLINE_SECONDS", 0.05)
    slow = {"stopTimes": [stop_time("ijpp_b1", "Vrba"), stop_time("ijpp_b1", "Vrba"), stop_time("ijpp_b1", "Vrba")]}
    motis = FakeMotis({EAST: LESCE_ZP, "ijpp_b1": slow, "ijpp_b1:delay": 1})
    stops = [(EAST, "Lesce ŽP"), (WEST, "Lesce ŽP"), ("ijpp_b1", "Bled"), ("ijpp_b2", "Bled")]
    assert asyncio.run(stop_directions(motis, stops)) == {
        EAST: "Bled Petrol",
        WEST: "Radovljica",
        "ijpp_b1": None,
        "ijpp_b2": None,
    }
    motis.answers["ijpp_b1:delay"] = 0
    assert asyncio.run(stop_directions(motis, stops))["ijpp_b1"] == "Vrba"
    assert [asked for asked, _ in motis.asked] == [EAST, "ijpp_b1", "ijpp_b1"]
