"""mails.py: who is signed in to Gmail in a customer's own browser. In plain words: APPLYJET-APP.md in the docs of the website ("Gmail accounts").

Chrome writes on its window what stands in front: "Inbox (3) - name@gmail.com - Gmail". That line is all that is read here: no page, no email, no cookie, no password. Kept in
desk.json is yes, another account or no, and when. The address stays in memory.

  while it is open   the window of Gmail is looked at every two seconds
  once a day         a Gmail that was signed in is opened for a moment, out of sight, one customer after the other. So a sign-in that is over is seen before somebody needs
                     it, and one that is used now and then stays. Never while that browser is open, and never when this computer is short of memory
A person types every log-in. Only the standard library is used.
"""
import contextlib
import re
import threading
import time

import screen

SITE = "job-email"                                               # its key in the lists of sites (desk.py)
IN = re.compile(r"([\w.+-]+@[\w-]+(?:\.[\w-]+)+)\s+[-\u2013]\s+(?:Gmail|Practice mail)\b")
OUT = re.compile(r"^(?:Gmail|Practice mail|Sign in|Google Accounts?)\b", re.I)
EVERY, LATE, DAY, FREE = 2, 40, 20 * 3600, 900                   # seconds between two looks, seconds that Gmail may take to say who is signed in, after so long it is looked at again, MB


def plain(address):
    """Gmail reads "Eva.Jobs+x@googlemail.com" and "evajobs@gmail.com" as one."""
    name, _, host = address.lower().partition("@")
    if host in ("gmail.com", "googlemail.com"):
        return name.split("+")[0].replace(".", "") + "@gmail.com"
    return name + "@" + host


class Mails:
    def __init__(self, desk, key):
        """key: the word for a customer in desk.json."""
        self.desk, self.key = desk, key
        self.asked, self.other, self.line, self.now, self.leaves, self.turn = {}, {}, [], "", False, 0
        threading.Thread(target=self.run, daemon=True).start()

    # ---- what a window says
    def read(self, who, pid):
        """("in" | "other" | "out" | None, address). None: it does not say anything yet."""
        lines = screen.titles(pid)
        found = [m[1] for m in map(IN.search, lines) if m]
        if found:
            mine = plain(self.desk.person(who)["email"])
            return ("in", "") if any(plain(one) == mine for one in found) else ("other", found[0])
        late = time.monotonic() - self.asked.get(who, time.monotonic()) > LATE
        return ("out", "") if late and any(OUT.match(one) for one in lines) else (None, "")

    def keep(self, who, said, address=""):
        if not said:
            return
        key, shelf = self.key(who), self.desk.shelf
        before = shelf.read().get(key, {}).get("mail") or {}
        if address:
            self.other[who] = address
        else:
            self.other.pop(who, None)
        if before.get("is") == said and time.time() - before.get("at", 0) < 600:
            return
        shelf.change(key, mail={"is": said, "at": int(time.time())})
        if (said == "in") != (SITE in shelf.read().get(key, {}).get("sites", {})):
            shelf.signed(key, SITE, said == "in")
        self.desk.changed()

    def told(self, who, kept):
        """For the window: {is, at, address}, or None while nobody knows."""
        mark = kept.get(self.key(who), {}).get("mail")
        return {"is": mark["is"], "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(mark["at"])), "address": self.other.get(who, "")} if mark else None

    # ---- looking
    def run(self):
        while not self.desk.over.wait(EVERY):
            with contextlib.suppress(Exception):                 # a customer left the list just now: the next look comes in two seconds
                self.look()
                if not self.line and not self.desk.practice:
                    self.line = self.due()[:1]
                if self.line and screen.tells():
                    self.visit(self.line.pop(0))
                    self.desk.changed()

    def look(self):
        self.turn += 1
        if not screen.tells():
            return
        for (who, use), one in list(self.desk.browsers.items()):
            if use != "hand" or who == self.now:
                continue
            # One that an earlier window of the app left open is no child of this program. It is looked for now and then.
            pid = one.child.pid if one.on() else one.stayed() if self.turn % 10 == 1 else None
            if pid:
                with contextlib.suppress(Exception):             # it closed just now
                    self.keep(who, *self.read(who, pid))
            elif not one.on():
                self.asked.pop(who, None)

    def known(self):
        """Everybody whose Gmail was signed in on this computer once: [(customer, when it was seen last)]."""
        kept = self.desk.shelf.read()
        marks = [(p["id"], kept.get(self.key(p["id"]), {})) for p in self.desk.people]
        return [(who, (mark.get("mail") or {}).get("at", 0)) for who, mark in marks if (mark.get("mail") or {}).get("is") == "in" or SITE in mark.get("sites", {})]

    def due(self):
        free = screen.free()
        return [who for who, at in self.known() if time.time() - at > DAY] if free is None or free > FREE else []

    def all(self):
        """"Check all": everybody at once, one after the other."""
        self.line = [who for who, _ in sorted(self.known(), key=lambda one: one[1])]

    def visit(self, who):
        """Opens the Gmail of one customer out of sight, reads the title of its window, and closes it as a person does."""
        one, said, address = self.desk.browser(who, "hand"), None, ""
        if one.now() is not None:                                # somebody has it open: look() sees it
            return
        self.now, self.leaves = who, False
        try:
            self.asked[who] = time.monotonic()
            one.hand(self.desk.site(SITE)["url"], screen.aside() or [0, 0, 900, 700], alone=True)
            while one.on() and not said and not self.leaves and time.monotonic() - self.asked[who] < LATE + 5:
                time.sleep(0.5)
                screen.quiet(one.child.pid)
                said, address = self.read(who, one.child.pid)
            self.keep(who, said, address)
        finally:
            with contextlib.suppress(Exception):
                screen.close(one.child.pid)
            one.shut(hard=True)
            self.asked.pop(who, None)
            self.now = ""

    def leave(self, who):
        """A person wants this browser now: the look out of sight ends first, or their page would open where nobody sees it."""
        self.leaves = True
        for _ in range(120):
            if self.now != who:
                return
            time.sleep(0.25)
