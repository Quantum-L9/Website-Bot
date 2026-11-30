# E2E replay with available_slots in the blueprint request (WB-2b A3)

| Field | Content |
|---|---|
| Run | `wb2b-a3-e2e-replay`, 2026-11-29 ~23:00 UTC, lane WB-2b (agent M) |
| Purpose | WB-2b A3: the REDESIGN chain still reaches a built site and a release receipt when the SEO content blueprint request carries each route's `available_slots` and the contract compiler records unplaceable requirements instead of throwing |
| Revisions | Website-Bot `adc873dcb593ff9e740f17e1e28dfa42be21e4f6` (A1 branch head, bot-interop 1.5.0) plus the A3 working tree |
| Mode and input | `npm run e2e:replay`, REDESIGN local-proof, recorded SEO-Bot fixtures, no live provider, no spend |
| Result | Completed: 1/1 test passed |
| Failure | None |
| Measurements | Test duration 26.7 s. Zero live provider calls, zero spend. |
| Gates | Every gate the replay test runs, unwaived |
| Judge reports | None: no LLM judge runs in the recorded replay |
| Follow-up | On main the website blueprint still gives every route all eleven slots (`ensureCanonicalSlotCoverage`), so `available_slots` constrains nothing until WB-2a lands; the field then follows WB-2a's assignment with no change here. |
