import httpx
import pytest

from hopwatch.api.stops.matching import words
from hopwatch.conftest import sample

LAT, LON = 46.0584, 14.5127


def reverse_geocode(stops: list, matches: list):
    """The answer of MOTIS reverse geocoding: `stops` to the request for stops, `matches` to the other one."""

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=stops if request.url.params.get("type") == "STOP" else matches)

    return handler


def test_search_lists_the_town_and_the_stop_of_bled(api, motis):
    motis.answer("/api/v1/geocode", sample("geocode-places.json"))
    motis.answer("/api/v6/map/stops", [])

    response = api.get("/api/v1/places", params={"q": "Bled"})

    assert response.status_code == 200
    places = response.json()
    assert {"kind": "place", "name": "Bled", "area": "Bled"}.items() <= next(
        place for place in places if place["kind"] == "place" and place["name"] == "Bled"
    ).items()
    assert any(place["kind"] == "stop" and place["id"] == "ijpp_1123395" for place in places)
    assert len(places) <= 20
    assert set(places[0]) == {"kind", "id", "name", "area", "lat", "lon", "time_zone", "modes"}
    (request,) = motis.requests_to("/api/v1/geocode")
    assert request.url.params["text"] == "Bled"
    assert request.url.params["numResults"] == "100"
    assert "type" not in request.url.params
    assert "place" not in request.url.params


def test_search_lists_only_names_with_a_word_starting_with_the_query(api, motis):
    motis.answer("/api/v1/geocode", sample("geocode-places.json"))
    motis.answer("/api/v6/map/stops", [])

    places = api.get("/api/v1/places", params={"q": "Bled"}).json()

    for place in places:
        assert any(word.startswith("bled") for word in words(place["name"])), place["name"]


def test_search_drops_points_of_interest_and_untagged_places(api, motis):
    motis.answer("/api/v1/geocode", sample("geocode-places.json"))
    motis.answer("/api/v6/map/stops", [])

    names = {place["name"] for place in api.get("/api/v1/places", params={"q": "Bled"}).json()}

    assert not names & {"Pub Bled", "Bar Bled", "SPAR Bled", "Lake Bled", "LIP Bled", "Insel Bled"}


def test_search_gives_the_station_stop_of_a_platform_of_another_timetable(api, motis):
    motis.answer("/api/v1/geocode", sample("geocode-places-lesce-bled.json"))
    motis.answer("/api/v6/map/stops", sample("map-stops-lesce-bled.json"))

    places = api.get("/api/v1/places", params={"q": "Lesce-Bled"}).json()

    stops = [place for place in places if place["kind"] == "stop"]
    assert stops[0] | {"lat": None, "lon": None} == {
        "kind": "stop",
        "id": "ijpp_1122816",
        "name": "Lesce-Bled",
        "area": "Radovljica",
        "lat": None,
        "lon": None,
        "time_zone": "Europe/Ljubljana",
        "modes": ["rail"],
    }
    assert "de-delfi_000007900002" not in {place["id"] for place in places}


def test_search_lists_an_address_without_id(api, motis):
    motis.answer(
        "/api/v1/geocode",
        [
            {
                "type": "ADDRESS",
                "name": "Ljubljanska cesta 5",
                "id": "",
                "lat": 46.3688215,
                "lon": 14.1103788,
                "areas": [{"name": "Bled", "default": True}],
            }
        ],
    )

    places = api.get("/api/v1/places", params={"q": "ljubljanska 5"}).json()

    assert places == [
        {
            "kind": "address",
            "id": None,
            "name": "Ljubljanska cesta 5",
            "area": "Bled",
            "lat": 46.3688215,
            "lon": 14.1103788,
            "time_zone": None,
            "modes": [],
        }
    ]


def test_search_biases_towards_the_position(api, motis):
    motis.answer("/api/v1/geocode", [])

    response = api.get("/api/v1/places", params={"q": "Bled", "lat": LAT, "lon": LON})

    assert response.json() == []
    (request,) = motis.requests_to("/api/v1/geocode")
    assert request.url.params["place"] == f"{LAT},{LON}"
    assert float(request.url.params["placeBias"]) > 1


@pytest.mark.parametrize("q", ["B", " B ", ""])
def test_search_needs_two_characters(api, motis, q):
    response = api.get("/api/v1/places", params={"q": q})

    assert response.status_code == 422
    body = response.json()
    assert body["detail_code"] == "fastapi-viewsets.validation_failed"
    assert list(body["field_errors"]) == ["q"]
    assert motis.requests == []


@pytest.mark.parametrize(("given", "missing"), [({"lat": LAT}, "lon"), ({"lon": LON}, "lat")])
def test_search_needs_both_coordinates(api, motis, given, missing):
    response = api.get("/api/v1/places", params={"q": "Bled", **given})

    assert response.status_code == 422
    body = response.json()
    assert body["detail_code"] == "fastapi-viewsets.validation_failed"
    assert body["field_errors"] == {
        missing: [{"code": "fastapi-viewsets.required", "params": {}, "detail": "Field required"}]
    }
    assert motis.requests == []


