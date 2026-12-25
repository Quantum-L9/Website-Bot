<!-- L9_META: layer=architecture, role=seo_boundary_adr, status=accepted, version=1.0.0 -->
# ADR-0002: SEO-Bot Build-Time Intelligence Boundary

## Status
Accepted.

## Date
2026-08-14

## Context
Redesign quality requires SERP intelligence and SEO-aware content without
duplicating SEO functionality inside Website-Bot or allowing SEO-Bot to become the
site mutation authority.

## Decision
SEO-Bot is the authoritative producer of:

- CompetitiveLandscape
- SEOContentBlueprint
- StructuredContentPackage

Website-Bot is the authoritative producer of:

- BaselineSiteProfile
- PatternPortfolio
- WebsiteBuildBlueprint
- PageContentContract
- QualityDeltaReport

Website-Bot owns final site mutation, component assembly, source-tree changes,
builds, quality gates, and deployment.

SEO-Bot may research, reason, generate content artifacts, validate SEO content, and
monitor post-launch outcomes. It may **not** modify Website-Bot's generated source
tree as part of the redesign transaction.

No artifact has joint mutable ownership.

### Build-Time Flow

```
SEO-Bot
CompetitiveLandscape
        │
        ▼
Website-Bot
PatternPortfolio
WebsiteBuildBlueprint
        │
        ├──────────────► SEO-Bot
        │                SEOContentBlueprint
        │                       │
        ▼                       │
PageContentContract ◄───────────┘
        │
        ▼
SEO-Bot
StructuredContentPackage
        │
        ▼
Website-Bot
assemble → build → validate → deploy
```

## Consequences
- Website-Bot does not implement independent SERP ranking logic.
- Website-Bot does not generate final page/body SEO copy in `REDESIGN_IMPROVE`.
- SEO-Bot does not choose layouts or mutate Astro/site source.

## Validation / Evidence
- Cross-repo contract tests validate artifact schema versions and hashes.
- Website-Bot fails closed when SEO artifacts required by redesign mode are absent
  or invalid.

## Related Artifacts
- `@quantum-l9/bot-interop` `l9.website-intelligence/v1`
- `src/intelligence/SeoBuildIntelligencePort.ts`
- `src/intelligence/compile-page-content-contract.ts`
- `contracts/WEBSITE_INTELLIGENCE_LOCK.json`
- SEO-Bot ADR-0010 (Build-Time Website Intelligence Interface)

## Amendment (2026-12-04, Campaign 10): discoverability is a mandatory acceptance obligation

### Context
Concept D shipped to Vercel production with no canonical links, no `robots.txt` and no sitemap while every existing check passed (Website-Bot PR #400). The checks tested whether source files existed, not what the built and served site said to a crawler, and a static upload bypassed the factory entirely.

### Decision
- Discoverability is a product acceptance obligation of every public production website Website-Bot publishes, not a per-client option. A site that fails it is not published.
- The criteria live in one machine-readable contract, `contracts/discoverability_check_contract.json` (`l9.discoverability-check-contract/v1`), owned by Website-Bot. SEO-Bot reads it as data and copies neither the logic nor the thresholds.
- Enforcement is in the trusted publishing layer, outside generated creative code. `DiscoverabilityGateStage` is a mandatory stage of `publish-proof` and `end-to-end`, placed after rendered validation and before the first stage that leaves the process. Any `FAIL` or `NOT_RUN` is `DISCOVERABILITY_FAILED`.
- The validator is observational (`src/discoverability/validate.ts`). It judges built or served bytes: the no-JavaScript HTML, HTTP status and headers, `robots.txt` and the sitemaps it names. The same checks run against a built directory and a deployed base URL. `scripts/discoverability.ts verify` covers publish paths outside the pipeline.
- The publishing layer, not generated code, owns `robots.txt` and the sitemap's page set (`src/discoverability/generate.ts`), derived from the site spec.
- After deployment, SEO-Bot owns continued verification, search-engine submission, and ranking and AI-citation monitoring (Campaign 10 lane 2). This keeps the boundary above: Website-Bot gates what it publishes, and SEO-Bot observes what is live.

### Consequences
- A new publishing stage or deployment call that does not follow the gate fails `tests/unit/discoverability-seam.test.ts`.
- Both schema authorities emit a `WebSite` node, and JSON-LD identity facts must match the site spec.
- Who the business is and where has one owner for both schema authorities, `src/realization/businessEntities.ts` (2026-12-24). The business is one `Organization` with one `@id`. A `LocalBusiness` is one declared office (`geography.physical_locations`), described only on a page whose own copy names its city and state; an office no page shows is treated as undisclosed. It is what that page's `WebPage` is `about`, so the site's identity facts stay the same on every page, as the discoverability contract requires. A state, a market city or a service area is never an office, and a `remote_first` or `national` client has no `LocalBusiness`. Territories go on the `Service`'s `areaServed`. The geography comes from `clientGeographyFromSpec`, never from the raw fields. No street, postal code, coordinates or hours are stated: no field declares them.
- Spec: `docs/campaigns/campaign-10/DISCOVERABILITY_SPEC.md`.
