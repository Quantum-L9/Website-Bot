# Replay build: WB-2a chain head

| Field | Content |
|---|---|
| Run | `replay-build` (replay build ID), 2026-11-29 16:11:14Z to 16:11:48Z UTC, lane WB-2a (pool agent G) |
| Purpose | WB-2a acceptance: the committed replay (`npm run quality:replay`, then `npm run quality:check:replay`) still passes with the slot-assignment, template and checker changes |
| Revisions | Website-Bot working tree at `48fcf29` with the checker changes that were committed next as `f0dd9d5` (branch `agent/g/wb-2a-checker`, stacked on `agent/g/wb-2a-template` and `agent/g/wb-2a-slots-faq`, base `origin/main` `242632f`). No SEO-Bot revision: SEO-Bot is a loopback replay server answering from the committed fixtures |
| Mode and input | `local-proof` via `scripts/quality/build-replay-site.ts`; spec `fixtures/replay/replay-spec.yaml`; overlay `tests/quality/replay-overlay` (`seo-bot/05-structured-content.json`); recorded providers only (DeepSeek, Gemini, donors answered by `tests/e2e-replay/replay-preload.mjs`; every other host refused) |
| Result | Completed: `replay-build.json` status `built`, pipeline exit 0, `refused_requests: []`; quality check STATUS PASS |
| Failure | None |
| Measurements | Pipeline wall time 26 346 ms; 23 stage attempts, 1 run, no resume. `build-economics.json` lists $4.108 (dataforseo 4.00, llm 0.018, images 0.09): these are the recorded fixture costs replayed by the harness, not spend, since no live provider was reached. Retries 0, content repairs 0 |
| Gates | Rendered-site validation PASS. Site-quality checker PASS: 2 pages (`/` 375/300 words, `/contact` 87/60 words), 0 fail, 0 warn. Release receipt `partial`: `github_publication` and `vercel_deployment` not run in local-proof, as designed. No waiver |
| Judge reports | None. No LLM judge ran (the blind judge and visual QA are not part of the replay) |
| Follow-up | None from this run. The WBV2-022 slot-coverage question is open with the CTO (see the WB-2a PRs) |
