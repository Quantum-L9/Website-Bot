# Lane M5-F02B: retire validate-site-factory.ts and run-disposable-site-factory-e2e.ts

Brief-SHA256: 6ac4d66dc873fb08f9e3b61226a1ee84b58b6f19d4dc5b7e5946f887688d57f7

Campaign wb-c11-sce-gdr-02, sub-campaign M5 (legacy retirement). Authority: [`DECISIONS.yaml`](../DECISIONS.yaml) D-23 (F02), finding [`C11-L7-F02`](../enforcement/findings/C11-L7-F02.md), obligations E13 and E14 in [`obligations.yaml`](../enforcement/obligations.yaml).

D-23 retires both scripts and the CI steps that call them only after every assertion they make on a pull request is in the PR-required path. That move is lane M5-F02A (PR #446), whose obligation map in the F02 record and replacement tests in `tests/unit/c11-f02-assertion-move.test.ts` this lane depends on. This PR waits on #446 and on #442, which also edits `scripts/validate-l9-boundaries.mjs` (in disjoint hunks).

## Retirement plan entries (#448, merged)

This lane executes these entries of the merged M5 retirement plan, [`retirement/m5-retirement-plan.yaml`](../retirement/m5-retirement-plan.yaml):

| Plan entry | Path | Disposition | Responsibilities |
|---|---|---|---|
| `M5-F02-VALIDATE` | `scripts/validate-site-factory.ts` | retire | `M5-F02-VALIDATE-1` (fixture-spec assembly and optional build on pull requests): replace, by the F02 map rows in make test-fast (parity evidence: the `c11-f02-assertion-move.test.ts` titles F02-V0 to F02-V7). `M5-F02-VALIDATE-2` (fabricated fixture content and direct stage construction): retire |
| `M5-F02-E2E` | `scripts/run-disposable-site-factory-e2e.ts` | retire | `M5-F02-E2E-1` (end-to-end assembly plus build smoke): replace (parity evidence: F02-V0). `M5-F02-E2E-2` (fabricated route content and direct stage construction): retire |

The plan's parity rows still read `status: NOT_BUILT, built_by: M5-F02A`, as recorded when #448 was written. #446 (M5-F02A) has since merged and those test titles exist in `tests/unit/c11-f02-assertion-move.test.ts`. Updating the plan's status rows belongs to the plan owner, not to this lane.

## Retirement table

Replacement rows are from the C11-L7-F02 obligation map (#446). Every replacement test is in `tests/unit/c11-f02-assertion-move.test.ts` and is cited by title. CI job for every replacement: `make test-fast`, which the required check `Analyze (central Core)` runs on pull requests and ci.yml Gate 5 runs on push.

| Retired item | Kind | What it asserted on pull requests | Replacement (F02 map row, test title) | CI job |
|---|---|---|---|---|
| `scripts/validate-site-factory.ts` | script | spec validity, design, assembly, source digest, build, browser render, result labels | F02-V1 "F02-V1: the plan loads a valid DomainSpec and realizes every route it declares"; F02-V2 "F02-V2: design intelligence runs before assembly and its tokens reach the assembled source" (every intent; the resolved COPY branch is F02-V2b, a typed gap, below); F02-V3 "F02-V3: the assembled source passes the generated-site structural validation"; F02-V4 "F02-V4: assembly evidence carries a source digest that matches its files and the build"; F02-V5 "F02-V5: the build installs, passes astro check and astro build, and builds every route"; F02-V6 "F02-V6: a real browser renders every route of the built site and the validation passes"; F02-V7 "F02-V7: the realized site carries no fabricated sentence, and its content is judged, not NOT_JUDGED"; precondition F02-V0 "F02-V0: the realization stages these rows rely on are mandatory in the local-proof plan"; F02-V8 output cleanup is `RETIRED_WITH_SCRIPT` | make test-fast |
| `site:validate` | package script | F02-V1 to V4, V7 | F02-V1, V2, V3, V4, V7 (above) | make test-fast |
| `site:validate:build` | package script | F02-V1 to V7 | F02-V1 to V7 (above) | make test-fast |
| build-and-validate.yml step "Site-factory structural proof" (`npm run site:validate`) | CI step | F02-V1 to V4, V7 | F02-V1, V2, V3, V4, V7 | make test-fast (Analyze (central Core)) |
| ci.yml Gate 5 step "Real generated Astro build and browser validation" (`npm run site:validate:build`) | CI step | F02-V1 to V7 | F02-V1 to V7 | make test-fast (Analyze (central Core) on PR, Gate 5 on push) |
| `scripts/run-disposable-site-factory-e2e.ts` | script | none: its only caller was `workflow_dispatch` (F02 map: "makes no assertion on a pull request") | no PR row needed. Its dispatch-only deploy proof (disposable target, deploy chain, `succeeded` release receipt) is retired, not replaced by a second realizer: the plan-native end-to-end run is `npm run pipeline:end-to-end` through `FactoryExecutionPlan` (provision-and-build-client.yml) | — |
| `site:disposable-e2e` | package script | none | as above | — |
| `.github/workflows/site-factory-disposable-e2e.yml` | workflow (deleted) | none (`workflow_dispatch` only) | as above | — |
| `scripts/site-preview.mjs` | caller, retired | none (manual only; no workflow or package script ran it) | its build checks are F02-V5 and its browser render is F02-V6; its receipt and `--verify` were preview housekeeping over the validator's fixture copy (E14) and are `RETIRED_WITH_SCRIPT` | — |
| `tests/integration/local/wb-factory-08-preview.test.ts` | test of `site-preview.mjs` (deleted with it) | ran only in the scheduled whole local scope (`site:test:local`), not on pull requests | F02-V5 and F02-V6 (build and real-browser render through the plan) | make test-fast |

## Blocking gap: F02-V2b

After its audit (AUDIT-A1), #446's map adds row F02-V2b. The resolved COPY design branch (`fixtures/ci-test-spec.yaml`, `DesignIntelligenceStage.runCopy`) has no replacement test. It is typed gap `RESOLVED_COPY_DESIGN_UNRECORDED`, owned by Website-Bot pipeline, because no committed recorded fixture realizes a COPY spec through the plan, and recording one is a paid model call (D-03/D-04). The row says `site:validate` and `site:validate:build` must not be retired while the gap is open. Under this lane's spec ("no CI step is removed whose assertions lack a replacement row"), this PR must not merge until F02-V2b closes, either through a recorded COPY fixture in make test-fast or through cutover (E13). CTO answer M5-A7: closing F02-V2b needs a new test file, so it is lane M5-V2B, with its own PR; this PR adds no test for it. #450 waits on M5-V2B's PR and on #442. Once M5-V2B merges, origin/main is merged in and the auditor's AUDIT-D1 must pass.

## Other callers

| Caller | Change |
|---|---|
| `scripts/validate-l9-boundaries.mjs` | `RECORDED_REALIZER_BYPASSES` emptied; the E13 rule now tolerates no realization bypass |
| `tests/unit/c11-enforcement-lifecycle.test.ts` | "E14 negative (local workaround)" is no longer `todo`: it asserts no recorded bypass, no realizer entry finding, and that both scripts are gone |
| `obligations.yaml`, `C11-L7-F02.md` | E14 local-workaround witness `RUN`; C11-L7-F02 `closed` with `closed_by` |
| `tests/unit/ci-gate5-test-fast-dedupe.test.ts` | the deleted Gate 5 step is no longer listed among the steps Gate 5 keeps |
| `tests/unit/hydrate-secrets-fail-closed.test.ts` | the deleted disposable script leaves `ENTRY_POINTS`; every remaining secret-reading entry point is still asserted |
| `tests/unit/discoverability-audit-401.test.ts` | comment only; the assertion is unchanged |
| `scripts/validation-executor.ts` (source, build, default profiles), `package.json` `verify:all` | `npm run site:validate` replaced by `node --import tsx --test tests/unit/c11-f02-assertion-move.test.ts` |
| `CONTRIBUTING.md`, `MANIFEST.md`, `docs/adr/ADR-0019-…`, `docs/sce-gdr-01/GDR-DEPS.spec.md` | references to the retired commands removed or pointed at the replacement |
| `docs/site-preview-handoff.md` | moved to `docs/archive/` (historical) |
| `packages/validation-executor/src/adapters/WebsiteBotAdapter.ts` | unchanged: its `site:validate` entries are existence-guarded generic discovery (`packageJson.scripts?.[…]`) and now resolve to nothing; no test or workflow depends on them |

## Decisions (lane-local)

- `site-preview.mjs` is retired, not rerouted. Its stated content was "the validator's deterministic fixture copy", the fabrication E14 forbids; a plan-routed preview would be a new tool, not this one.
- The dispatch-only disposable deploy proof is retired. D-23 scopes the replacement obligation to pull-request assertions, and the plan already owns the end-to-end path.
- Callers outside the brief's write paths were raised to the CTO as a question and are kept in a separate commit.

## Evidence

- `node scripts/validate-l9-boundaries.mjs`: exit 0, with both F02 entries removed.
- Targeted tests: `c11-enforcement-lifecycle`, `c11-enforcement-coverage`, `ci-gate5-test-fast-dedupe`, `hydrate-secrets-fail-closed`, `discoverability-audit-401`, `c11-supersession` pass. `c11-integration-inventory` "legacy-responsibilities: shape, classification and citations" fails identically on main (R-15 cites `DesignIntelligenceStage.ts:657`, now line 674 since #430). It is outside this lane's paths and not run on pull requests. It is reported to the CTO.
- Full suite: NOT RUN (gate). The replacement tests are #446's and run in its CI.
