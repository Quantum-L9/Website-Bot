# Rendered-site quality replay with the checker reading shared rules (WB-2b B4)

| Field | Content |
|---|---|
| Run | `wb2b-b4-quality-replay`, 2026-11-30 ~01:00 UTC, lane WB-2b (agent M) |
| Purpose | WB-2b B4: the rendered-site checker reads every limit it shares with the content producer from bot-interop (and optionally a contract's quality_rules) instead of private constants, with no change to what it reports |
| Revisions | Website-Bot origin/main `015e453` plus the B4 working tree (src/validation/site-quality/checks.ts) |
| Mode and input | `npm run quality:replay` then `npm run quality:check:replay` (fixtures/replay/replay-spec.yaml, recorded content, headless Chromium), no live provider, no spend |
| Result | Completed. Checker STATUS: PASS; / 375/300 words, 0 findings; /contact 87/60 words, 0 findings |
| Failure | None |
| Measurements | Zero live provider calls, zero spend. The same built site checked with origin/main's checks.ts produced a report identical to this one (timestamps and target excluded). Also: quality:test 49/49, repo-test-fast 172/172 + 17/17, new tests/unit/site-quality-shared-rules.test.ts 6/6. |
| Gates | Rendered-site checker, unwaived |
| Judge reports | None: no LLM judge runs in this replay |
| Follow-up | Nothing in the pipeline passes a contract's quality_rules to the checker yet: SiteQualityCheckStage.ts (not this lane's path) would pass `optionsFromQualityRules(DEFAULT_OPTIONS, ctx.pageContentContract?.payload.quality_rules)`. Values are identical either way. |
