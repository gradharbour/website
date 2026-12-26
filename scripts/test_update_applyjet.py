"""Tests of scripts/update-applyjet.py, with a small made-up ApplyJet and a small made-up folder, both in a temporary place.

  python scripts/test_update_applyjet.py

Each stop has its own test with a planted case: the run has to stop, say why, and leave every file as it was. Needs git, no network.
"""
import contextlib, importlib.util, io, json, os, subprocess, sys, tempfile, unittest, unittest.mock

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("update_applyjet", os.path.join(HERE, "update-applyjet.py"))
U = importlib.util.module_from_spec(spec)
spec.loader.exec_module(U)

THEIRS = {
    "LICENSE": "Free for everybody.\n",
    "README.md": "A page we do not take.\n",
    "config/applyjet.json": '{"limits": {"day": 10}, "gate": 85}\n',
    "tools/one.py": "import two\n\nprint(two.WORD)\n",
    "tools/two.py": "import gmail\n\nWORD = 'yes'\n\n\ndef send():\n    gmail.send()\n",
    "tools/gmail.py": "def send():\n    pass\n",
    "tests/run_tests.py": "import sys\nsys.path.insert(0, 'tools')\nimport two\nassert two.WORD\n",
    "tools/check_agents.py": "print('all OK')\n",
    "tools/check_links.py": "print('all OK')\n",
}
ALLOW = """# made up
take LICENSE
take config/applyjet.json
take tests/run_tests.py
take tools/check_agents.py
take tools/check_links.py
take tools/one.py
take tools/two.py
out README.md another page stands in its place
out tools/gmail.py nothing here sends
own gradharbour/
own OURS.md
own .gitignore
"""
CHANGES = """=== tools/two.py
why: nothing here sends
<<<<
import gmail

====
>>>>

=== tools/two.py
why: nothing here sends
<<<<
def send():
[...]
    gmail.send()
====
def send():
    raise SystemExit(7)
>>>>
"""


