# Campaign 10 F-008: route-local FAQ structured data (2026-12-04)

**Result: completed.** Each redesign route that renders an FAQ now carries its own FAQPage, built from the complete pairs it shows. The site-quality gate fails a required FAQ that renders no complete pair, and fails any FAQPage that differs from the page's visible pairs or appears on a page that shows none.

| Field | Content |
|---|---|
| Run | `20261204-faq-route-local`, Campaign 10 lane `c10-faq-route-local` (CTO ASSIGN, builder) |
| Base | PR #401 head `7283844` (this PR is stacked on #401) |
| Spec | [`docs/campaigns/campaign-10/FAQ_ROUTE_LOCAL_SPEC.md`](../../../campaigns/campaign-10/FAQ_ROUTE_LOCAL_SPEC.md), committed first (`1eff82f`) |
| Input | Operator repair pack `01-website-bot-route-faq.patch` (sha256 `60285b663a549e77…`, branch `claude-code-web/vibrant-brown-9m0qjq` at `63376e7`). Every anchor was re-verified at `7283844` and `git apply --check` was clean. The patch was reviewed and applied as two parts, tests first and then product. |
| Mode | Local only. No provider, no deploy, no spend |

## Fresh-spec pre-step (QAP V2 `domain-spec.yaml` from the pack)

| Check | Result |
|---|---|
| `validateDomainSpec` local-proof | PASS |
| `validateDomainSpec` publish-proof | PASS |
| `validateDomainSpec` end-to-end | PASS |
| `npm run website -- --mode=end-to-end --preflight-only` | FAIL (exit 1). Six environment items: `DEEPSEEK_API_KEY` unset; `SEO_BOT_URL` unset; `publish.target` (the spec has no deploy block or provision config); `GITHUB_SITE_TOKEN` unset; `VERCEL_TOKEN` unset; `vercel.project` (no project id or deploy hook). WARN: memory token, `GEMINI_API_KEY` |

Receipts: [`receipts/qapv2-validate.txt`](receipts/qapv2-validate.txt) and [`receipts/qapv2-preflight.txt`](receipts/qapv2-preflight.txt).

## Criteria

| # | Criterion | Where |
|---|---|---|
| 1 | One route-scoped FAQPage per rendering route, from complete pairs only (the `Faq.astro` filter); no site aggregate | `RedesignSchemaSerializerStage` 1.3.0 emits `FAQPage:<route>` and drops stale `FAQPage` / `FAQPage:*` keys before rebuilding |
| 2 | Assembly places each FAQPage on its own route; refuses an unscoped redesign FAQPage and unknown routes; COPY placement kept | `SiteAssemblerStage` 3.18.0. Tests: the two refusal tests in `wb-glue-01-redesign-assembly`, and "COPY assembly keeps placing the unscoped FAQPage on the FAQ route" in `site-assembler` |
| 3 | A missing or empty required FAQ section fails before publication in the existing gate | `required-faq-missing` (fail) in `src/validation/site-quality/checks.ts`. Required routes are the routes the accepted blueprint gives an FAQ-renderer section (`faqRenderingRoutes`). The check is passed in by `SiteQualityCheckStage` 1.9.0, which runs before every publishing stage |
| 4 | Rendered DOM against JSON-LD, exact match; fails on mismatch or cross-route leakage | `faq-jsonld-mismatch`. The extractor reads the pairs `Faq.astro` renders (`.faq__item`) and every `application/ld+json` block. The match is ordered, pair by pair, with whitespace collapsed. A FAQPage on a page with no visible FAQ, two FAQPage nodes on one page, and unparseable JSON-LD all fail |
| 5 | Regression tests | See below |
| 6 | Stage versions and manifest; tsc, Biome, targeted tests | Serializer 1.2.0 → 1.3.0, assembler 3.16.0 → 3.18.0, site-quality-check 1.7.0 → 1.9.0. `npm run stages:manifest` wrote the update and `scripts/stage-version-manifest.ts` reports PASS. `domain-spec-loader` and `rendered-site-validation` are recorded output-unchanged: they import only `wordCount` and `sectionShowsBoundImage`, which this change does not touch. `npm run typecheck` and Biome on every changed file pass |
| 7 | Nothing QAP-specific in product code | Product code names no client. QAP appears only in this evidence and in the pre-step receipts |

## Failing before, passing after

| Test | Before (`f528463`: tests on the aggregate serializer) | After (`e28203a`) |
|---|---|---|
| `wb-glue-01-redesign-assembly`: redesign FAQ schema is route-local and matches the visible complete pairs | FAIL | pass |
| `wb2a-slot-assignment`: FAQPage is emitted for a route whose FAQ section renders the answers | FAIL (expects `FAQPage:/`) | pass |
| `wb2a-slot-assignment`: FAQPage is not emitted for FAQs on a route with no FAQ section | FAIL (a stale scoped key survived) | pass |
| `faq-route-local-fidelity`: a required FAQ section that renders no complete pair fails | new | pass |
| `faq-route-local-fidelity`: a seeded mismatch between the DOM and the JSON-LD fails (also: extra pair, missing pair, order) | new | pass |
| `faq-route-local-fidelity`: rendered, in Chromium: the extractor reads Faq.astro pairs and JSON-LD; leakage and mismatch fail | new | pass |
| `integration/local/faq-route-local-build`: real `astro build` of a two-route redesign. The clean build has no FAQ findings; an incomplete pair is not rendered; a seeded JSON-LD edit is caught on `/services/drains` | new | pass |

