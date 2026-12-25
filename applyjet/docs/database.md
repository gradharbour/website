# The database

All data of all clients is in one file: `data/applyjet.db` (SQLite). A client is a person jobs are applied for; the owner is the client `me`. `db/schema.json` says which collections and fields there are. In the examples below `nora` is the id of a client: write yours there (`python tools/clients.py list`), or `me`.

| What | Where |
|---|---|
| Everything of every client | `data/applyjet.db` |
| What a person looks at and changes | GradHarbour: `docs/gradharbour.md` |
| What the tools of a run work with | Files: `data/applications.json`, for a client `clients/nora/data/applications.json`. `python tools/batch.py run --step sync` brings them and the database to the same state, in both directions |
| The files: CVs, letters, job ads | The folders `resumes/` and `jobs/`, for a client those in `clients/nora/`. The database has the list of them (`files`), not the files |

**When another program uses the database, run this `sync` twice:** before it reads, so that it gets the newest results, and after it has changed something, so that the next run sees the change. A worker for a client does it by itself, at the start and at the end.

## The tables

| Table | One row is |
|---|---|
| `clients` | a person: contact, status, dates of the service, what they agreed to, their ids in other systems |
| `applications` | one job for one client, from shortlisted to offer, with its history. The same link to one job, or the same company and role, is the same job |
| `resumes`, `files`, `projects`, `answers`, `inspirations` | a CV, a file, a project, a standard answer, a liked CV |
| `contacts`, `outreach` | a person at a company, a message to one |
| `settings`, `config`, `workflow` | the settings of one subject, such as `settings/schedule` (daily target, days, hours, places, way of working); `config/profile` has where the person may work (`rights`) |
| `requests`, `agent_runs`, `agent_events`, `cloud_runs` | what the agents were asked and what they did |

Every table has `client_id`, `id`, `rev` (counts the changes), `created`, `updated`, one column per field, and `extra` for fields that `db/schema.json` does not know, so nothing gets lost. An older file gets new columns by itself when it is opened; an older copy of ApplyJet then says "Update ApplyJet first". The other tables are for the tools, such as `events` (the change feed).

## Two ways to use it from another project

### 1. SQL in your own database

The same tables for SQLite, Cloudflare D1, Postgres or MySQL. The data can be loaded again at any time: what was there about these clients is replaced. Tried with SQLite 3.45, Postgres 17 and MySQL 8.0; the service of D1 was not used.

```bash
python tools/db.py ddl --dialect d1 --out tables.sql
python tools/db.py export --client all --format sql --dialect d1 --out data/private/data.sql
```

```sh
npx wrangler d1 execute my-database --remote --file tables.sql && npx wrangler d1 execute my-database --remote --file data/private/data.sql
psql "$DATABASE_URL" -f tables.sql -f data/private/data.sql                # after --dialect postgres
```

### 2. The JSON file

One file per client, or one for all. `import` reads it back, also a CSV, `data/applications.json` and the dashboard's backup. With their CVs too, as a zip: `python tools/clients.py export nora`.

```bash
python tools/db.py export --client nora --out data/private/nora.json
python tools/db.py import data/private/nora.json
```

A file named without a folder goes to `data/private/`, which git leaves out. `import` finds it there by its short name. This folder is the owner's; `data/private/nora/` is for nora. In a run for one client, only files about that client are read there, and a file about others is not written over.

A CSV always has the column `client`, also for one client. An old "everything" backup that does not say whose it is is only taken when the profile in it is the owner's.

```python
import json
nora = json.load(open("data/private/nora.json", encoding="utf-8"))
for id, job in nora["data"]["applications"].items():
    print(id, job["company"], job["status"])
```

### The change feed

Every change has a number: which record, which fields, and for `status`, `date` and `board_stage` also the old and the new value. `python tools/db.py changes --since 100` prints what came after that number.

Python code in this folder needs no server. Several workers can use one file; each claims its step first:

```python
import db
with db.Store() as s:
    s.claim("nora", "apply", "worker-1", seconds=900)          # DbError "busy" when another worker has it
    for job in s.list("nora", "applications", {"status": "tailored", "handoff": None}, order="fit", desc=True, limit=5):
        print(job["id"])
    s.release("nora", "apply", "worker-1")
```

## Care

- `python tools/db.py stats` shows the numbers in the database (`python tools/batch.py report` reads the files, the owner's too), `check` what is wrong in the data, `check --fix` puts right what is certain.
- `python tools/db.py backup` makes a copy in one file, `restore FILE --yes` goes back to it.
- `db.py set` can't change what the gates and the open-check found.
- `python tools/clients.py delete nora --yes` deletes everything about a person here, their folder too. (`db.py delete-client` does only the database, and refuses while the person still has a folder.) Older backups and exports still hold them: delete those by hand.
- The database, its backups and its exports hold personal data. They stay on this computer and out of git.
