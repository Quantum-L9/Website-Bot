# Live local-proof: c9-live-6

| Field | Value |
|---|---|
| Run | `c9-live-6`, 2026-12-01 19:15 to 19:17 (UTC), CTO |
| Purpose | Campaign 9 live proof, live run 6: the second consecutive run toward gate G2, on the same code as the completed run 5 |
| Revisions | Website-Bot `eb18e33`; SEO-Bot `c85c267` |
| Mode and input | local-proof, redesign intent; spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml` (QAP); live DeepSeek, no DataForSEO, image generation disabled by the spec; both bots hydrated from Infisical only; per-build cap 10 USD |
| Result | failed in `redesign-content-authority`, at SEO-Bot structured content for `/crm-transformation`, after that route's one bounded repair; the SEO content blueprint was accepted |
| Failure | see Failure below |
| Measurements | 79 s wall. Website-Bot's ledger and SEO-Bot's spend for this run were not reported (lane COST-1) |
| Gates | SEO-Bot blueprint stage: accepted, and the new warnings fired as designed: `FORBIDDEN_CLAIM_IN_FACT` on three routes and `REQUIREMENT_DROPPED` four times. SEO-Bot same-page duplicate rule (converged D6): blocking, fired, terminal after the one repair. No waiver |
| Judge reports | none: the run stopped before any judge |
| Follow-up | lane LIVE-F-7 (SEO-Bot #200: a same-page duplicate left after the one repair is removed when that is safe); a resume of this build, which the CTO started and will record separately |

## Failure

SEO-Bot `/api/build-intelligence/structured-content` returned 422 `CONTENT_REQUIREMENT_UNSATISFIED`:

> Route "/crm-transformation" still repeats content or describes the build after one bounded repair

SEO-Bot logged the same finding before and after the repair:

> DUPLICATE_CONTENT: faqs[0].answer (faq_answer) repeats sections.spec-component-3.blocks[0] (88% 3-word-shingle similarity, limit 60%): "No. Customer CRM records remain with the customer's system of record. Quantum AI Partners connects to and enriches th…". Rewrite it with wording specific to this route and section.

An FAQ answer on the page restated a body paragraph of the same page, and the one repair returned it unchanged, so the route was terminal. The repeated sentence opens with the first clause of the client's fact `existing_crm_policy` (spec line 197), but neither unit restates the fact verbatim. The spec-fact exemption applies only across routes in any case, never within one route (converged rule D6a). The same class of failure, then on list items, stopped live run 1 before that exemption existed.

## Resume

The CTO started a resume of this build. Its result is not part of this record; it will be recorded separately.