def test_search_rejects_a_position_off_the_globe(api, motis):
    response = api.get("/api/v1/places", params={"q": "Bled", "lat": 91, "lon": LON})

    assert response.status_code == 422
    assert list(response.json()["field_errors"]) == ["lat"]
    assert motis.requests == []


def test_reverse_lists_the_station_first(api, motis):
    motis.answer(
        "/api/v1/reverse-geocode", reverse_geocode(sample("reverse-geocode-stops.json"), sample("reverse-geocode.json"))
    )
    motis.answer("/api/v6/map/stops", sample("map-stops.json"))

    response = api.get("/api/v1/places/reverse", params={"lat": LAT, "lon": LON})

    assert response.status_code == 200
    places = response.json()
    assert places[0]["kind"] == "stop"
    assert places[0]["id"] == "ijpp_1122804"
    assert places[0]["area"] == "Ljubljana"
    assert isinstance(places[0]["distance_m"], int)
    assert len(places) <= 5
    stops = [place for place in places if place["kind"] == "stop"]
    assert places[: len(stops)] == stops
    assert all(stop["distance_m"] <= 300 for stop in stops)
    assert [stop["distance_m"] for stop in stops] == sorted(stop["distance_m"] for stop in stops)
    assert len({stop["id"] for stop in stops}) == len(stops)
    # Indoor rooms (category `none`) and shops are dropped.
    assert all(place["kind"] in ("stop", "address", "place") for place in places)
    names = {place["name"] for place in places}
    assert not names & {"Atrij", "Čakalnica", "Lidl", "My Oh My"}
    types = {request.url.params.get("type") for request in motis.requests_to("/api/v1/reverse-geocode")}
    assert types == {"STOP", None}


def test_reverse_lists_addresses_after_the_stops_nearest_first(api, motis):
    motis.answer(
        "/api/v1/reverse-geocode", reverse_geocode(sample("reverse-geocode-stops.json"), sample("reverse-geocode.json"))
    )
    motis.answer("/api/v6/map/stops", sample("map-stops.json"))

    places = api.get("/api/v1/places/reverse", params={"lat": LAT, "lon": LON}).json()

    others = [place for place in places if place["kind"] != "stop"]
    assert others
    assert all(place["kind"] == "address" and place["id"] is None for place in others)
    assert [place["distance_m"] for place in others] == sorted(place["distance_m"] for place in others)


def test_reverse_of_a_point_without_places_is_empty(api, motis):
    empty = sample("reverse-geocode-empty.json")
    motis.answer("/api/v1/reverse-geocode", reverse_geocode(empty, empty))

    response = api.get("/api/v1/places/reverse", params={"lat": 43.5, "lon": 13.5})

    assert response.status_code == 200
    assert response.json() == []


@pytest.mark.parametrize(
    ("params", "field"),
    [({"lat": LAT}, "lon"), ({"lon": LON}, "lat"), ({"lat": 91, "lon": LON}, "lat"), ({"lat": LAT, "lon": 181}, "lon")],
)
def test_reverse_needs_a_position_on_the_globe(api, motis, params, field):
    response = api.get("/api/v1/places/reverse", params=params)

    assert response.status_code == 422
    assert response.json()["detail_code"] == "fastapi-viewsets.validation_failed"
    assert list(response.json()["field_errors"]) == [field]
    assert motis.requests == []


@pytest.mark.parametrize(
    "answer",
    [
        httpx.Response(503, text="maintenance"),
        httpx.Response(200, text="<html>proxy error</html>"),
    ],
)
def test_motis_failure_is_a_502(api, motis, answer):
    motis.answer("/api/v1/geocode", answer)
    motis.answer("/api/v1/reverse-geocode", answer)

    for response in (
        api.get("/api/v1/places", params={"q": "Bled"}),
        api.get("/api/v1/places/reverse", params={"lat": LAT, "lon": LON}),
    ):
        assert response.status_code == 502
        assert response.json()["detail_code"] == "hopwatch.timetable_unavailable"


def test_places_are_documented(api):
    schema = api.get("/api/openapi.json").json()

    for path in ("/api/v1/places", "/api/v1/places/reverse"):
        operation = schema["paths"][path]["get"]
        assert operation["tags"] == ["Places"]
        assert operation["summary"]
        assert operation["description"]
        assert operation["security"] == []
        for parameter in operation["parameters"]:
            assert parameter["description"], f"{path} {parameter['name']}"
        for status in ("422", "502"):
            assert operation["responses"][status]["content"]["application/json"]["examples"], f"{path} {status}"
    components = schema["components"]["schemas"]
    for name in ("Place", "ReversePlace"):
        for field, definition in components[name]["properties"].items():
            assert definition.get("description"), f"{name}.{field}"
    assert {"q", "lat", "lon"} <= {
        parameter["name"] for parameter in schema["paths"]["/api/v1/places"]["get"]["parameters"]
    }
