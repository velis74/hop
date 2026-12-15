import asyncio

import httpx
import pytest

from hop.conftest import sample
from hop.motis import MotisClient

LAT, LON = 46.0584, 14.5127


def raises(error_type: type[httpx.TransportError]):
    def handler(request: httpx.Request) -> httpx.Response:
        raise error_type("MOTIS did not answer", request=request)

    return handler


def test_search_lists_stops_whose_words_start_with_the_query(api, motis):
    motis.answer("/api/v1/geocode", sample("geocode.json"))
    motis.answer("/api/v6/map/stops", [])

    response = api.get("/api/v1/stops", params={"q": "lj vic"})

    assert response.status_code == 200
    assert [stop["name"] for stop in response.json()] == ["Ljubljana Vič"]
    assert set(response.json()[0]) == {"id", "name", "lat", "lon", "modes", "time_zone"}
    (request,) = motis.requests_to("/api/v1/geocode")
    assert request.url.params["text"] == "lj vic"
    assert request.url.params["type"] == "STOP"
    assert request.url.params["numResults"] == "100"


def test_search_lists_the_kinds_of_vehicle_of_each_stop(api, motis):
    motis.answer("/api/v1/geocode", sample("geocode.json"))
    motis.answer("/api/v6/map/stops", [])

    stops = api.get("/api/v1/stops", params={"q": "ljub"}).json()

    assert stops[0]["name"] == "Ljubljana"
    assert stops[0]["modes"] == ["rail", "bus"]


def test_search_in_motis_order_each_stop_once(api, motis):
    motis.answer("/api/v1/geocode", sample("geocode.json") * 2)
    motis.answer("/api/v6/map/stops", [])

    response = api.get("/api/v1/stops", params={"q": "ljub"})

    assert [stop["name"] for stop in response.json()] == ["Ljubljana", "Ljubljana AP", "Ljubljana Vič"]


def test_search_needs_two_characters(api, motis):
    response = api.get("/api/v1/stops", params={"q": "l"})

    assert response.status_code == 422
    assert motis.requests == []


def test_nearby_lists_stops_within_the_radius_nearest_first(api, motis):
    motis.answer("/api/v6/map/stops", sample("map-stops.json"))

    response = api.get("/api/v1/stops/nearby", params={"lat": LAT, "lon": LON, "radius_m": 150})

    assert response.status_code == 200
    stops = response.json()
    assert [stop["name"] for stop in stops] == ["Ljubljana", "Kolodvor"]
    assert stops[0]["id"] == "ijpp_1122804"
    assert all(stop["distance_m"] <= 150 for stop in stops)


def test_nearby_lists_the_kinds_of_vehicle_of_each_stop(api, motis):
    places = sample("map-stops.json")
    for place in places:
        if place["stopId"] == "ijpp_1167300":
            del place["modes"]
    motis.answer("/api/v6/map/stops", places)

    stops = api.get("/api/v1/stops/nearby", params={"lat": LAT, "lon": LON, "radius_m": 200}).json()

    assert {stop["id"]: stop["modes"] for stop in stops} == {
        "ijpp_1122804": ["rail", "bus"],
        "ijpp_1167300": [],
        "ijpp_1168813": ["bus"],
    }


def test_search_and_nearby_give_each_stop_its_time_zone(api, motis):
    matches = sample("geocode.json")
    matches[0]["tz"] = "America/New_York"
    for match in matches[1:]:
        match.pop("tz", None)
    places = sample("map-stops.json")
    for place in places:
        if place["stopId"] == "ijpp_1167300":
            place["tz"] = "Not/A_Zone"
    motis.answer("/api/v1/geocode", matches)
    motis.answer("/api/v6/map/stops", places)

    found = api.get("/api/v1/stops", params={"q": "ljub"}).json()
    nearby = api.get("/api/v1/stops/nearby", params={"lat": LAT, "lon": LON, "radius_m": 150}).json()

    assert [stop["time_zone"] for stop in found] == ["America/New_York", "UTC", "UTC"]
    assert {stop["id"]: stop["time_zone"] for stop in nearby} == {
        "ijpp_1122804": "Europe/Belgrade",
        "ijpp_1167300": "UTC",
    }


# Ljubljana railway station as IJPP and DELFI publish it, 20 m apart, and the IJPP bus station 150 m away.
IJPP_STATION = {
    "name": "Ljubljana",
    "stopId": "ijpp_1122804",
    "lat": 46.058509,
    "lon": 14.512924,
    "tz": "Europe/Ljubljana",
    "modes": ["REGIONAL_RAIL", "BUS"],
}
DELFI_STATION = {
    "name": "Ljubljana Hbf",
    "stopId": "de-delfi_000007900003",
    "lat": 46.058691,
    "lon": 14.512937,
    "tz": "Europe/Ljubljana",
    "modes": ["LONG_DISTANCE"],
}
IJPP_BUS_STATION = {
    "name": "Ljubljana AP",
    "stopId": "ijpp_1168813",
    "lat": 46.057944,
    "lon": 14.514695,
    "tz": "Europe/Ljubljana",
    "modes": ["BUS"],
}


