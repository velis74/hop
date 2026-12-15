"""Departures from stops (`/departures`), read from MOTIS."""

from typing import Annotated, Any

from fastapi.exceptions import RequestValidationError
from fastapi_viewsets.context import Context
from fastapi_viewsets.endpoint_docs import endpoint_docs
from fastapi_viewsets.exceptions import DfViewSetError
from fastapi_viewsets.list_query import ListQuery
from fastapi_viewsets.mixins import ListMixin
from fastapi_viewsets.response_classes import error_entry, merge_responses
from pydantic import AwareDatetime, BaseModel, Field

from hop.api.departures.mapping import Departure, departures_from_stops, UnknownStopError
from hop.api.operators.mapping import known_operators
from hop.motis import attribution_section, DATA_ATTRIBUTION, ERROR_NAMESPACE, get_motis, MOTIS_UNAVAILABLE_RESPONSE


class StopNotFoundError(DfViewSetError):
    """The timetable has no stop with this id."""

    def __init__(self, stop_id: str):
        super().__init__(404, f"Stop {stop_id} not found", f"{ERROR_NAMESPACE}.stop_not_found", {"stop_id": stop_id})


MAX_STOPS = 10
MAX_WINDOW_MINUTES = 240


class DeparturesFilter(BaseModel):
    stop_id: list[Annotated[str, Field(min_length=1)]] = Field(
        min_length=1,
        max_length=MAX_STOPS,
        description=(
            "Ids of the stops, as `/stops` and `/stops/nearby` return them; repeat the key for each stop "
            f"(`?stop_id=a&stop_id=b`), 1 to {MAX_STOPS} stops."
        ),
    )
    destination: str | None = Field(
        None,
        description=(
            "Only departures that call at a matching stop later on, not only at the terminus. Every word of it must "
            "be the start of a word of the stop's name, ignoring case and accents."
        ),
    )
    start: AwareDatetime | None = Field(
        None,
        description=(
            "Start of the window: ISO 8601 time with an offset (`2026-11-29T10:00:00+01:00`); now when omitted. It "
            "may lie in the past. A time without an offset is a validation error."
        ),
    )
    window_minutes: int = Field(
        60,
        ge=1,
        le=MAX_WINDOW_MINUTES,
        description=f"Length of the window from `start`, in minutes, 1 to {MAX_WINDOW_MINUTES}.",
    )
    line: str | None = Field(
        None,
        description=(
            "Only departures of this line or train: its `line` equals this ignoring case and spaces (`lpv2418` "
            "matches `LPV 2418`). Digits only also match the last word of the line when that word is a number "
            "(`2418` matches `LPV 2418`, `48` does not match `148`). No match is an empty list; blank does not filter."
        ),
    )
    include_cancelled: bool = Field(
        False,
        description=(
            "Whether to list cancelled departures too, with `cancelled` true. A cancelled departure counts by its "
            "scheduled departure."
        ),
    )


START_WITHOUT_OFFSET = RequestValidationError(
    [
        {
            "type": "timezone_aware",
            "loc": ("query", "start"),
            "msg": "Input should have timezone info",
            "input": "2026-11-29T10:00:00",
        }
    ]
)


@endpoint_docs(
    {
        "list_items": {
            "summary": "Departures from stops",
            "description": (
                "Departures from the stops whose expected departure (the scheduled one where there is no real-time "
                "data) lies from `start` (now when omitted) to `window_minutes` later, merged in order of that "
                "departure. A stop's departures are those from it and, for a station, from its child stops "
                "(platforms); each departure names the stop it leaves from and is listed once, also when two of the "
                "requested stops include it. When the timetable cannot answer the whole window of a busy stop, the "
                "list ends earlier: the window is halved, down to 15 minutes, until the timetable answers it. "
                "Cancelled departures are left out unless `include_cancelled` is true; a cancelled departure counts "
                "by its scheduled departure. A departure of a ride that has already arrived carries its scheduled "
                "times without real-time data. Public: no login needed.\n\n"
                f"{attribution_section(DATA_ATTRIBUTION)}"
            ),
            "response_description": "The departures, in order of departure.",
            "parameters": {"sort": "Ordering; by departure time when omitted."},
            "responses": merge_responses(
                error_entry(
                    404,
                    "A stop id is unknown (the first one in `detail_params.stop_id`): `hop.stop_not_found`.",
                    StopNotFoundError("ijpp_0"),
                ),
                error_entry(
                    422,
                    (
                        "A parameter is invalid: `fastapi-viewsets.validation_failed`, with the failure under the "
                        "parameter's name in `field_errors`, e.g. `start` without an offset, `window_minutes` outside "
                        f"1 to {MAX_WINDOW_MINUTES}, or no `stop_id` or more than {MAX_STOPS}."
                    ),
                    start_without_offset=START_WITHOUT_OFFSET,
                ),
                MOTIS_UNAVAILABLE_RESPONSE,
            ),
        }
    }
)
class DeparturesViewSet(ListMixin[Departure, DeparturesFilter]):
    """Departures from stops with real-time delays where the operator publishes them."""

    async def get_list(self, context: Context, query: ListQuery) -> Any:
        fltr: DeparturesFilter = query.fltr
        try:
            records = await departures_from_stops(
                get_motis(),
                fltr.stop_id,
                destination=fltr.destination,
                window_minutes=fltr.window_minutes,
                start=fltr.start,
                line=fltr.line,
                include_cancelled=fltr.include_cancelled,
            )
        except UnknownStopError as error:
            raise StopNotFoundError(error.stop_id) from None
        known_operators.remember(record.operator for record in records)
        records = await self.apply_sort(context, query, records)
        return await self.apply_pagination(context, query, records)
