# E2E replay at bot-interop 1.5.0 (WB-2b A1)

| Field | Content |
|---|---|
| Run | `wb2b-a1-e2e-replay`, 2026-11-29 ~22:35 UTC, lane WB-2b (agent M) |
| Purpose | WB-2b A1: the recorded SEO-Bot preflight reply re-recorded at bot-interop 1.5.0 and the new contract digest still passes the unchanged version and digest equality checks end to end |
| Revisions | Website-Bot base `56df814de6c3be92b68d331a25f301fa6c39b2d7` plus the A1 working tree (bot-interop 1.5.0, `available_slots` request field, parity set digest `bbff8974…6219`) |
| Mode and input | `npm run e2e:replay` (`tests/e2e-replay/pipeline-replay.test.ts`), REDESIGN local-proof, recorded SEO-Bot fixtures under `fixtures/replay/seo-bot/`, no live provider, no spend |
| Result | Completed: 1/1 test passed, "REDESIGN local-proof replays end-to-end to a built site and a release receipt" |
| Failure | First attempt failed before reaching SEO-Bot: `REDESIGN_IMPROVE requires exactly 10 qualified usable donors; bounded selection produced 0 from a pool of 10` (donor screenshots 0). Classified as an environment defect: Playwright 1.65.1 needs `chromium_headless_shell-1255`, the container held build 1243 only. Repaired with `npx --no-install playwright install chromium` (the `make setup` step); no code or test changed. |
| Measurements | Test duration 29.0 s. Provider calls: recorded fixtures only, zero live calls, zero spend. |
| Gates | Every gate the replay test runs, unwaived; SEO-Bot preflight version check (1.5.0 = 1.5.0) and contract digest check passed |
| Judge reports | None: no LLM judge runs in the recorded replay |
| Follow-up | None |
