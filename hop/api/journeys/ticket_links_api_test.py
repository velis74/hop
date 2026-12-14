"""
Ticket links of rides: a journey leg keeps a link that works, otherwise it gets the start page of the ticket service;
a ride from the trips endpoint always gets the start page.

The ticket service is faked by `FakeTicketService`, which takes over the default httpx transport
(`httpx.AsyncHTTPTransport.handle_async_request`); MOTIS keeps its own `MockTransport` from the `motis` fixture.
Assumption: the check goes through an httpx client with the default transport. Every test uses its own ticket
host, so links and hosts remembered by the in-memory caches of one test never answer another.
"""

import uuid

from datetime import datetime, timedelta, UTC

import httpx
import pytest

from hop.conftest import sample, shift_times

LJUBLJANA = "ijpp_1122804"
LESCE_BLED = "ijpp_1122816"
CELJE = "ijpp_1122888"
JOURNEYS_URL = "/api/v1/journeys"
PLAN = "/api/v5/plan"
TRIP_ID = "20261127_15:05_ijpp_462146"
TRIP_PATH = "/api/v6/trip"
TICKET_PATH = "/ticket-deeplink/"


class FakeTicketService:
    """The ticket service at its own host: answers each link by `answers`, 200 by default, and records requests."""

    def __init__(self):
        self.host = f"tickets-{uuid.uuid4().hex[:12]}.example"
        self.answers: dict[str, httpx.Response | type[Exception]] = {}
        self.requests: list[httpx.Request] = []
        self.unexpected: list[str] = []

    @property
    def base_url(self) -> str:
        return f"https://{self.host}/"

    def link(self, trip: str) -> str:
        return (
            f"https://{self.host}{TICKET_PATH}?service_date=%5B%2220261127%22%5D&ticketing_trip_id=%5B%22{trip}%22%5D"
        )

    def answer(self, url: str, answer: httpx.Response | type[Exception]) -> None:
        self.answers[url] = answer

    def requests_to(self, url: str) -> list[httpx.Request]:
        return [request for request in self.requests if str(request.url) == url]

    async def handle(self, request: httpx.Request) -> httpx.Response:
        if request.url.host != self.host:
            self.unexpected.append(str(request.url))
            raise httpx.ConnectError("no network in tests", request=request)
        self.requests.append(request)
        answer = self.answers.get(str(request.url), httpx.Response(200, text="ticket"))
        if isinstance(answer, type):
            raise answer("faked", request=request)
        return answer


@pytest.fixture
def tickets(monkeypatch) -> FakeTicketService:
    fake = FakeTicketService()

    async def handle_async_request(_transport, request: httpx.Request) -> httpx.Response:
        return await fake.handle(request)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", handle_async_request)
    yield fake
    if fake.unexpected:
        pytest.fail(f"Requests outside the ticket service: {fake.unexpected}")


def plan_with_links(tickets: FakeTicketService) -> tuple[dict, list[str]]:
    """The plan sample with every web ticket link on the fake service's host, and those links in order."""
    plan = sample("plan.json")
    links = []
    for itinerary in plan["itineraries"]:
        for leg in itinerary["legs"]:
            if "ticketUrls" in leg:
                link = tickets.link(f"{len(links) + 1}")
                leg["ticketUrls"] = {"web": link}
                links.append(link)
    return plan, links


def journey_links(response: httpx.Response) -> list[str | None]:
    """`ticket_url` of every non-walk leg of the answer, in order."""
    return [
        leg["ticket_url"]
        for itinerary in response.json()["itineraries"]
        for leg in itinerary["legs"]
        if leg["mode"] != "walk"
    ]


def plan_journeys(api) -> httpx.Response:
    response = api.get(JOURNEYS_URL, params={"from_stop_id": LJUBLJANA, "to_stop_id": LESCE_BLED})
    assert response.status_code == 200
    return response


def test_a_working_link_is_kept(api, motis, tickets):
    plan, links = plan_with_links(tickets)
    motis.answer(PLAN, plan)

    response = plan_journeys(api)

    assert len(links) >= 2
    assert journey_links(response) == links
    for link in links:
        (request,) = tickets.requests_to(link)
        assert request.method == "GET"


def test_a_redirect_is_a_working_link(api, motis, tickets):
    plan, links = plan_with_links(tickets)
    tickets.answer(links[0], httpx.Response(302, headers={"Location": f"https://{tickets.host}/buy"}))
    motis.answer(PLAN, plan)

    response = plan_journeys(api)

    assert journey_links(response)[0] == links[0]
    assert all(str(request.url) != f"https://{tickets.host}/buy" for request in tickets.requests)


def test_a_rejected_link_gives_the_start_page(api, motis, tickets):
    plan, links = plan_with_links(tickets)
    tickets.answer(links[0], httpx.Response(400, text="Unknown or ambiguous station point"))
    motis.answer(PLAN, plan)

    response = plan_journeys(api)

    assert journey_links(response)[0] == tickets.base_url


