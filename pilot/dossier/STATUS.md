# Dossier pilot status

14 December 2026. Branch `codex/dossier-pilot`, based on Apply Desk `9732e01ebcb0bf8fe663124c3f38ff15391edfca`. Dossier v1.16.0 is pinned at `4810ce947a132941817d8b5eedad8906f440cb2f` in a separate checkout.

| Phase | State |
| --- | --- |
| 1 Setup | Apply Desk ready. Dossier container build and LibreOffice installation in progress. |
| 2 Inputs | Frozen. Three fictional profiles, five public Irish advert summaries and 15 pairs. Two listings have qualified availability evidence in their source files. |
| 3 Generation | Pending. |
| 4 Scoring | Pending. |
| 5 Apply Desk changes | Pending. |
| 6 Checks and PR | Pending. |

Python 3.13.5, pytest 9.2.0, Node 24.24.0 and Docker Engine 27.3.1 are available. Apply Desk baseline passed 73 tests. The Dossier registry returned manifest unknown for the version tag, so the pinned upstream source is building locally. No configured AI API key was found. The intended fallback is Codex-authored text via Dossier MCP with a locally minted token. No CVs have been generated yet.

Only fictional profiles are allowed. The pilot uses local tools on a development branch. Employer submissions remain disabled.
