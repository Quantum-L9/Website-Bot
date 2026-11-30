# Replay build: WB-2a checker PR head (stacked on the template PR, on main)

| Field | Content |
|---|---|
| Run | `replay-build` (replay build ID), 2026-11-29 16:47:08Z to 16:47:55Z UTC, lane WB-2a (pool agent G) |
| Purpose | WB-2a acceptance for the template and checker PRs: the committed replay passes with both on `origin/main` `ab572e1`, without the slot-assignment PR |
| Revisions | Website-Bot `dd4ce98` (branch `agent/g/wb2a-2-checker`, on `agent/g/wb2a-1-template`, on `origin/main` `ab572e1`). No SEO-Bot revision: recorded replay fixtures |
| Mode and input | `local-proof` via `npm run quality:replay`; spec `fixtures/replay/replay-spec.yaml`; overlay `tests/quality/replay-overlay`; recorded providers only, every other host refused |
| Result | Completed: status `built`, pipeline exit 0, `refused_requests: []`; quality check STATUS PASS |
| Failure | None |
| Measurements | Pipeline wall time 36 616 ms; 23 stage attempts, 1 run, no resume. `build-economics.json` lists $4.108 of recorded fixture costs (dataforseo 4.00, llm 0.018, images 0.09); no live provider was reached, so no spend. Retries 0, content repairs 0 |
| Gates | Site-quality checker PASS: `/` 375/300 words, `/contact` 87/60 words, 0 fail, 0 warn. Release receipt `partial` (publication and deployment are not part of local-proof). No waiver |
| Judge reports | None; no LLM judge ran |
| Follow-up | None |
