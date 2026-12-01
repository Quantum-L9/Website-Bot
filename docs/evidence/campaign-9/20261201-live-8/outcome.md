# Live local-proof: c9-live-8

| Field | Value |
|---|---|
| Run | `c9-live-8`, 2026-12-01 21:38 to 21:41 (UTC), CTO |
| Purpose | Campaign 9 live proof, live run 8 |
| Revisions | Website-Bot `da00d01`; SEO-Bot `fd59f23` |
| Mode and input | local-proof, redesign intent; spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml` (QAP); live DeepSeek, no DataForSEO, image generation disabled by the spec; both bots hydrated from Infisical only; per-build cap 10 USD (combined measured spend) |
| Result | failed at `site-quality-check`; every stage through `rendered-site-validation` passed. First live run in which SEO-Bot produced the blueprint and all five routes in a single pass with no route failure (16 calls) |
| Failure | see Failure below |
| Measurements | 160 s wall. Combined cost report: 0.2779 USD total, all SEO-Bot, 16 calls; Website-Bot 0 USD (the visual judge was not reached). The report still shows "0 repairs" |
| Gates | SEO-Bot gates: all passed. Rendered-site quality checker: blocking, fired once (see Failure). No waiver |
| Judge reports | none: no judge was reached |
| Follow-up | lane DES-1 (template fix inside Website-Bot PR #378), then live run 9 |

## Failure

The built site failed the rendered-site quality checker, verbatim:

> built site failed the rendered-site quality checker with 1 finding(s): run-on-text /: control text is a run-on of title-case labels "Talk to Quantum AI Partners Contact us"

Cause (CTO diagnosis, verified in the built HTML): the `astro_template` component `CtaBanner.astro` wraps the heading and the button label in one anchor, so the control's text is the heading followed by "Contact us". The model wrote a title-case heading, so the joined text reads as a run-on of title-case labels. The recorded replay's heading is in sentence case, so the replay never showed the defect.

This is a template defect, not a content defect. The fix is assigned to lane DES-1 inside PR #378.

## Not resumed

The run was not resumed: a resume reuses the accepted content, so the same template defect would recur.

### Correction (issue #387, AUD2-F12(c))

The reason given above is wrong. A resume does not reuse the old template output: in REDESIGN mode site-assembler always reassembles, and a stage-version bump re-runs the stages after it, so a resume would have picked up the fixed templates. The actual reason this run cannot be resumed is that PR #378 amended the QAP spec (operator decision D15). A resume checks the spec digest, and `SpendLedger.open` (`src/pipeline/SpendLedger.ts`, spec-digest check) refuses with `RESUME_INPUT_CHANGED` when it has changed. The next run must be a fresh build. A fresh build also avoids AUD2-F7, the reuse of a blueprint that predates the SEO-Bot fixes. The outcome recorded above is unchanged.
