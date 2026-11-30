# Replay build: WB-2a chain head after the CTO no-repeat directive

| Field | Content |
|---|---|
| Run | `replay-build` (replay build ID), 2026-11-29 16:19:21Z to 16:19:56Z UTC, lane WB-2a (pool agent G) |
| Purpose | WB-2a acceptance: the committed replay still passes after merging `origin/main` `e4658d3` and applying the converged no-repeat rules |
| Revisions | Website-Bot `aea1a69` (branch `agent/g/wb-2a-checker`). No SEO-Bot revision: recorded replay fixtures |
| Mode and input | `local-proof` via `npm run quality:replay`; spec `fixtures/replay/replay-spec.yaml`; overlay `tests/quality/replay-overlay`; recorded providers only, every other host refused |
| Result | Completed: status `built`, pipeline exit 0, `refused_requests: []`; quality check STATUS PASS |
| Failure | None |
| Measurements | Pipeline wall time 26 598 ms; 23 stage attempts, 1 run, no resume. `build-economics.json` lists $4.108 of recorded fixture costs (dataforseo 4.00, llm 0.018, images 0.09); no live provider was reached, so no spend. Retries 0, content repairs 0 |
| Gates | Site-quality checker PASS: `/` 375/300 words, `/contact` 87/60 words, 0 fail, 0 warn. Release receipt `partial` (publication and deployment are not part of local-proof). No waiver |
| Judge reports | None; no LLM judge ran |
| Follow-up | Stage-version manifest co-change for `competitive-intelligence` is open with the CTO |
