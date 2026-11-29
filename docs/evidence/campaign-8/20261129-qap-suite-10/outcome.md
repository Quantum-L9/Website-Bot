# Outcome

| Field | Content |
|---|---|
| Run | `npm run e2e:replay:qap`, 2026-11-29 22:27–22:28 UTC; lane V-1a (agent J), republished lane |
| Purpose | V-1a, definition of done items 1 to 3: the cases on main `56df814` |
| Revisions | Website-Bot `56df814` (origin/main) plus this lane's files on `agent/j/v-1a-qap-replay-2`; recordings from SEO-Bot `5a92d15` |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only, served from `fixtures/replay-qap/` |
| Result | fixture hygiene check, seal check, (a), (b) and (c) passed; (d), (e) and (f) failed |
| Failure | (d) failure evidence `code: "UNKNOWN"` rather than `CONTENT_REQUIREMENT_UNSATISFIED` (WB-1 #324, open). (e) `code: "UNKNOWN"` rather than `DEEPSEEK_TRANSPORT_ERROR` (WB-1 #324). (f) no judge ran against the local build; the visual-QA recording was never requested (WB-4: #333 added the enforcement setting; local-build visual QA has not landed). |
| Measurements | suite 92.5 s: hygiene 0.01 s, seal 0.01 s, (a) 17.2 s, (b) 20.0 s, (c) 33.1 s, (d) 1.3 s, (e) 1.4 s, (f) 18.9 s. (b) and (c): 1 blueprint and 1 structured-content request across the killed run and its resume. 0 live calls; 0 spend |
| Gates | for case (a), see the gates table below |
| Judge reports | none: no judge ran in any case |
| Follow-up | WB-1 #324 for (d) and (e); WB-4 (local-build visual QA) for (f) |

Gates (case a):

| Gate (readiness level) | Verdict |
|---|---|
| rendered-site validation (stage) | passed |
| client_build_quality_check | PASS: `/` 423 words (floor 300), `/crm-transformation` 299 (200), `/revops` 249 (200), `/how-it-works` 327 (200), `/contact` 114 (60); 0 findings, 0 warnings |
| blind_judge_vs_baseline | NOT_RUN: local-proof has no blind judge, and the spec names no baseline site (Q3) |
| structural_ci, replay_quality_gate, live_provider_canary, operator_deploy_approval | NOT_RUN (not observed inside a build) |
| waivers | none |

Local container. Playwright 1.65.1 expects Chromium build 1255; the container ships build 1243, so `PLAYWRIGHT_BROWSERS_PATH` pointed at a scratch directory aliasing 1255 to 1243. CI installs the matching browser.