def geocode_match(place: dict) -> dict:
    return {"type": "STOP", "id": place["stopId"], **{key: place[key] for key in ("name", "lat", "lon", "tz", "modes")}}


def test_search_lists_a_station_of_several_timetables_once_by_its_first_dataset(api, motis):
    motis.answer("/api/v1/geocode", [geocode_match(DELFI_STATION), geocode_match(IJPP_STATION)])
    motis.answer("/api/v6/map/stops", [DELFI_STATION, IJPP_STATION])

    stops = api.get("/api/v1/stops", params={"q": "ljub"}).json()

    assert stops == [
        {
            "id": "ijpp_1122804",
            "name": "Ljubljana",
            "lat": 46.058509,
            "lon": 14.512924,
            "modes": ["rail", "bus"],
            "time_zone": "Europe/Ljubljana",
        }
    ]
    for request in motis.requests_to("/api/v6/map/stops"):
        lat_min, _ = map(float, request.url.params["min"].split(","))
        lat_max, _ = map(float, request.url.params["max"].split(","))
        assert lat_max - lat_min == pytest.approx(0.0018, abs=0.0001)


def test_search_keeps_a_stop_whose_surroundings_motis_does_not_answer(api, motis):
    motis.answer("/api/v1/geocode", [geocode_match(DELFI_STATION)])
    motis.answer("/api/v6/map/stops", httpx.Response(503, text="maintenance"))

    stops = api.get("/api/v1/stops", params={"q": "ljub"}).json()

    assert [stop["id"] for stop in stops] == ["de-delfi_000007900003"]


def test_nearby_lists_a_station_of_several_timetables_once(api, motis):
    motis.answer("/api/v6/map/stops", [DELFI_STATION, IJPP_STATION, IJPP_BUS_STATION])

    stops = api.get("/api/v1/stops/nearby", params={"lat": LAT, "lon": LON, "radius_m": 300}).json()

    assert [(stop["id"], stop["name"], stop["modes"]) for stop in stops] == [
        ("ijpp_1122804", "Ljubljana", ["rail", "bus"]),
        ("ijpp_1168813", "Ljubljana AP", ["bus"]),
    ]
    assert stops[0]["distance_m"] == 21


def test_search_and_nearby_document_one_stop_per_station(api):
    paths = api.get("/api/openapi.json").json()["paths"]

    for path in ("/api/v1/stops", "/api/v1/stops/nearby"):
        assert "A station published by several timetables is listed once." in paths[path]["get"]["description"]


def test_stop_time_zone_is_documented(api):
    schema = api.get("/api/openapi.json").json()["components"]["schemas"]

    for name in ("Stop", "NearbyStop"):
        field = schema[name]["properties"]["time_zone"]
        assert field["type"] == "string"
        assert "IANA time zone" in field["description"]
        assert "time_zone" in schema[name]["required"]


def kolodvor_stop_times(stop_id: str, *next_names: str) -> dict:
    return {
        "place": {"stopId": stop_id, "name": "Kolodvor"},
        "nextStops": [{"name": name, "stopId": f"ijpp_{name}"} for name in next_names],
        "tripId": f"trip_{stop_id}",
    }


def test_nearby_tells_apart_stops_of_the_same_name_by_direction(api, motis, monkeypatch):
    from hop.api.stops import directions
    from hop.motis import TtlCache

    monkeypatch.setattr(directions, "direction_cache", TtlCache(60, 10))
    # One request answers the stop times of both sides: MOTIS adds the stops of a similar name.
    both = {
        "stopTimes": [
            *[kolodvor_stop_times("ijpp_1167299", "Bavarski dvor", "Ajdovščina")] * 3,
            *[kolodvor_stop_times("ijpp_1167300", "Bavarski dvor", "Tivoli")] * 3,
        ]
    }
    motis.answer("/api/v6/map/stops", sample("map-stops.json"))
    motis.answer_by_param("/api/v6/stoptimes", "stopId", {"ijpp_1167300": both, "ijpp_1167299": both})

    stops = api.get("/api/v1/stops/nearby", params={"lat": LAT, "lon": LON, "radius_m": 1000}).json()

    assert {stop["id"]: stop["direction"] for stop in stops} == {
        "ijpp_1122804": None,
        "ijpp_1167300": "Tivoli",
        "ijpp_1168813": None,
        "ijpp_1167299": "Ajdovščina",
        "ijpp_1121396": None,
    }
    (request,) = motis.requests_to("/api/v6/stoptimes")
    assert request.url.params["stopId"] == "ijpp_1167300"
    assert request.url.params["window"] == "7200"


