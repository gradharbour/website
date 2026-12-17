"""Polite requests for job engine v2 (master plan, Global Constraints): at most one request per host per second, retries
after 1, 4 and 15 seconds on 429, a 5xx answer or a network error, robots.txt read first (sources.robots_allows: no
robots.txt means no rules, any other failure means not allowed), and an honest user agent naming the service.
Public pages and APIs only: never a login, a proxy, a CAPTCHA or any way around a bot check."""
import time
from urllib.parse import urlsplit

import requests

from . import sources

UA = "GradHarbour-ApplyDesk/2.0 (+https://gradharbour.com; reads public job pages only)"
GAP = 1.0                # seconds between two requests to one host
RETRIES = (1, 4, 15)     # seconds to wait before each retry
_last = {}               # host -> time.monotonic() of its last request


def _wait(host):
    gap = GAP - (time.monotonic() - _last.get(host, float("-inf")))
    if gap > 0:
        time.sleep(gap)
    _last[host] = time.monotonic()


def request(url, method="GET", robots=True, timeout=30, headers=None, **kw):
    """One polite request. Returns the response (the last one after the retries), or raises the last network error.
    PermissionError when robots.txt does not allow the address."""
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ValueError(f"not a web address: {url[:80]}")
    if robots and not sources.robots_allows(url):
        raise PermissionError(f"robots.txt does not allow {url[:120]}")
    head = {"User-Agent": UA, **(headers or {})}
    last, error = None, None
    for pause in (0,) + RETRIES:
        if pause:
            time.sleep(pause)
        _wait(parts.netloc.lower())
        try:
            last, error = requests.request(method, url, headers=head, timeout=timeout, **kw), None
        except requests.RequestException as e:  # timeout, refused, reset: try again later
            last, error = None, e
            continue
        if last.status_code != 429 and last.status_code < 500:
            return last
    if error is not None:
        raise error
    return last


def get(url, **kw):
    return request(url, "GET", **kw)
