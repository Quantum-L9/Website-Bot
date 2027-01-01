# REL-WEB: the version pull request for 3.2.0

Campaign: L9-CONSUMPTION-12-31

Builder lane. Repository `Quantum-L9/Website-Bot`.

Brief-SHA256: f02efdc66b93b2b787ae5d4ff556bd9de5595e4c81fe75a5a9979bf5c1d4358d

## Objective

Prepare the release of 3.2.0 and its trial. The pull request stays a draft until the CTO says otherwise. This lane
merges, dispatches, tags and publishes nothing. The release deploys to no server and publishes no client site.

## Version

3.2.0. Main has features since v3.1.0 and, in the 18 commits read, nothing that breaks a consumer:

- The bot-interop contract does not change: `packages/bot-interop` and `contracts/` have no difference to v3.1.0.
- The presentation schema only allows more than before. The new build proof field is optional.
- The semantic compiler pin moves from 0.23.0 to 0.26.0. Whoever runs the factory reinstalls the compiler.

SEO-Bot has nothing to do for this release.

## Change

- `package.json` and `package-lock.json`: the version.
- `CHANGELOG.md`: the dated section. It also describes #585 and #586, which are on main.
- `package.json`, `files`: four exclusions, approved by the CTO. They keep 37 client files that are new since 3.1.0
  out of the release package: the smaller photo copies, the judged design and the foundation-aligned site statements
  of two clients.
- `tests/unit/package-client-files.test.ts` fails when the package carries a client file that 3.1.0 did not carry. The
  67 that 3.1.0 already carried and 3.2.0 still carries are listed in
  `tests/fixtures/package/known-client-files.json`. `Repo.mk` runs the test on every pull request.
- `tests/unit/posthog-snippet-browser.test.ts`: the measured page of this browser test now puts its text area last. In the trial's
  image Chromium lays the text area out again, 20 pixels wider and 6 less high, while the page is being left. That moved the
  fields beside it, so the page reported a layout shift of 0.0001 where the test requires 0. The assertion is unchanged.
- `tests/e2e-replay/replay-harness.ts` and `qap-replay.test.ts` also pass on `XDG_CACHE_HOME`. The release skill sets it, and
  Playwright installs its browsers there. Without it the replayed pipeline found no browser, took no screenshot and
  stopped, and seven tests failed in the trial. `src/pipeline/child-env.ts` already passes it on.
- This file.

Nothing in the package reads the excluded files. `scripts/c16/champion-request.ts` writes three of them, from evidence
the package has never carried, so it runs in the repository only.

The trial runs with Docker made available to its container and with `CI=1`. The release skill's image has no Docker,
and the suite builds sites in one.

## Acceptance

1. The release engine's plan names version 3.2.0 and tag v3.2.0, with no error, at the head.
2. `make release DRY_RUN=1` exits 0 at the head, on the Core revision that releases run, or its exact blocker is
   reported.
3. The difference to main holds only the files named above.
4. The package contents are compared with those of 3.1.0. No evidence, report or client file is new in it.

The results of 1, 2 and 4 belong to one exact head, so they are reported with the pull request and not here.
