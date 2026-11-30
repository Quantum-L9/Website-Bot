# Outcome

| Field | Content |
|---|---|
| Run | `qap-replay`, final recording, 2026-11-29 16:11 UTC; lane V-1a (agent J) |
| Purpose | V-1a, definition of done items 1 and 3: the committed recordings in `fixtures/replay-qap/` |
| Revisions | Website-Bot `242632f` (origin/main; lane branch `agent/j/v-1a-qap-replay` on top, uncommitted while recording), SEO-Bot `f75b9d5` (read-only checkout, used only by the recorder), l9-ci-core not involved |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only. SEO-Bot real routes in-process; SEO-Bot DeepSeek answered from `fixtures/replay-qap/record/model/`. |
| Result | completed: built five-route site, release receipt `receipt_450b98e108c3c84163232c43949f7f60` (partial, local-proof); SEO-Bot statuses 200, 200, 201, 201; fault recordings 502 and 422 |
| Failure | none |
| Measurements | pipeline about 18 s. SEO-Bot model calls answered from recordings: blueprint 3 (global intent, batch of 4, batch of 1); structured content 7 generations (5 drafts, 2 repairs) and 5 judge calls. Website-Bot DeepSeek calls 0, Gemini calls 0. Live calls 0, tokens 0, spend 0. Content repairs used: 2 of 5 (one each on `/revops` and `/contact`). |
| Gates | see the gates table below |
| Judge reports | none: no Website-Bot judge ran; SEO-Bot's semantic judge replies are recorded passes, not a judge run |
| Follow-up | Finding against the campaign's expectation for case (a): honest thin-facts content passes both bots' current deterministic rules (see the per-route table in the lane PR). Fault bodies feed WB-1 (cases d and e). |

Per route (body words are section prose; FAQ words are questions plus answers; rendered words are what the checker counted on the built page):

| Route | Body words | FAQ words | SEO-Bot first draft | SEO-Bot after repair | Website-Bot checker |
|---|---|---|---|---|---|
| `/` | 310 | 63 | pass | not needed | PASS, 423 / 300 |
| `/crm-transformation` | 196 | 59 | pass | not needed | PASS, 299 / 200 |
| `/revops` | 185 | 45 | fail: topic "pipeline advancement" missing "advancement" | pass | PASS, 249 / 200 |
| `/how-it-works` | 227 | 52 | pass | not needed | PASS, 327 / 200 |
| `/contact` | 102 | 0 | fail: topic "strategy conversation" missing "strategy" | pass | PASS, 114 / 60 |

Local container. Playwright 1.65.0 expects Chromium build 1254; the container ships build 1243, so `PLAYWRIGHT_BROWSERS_PATH` pointed at a scratch directory aliasing 1254 to 1243. CI installs the matching browser.

Gates:

| Gate (readiness level) | Verdict |
|---|---|
| rendered-site validation (stage) | passed |
| client_build_quality_check | PASS: `/` 423 words (floor 300), `/crm-transformation` 299 (200), `/revops` 249 (200), `/how-it-works` 327 (200), `/contact` 114 (60); 0 findings |
| blind_judge_vs_baseline | NOT_RUN: local-proof has no blind judge, and the spec names no baseline site (Q3) |
| structural_ci, replay_quality_gate, live_provider_canary, operator_deploy_approval | NOT_RUN (not observed inside a build) |
| waivers | none |
