# Campaign 10 lane 1: mandatory universal discoverability (2026-12-04)

**Result: completed (lane 1, Website-Bot).** The discoverability gate is a mandatory stage of every publishing plan, the validator rejects every regression class in the spec, and the Concept D fixture behaves as the acceptance criterion requires. No pipeline build ran: this record is evidence for code, contract and tests.

| Field | Content |
|---|---|
| Run | `20261204-discoverability`, 2026-12-04 14:00 to 14:40 UTC, Campaign 10 lane 1 coding agent |
| Purpose | Every acceptance criterion in `docs/campaigns/campaign-10/DISCOVERABILITY_SPEC.md` (lane 1) |
| Revisions | Website-Bot base `origin/main` `0e4b0a1`; lane branch `claude/campaign-10-discoverability`. Fixture sources: PR #399 head `2363ed4` (archive sha256 `f8289cbc…ed0`), PR #400 head `f134395` (patch sha256 `20d47576…a27f`) |
| Mode and input | No pipeline mode. Unit and local integration tests; the validator ran in directory mode on fixtures and in URL mode against a local HTTP server. No provider, no network beyond 127.0.0.1, no spend |
| Check contract | `contracts/discoverability_check_contract.json`, version 1.0.0, sha256 `6c3b2c1d…6687` |

## Enforcement seam

`DiscoverabilityGateStage` (`src/stages/DiscoverabilityGateStage.ts`), mandatory in `publish-proof` and `end-to-end`, after `pre-deploy-visual-qa` and before `pre-deploy-blind-judge` and `client-source-publish`. It validates the built `dist/` against the site spec derived from the DomainSpec and writes `discoverability-report.json` beside the run's evidence. Any `FAIL` or `NOT_RUN` raises `DISCOVERABILITY_FAILED`.

Phase 3 proof (`receipts/phase3-bypass-proof.txt`): with the gate removed from `buildFactoryExecutionPlan`, `tests/unit/discoverability-seam.test.ts` test 1 fails; with the file restored byte-for-byte, all 5 pass.

## Concept D

| Tree | Status | Summary | Non-passing checks |
|---|---|---|---|
| Pre-patch (PR #399 archive) | FAIL | 32 pass, 13 fail, 3 not run | `robots.present`, `robots.names_sitemap`, `sitemap.present`, `page.canonical` ×5, `jsonld.required_types` ×5; `robots.allows_crawlers` and two sitemap checks NOT_RUN |
| With PR #400 launch patch | FAIL | 43 pass, 5 fail | `jsonld.required_types` ×5 only. Every robots, sitemap and canonical check passes |

Reports: `receipts/concept-d-pre-patch.report.json`, `receipts/concept-d-launch-patch.report.json`.

**Finding.** The live Concept D deployment (`dpl_BWY5huMYFEmE2YFoBQvW6py3MgFd`) has no JSON-LD on any route, so it does not meet the full obligation: no `Organization` and no `WebSite` node. The no-JavaScript content, indexing directives and anonymous-access checks pass on all five routes.

## Test matrix

`receipts/test-matrix.txt`. All results below are from this lane's session.

| Test | Result |
|---|---|
| `tests/unit/discoverability-validator.test.ts` | 17/17 |
| `tests/unit/discoverability-seam.test.ts` | 5/5 |
| `tests/unit/discoverability-generate.test.ts` | 4/4 |
| Affected existing unit tests (plan topology, schema generator, site assembler, stage manifest, redesign authority and assembly, SEO metadata, mandatory-stage stop, build-contract release, Vercel deploy, release receipt, integrity receipt, blind judge) | all pass (13, 6, 11, 8, 25, 9, 14, 3, 6, 6, 12, 15, 13) |
| `tests/integration/local/redesign-blueprint-v2-seam.test.ts`, `site-factory-local-proof.test.ts` | 4/4, 1/1 |
| `tests/integration/local/wb-factory-08-preview.test.ts` | 3 pass, 6 fail: environment defect, see below |
| `npm run typecheck` (tsc), Biome on every changed file | pass |
| `alignment:boundaries`, `llm:wiring`, `evidence:schemas`, `evidence:contract-parity`, `blueprint:v1-eradication`, `stages:manifest:check`, `normalize-spec:check`, `site:validate` | all exit 0 |

## Gates and failures

- `wb-factory-08-preview`: each failure is `RENDERED_SITE_VALIDATION_FAILED: browserType.launch: Executable doesn't exist at /opt/pw-browsers/chromium_headless_shell-1255/...`. That is blocker B2 (the pinned Playwright expects Chromium 1255; this container has 1243). Rendered validation runs before the discoverability gate, so the gate is not reached. Classified as an environment defect; CI is the authority.
- `wb-1-mandatory-stage-stop` failed once with `Could not locate the bindings file` because dependencies were installed with `--ignore-scripts`. After `npm rebuild better-sqlite3` it passed 3/3. Environment defect of this session only.

## NOT RUN

- Full test suite: NOT RUN (refused in chat by the execution gate); CI is the authority.
- A real `astro build` of a factory site with the new `robots.txt` and `@astrojs/sitemap` filter: NOT RUN (no network install of the generated site's dependencies here). The filter's URL format follows the Astro documentation for the `directory` build format.
- `npm run e2e:replay:qap`: NOT RUN. It is a local-proof run, which has no gate; it needs Chromium 1255 (B2).
- URL-mode validation against a live deployment: NOT RUN by design (no live DNS here). URL mode is covered against a local server.

## Follow-up

- Lane 2 (SEO-Bot) consumes `contracts/discoverability_check_contract.json`.
- Concept D: add Organization and WebSite JSON-LD before it can pass the obligation. That is a Concept D change and outside this lane.

## Addendum: CI review remediation (same day)

The first CI run on PR #401 found the following, all fixed on the lane branch:

- **Stage manifest stale.** Gate 5, `validate` and Analyze (central Core) failed `stage-version-manifest` tests 108 and 115. Cause: the `parseRobots` refactor changed the gate's fingerprint after the manifest was recorded. Fixed: the manifest is re-recorded.
- **SonarCloud** (Security C, Reliability D on new code):
  - The CLI path arguments are now confined to the working directory.
  - `sort()` calls take a comparator, and `reduce` no longer receives a function reference directly.
  - HTML, robots and sitemap scanning no longer use regular expressions that can backtrack.
- **CodeQL:**
  - The `directorySource` path guard is simplified.
  - The generated sitemap filter literal escapes `<`, `>`, U+2028 and U+2029.
  - The test tree digest no longer stats a file before reading it.
- **Codex P2 findings:**
  - A malformed sitemap now fails `sitemap.present`: an unclosed element, more than one `<loc>` in an entry, or the wrong namespace.
  - JSON-LD inside an HTML comment or a `<template>` no longer counts.
  - The gate stage is now 1.1.0. `tests/unit/discoverability-validator.test.ts` is now 19/19.

The Concept D receipts were re-run after these changes, and every row is identical: same check, subject, status and detail.
