# M5-RET-ASM child 1: F02-V0 on the compiler plan

Lane M5-RET-ASM (campaign `wb-c11-sce-gdr-02`, sub-campaign M5). Routing authority: ADR-0052 (a
scope-expanding fix is published as a stacked child). The CTO answer M5-A21 and decision M5D-7 that
asked for this child are not recorded in any repository file (`DECISIONS.yaml`,
`enforcement/obligations.yaml` and the parent lane spec hold no such entry), so they are named here
as the unrecorded origin of the request, not as an authority a reader can check.

**Stack:** this PR is a stacked child of #456 (M5-RET-ASM, parent) and is based on its head.
Merge order is bottom-up: #456 merges first, and this PR never merges before it. #456 is DO NOT
MERGE until its waits clear (#439/M2, G02, M4/F07, the R-row parity witnesses, AUDIT), so this
child waits on all of them too.

**Why a child.** The ADR-0052 footprint check refused adding
`tests/unit/c11-f02-assertion-move.test.ts` to #456. The scope-expanding fix goes in a stacked
child instead, with no footprint waiver (ADR-0052).

**What.** #456 retires legacy assembly, so every plan needs a compiler selection.
"F02-V0: the realization stages these rows rely on are mandatory in the local-proof plan" built
a plan with none and pinned `site-assembler`. The parent's lane spec owns that row's
classification ("CI red-check classification") and names this child as where the fix ships.

The fix:

- the plan check passes the committed compiler request fixture as its selection;
- it asserts `compiler-realization` mandatory and `site-assembler` absent;
- it asserts `realization` evidence required alongside `assembly` and `build`.
- F02-V1 to F02-V7 pass `--compile-request=semantic/sce-gdr-02/replay-plumbing.v1.compile-request.yaml`
  on the local-proof planRun (this test's client is `replay-plumbing`; the compiler stage refuses
  another client's request). `package.json` `pipeline:plan` already passes
  `--compile-request=semantic/sce-gdr-02/ci-test-client.v1.compile-request.yaml` after the catch-up
  onto live #456.

Nothing is weakened. #439 merged on 2026-12-09, so F02-V1 to F02-V7 no longer wait on that PR.
The auditor block AUDIT-A1 in the same file is untouched.
