"""Directions that tell apart stops of the same name (`Lesce ŽP` on two sides of a road) by where vehicles go."""

import asyncio

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, UTC

from hop.api.departures.mapping import departs_from, stop_names
from hop.motis import JsonObject, MotisClient, MotisNotFoundError, MotisUnavailableError, TtlCache

NEXT_STOPS_COUNTED = 3
DIRECTION_WINDOW_SECONDS = 3 * 3600
DIRECTION_TTL_SECONDS = 3 * 3600
DIRECTION_MAX_ENTRIES = 5000

TIE_MARGIN = 0.05
"""Shares of departures closer than this count as equal when choosing a direction."""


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
    alphabetically. None when no next stop has a larger share at `own` than at every sibling.
    """
    scores = {name: _share(own, name) - max((_share(s, name) for s in siblings), default=0.0) for name in own.counts}
    best = max(scores.values(), default=0.0)
    if best <= 0:
        return None
    candidates = [(-own.counts[name][1], name) for name, score in scores.items() if score >= best - TIE_MARGIN]
    return min(candidates)[1]


direction_cache = TtlCache(DIRECTION_TTL_SECONDS, DIRECTION_MAX_ENTRIES)
"""`next_stop_counts` of a stop, by stop id."""


async def load_next_stop_counts(motis: MotisClient, stop_id: str, stop_name: str) -> NextStops:
    """`next_stop_counts` of the stop's departures in the next `DIRECTION_WINDOW_SECONDS`."""
    response = await motis.stop_times(stop_id, datetime.now(UTC), DIRECTION_WINDOW_SECONDS)
    return next_stop_counts(stop_id, stop_name, response.get("stopTimes") or [])


async def cached_next_stop_counts(motis: MotisClient, stop_id: str, stop_name: str) -> NextStops | None:
    """`next_stop_counts` of the stop, cached; None when MOTIS does not answer them."""
    try:
        return await direction_cache.get_or_load(stop_id, lambda: load_next_stop_counts(motis, stop_id, stop_name))
    except (MotisUnavailableError, MotisNotFoundError):
        return None


async def stop_directions(motis: MotisClient, stops: Sequence[tuple[str, str]]) -> dict[str, str | None]:
    """
    `direction` of every stop `(id, name)` that shares its name with another of `stops`, by stop id, looked up
    concurrently; None for a stop with a unique name and for a stop whose own or siblings' counts MOTIS does not
    answer.
    """
    by_name: dict[str, list[str]] = {}
    for stop_id, name in stops:
        by_name.setdefault(name, []).append(stop_id)
    shared = [(stop_id, name) for name, ids in by_name.items() if len(ids) > 1 for stop_id in ids]
    found = await asyncio.gather(*(cached_next_stop_counts(motis, stop_id, name) for stop_id, name in shared))
    counts = {stop_id: result for (stop_id, _), result in zip(shared, found, strict=True)}
    directions: dict[str, str | None] = {stop_id: None for stop_id, _ in stops}
    for stop_id, name in shared:
        own = counts[stop_id]
        siblings = [counts[sibling] for sibling in by_name[name] if sibling != stop_id]
        known = [sibling for sibling in siblings if sibling is not None]
        if own is not None and len(known) == len(siblings):
            directions[stop_id] = direction(own, known)
    return directions
