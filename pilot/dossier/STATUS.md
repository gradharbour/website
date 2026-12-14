# Dossier pilot status

14 December 2026. Branch `codex/dossier-pilot`, based on Apply Desk `9732e01ebcb0bf8fe663124c3f38ff15391edfca`. Dossier v1.16.0 is pinned at `4810ce947a132941817d8b5eedad8906f440cb2f` in a separate checkout.

| Phase | State |
| --- | --- |
| 1 Setup | Complete. The local Dossier v1.16.0 runtime is healthy with three separate SQLite databases. LibreOffice 26.8.3.1 is available in a local container. |
| 2 Inputs | Frozen. Three fictional profiles, five public Irish advert summaries and 15 pairs. Two listings have qualified availability evidence in their source files. |
| 3 Generation | Apply Desk baseline complete on all 15 pairs. Dossier connector run in progress. |
| 4 Scoring | Pending. |
| 5 Apply Desk changes | Pending. |
| 6 Checks and PR | Pending. |

Python 3.13.5, pytest 9.2.0, Node 24.24.0 and Docker Engine 27.3.1 are available. Apply Desk baseline passed 73 tests. The version-tag pull returned manifest unknown. The published image at digest `sha256:fb58521c7ca775b84b0dbabbda7ecac96c5b46d79976147078413f81cf9d66df` reports the pinned upstream source revision and runs on a Docker internal network. A localhost-only proxy gives the test browser access. Telemetry is off. Upstream announcement and update endpoints are disabled for the run. The native Windows LibreOffice program failed to load a dependency, so PDF rendering uses LibreOffice Writer 26.8.3.1 in a container without a network. No configured AI API key was found. The intended fallback is Codex-authored text via Dossier MCP with a locally minted token. Codex is writing the Apply Desk baseline. The Dossier author and actual generation route will be confirmed in phase 3.

Only fictional profiles are allowed. The pilot uses local tools on a development branch. Employer submissions remain disabled.