def test_nearby_gives_no_direction_to_a_stop_served_in_several_directions(api, motis, monkeypatch):
    from hop.api.stops import directions
    from hop.motis import TtlCache

    monkeypatch.setattr(directions, "direction_cache", TtlCache(60, 10))
    both = {
        "stopTimes": [
            kolodvor_stop_times("ijpp_1167299", "Bavarski dvor", "Ajdovščina"),
            kolodvor_stop_times("ijpp_1167299", "Tivoli", "Šiška"),
            kolodvor_stop_times("ijpp_1167299", "Tabor", "Moste"),
            kolodvor_stop_times("ijpp_1167300", "Tivoli", "Šiška"),
            kolodvor_stop_times("ijpp_1167300", "Tivoli", "Šiška"),
            kolodvor_stop_times("ijpp_1167300", "Tivoli", "Šiška"),
        ]
    }
    motis.answer("/api/v6/map/stops", sample("map-stops.json"))
    motis.answer("/api/v6/stoptimes", both)

    stops = api.get("/api/v1/stops/nearby", params={"lat": LAT, "lon": LON, "radius_m": 1000}).json()

    directions_by_id = {stop["id"]: stop["direction"] for stop in stops}
    assert directions_by_id["ijpp_1167299"] is None
    assert directions_by_id["ijpp_1167300"] == "Šiška"


def test_nearby_answers_without_directions_after_the_deadline(api, motis, monkeypatch):
    from hop.api.stops import directions
    from hop.motis import TtlCache

    monkeypatch.setattr(directions, "direction_cache", TtlCache(60, 10))
    monkeypatch.setattr(directions, "DIRECTION_DEADLINE_SECONDS", 0.05)

    async def slow_stop_times(*_args):
        await asyncio.sleep(1)
        return {"stopTimes": []}

    motis.answer("/api/v6/map/stops", sample("map-stops.json"))
    monkeypatch.setattr(MotisClient, "stop_times", slow_stop_times)

    response = api.get("/api/v1/stops/nearby", params={"lat": LAT, "lon": LON, "radius_m": 1000})

    assert response.status_code == 200
    assert [stop["direction"] for stop in response.json()] == [None] * 5


def test_nearby_answers_without_directions_when_motis_does_not_answer_them(api, motis, monkeypatch):
    from hop.api.stops import directions
    from hop.motis import TtlCache

    monkeypatch.setattr(directions, "direction_cache", TtlCache(60, 10))
    motis.answer("/api/v6/map/stops", sample("map-stops.json"))
    motis.answer("/api/v6/stoptimes", httpx.Response(422, json={"error": "requesting for more than 1024 datapoints"}))

    response = api.get("/api/v1/stops/nearby", params={"lat": LAT, "lon": LON, "radius_m": 1000})

    assert response.status_code == 200
    assert [stop["direction"] for stop in response.json()] == [None] * 5


def test_nearby_stop_direction_is_documented(api):
    document = api.get("/api/openapi.json").json()
    field = document["components"]["schemas"]["NearbyStop"]["properties"]["direction"]

    assert "same name" in field["description"]
    assert "direction" in document["components"]["schemas"]["NearbyStop"]["required"]
    assert "60%" in field["description"]
    assert "`direction`" in document["paths"]["/api/v1/stops/nearby"]["get"]["description"]
    assert "60% of at least 3 departures" in document["paths"]["/api/v1/stops/nearby"]["get"]["description"]


def test_nearby_asks_motis_for_the_box_around_the_position(api, motis):
    motis.answer("/api/v6/map/stops", [])

    response = api.get("/api/v1/stops/nearby", params={"lat": LAT, "lon": LON})

    assert response.json() == []
    (request,) = motis.requests_to("/api/v6/map/stops")
    lat_min, lon_min = map(float, request.url.params["min"].split(","))
    lat_max, lon_max = map(float, request.url.params["max"].split(","))
    assert lat_min < LAT < lat_max
    assert lon_min < LON < lon_max
    # The default radius is 1000 m: about 0.009° of latitude each way.
    assert lat_max - LAT == pytest.approx(0.009, abs=0.0005)


def test_nearby_rejects_a_position_off_the_globe(api, motis):
    response = api.get("/api/v1/stops/nearby", params={"lat": 91, "lon": LON})

    assert response.status_code == 422
    assert motis.requests == []


