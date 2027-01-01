"""whole.py: a sentence for the whole computer. "Computer, open Word" in the ApplyJet app goes to Freefall, the voice program for all windows of this computer, and its answer comes back.

Freefall has an address on this computer alone, and at every start it writes it into a file together with a new key. Only this program asks there: a page is refused, and nothing that was said on
a phone or on the website comes here. What is never done by voice (passwords, codes, human checks) Freefall itself refuses, and before it deletes or sends something it asks.
Only the standard library is used.
"""
import json
import os
import pathlib
import re
import urllib.error
import urllib.parse
import urllib.request

FILE = pathlib.Path(".config") / "freefall" / "say.json"
AWAY = "The voice program for the whole computer is not running. Start Freefall, then say it again."
STRANGE = "The voice program for the whole computer gave no answer that is understood here."
LONG = 2000                     # the most that one sentence may have
OPEN = urllib.request.build_opener(urllib.request.ProxyHandler({}))         # it stays on this computer: no proxy


class Away(Exception):
    """Nobody is there who could do it."""


def door():
    """-> (address, key) of the program that runs now, or None"""
    try:
        said = json.loads(pathlib.Path(os.environ.get("FREEFALL_SAY_FILE") or pathlib.Path.home() / FILE).read_text(encoding="utf-8"))
        url, key = str(said["url"]), str(said["key"])
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return (url, key) if re.fullmatch(r"http://127\.0\.0\.1:\d{2,5}", url) and re.fullmatch(r"[\x21-\x7e]{8,200}", key) else None


def one(path, data):
    """One request with the key of this moment. A program that was started anew has a new one, so the file is read again once."""
    for again in (False, True):
        there = door()
        if not there:
            raise Away(AWAY)
        try:
            with OPEN.open(urllib.request.Request(there[0] + path, None if data is None else json.dumps(data).encode(), {"Authorization": "Bearer " + there[1], "Content-Type": "application/json"}), timeout=15) as r:
                return json.loads(r.read(20000))
        except urllib.error.HTTPError as e:
            e.close()
            if again or e.code != 401:
                raise Away(STRANGE) from None
        except ValueError:
            raise Away(STRANGE) from None
        except OSError:
            raise Away(AWAY) from None


def ask(d):
    """d: what the page wants, {"what": "say", "text"}, {"what": "yes" | "no" | "answer", "id"} or {"what": "stop"}
    -> {"did"} | {"ask", "id"} | {"doing", "id"} | {"no", "why"}. It always answers."""
    what, known = str(d.get("what") or ""), re.sub(r"[^\w-]", "", str(d.get("id") or ""))[:40]
    try:
        if what == "say":
            text = " ".join(str(d.get("text") or "").split())[:LONG]
            said = one("/say", {"text": text}) if text else {"no": "Nothing was said.", "why": "unknown"}
        elif what in ("yes", "no"):
            said = one("/" + what, {"id": known})
        elif what == "answer":
            said = one("/answer?" + urllib.parse.urlencode({"id": known}), None)
        else:
            said = one("/stop", {})
    except Away as e:
        return {"no": str(e), "why": "away"}
    kept = {key: str(said[key])[:300] for key in ("did", "ask", "no", "doing", "id", "why") if isinstance(said, dict) and said.get(key)}
    return kept if any(key in kept for key in ("did", "ask", "no", "doing")) else {"no": STRANGE, "why": "failed"}
