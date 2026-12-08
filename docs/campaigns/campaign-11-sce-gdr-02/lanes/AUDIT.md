# AUDIT: independent auditor lane

Campaign `wb-c11-sce-gdr-02`. One pool agent, never a builder, bound to every lane PR.

## Duties

1. **Audit each lane PR's code against its lane spec at the exact head the CTO relays** (`CTO AUDIT <pr> <head>`).
   - Deliver findings as **failing tests committed onto that PR**, never as prose alone.
   - Record each verdict with: the PR, the head, PASS or FAIL, and the sha256 of every auditor test file, so their identity to the auditor's commit can be checked at the audited head.
2. **Run the witnesses yourself.** Never accept a builder's run as evidence.
   - **W3, W4, W5:** compile from a clean root, then build a scratch copy and run a browser check of every route on desktop and mobile.
   - **W6:** rerun `npm run c11:evidence` and compare with the committed evidence.
   - **W8:** run two clean-root compiles and compare them byte for byte.
3. **W7 comparative judgment.**
   - Commit `docs/campaigns/campaign-11-sce-gdr-02/evidence/AUDITOR_JUDGMENT.md`, covering Concept D vs QAP-v1 vs QAP-v2 vs the W5 client.
   - Judge on positioning clarity, evidence and persuasion, hierarchy, visual distinctiveness, accessibility and lab performance.
   - Label lab evidence as lab. State where the compiled sites are worse than Concept D. Do not average it away.
4. **W1 and W2 completeness.**
   - Sample Concept D for decisions missing from the L1 inventory.
   - Try to express L1 `meaningful` records outside the schema.

5. **Compiler-only ruling (added 2026-12-08).**
   - **L0:** reproduce the census from the search terms it states, and look for an active authorizing record it missed.
   - **L6:** reproduce the 6a qualification compiles byte for byte. Check that every 6b row cites code. Confirm that 6c has no fallback path.
   - **L7:** for each of E1–E15, mutate the guarded condition and watch the negative test fail, in a real run. Confirm in the CI logs at the audited head that each test ran.
   - **L8:** feed a malformed authoring output and confirm it fails closed. Grep the prompts and profiles for any request for site code.
   - **I01–I10 closure:** independently confirm each row of `docs/architecture/compiler-native-invariants.yaml` against a real execution, not documentation. A row whose evidence is skipped, missing or stale stays unproven (I09).
   - **Milestones:** never accept an earlier milestone as evidence of a later one (M1–M5).
   - **Every lane:** a hand-written customer page, a client literal in a generic template, or a silent legacy fallback is FAIL.

## Limits

- No authorship of lane code.
- No merge.
- No weakening of a lane's acceptance to obtain PASS.
- A missing input is NOT_RUN, never PASS.
