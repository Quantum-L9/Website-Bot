# Outcome

| Field | Content |
|---|---|
| Run | `qap-replay`, recorder, 2026-11-29 23:19 UTC; lane V-1a (agent J) |
| Purpose | V-1a: re-record after bot-interop moved to 1.5.0 (WB-2b A1, `available_slots` on the blueprint request) |
| Revisions | Website-Bot `fb39bbb` (origin/main: WB-1 #324 #325, WB-3 #329 #332, WB-5a #331 #334, WB-2b A1 #344, ACC-1 #345) merged into `agent/j/v-1a-qap-replay-2` at `2d36f99`; SEO-Bot `02265d5` (main, bot-interop 1.5.0), read-only checkout; l9-ci-core not involved |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only; SEO-Bot real routes in-process, its DeepSeek calls answered from the unchanged `fixtures/replay-qap/record/model/` |
| Result | completed: built five-route site, receipt; SEO-Bot statuses 200, 200, 201, 201; fault recordings 502 and 422 |
| Failure | none |
| Measurements | about 38 s. Preflight reports bot-interop 1.5.0 and contract digest `89d41b08…`. Content repairs still 2 of 5 (`/revops`, `/contact`). gitleaks 8.24.3 default rules: 0 hits in `fixtures/replay-qap/`. 0 live calls; 0 spend |
| Gates | for case (a), see the gates table below (this run reached a released local-proof chain) |
| Judge reports | none: no Website-Bot judge ran; SEO-Bot's semantic judge replies are recorded passes |
| Follow-up | none |

Gates (case a):

| Gate (readiness level) | Verdict |
|---|---|
| rendered-site validation (stage) | passed |
| client_build_quality_check | PASS: `/` 423 words (floor 300), `/crm-transformation` 299 (200), `/revops` 249 (200), `/how-it-works` 327 (200), `/contact` 114 (60); 0 findings |
| blind_judge_vs_baseline | NOT_RUN: local-proof has no blind judge, and the spec names no baseline site (Q3) |
| structural_ci, replay_quality_gate, live_provider_canary, operator_deploy_approval | NOT_RUN (not observed inside a build) |
| waivers | none |

Local container. Playwright 1.65.1 expects Chromium build 1255; the container ships build 1243, so `PLAYWRIGHT_BROWSERS_PATH` pointed at a scratch directory aliasing 1255 to 1243. CI installs the matching browser.
