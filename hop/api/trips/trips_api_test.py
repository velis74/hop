import json
import re

from datetime import datetime, timedelta, UTC

import httpx

from hop.conftest import sample, shift_times

TRIP_ID = "20261127_15:05_ijpp_462146"
URL = f"/api/v1/trips/{TRIP_ID}"
TRIP_PATH = "/api/v6/trip"


def trip_with_ljubljana_in(minutes: int) -> dict:
    """The detailed sample moved so that the expected departure from Ljubljana is `minutes` from now."""
    data = sample("trip-detailed.json")
    ljubljana = next(place for place in data["legs"][0]["intermediateStops"] if place["name"] == "Ljubljana")
    now = datetime.now(UTC).replace(second=0, microsecond=0)
    return shift_times(data, now + timedelta(minutes=minutes) - datetime.fromisoformat(ljubljana["departure"]))


def test_ride_with_every_stop(api, motis):
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: trip_with_ljubljana_in(10)})

    response = api.get(URL)

    assert response.status_code == 200
    ride = response.json()
    assert ride["trip_id"] == TRIP_ID
    assert (ride["mode"], ride["line"], ride["headsign"]) == ("rail", "IC 502", "Koper - Hodoš")
    assert ride["operator"] == {"id": "1161", "name": "SŽ - Potniški promet, d.o.o.", "url": "https://potniski.sz.si/"}
    assert ride["cancelled"] is False
    assert ride["bikes_allowed"] is None
    assert ride["wheelchair_accessible"] is None
    assert ride["ticket_url"] is None
    assert len(ride["geometry"]) > 100
    assert all(len(point) == 2 for point in ride["geometry"])
    stops = ride["stops"]
    assert [stop["name"] for stop in stops][:2] == ["Koper", "Hrpelje-Kozina"]
    assert stops[-1]["name"] == "Hodoš"
    ljubljana = stops[8]
    assert ljubljana["name"] == "Ljubljana"
    assert ljubljana["delay_minutes"] == 6
    assert ljubljana["delay_source"] == "estimate"
    assert ljubljana["platform"] is None
    assert ljubljana["cancelled"] is False
    scheduled = datetime.fromisoformat(ljubljana["scheduled_departure"])
    assert datetime.fromisoformat(ljubljana["expected_departure"]) - scheduled == timedelta(minutes=6)
    assert scheduled.utcoffset() == timedelta(hours=1)  # Europe/Belgrade in November
    assert ljubljana["time_zone"] == "Europe/Belgrade"
    assert [stop["passed"] for stop in stops[7:10]] == [True, False, False]
    assert set(ljubljana) == {
        "id",
        "name",
        "lat",
        "lon",
        "scheduled_arrival",
        "expected_arrival",
        "scheduled_departure",
        "expected_departure",
        "time_zone",
        "delay_minutes",
        "delay_source",
        "platform",
        "cancelled",
        "passed",
    }


def test_ride_asks_for_the_path(api, motis):
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: trip_with_ljubljana_in(10)})

    api.get(URL)

    (request,) = motis.requests_to(TRIP_PATH)
    assert request.url.params["tripId"] == TRIP_ID
    assert "detailedLegs" not in request.url.params


def test_ride_operator_is_offered(api, motis):
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: trip_with_ljubljana_in(10)})

    api.get(URL)

    assert "1161" in [operator["pk"] for operator in api.get("/api/v1/operators/lookup").json()]


def test_unknown_trip(api, motis):
    motis.answer_by_param(TRIP_PATH, "tripId", {})

    response = api.get("/api/v1/trips/20261127_15:05_ijpp_0")

    assert response.status_code == 404
    body = response.json()
    assert body["detail_code"] == "hop.trip_not_found"
    assert body["detail_params"] == {"trip_id": "20261127_15:05_ijpp_0"}


def test_malformed_trip_id(api, motis):
    motis.answer(TRIP_PATH, httpx.Response(400, json={"error": "invalid tripId start_time nope"}))

    response = api.get("/api/v1/trips/nope")

    assert response.status_code == 404
    assert response.json()["detail_code"] == "hop.trip_not_found"


def test_trip_without_legs(api, motis):
    motis.answer(TRIP_PATH, {"legs": []})

    assert api.get(URL).json()["detail_code"] == "hop.trip_not_found"


def test_timetable_unavailable(api, motis):
    motis.answer(TRIP_PATH, httpx.Response(503))

    response = api.get(URL)

    assert response.status_code == 502
    assert response.json()["detail_code"] == "hop.timetable_unavailable"


