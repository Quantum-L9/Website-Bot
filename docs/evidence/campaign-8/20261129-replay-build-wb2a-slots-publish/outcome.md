# Replay build: WB-2a slots PR at publication

| Field | Content |
|---|---|
| Run | `replay-build` (replay build ID), 2026-11-29 23:30:07Z to 23:30:29Z UTC, lane WB-2a (pool agent G) |
| Purpose | WB-2a acceptance for the slot-assignment PR: the committed replay passes on `origin/main` `fb39bbb` with available_slots derivation and no slot placed on the hero by default |
| Revisions | Website-Bot `7574fc8` (branch `agent/g/wb2a-3-slots`, on the checker and template PRs, on `origin/main` `fb39bbb`). No SEO-Bot revision: recorded replay fixtures |
| Mode and input | `local-proof` via `npm run quality:replay`; spec `fixtures/replay/replay-spec.yaml`; overlay `tests/quality/replay-overlay`; recorded providers only, every other host refused |
| Result | Completed: status `built`, pipeline exit 0; quality check STATUS PASS |
| Failure | None in the replay. The unit suite run just before it (not a build run): 1141/1142 pass; the failure is `tests/unit/spec-only-redesign.test.ts` "content authority sends the first-party record and no landscape", `CONTENT_REQUIREMENT_UNPLACED` for a required `primary_offer` requirement on a route whose only component is `cta`: the WB-2b coupling |
| Measurements | Pipeline wall time 16 231 ms; 23 stage attempts, 1 run, no resume. `build-economics.json` lists $4.078 of recorded fixture costs (dataforseo 4.00, llm 0.018, images 0.06); no live provider was reached, so no spend. Retries 0, content repairs 0 |
| Gates | Site-quality checker PASS (`/contact` 87/60 words; 0 fail, 0 warn). No waiver |
| Judge reports | None; no LLM judge ran |
| Follow-up | WB-2b A3 (agent M): compile-page-content-contract reports an unplaceable required requirement instead of throwing |
