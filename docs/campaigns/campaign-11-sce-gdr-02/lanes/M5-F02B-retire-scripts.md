# Lane M5-F02B: retire run-disposable-site-factory-e2e.ts (narrowed by decision M5D-6)

Brief-SHA256: 6ac4d66dc873fb08f9e3b61226a1ee84b58b6f19d4dc5b7e5946f887688d57f7

Campaign wb-c11-sce-gdr-02, sub-campaign M5 (legacy retirement). Authority: [`DECISIONS.yaml`](../DECISIONS.yaml) D-23 (F02), finding [`C11-L7-F02`](../enforcement/findings/C11-L7-F02.md), obligations E13 and E14 in [`obligations.yaml`](../enforcement/obligations.yaml), the merged retirement plan [`retirement/m5-retirement-plan.yaml`](../retirement/m5-retirement-plan.yaml) (#448), and CTO answer M5-A12 (decision M5D-6).

## Scope after M5D-6

The brief retired both F02 scripts. After its audit, #446's obligation map (merged) left row F02-V2b open: the resolved COPY design branch is typed gap `RESOLVED_COPY_DESIGN_UNRECORDED`. It closes only with a paid recording (D-03/D-04) or when cutover makes the legacy COPY branch unreachable (E13). M5D-6 therefore narrows this lane to what has full replacement.

| Item | Decision | Why |
|---|---|---|
| `scripts/run-disposable-site-factory-e2e.ts` | **retired here** | it has no pull-request caller, so D-23 requires no replacement row (F02 map: it "makes no assertion on a pull request") |
| `site:disposable-e2e` (package script) | **retired here** | its only caller is the retired script |
| `.github/workflows/site-factory-disposable-e2e.yml` | **retired here** (deleted) | `workflow_dispatch` only; it ran nothing but the retired script |
| `RECORDED_REALIZER_BYPASSES` entry for the script (`scripts/validate-l9-boundaries.mjs`) | **removed here** | the bypass no longer exists; the E13 rule now reports one recorded bypass, `validate-site-factory.ts` |
| `scripts/validate-site-factory.ts`, `site:validate`, `site:validate:build`, build-and-validate.yml "Site-factory structural proof", ci.yml Gate 5 "Real generated Astro build and browser validation" | **kept**; retirement moves into M5-RET-ASM's waits | row F02-V2b has no replacement; the COPY branch becomes unreachable at cutover (E13) |
| `scripts/site-preview.mjs`, its WB-08 test, `docs/site-preview-handoff.md` | **kept** | they run the kept validator |

C11-L7-F02 stays **Open** for `validate-site-factory.ts`. The E14 "local workaround" witness stays a `todo` for it (see the open item below).

## Retirement plan entry (#448)

| Plan entry | Path | Disposition | This lane |
|---|---|---|---|
| `M5-F02-E2E` | `scripts/run-disposable-site-factory-e2e.ts` | retire | executed. `M5-F02-E2E-1` (end-to-end assembly plus build smoke): replace, with parity evidence F02-V0 "F02-V0: the realization stages these rows rely on are mandatory in the local-proof plan" in `tests/unit/c11-f02-assertion-move.test.ts`, in make test-fast. `M5-F02-E2E-2` (fabricated route content, direct stage construction): retire |
| `M5-F02-VALIDATE` | `scripts/validate-site-factory.ts` | retire | **not executed here**; deferred to M5-RET-ASM (M5D-6) |

The script's dispatch-only deploy proof (disposable target, deploy chain, `succeeded` release receipt) is retired, not replaced by a second realizer. The plan-native end-to-end run is `npm run pipeline:end-to-end` through `FactoryExecutionPlan` (provision-and-build-client.yml).

## Tests that referenced the retired script

| Test | Change | Mapping |
|---|---|---|
| `tests/unit/hydrate-secrets-fail-closed.test.ts` `ENTRY_POINTS` | the retired script's row removed | the script is retired; every remaining secret-reading entry point is still asserted to stop on hydration first |
| `tests/unit/discoverability-audit-401.test.ts` AUDIT-401-1 | comment reworded; the assertion is unchanged | the test still fails any file that runs a publishing stage without the discoverability gate before it |

## Waits

- **#442**: it also edits `scripts/validate-l9-boundaries.mjs` (disjoint hunks, merge-tree clean). Merge origin/main after it lands.

## Open item

The E14 "local workaround" witness and the auditor's AUDIT-D1 both live in `tests/unit/c11-enforcement-lifecycle.test.ts`. On this branch the witness is still the full-retirement form, which asserts both scripts are gone and no bypass is recorded. The governance role gate refuses any builder edit to that file, because the auditor has committed a test into it. So the witness can neither be returned to `todo` nor narrowed here. The CTO has been asked to decide.

## Evidence

- `node scripts/validate-l9-boundaries.mjs`: exit 0 with the disposable entry removed.
- Targeted tests and the full suite: see the PR body for this head.
