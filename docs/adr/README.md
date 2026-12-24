# Architecture Decision Records (ADRs)

This directory is the **single canonical location** for Website-Bot Architecture
Decision Records. Do not add numbered ADRs under `docs/architecture/`, SEO-Bot's
`adr/` series, or any other path.

These decisions remain authoritative until superseded by a numbered ADR.

## Index

| ADR | Topic | Status | Date |
|-----|-------|--------|------|
| [ADR-0001](ADR-0001-explicit-build-modes.md) | Explicit Copy and Redesign-Improve Build Modes | accepted | 2026-08-14 |
| [ADR-0002](ADR-0002-seo-bot-build-time-boundary.md) | SEO-Bot Build-Time Intelligence Boundary; amended 2026-12-04: discoverability is a mandatory acceptance obligation | accepted | 2026-08-14 |
| [ADR-0003](ADR-0003-llm-capability-routing.md) | Capability-Based LLM Routing and Provider Isolation | accepted | 2026-08-14 |
| [ADR-0004](ADR-0004-competitive-pattern-harvest-and-blueprint-gate.md) | Competitive Pattern Harvest and Blueprint Gate | accepted | 2026-08-14 |
| [ADR-0005](ADR-0005-quality-delta-and-bounded-repair.md) | Quality Delta Gate and Bounded Repair | accepted | 2026-08-14 |
| [ADR-0006](ADR-0006-inngest-durable-pipeline-wrapper.md) | Inngest Durable Wrapper Around PipelineRunner | superseded by ADR-0022 | 2026-07-15 |
| [ADR-0007](ADR-0007-per-client-factory-topology.md) | Per-Client Factory Topology | accepted | 2026-08-14 |
| [ADR-0008](ADR-0008-platform-application-boundary.md) | Website factory systems are platform applications | accepted | 2026-07-22 |
| [ADR-0009](ADR-0009-infisical-secrets-plane.md) | Infisical is the Website-Bot secrets plane | accepted | 2026-08-11 |
| ADR-0010 | (SEO-Bot series) | — | — |
| ADR-0011 | (SEO-Bot series) | — | — |
| ADR-0012 | (SEO-Bot series) | — | — |
| ADR-0013 | (SEO-Bot series) | — | — |
| ADR-0014 | (SEO-Bot series) | — | — |
| [ADR-0015](ADR-0015-image-and-source-ingestion.md) | Image and Source-Ingestion Pipeline | accepted | 2026-08-14 |
| [ADR-0016](ADR-0016-release-evidence-spine.md) | Release Evidence Spine | accepted | 2026-07-20 |
| [ADR-0017](ADR-0017-generation-claims-require-llm-credentials.md) | LLM Credentials Required for Generation Claims, Not Launch | accepted | 2026-08-14 |
| [ADR-0018](ADR-0018-website-build-blueprint-v2-single-authority.md) | WebsiteBuildBlueprintV2 as the Single Blueprint Authority | accepted | 2026-09-01 |
| [ADR-0019](ADR-0019-retire-five-push-campaign-pack.md) | Retire the Five-Push Campaign Pack | accepted | 2026-09-02 |
| [ADR-0019](ADR-0019-client-design-reference-acquisition-and-run-bound-intelligence-persistence.md) | Client Design Reference Acquisition, Run-Bound Intelligence Persistence, and Rendered-Site Validation | accepted | 2026-09-03 |
| [ADR-0020](ADR-0020-direct-deepseek-llm-provider.md) | Direct DeepSeek LLM Provider (LLM-Router Retired From the Execution Path) | accepted | 2026-11-06 |
| [ADR-0021](ADR-0021-llm-judge-enforcement-and-critique-reports.md) | LLM Judge Enforcement Setting and Critique Reports | accepted | 2026-11-29 |
| [ADR-0022](ADR-0022-retire-inngest-launcher.md) | Retire the Inngest Launcher | accepted | 2026-11-29 |
| [ADR-0023](ADR-0023-generated-presentation-in-trusted-shell.md) | Generated Presentation Inside a Trusted Shell | accepted | 2026-12-04 |
| [ADR-0024](ADR-0024-compiler-only-website-realization.md) | Compiler-Only Website Realization; supersedes ADR-0023's direct-generation provisions and ADR-0007 Decisions 1, 3, 4 and 6 in part | accepted | 2026-12-08 |
| [ADR-0025](ADR-0025-performance-budgets-advisory-then-blocking.md) | Performance Budgets, Advisory Then Blocking | accepted | 2026-12-21 |
| [ADR-0026](ADR-0026-analytics-script-origin.md) | A PostHog Cloud Site May Load From the Region's Assets Origin; amends ADR-0023 §1 on the analytics origins only | accepted | 2026-12-23 |
| [ADR-0027](ADR-0027-presentation-authored-within-the-run.md) | A Run Authors Its Presentation From Its Own Content, With One Correction; extends ADR-0024, clarifies ADR-0020 clause 5 | accepted | 2026-12-24 |
| [ADR-0028](ADR-0028-design-decided-by-blind-preference.md) | Competing Designs, Decided By Blind Preference; amends ADR-0021 (a client with no site is held to a benchmark), extends ADR-0024 and ADR-0027 | accepted | 2026-12-24 |

