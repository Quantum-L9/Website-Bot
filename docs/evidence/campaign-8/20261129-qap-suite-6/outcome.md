# Outcome

| Field | Content |
|---|---|
| Run | `npm run e2e:replay:qap`, after merging main, 2026-11-29 16:24–16:26 UTC; lane V-1a (agent J) |
| Purpose | V-1a, definition of done items 1 to 3: the cases on main with WB-1 #322 |
| Revisions | Website-Bot `e4658d3` (origin/main, including WB-1 #322) merged into `agent/j/v-1a-qap-replay` at `5dbe8d7`; SEO-Bot not involved (recorded responses only); l9-ci-core not involved |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only, served from `fixtures/replay-qap/` |
| Result | seal check, (a), (b) and (c) passed; (d), (e) and (f) failed |
| Failure | (d) failure evidence `code: "UNKNOWN"`, not `CONTENT_REQUIREMENT_UNSATISFIED`; the SEO-Bot message and run id are present (WB-1). (e) `code: "UNKNOWN"`, not `DEEPSEEK_TRANSPORT_ERROR` (WB-1). (f) no judge ran against the local build; the visual-QA recording was never requested (WB-4). |
| Measurements | suite 113.3 s: seal check 0.01 s, (a) 20.4 s, (b) 22.7 s, (c) 45.4 s, (d) 1.6 s, (e) 1.4 s, (f) 21.1 s. In (b) and (c) the resumed run made no new blueprint or structured-content request (1 each across both runs). 0 live calls; 0 spend. |
| Gates | for case (a), see the gates table below |
| Judge reports | none: no judge ran in any case |
| Follow-up | WB-1 #322 turned (b) and (c) green. (d) and (e) wait on WB-1's typed-error change (#324 open), (f) on WB-4. |

Gates (case a):

| Gate (readiness level) | Verdict |
|---|---|
| rendered-site validation (stage) | passed |
| client_build_quality_check | PASS: `/` 423 words (floor 300), `/crm-transformation` 299 (200), `/revops` 249 (200), `/how-it-works` 327 (200), `/contact` 114 (60); 0 findings |
| blind_judge_vs_baseline | NOT_RUN: local-proof has no blind judge, and the spec names no baseline site (Q3) |
| structural_ci, replay_quality_gate, live_provider_canary, operator_deploy_approval | NOT_RUN (not observed inside a build) |
| waivers | none |

Local container. Playwright 1.65.1 (on main since this merge) expects Chromium build 1255; the container ships build 1243, so `PLAYWRIGHT_BROWSERS_PATH` pointed at a scratch directory aliasing 1255 to 1243. CI installs the matching browser.
