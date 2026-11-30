# E2E replay on A3 after merging main (WB-2b A3)

| Field | Content |
|---|---|
| Run | `wb2b-a3-e2e-replay-2`, 2026-11-29 ~23:25 UTC, lane WB-2b (agent M) |
| Purpose | WB-2b A3 after merging origin/main (bot-interop 1.5.0 from #344, WB-1 #324/#325, WB-5a #331/#334) and regenerating config/stage-version-manifest.json: the REDESIGN chain still reaches a built site and a release receipt with available_slots in the blueprint request |
| Revisions | Website-Bot origin/main `fb39bbb` merged into A3 `8f6f8c4` (working tree of the merge commit) |
| Mode and input | `npm run e2e:replay`, REDESIGN local-proof, recorded SEO-Bot fixtures, no live provider, no spend |
| Result | Completed: 1/1 test passed |
| Failure | None |
| Measurements | Test duration 30.3 s. Zero live provider calls, zero spend. Also: repo-test-fast 151/151, wb-2b-available-slots + redesign-content-authority 27/27. |
| Gates | Every gate the replay test runs, unwaived |
| Judge reports | None: no LLM judge runs in the recorded replay |
| Follow-up | None. `20261129-wb2b-a3-e2e-replay` records the run before the merge. |
