"""One ride of a vehicle (`/trips/{trip_id}`) and its state between two stops (`/trips/{trip_id}/status`), read from
MOTIS."""

from typing import Annotated

from fastapi import APIRouter, Query
from fastapi.exceptions import RequestValidationError
from fastapi_viewsets.context import Context
from fastapi_viewsets.endpoint_docs import endpoint_docs
from fastapi_viewsets.exceptions import DfViewSetError
from fastapi_viewsets.mixins import RetrieveMixin
from fastapi_viewsets.response_classes import error_entry, merge_responses
from pydantic import AwareDatetime, BaseModel, Field

from hopwatch.api.operators.mapping import known_operators
from hopwatch.api.trips.mapping import ride_status_from, RideStatus, StopNotOnTripError, Trip, trip_from
from hopwatch.motis import (
    attribution_section,
    DATA_ATTRIBUTION,
    ERROR_NAMESPACE,
    get_motis,
    MOTIS_UNAVAILABLE_RESPONSE,
    MotisNotFoundError,
)


class TripNotFoundError(DfViewSetError):
    """The timetable has no trip with this id."""

    def __init__(self, trip_id: str):
        super().__init__(404, f"Trip {trip_id} not found", f"{ERROR_NAMESPACE}.trip_not_found", {"trip_id": trip_id})


class StopNotOnRideError(DfViewSetError):
    """The ride does not call at the stop, or calls at the exit stop only before the boarding stop."""

    def __init__(self, trip_id: str, stop_id: str):
        super().__init__(
            404,
            f"Trip {trip_id} does not call at stop {stop_id}",
            f"{ERROR_NAMESPACE}.stop_not_on_trip",
            {"trip_id": trip_id, "stop_id": stop_id},
        )


class RideStatusQuery(BaseModel):
    from_stop_id: str = Field(
        min_length=1, description="Id of the boarding stop, as the ride lists it in `stops` of `/trips/{trip_id}`."
    )
    to_stop_id: str | None = Field(
        None,
        min_length=1,
        description="Id of the exit stop, called at after the boarding stop; the ride's last stop when omitted.",
    )
    at: AwareDatetime | None = Field(
        None,
        description=(
            "Scheduled departure from the boarding stop, ISO 8601 with an offset (`2026-11-29T10:08:00+01:00`); picks "
            "the call when the ride calls at `from_stop_id` more than once (else the first call is taken), and the "
            "call scheduled to depart then when the ride does not call at `from_stop_id` itself, as for a station "
            "whose platforms have their own stop ids. A time without an offset is a validation error."
        ),
    )


EXAMPLE_TRIP_ID = "20261127_15:05_ijpp_0"

STATUS_VALIDATION_FAILED = RequestValidationError(
    [
        {"type": "missing", "loc": ("query", "from_stop_id"), "msg": "Field required", "input": None},
        {
            "type": "timezone_aware",
            "loc": ("query", "at"),
            "msg": "Input should have timezone info",
            "input": "2026-11-29T10:08:00",
        },
    ]
)


@endpoint_docs(
    {
        "retrieve": {
            "summary": "One ride",
            "description": (
                "One ride of a vehicle, as departures and journey legs name it by `trip_id`: line, operator, "
                "amenities, the path and every stop in order with scheduled and expected times, platform and "
                "delay. Real-time delays where the operator publishes them. Public: no login needed.\n\n"
                f"{attribution_section(DATA_ATTRIBUTION)}"
            ),
            "response_description": "The ride.",
            "parameters": {"pk": "Trip id of a departure or journey leg; valid for its service day."},
            "responses": merge_responses(
                error_entry(
                    404,
                    (
                        "No ride has the trip id (`detail_params.trip_id`): `hopwatch.trip_not_found`; this includes "
                        "a malformed id, a service day the ride does not run on and an id of a replaced timetable."
                    ),
                    TripNotFoundError(EXAMPLE_TRIP_ID),
                ),
                MOTIS_UNAVAILABLE_RESPONSE,
            ),
        },
        "ride_status": {
            "summary": "State of one ride between two stops",
            "description": (
                "Whether a ride is upcoming, has departed from the boarding stop, has arrived at the exit stop or is "
                "cancelled, with the calls at both stops (scheduled and expected times in the stop's time zone, "
                "delay, platform, cancelled stop), without the path. The boarding stop is `from_stop_id`, the call "
                "scheduled to depart at `at` when the ride calls there more than once, or the call scheduled to "
                "depart at `at` when the ride does not call at `from_stop_id` itself (a station whose platforms have "
                "their own stop ids); the exit stop is the first call at `to_stop_id` after it, else the last stop. "
                "A ride that has arrived answers with its scheduled times and `real_time` false; a ride of an earlier "
                "service day is answered as long as the timetable holds it. Real-time delays where the operator "
                "publishes them. Public: no login needed.\n\n"
                f"{attribution_section(DATA_ATTRIBUTION)}"
            ),
            "response_description": "The state of the ride.",
            "parameters": {
                "pk": (
                    "Trip id of a departure or journey leg; valid for its service day. An unknown or malformed id is "
                    "`hopwatch.trip_not_found`."
                )
            },
            "responses": merge_responses(
                error_entry(
                    404,
                    (
                        "No ride has the trip id (`detail_params.trip_id`): `hopwatch.trip_not_found`; this includes "
                        "a malformed id, a service day the ride does not run on and an id of a replaced timetable. "
                        "The ride neither calls at `from_stop_id` nor departs anywhere at `at`, does not call at "
                        "`to_stop_id`, or calls at `to_stop_id` only before the boarding stop "
                        "(`detail_params.trip_id`, `detail_params.stop_id`): `hopwatch.stop_not_on_trip`."
                    ),
                    TripNotFoundError(EXAMPLE_TRIP_ID),
                    StopNotOnRideError("20261127_15:05_ijpp_462146", "ijpp_1168813"),
                ),
                error_entry(
                    422,
                    (
                        "A parameter is invalid: `fastapi-viewsets.validation_failed`, with the failure under the "
                        "parameter's name in `field_errors`, e.g. a missing `from_stop_id` or an `at` without an "
                        "offset."
                    ),
                    missing_stop_and_offset=STATUS_VALIDATION_FAILED,
                ),
                MOTIS_UNAVAILABLE_RESPONSE,
            ),
        },
    }
)
class TripsViewSet(RetrieveMixin[str, Trip]):
    """One ride of a vehicle with all its stops, and its state between two stops."""

    __router = APIRouter()

    @__router.get("/{pk}/status")
    async def ride_status(self, pk: str, query: Annotated[RideStatusQuery, Query()]) -> RideStatus:
        try:
            status = ride_status_from(await get_motis().trip(pk), pk, query.from_stop_id, query.to_stop_id, query.at)
        except MotisNotFoundError:
            status = None
        except StopNotOnTripError as error:
            raise StopNotOnRideError(pk, error.stop_id) from None
        if status is None:
            raise TripNotFoundError(pk)
        return status

    async def perform_retrieve(self, context: Context, pk: str) -> Trip:  # noqa: ARG002 - the mixin's signature
        try:
            trip = trip_from(await get_motis().trip_details(pk), pk)
        except MotisNotFoundError:
            trip = None
        if trip is None:
            raise TripNotFoundError(pk)
        known_operators.remember([trip.operator])
        return trip
