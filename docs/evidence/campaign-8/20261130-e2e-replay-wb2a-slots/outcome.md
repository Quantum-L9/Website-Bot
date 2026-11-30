# E2E replay and quality replay: WB-2a slots PR, stale contact image fixture

| Field | Content |
|---|---|
| Run | `npm run e2e:replay` (REDESIGN local-proof e2e replay) and `replay-build` (quality replay), 2026-11-30 about 00:51Z and 00:52:24Z to 00:52:46Z UTC, lane WB-2a (pool agent G) |
| Purpose | Repair of the `E2E replay — REDESIGN local-proof` CI failure on #352 at `74d2391` |
| Revisions | Website-Bot `74d2391` plus the removal of `fixtures/replay/gemini/03-contact-image.json` (committed with this record). No SEO-Bot revision: recorded replay fixtures |
| Mode and input | `local-proof`; spec `fixtures/replay/replay-spec.yaml`; recorded providers only |
| Result | Before the fix (CI, `74d2391`): failed, assertion `gemini fixture 03-contact-image.json was never replayed`. After removing the stale fixture: e2e replay passed (1/1, 27 s); quality replay built and the quality check passed |
| Failure | Cause: the replay spec's `/contact` route has only a `contact-form` section. The old slot coverage dumped `service_overview` on it, so the blueprint asked for a generated `/contact:service` image; `contact_form` is image-ineligible (`SiteAssemblerStage` `IMAGE_INELIGIBLE_SECTIONS`), so that paid image was generated and never shown. With slots assigned by component, no such image is planned and its recorded fixture is never requested |
| Measurements | Quality replay: wall time 17 434 ms, 23 stage attempts, 1 run; recorded fixture costs $4.078 (images 0.06 against 0.09 before this PR: one fewer generated image); no live provider reached, no spend |
| Gates | E2E replay assertions all pass; site-quality checker PASS. No waiver |
| Judge reports | None; no LLM judge ran |
| Follow-up | None |
