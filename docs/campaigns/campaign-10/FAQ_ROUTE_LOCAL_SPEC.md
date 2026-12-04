# Campaign 10 F-008: route-local FAQ structured data (Website-Bot)

| Field | Content |
|---|---|
| Lane | `c10-faq-route-local`, Website-Bot side of finding F-008 |
| Base | PR #401 head `7283844` (stacked) |
| Input | Operator repair pack `docs/campaigns/campaign-10/upstream-repair-pack/` on branch `claude-code-web/vibrant-brown-9m0qjq` at `63376e7`: HANDOFF.md §1 and row F-008, fresh-build-acceptance.md item 4, `01-website-bot-route-faq.patch` (anchors re-verified at `7283844`) |
| Hold | No paid provider, live LLM, image or DataForSEO call, no deploy, no submission |

## Problem

The redesign serializer aggregated every rendered route's FAQ pairs into one site-level `FAQPage`. Assembly then attached that node to a single route. As a result, the JSON-LD on a page could describe questions that page does not show, and could omit the questions it does show.

## Acceptance criteria (verbatim from the CTO assignment)

1. The redesign serializer emits one route-scoped FAQPage per route that actually renders an FAQ, from complete question/answer pairs only, using the same criterion as `Faq.astro`. There is no site-level aggregate.
2. Assembly places each FAQPage only on its own route. It refuses stale unscoped redesign FAQ schema and unknown route keys, and keeps the COPY-path placement behavior.
3. A required FAQ section that is missing or empty fails before publication, in the existing site-quality gate.
4. Rendered-DOM versus JSON-LD fidelity: a check compares the questions and answers visible on each built page with that page's FAQPage JSON-LD, exact match, and fails on any mismatch or cross-route leakage.
5. Regression tests:
   - the original aggregate behavior FAILS the route-local assertion (failing-before evidence);
   - a two-route assembly regression;
   - a missing required FAQ fails;
   - the DOM-versus-JSON-LD check catches a seeded mismatch.
6. Stage versions are bumped and `config/stage-version-manifest.json` is regenerated and validated with the repository's own tooling. Native tsc, Biome and targeted tests pass.
7. Nothing QAP-specific is in product code.

## Evidence

`docs/evidence/campaign-10/20261204-faq-route-local/`.

## Amendment (CTO ANSWER, 2026-12-04): COPY fidelity

FAQ and structured-data fidelity is a product obligation on every build path. In COPY builds, a mismatch between the rendered FAQ and its FAQPage JSON-LD, or a FAQPage describing questions the page does not render, fails; it does not warn. The COPY FAQPage comes from a separate schema call. It must be grounded where the fix stays within this lane's paths. Tests must show a COPY mismatch failing and a COPY match passing, with failing-before evidence.

In COPY, criterion 2's "keeps the COPY-path placement behavior" now means the grounded FAQPage is placed on the route that renders the FAQ.
