# Outcome

| Field | Content |
|---|---|
| Run | `qap-replay`, recorder, 2026-11-29 22:26 UTC; lane V-1a (agent J), republished lane |
| Purpose | V-1a: record against current main on both sides, with request records written through the token-shape redaction (CTO answer on #340: no scanner suppression, clean fixtures) |
| Revisions | Website-Bot `56df814` (origin/main: WB-1 #322 #323, WB-3 #327, WB-4 #333, X-1 #326 #342) on branch `agent/j/v-1a-qap-replay-2`; SEO-Bot `5a92d15` (main: X-1 2/2 #161, SB-1 2/2 #159, SB-2a #164, SB-3a #168), read-only checkout; l9-ci-core not involved |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only; SEO-Bot real routes in-process, its DeepSeek calls answered from the unchanged `fixtures/replay-qap/record/model/` |
| Result | completed: built five-route site, receipt; SEO-Bot statuses 200, 200, 201, 201; fault recordings 502 and 422 |
| Failure | none |
| Measurements | about 40 s. SEO-Bot preflight ready, now reporting `bot_interop_contract_digest`; content repairs still 2 of 5 (`/revops`, `/contact`). 144 token-shaped values (`key` fields of spec facts) written as `REDACTED` in the two request records; gitleaks 8.24.3 default rules find 0 hits in `fixtures/replay-qap/`. 0 live calls; 0 spend |
| Gates | for case (a), see the gates table below (the same run reached a released local-proof chain) |
| Judge reports | none: no Website-Bot judge ran; SEO-Bot's semantic judge replies are recorded passes |
| Follow-up | none |

Gates (case a):

| Gate (readiness level) | Verdict |
|---|---|
| rendered-site validation (stage) | passed |
| client_build_quality_check | PASS: `/` 423 words (floor 300), `/crm-transformation` 299 (200), `/revops` 249 (200), `/how-it-works` 327 (200), `/contact` 114 (60); 0 findings, 0 warnings |
| blind_judge_vs_baseline | NOT_RUN: local-proof has no blind judge, and the spec names no baseline site (Q3) |
| structural_ci, replay_quality_gate, live_provider_canary, operator_deploy_approval | NOT_RUN (not observed inside a build) |
| waivers | none |

Local container. Playwright 1.65.1 expects Chromium build 1255; the container ships build 1243, so `PLAYWRIGHT_BROWSERS_PATH` pointed at a scratch directory aliasing 1255 to 1243. CI installs the matching browser.
