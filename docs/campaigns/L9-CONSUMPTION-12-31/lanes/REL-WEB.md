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

On top of #585: `package.json` and `package-lock.json` (the version), the dated section in `CHANGELOG.md`, and this
file.

The changelog describes #585 and #586. Its line for #586 starts with "The validation executor no longer calls a
failed check a timeout". If #586 does not go in first, that one line is removed, and the trial is run again.

## Acceptance

1. The release engine's plan names version 3.2.0 and tag v3.2.0, with no error, at the head.
2. `make release DRY_RUN=1` exits 0 at the head, on the Core revision that releases run, or its exact blocker is
   reported.
3. The difference to #585 holds only the files named above.
4. The package contents are compared with those of 3.1.0. No evidence, report or client file is new in it.

The results of 1, 2 and 4 belong to one exact head, so they are reported with the pull request and not here.
