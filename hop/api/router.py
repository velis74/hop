"""The /api/v1 router; every viewset and plain router of the API is registered here."""

import hop.api.viewsets_config  # noqa: F401,I001 - must run before any viewset is decorated

from fastapi import APIRouter
from fastapi_viewsets.decorators import route_viewset

from hop.api.account.account_viewset import AccountViewSet
from hop.api.departures.viewsets import DeparturesViewSet
from hop.api.journeys.viewsets import JourneysViewSet
from hop.api.operators.viewsets import OperatorsViewSet
from hop.api.places.viewsets import PlacesViewSet
from hop.api.stops.viewsets import StopsViewSet
from hop.api.trips.viewsets import TripsViewSet

router = APIRouter()

route_viewset(router, base_path="/account")(AccountViewSet)
route_viewset(router, base_path="/stops", pk_field_name="id")(StopsViewSet)
route_viewset(router, base_path="/departures", pk_field_name="trip_id")(DeparturesViewSet)
route_viewset(router, base_path="/journeys")(JourneysViewSet)
route_viewset(router, base_path="/operators", pk_field_name="id")(OperatorsViewSet)
route_viewset(router, base_path="/places")(PlacesViewSet)
route_viewset(router, base_path="/trips", pk_field_name="trip_id")(TripsViewSet)
