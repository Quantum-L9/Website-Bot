# QAP replay 5: lane branch, acceptance run (V-1b)

| Field | Value |
|---|---|
| Run | `L9_MEMORY_MODE=disabled npm run e2e:replay:qap`, 2026-11-30, finished 03:31 UTC (235.1 s), lane V-1b (pool agent O), real git clone |
| Purpose | V-1b acceptance: definition-of-done items 1 to 3 in replay, 8 of 8 |
| Revisions | Website-Bot `534879b` (lane branch with origin/main `06d24bb` merged, after #363 and #364) plus the uncommitted authored fixture and README rows committed in the commit that adds this record; SEO-Bot not run (recorded responses) |
| Mode and input | local-proof, `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only. DeepSeek visual QA is answered by the **authored** (not recorded) pass verdict `fixtures/replay-qap/deepseek/visual-qa-zz-local-build-pass.json` (CTO ruling: no live vision call in replay); case (f) is answered by the fault verdict, which sorts first |
| Result | completed: 8 of 8 pass |
| Failure | none |
| Measurements | suite 235.1 s; (a) 53.7 s, (b) 41.4 s, (c) 56.5 s, (d) 1.4 s, (e) 41.1 s, (f) 39.8 s. Provider spend $0.0000; no request left the replay boundary (the boundary assertion passed in every case); no live provider call |
| Gates | rendered-site-validation PASS; site-quality-check PASS (internal-label rule reads the contract's authored headings); pre-deploy-visual-qa ran on every route and viewport in every case; release receipt reached in (a), (b), (c), (e), (f) |
| Judge reports | (a)-(e): visual QA parsed the authored pass verdict as `ok`, not inconclusive: a separate kept run of (a) on the same tree recorded `pre-deploy-visual-qa` checkpoint `status: passed` and release-receipt `visual_qa: "passed"`. That verdict is authored and is evidence that the judge path ran, not about the site's look. (f): the test asserted that the judge report holding the veto's unlocated finding is in the run evidence, and it passed. Run directories are deleted by the test, so no copy is under `receipts/` |
| Follow-up | none for V-1b; CI wiring unchanged (replay stays on nightly and dispatch) |
