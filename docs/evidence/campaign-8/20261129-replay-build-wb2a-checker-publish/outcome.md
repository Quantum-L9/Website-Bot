# Replay build: WB-2a checker PR at publication

| Field | Content |
|---|---|
| Run | `replay-build` (replay build ID), 2026-11-29 23:21:59Z to 23:22:31Z UTC, lane WB-2a (pool agent G) |
| Purpose | WB-2a acceptance for the checker PR at publication: the committed replay passes on `origin/main` `fb39bbb` (shared contract with quality rules compiled into the page contract) plus the template and checker PRs |
| Revisions | Website-Bot `f5b89ff` (branch `agent/g/wb2a-2-checker`, on `agent/g/wb2a-1-template` `de033dc`, on `origin/main` `fb39bbb`). No SEO-Bot revision: recorded replay fixtures |
| Mode and input | `local-proof` via `npm run quality:replay`; spec `fixtures/replay/replay-spec.yaml`; overlay `tests/quality/replay-overlay`; recorded providers only, every other host refused |
| Result | Completed: status `built`, pipeline exit 0; quality check STATUS PASS |
| Failure | None |
| Measurements | Pipeline wall time 26 787 ms; 23 stage attempts, 1 run, no resume. `build-economics.json` lists $4.108 of recorded fixture costs (dataforseo 4.00, llm 0.018, images 0.09); no live provider was reached, so no spend. Retries 0, content repairs 0 |
| Gates | Site-quality checker PASS: `/` 375/300 words, `/contact` 87/60 words, 0 fail, 0 warn. No waiver |
| Judge reports | None; no LLM judge ran |
| Follow-up | None |
