"""practice_accounts.py: log-ins to practise with. Some of the made-up employers (window/practice) want an account or a code before their form. For the made-up
customers this file is what GradHarbour is for the real ones (APPLYJET-WINDOW.md in the docs of the website, "Log-ins and new accounts"): the passwords that are
saved, the rules, and the mailbox with the codes. It answers in the same shapes, so the window does the same with both.

All of it is made up, stays in memory and is gone when the practice window closes. Only the standard library is used.
"""
import calendar
import contextlib
import json
import secrets
import string
import threading
import time
import urllib.parse

RIGHT = "Practice-1234"         # what Northolme knows for all three customers. Its page says so: anybody can go on by hand
SAVED = {"practice-eva": RIGHT, "practice-liam": None, "practice-priya": "Practice-old-1"}      # and what is saved for it: the right one, nothing, an old one
TRIES = 2                       # so often a password may be refused. Then a person puts it right


class No(Exception):
    """Why there is no password and no code, in words for the person at the window."""


def strong(word):
    return len(word) >= 8 and all(any(c in kind for c in word) for kind in (string.ascii_lowercase, string.ascii_uppercase, string.digits)) and not word.isalnum()


def fresh():
    """A password for one new account."""
    while True:
        word = "".join(secrets.choice("abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%*-_") for _ in range(16))
        if strong(word):
            return word


class Accounts:
    def __init__(self, people, codes):
        self.codes, self.lock, self.mails = codes, threading.Lock(), {}             # mails: employer -> when its last code went out
        self.emails = {p["id"]: p["email"] for p in people}
        self.there = {("northolme", p["email"]): RIGHT for p in people}             # (employer, address) -> the password that opens it
        self.saved = {(who, "northolme"): {"password": word, "new": False, "refused": 0} for who, word in SAVED.items() if word}

    # ---- the employers
    def site(self, name, path, body):
        """What an employer says to its own page, as the status of the answer. None: it is something else."""
        if path not in ("/account", "/sign-in"):
            return None
        said = {}
        with contextlib.suppress(ValueError):
            said = json.loads(body)
        mail, word = (str(said.get(k) or "") if isinstance(said, dict) else "" for k in ("email", "password"))
        key = name, mail.strip().lower()
        with self.lock:
            there = self.there.get(key)
            if path == "/sign-in":
                return 204 if there and there == word else 401
            if there or not strong(word):
                return 409 if there else 422
            self.there[key] = word
        return 201

    # ---- what GradHarbour does
    def answer(self, what, who, ask):
        """login: the account of this page. said: what became of it. code: what the employer emailed, never one from before the page asked for it."""
        host = urllib.parse.urlsplit(ask["url"]).hostname or ""
        name = host.split(".")[0]
        with self.lock:
            if what == "code":
                since = calendar.timegm(time.strptime(ask["since"][:19], "%Y-%m-%dT%H:%M:%S"))
                return {"code": self.codes[name]} if self.mails.get(name, 0) >= since else {"none": True}
            one = self.saved.get((who, name))
            if what == "said":
                how = ask.get("how")
                if one and how in ("in", "made"):
                    one.update(new=False, refused=0)
                elif one and how == "refused":
                    one["refused"] += 1
                elif one and one["new"]:                         # exists or closed: nobody knows whether this password opens anything
                    del self.saved[who, name]
                return {"again": bool(one) and how == "refused" and one["refused"] < TRIES}
            if one and one["refused"] >= TRIES:
                raise No(f"{host} refused the saved password twice. With a real customer somebody puts the right one into Passwords now. In practice, sign in by hand: the page says how.")
            mine = {"host": host, "email": self.emails[who], "terms": True}          # terms: the made-up owner allows the terms of the made-up employers
            if one and not one["new"]:
                return {**mine, "password": one["password"], "isNew": False}
            if ask.get("want") != "new":
                return {**mine, "none": True}
            if not one:                                         # asked again before the employer has said yes: the same password, for the account may be there already
                self.saved[who, name] = one = {"password": fresh(), "new": True, "refused": 0}
            return {**mine, "password": one["password"], "isNew": True}
