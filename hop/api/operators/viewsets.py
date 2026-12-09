"""Transport operators (`/operators`)."""

from typing import Any

from fastapi_viewsets.collation import get_collation
from fastapi_viewsets.context import Context
from fastapi_viewsets.endpoint_docs import endpoint_docs
from fastapi_viewsets.list_query import ListQuery
from fastapi_viewsets.mixins import ListMixin, LookupFilter, LookupItem, LookupMixin
from pydantic import Field

from hop.api.operators.mapping import known_operators, Operator
from hop.api.stops.matching import matches_word_prefixes
from hop.motis import DATA_ATTRIBUTION


class OperatorLookupFilter(LookupFilter):
    """Operator choices by words of the name or by id."""

    q: str | None = Field(
        None,
        description=(
            "Words of the name: every word is the start of a word of the name, ignoring case and accents "
            "(`potni sz` finds `SŽ - Potniški promet`). Omit for all operators."
        ),
    )
    ids: list[int | str] | None = Field(
        None,
        description="Operator ids to return, as a repeated key (`ids=1123&ids=1161`). Omit for all operators.",
    )


@endpoint_docs(
    {
        "list_items": {
            "summary": "Transport operators",
            "description": (
                "The operators of the timetable: the companies that run its trips. Departures and journey legs "
                "name their operator by the same `id`, so a client can mark operators as favourites. Public: no "
                f"login needed.\n\n{DATA_ATTRIBUTION}"
            ),
            "response_description": "The operators, by name.",
            "parameters": {"sort": "Ordering; by name when omitted."},
        },
        "lookup": {
            "summary": "Operator choices",
            "description": (
                "Operators as choices of a search field, by name: `pk` is the operator `id`, `title` its name. Public: "
                f"no login needed.\n\n{DATA_ATTRIBUTION}"
            ),
        },
    }
)
class OperatorsViewSet(ListMixin[Operator], LookupMixin[OperatorLookupFilter, LookupItem]):
    """Transport operators of the timetable."""

    default_sort = "name:asc"
    collation = get_collation()

    async def get_list(self, context: Context, query: ListQuery) -> Any:
        records = await self.apply_sort(context, query, await known_operators.all())
        return await self.apply_pagination(context, query, records)

    async def perform_lookup(self, _context: Context) -> list[Operator]:
        operators = await known_operators.all()
        return sorted(operators, key=lambda operator: self.collation.sort_key(operator.name))

    def to_lookup_item(self, raw: Operator) -> LookupItem:
        return LookupItem(pk=raw.id, title=raw.name)

    async def filter_lookup(self, fltr: OperatorLookupFilter, items: list[LookupItem]) -> list[LookupItem]:
        if fltr.q is not None:
            items = [item for item in items if matches_word_prefixes(item.title, fltr.q)]
        if fltr.ids is not None:
            wanted = {str(pk) for pk in fltr.ids}
            items = [item for item in items if str(item.pk) in wanted]
        return items
