# QAP replay 2: case (f) alone on main (V-1b)

| Field | Value |
|---|---|
| Run | `node --import tsx --test --test-name-pattern='^\(f\)' tests/e2e-replay/qap-replay.test.ts`, 2026-11-30, finished 02:51 UTC, lane V-1b (pool agent O), in a separate local clone of main whose test file kept the run directory for inspection (that clone only; restored afterwards) |
| Purpose | V-1b: classify case (f) on unmodified main, replacing the invalid (f) result of run 1 |
| Revisions | Website-Bot `c5ecca2` (main) |
| Mode and input | as run 1, with `faults/visual-qa-unevidenced-veto.deepseek.json` copied into the run's `deepseek/` fixtures, as the test does |
| Result | failed: (f) fails with "the judge ran against the local build before publish" |
| Failure | the pipeline stopped at `site-quality-check` with the same three `internal-label-visible` findings as run 1 (`site-quality-report.json`: FAIL, 5 pages, 3 fails, `by_check: {internal-label-visible: 3}`). `pre-deploy-visual-qa` runs after `site-quality-check`, so it never ran; the test's first assertion after the run is that the judge was called, which is why (f) reports the judge message. Same cause as (a)-(e) |
| Measurements | provider spend $0.0000; no live provider call |
| Gates | site-quality-check FAIL; pre-deploy-visual-qa not reached |
| Judge reports | none: visual QA did not run |
| Follow-up | V-1b checker repair |