Receipts:
- [`receipts/failing-before.tap`](receipts/failing-before.tap): 3 `not ok`.
- [`receipts/passing-after.tap`](receipts/passing-after.tap): 200/200, 18 files, including the auditor's `discoverability-audit-401`, unchanged.
- [`receipts/build-proof.tap`](receipts/build-proof.tap): 1/1.

The full suite was NOT RUN in chat (gate). CI is the authority.

## Decisions recorded

- **A visible FAQ with no FAQPage is not a finding.** `schema_content_inputs.faq === false` lets a route opt out of the schema on purpose. Only a FAQPage that says something the page does not show fails.
- **COPY fidelity fails (CTO answer, superseding the first version of this PR).** See "COPY fidelity" below.
- **Enumeration tests extended, not weakened.** `wb2a-site-quality-rules` (the finding table must cover every check) gains the two new check ids. `site-quality-check-stage` (built-in limits without contract rules) gains the two FAQ option keys and asserts their COPY values.

## Review remediation

- **Codex P2: FAQ pairs hidden by an ancestor were counted as shown.** The original filter, `rendered()`, checked only the item's own style. The extractor now counts a pair only when its question and answer are each `visible()`: a `display:none` ancestor collapses them to an empty box. Regression: "rendered: FAQ pairs hidden by an ancestor are not shown, so a required FAQ fails". It fails on the previous extractor and passes after. `site-quality-check` is now 1.8.1.
- **SonarCloud: 7.4% duplication on new code.** The two-route FAQ fixture is shared as `drainFaqContext` in `tests/helpers/redesignAssemblyFixture.ts`.

## COPY fidelity (CTO answer)

The CTO ruled that FAQ and structured-data fidelity is a product obligation on every build path. COPY mismatches now fail.

- **Check.** `faq-jsonld-mismatch` is always a failure. The `faqSchemaFidelity` option, which let a caller downgrade it to a warning, is removed. `faqOptions` names no required FAQ route for COPY, because a COPY build plans none.
- **Source.** COPY's FAQPage comes from a separate schema call in `SchemaGeneratorStage`. The assembler (now 3.18.0) never places that FAQPage as produced. Each COPY route whose FAQ section renders complete pairs gets one FAQPage describing exactly those pairs, in render order. A site that renders no pair gets none. This was fixed in the assembler because it is within this lane. The upstream call is raised to the CTO as a question.

| Test | Before (`3dc50d2`) | After |
|---|---|---|
| `site-assembler`: COPY grounds FAQPage in the complete pairs the FAQ route renders | FAIL | pass |
| `site-assembler`: COPY drops a FAQPage when no route renders an FAQ pair (no leakage) | FAIL | pass |
| `faq-route-local-fidelity`: fidelity findings fail on every build path, COPY included | FAIL (`warn`) | pass |
| `site-quality-check-stage`: without contract quality_rules the checker keeps its built-in limits (restored to its original assertion) | FAIL | pass |
| `integration/local/faq-route-local-build`: built COPY pages carry FAQPage JSON-LD grounded in the visible FAQ; a mismatch fails | FAIL (an invented question on `/faq`, `warn`) | pass |

Receipts:
- [`receipts/copy-failing-before.tap`](receipts/copy-failing-before.tap): 5 `not ok`.
- [`receipts/passing-after.tap`](receipts/passing-after.tap): 202/202.
- [`receipts/build-proof.tap`](receipts/build-proof.tap): 2/2 real builds, REDESIGN and COPY.
- COPY integration suites `site-factory-local-proof`, `content-rule-producer-renderer-parity` and `des-1-headingless-sections`: 6/6.

## Independent audit (`134a430`, `tests/unit/faq-audit-405.test.ts`, sha256 `96efd70d…`, unchanged by the builder)

| Finding | Root cause | Fix |
|---|---|---|
| AUDIT-405-1 / 1b: COPY FAQPage mismatch and cross-route leakage must fail | Already fixed at `a91a9be` (CTO answer) | Passes |
| AUDIT-405-2: a COPY route that declares the `faq` component but renders no complete pair published | `faqOptions` named no required FAQ route for COPY | `SiteQualityCheckStage` 1.10.0: in COPY, every DomainSpec route declaring a `faq` component is a required FAQ route. That is the name the COPY renderer resolves to `Faq.astro`. |

Afterwards, the auditor file passes 3/3. The `site-quality-check-stage` and `faq-route-local-fidelity` tests pass, and the build proofs, `site-factory-local-proof` and `content-rule-producer-renderer-parity` pass 6/6.
