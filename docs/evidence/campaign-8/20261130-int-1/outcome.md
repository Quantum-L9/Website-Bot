# Campaign 8 integration run 1 (CTO)

| Field | Content |
|---|---|
| Run | `int-1`, 2026-11-30 02:14 to 04:05 UTC, run by the CTO session on clean copies of each repository's `main` |
| Purpose | Integration (lane INT), gates G1 and G2: every campaign lane merged, whole suites and replays on the combined revisions. Evidence for definition-of-done items 1, 2 and 3 |
| Revisions | SEO-Bot `3b166fa`; Website-Bot `92c832e` (final), with an earlier pass at `c5ecca2` recorded under Failure |
| Mode and input | Offline only. Website-Bot local-proof replay on `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded SEO-Bot responses, `L9_MEMORY_MODE=disabled`. No live provider call, no spend |
| Result | Completed. SEO-Bot: install, both TypeScript projects and Biome pass; whole suite 119 files, 1,539 of 1,539 tests. Website-Bot at `92c832e` in a real git clone: install, contract validation and both TypeScript projects pass; whole suite 1,241 of 1,241; pipeline replay 1 of 1; five-route QAP replay 8 of 8 |
| Failure | First pass, Website-Bot `c5ecca2`: QAP replay 3 of 8. Cases (a), (b), (c), (e): `built site failed the rendered-site quality checker with 3 finding(s)`, rule `internal-label-visible`, on `/`, `/contact` and `/crm-transformation`; the headings were authored by the content contract and the checker over-matched. Case (f): stopped by the same checker failure before visual QA. Fixed in #365. In the same pass 36 whole-suite tests failed in two files because the copy under test was an archive export, not a git repository; both files pass 70 of 70 in a clone, and the final pass ran in a clone |
| Measurements | SEO-Bot whole suite 16 s. Website-Bot whole suite 164 s at `c5ecca2`. Provider calls 0, tokens 0, spend 0 |
| Gates | Rendered-site quality checker: blocking, ran, passes after #365 with the rule intact for renderer-invented headings. Visual QA and blind judge: advisory (ADR-0021). No waiver |
| Judge reports | Visual QA in replay is answered by `fixtures/replay-qap/deepseek/visual-qa-zz-local-build-pass.json`, a verdict written by hand, not recorded from a model. It shows the judge path ran; it is not evidence about how the site looks. No live judge ran |
| Follow-up | Items 4 (two capped live runs) and the remaining part of item 5 are not proven by this run; see `docs/campaigns/campaign-8-closeout.md` |
