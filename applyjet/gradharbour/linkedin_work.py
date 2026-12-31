"""linkedin_work.py: what a computer of the team writes for LinkedIn (../docs/LINKEDIN.md of the website). pc.py calls take() when GradHarbour says that something waits.

One piece of work belongs to one customer and is one of three things:
  profile   the new texts, from the page that a person of the team pasted
  check     texts that somebody changed by hand: only the fixed rules, and no AI
  notes     what goes to the people whom the customer writes to, at most ten at a time
The AI gets a page of text and answers with text. linkedin_texts.py makes the page and holds the answer against the confirmed facts, in a process of its own.
Nothing here opens LinkedIn: a person reads the texts and puts them in. And nothing of a customer is written on this computer.
"""
import json
import time

import pc

CORRECTIONS = 2                 # that one text may need. Then the best version goes, with its faults beside it for the team


class Useless(pc.Failed):
    """It does not get better by trying again."""


def rules(computer, word, d):
    return computer.program("linkedin_texts.py", word, stdin=json.dumps(d, ensure_ascii=False), timeout=120)[1]


def with_ai(computer, work, do):
    """do(talk) in a conversation of its own, with whoever writes for this customer now, and the name of that one."""
    whole = lambda talk: (do(talk), getattr(talk, "name", "Claude"))
    if hasattr(computer, "goes_on"):                             # Claude, or ChatGPT for a customer whom an owner switched it on for
        gpt = computer.listed(work["customer"])
        try:
            computer.who(gpt)
        except pc.Failed as e:                                   # nobody here can write for this customer now. For the others somebody can
            e.until = getattr(e, "until", None) or time.time() + pc.HOUR
            raise
        return computer.goes_on(gpt, whole)
    with computer.talk() as talk:
        return whole(talk)


def again(wrong, what, more=()):
    """What the AI is told when its answer can't go like this."""
    lines = ["NOT READY YET:" if wrong else "Everything in it is right. These points can still be won, only from the facts:", *(f"- {x}" for x in wrong or more)]
    if wrong and more:
        lines += ["And these points can still be won, only from the facts:", *(f"- {x}" for x in more)]
    return "\n".join(lines)[:3500] + f"\n{what} After the last part comes the line === END ==="


def step(computer, **now):
    """What the app on this computer shows."""
    if hasattr(computer, "doing"):
        computer.doing(**now)


# ------------------------------------------------------------------ the three pieces of work -------
def split(computer, work, d):
    """The pasted page in its parts, word for word."""
    page = rules(computer, "page", d)["page"]

    def do(talk):
        message, best = page, None
        for _ in range(2):
            new = rules(computer, "check", {**d, "text": talk.ask(message)})
            best = new if best is None or len(new["wrong"]) <= len(best["wrong"]) else best
            if not best["wrong"]:
                break
            message = again(new["wrong"] or best["wrong"], "Give the whole part === PROFILE === again.")
        return best["there"]
    there = with_ai(computer, work, do)[0]
    if not there["headline"] and not there["roles"]:
        raise Useless("The pasted page does not look like a LinkedIn profile. Open the profile, copy the whole page and paste it again.")
    return there


def profile(computer, work, base):
    step(computer, step="read")
    d = {**base, "step": "write", "there": split(computer, work, {**base, "step": "split", "pasted": work["pasted"]})}
    page = rules(computer, "page", d)["page"]

    def do(talk):
        message, have, best, asked = page, {}, None, False
        for _ in range(1 + CORRECTIONS):
            step(computer, step="write")
            text = talk.ask(message)
            step(computer, step="check")
            new = rules(computer, "check", {**d, "have": have, "text": text})
            have, best = new["have"], new if best is None or new["rank"] <= best["rank"] else best
            more = [] if asked else new.get("more") or []            # asked for once: what the writer leaves out then, the facts do not have
            if not new["wrong"] and not more:
                break
            asked = asked or bool(more)
            message = again(new["wrong"], "Change only this. Give only the parts that are named here, each one whole.", more)
        return best
    said, ai = with_ai(computer, work, do)
    if not said["texts"]:
        raise pc.Failed("The AI gave no texts that could be read.")
    return {**{k: said[k] for k in ("texts", "points", "lost", "problems")}, "ai": ai}


