# MC-A318: compiler-native QAP, end to end, $0

| Field | Value |
|---|---|
| Run | build `qap-replay`, release receipt `receipt_d469a9c70577e0c1deb46e9473b3244b`, 2026-12-15 21:01 UTC, WB-1 (swarm child) |
| Purpose | CTO directive MC-A318 (Founder ruling FD-11). Run the real pipeline end to end with recorded providers and the real compiler: compile → build → render → test → analyze → repair → recompile, through existing machinery only |
| Revisions | Website-Bot lane `agent/wb-1/c11-reactivation` @ `53c20af9` (base main `6bfb141b`); the lint fix follows as a separate commit. Compiler `Quantum-L9/l9-semantic-compiler-engine` @ `9294e4ef50621e922fb3d68335c1f9d36a004a0a` (v0.19.0, executable digest `sha256:0ab8c712d4e969850e7ffaa52f5ba0b48851a3f53a9af83367e24a0139056f6f`, VERIFIED by `scripts/c11/install-semantic-compiler.sh`, installed outside the repository) |
| Mode and input | `local-proof --redesign`. Spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`. Compile request built per run from `semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml`. Recorded providers: SEO-Bot replay server and DeepSeek replay preload. `SITE_BUILD_ISOLATION=host` (gap G-04) |
| Result | **completed**. Every stage passed through `release-receipt`. The receipt status is `partial` because three gates are unmet: `github_publication` and `vercel_deployment` (both prohibited here) and `lead_capture` (D6 below) |
| Measurements | One compile-to-receipt run takes 45–53 s. The three (m2) witnesses take 2 m 29 s. Provider requests: 25 DeepSeek, all served from recordings, **0 live**. SEO-Bot: 16 recorded calls. Ledger: $0.0132 Website-Bot (provider-reported cost of the recorded replies) and $0.110616 SEO-Bot (hand-authored fixture `05-provider-attempts.json`). **Live spend: $0** |

## 1. Compiled artifact

| Item | Value |
|---|---|
| Archive | `artifact/qap-compiled-site.tar.gz`, sha256 `6a337b1761513d439352c4eff850da7449044a89058d16b1c6f5fc93890db38d`. It holds the realized `src`, `public`, `dist`, `package.json` and `.l9`, with no `node_modules` |
| Compiler output digest | `sha256:37d287dfc60d2091cfd10fb8a7be39e7923b0b3dc653459c6e82470174d31e6c` (tree `sha256:6c57151d2e8647e7de4f016cdef9da08ae39521c4a0e137d0805d58e91a61ee1`) |
| Run request digest | `sha256:65bee164b2bce2c4bf64c165aaf1bc747c62b8bd1735033a5990845cd886ff34` |
| Source / dist digest | `d416cca5341b652c6dc474ac579ecc3aa42bb0870acc8f85e3cae792fc7e868c` / `5a31e7d47691fdb12fbbf4f6f94159d9f613fbc9f21311b7163d758e4ed1aceb` |
| Reproducibility | Two clean-root runs gave identical digests for all five fields above. A run SIGKILLed after compiler-realization resumed with that stage reused byte-identically and no second blueprint or content request. Witnesses: `(m2) reproducibility…` and `(m2) resume…` in `tests/e2e-replay/qap-replay.test.ts`, run by `make repo-c11-m2` |

## 2. Rendered screenshots

- `screenshots/after/`: the final artifact, all five routes, desktop 1440×900 and mobile 390×844 fold.
- `screenshots/before/`: the same views before the repair.
- The committed W6 and M1 harness renders on the regenerated tree are in
  `docs/campaigns/campaign-11-sce-gdr-02/evidence/sce-gdr-02-quantumaipartners_com.v1/screenshots/` and
  `docs/campaigns/campaign-11-sce-gdr-02/authoring/m1/screenshots/`.

## 3. Validation evidence

| Check | Command or stage | Result |
|---|---|---|
| Build | pipeline `site-build` (`astro check` and build, host isolation) | PASS, 5 routes. `receipts/compiler/build-proof.json` |
| Rendered-site validation | pipeline stage | PASS, 10 of 10 renders. `receipts/validation/rendered-site-validation.json` |
| Site quality | pipeline `site-quality-check` | PASS, 5 pages, 0 fail, 0 warn. `receipts/validation/site-quality-report.json` |
| Discoverability / SEO | pipeline discoverability gate | PASS, 50 pass, 0 fail, 7 not run (live checks, out of mode). `receipts/validation/discoverability-report.json` |
| Visual QA | pipeline visual QA (recorded judge) | PASS. `receipts/validation/visual-qa-report.json` |
| Accessibility | axe WCAG 2.0/2.1 A+AA, review capture | 0 violations on all 5 routes, desktop and mobile. `receipts/validation/review-capture-after.json`. Concept D reference: 23 color-contrast nodes (`review-capture-concept-d.json`) |
| Lab performance | headless Chromium, review capture | LCP 36–1584 ms, CLS 0, 0 console errors, 0 off-origin requests, 0 horizontal overflow, 0 running animations under reduced motion |
| Lint | `biome check src scripts tests astro_template config contracts schemas examples validation packages/bot-interop` (Repo.mk) | 0 errors. One import-order error in this lane's own edit was found and fixed |
| Type check | `make check` | PASS |
| Unit and local integration | `make test` | 1952 tests, 1921 pass, **0 fail**, 13 skipped, 18 todo (main `6bfb141`: 3 fail) |
| PR selection | `make test-fast` | 0 fail |
| Compiler-gated witnesses | C11 suite with `L9_SEMANTIC_COMPILER_ROOT` | 347 tests, 0 fail. W4, W8 and C11-L8-9 reproduce the regenerated committed trees |
| CI run ids | NOT RUN: this lane's PR is not yet published (overlap waiver pending, see the lane spec) | n/a |

## 4. Realization receipts

`receipts/compiler/realization-evidence.json`:
- status `succeeded`, compiler as above
- `receipt_identity` `l9.receipt-instance/baf9b5364080468bbb039f6bf286d0666232812af3992be613b8beba7f327bfa`
- `receipt_digest` `sha256:94fd679a6bb48c90e7bc1a567448bc6e8000a37df7d9f349ea0e588db1490efc`
- `compile_result_sha256` `sha256:1f6045f4e0c911a6dbd9b43d03d37542048238342e1cebc8cb811bcb2fa5af45`
- recorded 2026-12-15T21:01:19Z

The release receipt (`receipts/compiler/release-receipt.json`) correlates `realization_output_digest`
with source and dist, and records `all_required_identities_match: true`.

## Repair and recompile in this run

- **Analysis:** the review capture against Concept D found P3-01..P3-04. Those are shell-template defects
  that show on every client: a clipped logo wordmark, a horizon arc and centre beam through the copy, and
  overlay labels on the copy.
- **Repair:** `templates/sce-gdr-02/src/styles/global.css.template`, with the stylesheet re-pinned in the
  v1 and v2 compile requests.
- **Recompile:**
  - The committed v1 and v2 realizations were regenerated through the compiler
    (`docs/sce-gdr-01/GDR-E4.spec.md` recipe). Only `src/styles/global.css` changed.
  - W6 and M1 evidence was re-run with their documented producers.
  - The QAP pipeline was run again from clean roots.
- No HTML, Astro, CSS or JS output was edited by hand.

## 5. Unresolved defects

| # | Stage | Cause | Owner | Disposition |
|---|---|---|---|---|
| D1 | presentation semantics (compile request input) | `/crm-transformation` reuses the home connect/enrich/activate/close diagram, so the relationships route has no figure of its own (P3-05) | presentation spec | CTO-QUESTION P3-05 |
| D2 | presentation semantics / templates | `/revops` illustrations are minimal pills (P3-06) | presentation spec, templates | founder packet (paid assets optional) |
| D3 | compiler-realization (trusted shell) | No `@font-face`; Inter, Space Grotesk and Source Serif 4 fall back to visitor fonts (P3-07, M5-WIT-G10) | L3 shell templates | routed |
| D4 | compiler-realization (trusted shell) | No CSP header or meta on the compiler path (P3-08, M5-WIT-G05) | L3 shell + L6 seam | routed |
| D5 | compile request | No per-route JSON-LD (FAQPage, Service); only site-wide Organization and WebSite (P3-09, M5-WIT-G06) | L6 seam + SEO-Bot | routed |
| D6 | release-receipt | `lead_capture` gate unmet: no lead form or verified action is realized, and contact is email-only (P3-10, M5-WIT-G04) | L3 shell + L6 seam | routed |
| D7 | templates (nav binding) | `/` is labelled with the site name in dock and footer; the mobile dock truncates the active label (P3-11) | templates / DomainSpec label | open, this lane |
| D8 | templates (rhythm) | ~300–400 px empty gaps between sections (P3-12) | templates | open, this lane |
| D9 | presentation semantics | Primary CTA above the lede on the `/crm-transformation` and `/revops` heroes (P3-13) | presentation spec | routed |
| D10 | site-build | Compiled astro 7.4.14 exceeds the sandbox image's 5.16.9, so builds run only under host isolation (G-04, D-20) | sandbox image owner | routed |
| D11 | templates | `/crm-transformation` overlay diagram: labels are gone, but faint edges still run behind the copy (P3-03 residual) | templates + presentation layout choice | routed with D1 |
| D12 | interop contract | Website-Bot main's WBV2-014 parity manifest is stale (#442), and SEO-Bot main lags four shared files. Regenerating needs re-recorded SEO-Bot fixtures (MC-A293) | Website-Bot + SEO-Bot #215 | blocked on SB-1 port |
| D13 | SEO-Bot structured content | `/revops` "pipeline advancement" rejected after a repair that contains the phrase (SB-1 replay); accepted in Website-Bot's recording | SEO-Bot | SB-DEFECT routed |
| D14 | readiness ladder | structural CI, replay quality gate, live canary, blind judge and operator deploy approval: NOT_RUN in a local build | CI / founder | by design |
