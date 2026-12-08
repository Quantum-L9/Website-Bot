# WB-DEDUPE: run test-fast once per PR (CI-LAT-5)

Campaign `ci-core-analyze-01`. Builder lane. Repository `Quantum-L9/Website-Bot`.

## Task

On a pull request, `make test-fast` ran twice on the same head: once in the
required check "Analyze (central Core)" (Core's `org-ci.yml`) and once in
`ci.yml` Gate 5. Equivalence is proven on PR #399, head `2684be5`
(Analyze job 146745682508 vs Gate 5 job 146745680833): identical argv, the
same 338 passes, Node 22.23.5, `npm ci`, no coverage consumed on either side.

Change only Gate 5's pull-request copy:

- `.github/workflows/ci.yml`, step `Gate 5 bounded suite (make test-fast)`:
  `if: github.event_name == 'pull_request' || github.event_name == 'push'`
  becomes `if: github.event_name == 'push'`.
- Update the header comment and the step comment, citing CI-LAT-5.

Keep:

- the push run (Core has no push trigger);
- the real Astro build and browser validation, the Playwright install,
  `normalize-spec:check` and `pipeline:plan` on every event;
- the whole local suite on `schedule` and `workflow_dispatch`.

CTO ANSWER (decision W=A, supersedes the earlier "leave build-and-validate.yml
untouched"): also remove the pull_request copy of `make test-fast` in
`.github/workflows/build-and-validate.yml` (step "Site-factory bounded tests
(make test-fast)"). Its equivalence is proven on the same PR #399 head: job
146745681005 (run 47852808113) ran the same 3 `node --test` argv, the same 338
passes, Node 22.23.5, `NODE_ENV` unset, no coverage, and it is not a required
check. That workflow has no push trigger, so the step is removed; its schedule
and `workflow_dispatch` whole local suite stays. After this change
`make test-fast` runs on pull requests only in Analyze (ubuntu-24.04).

## Acceptance

1. On the PR, neither Gate 5 nor build-and-validate runs `make test-fast`; Gate 5 and still runs the Astro build
   and browser validation (CI log evidence).
2. Analyze (central Core) passes on the PR.
3. The PR body has before/after runner-minutes and critical path.
4. Regression test `tests/unit/ci-gate5-test-fast-dedupe.test.ts` fails on
   `main` and passes with the change.
