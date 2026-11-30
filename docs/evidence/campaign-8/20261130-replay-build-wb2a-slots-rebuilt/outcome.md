# Replay build: WB-2a slots PR rebuilt on main with WB-2b A3

| Field | Content |
|---|---|
| Run | `replay-build` (replay build ID), 2026-11-30 00:25:37Z to 00:25:58Z UTC, lane WB-2a (pool agent G) |
| Purpose | WB-2a acceptance for the slot-assignment PR after #346 (WB-2b A3: available slots sent per route, unplaceable requirements recorded) merged: the committed replay passes |
| Revisions | Website-Bot `925f012` (branch `agent/g/wb2a-3-slots`, on `agent/g/wb2a-2-checker` `61cbd78`, which contains `origin/main` `509ea6a`). No SEO-Bot revision: recorded replay fixtures |
| Mode and input | `local-proof` via `npm run quality:replay`; spec `fixtures/replay/replay-spec.yaml`; overlay `tests/quality/replay-overlay`; recorded providers only, every other host refused |
| Result | Completed: status `built`, pipeline exit 0; quality check STATUS PASS |
| Failure | None. The full local unit and integration suite run just before it (not a build run) passed 1184/1184, including `tests/unit/spec-only-redesign.test.ts`, which failed before #346 |
| Measurements | Pipeline wall time 16 427 ms; 23 stage attempts, 1 run, no resume. `build-economics.json` lists $4.078 of recorded fixture costs (dataforseo 4.00, llm 0.018, images 0.06); no live provider was reached, so no spend. Retries 0, content repairs 0 |
| Gates | Site-quality checker PASS (`/contact` 87/60 words; 0 fail, 0 warn). No waiver |
| Judge reports | None; no LLM judge ran |
| Follow-up | Open CTO question: `available_slots` omits the route-level `metadata` slot |
