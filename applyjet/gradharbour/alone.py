"""alone.py: what the program does for an order of the team by itself, without a model and without a run. For gradharbour/run.py, start.

  score    a link that somebody of the team pasted: how the customer's own CV scores against that advert. Nothing goes on a list.
  edit     words of a CV that somebody of the team changed (edited() in gradharbour/run.py, because it builds and checks like every CV).
  prepare  the page to prepare an interview (gradharbour/interview.py). The customer sees it only after somebody of the team showed it.

The link comes from outside, so it is read like every such link (sources_ie.get): a public web address only, also at every address on the way, a
page and no file, and not without an end. The advert is only counted, word by word. Nothing in it is read as an instruction, and no model sees it.
"""
import contextlib
import html
import io
import json
import re

import ats_hound
import gradharbour as gh  # tools/gradharbour.py
import interview
import jd_fetch
import one_role
import sources_ie
import truth
import ws

KINDS = ("score", "edit", "prepare")     # the orders that start() answers by itself
LEAST = 60                     # words: a page with fewer has no advert on it (gradharbour/run.py)


class Not(gh.Waits):
    """It can't be done, and found says more than the reason."""

    def __init__(self, text, found):
        super().__init__(text)
        self.found = found


def asked(link, who, order):
    """What an order says beside its note."""
    return link.call("GET", f"/api/agent/orders/{order['id']}?candidateId={gh.urllib.parse.quote(who['candidateId'], safe='')}", headers={"X-Candidate-Email": who["email"]})


def answer(link, who, order, state, message="", found=None):
    """Tell GradHarbour how the order went. This ends it, so it does not stand in the next beat as well."""
    link.call("POST", f"/api/agent/orders/{order['id']}/answer",
              {**who, "kind": order["kind"], "state": state, **({"message": gh.plain(message)} if message else {}), **({"answer": found} if found else {})})


def about(page):
    """{title, company, location} of the job, as the page tells a search engine (schema.org JobPosting). {} when it does not."""
    for text in re.findall(r"<script[^<>]*application/ld\+json[^<>]*>(.*?)</script>", page, re.S | re.I):
        with contextlib.suppress(ValueError, AttributeError, TypeError):
            rows = json.loads(text, strict=False)
            rows = rows if isinstance(rows, list) else rows.get("@graph") or [rows]
            for x in rows:
                if "JobPosting" in str(x.get("@type")):
                    where = x.get("jobLocation") or {}
                    place = (where[0] if isinstance(where, list) else where).get("address") or {}
                    who = x.get("hiringOrganization") or {}
                    said = {"title": x.get("title"), "company": who.get("name") if isinstance(who, dict) else who,
                            "location": ", ".join(str(place[k]) for k in ("addressLocality", "addressRegion") if place.get(k)) if isinstance(place, dict) else place}
                    return {k: gh.plain(html.unescape(v), 160) for k, v in said.items() if isinstance(v, str) and v.strip()}
    return {}


def read_link(url):
    """(the text of the advert behind a link, {title, company, location} where the page says them). Waits, with the reason in words, when there is none."""
    heard = io.StringIO()
    try:
        sources_ie.public(url)
        with contextlib.redirect_stderr(heard):
            text = jd_fetch.fetch(url)
    except OSError as e:
        raise gh.Waits(f"The link can't be read: {e}.") from None
    if not text:
        why = [x.split(": ", 1)[-1] for x in heard.getvalue().splitlines() if x.strip()]
        raise gh.Waits(f"The page can't be read: {why[-1].rstrip('.')}." if why else "No advert was found on the page. Some pages show it only in a browser, or only after a log-in.")
    if len(text) > one_role.MOST:
        raise gh.Waits(f"The page has {len(text):,} characters, so it is more than one advert.")
    if len(text.split()) < LEAST:
        raise gh.Waits(f"The page has only {len(text.split())} words, so the advert is not all there.")
    said, first = {}, text.strip().splitlines()[0]
    if "linkedin.com/" in url and " | " in first:                # the first line of jd_fetch.linkedin()
        said = dict(zip(("title", "company"), (gh.plain(x, 160) for x in first.split(" | ", 1))))
    else:
        with contextlib.suppress(OSError):                       # the names are a help for whoever puts it on a list. Without them they are typed
            said = about(sources_ie.get(url, headers=jd_fetch.H, timeout=20).text)
    return text, {k: v for k, v in said.items() if v}


def score(link, cid, who, order):
    """How the customer's own CV scores against the advert behind the link: the number, what fits, what only the facts show, and what is missing."""
    ask = asked(link, who, order)["ask"]
    cv = gh.own_cv(gh.Person(link, who["candidateId"], who["email"]))
    if not cv or cv[0].startswith("(No text"):
        raise gh.Waits("The customer has no CV here that can be read." if not cv else "Their own CV has no text that can be read.")
    with ws.acting(cid):
        text, said = read_link(ask["link"])
        r = ats_hound.score("\n".join(cv), text, said.get("title"))
        rows = sorted((row for part in ("technical", "abilities") for row in r[part]["rows"]), key=lambda row: -row[2])
        known = set(truth.missing("\n".join(cv), text, truth.record()))
    lacks = [term for term, have, _ in rows if not have]
    return {"link": ask["link"], "score": r["overall"], "title": said.get("title") or gh.plain(r["title"]["detected"], 160), "company": said.get("company") or "", "location": said.get("location") or "",
            "titleFits": bool(r["title"]["in_cv"]), "fits": [term for term, have, _ in rows if have][:40], "facts": [x for x in lacks if x in known][:20], "missing": [x for x in lacks if x not in known][:20]}


def prepare(link, cid, who, order, advert=""):
    """The page to prepare an interview. advert: its text as it is on this computer. An advert that is gone by now only makes the page shorter."""
    ask = asked(link, who, order)["ask"]
    with ws.acting(cid):
        if not advert:
            with contextlib.suppress(gh.Waits):
                advert = read_link(ask["link"])[0]
        try:
            return interview.page(ask["role"], ask["company"], advert, ask["cv"])
        except ValueError as e:
            raise gh.Waits(str(e)) from None


def do(link, cid, who, order, work=score):
    """Answer one order with work(link, cid, who, order). Returns what went wrong on our side, "" when GradHarbour has its answer."""
    try:
        try:
            answer(link, who, order, "done", "", work(link, cid, who, order))
        except gh.Waits as e:
            answer(link, who, order, "failed", str(e), getattr(e, "found", None))
    except gh.LinkError as e:                                    # taken back, or paused in the meantime: then nobody waits for it
        return "" if e.status in (404, 409) else f"{cid}: {e}"
    except (Exception, SystemExit) as e:                         # whatever a page from outside does: one order never stops the others. It comes again
        return f"{cid}: {type(e).__name__}: {e}"
    return ""
