# M5-G01: typed refusal for tampered rollback evidence

Brief-SHA256: a8e9b2eda53e8810471a007fef57b02c49ab37b5c8fa0547ebc5cfb493b5d842

Campaign `wb-c11-sce-gdr-02`, sub-campaign M5 (legacy retirement), record `wb-c11-sce-gdr-02-m5`. Closes gap G01 found by the M5-WIT rollback witnesses (`tests/unit/c11-m5-rollback-witness.test.ts`, `todo` "M5-WIT-G01").

## Gap

`resolveRollbackTarget` in [`src/realization/rollback.ts`](../../../../src/realization/rollback.ts) fails closed on tampered evidence, but for tampered assembly, build and receipt evidence it let `FileEvidenceStore.loadValidatedReleaseBundle`'s untyped `Error` ("`<kind>` evidence hash mismatch") escape. L7 E10 and E14 require a typed failure that names its owner.

## Spec

- Every refusal thrown by `src/realization/rollback.ts` is an instance of one exported error, `RollbackRefusedError`.
- `RollbackRefusedError` extends the project's `BuildError` with code `LEGACY_REALIZATION_REFUSED`, so pipeline policy (`buildErrorPolicy`) and every existing assertion on that code are unchanged.
- It carries a stable `refusalCode` per reason and the `owner` of the refused evidence (or request). Both are also in `context`. `ROLLBACK_REFUSALS` is the exported table.

| `refusalCode`                            | Reason                                                                  | `owner`                     |
| ---------------------------------------- | ----------------------------------------------------------------------- | --------------------------- |
| `ROLLBACK_DIGEST_MISMATCH`               | release chain or correlated identities do not verify                    | `release-receipt`           |
| `ROLLBACK_ASSEMBLY_EVIDENCE_TAMPERED`    | `assembly-manifest.json` no longer matches its recorded digest          | `compiler-realization`      |
| `ROLLBACK_BUILD_EVIDENCE_TAMPERED`       | `build-proof.json` no longer matches its recorded digest                | `site-build`                |
| `ROLLBACK_REALIZATION_EVIDENCE_TAMPERED` | the receipt's realization reference no longer verifies                  | `compiler-realization`      |
| `ROLLBACK_RECEIPT_TAMPERED`              | `release-receipt.json` no longer matches its recorded digest            | `release-receipt`           |
| `ROLLBACK_NO_ACCEPTED_RELEASE`           | no finalized (`succeeded`) release exists                               | `release-receipt-finalizer` |
| `ROLLBACK_LEGACY_ASSEMBLER_REQUESTED`    | `refuseLegacyRealization`: legacy assembly requested as rollback (D-13) | `rollback`                  |
| `ROLLBACK_EVIDENCE_INDEX_TAMPERED`       | the evidence index cannot be read or names another run (AUDIT-C1)       | `evidence-store`            |

- The same inputs are refused as before. When the store refuses the bundle, rollback re-verifies the assembly, build and release references read-only (`referenceFor` and `verifyReference`) to name the reason. The store's error is kept as `cause`. If that re-verification cannot read the evidence index itself, the refusal is `ROLLBACK_EVIDENCE_INDEX_TAMPERED` (audit criterion AUDIT-C1).
- [`tests/unit/c11-m5-g01-rollback-refusal.test.ts`](../../../../tests/unit/c11-m5-g01-rollback-refusal.test.ts) asserts, for each reason, the class, `code`, `refusalCode` and `owner`. It also asserts that no restore and no realizer runs: the store sees no write, the realized tree is byte-identical, and `rollback.ts` imports no stage. It fails on main, where the exports do not exist.
- The test is wired into `make test-fast` by one appended line in `Repo.mk`, after the `c11-variation` line. That keeps it a separate hunk from the lines added by open PRs #444, #446, #447 and #448.

## Decisions (lane-local)

- **Per-reason code field.** The per-reason code is `refusalCode`, not `code`. `code` is `BuildError`'s `BuildErrorCode`. Existing tests (`c11-enforcement-lifecycle`, `c11-compiler-realization`) and the M5-WIT witness assert `code === "LEGACY_REALIZATION_REFUSED"` for these refusals, and the brief requires them to pass unchanged.
- **Error class location.** The class lives in `rollback.ts`, so no new file is added. It subclasses the existing typed error rather than adding a parallel taxonomy.
- **No-accepted-release reason.** `ROLLBACK_NO_ACCEPTED_RELEASE` is added because "no finalized release" is a refusal path of `resolveRollbackTarget` that is none of the tamper reasons.

## Non-goals

- Which inputs are refused does not change.
- The M5-WIT witness tests are not edited. That lane flips its G01 `todo` once this merges.
- No `src/stages/**` change.
