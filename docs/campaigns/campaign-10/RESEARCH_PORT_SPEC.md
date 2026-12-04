# Campaign 10: research port spec (F-003, F-006, Website-Bot side)

**Status:** builder spec for lane `c10-research-wb`. Standing hold: no paid call, recorded fixtures only.

| Field | Content |
|---|---|
| Input | Upstream repair pack at branch `claude-code-web/vibrant-brown-9m0qjq`, commit `63376e7`, `docs/campaigns/campaign-10/upstream-repair-pack/`: `HANDOFF.md` rows F-003 and F-006; `fresh-build-acceptance.md` item 1 |
| Base | Website-Bot `origin/main` `0e4b0a1` |
| Scope | `src/stages/CompetitiveIntelligenceStage.ts`, `src/intelligence/SeoBuildIntelligencePort.ts`, `src/intelligence/SeoBuildIntelligenceHttpClient.ts`, matching tests and stage-version manifest entries, `docs/campaigns/campaign-10/` |

## Defect (FACT, `origin/main` `0e4b0a1`)

- `src/stages/CompetitiveIntelligenceStage.ts:395-403`: without `seo_contract.target_keywords`, the seed queries are `` `${route.title} ${geography.primary_state}` `` for the first ten routes. Those are navigation labels, not research.
- `src/intelligence/SeoBuildIntelligenceHttpClient.ts:754-763`: the HTTP adapter maps every seed to `{ query, intent: "commercial" }`, so Website-Bot assigns search intent itself.
- No request carries the client's own domains, so SEO-Bot's already-supported `operator_exclusions` is never used. An own domain ranking first can become a donor.

## Acceptance criteria (verbatim from the CTO ASSIGN)

- **F-003:** Website-Bot stops deriving research seeds from route titles or nav labels and stops assigning intent itself. It forwards the client authority SEO-Bot needs to derive queries: verified business facts, offers, audience, route purposes and geography, all already in the DomainSpec, through the existing build-intelligence request.
  - SEO-Bot owns query derivation. The SEO-Bot research lane may propose a bot-interop field. Raise a CTO-QUESTION naming the exact field and version you need, and wait for the CTO's interface decision before changing a public shape. You may code against an internal adapter interface meanwhile.
  - Test: with a recorded fixture, no route-title or nav-label seed is sent.
- **F-006:** forward the already-supported `operator_exclusions` from verified client identity only: the canonical domain, `site_url`, source and known aliases present in the spec or verified config. Invent nothing, and hardcode nothing for QAP.
  - Test: the request carries the client's own domains, and an own domain at rank 1 cannot become a donor in an end-to-end recorded run.
- Replay fixtures: if a request shape change breaks a recorded replay seal (for example seo-bot/03 in replay-qap), raise a CTO-QUESTION before re-recording. Never edit sealed fixtures by hand.
- Nothing QAP-specific is in product code. Native tsc, Biome and targeted tests pass.

## Website-Bot design (lane-local)

1. **Research authority, internal port field.** `CompetitiveLandscapeRequest` gains `research_authority`, built deterministically from the DomainSpec by one function:
   - `business_name`, `vertical`, `geography` (`states`, `primary_state`);
   - `business_facts`: the same `verifiedBusinessFactsFromSpec` output the SEO content blueprint request already sends;
   - `value_proposition` when present: `target_customer` is the audience, and `problem`, `outcome`, `mechanism` and `differentiators` are the offers;
   - `routes`: `{ slug, purpose }` for routes that state a purpose. Route titles and navigation labels are never included.
2. **Seeds.** `seed_queries` carries only operator-declared `seo_contract.target_keywords`, and may be empty. The route-title fallback is deleted. Website-Bot assigns no intent.
3. **Own-domain exclusions.** `operator_exclusions` is built only from verified identity in the spec: the host of `seo_contract.site_url` and the host of `assets.sourceSite.url`, lower-cased, with scheme, port and path removed. A leading `www.` is also stripped, as a normalization of the same host and not an invented alias. The spec has no alias field today, so no alias is sent. Nothing is hardcoded.
4. **Wire mapping.** The HTTP adapter maps the internal fields onto SEO-Bot's request only after the CTO's interface decision (see the open question). Until then, the public request shape is unchanged.
5. **Donor guard.** Website-Bot does not trust exclusion alone. `CompetitiveIntelligenceStage` refuses a landscape whose `selected_donors` contains an own domain, with `COMPETITIVE_INTELLIGENCE_REQUIRED`. This guard is a check on SEO-Bot's output, not a second donor-selection algorithm.

## Open interface question (CTO-QUESTION, raised 2026-12-04)

- The exact request shape and version of SEO-Bot's `operator_exclusions`. Website-Bot `packages/bot-interop` 1.7.0 defines only the response-side `exclusions[].reason: "operator_exclusion"`.
- Approval of `research_authority` (shape above) on the competitive-landscape request, and of `seed_queries` items without a Website-Bot-assigned intent, with the bot-interop version that carries them.

## Tests

| Test | Proves |
|---|---|
| A recorded-fixture stage run without target keywords | No route-title or nav-label seed is sent, no Website-Bot intent is assigned, and `research_authority` carries the spec authority |
| A recorded-fixture stage run with an own domain at rank 1 | The request carries the client's own domains, and an own domain cannot become a selected donor |
| An exclusion builder table | Only verified spec fields contribute; no QAP literal exists in product code |
