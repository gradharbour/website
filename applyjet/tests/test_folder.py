"""What GradHarbour's copy of ApplyJet must never do, whatever a later version brings (../docs/APPLYJET.md).

  python tests/test_folder.py
"""
import os, pathlib, re, subprocess, sys, unittest

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path[:0] = [str(HERE), str(ROOT / "tools")]
import demo_papers  # noqa: E402

NEVER = ("apply_form", "form_browser", "gmail", "connect", "ai_match", "smtplib", "imaplib", "webbrowser", "playwright", "selenium")   # they send, sign in or fill in


def tool(*words):
    home = pathlib.Path(demo_papers.folder())
    env = {**{k: v for k, v in os.environ.items() if not k.startswith("APPLYJET_")}, "APPLYJET_CLIENTS": str(home.parent), "APPLYJET_DB": str(home.parent.parent / "applyjet.db"),
           "APPLYJET_TODAY": "2026-12-21", "PYTHONUTF8": "1"}
    return subprocess.run([sys.executable, str(ROOT / "tools" / "applyjet.py"), "--client", demo_papers.ID, *words], cwd=ROOT, env=env, capture_output=True, text=True, encoding="utf-8")


class Folder(unittest.TestCase):
    def test_nothing_is_sent(self):
        """apply sends no form, also with --submit and also for a job a person let through: it says how to hand the job over"""
        kept = pathlib.Path(demo_papers.folder()) / "data" / "applications.json"
        job = "fernway-digital-marketing-executive"
        before = kept.read_bytes()
        self.assertIn(job.encode(), before)
        for more in ([], ["--submit"]):
            r = tool("apply", job, *more)
            self.assertEqual(r.returncode, 7, r.stdout + r.stderr)
            self.assertIn("a named person of the team sends every application", r.stdout + r.stderr)
        self.assertEqual(kept.read_bytes(), before)

    def test_commands_that_are_not_here(self):
        for words in (["gmail"], ["export", "--for", "hubspot"]):
            r = tool(*words)
            self.assertEqual((r.returncode, "error: argument" in r.stderr), (2, True), r.stdout + r.stderr)

    def test_no_tool_that_sends(self):
        """no program here can press a button of a page, read a mailbox or send a mail"""
        for path in sorted((ROOT / "tools").glob("*.py")):
            self.assertNotIn(path.stem, NEVER)
            for m in re.finditer(r"^\s*(?:import|from)\s+([\w., ]+)", path.read_text(encoding="utf-8"), re.M):
                for name in re.findall(r"\w+", m[1]):
                    self.assertNotIn(name, NEVER, path.name)

    def test_worker_for_a_customer(self):
        """the worker of one client is told that a customer of GradHarbour is taken and given back by the run, never with tools/batch.py"""
        text = (ROOT / ".claude" / "agents" / "client-worker.md").read_text(encoding="utf-8")
        self.assertRegex(text, r"customer of GradHarbour[^\n]*never claim[^\n]*gradharbour/run\.py next[^\n]*gradharbour/run\.py finish")

    def test_no_hint_to_send(self):
        """no program here tells an agent to send an application, in no mode: the next step of a job that is ready is a named person of the team"""
        for path in sorted((ROOT / "tools").glob("*.py")):
            text = path.read_text(encoding="utf-8")
            for said in (r"apply \S+ --submit", "other portals by hand", "submit after every gate"):
                self.assertIsNone(re.search(said, text), f"{path.name}: {said}")
        self.assertNotIn("submit after every gate", (ROOT / "docs" / "data_model.md").read_text(encoding="utf-8"))

    def test_agents(self):
        """the three that would write to somebody or look into a mailbox are off, and every one is told what it may never do"""
        off = []
        for path in sorted((ROOT / ".claude" / "agents").glob("*.md")):
            head, body = path.read_text(encoding="utf-8").split("---", 2)[1:]
            if re.search(r"^on: no$", head, re.M):
                off.append(path.stem)
                continue
            self.assertIn("Never add code that submits" if path.stem == "brain" else "Never submit an application and never tick a consent box", body, path.name)
            self.assertNotRegex(head, r"(?i)gmail", path.name)
        self.assertEqual(off, ["apply-assistant", "inbox-monitor", "outreach-drafter"])


if __name__ == "__main__":
    unittest.main()
