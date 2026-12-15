"""Directions that tell apart stops of the same name (`Lesce ŽP` on two sides of a road) by where vehicles go."""

import asyncio

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, UTC

from hop.api.departures.mapping import departs_from, stop_names
from hop.motis import JsonObject, MotisClient, MotisNotFoundError, MotisUnavailableError, TtlCache

NEXT_STOPS_COUNTED = 3
DIRECTION_WINDOW_SECONDS = 2 * 3600
DIRECTION_TTL_SECONDS = 3 * 3600
DIRECTION_MAX_ENTRIES = 5000
DIRECTION_DEADLINE_SECONDS = 2.0
"""Time the directions of one nearby request may take; stops whose direction is not known by then get None."""

TIE_MARGIN = 0.05
"""Shares of departures closer than this count as equal when choosing a direction."""
MIN_DIRECTION_SHARE = 0.6
"""Share of a stop's departures that must call at its direction."""
MIN_DIRECTION_DEPARTURES = 3
"""Departures a stop needs in the window to get a direction."""


@dataclass(frozen=True)
class NextStops:
    """The departures counted from a stop and, by name of a next stop, how many call at it and its latest position."""

    departures: int
    counts: dict[str, tuple[int, int]]


def next_stop_counts(stop_id: str, stop_name: str, stop_times: list[JsonObject]) -> NextStops:
    """
    The first `NEXT_STOPS_COUNTED` stops (other than `stop_name`) of every stop time that departs from `stop_id`,
    counted by name.
    """
    departures = 0
    counts: dict[str, tuple[int, int]] = {}
    for stop_time in stop_times:
        if not departs_from(stop_time, stop_id):
            continue
        departures += 1
        names = [name for name in dict.fromkeys(stop_names(stop_time.get("nextStops") or [])) if name != stop_name]
        for position, name in enumerate(names[:NEXT_STOPS_COUNTED]):
            count, latest = counts.get(name, (0, position))
            counts[name] = (count + 1, max(latest, position))
    return NextStops(departures, counts)


def _share(stops: NextStops, name: str) -> float:
    return stops.counts.get(name, (0, 0))[0] / stops.departures if stops.departures else 0.0


def direction(own: NextStops, siblings: Sequence[NextStops]) -> str | None:
    """
    The next stop whose share of `own`'s departures exceeds its largest share among `siblings` the most. Shares within
    `TIE_MARGIN` of the best count as equal: then the stop later in the trip (further along the way), then the first
    alphabetically. None when no next stop has a larger share at `own` than at every sibling, when `own` has fewer
    than `MIN_DIRECTION_DEPARTURES` departures and when the chosen stop's share of them is below
    `MIN_DIRECTION_SHARE` (a stop served in several directions).
    """
    if own.departures < MIN_DIRECTION_DEPARTURES:
        return None
    scores = {name: _share(own, name) - max((_share(s, name) for s in siblings), default=0.0) for name in own.counts}
    best = max(scores.values(), default=0.0)
    if best <= 0:
        return None
    candidates = [(-own.counts[name][1], name) for name, score in scores.items() if score >= best - TIE_MARGIN]
    chosen = min(candidates)[1]
    return chosen if _share(own, chosen) >= MIN_DIRECTION_SHARE else None


direction_cache = TtlCache(DIRECTION_TTL_SECONDS, DIRECTION_MAX_ENTRIES)
"""`next_stop_counts` of a stop, by stop id."""


async def name_next_stop_counts(motis: MotisClient, name: str, stop_ids: Sequence[str]) -> list[NextStops]:
    """
    `next_stop_counts` of every stop of `stop_ids` (all named `name`), cached per stop. The stops not cached are
    counted from one MOTIS answer for the first stop of `stop_ids`, which holds the stop times of every stop of a
    similar name; a stop without stop times in it counts no departures.
    """
    answer: asyncio.Future[JsonObject] | None = None

    async def load(stop_id: str) -> NextStops:
        nonlocal answer
        if answer is None:
            answer = asyncio.ensure_future(motis.stop_times(stop_ids[0], datetime.now(UTC), DIRECTION_WINDOW_SECONDS))
        response = await answer
        return next_stop_counts(stop_id, name, response.get("stopTimes") or [])

    return [await direction_cache.get_or_load(stop_id, lambda stop_id=stop_id: load(stop_id)) for stop_id in stop_ids]


async def name_directions(motis: MotisClient, name: str, stop_ids: Sequence[str]) -> dict[str, str | None]:
    """`direction` of every stop of `stop_ids` (all named `name`) against the others; None without a MOTIS answer."""
    try:
        counts = await name_next_stop_counts(motis, name, stop_ids)
    except (MotisUnavailableError, MotisNotFoundError):
        return dict.fromkeys(stop_ids)
    return {
        stop_id: direction(own, [*counts[:index], *counts[index + 1 :]])
        for index, (stop_id, own) in enumerate(zip(stop_ids, counts, strict=True))
    }


async def stop_directions(motis: MotisClient, stops: Sequence[tuple[str, str]]) -> dict[str, str | None]:
    """
    `direction` of every stop `(id, name)` that shares its name with another of `stops`, by stop id; the names are
    looked up concurrently, one `stop_times` call each, within `DIRECTION_DEADLINE_SECONDS`. None for a stop with a
    unique name, for a name whose stop times MOTIS does not answer and for a name not done by the deadline.
    """
    by_name: dict[str, list[str]] = {}
    for stop_id, name in stops:
        by_name.setdefault(name, []).append(stop_id)
    directions: dict[str, str | None] = {stop_id: None for stop_id, _ in stops}
    shared = {name: ids for name, ids in by_name.items() if len(ids) > 1}
    lookups = [asyncio.ensure_future(name_directions(motis, name, ids)) for name, ids in shared.items()]
    if not lookups:
        return directions
    done, pending = await asyncio.wait(lookups, timeout=DIRECTION_DEADLINE_SECONDS)
    for lookup in pending:
        lookup.cancel()
    await asyncio.gather(*pending, return_exceptions=True)
    for lookup in done:
        directions.update(lookup.result())
    return directions
