# QAP replay 4: diagnostic experiment, not acceptance (V-1b)

| Field | Value |
|---|---|
| Run | `npm run e2e:replay:qap`, 2026-11-30, finished 02:59 UTC (233.1 s), lane V-1b (pool agent O), in a separate local clone of main |
| Purpose | Diagnostic only: test the hypothesis that a visual-QA reply for the clean cases is the only thing between the V-1b repair and 8 of 8. This run does **not** count toward any acceptance |
| Revisions | Website-Bot `c5ecca2` plus the V-1b diff, plus one uncommitted experiment file `fixtures/replay-qap/deepseek/zz-experiment-visual-qa-pass.json` (the veto fault's envelope with verdict `pass`, no defects). The file was deleted after the run and is in no commit |
| Mode and input | as run 1 |
| Result | completed: 8 of 8 pass |
| Failure | none |
| Measurements | suite 233.1 s; (a) 41.7 s, (b) 41.9 s, (c) 64.3 s, (d) 1.4 s, (e) 43.3 s, (f) 39.7 s. Provider spend $0.0000; no live provider call |
| Gates | rendered-site-validation PASS; site-quality-check PASS; pre-deploy-visual-qa ran on every case (synthetic pass reply in (a)-(e), veto in (f)); release receipt reached in (a), (b), (c), (e), (f) |
| Judge reports | the visual-QA verdicts in (a)-(e) came from the synthetic experiment reply and are not evidence about the site |
| Follow-up | CTO-QUESTION (V-1b): who supplies the visual-QA replay reply, under what rules |
