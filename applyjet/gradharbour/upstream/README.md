# This copy of ApplyJet: for who changes the tool

How a founder starts the tool, sees that it works and stops it: `../docs/APPLYJET.md`. This page says where the folder comes
from, what stays out, how a later version comes in and how to test it. A path here begins at `applyjet/`,
a command at the top of the repository.

Only the team and the tool read these files. No page of the website and no file in `dist/` names ApplyJet
(`server/check-team-only.mjs` checks that), and nothing in the website uses the folder.

## Where it comes from

- The public edition, https://github.com/deepakshebani/applyjet. The commit, its date and a checksum for every file are in
  `applyjet/gradharbour/upstream/UPSTREAM.json`.
- It is under the MIT licence. The text stays with the folder: `applyjet/LICENSE`, and `applyjet/THIRD_PARTY.md` for what ApplyJet
  itself took from others. Never remove them.
- The link with GradHarbour came from the private edition and is our own file now: `tools/gradharbour.py`, `docs/gradharbour.md`,
  `tests/test_gradharbour.py` and `tests/gradharbour/`. They hold made-up people only.
- The hour of work was written here: `gradharbour/run.py` (start, next, finish, watch), `gradharbour/progress.py` (the team sees the step
  and the role, and a stop counts at once) and `tests/test_gradharbour_run.py`. How to use them: `applyjet/docs/gradharbour.md`. What the
  website says and takes: `../docs/AGENT-LINK.md`.

- What `apply-desk/` did better was carried over: `gradharbour/truth.py` (the checks of a CV and the scorecard), `linkedin_profile.py` (the
  profile check), `sources_ie.py` (employers in Ireland), `same_words.py` (titles and languages) and `ai_tells.txt`, each with its tests.
- The rules for people and agents are in `applyjet/gradharbour/rules/`: `CV-RULES.md`, `PLAYBOOK.md`, `COMPANY.md` and `RUN.md`. They are made
  from the pages of the same names in `apply-desk/` and from its `AUTOPILOT.md`. When a rule changes, change it there.

Three files in `applyjet/gradharbour/upstream/` say what the folder is:

| File | What it says |
|---|---|
| `allow.txt` | Every file by name: `take` comes in, `out` stays out and why, `own` is ours, `ok` is a made-up number or address |
| `changes.txt` | Every change to a file of ApplyJet: the reason, the old passage, the new passage |
| `UPSTREAM.json` | Written by the script: the commit, and a checksum for each file that came in |

## What stays out, and why

| What | Why |
|---|---|
| `apply_form.py` | It presses Submit and ticks consent boxes. A named person of the team sends every application |
| `gmail_scan.py` | It reads a mailbox. The website reads job mail by itself, with the same rules (see below) |
| `connect.py`, `crm_presets.json`, `ai.py` | They send data to other apps and other AI services |
| `api.py`, `dash_queue.py`, `web/` | A server and a dashboard of their own. There is one dashboard, the one of the website |
| `migrate_tracker.py`, `md2docx.py` | For older lists and an older look |
| Guides about those, `README.md`, `GEMINI.md`, `.github/` | They describe what is not here, or this page says it |
| Word files of the made-up client | Word files are not kept in git. `tests/demo_papers.py` builds them for a test |

Code that used one of these was changed through `changes.txt`. The command `apply` is still there and only refuses: it says how to hand
the job over. The agents `apply-assistant`, `inbox-monitor` and `outreach-drafter` are off (`on: no` in their file).
`tests/test_folder.py` fails when a later version brings any of this back.

## The rules for an employer's email

What an employer's email says, and which application it is about, is decided by the same rules on both sides. ApplyJet's `mail_rules.py`
stays the only place where their words are written. `python scripts/mail-rules.py <the clone>` takes them out and writes
`server/mail-words.mjs`, which the website reads, and `server/mail-rules-cases.json`: 2,000 made-up emails and every question of ApplyJet's
own tests, each with ApplyJet's answer. `server/mail-rules.mjs` is the procedure around the words, and `check-mail-rules.mjs` compares every
answer word for word. Run the script again after each new ApplyJet. It stops when ApplyJet changed the procedure and not only the words:
then `server/mail-rules.mjs` has to follow by hand, and the script says which function it is.
A clear no acts by itself on the website, so the website asks once more whether it is sure (`mailSureNo`): only a sentence of the usual kinds
closes a role, and any other no waits for a person. An invitation or a receipt that takes itself back (`mailInDoubt`), and an interview that is
moved or cancelled, wait for a person too. ApplyJet has none of these steps.