def put(folder, files):
    for name, words in files.items():
        path = os.path.join(folder, *name.split("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            f.write(words)


def git(folder, *args):
    subprocess.run(["git", "-C", folder, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", *args], check=True, capture_output=True)


class Update(unittest.TestCase):
    def setUp(self):
        top = tempfile.TemporaryDirectory(prefix="update-applyjet-", ignore_cleanup_errors=True)
        self.addCleanup(top.cleanup)
        self.source, repo = os.path.join(top.name, "source"), os.path.join(top.name, "repo")
        self.folder = os.path.join(repo, "applyjet")
        put(self.source, THEIRS)
        put(self.folder, {"gradharbour/upstream/allow.txt": ALLOW, "gradharbour/upstream/changes.txt": CHANGES, "OURS.md": "Ours.\n", ".gitignore": "clients/*\n__pycache__/\n"})
        for folder in (self.source, repo):
            git(folder, "init", "-q")
        self.commit()
        self.run_it()

    def commit(self):
        git(self.source, "add", "-A")
        git(self.source, "commit", "-q", "--allow-empty", "-m", "next")

    def change(self, files):
        put(self.source, files)
        self.commit()

    def run_it(self, **given):
        self.said = []
        with contextlib.redirect_stdout(io.StringIO()):
            return U.update(self.source, self.folder, say=self.said.append, **given)

    def all(self):
        out = {}
        for base, _, files in os.walk(self.folder):
            for f in files:
                with open(os.path.join(base, f), "rb") as x:
                    out[os.path.relpath(os.path.join(base, f), self.folder).replace(os.sep, "/")] = x.read()
        return out

    def stops(self, *words, **given):
        """It stops, says these words, and no file of the folder is another one than before."""
        before = self.all()
        with self.assertRaises(U.Stop) as stop:
            self.run_it(**given)
        for word in words:
            self.assertIn(word, str(stop.exception))
        self.assertEqual(self.all(), before)

    # ---- when all is well
    def test_a_version_comes_in(self):
        """only the files of the list, with our changes, and where they came from"""
        there = self.all()
        self.assertEqual(sorted(p for p in there if not p.startswith("gradharbour/")),
                         sorted([".gitignore", "LICENSE", "OURS.md", "config/applyjet.json", "tests/run_tests.py", "tools/check_agents.py", "tools/check_links.py", "tools/one.py", "tools/two.py"]))
        self.assertEqual(there["tools/two.py"].decode(), "WORD = 'yes'\n\n\ndef send():\n    raise SystemExit(7)\n")
        state = json.loads(there["gradharbour/upstream/UPSTREAM.json"])
        self.assertEqual(state["commit"], subprocess.run(["git", "-C", self.source, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip())
        self.assertEqual(state["files"]["tools/two.py"], U.sha(there["tools/two.py"]))
        self.assertNotIn("OURS.md", state["files"])
        U.verify(self.folder)

    def test_clone_of_a_clone(self):
        """a clone of a folder on this computer: its path, with the name of a person in it, never comes into the folder"""
        git(self.source, "remote", "add", "origin", "https://github.com/example/applyjet.git")
        self.run_it()
        git(self.source, "remote", "set-url", "origin", "C:/Users/" + "Somebody/src/applyjet")
        self.run_it()
        self.assertEqual(U.verify(self.folder)[0]["repository"], "https://github.com/example/applyjet.git")

    def test_a_later_version(self):
        """new words come in, a file that left the list goes, a changed setting is named, and ours stay"""
        self.change({"tools/one.py": "import two\n\nprint(two.WORD, 2)\n", "config/applyjet.json": '{"limits": {"day": 12, "week": 40}}\n'})
        put(self.folder, {"OURS.md": "Ours, and newer.\n"})
        before = self.all()
        self.run_it(check=True)
        self.assertEqual(self.all(), before)                     # --check only says it
        self.assertIn("CHECK: ready to come in. Nothing was changed.", self.said)
        self.run_it()
        for line in ("limits.day was 10, is now 12", "limits.week is new", "gate is gone"):
            self.assertIn("SETTING: config/applyjet.json: " + line, self.said)
        there = self.all()
        self.assertIn(b"WORD, 2", there["tools/one.py"])
        self.assertEqual(there["OURS.md"], b"Ours, and newer.\n")

        put(self.folder, {"gradharbour/upstream/allow.txt": there["gradharbour/upstream/allow.txt"].decode().replace("take tools/one.py", "out tools/one.py not needed")})
        with self.assertRaises(U.Stop) as stop:
            U.verify(self.folder)
        self.assertIn("allow.txt or changes.txt was changed after the last run", str(stop.exception))
        self.run_it()
        self.assertNotIn("tools/one.py", self.all())
        U.verify(self.folder)

    def test_new_words_about_sending(self):
        """a later version that tells somebody to send, sign in or read a mailbox comes in only under the eyes of a person: each such line is shown"""
        self.change({"tools/one.py": THEIRS["tools/one.py"] + "# When all is ready press Submit.\n# A new line about nothing.\n"})
        self.run_it(check=True)
        self.assertEqual([x for x in self.said if x.startswith("LOOK: ")], ["LOOK: tools/one.py says now: # When all is ready press Submit."])
        self.run_it()
        self.run_it()
        self.assertEqual([x for x in self.said if x.startswith("LOOK: ")], [])

    def test_line_ends_and_customers_do_not_count(self):
        """a checkout with the line ends of Windows is the same file, and an ignored customer's folder is nobody's change"""
        path = os.path.join(self.folder, "tools", "one.py")
        with open(path, "rb") as f:
            data = f.read()
        with open(path, "wb") as f:
            f.write(data.replace(b"\n", b"\r\n"))
        put(self.folder, {"clients/somebody/facts.md": "Not ours to look at.\n"})
        U.verify(self.folder)
        self.run_it()

    # ---- each stop
    def test_dirty_checkout(self):
        put(self.source, {"tools/one.py": "print('not saved')\n"})
        self.stops("has changes of its own")

    def test_new_file_that_nobody_named(self):
        self.change({"tools/three.py": "print(3)\n"})
        self.stops("files that no list names", "tools/three.py")

    def test_file_that_is_gone(self):
        os.remove(os.path.join(self.source, "tools", "one.py"))
        self.commit()
        self.stops("does not have any more", "tools/one.py")

    def test_file_of_ours_changed_by_hand(self):
        put(self.folder, {"tools/one.py": "import two\n\nprint('by hand')\n"})
        self.stops("tools/one.py: was changed by hand")
        with self.assertRaises(U.Stop):
            U.verify(self.folder)

    def test_file_of_ours_deleted_by_hand(self):
        os.remove(os.path.join(self.folder, "LICENSE"))
        self.stops("LICENSE: is missing")

    def test_file_on_no_list_in_the_folder(self):
        put(self.folder, {"tools/extra.py": "print(1)\n"})
        self.stops("tools/extra.py: is on no list")

    def test_passage_that_is_gone(self):
        self.change({"tools/two.py": THEIRS["tools/two.py"].replace("def send():", "def send_it():")})
        self.stops("tools/two.py: a passage to replace is gone", "nothing here sends", "def send():")

    def test_passage_that_stands_there_twice(self):
        self.change({"tools/two.py": THEIRS["tools/two.py"] + "\n\ndef send():\n    gmail.send()\n"})
        self.stops("stands there 2 times")

    def test_phone_number(self):
        self.change({"tools/one.py": "import two\n\nprint(two.WORD, '+353 86 123 4957')\n"})
        self.stops("tools/one.py:3: a phone number")

    def test_mail_address_key_path_and_word(self):
        for planted, said in (("jane@realshop.ie", "a mail address"), ("AKIA" + "ABCDEFGH12345678", "a key"), ("C:/" + "Users/Jane/cv", "a path of a computer")):
            with self.subTest(said):
                self.change({"tools/one.py": f"import two\n\nprint(two.WORD, {planted!r})\n"})
                self.stops("tools/one.py:3: " + said)
        self.change({"tools/one.py": "import two\n\nprint(two.WORD, 'Jane Realname', 'nora@example.com')\n"})
        self.run_it(check=True)                                  # without the list of words nobody knows her
        self.stops("tools/one.py: a word of the list outside the repository (line 2)", words=[(2, "jane realname")])

    def test_personal_data_in_a_file_of_our_own(self):
        put(self.folder, {"OURS.md": "Call +353 86 123 4957.\n"})
        self.stops("OURS.md:1: a phone number")

    def test_name_and_file_that_are_not_there(self):
        self.change({"tools/one.py": "import two, gmail\n\nprint(two.WORD, NOWHERE, 'gmail.py')\n"})
        self.stops("imports gmail, which is not here", "names gmail.py, which is not here", "uses the name NOWHERE, which nothing defines")

    def test_does_not_compile(self):
        self.change({"tools/one.py": "import two\nprint(\n"})
        self.stops("tools/one.py:2: does not compile")

    def test_failing_test(self):
        self.change({"tests/run_tests.py": "raise SystemExit('one of theirs fails')\n"})
        self.stops("tests/run_tests.py fails", "one of theirs fails")

    # ---- the newest version and its page for people
    def test_the_newest(self):
        """a made-up later version: the page names what is new, what changed and what of ours no longer fits, and an older one is not taken"""
        put(self.folder, {"gradharbour/upstream/allow.txt": ALLOW + "take docs/rules.md\ntake tools/applyjet.py\n"})
        self.change({"docs/rules.md": "# Rules\n\nOne page.\n", "tools/applyjet.py": "def gates(add):\n    add(\"pages\", 1)\n"})
        self.run_it()
        first, before = subprocess.run(["git", "-C", self.source, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip(), self.all()
        top = os.path.dirname(self.source)
        self.assertIn("nothing new", U.with_page(U.fetch(self.source, os.path.join(top, "same")), self.folder, say=self.said.append)[0])

        self.change({"docs/rules.md": "# Rules\n\nTwo pages.\n```\nWhen it is ready press Submit.\n", "tools/applyjet.py": "def gates(add):\n    add(\"pages\", 1)\n    add(\"photo\", 1)\n\n\n# python tools/applyjet.py letters\n",
                     "config/applyjet.json": '{"limits": {"week": 3}, "gate": 85, "sources": {"sites": [{"id": "new", "l": "New Board"}]}}\n', "tools/three.py": "print(3)\n",
                     "tools/two.py": THEIRS["tools/two.py"].replace("def send():", "def send_it():"),
                     "tests/run_tests.py": "import os\nassert 'MY_KEY' not in os.environ, 'it sees a key'\nassert not os.listdir(os.path.expanduser('~')), 'it sees the home folder'\n"})
        page, stop = U.with_page(U.fetch(self.source, os.path.join(top, "new")), self.folder, say=self.said.append)
        self.assertIn("tools/three.py", stop)
        self.assertEqual(self.all(), before)
        for line in ("Not yet. Nothing was changed.", "no longer fit: 1", "`tools/two.py`: nothing here sends", "tools/two.py, line 6, says now: def send_it():", "was: One page.", "now: Two pages.", "docs/rules.md: When it is ready press Submit.",
                     "gone: config/applyjet.json: limits.day (a customer may still have a value for it)", "new: config/applyjet.json: limits.week", "new: photo", "new: New Board", "new: python tools/applyjet.py letters", " next\n"):
            self.assertIn(line, page)
        self.assertEqual(page.count("```") % 2, 0)                   # their own marks do not end a box
        self.assertNotIn("now: ```", page)

        put(self.folder, {"gradharbour/upstream/allow.txt": ALLOW + "take docs/rules.md\ntake tools/applyjet.py\nout tools/three.py not needed\n", "gradharbour/upstream/changes.txt": CHANGES.replace("def send():\n[", "def send_it():\n[")})
        with unittest.mock.patch.dict(os.environ, MY_KEY="secret"):
            with contextlib.redirect_stdout(io.StringIO()):
                page, stop = U.with_page(os.path.join(top, "new"), self.folder, say=self.said.append)
        self.assertEqual(stop, "")
        for line in ("Yes. The tests ran and all pass.", "no longer fit: none", "new: photo"):
            self.assertIn(line, page)
        self.assertEqual(U.verify(self.folder)[0]["commit"], subprocess.run(["git", "-C", self.source, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip())

        git(self.source, "reset", "-q", "--hard", first)
        with self.assertRaises(U.Stop) as stop:
            U.with_page(U.fetch(self.source, os.path.join(top, "older")), self.folder)
        self.assertIn("is not a later version of ours", str(stop.exception))
        for folder, said in ((os.path.join(U.REPO, "nowhere"), "is inside this repository"), (self.source, "is not empty")):
            with self.assertRaises(U.Stop) as stop:
                U.fetch(self.source, folder)
            self.assertIn(said, str(stop.exception))

    def test_the_command(self):
        """the program itself: a stop is exit code 1, and it wants a checkout or --verify"""
        put(self.source, {"tools/one.py": "print('not saved')\n"})
        r = subprocess.run([sys.executable, os.path.join(HERE, "update-applyjet.py"), self.source, "--check", "--no-tests"], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual((r.returncode, "STOP: " in r.stdout), (1, True), r.stdout + r.stderr)
        r = subprocess.run([sys.executable, os.path.join(HERE, "update-applyjet.py")], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(r.returncode, 2)


if __name__ == "__main__":
    unittest.main()
