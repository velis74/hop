"""Place search (`/places`) and places near a position (`/places/reverse`), read from MOTIS."""

import asyncio

from typing import Annotated, Any, Self

from fastapi.exceptions import RequestValidationError
from fastapi_viewsets.context import Context
from fastapi_viewsets.decorators import ViewSetRouter
from fastapi_viewsets.endpoint_docs import endpoint_docs
from fastapi_viewsets.list_query import ListQuery
from fastapi_viewsets.mixins import ListMixin
from fastapi_viewsets.response_classes import error_entry, merge_responses
from pydantic import BaseModel, Field, model_validator, StringConstraints, ValidationError
from pydantic_core import InitErrorDetails

from hopwatch.api.places.mapping import (
    candidate_places,
    nearest_places,
    Place,
    PlaceKind,
    ReversePlace,
    station_places,
)
from hopwatch.api.stops.viewsets import ONE_STOP_PER_STATION
from hopwatch.motis import get_motis, MOTIS_UNAVAILABLE_RESPONSE

SEARCH_LIMIT = 20
# Candidates asked from MOTIS's fuzzy search before the kinds and the word-prefix match narrow them to SEARCH_LIMIT.
SEARCH_CANDIDATES = 100
# How strongly `lat`/`lon` pull matches near them forward (MOTIS `placeBias`; 1 barely changes the order).
SEARCH_BIAS_WEIGHT = 5
REVERSE_LIMIT = 5
REVERSE_STOP_RADIUS_M = 300
REVERSE_STOP_CANDIDATES = 10
REVERSE_CANDIDATES = 20

PLACE_KINDS = (
    "Stops, towns and other settlements (cities, towns, villages, hamlets and their parts) and addresses; shops, "
    "restaurants and other points of interest are not listed."
)


def _invalid(field: str, error_type: str, message: str, **ctx: Any) -> RequestValidationError:
    error: dict[str, Any] = {"type": error_type, "loc": ("query", field), "msg": message}
    if ctx:
        error["ctx"] = ctx
    return RequestValidationError([error])


SEARCH_RESPONSES = merge_responses(
    error_entry(
        422,
        "`q` is shorter than 2 characters, or only one of `lat` and `lon` is given (the error is on the missing one), "
        "or a coordinate is out of range: `fastapi-viewsets.validation_failed`.",
        short_query=_invalid("q", "string_too_short", "String should have at least 2 characters", min_length=2),
        lat_without_lon=_invalid("lon", "missing", "Field required"),
    ),
    MOTIS_UNAVAILABLE_RESPONSE,
)

REVERSE_RESPONSES = merge_responses(
    error_entry(
        422,
        "`lat` or `lon` is missing or out of range: `fastapi-viewsets.validation_failed`.",
        missing_lon=_invalid("lon", "missing", "Field required"),
        lat_out_of_range=_invalid("lat", "less_than_equal", "Input should be less than or equal to 90", le=90),
    ),
    MOTIS_UNAVAILABLE_RESPONSE,
)


class PlaceSearchFilter(BaseModel):
    q: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2)] = Field(
        description=(
            "Search text, at least 2 characters without the surrounding spaces. Every word of it must be the start "
            "of a word of the place's name, ignoring case and accents (`bled` finds `Bled` and `Lesce-Bled`)."
        ),
    )
    lat: float | None = Field(
        None, ge=-90, le=90, description="Latitude (WGS 84) of a position to list places near it first; with `lon`."
    )
    lon: float | None = Field(
        None, ge=-180, le=180, description="Longitude (WGS 84) of a position to list places near it first; with `lat`."
    )

    @model_validator(mode="after")
    def both_coordinates(self) -> Self:
        if (self.lat is None) != (self.lon is None):
            missing = "lat" if self.lat is None else "lon"
            raise ValidationError.from_exception_data(
                type(self).__name__, [InitErrorDetails(type="missing", loc=(missing,), input=None)]
            )
        return self

    @property
    def bias(self) -> tuple[float, float] | None:
        return None if self.lat is None or self.lon is None else (self.lat, self.lon)


class ReversePlacesFilter(BaseModel):
    lat: float = Field(ge=-90, le=90, description="Latitude of the position (WGS 84).")
    lon: float = Field(ge=-180, le=180, description="Longitude of the position (WGS 84).")


@endpoint_docs(
    {
        "list_items": {
            "summary": "Places near a position",
            "description": (
                f"At most {REVERSE_LIMIT} places near the position: first the stops within {REVERSE_STOP_RADIUS_M} m, "
                f"nearest first, then the nearest addresses and settlements, nearest first. {ONE_STOP_PER_STATION} "
                f"{PLACE_KINDS} A position without places near it answers an empty list. Public: no login needed."
            ),
            "response_description": "The places, stops first, each group nearest first.",
            "parameters": {"sort": "Ordering; stops first, each group nearest first when omitted."},
            "responses": REVERSE_RESPONSES,
        }
    }
)
class ReversePlacesViewSet(ListMixin[ReversePlace, ReversePlacesFilter]):
    """Places near a position."""

    async def get_list(self, context: Context, query: ListQuery) -> Any:
        fltr: ReversePlacesFilter = query.fltr
        motis = get_motis()
        stop_matches, matches = await asyncio.gather(
            motis.reverse_geocode(fltr.lat, fltr.lon, REVERSE_STOP_CANDIDATES, match_type="STOP"),
            motis.reverse_geocode(fltr.lat, fltr.lon, REVERSE_CANDIDATES),
        )
        stops = [place for place in candidate_places(stop_matches) if place.kind is PlaceKind.STOP]
        others = [place for place in candidate_places(matches) if place.kind is not PlaceKind.STOP]
        records = nearest_places(
            await station_places(motis, stops), others, fltr.lat, fltr.lon, REVERSE_STOP_RADIUS_M, REVERSE_LIMIT
        )
        records = await self.apply_sort(context, query, records)
        return await self.apply_pagination(context, query, records)


@endpoint_docs(
    {
        "list_items": {
            "summary": "Search places by name",
            "description": (
                f"Places whose name matches `q`, best match first, at most {SEARCH_LIMIT}; with `lat` and `lon`, "
                f"places near that position come first. Used to choose a stay of a journey. {PLACE_KINDS} "
                f"{ONE_STOP_PER_STATION} Public: no login needed."
            ),
            "response_description": "The matching places, best match first.",
            "parameters": {"sort": "Ordering; best match first when omitted."},
            "responses": SEARCH_RESPONSES,
        }
    }
)
class PlacesViewSet(ListMixin[Place, PlaceSearchFilter]):
    """Places to travel to: stops, settlements and addresses, by name and near a position."""

    __router = ViewSetRouter()
    __router.sub_viewset("reverse", ReversePlacesViewSet)

    async def get_list(self, context: Context, query: ListQuery) -> Any:
        fltr: PlaceSearchFilter = query.fltr
        motis = get_motis()
        matches = await motis.geocode(fltr.q, SEARCH_CANDIDATES, bias=fltr.bias, bias_weight=SEARCH_BIAS_WEIGHT)
        records = (await station_places(motis, candidate_places(matches, fltr.q)))[:SEARCH_LIMIT]
        records = await self.apply_sort(context, query, records)
        return await self.apply_pagination(context, query, records)
