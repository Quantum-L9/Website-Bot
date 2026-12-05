# Campaign 10: production fundamentals (Website-Bot)

| Field | Content |
|---|---|
| Lane | `c10-production-fundamentals-wb` (CTO ASSIGN, builder) |
| Base | `origin/main` `96eaea7` (PR #401 merged) |
| Scope | `src/discoverability/`, `contracts/discoverability_check_contract.json`, `src/ingestion/UrlPolicy.ts`, `src/pipeline/FactoryExecutionPlan.ts`, `src/stages/HandoffEmitterStage.ts` (bot-interop handoff types only via CTO-QUESTION), `src/stages/SchemaGeneratorStage.ts`, `scripts/preflight-website.ts`, `scripts/acceptance/`, tests, `docs/campaigns/campaign-10/`, `config/stage-version-manifest.json` |
| Hold | No paid calls, no deploy, no live origin requests in tests |

## Acceptance criteria (verbatim from the CTO assignment)

- **P-1:** shared contract 1.2.0 adds transport checks evaluated in URL mode:
  - certificate trusted, hostname-matched and not expired;
  - http to https with a 301 or 308, at most 2 hops;
  - the non-canonical host (apex or www) redirecting 301 or 308 to the canonical one;
  - no mixed content;
  - HSTS recorded.

  Check ids must match SEO-Bot #213's proposal; the CTO relays them when lane 2 posts them. Until then, raise a CTO-QUESTION with proposed ids. A built-directory run reports transport checks as NOT_RUN, never PASS.
- **P-2:** the discoverability gate also runs in local-proof mode, on the built `dist/`, failing closed. Today local-proof is ungated (gap D-2).
- **P-3, the handoff carrying the discoverability site spec (D-7):** Website-Bot's handoff to SEO-Bot carries the site spec SEO-Bot's verifier needs (origin, aliases, pages and their classes, organization, website). Then onboarding needs no hand-written client config. This needs a bot-interop handoff field. Raise a CTO-QUESTION with the exact shape first, because SEO-Bot's register side changes in step.
- **P-4, publish target and research-enabled path (D-1, F-007, F-011):** a fresh spec can enter publish-proof and end-to-end with research enabled, through the existing deploy and provision configuration.
  - The target is an isolated preview: never a production alias, never the QAP production project, and no source-site ingestion of the live QAP site.
  - Preflight reports exactly what is missing.
  - `scripts/acceptance/live-local-proof` must no longer be the only path; do not disable research to get green.
  - A new build ID and isolated directories on every run.
- **P-5, IPv6 guard parity:** `UrlPolicy` also refuses IPv4-compatible `::/96`, NAT64 `64:ff9b::/96` and site-local `fec0::/10`, matching SEO-Bot's guard. Add tests.
- **P-6:** remove or ground the ungrounded COPY FAQ LLM call in `SchemaGeneratorStage`, so FAQ schema comes only from accepted content. Include failing-before evidence.
- Nothing QAP-specific is in product code. Native tsc, Biome and targeted tests pass.

## Evidence

`docs/evidence/campaign-10/<date>-production-fundamentals/`.

## Amendments (CTO DIRECTIVE and CTO ANSWER, 2026-12-04/05)

- **P-1 ids:** exactly SEO-Bot #213's `TRANSPORT_CHECK_IDS` (SEO-Bot main `51ef2c1`). `transport.certificate_expiry` and `transport.certificate_changed` are in the contract with mode `surveillance`; Website-Bot reports them `NOT_RUN` (`surveillance_only`) and they never fail the gate. `transport.hsts` is record-only in 1.2.0. Out-of-mode rule confirmed: built-directory runs report URL-only transport checks `NOT_RUN` (`not_applicable_offline`), which do not fail the gate. URL-mode runs must pass every non-surveillance transport check. Production acceptance is a URL-mode run against the production host itself.
- **P-3 approved:** an optional additive `discoverability_site_spec` field on the handoff, bot-interop 1.9.0. Its shape is exactly SEO-Bot's `l9.discoverability-site-spec/v1`, filled from `siteSpecFromDomainSpec`.
- **P-4 approved,** widened to `src/preflight/`. The publish target is a separate preview Vercel project, never a production project, alias or custom domain. Configuration comes from the spec's deploy or provision block and the environment, with no hard-coded project id. Source-site ingestion is disabled. Every run gets a new build ID and isolated directories. No deploy is executed in this lane.
- **P-7, build economics headers (added):** every build-intelligence call to SEO-Bot carries the spend ceiling, equal to the per-leg reserve `SpendLedger.reserve.seo_bot` that `beforeSeoBotLeg` admits. The header names come from one constant table and follow SEO-Bot #214's `docs/campaign-10/BUILD_ECONOMICS_SPEC.md`. Paths widened to `src/intelligence/SeoBuildIntelligenceHttpClient.ts` and the three stages that construct it.
- **P-7 amended (CTO REMEDIATE #407):** a fixed one-call reserve sent on every leg would be refused by SEO-Bot mid-build, because SEO-Bot keeps the latest ceiling and enforces it on all spend recorded for the build id. Each leg is therefore reserved at SEO-Bot's published per-leg worst case (#214 @ `4d68b47`, mirrored in `config/seo-bot-spend-bounds.json` v2), and `beforeSeoBotLeg` admits that bound. `x-l9-build-ceiling-usd` is the CUMULATIVE admitted SEO-Bot allowance for the build: the sum of the admitted per-leg reserves so far, the current leg included, truncated to 4 decimal places and never decreasing. The ledger records SEO-Bot's `x-l9-build-spend` per leg, and the next leg's admission uses SEO-Bot's counted spend where it is known. Paths widened by the ruling to `config/seo-bot-spend-bounds.json`, `src/pipeline/SeoBotSpendBounds.ts`, `src/pipeline/SpendLedger.ts`, `src/pipeline/evidence/BuildEconomics.ts` and `docs/BUILD_ECONOMICS.md`.
- **P-5 amended (CTO REMEDIATE #407):** `UrlPolicy` also refuses IPv6 multicast `ff00::/8`, matching SEO-Bot's guard.
