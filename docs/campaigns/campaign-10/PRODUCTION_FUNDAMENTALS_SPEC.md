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