> **Number collision — needs a human decision.** Two accepted ADRs both
> self-title `ADR-0019`. The second was absent from this index entirely, so it
> is listed here rather than left undiscoverable, but listing it does not
> resolve the clash: a bare citation of "ADR-0019" is ambiguous, and the next
> author reading this table will assign ADR-0020 and bake the collision in.
> Renumbering is an ADR decision, not a pointer fix — whichever document is
> renumbered, its inbound references move with it.

ADR-0001–ADR-0005 are the `redesign-improve/v1` pack (accepted 2026-08-14).
ADR-0006–0007 and ADR-0015–0017 were extracted from archived sources under [`docs/archive/`](../archive/README.md).
ADR-0008 and ADR-0009 are platform/infrastructure decisions. Numbers 0010–0014 are the SEO-Bot series in that repository.

## Canonical artifact ownership

| Artifact | Owner |
|----------|-------|
| BaselineSiteProfile | Website-Bot |
| CompetitiveLandscape | SEO-Bot |
| PatternPortfolio | Website-Bot |
| WebsiteBuildBlueprint | Website-Bot |
| SEOContentBlueprint | SEO-Bot |
| PageContentContract | Website-Bot (deterministic compiler) |
| StructuredContentPackage | SEO-Bot |
| QualityDeltaReport | Website-Bot |

No artifact has joint mutable ownership.

## Architecture lock summary

- **Mode selection:** explicit (`COPY` \| `REDESIGN_IMPROVE`); a source crawl never infers `COPY`.
- **Redesign source role:** business truth = true, baseline = true, design authority = false, copy authority = false.
- **SEO authority:** SEO-Bot. **Site mutation authority:** Website-Bot.
- **Competitive rank authority:** SEO-Bot / CompetitiveLandscape (deterministic SERP).
- **Pattern authority:** Website-Bot / PatternPortfolio.
- **Design authority:** Website-Bot / WebsiteBuildBlueprint.
- **Content/SEO authority:** SEO-Bot / SEOContentBlueprint.
- **Page merge authority:** Website-Bot / PageContentContract (deterministic).
- **LLM provider selection:** forbidden in stages; router policy is authoritative.
- **Direct provider calls:** forbidden. **Redesign direct Website-Bot copy generation:** forbidden.
- **Raw competitor expression reuse:** forbidden.
- **Blueprint before generation:** required. **Quality delta before release:** required. **Bounded repair default:** 1.
- **Platform boundary:** Website-Bot and SEO-Bot are platform applications, not L9 runtime nodes (ADR-0008).
- **Secrets plane:** Infisical for runtime hydration; AWS Secrets Manager is agent bootstrap only (ADR-0009).
- **Build launch and durability:** builds start through `make website` / `run-pipeline`; durability is stage checkpoints and `--resume`; the Inngest wrapper is retired (ADR-0022, superseding ADR-0006).
- **Factory topology:** one client repo is site SoT; deploy materialized source, not `dist/`; dir-per-route pages (ADR-0007).
- **Images:** optional `DomainSpec.assets`; image evidence outside the mandatory release chain (ADR-0015).
- **Evidence spine:** `EvidenceStore` is authoritative; emitter does not repair missing proof (ADR-0016).
- **LLM credentials:** required for generation claims, not for launch (ADR-0017).
- **Blueprint authority:** exactly one active contract — `WebsiteBuildBlueprintV2`.
  V1 is superseded and removed. `ClientVision` and `DesignReferenceIntelligence`
  are first-party design authorities; observed palettes are non-authoritative
  under `REDESIGN_IMPROVE` (ADR-0018).
- **Program sequencing:** the `website-bot-five-push-v1` campaign pack is retired;
  redesign program planning starts from the ADR-0018 authority map and Campaign 7
  state. The verifier is never the implementer (ADR-0019).
- **Website realization:** semantic compiler only. AI authors schema-constrained
  semantics, never site code; no second compiler, preset catalogue or silent legacy
  fallback (ADR-0024, superseding ADR-0023's direct-generation provisions).

## Related design docs (not ADRs)

Design notes that are not numbered decisions stay under
[`docs/architecture/`](../architecture/) (for example
`learning-plane.v1.design.md`).

## Cross-repo

The SEO-Bot side of the redesign-improve architecture is recorded in the SEO-Bot
`adr/` series (ADR-0010–ADR-0014). Both packs share the
`l9.website-intelligence/v1` protocol envelope and
`contracts/WEBSITE_INTELLIGENCE_LOCK.json`, and both vendor the identical
`bot-interop` source, mechanically proven by
`scripts/validate-interop-parity.mjs` against
`contracts/BOT_INTEROP_PARITY.json` (WBV2-014).
