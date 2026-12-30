# GradHarbour

The website https://gradharbour.com, the customer's dashboard (`/dashboard`), Operations for the team (`/staff`), and ApplyJet, the tool of the team that does the job work. One repository, one Cloudflare worker, one database.

## Start here

| You are | Read |
| --- | --- |
| Any AI (ChatGPT, Codex, Grok, Claude, Gemini, Copilot) | [AGENTS.md](AGENTS.md), the rules, then [docs/README.md](docs/README.md), which guide for which task |
| A founder or a teammate | [docs/STEPS.md](docs/STEPS.md): the steps for the business and for the project |
| New to the code | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DATA-MODEL.md](docs/DATA-MODEL.md), [docs/WORKFLOWS.md](docs/WORKFLOWS.md) |
| Looking for data | [docs/DATA-MAP.md](docs/DATA-MAP.md): what every table, column, stored file and setting holds |

## The short version

```sh
node server/build.mjs          # makes dist/server/index.js (Node 24, no packages to install)
sh scripts/run-checks.sh .     # every check
```

- Edit `server/` and `dist/`. `dist/server/` is made by the build.
- Never push to `main`. A pull request, green checks, a founder's yes, then [docs/RELEASE.md](docs/RELEASE.md).
- `applyjet/` is our own copy of the tool: [applyjet/gradharbour/upstream/README.md](applyjet/gradharbour/upstream/README.md) says where it comes from and how to test it.
- Customer data and keys never come into this repository: [docs/DATA-STORAGE.md](docs/DATA-STORAGE.md).
