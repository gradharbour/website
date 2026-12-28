"""A teammate's computer for scripts/apply-path.mjs: the real program (gradharbour/pc.py and everything it calls) against the website that Node runs. Only what
needs LibreOffice, the internet or a Claude account is played, as in tests/test_gradharbour_pc.py. One order as JSON on each line of stdin, one answer on stdout:

  {"do": "paper", "lines": [...]}                          a small real PDF, in base64: the CV that a made-up customer uploads
  {"do": "facts", "id": "p-nora"}                          the facts of the example client, as those of this made-up person
  {"do": "join", "name": "Desk", "ticket": "..."}          the line of Team > Computers was pasted here
  {"do": "turn", "name": "Desk"}                           one look at everything (pc.Computer.turn)
  {"do": "jobs", "jobs": [{"company", "title", "url"}]}    what the job search finds from now on
  {"do": "answers", "text": "[1]\\nAnswer: ..."}            what the stand-in for Claude answers about a form
  {"do": "clean"}                                          nothing of a customer lies on these computers

URL, NEWEST: the address of the website and the version of the program it hands out."""
import base64
import json
import os
import pathlib
import sys
import traceback

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
SAY, sys.stdout = sys.stdout, sys.stderr
sys.stdin.reconfigure(encoding="utf-8")
SAY.reconfigure(encoding="utf-8")
import test_gradharbour_pc as t  # noqa: E402


class Desk(t.Computers):
    locals().update({name: None for name in dir(t.Computers) if name.startswith("test")})

    def runTest(self):
        pass

    def start(self):
        self.url, self.key, self.control, self.stop = os.environ["URL"], "gha_no-key-of-this-run", "", lambda: None

    def op(self, do, **given):
        return {"computers": {"newest": os.environ["NEWEST"]}, "line": {"ticket": getattr(self, "ticket", "")}}[do]


def main():
    desk, boxes = Desk(), {}
    desk.setUp()
    desk.board[:] = []
    t.run.progress.version = lambda: os.environ["NEWEST"]      # a packed program reads it from the file VERSION, like pc.py

    def do(what, name="Desk", **given):
        if what == "paper":
            return base64.b64encode(t.base.pdf(*given["lines"])).decode()
        if what == "facts":
            return t.base.theirs((t.base.DEMO / "profile" / "facts.md").read_bytes(), given["id"]).decode()
        if what == "join":
            desk.ticket = given["ticket"]
            boxes[name] = desk.computer(name)
            return boxes[name].state["name"]
        if what == "turn":
            box, box.calls = boxes[name], []
            wait = desk.turn(box)
            return {"wait": wait, "problem": box.problem, "calls": [[words, code, json.loads(out)] for words, code, out in box.calls]}
        if what == "jobs":
            desk.board[:] = [desk.advert(job.pop("company"), **job) for job in given["jobs"]]
            return len(desk.board)
        if what == "answers":
            return desk.says(answers=given["text"])
        if what == "heard":
            return desk.texts() if desk.heard.exists() else []
        if what == "clean":
            return desk.clean(*boxes.values())
        raise ValueError(what)

    try:
        for line in sys.stdin:
            order = json.loads(line)
            try:
                said = {"ok": do(order.pop("do"), **order)}
            except Exception:
                said = {"error": traceback.format_exc()}
            SAY.write(json.dumps(said) + "\n")
            SAY.flush()
    finally:
        desk.doCleanups()


if __name__ == "__main__":
    main()
