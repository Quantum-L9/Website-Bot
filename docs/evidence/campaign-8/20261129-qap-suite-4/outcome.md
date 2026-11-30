# Outcome

| Field | Content |
|---|---|
| Run | `npm run e2e:replay:qap` (final baseline, formatted fixtures, with the fixture seal check), 2026-11-29 16:20–16:21 UTC; lane V-1a (agent J) |
| Purpose | V-1a, definition of done items 1 to 3: baseline of where a QAP run stops on current main |
| Revisions | Website-Bot `242632f` plus this lane's new files (branch `agent/j/v-1a-qap-replay`); SEO-Bot not involved (recorded responses only); l9-ci-core not involved |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only, served from `fixtures/replay-qap/` |
| Result | fixture seal check passed; (a) passed; (b) to (f) failed |
| Failure | (b) `Cannot resume qap-replay: checkpoint for completed stage site-assembler failed identity or evidence-digest verification` (WB-1); (c) the same (WB-1); (d) failure evidence `code: "UNKNOWN"` instead of `CONTENT_REQUIREMENT_UNSATISFIED`, though the message carries it and the SEO-Bot run id (WB-1); (e) `code: "UNKNOWN"` instead of `DEEPSEEK_TRANSPORT_ERROR` (WB-1); (f) no judge ran against the local build, the visual-QA recording was never requested (WB-4) |
| Measurements | suite 72.6 s: seal check 0.01 s, (a) 27.3 s, (b) 2.9 s, (c) 18.6 s, (d) 1.3 s, (e) 1.4 s, (f) 20.3 s; SEO-Bot requests per case as recorded; 0 live calls; 0 spend |
| Gates | for case (a), see the gates table below |
| Judge reports | none: no judge ran in any case (case f fails because none runs) |
| Follow-up | WB-1 for b to e, WB-4 for f; (a) is green on main, contrary to the expectation that it needs WB-2 and SB-2 |

Local container. Playwright 1.65.0 expects Chromium build 1254; the container ships build 1243, so `PLAYWRIGHT_BROWSERS_PATH` pointed at a scratch directory aliasing 1254 to 1243. CI installs the matching browser.

Gates (case a):

| Gate (readiness level) | Verdict |
|---|---|
| rendered-site validation (stage) | passed |
| client_build_quality_check | PASS: `/` 423 words (floor 300), `/crm-transformation` 299 (200), `/revops` 249 (200), `/how-it-works` 327 (200), `/contact` 114 (60); 0 findings |
| blind_judge_vs_baseline | NOT_RUN: local-proof has no blind judge, and the spec names no baseline site (Q3) |
| structural_ci, replay_quality_gate, live_provider_canary, operator_deploy_approval | NOT_RUN (not observed inside a build) |
| waivers | none |
