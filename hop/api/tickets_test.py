import asyncio

import httpx
import pytest

from hop.api.tickets import FAILING_HOST_SECONDS, TICKET_CHECK_TTL_SECONDS, ticket_service_url, TicketLinks

LINK = "https://tickets.example/ticket-deeplink/?trip=453210&from=1122804&to=1122816"
OTHER_LINK = "https://tickets.example/ticket-deeplink/?trip=487546&from=1168813&to=1123405"
SERVICE = "https://tickets.example/"


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class Service:
    """A ticket service answering `status`, or the handler `status` when callable; records the requested URLs."""

    def __init__(self, status=200):
        self.status = status
        self.requested: list[str] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requested.append(str(request.url))
        return self.status(request) if callable(self.status) else httpx.Response(self.status)


def links_for(service: Service, clock: Clock | None = None, **kwargs) -> TicketLinks:
    return TicketLinks(transport=httpx.MockTransport(service.handle), clock=clock or Clock(), **kwargs)


def test_ticket_service_url():
    assert ticket_service_url(LINK) == SERVICE
    assert ticket_service_url("http://tickets.example:8080/a/b?c=d") == "http://tickets.example:8080/"
    assert ticket_service_url(None) is None
    assert ticket_service_url("") is None
    assert ticket_service_url("ftp://tickets.example/a") is None
    assert ticket_service_url("tickets.example/a") is None


@pytest.mark.parametrize("status", [200, 302])
def test_working_link_is_kept(status):
    service = Service(status)

    assert asyncio.run(links_for(service).checked(LINK)) == LINK
    assert service.requested == [LINK]


def test_redirect_is_not_followed():
    service = Service(lambda _: httpx.Response(302, headers={"Location": "https://tickets.example/404"}))

    assert asyncio.run(links_for(service).checked(LINK)) == LINK
    assert service.requested == [LINK]


def test_link_answered_with_an_error_becomes_the_service_start_page():
    service = Service(400)

    assert asyncio.run(links_for(service).checked(LINK)) == SERVICE


@pytest.mark.parametrize("error", [httpx.ReadTimeout("slow"), httpx.ConnectError("refused")])
def test_link_without_an_answer_becomes_the_service_start_page(error):
    def fail(_request):
        raise error

    assert asyncio.run(links_for(Service(fail)).checked(LINK)) == SERVICE


def test_link_answered_too_late_becomes_the_service_start_page():
    class SlowTransport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, _request):
            await asyncio.sleep(1)
            return httpx.Response(200)

    links = TicketLinks(transport=SlowTransport(), timeout=0.05)

    assert asyncio.run(links.checked(LINK)) == SERVICE


def test_result_is_reused_for_the_same_link():
    service = Service(200)
    clock = Clock()
    links = links_for(service, clock)

    async def scenario():
        first = await links.checked(LINK)
        clock.now += TICKET_CHECK_TTL_SECONDS - 1
        second = await links.checked(LINK)
        clock.now += 2
        third = await links.checked(LINK)
        return first, second, third

    assert asyncio.run(scenario()) == (LINK, LINK, LINK)
    assert service.requested == [LINK, LINK]


def test_failing_host_answers_its_other_links_without_a_check():
    service = Service(400)
    clock = Clock()
    links = links_for(service, clock)

    async def scenario():
        first = await links.checked(LINK)
        service.status = 200
        during = await links.checked(OTHER_LINK)
        clock.now += FAILING_HOST_SECONDS + 1
        after = await links.checked(OTHER_LINK)
        return first, during, after

    assert asyncio.run(scenario()) == (SERVICE, SERVICE, OTHER_LINK)
    assert service.requested == [LINK, OTHER_LINK]


def test_other_hosts_are_still_checked_while_one_fails():
    service = Service(lambda request: httpx.Response(400 if request.url.host == "tickets.example" else 200))
    links = links_for(service)
    elsewhere = "https://other.example/buy?trip=1"

    async def scenario():
        return await links.checked(LINK), await links.checked(elsewhere)

    assert asyncio.run(scenario()) == (SERVICE, elsewhere)


def test_checked_all_checks_each_link_once_and_concurrently():
    started: list[str] = []
    both_started = asyncio.Event()

    class Transport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request):
            started.append(str(request.url))
            if len(started) == 2:
                both_started.set()
            await asyncio.wait_for(both_started.wait(), 1)
            return httpx.Response(200)

    links = TicketLinks(transport=Transport())

    answers = asyncio.run(links.checked_all([LINK, None, OTHER_LINK, LINK, ""]))

    assert answers == {LINK: LINK, OTHER_LINK: OTHER_LINK}
    assert sorted(started) == sorted([LINK, OTHER_LINK])


def test_non_http_link_is_dropped_without_a_check():
    service = Service(200)

    assert asyncio.run(links_for(service).checked("javascript:alert(1)")) is None
    assert service.requested == []


@pytest.mark.parametrize(
    "url",
    [
        "https://[tickets.example/x",
        "http://tickets.example:abc/x",
        "http://localhost/x",
        "http://motis:8080/x",
        "http://127.0.0.1/x",
        "http://169.254.169.254/latest",
        "http://10.0.0.5/x",
        "http://[::1]/x",
    ],
)
def test_malformed_or_internal_link_is_dropped_without_a_check(url):
    service = Service(200)

    assert ticket_service_url(url) is None
    assert asyncio.run(links_for(service).checked(url)) is None
    assert asyncio.run(links_for(service).checked_all([url, LINK])) == {url: None, LINK: LINK}
    assert service.requested == [LINK]


def test_start_page_leaves_out_user_info():
    service = Service(400)

    assert ticket_service_url("https://user:secret@tickets.example:8443/x") == "https://tickets.example:8443/"
    assert asyncio.run(links_for(service).checked("https://user:secret@tickets.example/x")) == SERVICE
