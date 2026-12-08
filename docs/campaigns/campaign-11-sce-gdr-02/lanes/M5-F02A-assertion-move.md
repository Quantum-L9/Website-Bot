# M5-F02A: move the F02 scripts' pull-request assertions into the PR-required path

Campaign `wb-c11-sce-gdr-02`, sub-campaign M5 (legacy retirement), record `wb-c11-sce-gdr-02-m5`. Builder lane. Decision `D-23` (F02).

Brief-SHA256: be15b6fc48002d85cb07f800486861015e8d6c7d4b10673f6042b45a3b2d044b

## Goal

`scripts/validate-site-factory.ts` and `scripts/run-disposable-site-factory-e2e.ts` can retire only after every assertion they make on a pull request is made in the PR-required path. That path is `make test-fast`, run by the required check `Analyze (central Core)` on pull requests and by ci.yml Gate 5 on push. This lane moves those assertions and records the obligation map. It deletes nothing. Deletion is lane M5-F02B, in a separate PR.

## Spec

- Every pull-request assertion of the two scripts is listed in the obligation map in [`enforcement/findings/C11-L7-F02.md`](../enforcement/findings/C11-L7-F02.md), with three columns: retired check, replacement test (file and test title), CI job.
- Each replacement test runs in `make test-fast` and passes locally. Each map row names a test that exists at the PR head.
- No replacement test constructs `SiteAssemblerStage` or `SiteBuildStage` outside `FactoryExecutionPlan`, and none writes fabricated route content.
- No coverage loss. Every row has a replacement test, or a typed gap or retirement with an owner.
- No script, CI step or workflow is deleted or added.

## Delivered

- [`tests/unit/c11-f02-assertion-move.test.ts`](../../../../tests/unit/c11-f02-assertion-move.test.ts), rows F02-V0–V7. One `scripts/run-pipeline.ts` local-proof run through `FactoryExecutionPlan`, on the committed recorded replay fixtures (`fixtures/replay` plus the site-quality overlay), with a refusal for any request no recorded response answers. The rows assert:
  - spec validity and route coverage;
  - design before assembly;
  - structural validation of the generated site;
  - the assembly source digest;
  - sandbox install, `astro check`, `astro build` and every route built;
  - a real browser render of every route;
  - no fabricated content, with the content judged by the quality checker.
- The obligation map and the pull-request caller inventory in the F02 record.
- `Repo.mk`: one append-only `repo-test-fast` line that wires the file into `make test-fast`. It is added only as `CTO ANSWER [M5-Q1]` directs (`Repo.mk` is held by #440).

## Decisions (lane-local)

- **Recorded fixtures: the replay set.** `fixtures/replay` is the only committed set of recorded provider responses that carries a spec through content, design and images to a built site. `fixtures/ci-test-spec.yaml` has no recorded responses, and recording some would need a paid call, which the campaign forbids. So the replacement realizes the replay spec, not `ci-test-spec.yaml`. Rows are stated per assertion, not per fixture.
- **One run, many rows.** The file runs the plan once in `before` and gives each map row its own test, so a failure names the row it breaks.
- **Reuse of the replay harness.** The file imports `tests/e2e-replay/replay-harness.ts`, `replay-fixture-tree.ts` and `seo-bot-replay-server.ts` instead of copying them, so it cannot drift from the nightly replay. `e2e:replay` itself still runs only nightly and on dispatch. It is not counted as a replacement (D-23).
- **Sandbox and browser.** Like the build-sandbox suites already in `make test-fast`, the file needs Docker and Playwright's Chromium. Outside CI it skips with a reason when no Docker daemon exists. Under CI it fails instead (`tests/helpers/buildSandbox.ts`).

## Evidence

- Locally on 2026-12-08 at this branch: `CI=true L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=900000 tests/unit/c11-f02-assertion-move.test.ts` reported 8 pass, 0 fail, 0 skipped. `npm run typecheck` and `npm run alignment:boundaries` exit 0.
- Full `make test-fast`: NOT RUN locally. CI runs it.

## Non-goals

- Deleting the scripts, their `package.json` entries or their CI steps (M5-F02B).
- Editing `scripts/validate-l9-boundaries.mjs` or the statuses in `obligations.yaml` (M5-F02B, after #442).
- Any `src/**` change.
