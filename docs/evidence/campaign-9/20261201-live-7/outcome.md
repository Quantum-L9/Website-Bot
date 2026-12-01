# Live local-proof: c9-live-7

| Field | Value |
|---|---|
| Run | `c9-live-7`, 2026-12-01 20:31 (UTC), CTO; then a resume of the same build by the CTO |
| Purpose | Campaign 9 live proof, live run 7 |
| Revisions | Website-Bot `47bf908`; SEO-Bot `1b7508b` |
| Mode and input | local-proof, redesign intent; spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml` (QAP); live DeepSeek, no DataForSEO, image generation disabled by the spec; both bots hydrated from Infisical only; per-build cap 10 USD (combined measured spend) |
| Result | first pass failed in `redesign-content-authority` at structured content; the resume COMPLETED, through `terminal-convergence` |
| Failure | first pass: see Failure below |
| Measurements | see Measurements below |
| Gates | see Gates below |
| Judge reports | no judge failure blocked a route; the resume's visual QA is advisory (see Gates) |
| Follow-up | lane LIVE-F-9 (SEO-Bot: an entity no verified fact names is covered as a topic); cost-report finding below |

## Failure (first pass)

SEO-Bot `/api/build-intelligence/structured-content` returned 422 `CONTENT_REQUIREMENT_UNSATISFIED`: route `/crm-transformation` "still fails validation after one bounded repair".

SEO-Bot's log, identical before and after the repair:

- `/crm-transformation: required entity "security scope" is not represented`
- `judgeFailed: []`, `unsupported: []`

The copy the writer produced after the repair says: "We describe product maturity honestly and scope security considerations per engagement, so your team knows exactly what is real and what is illustrative." The idea is covered and both words are present, but not the literal phrase "security scope", and required-entity coverage is literal.

"security scope" is not a named thing of the business. The blueprint model composed it from a spec identifier, `transparent_security_scope` (`business_facts.trust_requirements`, spec line 187), and declared it a required entity.

## Measurements

First pass:

- 83 s wall.
- Combined cost report: `Build economics: $0.1193 total ($0.0000 Website-Bot, $0.1193 SEO-Bot, 7 calls, 0 repairs) of cap $10.00 [cap applies to combined measured spend]`. This is the first run with SEO-Bot spend measured.

Resume (230 s), then the failed pass plus the resume combined: 0.2938 USD.

- SEO-Bot 0.2656 USD over 16 calls: blueprint 0.0477 USD / 3 calls, content 0.1681 USD / 8 calls, semantic judge 0.0498 USD / 5 calls.
- Website-Bot 0.0282 USD.

## Gates

- SEO-Bot required-entity coverage: blocking, fired (first pass, `/crm-transformation`). No waiver.
- The safeguards added since live run 3 (`REQUIREMENT_DROPPED`, `FORBIDDEN_CLAIM_IN_FACT`) fired as designed.
- Semantic judge: advisory; no judge failure blocked a route.
- Resume: rendered-site quality checker PASS with 7 warnings and 0 failures. Visual QA (advisory) overall fail: 2 pass, 1 fail and 22 inconclusive of 25; 78 findings, of which 4 critical and 28 major.

## Findings

- The first pass's cost line says `0 repairs` although SEO-Bot ran one bounded repair on `/crm-transformation`. The cost report does not count SEO-Bot repairs; recorded here for the cost report's owner, not fixed in this lane.
