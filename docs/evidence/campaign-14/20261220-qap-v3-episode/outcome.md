# Improvement episode: the QAP v3 challenger, with motion evaluated

| Field | Content |
|---|---|
| Run | `c14-v3-final`, 2026-12-20 15:51:46–15:58:17 UTC, coding-agent lane |
| Purpose | Campaign 14 plan item 9: the v3 challenger through the existing campaign loop, with the motion evaluator (#498, #503) and lab vitals |
| Revisions | Website-Bot PR 11 branch at `0e98082a` (main `08e97056`, #504, plus this PR's image-plane fix); Semantic Compiler 0.23.0 `d3b87e5` |
| Mode and input | `scripts/campaign.ts --realization=compiler --site-config=config/campaigns/quantumaipartners_com.v3.json --campaign=c14-v3-final --watch`; compile request `semantic/sce-gdr-02/quantumaipartners_com.v3.compile-request.yaml` |
| Result | Completed. Terminal `BLOCKED`, champion `C2`, 4 candidates compiled and built (C0–C3), 390 s wall |
| Failure | None in the loop. The stop is a correct block: `no presentation mutation applies to visual.spacing (vertical-gap-excess main section:nth-of-type(2))` |
| Measurements | Provider calls 0, spend $0. Human interventions 0 |
| Gates | Every candidate: discoverability, rendered site, axe and the motion probe PASS; no hard-gate failure on any (`receipts/candidate-builds.json`) |
| Judge reports | No LLM judge ran (spend decision: $0, replay only) |
| Follow-up | Same residual as v2 in Campaign 13: the gap after the first-viewport section on the inner routes |

## Measured quality, C0 → C2

From `receipts/findings.json`:

| Check | C0 | C2 |
|---|---|---|
| `vertical-gap-excess` | 7 findings, 1094 px over the limit | 6 findings, 978 px |
| motion probe findings | 0 | 0 |

The sequence (`receipts/watch.txt`, `receipts/proposals.json`):

- C1 (`rhythm-step-down`) rejected: the target dimension did not materially improve;
- C2 (`gutter-step-down`) promoted;
- C3 (`rhythm-step-down`) rejected: its utility does not exceed the champion's.

This is the same path as v2's episode in Campaign 13, so the scenes change none of the loop's spacing
decisions.

## Motion, as the loop measured it

Every candidate ran the motion evaluator on all five routes at both widths
(`receipts/C2-motion.json`). Across the 10 route-and-width renders:

- the static fallback is identical to the reduced-motion render;
- nothing animates under reduced motion or without scroll-timeline support;
- no frame blocks.

No motion finding reached the loop, so no motion mutation was proposed.

## Lab vitals (champion C2)

`receipts/C2-lab-vitals.json`, headless Chromium on a loopback server, no throttling:

| | Value |
|---|---|
| CLS | 0 on all 10 route-and-width renders |
| LCP | 44 to 84 ms |

The LCP timings vary by machine and are recorded in `receipts/C2-volatile.json`. They are lab
figures, not field data, and no threshold decides pass.

## Records

- `receipts/run-summary.json`, `proposals.json`, `campaign-learning.json`: the loop's own records.
- `receipts/candidate-builds.json` and `findings.json`: per-candidate gates, quality dimensions and
  layout findings, aggregated from the candidate folders in the Campaign 13 form.
- `receipts/C2-presentation.yaml` and `C2-compile-result.yaml`: the champion's spec and compile
  receipt (output `sha256:90ae581e…a84d5d6`).
- `receipts/screenshots/`:
  - every route at both widths for C0 and C2;
  - for C2, each route's first scene as it enters, crosses and leaves the viewport
    (`C2-<route>-<width>-motion-*.png`).