@pytest.mark.parametrize(
    ("answer", "reason"),
    [
        (raises(httpx.ConnectError), "ConnectError"),
        (raises(httpx.ReadTimeout), "ReadTimeout"),
        (httpx.Response(503, text="maintenance"), "http_503"),
        (httpx.Response(404, text="no such route"), "http_404"),
        (httpx.Response(200, text="<html>proxy error</html>"), "invalid_json"),
    ],
)
def test_motis_failure_is_a_502(api, motis, answer, reason):
    motis.answer("/api/v6/map/stops", answer)
    motis.answer("/api/v1/geocode", answer)

    for response in (
        api.get("/api/v1/stops/nearby", params={"lat": LAT, "lon": LON}),
        api.get("/api/v1/stops", params={"q": "ljub"}),
    ):
        assert response.status_code == 502
        body = response.json()
        assert body["detail"] == "The timetable service is unavailable"
        assert body["detail_code"] == "hop.timetable_unavailable"
        assert body["detail_params"] == {"reason": reason}


def test_one_stop_by_id(api, motis):
    motis.answer_by_param("/api/v6/stop", "stopId", {"ijpp_1122804": sample("stop.json")})
    motis.answer("/api/v6/map/stops", [])

    response = api.get("/api/v1/stops/ijpp_1122804")

    assert response.status_code == 200
    assert response.json() == {
        "id": "ijpp_1122804",
        "name": "Ljubljana",
        "lat": 46.058508924440005,
        "lon": 14.512923641400999,
        "modes": ["rail", "bus"],
        "time_zone": "Europe/Belgrade",
    }


def test_one_stop_keeps_its_id_and_lists_the_kinds_of_vehicle_of_its_station(api, motis):
    motis.answer("/api/v6/stop", {"place": DELFI_STATION, "routes": []})
    motis.answer("/api/v6/map/stops", [DELFI_STATION, IJPP_STATION, IJPP_BUS_STATION])

    stop = api.get("/api/v1/stops/de-delfi_000007900003").json()

    assert (stop["id"], stop["name"], stop["modes"]) == ("de-delfi_000007900003", "Ljubljana Hbf", ["rail", "bus"])


def test_one_stop_answers_when_motis_does_not_answer_its_surroundings(api, motis):
    motis.answer("/api/v6/stop", {"place": IJPP_BUS_STATION, "routes": []})
    motis.answer("/api/v6/map/stops", httpx.Response(503, text="maintenance"))

    stop = api.get("/api/v1/stops/ijpp_1168813").json()

    assert (stop["id"], stop["modes"]) == ("ijpp_1168813", ["bus"])


def test_unknown_stop_is_a_404(api, motis):
    motis.answer_by_param("/api/v6/stop", "stopId", {})

    response = api.get("/api/v1/stops/ijpp_0")

    assert response.status_code == 404
    body = response.json()
    assert body["detail_code"] == "hop.stop_not_found"
    assert body["detail_params"] == {"stop_id": "ijpp_0"}


def test_unknown_stop_of_a_known_timetable_is_a_404(api, motis):
    # MOTIS answers 400 for an id whose timetable prefix exists but whose stop does not.
    motis.answer(
        "/api/v6/stop", httpx.Response(400, json={"error": "either stopId or center with radius must be provided"})
    )

    response = api.get("/api/v1/stops/ijpp_no-such-stop")

    assert response.status_code == 404
    assert response.json()["detail_code"] == "hop.stop_not_found"


def test_one_stop_when_motis_fails_is_a_502(api, motis):
    motis.answer("/api/v6/stop", httpx.Response(503, text="maintenance"))

    response = api.get("/api/v1/stops/ijpp_1122804")

    assert response.status_code == 502
    assert response.json()["detail_code"] == "hop.timetable_unavailable"


def test_one_stop_is_documented(api):
    operation = api.get("/api/openapi.json").json()["paths"]["/api/v1/stops/{pk}"]["get"]

    assert operation["summary"] == "One stop"
    assert operation["parameters"][0]["description"].startswith("Stop id")
    assert "hop.stop_not_found" in operation["responses"]["404"]["description"]
    assert "hop.timetable_unavailable" in operation["responses"]["502"]["description"]
    assert operation["responses"]["200"]["content"]["application/json"]["schema"]["$ref"].endswith("/Stop")


def test_one_stop_documents_only_the_not_found_it_answers(api):
    not_found = api.get("/api/openapi.json").json()["paths"]["/api/v1/stops/{pk}"]["get"]["responses"]["404"]

    assert "fastapi-viewsets.not_found" not in not_found["description"]
    examples = not_found["content"]["application/json"]["examples"]
    assert [example["value"]["detail_code"] for example in examples.values()] == ["hop.stop_not_found"]
