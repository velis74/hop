"""
Ticket links of rides. A link of a journey leg is passed on when its ticket service answers it; otherwise, and for a
ride without a known boarding and exit stop, the start page of the ticket service is passed on. Only links from
timetable answers are requested, never a URL from a request. A malformed link and a link to a host that is not public
(single-label name, non-global IP address) are dropped.
"""

import asyncio
import ipaddress
import time
import weakref

from collections.abc import Callable, Iterable
from urllib.parse import urlsplit

import httpx

from hop.motis import TtlCache

TICKET_CHECK_TIMEOUT_SECONDS = 3.0
"""Longest wait for a ticket service to answer a link."""

TICKET_CHECK_TTL_SECONDS = 3600
"""How long the result of a link check is reused."""

TICKET_CHECK_MAX_ENTRIES = 4096
"""Most link check results kept."""

FAILING_HOST_SECONDS = 600
"""How long links of a host whose link failed are answered with its start page without a check."""


def _service_host(url: str | None) -> tuple[str, str] | None:
    """
    Scheme and host (with port) of an HTTP(S) `url` on a public host; None for an empty or malformed URL, another
    scheme, a single-label host or an IP address that is not global.
    """
    if not url:
        return None
    try:
        parts = urlsplit(url)
        host, port = parts.hostname, parts.port
    except ValueError:
        return None
    if parts.scheme not in ("http", "https") or not host or "." not in host:
        return None
    try:
        if not ipaddress.ip_address(host).is_global:
            return None
    except ValueError:
        pass
    netloc = f"[{host}]" if ":" in host else host
    return parts.scheme, f"{netloc}:{port}" if port is not None else netloc


def ticket_service_url(url: str | None) -> str | None:
    """The start page of the ticket service of `url` (`https://host/`); None when `_service_host` refuses `url`."""
    service = _service_host(url)
    return f"{service[0]}://{service[1]}/" if service else None


class TicketLinks:
    """
    Checks ticket links with one GET each (redirects not followed; a status below 400 is a working link) and
    answers each with the link or the start page of its ticket service.
    """

    def __init__(
        self,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        clock: Callable[[], float] = time.monotonic,
        timeout: float = TICKET_CHECK_TIMEOUT_SECONDS,
    ):
        self._transport = transport
        self._clock = clock
        self._timeout = timeout
        self._results = TtlCache(TICKET_CHECK_TTL_SECONDS, TICKET_CHECK_MAX_ENTRIES, clock)
        self._failing_until: dict[str, float] = {}
        self._clients: weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, httpx.AsyncClient] = (
            weakref.WeakKeyDictionary()
        )

    def _client(self) -> httpx.AsyncClient:
        loop = asyncio.get_running_loop()
        client = self._clients.get(loop)
        if client is None:
            client = self._clients[loop] = httpx.AsyncClient(
                timeout=self._timeout, follow_redirects=False, transport=self._transport
            )
        return client

    def _host_failing(self, host: str) -> bool:
        return self._failing_until.get(host, 0) > self._clock()

    async def _works(self, url: str, host: str) -> bool:
        """Whether the service answers `url` with a status below 400 in time; a failure marks `host` as failing."""
        try:
            async with asyncio.timeout(self._timeout), self._client().stream("GET", url) as response:
                works = response.status_code < 400
        except (httpx.HTTPError, httpx.InvalidURL, TimeoutError):
            works = False
        if not works:
            now = self._clock()
            self._failing_until = {key: until for key, until in self._failing_until.items() if until > now}
            self._failing_until[host] = now + FAILING_HOST_SECONDS
        return works

    async def checked(self, url: str | None) -> str | None:
        """`url` when it works, else the start page of its ticket service; None when `_service_host` refuses `url`."""
        parts = _service_host(url)
        if parts is None or url is None:
            return None
        service, host = f"{parts[0]}://{parts[1]}/", parts[1]
        if self._host_failing(host):
            return service
        works = await self._results.get_or_load(url, lambda: self._works(url, host))
        return url if works else service

    async def checked_all(self, urls: Iterable[str | None]) -> dict[str, str | None]:
        """Each distinct non-empty URL of `urls` mapped to its `checked` answer; the checks run concurrently."""
        distinct = list(dict.fromkeys(url for url in urls if url))
        answers = await asyncio.gather(*(self.checked(url) for url in distinct))
        return dict(zip(distinct, answers, strict=True))


ticket_links = TicketLinks()
"""The ticket link checker of the API process."""