def test_ride_is_documented(api):
    schema = api.get("/api/openapi.json").json()
    operation = schema["paths"]["/api/v1/trips/{pk}"]["get"]

    assert operation["security"] == []
    assert "CC BY-SA 4.0" in operation["description"]
    assert "hop.trip_not_found" in operation["responses"]["404"]["description"]
    assert "502" in operation["responses"]
    assert "`hop.trip_not_found`" in schema["info"]["description"]
    for name in ("Trip", "TripStop"):
        properties = schema["components"]["schemas"][name]["properties"]
        assert all(field.get("description") or "$ref" in field for field in properties.values()), name
    assert "IANA time zone" in schema["components"]["schemas"]["TripStop"]["properties"]["time_zone"]["description"]


LJUBLJANA = "ijpp_1122804"
CELJE = "ijpp_1122888"
STATUS_URL = f"{URL}/status"


def ljubljana_departure(data: dict) -> str:
    ljubljana = next(place for place in data["legs"][0]["intermediateStops"] if place["stopId"] == LJUBLJANA)
    return datetime.fromisoformat(ljubljana["scheduledDeparture"]).isoformat()


def test_status_of_an_upcoming_ride(api, motis):
    data = trip_with_ljubljana_in(10)
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: data})

    response = api.get(
        STATUS_URL, params={"from_stop_id": LJUBLJANA, "to_stop_id": CELJE, "at": ljubljana_departure(data)}
    )

    assert response.status_code == 200
    ride = response.json()
    assert set(ride) == {"trip_id", "state", "cancelled", "real_time", "ticket_url", "boarding", "exit"}
    assert (ride["trip_id"], ride["state"], ride["cancelled"], ride["real_time"]) == (TRIP_ID, "upcoming", False, True)
    assert ride["ticket_url"] is None
    boarding, exit_stop = ride["boarding"], ride["exit"]
    assert (boarding["id"], boarding["name"], boarding["delay_minutes"]) == (LJUBLJANA, "Ljubljana", 6)
    assert datetime.fromisoformat(boarding["scheduled_departure"]) == datetime.fromisoformat(ljubljana_departure(data))
    assert datetime.fromisoformat(boarding["scheduled_departure"]).utcoffset() == timedelta(hours=1)
    assert exit_stop["name"] == "Celje"
    assert exit_stop["scheduled_arrival"] is not None
    for stop in (boarding, exit_stop):
        assert {"delay_minutes", "delay_source", "platform", "cancelled", "passed"} <= set(stop)
    assert "geometry" not in ride


def test_status_asks_for_the_ride_without_the_path(api, motis):
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: trip_with_ljubljana_in(10)})

    api.get(STATUS_URL, params={"from_stop_id": LJUBLJANA})

    (request,) = motis.requests_to(TRIP_PATH)
    assert request.url.params["tripId"] == TRIP_ID
    assert request.url.params["detailedLegs"] == "false"


def test_status_of_a_ride_that_has_arrived(api, motis):
    data = trip_with_ljubljana_in(-24 * 60)
    data["legs"][0]["realTime"] = False
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: data})

    ride = api.get(STATUS_URL, params={"from_stop_id": LJUBLJANA, "to_stop_id": CELJE}).json()

    assert (ride["state"], ride["real_time"]) == ("arrived", False)
    assert ride["boarding"]["expected_departure"] is None


def test_status_of_a_departed_ride(api, motis):
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: trip_with_ljubljana_in(-10)})

    ride = api.get(STATUS_URL, params={"from_stop_id": LJUBLJANA, "to_stop_id": CELJE}).json()

    assert ride["state"] == "departed"


def test_status_exit_is_the_last_stop_without_to_stop_id(api, motis):
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: trip_with_ljubljana_in(10)})

    ride = api.get(STATUS_URL, params={"from_stop_id": LJUBLJANA}).json()

    assert ride["exit"]["name"] == "Hodoš"
    assert ride["exit"]["scheduled_departure"] is None
    assert ride["trip_id"] == TRIP_ID


def test_status_of_a_cancelled_ride(api, motis):
    data = trip_with_ljubljana_in(10)
    data["legs"][0]["cancelled"] = True
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: data})

    ride = api.get(STATUS_URL, params={"from_stop_id": LJUBLJANA}).json()

    assert (ride["state"], ride["cancelled"]) == ("cancelled", True)


def test_status_of_an_unknown_trip(api, motis):
    motis.answer_by_param(TRIP_PATH, "tripId", {})

    response = api.get("/api/v1/trips/20261129_99:99_ijpp_0/status", params={"from_stop_id": LJUBLJANA})

    assert response.status_code == 404
    body = response.json()
    assert body["detail_code"] == "hop.trip_not_found"
    assert body["detail_params"] == {"trip_id": "20261129_99:99_ijpp_0"}