## Where customers' files live

Never in this repository, and never inside `applyjet/`. Two settings of the computer name the places:

- `APPLYJET_CLIENTS`: the folder with one folder for each customer (profile, adverts, CVs, letters).
- `APPLYJET_DB`: the database file.

Without them the tool uses `applyjet/clients/` and `applyjet/data/`. Git ignores both, but set them anyway. The guard
`server/check-apply-desk-data.mjs` fails the checks when git holds a customer's folder, `applyjet/profile/`, somebody's data, CVs, adverts
or exports, a database, a key, or a Word or PDF file of the demo client. Only made-up people (`clients/demo-*`) and
the tool's own files pass. More about where data lives: `../docs/DATA-STORAGE.md`.

## Bring in a later version

The short way in five steps: `../docs/NEW-VERSIONS.md`. `python scripts/update-applyjet.py --newest` fetches the version and prints a page about it.
What follows says what each stop means.

1. Clone ApplyJet to a place outside this repository and check out the version you want.
2. In this repository, on a branch: `node server/build.mjs`, then
   `python scripts/update-applyjet.py <the clone> --check`. It does everything in a temporary folder and changes nothing here.
3. It stops with a reason when a person has to decide:

   | It says | Do this |
   |---|---|
   | the checkout has changes of its own | Take a fresh clone |
   | a file that no list names | Read the file. Write it into `allow.txt` as `take`, or as `out` with the reason |
   | `allow.txt` takes a file that is gone | Remove the line, and look who used the file |
   | a file was changed by hand | Put the change into `changes.txt`, or make the file `own` |
   | a passage to replace is gone | Look at what the new version does there. Write the change again, or drop it when it is not needed |
   | personal data, a key or a path | Do not take it in. When it is made up: `ok <text>` in `allow.txt` |
   | something is used that is not there | Take the file in, or remove the use through `changes.txt` |
   | a test fails | Find out why. Do not leave the test out |

4. Run it without `--check`. Read the difference with git, above all new lines that send, sign in or call an address.
5. Lines that start with `SETTING:` name settings that are new, gone or different. The list of settings in Operations has to learn them.
   Lines that start with `LOOK:` name a file of ApplyJet that changed while ours stands in its place, or show a new line about
   sending, signing in or mail. Nothing here may tell somebody to send: write such a line again through `changes.txt`.
6. Commit it. The script never does.

Give a list of words with `--words <file>` (or `APPLYJET_WORDS`): names and places that must never appear, one in a line. Keep that file
outside the repository. Without it the script looks for mail addresses, phone numbers, keys and paths only.

To change something in a file of ApplyJet, never edit the file. Write the change into `changes.txt` and run the script again with a clone
of the same commit. `python scripts/update-applyjet.py --verify` needs no clone and says whether the folder is still what the last run made.

## Tests

`../.github/workflows/applyjet.yml` runs them when `applyjet/`, `server/`, the update script or the workflow itself changed. By hand:

```
node server/build.mjs
python scripts/test_update_applyjet.py
cd applyjet
pip install -r requirements.txt
python tests/run_tests.py
python tests/test_db.py                  # and every other tests/test_*.py, one after the other
GRADHARBOUR_CODE=<this repository> python tests/test_gradharbour.py
GRADHARBOUR_CODE=<this repository> python tests/test_gradharbour_run.py
python tools/check_agents.py
python tools/check_links.py
```

They need no network and no key, and work in temporary folders. The two `test_gradharbour*.py` talk to the Worker that you just built, on
your own computer. Without `GRADHARBOUR_CODE` the first talks to a small stand-in and the second is skipped. Both say so at the end, and
the workflow fails then.

What a test does when a program is missing:

| Program | Who needs it | Without it |
|---|---|---|
| LibreOffice | `test_real_pdf` in `test_gradharbour.py`, and 3 tests in `test_truth.py` | They are skipped. GitHub does not have LibreOffice, so run these two files on a computer that has it |
| LibreOffice, in real work | The page count, and the PDF of a CV | The gate `pages` says SKIP and the job does not pass; the CV waits with a clear sentence |
| Microsoft Word | No test. The gate `page_fill` measures the empty space on the last page, on Windows only | The gate says SKIP and nothing is held back |
| A browser | No test and no tool. The agents `scout` and `screener` may read a page in Chrome | They read it without Chrome |
| A PostgreSQL or MySQL server | One test in `test_db.py` | It is skipped unless `TEST_SQL` names a server |
