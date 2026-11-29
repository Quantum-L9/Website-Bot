# Outcome

| Field | Content |
|---|---|
| Run | `npm run e2e:replay:qap`: cases (d) and (e) at 23:22 UTC, then the full suite 23:22–23:24 UTC; lane V-1a (agent J) |
| Purpose | V-1a, definition of done items 1 to 3: baseline on main `fb39bbb` |
| Revisions | Website-Bot `fb39bbb` (origin/main: WB-1 #324 #325, WB-3 #329 #332, WB-5a #331 #334, WB-2b A1 #344, ACC-1 #345) merged into `agent/j/v-1a-qap-replay-2` at `2d36f99`, plus the aligned (d)/(e) assertions; recordings from SEO-Bot `02265d5` |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only, served from `fixtures/replay-qap/` |
| Result | hygiene, seal, (a), (b), (c), (d), (e) passed; (f) failed |
| Failure | (f): no judge ran against the local build; the visual-QA recording was never requested (WB-4: local-build visual QA has not landed) |
| Measurements | full suite 120.8 s: hygiene 0.01 s, seal 0.01 s, (a) 19.0 s, (b) 20.2 s, (c) 34.2 s, (d) 1.2 s, (e) 19.9 s, (f) 25.5 s. (e): 1 blueprint request and 2 structured-content requests across the failed run and its resume (the accepted blueprint was reused). 0 live calls; 0 spend |
| Gates | for case (a), see the gates table below |
| Judge reports | none: no judge ran |
| Follow-up | WB-4 for (f) |

Gates (case a):

| Gate (readiness level) | Verdict |
|---|---|
| rendered-site validation (stage) | passed |
| client_build_quality_check | PASS: `/` 423 words (floor 300), `/crm-transformation` 299 (200), `/revops` 249 (200), `/how-it-works` 327 (200), `/contact` 114 (60); 0 findings |
| blind_judge_vs_baseline | NOT_RUN: local-proof has no blind judge, and the spec names no baseline site (Q3) |
| structural_ci, replay_quality_gate, live_provider_canary, operator_deploy_approval | NOT_RUN (not observed inside a build) |
| waivers | none |

Local container. Playwright 1.65.1 expects Chromium build 1255; the container ships build 1243, so `PLAYWRIGHT_BROWSERS_PATH` pointed at a scratch directory aliasing 1255 to 1243. CI installs the matching browser.
