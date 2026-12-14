# Dossier pilot status

14 December 2026. Branch `codex/dossier-pilot`, based on Apply Desk `9732e01ebcb0bf8fe663124c3f38ff15391edfca`. Dossier v1.16.0 is pinned at `4810ce947a132941817d8b5eedad8906f440cb2f` in a separate checkout.

| Phase | State |
| --- | --- |
| 1 Setup | Complete. The local Dossier v1.16.0 runtime is healthy with three separate SQLite databases. LibreOffice 26.8.3.1 is available in a local container. |
| 2 Inputs | Frozen. Three fictional profiles, five public Irish advert summaries and 15 pairs. Two listings have qualified availability evidence in their source files. |
| 3 Generation | Complete. All 30 one-page baseline CVs saved. Codex authored both sets. Dossier saved drafts through its local MCP connector, with one disposable SQLite database per fictional customer. |
| 4 Scoring | Complete automated scoring and 15 randomized PDF pairs. Blind reviewer decisions and writer tokens were not measured. Dossier audit delta was −5.40 against the +5 gate. |
| 5 Apply Desk changes | Complete. Confirmed-record fact guard, ranked selection and writer privacy changes. Regression held audit at 56.00 and pass rate at 0/15. The checker flagged zero unsupported items. |
| 6 Checks and PR | Local checks passed. Node build and 33 Worker checks, 76 pytest tests. Draft review against apply-desk-autopilot-design. |

Python 3.13.5, pytest 9.2.0, Node 24.24.0 and Docker Engine 27.3.1 are available. Apply Desk baseline passed 73 tests. The version-tag pull returned manifest unknown. The published image at digest `sha256:fb58521c7ca775b84b0dbabbda7ecac96c5b46d79976147078413f81cf9d66df` reports the pinned upstream source revision and runs on a Docker internal network. A localhost-only proxy gives the test browser access. Telemetry is off. Upstream announcement and update endpoints are disabled for the run. The native Windows LibreOffice program failed to load a dependency, so PDF rendering uses LibreOffice Writer 26.8.3.1 in a container without a network. No configured AI API key was found. The intended fallback is Codex-authored text via Dossier MCP with a locally minted token. Codex wrote both sets. Dossier used get_profile and save_application through locally minted personal tokens, which stayed outside Git. The native Dossier AI-provider path was not measured. The local profile editor timed out on some fields, so the exact fictional facts were loaded into the disposable SQLite databases before minting the tokens. All 30 PDFs were exported.

Only fictional profiles are allowed. The pilot uses local tools on a development branch. Employer submissions remain disabled.

## Next human action

The service threshold was not met. Human A/B decisions and token counts are unmeasured. Use the metadata-stripped review copies in `blind/` and keep `blind-key.json` out of the reviewer packet. Real customer data, live systems and real submissions were outside the pilot.