@pytest.mark.parametrize("failure", [httpx.ReadTimeout, httpx.ConnectTimeout, httpx.ConnectError])
def test_an_unreachable_link_gives_the_start_page(api, motis, tickets, failure):
    plan, links = plan_with_links(tickets)
    tickets.answer(links[0], failure)
    motis.answer(PLAN, plan)

    response = plan_journeys(api)

    assert journey_links(response)[0] == tickets.base_url


def test_a_server_error_gives_the_start_page(api, motis, tickets):
    plan, links = plan_with_links(tickets)
    tickets.answer(links[0], httpx.Response(503))
    motis.answer(PLAN, plan)

    response = plan_journeys(api)

    assert journey_links(response)[0] == tickets.base_url


def test_a_checked_link_is_not_checked_again(api, motis, tickets):
    plan, links = plan_with_links(tickets)
    motis.answer(PLAN, plan)

    first = plan_journeys(api)
    second = plan_journeys(api)

    assert journey_links(second) == journey_links(first) == links
    assert [len(tickets.requests_to(link)) for link in links] == [1] * len(links)


def test_a_failing_service_is_not_asked_for_every_link(api, motis, tickets):
    plan, links = plan_with_links(tickets)
    for link in links:
        tickets.answer(link, httpx.Response(400))
    motis.answer(PLAN, plan)

    first = plan_journeys(api)
    checked = len(tickets.requests)
    moved = shift_times(plan, timedelta(days=1))
    for itinerary in moved["itineraries"]:
        for leg in itinerary["legs"]:
            if "ticketUrls" in leg:
                leg["ticketUrls"] = {"web": leg["ticketUrls"]["web"] + "&next=1"}
    motis.answer(PLAN, moved)
    second = plan_journeys(api)

    assert set(journey_links(first)) == {tickets.base_url}
    assert set(journey_links(second)) == {tickets.base_url}
    assert checked >= 1
    assert len(tickets.requests) == checked


def test_only_the_failing_link_is_replaced(api, motis, tickets):
    plan, links = plan_with_links(tickets)
    tickets.answer(links[-1], httpx.Response(404))
    motis.answer(PLAN, plan)

    response = plan_journeys(api)

    found = journey_links(response)
    assert found[-1] == tickets.base_url
    assert all(link in (expected, tickets.base_url) for link, expected in zip(found[:-1], links[:-1], strict=True))
    assert links[0] in found


def test_a_leg_without_a_link_has_none(api, motis, tickets):
    plan, _ = plan_with_links(tickets)
    for itinerary in plan["itineraries"]:
        for leg in itinerary["legs"]:
            leg.pop("ticketUrls", None)
    motis.answer(PLAN, plan)

    response = plan_journeys(api)

    assert set(journey_links(response)) == {None}
    assert tickets.requests == []


def trip_with_link(tickets: FakeTicketService) -> tuple[dict, str]:
    """The detailed trip sample, Ljubljana 10 minutes from now, with a web ticket link on the fake service's host."""
    data = sample("trip-detailed.json")
    ljubljana = next(place for place in data["legs"][0]["intermediateStops"] if place["name"] == "Ljubljana")
    now = datetime.now(UTC).replace(second=0, microsecond=0)
    data = shift_times(data, now + timedelta(minutes=10) - datetime.fromisoformat(ljubljana["departure"]))
    link = tickets.link("462146")
    data["legs"][0]["ticketUrls"] = {"web": link}
    return data, link


def test_a_ride_gives_the_start_page(api, motis, tickets):
    data, _ = trip_with_link(tickets)
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: data})

    response = api.get(f"/api/v1/trips/{TRIP_ID}")

    assert response.status_code == 200
    assert response.json()["ticket_url"] == tickets.base_url
    assert tickets.requests == []


def test_the_status_of_a_ride_gives_the_start_page(api, motis, tickets):
    data, _ = trip_with_link(tickets)
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: data})
    ljubljana = next(place for place in data["legs"][0]["intermediateStops"] if place["stopId"] == LJUBLJANA)

    response = api.get(
        f"/api/v1/trips/{TRIP_ID}/status",
        params={
            "from_stop_id": LJUBLJANA,
            "to_stop_id": CELJE,
            "at": datetime.fromisoformat(ljubljana["scheduledDeparture"]).isoformat(),
        },
    )

    assert response.status_code == 200
    assert response.json()["ticket_url"] == tickets.base_url
    assert tickets.requests == []


def test_a_ride_without_a_link_has_none(api, motis, tickets):
    data, _ = trip_with_link(tickets)
    del data["legs"][0]["ticketUrls"]
    motis.answer_by_param(TRIP_PATH, "tripId", {TRIP_ID: data})

    response = api.get(f"/api/v1/trips/{TRIP_ID}")

    assert response.json()["ticket_url"] is None


def test_ticket_url_is_documented(api):
    schemas = api.get("/api/openapi.json").json()["components"]["schemas"]

    descriptions = [
        properties["ticket_url"].get("description", "")
        for schema in schemas.values()
        if "ticket_url" in (properties := schema.get("properties", {}))
    ]

    assert len(descriptions) >= 2
    for description in descriptions:
        assert "ticket" in description.lower()
        assert "start page" in description.lower()
        assert "motis" not in description.lower()
        assert "brezavta" not in description
