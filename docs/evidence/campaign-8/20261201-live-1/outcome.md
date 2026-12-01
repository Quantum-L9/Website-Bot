# Live local-proof: c8-live-1

| Field | Value |
|---|---|
| Run | `c8-live-1`, 2026-12-01 02:09 to 02:19 (UTC), CTO |
| Purpose | INT, Campaign 8 definition-of-done item 4, live run 1 |
| Revisions | Website-Bot `881a6b8`; SEO-Bot `3b166fa` |
| Mode and input | local-proof, redesign intent; spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml` (QAP); live DeepSeek, no DataForSEO, image generation disabled by the spec; both bots hydrated from Infisical only; memory optional and unconfigured; per-build cap 10 USD |
| Result | failed. Pass 1 reached `redesign-content-authority`; pass 2 (resume of the same build) reached `site-quality-check` |
| Failure | both passes; see Failure below |
| Measurements | pass 1: 139 s in `redesign-content-authority`; pass 2: 185 s wall; 28 stage attempts over 2 runs; Website-Bot ledger 0 USD (no Website-Bot LLM call was reached); SEO-Bot's DeepSeek spend was not captured by the run (SEO-Bot ran one bounded repair on four routes across the two passes); per-route resume worked live (accepted routes were not regenerated) |
| Gates | SEO-Bot deterministic content rules: blocking, fired. Rendered-site quality checker: blocking, fired. Visual QA and blind judge: not reached. No waiver |
| Judge reports | none: no judge ran |
| Follow-up | lane LIVE-1; live run 2 after the LIVE-1 fixes merge. Finding below |

## Failure

### Pass 1: `redesign-content-authority`

SEO-Bot `/api/build-intelligence/structured-content` returned 422 `CONTENT_REQUIREMENT_UNSATISFIED`: route `/crm-transformation` "still repeats content or describes the build after one bounded repair". SEO-Bot's log shows the same four findings before and after its one repair:

- `DUPLICATE_CONTENT: sections.spec-component-5.blocks[0].items[0..3] (item) repeats route "/" sections.spec-component-4.blocks[0].items[0..3] (100% 3-word-shingle similarity, limit 60%)`

The four items are the client's four-stage journey:

- "Connect: bring existing CRM and relevant enterprise records into a coherent analysis."
- "Enrich & Transform: enrich records, infer evidence-supported relationships and visualize the connections through a di..."
- "Activate RevOps: prioritize opportunities, present explainable next actions and preserve human approval before conseq..."
- "Close Deals: support opportunity progression, follow-through and measurement of actual outcomes; never guarantee a win."

They read as the spec's own stage definitions reproduced verbatim on two routes; the repair returned them unchanged.

### Pass 2: `site-quality-check`

The resume of the same build passed the route this time, so the pass 1 failure is not deterministic. It ran through `site-build` and stopped at `site-quality-check` with 5 failing findings (9 warnings besides):

| Check | Route | Detail |
|---|---|---|
| `internal-label-visible` | `/` | section prints its component name "revops_activation" as a label "REVOPS ACTIVATION" |
| `internal-label-visible` | `/` | section prints its component name "close_deals" as a label "CLOSE DEALS" |
| `internal-label-visible` | `/revops` | section prints its component name "governed_actions" as a label "GOVERNED ACTIONS" |
| `internal-label-visible` | `/revops` | section prints its component name "deal_progression" as a label "DEAL PROGRESSION" |
| `cross-page-duplicate-paragraph` | `/`, `/crm-transformation` | "quantum ai partners turns dormant crm records into enriched explorable revenue intelligence" |

The sentence appears twice in SEO-Bot's accepted structured-content package, so SEO-Bot accepted an exact cross-route repeat that Website-Bot's checker fails. The four labels are short uppercase labels (eyebrow style), not headings.

## Finding

Website-Bot's build-economics does not include SEO-Bot's LLM spend, so a live run's true cost is not visible in one place.
