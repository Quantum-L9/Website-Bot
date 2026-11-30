# Outcome

| Field | Content |
|---|---|
| Run | `npm run e2e:replay:qap`, 2026-11-29 23:20–23:21 UTC; lane V-1a (agent J) |
| Purpose | V-1a: the cases after WB-1 #324 landed |
| Revisions | Website-Bot `fb39bbb` (origin/main: WB-1 #324 #325, WB-3 #329 #332, WB-5a #331 #334, WB-2b A1 #344, ACC-1 #345) merged into `agent/j/v-1a-qap-replay-2` at `2d36f99`; recordings from SEO-Bot `02265d5` |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only, served from `fixtures/replay-qap/` |
| Result | hygiene, seal, (a), (b), (c) passed; (d), (e), (f) failed |
| Failure | (d) and (e): test defect. WB-1 records a typed Website-Bot code for the status class (`SEO_BOT_CONTENT_REJECTED` for the 422, `SEO_BOT_PROVIDER_FAILED` for the 502) and carries SEO-Bot's code and run id under `sanitized_details.seo_bot` (`seo_bot_code: CONTENT_REQUIREMENT_UNSATISFIED`, `DEEPSEEK_TRANSPORT_ERROR`). The cases had assumed SEO-Bot's code as the top-level code. They were aligned with the established contract in `src/intelligence/SeoBuildIntelligenceHttpClient.ts`, keeping the same intent: typed (not `UNKNOWN`), SEO-Bot code and run id present. (f): no judge ran against the local build (WB-4). |
| Measurements | suite 92.7 s; 0 live calls; 0 spend |
| Gates | for case (a), see the gates table below |
| Judge reports | none: no judge ran |
| Follow-up | assertions aligned; re-run as `20261129-qap-suite-12` |

Gates (case a):

| Gate (readiness level) | Verdict |
|---|---|
| rendered-site validation (stage) | passed |
| client_build_quality_check | PASS: `/` 423 words (floor 300), `/crm-transformation` 299 (200), `/revops` 249 (200), `/how-it-works` 327 (200), `/contact` 114 (60); 0 findings |
| blind_judge_vs_baseline | NOT_RUN: local-proof has no blind judge, and the spec names no baseline site (Q3) |
| structural_ci, replay_quality_gate, live_provider_canary, operator_deploy_approval | NOT_RUN (not observed inside a build) |
| waivers | none |

Local container. Playwright 1.65.1 expects Chromium build 1255; the container ships build 1243, so `PLAYWRIGHT_BROWSERS_PATH` pointed at a scratch directory aliasing 1255 to 1243. CI installs the matching browser.
