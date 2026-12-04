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

1. **Research context.** The competitive-landscape request carries `research_context` (`l9.research-context/v1`), approved by the CTO on 2026-12-04 as an optional additive field, typed `CompetitiveLandscapeResearchContext` in `@quantum-l9/bot-interop` 1.8.0. Until the 1.8.0 source is copied in, the type is mirrored internally in `src/intelligence/research-context.ts`. It is built from DomainSpec authority only:
   - `offers` (1..20): `business_facts.service_lines`. With no declared offer, no context is sent and nothing is invented.
   - `audience` (0..10): `business_facts.decision_makers` and `value_proposition.target_customer`.
   - `business_facts` (0..50): the verified facts as key/value strings.
   - `routes`: each route with a purpose, as `{ route_id: slug, purpose, label: title }`. SEO-Bot uses the label only to reject nav-label seeds.
   - `service_area_model`: `business_facts.service_area_model` when it is one of `local`, `regional`, `national` or `remote_first`. It is never inferred from the niche or vertical.
2. **Seeds.** `seed_queries` carries only operator-declared `seo_contract.target_keywords`, and may be empty. The route-title fallback is deleted. SEO-Bot derives queries from the research context.
3. **Own-domain exclusions.** `operator_exclusions` is built only from verified identity in the spec: the host of `seo_contract.site_url` and the host of `assets.sourceSite.url`, lower-cased, with scheme, port and path removed. A leading `www.` is also stripped, as a normalization of the same host and not an invented alias. The spec has no alias field today, so no alias is sent. Nothing is hardcoded.
4. **Wire mapping.** The HTTP adapter sends `operator_exclusions` (bare hosts, which SEO-Bot canonicalizes; omitted when empty; already on SEO-Bot's request as `z.array(z.string()).optional()`) and `research_context` when present. With neither declared seeds nor a research context, it refuses before any request with `COMPETITIVE_INTELLIGENCE_REQUIRED`.
5. **Donor guard.** Website-Bot does not trust exclusion alone. Its existing qualification and replacement path, `qualifiedDonorCandidates`, also skips the client's own domains, including `www.` and subdomains, so an own domain is never crawled, selected or chosen as a replacement. External competitors stay eligible. Qualification is not weakened: when too few external donors remain, the build fails with `COMPETITIVE_EVIDENCE_INCOMPLETE`. This is the same filter SEO-Bot's `exclusions` already drive, not a second selection algorithm. The stage is at version 1.5.0.

## Interface decision (CTO ANSWER, 2026-12-04)

- `operator_exclusions` already exists on SEO-Bot's competitive-landscape request (`src/api/build-intelligence.ts:192`, `competitive-landscape.ts:101`). No version change is needed.
- `research_authority` was not approved as named. The approved field is `research_context`, `l9.research-context/v1`, typed `CompetitiveLandscapeResearchContext` in bot-interop 1.8.0, an additive minor bump. The SEO-Bot research lane owns the 1.8.0 source. Website-Bot copies its package files byte-identically once published, and updates `BOT_INTEROP_PARITY.json` and `WEBSITE_INTELLIGENCE_LOCK.json` with the repository's own tooling. **This PR is not ready until that parity is in place.**
- gitleaks: one exact `.gitleaksignore` fingerprint for the fake fixture in commit `7b33154`. No wildcards, and no change to the gitleaks config.

## Tests

| Test | Proves |
|---|---|
| A recorded-fixture stage run without target keywords | No route-title or nav-label seed is sent, and `research_context` carries the spec authority (offers, audience, facts, route purposes with labels). |
| A recorded-fixture stage run with an own domain at rank 1 | The request carries the client's own domains, and an own domain cannot become a selected donor |
| An exclusion builder table | Only verified spec fields contribute; no QAP literal exists in product code |

All of these are in `tests/unit/c10-research-port.test.ts`. The recorded fixture is `fixtures/replay/seo-bot/03-competitive-landscape.json`, loaded unchanged. Only the spec, the stage's input, varies: the client's `site_url` is set to the domain the recorded SERP ranks first.

## Evidence

Failing before: the same test file run against `origin/main` `0e4b0a1`'s stage, port and adapter, in a `git archive` copy with only the new builder module and the test added. It gives 6 pass and 4 fail.

| Test | Result on `origin/main` |
|---|---|
| F-003, no title seeds | FAIL: `seed Home NC derives from nav label home` |
| F-006, the request carries own domains | FAIL: `operator_exclusions` is `undefined` |
| F-006, own domain at rank 1 | FAIL: no exclusions sent |
| F-006, replacement selection | FAIL: the own domain is admitted to the pool |

Passing after, on this branch:

| Check | Result |
|---|---|
| `tests/unit/c10-research-port.test.ts` | 10/10 |
| Affected group | 83/83: `seo-build-intelligence-port`, `wb-1-seo-bot-typed-errors`, `redesign-intelligence-artifacts`, `donor-acquisition`, `spec-only-redesign`, `seo-build-intelligence-preflight`, `redesign-integrity-receipt` and the new file |
| `tsc --noEmit` | clean |
| Biome | clean on the changed files; one warning predates this lane, `CompetitiveIntelligenceStage.ts` unused `ctx` |
| `stages:manifest:check` | PASS |

## Status of the wire

- Sent now: declared `seed_queries`, `operator_exclusions`, and `research_context` (internal mirror type).
- Pending: bot-interop 1.8.0 parity, which replaces the mirror with the package type.
- Unchanged: declared seeds keep the API's `{ query, intent }` shape with `intent: "commercial"`. Whether Website-Bot may omit intent is an open question to the CTO.
- Replay: the `fixtures/replay` and `fixtures/replay-qap` seals are untouched. The replay server matches landscape requests by path, and replay-qap sends no landscape request.
