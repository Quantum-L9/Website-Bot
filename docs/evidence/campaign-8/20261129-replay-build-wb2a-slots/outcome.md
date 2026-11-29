# Replay build: WB-2a slots PR head

| Field | Content |
|---|---|
| Run | `replay-build` (replay build ID), 2026-11-29 16:53:56Z to 16:54:28Z UTC, lane WB-2a (pool agent G) |
| Purpose | WB-2a acceptance for the slot-assignment PR: the committed replay still passes with no slot placed on the hero by default and unpresentable slots reported |
| Revisions | Website-Bot `791bdf9` (branch `agent/g/wb2a-3-slots`, on `agent/g/wb2a-2-checker`, on `agent/g/wb2a-1-template`, on `origin/main` `ab572e1`). No SEO-Bot revision: recorded replay fixtures |
| Mode and input | `local-proof` via `npm run quality:replay`; spec `fixtures/replay/replay-spec.yaml`; overlay `tests/quality/replay-overlay`; recorded providers only, every other host refused |
| Result | Completed: status `built`, pipeline exit 0; quality check STATUS PASS |
| Failure | None in the replay. Separately, the unit suite run just before it (not a build run) failed one test, `tests/unit/spec-only-redesign.test.ts` "content authority sends the first-party record and no landscape", with `CONTENT_REQUIREMENT_UNPLACED` for `req-/contact-offer` (`target_slots: ["primary_offer"]`) on a route whose only component is `cta`. This is the coupling with the contract-compile change (WB-2b) |
| Measurements | 23 stage attempts, 1 run, no resume. Recorded fixture costs only (no live provider reached, no spend). Retries 0, content repairs 0 |
| Gates | Site-quality checker PASS: `/` 375/300 words, `/contact` 87/60 words, 0 fail, 0 warn. No waiver |
| Judge reports | None; no LLM judge ran |
| Follow-up | WB-2b: compile-page-content-contract must handle a required requirement whose target slots are all unassigned on the route |
