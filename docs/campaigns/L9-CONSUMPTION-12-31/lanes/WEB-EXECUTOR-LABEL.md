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

## Change

In `packages/validation-executor/src/core/PreflightEngine.ts`:

- A check is a `Timeout` only when the runner stopped it (`timedOut`) or it exited with 124, the code
  `timeout(1)` uses. No caller has only text: both adapters run commands through `executeAdapterCommand`,
  which reports `timedOut`.
- A check whose node:test TAP output marks a test as failed is a `PreflightFailure`, before any word is matched.
  Tests marked todo or skip do not count.
- `contributing_causes` names the failing tests, at most 10, then the number left.

Which failures block, the time limits and the report schema do not change. No existing assertion changes.

## Left as they are

- **`classifyResult`, output that is not TAP.** `DependencyFailure`, `ConfigurationDefect`, `CredentialFailure` and
  `EnvironmentFailure` still come from single words such as "config" or "network" anywhere in the output.
- **`E2EEngine.classifyTestResult`.** It has the same text match for timeouts and the same kind of word matches.
  It is outside this lane's paths.
- **The spec reporter.** Failing tests are read from TAP, which Node 22 prints to a pipe. Another reporter's
  output names no test and falls to the word matches.

## Acceptance

1. `test/unit/failure-label.test.ts`: a failed command that prints "timeout" is not a `Timeout`. It fails on main
   and passes on the branch.
2. The same file: a command the runner really stops for time is a `Timeout`, whatever it printed.
3. The executor's existing tests pass with their assertions unchanged.
4. Every check at the pull request's head is green.

## Not yet proven

The executor's `ci` profile runs only on the schedule and on demand, so a report from CI with the new label shows
only when a check next fails there. The log of the failed run, replayed through both versions, gives `Timeout`
with no test on main, and on the branch `Failed` with the failing test's name.