def check(computer, work, base):
    step(computer, step="check")
    said = rules(computer, "check", {**base, "step": "texts", "texts": work["texts"]})
    return {k: said[k] for k in ("points", "lost", "problems")}


def notes(computer, work, base):
    d = {**base, "step": "notes", "people": work["people"]}
    page = rules(computer, "page", d)["page"]

    def do(talk):
        message, have = page, {}
        for _ in range(1 + CORRECTIONS):
            step(computer, step="write")
            text = talk.ask(message)
            step(computer, step="check")
            new = rules(computer, "check", {**d, "have": have, "text": text})
            have = new["have"]
            if not new["wrong"]:
                break
            message = again(new["wrong"], "Correct only this. Give the part === NOTES === again with only the people who are named here, each one with all three texts.")
        return new
    said, ai = with_ai(computer, work, do)
    return {"notes": said["notes"], "out": said["out"], "ai": ai}


KINDS = {"profile": (profile, "LinkedIn profile"), "check": (check, "LinkedIn profile"), "notes": (notes, "LinkedIn notes")}


# ------------------------------------------------------------------ from GradHarbour, and back -------
def send(computer, work, said):
    """False when GradHarbour does not want it any more: somebody changed it in between, or another computer has it now."""
    for wait in (5, 30, 0):
        try:
            status, answer = computer.http("POST", "/api/agent/linkedin/done", {"customer": work["customer"], "claim": work["claim"], **said}, computer.read_key(computer.key_file()))
            break
        except pc.Away:                                          # what was written is not lost because of one minute without internet
            if not wait:
                raise
            computer.wait(wait)
    if status == 401:
        raise pc.Gone()
    if status == 422 and "failed" not in said:
        return send(computer, work, {"failed": f"GradHarbour did not take it: {answer.get('error')}", "again": True})
    return status < 400


def take(computer):
    """One piece of work, from the first page to the last. False when there is none for this computer: then the loop goes on with the customers."""
    computer.linkedin_late = late = {k: at for k, at in getattr(computer, "linkedin_late", {}).items() if at > time.time()}      # who waits for an AI that can't write now
    work = computer.ask("GET", "/api/agent/linkedin/next" + ("?not=" + ",".join(late) if late else ""))["work"]
    if not work:
        return False
    said, stops, before = {"back": True}, None, getattr(computer, "now", None)
    do, name = KINDS.get(work["what"], (None, ""))
    step(computer, customer=work["customer"], company="", role=name, step="read")
    try:
        with pc.awake():
            said = do(computer, work, {k: work[k] for k in ("name", "facts", "targets")})
        step(computer, step="send")
    except pc.Trouble as e:                                      # this computer can't write now: the piece goes back at once, and another computer takes it
        stops = e
    except pc.Failed as e:
        until = getattr(e, "until", None)
        if until:                                                # only this customer has to wait
            late[work["customer"]] = until
        elif not computer.leave_now():
            said = {"failed": str(e)[:300], "again": not isinstance(e, Useless)}
    except (pc.Gone, pc.Away):
        raise
    except Exception as e:                                       # a fault in here. Three of them and the team reads why
        said = {"failed": f"The program had a fault ({type(e).__name__})", "again": True}
    try:
        there = send(computer, work, said)
    finally:
        step(computer, **(before or {}))
    computer.log(f"{name or 'LinkedIn'}: " + ("given back" if "back" in said else said.get("failed") or ("done" if there else "somebody changed it in the meantime")))
    if stops:
        raise stops
    return True
