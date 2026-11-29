"""Places (stops, addresses, settlements) from MOTIS geocode matches."""

import asyncio

from enum import StrEnum
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, Field

from hopwatch.api.departures.mapping import place_modes, stop_zone, TransportMode
from hopwatch.api.stops.linking import distance_m
from hopwatch.api.stops.matching import matches_word_prefixes
from hopwatch.api.stops.viewsets import resolve_station_stop, Stop
from hopwatch.motis import JsonObject, MotisClient

SETTLEMENT_CATEGORIES = frozenset(
    {"city", "town", "village", "hamlet", "isolated_dwelling", "suburb", "quarter", "neighbourhood", "place_6"}
)
"""MOTIS `PLACE` categories that are settlements or parts of one (`place_6` is a city); other places are dropped."""


class PlaceKind(StrEnum):
    STOP = "stop"
    PLACE = "place"
    ADDRESS = "address"


class Place(BaseModel):
    """A stop, a town or other settlement, or an address."""

    kind: PlaceKind = Field(
        description="`stop` (a public transport stop), `place` (a city, town, village or part of one) or `address`."
    )
    id: str | None = Field(
        description=(
            "Stop id for a stop (`ijpp_1123395`); OpenStreetMap id for a place (`node/862116228`); `null` for an "
            "address."
        )
    )
    name: str = Field(description="Name of the stop or place, or the street and house number of an address.")
    area: str | None = Field(
        description="Municipality the place lies in (`Bled`, `Radovljica`); `null` when none is known."
    )
    lat: float = Field(description="Latitude (WGS 84).")
    lon: float = Field(description="Longitude (WGS 84).")
    time_zone: str | None = Field(
        description="IANA time zone of the place (`Europe/Ljubljana`); `null` when none is known."
    )
    modes: list[TransportMode] = Field(
        description=(
            "Kinds of vehicle that serve a stop, in the order rail, bus, tram, other; empty for places and addresses "
            "and when unknown."
        )
    )


class ReversePlace(Place):
    """A place near the requested position."""

    distance_m: int = Field(description="Distance from the requested position in metres.")


def place_kind(match: JsonObject) -> PlaceKind | None:
    """The kind of a MOTIS match; None for a match that is not listed (a place outside `SETTLEMENT_CATEGORIES`)."""
    match match.get("type"):
        case "STOP" if match.get("id"):
            return PlaceKind.STOP
        case "ADDRESS":
            return PlaceKind.ADDRESS
        case "PLACE" if match.get("id") and match.get("category") in SETTLEMENT_CATEGORIES:
            return PlaceKind.PLACE
    return None


def default_area(match: JsonObject) -> str | None:
    """Name of the match's default area (MOTIS `areas[].default`); None when it has none."""
    return next((area["name"] for area in match.get("areas") or [] if area.get("default") and area.get("name")), None)


def known_zone(name: str | None) -> str | None:
    """`name` when it is an IANA time zone, else None."""
    if not name:
        return None
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return None
    return name


def place_from_match(match: JsonObject, kind: PlaceKind) -> Place:
    return Place(
        kind=kind,
        id=match.get("id") or None,
        name=match["name"],
        area=default_area(match),
        lat=match["lat"],
        lon=match["lon"],
        time_zone=known_zone(match.get("tz")),
        modes=place_modes(match.get("modes")) if kind is PlaceKind.STOP else [],
    )


def _key(place: Place) -> tuple[str, ...]:
    # Addresses have no id: one with the same name in the same area is the same choice for the user.
    if place.kind is PlaceKind.ADDRESS:
        return place.kind, place.name, place.area or ""
    return place.kind, place.id or ""


def candidate_places(matches: list[JsonObject], query: str | None = None) -> list[Place]:
    """
    The listed matches (`place_kind`) in MOTIS's order, each once; with `query`, only those whose name matches it word
    by word (`matches_word_prefixes`).
    """
    places: dict[tuple[str, ...], Place] = {}
    for match in matches:
        kind = place_kind(match)
        if (
            kind is None
            or not match.get("name")
            or (query is not None and not matches_word_prefixes(match["name"], query))
        ):
            continue
        place = place_from_match(match, kind)
        places.setdefault(_key(place), place)
    return list(places.values())


async def station_places(motis: MotisClient, places: list[Place]) -> list[Place]:
    """
    `places` with every stop replaced by its station stop (`resolve_station_stop`), keeping its area and time zone,
    each once, in order.
    """

    async def resolve(place: Place) -> Place:
        if place.kind is not PlaceKind.STOP or place.id is None:
            return place
        stop = Stop(
            id=place.id,
            name=place.name,
            lat=place.lat,
            lon=place.lon,
            modes=place.modes,
            time_zone=stop_zone(place.time_zone).key,
        )
        station = await resolve_station_stop(motis, stop)
        return place.model_copy(
            update={
                "id": station.id,
                "name": station.name,
                "lat": station.lat,
                "lon": station.lon,
                "modes": station.modes,
            }
        )

    unique: dict[tuple[str, ...], Place] = {}
    for place in await asyncio.gather(*(resolve(place) for place in places)):
        unique.setdefault(_key(place), place)
    return list(unique.values())


def with_distance(place: Place, lat: float, lon: float) -> ReversePlace:
    return ReversePlace(**place.model_dump(), distance_m=round(distance_m(lat, lon, place.lat, place.lon)))


def _distance(place: ReversePlace) -> int:
    return place.distance_m


def nearest_places(
    stops: list[Place], others: list[Place], lat: float, lon: float, stop_radius_m: int, limit: int
) -> list[ReversePlace]:
    """
    The stops within `stop_radius_m` of the position, nearest first, then the other places nearest first, at most
    `limit`.
    """
    near_stops = [
        stop for stop in (with_distance(place, lat, lon) for place in stops) if stop.distance_m <= stop_radius_m
    ]
    rest = [with_distance(place, lat, lon) for place in others if place.kind is not PlaceKind.STOP]
    return (sorted(near_stops, key=_distance) + sorted(rest, key=_distance))[:limit]
