"""Transport operators as choices of a search field (`/operators/lookup`)."""

from fastapi_viewsets.collation import get_collation
from fastapi_viewsets.context import Context
from fastapi_viewsets.endpoint_docs import endpoint_docs
from fastapi_viewsets.mixins import LookupFilter, LookupMixin
from pydantic import BaseModel, Field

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
    ids: list[str] | None = Field(
        None,
        description="Operator ids to return, as a repeated key (`ids=1123&ids=1161`). Omit for all operators.",
    )


class OperatorChoice(BaseModel):
    """An operator as a choice of a search field."""

    pk: str = Field(description="Operator id, as departures and journey legs name their operator.")
    title: str = Field(description="Name of the operator as the timetable publishes it.")


@endpoint_docs(
    {
        "lookup": {
            "summary": "Operator choices",
            "description": (
                "The operators of the timetable, the companies that run its trips, as choices of a search field, "
                "by name: `pk` is the id by which departures and journey legs name their operator, `title` its "
                f"name. Public: no login needed.\n\n{DATA_ATTRIBUTION}"
            ),
            "response_description": "The matching operators, by name.",
        },
    }
)
class OperatorsViewSet(LookupMixin[OperatorLookupFilter, OperatorChoice]):
    """Transport operators of the timetable."""

    collation = get_collation()

    async def perform_lookup(self, _context: Context) -> list[Operator]:
        operators = await known_operators.all()
        return sorted(operators, key=lambda operator: self.collation.sort_key(operator.name))

    def to_lookup_item(self, raw: Operator) -> OperatorChoice:
        return OperatorChoice(pk=raw.id, title=raw.name)

    async def filter_lookup(self, fltr: OperatorLookupFilter, items: list[OperatorChoice]) -> list[OperatorChoice]:
        if fltr.q is not None:
            items = [item for item in items if matches_word_prefixes(item.title, fltr.q)]
        # The library's filter matches `ids`; its `q` is a plain substring, so it gets none.
        return await super().filter_lookup(fltr.model_copy(update={"q": None}), items)
