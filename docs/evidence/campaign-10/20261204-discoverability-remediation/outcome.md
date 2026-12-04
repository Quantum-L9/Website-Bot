# Campaign 10 lane 1: CTO REMEDIATE of PR #401 (2026-12-04)

**Result: completed.** This run answers the operator acceptance findings R1 to R4 on PR #401. It is a new record; the earlier record (`../20261204-discoverability/outcome.md`) is unchanged.

| Field | Content |
|---|---|
| Run | `20261204-discoverability-remediation`, 2026-12-04 16:25 to 17:10 UTC, Campaign 10 lane 1 coding agent |
| Purpose | CTO REMEDIATE R1 (access protection is not noindex), R2 (URL-mode SSRF guard), R3 (real-artifact proof), R4 (out-of-band deploy rule) |
| Revisions | Website-Bot lane branch `claude/campaign-10-discoverability` at `5e179b2` (R1, R2, R4) |
| Check contract | `contracts/discoverability_check_contract.json` 1.1.0, git blob `c6a087eaa1a15b12f49a61907fc79c8171bedf05`, sha256 `71dffb81…50b8cd` |
| Mode and input | Recorded fixtures and local servers only. The replay build uses the committed replay fixtures, and its only requests went to its loopback replay server; no provider, no spend. Chromium 1255 was installed in this ephemeral container only, by operator request (B2 lifted for R3); no repository change was made for it |

## R1: access protection versus indexing policy

Contract 1.1.0 replaces `protected.kept` with `protected.access_denied` and `protected.not_listed`, and adds `noindex.respected`. `DISCOVERABILITY_SPEC.md` documents the three page classes.

| Case | Mode | Result |
|---|---|---|
| Private page, 200 with noindex | URL | FAIL |
| Private page, 200 without noindex | URL | FAIL |
| Private page, redirect to itself | URL | FAIL |
| Private page, 401 / 403 / 404 / 410 | URL | PASS each |
| Private page, redirect to a login page | URL | PASS |
| Private route not in the artifact | directory | PASS |
| Private route in the artifact, no access mechanism declared | directory | FAIL |
| Private route in the artifact, `access: vercel-password` declared | directory | NOT_RUN (the gate fails; URL mode is the proof) |
| Private page listed in the sitemap | directory | FAIL (`protected.not_listed`) |
| Public non-indexable page, 200 with noindex | directory | PASS (`noindex.respected`) |
| Public non-indexable page listed in the sitemap | directory | FAIL (`noindex.respected`) |

## R2: URL-mode network policy

Every URL-mode request goes through `src/ingestion/UrlPolicy.ts` (`assertUrlAllowed`, `isForbiddenAddress`).

- https only.
- The host must be the base host, the origin host or a declared alias.
- The host's DNS answers are checked for forbidden addresses.
- `robots.txt` and sitemap requests follow redirects by hand, at most 5 hops, and the guard runs again on every hop.
- Loopback is allowed only through `allowLoopbackForTests`.

| Case | Result |
|---|---|
| `robots.txt` redirects to `http://169.254.169.254/latest/meta-data/` | refused before any request to it; `robots.present` NOT_RUN; report FAIL |
| Redirect to `http://10.0.0.5/` | refused before any request; FAIL |
| Redirect to the undeclared host `https://attacker.example/` | refused before any request; FAIL |
| Redirect loop | stopped after 5 redirects (6 requests); FAIL |
| Redirect to a loopback alias, undeclared, then declared | refused, then PASS |
| Plain `http` base, or a host whose DNS answer is 10.1.2.3 | refused (`https only`, `forbidden`); FAIL |

## R3: real-artifact proof

| Step | Result |
|---|---|
| `npx tsx scripts/quality/build-replay-site.ts --out <scratch>/replay --overlay tests/quality/replay-overlay` | `status: built`, pipeline exit 0, 0 refused requests. A real `astro build` through the factory pipeline (local-proof, including rendered validation in Chromium 1255) |
| Generated `astro.config.mjs` | reads `src/lib/sitemapPages.json`, which holds exactly `/` and `/contact/` |
| Built `sitemap-0.xml` | lists exactly those 2 URLs (`receipts/replay-site-sitemap-0.xml`) |
| Built `robots.txt` | `User-agent: *`, `Allow: /`, absolute `Sitemap: …/sitemap-index.xml` (`receipts/replay-site-robots.txt`) |
| `DiscoverabilityGateStage.run` on that real `dist/` | **GATE PASSED**: 26 pass, 0 fail, 0 not run, contract 1.1.0 (`receipts/replay-site-gate.report.json`) |
| `npm run e2e:replay:qap` with Chromium 1255 | **8/8 pass** (`receipts/e2e-replay-qap.tap.txt`). The run is local-proof, which has no discoverability gate, and the test deletes its workspace, so its five-route `dist/` was not available to gate |
| `tests/integration/local/wb-factory-08-preview.test.ts`, re-run with Chromium 1255 | 9/9. Its earlier 6 failures were the missing browser, as classified |

## Concept D under contract 1.1.0

`receipts/concept-d-pre-patch.report.json` and `receipts/concept-d-launch-patch.report.json`.

| Tree | Status | Summary |
|---|---|---|
| Pre-patch | FAIL | 34 pass, 13 fail, 3 not run |
| With the launch patch | FAIL | 45 pass, 5 fail. Only `jsonld.required_types` ×5 fails; every robots, sitemap and canonical check passes |

The pass counts rise by two against contract 1.0.0, from the two new site-scope rows for the spec's empty private and public non-indexable page sets.

## Tests and checks

| Check | Result |
|---|---|
| `tests/unit/discoverability-validator.test.ts` | 25/25 |
| `discoverability-generate`, `discoverability-seam`, `stage-version-manifest` | 4/4, 5/5, 8/8 |
| `npm run typecheck` (tsc), Biome on changed files | pass |
| Full suite | NOT RUN in chat (gate); CI is the authority |

## R4

`DISCOVERABILITY_SPEC.md`, "Out-of-band deploys", states the rule: any out-of-band deploy must pass the CLI in URL mode against the deployment before a production alias or domain is assigned. It gives the exact command. This is documentation only; no new mechanism.
