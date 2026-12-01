# Live local-proof: c9-live-4

| Field | Value |
|---|---|
| Run | `c9-live-4`, 2026-12-01 17:33 (UTC), CTO |
| Purpose | Campaign 9 live proof, live run 4 (first run after LIVE-F assignment 1, SEO-Bot #194 and #195) |
| Revisions | Website-Bot `cadf049`; SEO-Bot `b505455` |
| Mode and input | local-proof, redesign intent; spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml` (QAP); live DeepSeek, no DataForSEO, image generation disabled by the spec; both bots hydrated from Infisical only; per-build cap 10 USD |
| Result | failed in `redesign-content-authority`, before any content was generated; every stage through `design-intelligence` completed, and the SEO content blueprint was accepted. Preflight passed with one memory warning |
| Failure | see Failure below |
| Measurements | 70 s wall; one blueprint batch paid for and accepted with no repair; no structured-content call made; Website-Bot ledger 0 USD; SEO-Bot's DeepSeek spend was not captured by the run (lane COST-1 addresses that) |
| Gates | SEO-Bot page-content-contract satisfiability check: blocking, fired on a false positive (see Failure). No waiver |
| Judge reports | none: no judge ran |
| Follow-up | lane LIVE-F-4 (SEO-Bot satisfiability check: a section's own component name is no contradiction); live run 5 after it merges |

## Failure

SEO-Bot `/api/build-intelligence/structured-content` returned 422 `PAGE_CONTENT_CONTRACT_INVALID`, about 70 s into the run and before any content call:

> CONTENT_REQUIREMENT_CONTRADICTION: 1 requirement(s) no copy can satisfy: route "/" sections.spec-component-3.content_requirements.entities[1] requires "CRM Transformation", which the internal-label rule (INTERNAL_LABEL) forbids ("crm_transformation")

This is a false positive in the contract-stage branch of the satisfiability check SEO-Bot #193 added (`src/build-intelligence/requirement-satisfiability.ts`). "CRM Transformation" is the client's service name, and the home-page section about it has the component `crm_transformation`. The copy rule the check claims to mirror, `INTERNAL_LABEL`, rejects only a copy unit (an eyebrow or a short label) whose whole text is the section's component name. A required entity is met by the phrase anywhere in the route's prose. A sentence such as "CRM Transformation enriches your records…" therefore satisfies the requirement and breaks no rule. Website-Bot's rendered checker agrees since #365: a heading the contract authored is not an internal label, and prose never was.

This is the third defect in this one checker: #193 introduced it, and #194 and #195 corrected its forbidden-claim branch.

## Progress against run 3

Run 3 (`c8-live-3`) stopped at the SEO content blueprint, after its one bounded repair. In this run that stage passed: the blueprint was accepted on its first reply with no repair. This is the first run on this code with a clean handoff from the blueprint to structured content. The run stopped at the next check, before any content spend.

## Earlier attempt, no build

The first attempt to boot the stack for this run failed: the Docker daemon in the CTO's container was down after a session resume. No build started and nothing was spent.
