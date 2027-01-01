# WEBSITE-BOT: main is red on the nightly runs

Campaign `L9-CONSUMPTION-12-31`. Builder lane. Repository `Quantum-L9/Website-Bot`.

Brief-SHA256: 7462da20264429221d032101f0a83fa89a833f294594d853f6166e9677f50262

## Objective

Three scheduled runs on main at `38090d6b` failed. Find whether they share a cause, then fix the cause.

## Cause

One cause. Pull request #582 (`4c30ef6f`) inserted lines in `src/stages/SiteBuildStage.ts` and
`src/stages/ClientSourcePublishStage.ts`. The Campaign 11 inventories cite both files by line number and
were not moved with them. The cited code is right; the citations were stale.

- **`ci.yml` run 52908392164, Gate 5.** `not ok 445`, with
  `M-05[1]: anchor "identity.lockfileSha256 !== committedLock" not in src/stages/SiteBuildStage.ts:349-350`.
  It is the only failure of 2670 tests.
- **Core nightly full suite, issue #584.** The same test is the only one listed.
- **`build-and-validate.yml` run 52915299687, validation executor.** `npm run site:test:local` ended with exit
  code 1 after 826 s. It is the suite Gate 5 runs, at the same commit. The report does not name the failing
  test, so the shared cause is inferred here, not read from a log.

The executor reported that last failure as `Timeout`. It was not one: the limit is 900 s and
`termination_signal` is null. `PreflightEngine.classifyResult` calls a non-zero exit a timeout when the
output contains the word, and this suite has passing tests with that word in their names. This lane does
not change that.

The inventory test stops at its first wrong citation. Behind `M-05[1]`, `M-09[0]`
(`ClientSourcePublishStage.ts`) was wrong for the same reason.

## Change

- `post-assembly-mutations.yaml`: the anchored citations of both files, moved with
  `npm run c11:shift-citations`, and the line numbers in its prose.
- `legacy-responsibilities.yaml` and `seam-design.md`: the line numbers of `SiteBuildStage.ts` that #582
  moved. No test checks that these name the right code.
- `Repo.mk`: `make test-fast` runs the inventory test. #582 passed its own checks because the test ran only in
  the whole suite, so the next moved line would have turned main red again. The test needs no compiler,
  browser or network, and takes about 2 seconds or less.

No source file, test file, timeout or workflow changes.

## Acceptance

1. Each failure has its cause stated with its evidence (above).
2. `tests/unit/c11-integration-inventory.test.ts` fails on main with the line above and passes on the
   branch, with the test file unchanged.
3. No other test failed in Gate 5. For the validation executor this can only be seen on its next full run.
4. Every check at the pull request's head is green.

## Not yet proven

The pull request's Gate 5 check runs the inventory test, so it proves the repair of that test. The whole suite
runs only after merge: the next scheduled `ci.yml` and `build-and-validate.yml` runs, and Core's next nightly
run (#584), show whether main is green. For `build-and-validate.yml` they also settle the inferred cause.
