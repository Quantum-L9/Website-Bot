# QAP replay 3: lane branch, checker repaired (V-1b)

| Field | Value |
|---|---|
| Run | `npm run e2e:replay:qap`, 2026-11-30 02:51-02:55 UTC (229.9 s), lane V-1b (pool agent O), real git clone |
| Purpose | V-1b: verify the internal-label repair; definition-of-done items 1 to 3 |
| Revisions | Website-Bot `c5ecca2` plus the V-1b working tree (internal-label rule reads the content contract's authored headings) |
| Mode and input | as run 1 |
| Result | failed: 4 of 8 pass. (d) and (f) pass; (a), (b), (c), (e) fail at the replay boundary assertion |
| Failure | `site-quality-check` now passes in every case. (a), (b), (c), (e) fail `assertNothingLeftTheBoundary`: "requests outside the replay fixtures": ten `unmatched` `api.deepseek.com /chat/completions` requests per run, one per route and viewport, each the visual-QA prompt ("Evaluate the attached screenshot(s) for layout, copy-legibility and imagery-relevance defects ..."). Since #359 `pre-deploy-visual-qa` judges the local build in local-proof (ADR-0021 section 4), but `fixtures/replay-qap/deepseek/` is empty on purpose ("the QAP first-party redesign path makes no Website-Bot DeepSeek call"), so no recording answers those calls. Only case (f) injects a visual-QA reply (the veto fault), which is why it passes |
| Measurements | suite 229.9 s; (a) 39.9 s, (b) 46.5 s, (c) 56.2 s, (d) 1.4 s, (e) 43.0 s, (f) 42.1 s. Provider spend $0.0000; the unmatched requests were refused by the replay preload and reached no provider |
| Gates | rendered-site-validation PASS; site-quality-check PASS; pre-deploy-visual-qa ran (advisory) with no recorded reply in (a)-(e), with the veto reply in (f) |
| Judge reports | (f): the test asserts the visual-QA report holding the veto's finding is in the run evidence, and it passed; the run directory was deleted by the test, so no copy is under `receipts/` |
| Follow-up | CTO-QUESTION (V-1b): the replay fixture set needs a visual-QA reply for the clean cases; `fixtures/replay-qap/**` is outside this lane |
