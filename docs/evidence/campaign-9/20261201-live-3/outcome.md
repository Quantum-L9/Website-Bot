# Live local-proof: c8-live-3

| Field | Value |
|---|---|
| Run | `c8-live-3`, 2026-12-01 15:57 to 15:59 (UTC), CTO |
| Purpose | Campaign 9 live proof, live run 3 (first run after LIVE-2, SEO-Bot #193) |
| Revisions | Website-Bot `ac2afaf`; SEO-Bot `405cf78` |
| Mode and input | local-proof, redesign intent; spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml` (QAP); live DeepSeek, no DataForSEO, image generation disabled by the spec; both bots hydrated from Infisical only; per-build cap 10 USD |
| Result | failed in `redesign-content-authority`; every stage through `design-intelligence` completed. Preflight passed with one memory warning |
| Failure | see Failure below |
| Measurements | 120 s wall; one blueprint batch and its one bounded repair paid for; no structured-content call made; Website-Bot ledger 0 USD; SEO-Bot's DeepSeek spend was not captured by the run (lane COST-1 addresses that) |
| Gates | SEO-Bot blueprint satisfiability check: blocking, fired on a false positive (see Failure). No waiver |
| Judge reports | none: no judge ran |
| Follow-up | lane LIVE-F assignment 1 (SEO-Bot satisfiability check judged by how each requirement field is enforced); live run 4 after it merges |

## Failure

SEO-Bot `/api/build-intelligence/seo-content-blueprint` returned 422 `SEO_CONTENT_BLUEPRINT_BATCH_INVALID` at `SEO_CONTENT_BLUEPRINT/batch-1/repair`:

> Batch 1 failed validation after its bounded repair: Requirement contradicts a copy rule on the same route (a requirement must be satisfiable by copy that passes every rule; drop or rewrite it): route "/crm-transformation" requirements[crm-service-overview].proof_needed[0] requires "description of enrichment and relationship visualization without claiming a deployed interactive graph", which the route's forbidden-claim rule forbids ("deployed interactive graph"); route "/crm-transformation" requirements[crm-process].proof_needed[0] requires "description of the transformation steps without claiming a live demo", which the route's forbidden-claim rule forbids ("live demo"); route "/crm-transformation" requirements[crm-faq].required_topics[0] requires "no live demo claim", which the route's forbidden-claim rule forbids ("live demo")

This is a false positive in the satisfiability check SEO-Bot #193 added (`src/build-intelligence/requirement-satisfiability.ts`). All three requirements prohibit the forbidden claim; none asks the copy to make it. The check matched the forbidden phrase inside the requirement text, but a topic or proof requirement only obliges the copy to contain its significant words, never the phrase, so copy can meet each requirement without the claim. The model's one repair could not fix a contradiction that was not there.

The run stopped earlier and cheaper than runs 1 and 2, as #193 intended, but for a wrong reason, and reached less far than those runs.

## Earlier attempt, no build

Minutes before this run, an earlier attempt never started a build: the CTO's runner launched before SEO-Bot was healthy, and Website-Bot's preflight refused with `SEO_BOT_UNREACHABLE`. Nothing was spent.
