# E2E replay at bot-interop 1.5.0, second contract revision (WB-2b A1)

| Field | Content |
|---|---|
| Run | `wb2b-a1-e2e-replay-2`, 2026-11-29 ~22:45 UTC, lane WB-2b (agent M) |
| Purpose | WB-2b A1, after adding `UnplaceableRequirement` / `compiler.unplaceable_requirements` to the page-content contract type: the re-recorded SEO-Bot preflight reply carries the new contract digest and still passes the unchanged version and digest checks end to end |
| Revisions | Website-Bot `c429f832a0d0d057889e9c4b68a55b1d0169c12a` plus the working tree of the next commit (parity set digest `89d41b08…cbf0`) |
| Mode and input | `npm run e2e:replay`, REDESIGN local-proof, recorded SEO-Bot fixtures, no live provider, no spend |
| Result | Completed: 1/1 test passed |
| Failure | None |
| Measurements | Test duration 26.2 s. Zero live provider calls, zero spend. |
| Gates | Every gate the replay test runs, unwaived; SEO-Bot preflight version (1.5.0) and contract digest checks passed |
| Judge reports | None: no LLM judge runs in the recorded replay |
| Follow-up | None. Supersedes nothing: `20261129-wb2b-a1-e2e-replay` records the run at the first revision. |