def test_status_of_a_malformed_trip_id(api, motis):
    motis.answer(TRIP_PATH, httpx.Response(400, json={"error": "invalid tripId start_time not-a-trip"}))

    response = api.get("/api/v1/trips/not-a-trip/status", params={"from_stop_id": LJUBLJANA})

    assert response.status_code == 404
    assert response.json()["detail_code"] == "hop.trip_not_found"


def test_status_at_a_stop_the_ride_does_not_call_at(api, motis):
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: trip_with_ljubljana_in(10)})

    response = api.get(STATUS_URL, params={"from_stop_id": "ijpp_1168813"})

    assert response.status_code == 404
    body = response.json()
    assert body["detail_code"] == "hop.stop_not_on_trip"
    assert body["detail_params"] == {"trip_id": TRIP_ID, "stop_id": "ijpp_1168813"}


def test_status_at_a_station_found_by_its_departure_time(api, motis):
    data = trip_with_ljubljana_in(10)
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: data})

    response = api.get(
        STATUS_URL, params={"from_stop_id": "ijpp_station", "to_stop_id": CELJE, "at": ljubljana_departure(data)}
    )

    assert response.status_code == 200
    assert response.json()["boarding"]["id"] == LJUBLJANA


def test_status_with_the_exit_stop_before_the_boarding_stop(api, motis):
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: trip_with_ljubljana_in(10)})

    response = api.get(STATUS_URL, params={"from_stop_id": CELJE, "to_stop_id": LJUBLJANA})

    assert response.status_code == 404
    assert response.json()["detail_code"] == "hop.stop_not_on_trip"
    assert response.json()["detail_params"] == {"trip_id": TRIP_ID, "stop_id": LJUBLJANA}


def test_status_validation(api, motis):
    missing = api.get(STATUS_URL)
    without_offset = api.get(STATUS_URL, params={"from_stop_id": LJUBLJANA, "at": "2026-11-29T10:00:00"})

    assert missing.status_code == 422
    assert missing.json()["detail_code"] == "fastapi-viewsets.validation_failed"
    assert "from_stop_id" in missing.json()["field_errors"]
    assert without_offset.status_code == 422
    assert "at" in without_offset.json()["field_errors"]
    assert motis.requests == []


def test_status_timetable_unavailable(api, motis):
    motis.answer(TRIP_PATH, httpx.Response(503))

    response = api.get(STATUS_URL, params={"from_stop_id": LJUBLJANA})

    assert response.status_code == 502
    assert response.json()["detail_code"] == "hop.timetable_unavailable"


def test_status_is_documented(api):
    schema = api.get("/api/openapi.json").json()
    operation = schema["paths"]["/api/v1/trips/{pk}/status"]["get"]

    assert operation["summary"]
    assert "CC BY-SA 4.0" in operation["description"]
    assert operation["security"] == []
    names = {parameter["name"]: parameter for parameter in operation["parameters"]}
    assert set(names) == {"pk", "from_stop_id", "to_stop_id", "at"}
    assert names["pk"]["in"] == "path"
    assert all(parameter.get("description") for parameter in names.values())
    examples = operation["responses"]["404"]["content"]["application/json"]["examples"]
    assert {"trip_not_found", "stop_not_on_trip"} <= set(examples)
    for status in ("404", "422", "502"):
        response = operation["responses"][status]
        assert response["description"], status
        assert response["content"]["application/json"]["examples"], status
    properties = schema["components"]["schemas"]["RideStatus"]["properties"]
    assert all(field.get("description") for field in properties.values())
    text = json.dumps(operation) + json.dumps(schema["components"]["schemas"]["RideStatus"])
    assert not re.search(r"motis|django|allauth", text, re.IGNORECASE)


def test_ride_ticket_link_is_the_ticket_service(api, motis, ticket_service):
    data = trip_with_ljubljana_in(10)
    data["legs"][0]["ticketUrls"] = {
        "web": "https://karte.brezavta.si/ticket-deeplink/?service_date=%5B%2220261127%22%5D&ticketing_trip_id=1"
    }
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: data})

    ride = api.get(URL).json()
    status = api.get(f"{URL}/status", params={"from_stop_id": ride["stops"][0]["id"]}).json()

    assert ride["ticket_url"] == status["ticket_url"] == "https://karte.brezavta.si/"
    assert ticket_service.requests == []
