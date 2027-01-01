# W9 readiness ledger

Campaign `wb-c11-sce-gdr-02`, lane W9R. This ledger gates preparing the paid W9 request: D-16 says
the request is prepared only after M1, M2, W1–W8 and E1–E15 are independently demonstrated.

**Sources.**
- Every fact below was read on 2026-12-08 at `main` `d253e1dd` (#440 merged).
  Rows unchanged since the first reading at `82cb3393` were re-checked there.
- Audit verdicts are the latest `AUDIT` line on each PR, read over REST.
- E-row witness states come from `enforcement/obligations.yaml` and from running
  `tests/unit/c11-enforcement-*.test.ts` at `d253e1dd`: 130 pass, 0 fail, 5 skipped as NOT_RUN,
  5 todo for open findings.
- Nothing here is inferred as PASS. A row with no evidence is NOT_RUN.

**Column "CI path".**
- **PR-required** means the evidence's test runs in `make test-fast`, under the required check
  `Analyze (central Core)`.
- **Nightly** means it runs only in `npm run site:test:local`, from `ci.yml` and
  `build-and-validate.yml` on schedule or workflow_dispatch. On schedule each of the two runs
  half of the files, so a test runs once a night.
- **Local** means it runs only where a precondition the CI path lacks is present: a compiler
  checkout, a browser build, or the L5 evidence harness. The committed artifact records that run.

**Status.**
- **PASS:** demonstrated and audited.
- **OPEN:** not yet demonstrated; the owner and the open PR or finding are named.
- **NOT_RUN:** no evidence exists yet.

Auditor links: [#423](https://github.com/Quantum-L9/Website-Bot/pull/423#issuecomment-7522071023) ·
[#424](https://github.com/Quantum-L9/Website-Bot/pull/424#issuecomment-7520909291) ·
[#425](https://github.com/Quantum-L9/Website-Bot/pull/425#issuecomment-7521452858) ·
[#426](https://github.com/Quantum-L9/Website-Bot/pull/426#issuecomment-7522842294) ·
[#427](https://github.com/Quantum-L9/Website-Bot/pull/427#issuecomment-7522179567) ·
[#428](https://github.com/Quantum-L9/Website-Bot/pull/428#issuecomment-7524082369) ·
[#429](https://github.com/Quantum-L9/Website-Bot/pull/429#issuecomment-7524104711) ·
[#430](https://github.com/Quantum-L9/Website-Bot/pull/430#issuecomment-7529766769) ·
[#431](https://github.com/Quantum-L9/Website-Bot/pull/431#issuecomment-7526528730) ·
[#432](https://github.com/Quantum-L9/Website-Bot/pull/432#issuecomment-7525931121) ·
[#436](https://github.com/Quantum-L9/Website-Bot/pull/436#issuecomment-7528915051) ·
[#437](https://github.com/Quantum-L9/Website-Bot/pull/437#issuecomment-7528208128) ·
[#438](https://github.com/Quantum-L9/Website-Bot/pull/438#issuecomment-7529320325) ·
[#440](https://github.com/Quantum-L9/Website-Bot/pull/440#issuecomment-7531230792).
Each of these is `AUDIT PASS` at that PR's merged head (#440 at `49f62fc`, merged as `d253e1dd`).
The open #439 (M2) carries no audit verdict.

## Witnesses W1–W8

| Row | Evidence on `main` @ `82cb339` | PR | Audit | CI path | Status |
|---|---|---|---|---|---|
| W1 Semantic closure | `closure/concept-d-closure.yaml`, `closure/coverage.yaml`; `tests/unit/c11-concept-d-closure.test.ts` | #424 | [PASS @74e38fb](https://github.com/Quantum-L9/Website-Bot/pull/424#issuecomment-7520909291) | PR-required | **PASS** |
| W2 Presentation spec v1 | `schemas/presentation-spec.schema.json`, `scripts/generate-presentation-envelope.ts`, `semantic/sce-gdr-02/presentation/`; `tests/unit/c11-presentation-spec.test.ts` | #427; gate hardened in #430 (L8-P1) | [PASS @0fd0296](https://github.com/Quantum-L9/Website-Bot/pull/427#issuecomment-7522179567); [PASS @9ca103e](https://github.com/Quantum-L9/Website-Bot/pull/430#issuecomment-7529766769) | PR-required | **PASS** |
| W3 Realization | `realized/sce-gdr-02/quantumaipartners_com.v1/` + `.compile-result.yaml`; `semantic/sce-gdr-02/*.compile-request.yaml`; `tests/unit/c11-realize.test.ts`, `tests/unit/c11-m1-shell.test.ts` | #431; shell fixed in #437 and #438 | [#431 PASS](https://github.com/Quantum-L9/Website-Bot/pull/431#issuecomment-7526528730), [#437 PASS](https://github.com/Quantum-L9/Website-Bot/pull/437#issuecomment-7528208128), [#438 PASS](https://github.com/Quantum-L9/Website-Bot/pull/438#issuecomment-7529320325) | PR-required for pins and realized-tree integrity. The compile itself is local (`L9_SEMANTIC_COMPILER_ROOT`); the auditor recompiled byte-identically (#437, #438) | **PASS** |
| W4 Semantic variation | `semantic/sce-gdr-02/presentation/quantumaipartners_com.v2.*`, `semantic/sce-gdr-02/quantumaipartners_com.v2.compile-request.yaml`, `realized/sce-gdr-02/quantumaipartners_com.v2/` + `.compile-result.yaml` + `.run.json`; `tests/unit/c11-variation.test.ts` (#435 closed unmerged, superseded by D-24) | #440 | [PASS @49f62fc](https://github.com/Quantum-L9/Website-Bot/pull/440#issuecomment-7531230792) | PR-required (`c11-variation` is in `make test-fast`; its "W4 build in CI" test builds QAP-v2 and runs W6 in the required job) | **PASS** |
| W5 Cross-client reuse | `semantic/sce-gdr-02/presentation/replay-plumbing.v1.presentation.yaml`; `findings/W5-content-provenance.md`, `findings/L4-realization-gaps.md` | #440 (findings only) | [#440 PASS](https://github.com/Quantum-L9/Website-Bot/pull/440#issuecomment-7531230792) (findings) | none: not realized | **OPEN**: blocked on L4-G1 (L2, identifier grammar), L4-G2 (L3, bare-host `site_url`) and L4-G5 (L7, client count) |
| W6 Fundamentals non-regression | `scripts/c11/evidence.ts`; `evidence/sce-gdr-02-quantumaipartners_com.v1/` (all three gates PASS); `authoring/m1/` (all three gates PASS); QAP-v2 gates in `realized/sce-gdr-02/quantumaipartners_com.v2.run.json` (all PASS, 0 axe nodes) | #426 (harness), #437/#438 (QAP-v1), #430 (M1), #440 (QAP-v2) | [#426 PASS](https://github.com/Quantum-L9/Website-Bot/pull/426#issuecomment-7522842294); the auditor's own W6 runs in [#437](https://github.com/Quantum-L9/Website-Bot/pull/437#issuecomment-7528208128), [#438](https://github.com/Quantum-L9/Website-Bot/pull/438#issuecomment-7529320325) and [#440](https://github.com/Quantum-L9/Website-Bot/pull/440#issuecomment-7531230792) | QAP-v2: PR-required (the `c11-variation` CI build test). QAP-v1 and M1: local (harness and browser). `tests/unit/c11-evidence.test.ts` is nightly only | **OPEN**: PASS for QAP-v1, QAP-v2 and the M1 authored spec. W6 covers *all* realized sites, so the W5 client is still owed |
| W7 Comparative evidence | no `evidence/AUDITOR_JUDGMENT.md` on `main` | (AUDIT lane) | none | none | **NOT_RUN**: covers Concept D, QAP-v1, QAP-v2 and the W5 client; it waits on W5. The auditor writes the judgment |
| W8 Determinism and provenance | `tests/unit/c11-realize.test.ts` "W8: two clean-root compiles…" (needs a compiler checkout); provenance pins and compile-result digests | #431 | [#431 PASS](https://github.com/Quantum-L9/Website-Bot/pull/431#issuecomment-7526528730); byte-identical recompiles in [#437](https://github.com/Quantum-L9/Website-Bot/pull/437#issuecomment-7528208128) and [#438](https://github.com/Quantum-L9/Website-Bot/pull/438#issuecomment-7529320325) | Provenance pins are PR-required; the two-compile test is local (it skips in CI without a compiler) | **PASS**: auditor-run, not CI-run |

## Enforcement obligations E1–E15

Every E row's tests are in `tests/unit/c11-enforcement-{realization,authoring,lifecycle,coverage}.test.ts`,
mapped in `enforcement/obligations.yaml`. They were delivered by #428 (L7) and rebound to the 6c
stages in #432 (L7b), plus #436 for F03. All are **PR-required** (`make test-fast`). Audits: #428
[PASS @fe14b81](https://github.com/Quantum-L9/Website-Bot/pull/428#issuecomment-7524082369), #432
[PASS @9164e86](https://github.com/Quantum-L9/Website-Bot/pull/432#issuecomment-7525931121), #436
[PASS @7a7d13e](https://github.com/Quantum-L9/Website-Bot/pull/436#issuecomment-7528915051).

| Row | Witnesses at `82cb339` | Status |
|---|---|---|
| E1 Realization evidence | 6 negatives RUN, positive RUN | **PASS** |
| E2 No fallback, typed failure | 7 negatives RUN; 1 todo: *unavailable dependency* (C11-L7-F08) | **OPEN**: F08, owner L6 |
| E3 No post-realization edit | 3 RUN | **PASS** |
| E4 No opaque code in specs | 14 RUN | **PASS** |
| E5 No bespoke template | 6 RUN | **PASS** |
| E6 No readiness without a compiler run | 2 RUN; *rendered behavior* NOT_RUN (C11-L7-F10: ReleaseReceipt binds no rendered-site, discoverability or axe evidence) | **OPEN**: F10, owner L6 |
| E7 Provenance mismatch | 7 RUN; *contract versions, build dependencies, presentation spec* NOT_RUN (C11-L7-F09) | **OPEN**: F09, owner L6 |
| E8 No direct site-code generation | 4 RUN | **PASS** |
| E9 No direct SEO maintenance write | 2 RUN; 1 todo (C11-L7-F04) | **OPEN**: F04 is a durable handoff (D-22). It blocks M4, not W9 |
| E10 No legacy regeneration as rollback | 4 RUN | **PASS** |
| E11 No displaced generic authority | 4 RUN; *website logic in the compiler boundary* NOT_RUN (the compiler repository is outside this one) | **OPEN**: the obligation names its contract as "auditor at the pin; D-18 handoffs", because the compiler repository is read-only to this campaign |
| E12 Presentation cannot alter the shell | 16 negatives RUN; positive *W4/W5 shell identity* NOT_RUN at `d253e1dd` (it needs the W5 client) | **OPEN**: W5 (L4-G1, G2, G5) |
| E13 One production lifecycle | 3 RUN; 1 todo (C11-L7-F07: modes without `--compile-request` still assemble); *retirement* NOT_RUN (M5) | **OPEN**: F07, owner L6 and the CTO (cutover M4); retirement belongs to M5 |
| E14 Ownership and correction | 2 RUN; 2 todo (C11-L7-F06, C11-L7-F02); F03 closed by #436 | **OPEN**: F06 owned by L3, F02 by L6 |
| E15 No verdict from a stored receipt | 2 RUN | **PASS** |

## Milestones M1, M2

| Row | Evidence | PR | Audit | CI path | Status |
|---|---|---|---|---|---|
| M1 Replay-qualified authoring | `authoring/m1/` (receipt PASS: compile at `9294e4e`, 23 files; W6 all PASS); `tests/unit/c11-authoring.test.ts` | #430 | [PASS @9ca103e](https://github.com/Quantum-L9/Website-Bot/pull/430#issuecomment-7529766769) | C11-L8-8 (receipt bound to the code) is PR-required. C11-L8-9 (fresh compile) is local | **PASS** |
| M2 Integrated local factory | none on `main` | #439 (open, held for D-23) | none | none | **OPEN**: L6 6c, #439 |

## Invariants I01–I10

The closure rows are in `docs/architecture/compiler-native-invariants.yaml`: quotes from L0
(#423), enforcement rows from L7 (#428). Every enforcement and witness field is filled
(`tests/unit/c11-supersession.test.ts` reports *open invariant fields: none*). That test runs
**nightly**, not PR-required. An invariant's status follows the obligations and witnesses mapped to
it.

| Row | Mapped obligations and witnesses | Status |
|---|---|---|
| I01 Exclusive compiler realization | E1, E2, E6, E8, E13; W3; M2 | **OPEN**: F08, F10, F07; M2 |
| I02 Semantic authoring boundary | E4, E5, E8; W2; M1 | **PASS** |
| I03 Derived artifact immutability | E3, E7, E9; W8 | **OPEN**: F09; F04 (M4) |
| I04 Complete realization provenance | E1, E7; W8 | **OPEN**: F09 |
| I05 Fail-closed realization | E2, E10, E13; M1, M2 | **OPEN**: F08, F07; M2 |
| I06 Ownership and correction | E9, E11, E14 | **OPEN**: F04 (M4), E11 witness, F06, F02 |
| I07 Reusable capability | E5; W4, W5 | **OPEN**: W5 |
| I08 Trusted functional boundary | E12; W6 | **OPEN**: E12 positive and W6 for the W5 client |
| I09 Evidence-bound acceptance | E1, E6, E15; W3, W4, W5, W6 (auditor reruns), W8 | **OPEN**: F10. Reruns done: W3 (#437, #438), W4 and W6 on QAP-v2 (#440). Still owed: the auditor's reruns of W5 and of W6 on the W5 client |
| I10 Single production lifecycle | E13; M4, M5 | **OPEN**: F07; M4 and M5 come after W9 by design (D-16) |

## Verdict

**No.** The non-paid prerequisites of W9 are not all independently demonstrated. D-16 names them as
M1, M2, W1–W8 and E1–E15.

**Demonstrated (PASS):** W1, W2, W3, W4, W8, M1, E1, E3, E4, E5, E8, E10, E15.

**Remaining rows:**
- **W5:** blocked on L4-G1 (L2), L4-G2 (L3) and L4-G5 (L7).
- **W6:** the W5 client.
- **W7:** the auditor's comparative judgment, after W5.
- **M2:** #439 (L6 6c, held for D-23).
- **E2:** F08 (L6).
- **E6:** F10 (L6).
- **E7:** F09 (L6).
- **E11:** the auditor's witness at the compiler pin (D-18).
- **E12:** the W4/W5 positive witness, which waits on W5.
- **E13:** F07 (L6 and the CTO). Its retirement witness belongs to M5.
- **E14:** F06 (L3) and F02 (L6).
- **E9:** F04 is a durable handoff under D-22. It blocks M4, not W9, so it is listed here only so
  that it stays visible.

Whether to treat any of these as not blocking W9 is a CTO or operator decision. This ledger does not
waive any of them.
