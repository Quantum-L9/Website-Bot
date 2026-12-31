# WEB-EXECUTOR-LABEL: the validation executor says why a check failed

Campaign `L9-CONSUMPTION-12-31`. Builder lane. Repository `Quantum-L9/Website-Bot`.

Brief-SHA256: 915becb93846865f27ee99eec2588c1091d0b6fbb4bda970995b895f5a58b7f4

## Objective

`build-and-validate.yml` run 52915299687 reported `npm run site:test:local` as `Timeout`. The command had ended
by itself with exit code 1, under its limit. The report named no test, so the cause had to be inferred.

## Cause

`PreflightEngine.classifyResult` called a non-zero exit a timeout when the output contained "timeout" or
"timed out". The local suite prints that word in the names of passing tests.

Removing that match alone gives another false label. The same log contains "enoent", "config", "invalid" and
"network", so the next word match would have reported a `DependencyFailure`.

`E2EEngine.classifyTestResult` had the same match for end-to-end results. For the failing suite it reported
`DependencyFailure`. These were the only two places in the executor that read a timeout from text.

## Change

In `PreflightEngine.ts` and `E2EEngine.ts` (`packages/validation-executor/src/core/`):

- A result is a `Timeout` only when the runner stopped it (`timedOut`) or it exited with 124, the code
  `timeout(1)` uses. No caller has only text: both adapters run commands through `executeAdapterCommand`,
  which reports `timedOut`.
- A result whose node:test TAP output marks a test as failed is a `PreflightFailure` for a check and an
  `AssertionFailure` for an end-to-end test, before any word is matched. Tests marked todo or skip do not count.
- `contributing_causes` names the failing tests, at most 10, then the number left.

Which failures block, the time limits and the report schema do not change. No existing assertion changes.

## Left as they are

- **Output that is not TAP.** In both functions the dependency, configuration, credential and environment labels
  still come from single words such as "config" or "network" anywhere in the output. In `E2EEngine` so do the
  assertion and runtime labels, and the causes "flaky", "slow", "warning" and "deprecated".
- **The spec reporter.** Failing tests are read from TAP, which Node 22 prints to a pipe. Another reporter's
  output names no test and falls to the word matches.

## Acceptance

1. `test/unit/failure-label.test.ts`: a failed command that prints "timeout" is not a `Timeout`, for a check and
   for an end-to-end test. Both fail on main and pass on the branch.
2. The same file, for both: a command the runner really stops for time is a `Timeout`, whatever it printed.
3. The executor's existing tests pass with their assertions unchanged.
4. Every check at the pull request's head is green.

## Not yet proven

The executor's `ci` profile runs only on the schedule and on demand, so a report from CI with the new label shows
only when a check next fails there. The log of the failed run, replayed through both versions, gives `Timeout`
with no test on main, and on the branch `Failed` with the failing test's name.
