# Live local-proof: c8-live-2

| Field | Value |
|---|---|
| Run | `c8-live-2`, 2026-12-01 03:29 to 03:35 (UTC), CTO |
| Purpose | INT, Campaign 8 definition-of-done item 4, live run 2 (first run after LIVE-1) |
| Revisions | Website-Bot `e505285`; SEO-Bot `79196d7` |
| Mode and input | local-proof, redesign intent; spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml` (QAP); live DeepSeek, no DataForSEO, image generation disabled by the spec; both bots hydrated from Infisical only; memory optional and unconfigured; per-build cap 10 USD |
| Result | failed in `redesign-content-authority`; every stage through `design-intelligence` completed. Preflight passed with one memory warning |
| Failure | see Failure below |
| Measurements | 298 s wall; three routes used their one bounded repair (`/crm-transformation` and `/how-it-works` then passed, `/contact` was terminal); Website-Bot ledger 0 USD (no Website-Bot LLM call was reached); SEO-Bot's DeepSeek spend was not captured by the run |
| Gates | SEO-Bot deterministic content rules: blocking, fired. No waiver |
| Judge reports | none: no judge ran |
| Follow-up | lane LIVE-2; live run 3 after the LIVE-2 fix merges |

## Failure

SEO-Bot `/api/build-intelligence/structured-content` returned 422 `CONTENT_REQUIREMENT_UNSATISFIED`: route `/contact` "still fails validation after one bounded repair".

SEO-Bot's log shows six findings of one kind on the first `/contact` draft, for example:

- `BUILD_MECHANICS_IN_COPY: sections.spec-component-1.blocks[1].items[2] says "endpoint", which describes how the site is built, not the business: "Contact availability is preview only until a verified lead endpoint exists." Remove it and state availability plainly.`

The other five are at `sections.spec-component-1.blocks[0]`, `sections.spec-component-2.blocks[0]`, `sections.spec-component-3.blocks[0]`, `faqs[0].answer` and `faqs[1].answer`, all for the word "endpoint".

After the one repair the model had replaced "lead endpoint" with "lead source", and the route was terminal with:

- `/contact: required entity "lead endpoint" is not represented`

The route was unsatisfiable as specified. SEO-Bot's own blueprint required the entity "lead endpoint" on `/contact`, and SEO-Bot's own copy rule forbids the word "endpoint" in copy. The entity came from the spec's `/contact` page purpose, which is an instruction to the builder, not content: "Explain engagement options and genuine contact availability honestly. Until a verified HTTPS lead endpoint and matching contact_form route exist, do not render a live booking CTA, submission or invented e..." (spec line 79).

In live run 1's second pass `/contact` passed, so the required-entity list differs between blueprints and the defect is intermittent.

Two other routes needed their one repair and then passed; they are not failures:

- `/crm-transformation`: contains forbidden claim "Live interactive 3D graph"
- `/how-it-works`: contains forbidden claim "Live interactive graph"

## What live run 1's fixes showed here

No cross-route duplicate finding and no internal-label finding was raised in this run before it stopped.
