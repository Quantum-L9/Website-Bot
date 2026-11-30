# Outcome

| Field | Content |
|---|---|
| Run | `npm run e2e:replay:qap` (first run), 2026-11-29 16:13 UTC; lane V-1a (agent J) |
| Purpose | V-1a, definition of done items 1 to 3: baseline of where a QAP run stops on current main |
| Revisions | Website-Bot `242632f` plus this lane's new files (branch `agent/j/v-1a-qap-replay`); SEO-Bot not involved (recorded responses only); l9-ci-core not involved |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only, served from `fixtures/replay-qap/` |
| Result | (a) passed; (b) to (f) failed |
| Failure | (b) and (c) failed on a harness defect: the kill trigger never matched the log format, so the first run was never killed. (d) `UNKNOWN` code (WB-1). (e) `UNKNOWN` code (WB-1). (f) judge never ran (WB-4). |
| Measurements | suite about 65 s; 0 live calls; 0 spend |
| Gates | for case (a), see the gates table below |
| Judge reports | none: no judge ran in any case (case f fails because none runs) |
| Follow-up | Harness defect fixed in the test (kill trigger matches pino's multi-line entries). Not a product finding. |

Local container. Playwright 1.65.0 expects Chromium build 1254; the container ships build 1243, so `PLAYWRIGHT_BROWSERS_PATH` pointed at a scratch directory aliasing 1254 to 1243. CI installs the matching browser.

Gates (case a):

| Gate (readiness level) | Verdict |
|---|---|
| rendered-site validation (stage) | passed |
| client_build_quality_check | PASS: `/` 423 words (floor 300), `/crm-transformation` 299 (200), `/revops` 249 (200), `/how-it-works` 327 (200), `/contact` 114 (60); 0 findings |
| blind_judge_vs_baseline | NOT_RUN: local-proof has no blind judge, and the spec names no baseline site (Q3) |
| structural_ci, replay_quality_gate, live_provider_canary, operator_deploy_approval | NOT_RUN (not observed inside a build) |
| waivers | none |
