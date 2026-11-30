# Outcome

| Field | Content |
|---|---|
| Run | `npm run e2e:replay:qap`, four runs, 2026-11-29 16:28–16:35 UTC; lane V-1a (agent J) |
| Purpose | V-1a, definition of done items 1 to 3: re-run after the publish-gate fix; diagnose a failure in case (b) |
| Revisions | Website-Bot `e4658d3` (origin/main) merged into `agent/j/v-1a-qap-replay`, plus the gate fix (explicit environment loops) and, for runs 3 and 4, the process-group kill; SEO-Bot and l9-ci-core not involved |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only, served from `fixtures/replay-qap/` |
| Result | run 1 (16:28): seal check, (a), (c) passed; (b), (d), (e), (f) failed. Run 2 (16:30, case b only): failed. Runs 3 and 4 (16:31, 16:33): seal check, (a), (b), (c) passed; (d), (e), (f) failed. |
| Failure | Run 1 (b): `npm install --no-audit --no-fund failed (code=217)` in the resumed run's site-build. Run 2 (b): `npm run check failed`, `astro check` raised `SyntaxError: Invalid or unexpected token`. Both were a harness race: the kill signalled only the pipeline process, so an `npm install` it had started for site-build kept running and collided with the resumed run's install in the same output directory and npm cache. Fixed by killing the run's whole process group (a crash takes the tree), then `npm cache verify` removed 2 damaged entries. (d), (e), (f) as in `20261129-qap-suite-6`. |
| Measurements | run 1 94.7 s, run 3 103.3 s, run 4 104.5 s; 0 live calls; 0 spend |
| Gates | case (a) in runs 1, 3 and 4: as in `20261129-qap-suite-6` (client_build_quality_check PASS, no waiver) |
| Judge reports | none: no judge ran |
| Follow-up | Harness defect fixed in this lane. Runs 3 and 4 are the current baseline: WB-1 for (d) and (e), WB-4 for (f). |

Local container; Chromium alias as in `20261129-qap-suite-6`.
