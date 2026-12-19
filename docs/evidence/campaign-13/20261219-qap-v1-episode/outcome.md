# Improvement episode: QAP v1 on the compiler path, after the template repairs

| Field | Content |
|---|---|
| Run | `c13-episode`, 2026-12-19 21:55:20–21:58:16 UTC, coding-agent lane |
| Purpose | Campaign 13: the first loop run on `main` after the sce-gdr-02 template repairs (#484) and the requalification at compiler 0.23.0 (#485) |
| Revisions | Website-Bot `9c88678b` (`main`); Semantic Compiler 0.23.0 `d3b87e5` |
| Mode and input | `scripts/campaign.ts --realization=compiler --site-config=config/campaigns/quantumaipartners_com.json --watch`; compile request `semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml` |
| Result | Completed. Terminal `EXHAUSTED`, champion `C4`, 5 candidates compiled and built (C0–C4), 174 s wall |
| Failure | None. The loop stopped because no untried catalog mutation applies to the remaining finding |
| Measurements | Provider calls 0, spend $0. Human interventions 0 |
| Gates | Every candidate: discoverability, rendered site and axe PASS (`receipts/candidate-builds.json`). C0 fails the `responsive.navigation` hard gate; C1 to C4 fail none |
| Judge reports | No LLM judge ran (operator spend decision: $0, replay only) |
| Follow-up | The 8 remaining gap findings sit between the first-viewport section and section 2 on the inner routes; no catalog mutation reaches them |

## Measured quality, C0 → C4

From `receipts/findings.json` (rendered-layout probe, 5 routes × 1440×900 and 390×844):

| Check | C0 | C4 |
|---|---|---|
| `font-not-shipped` | 0 (26 on every Campaign 12 candidate) | 0 |
| `label-truncated` (mobile nav) | 5 findings, 499 px overrun | 0 |
| `vertical-gap-excess` | 26 findings, 4829 px over the limit | 8 findings, 754 px |

Sequence (`receipts/watch.log`): PROMOTE C1 (`narrow-hide-current-route`), C2 (`rhythm-step-down`), C4 (`gutter-step-down`). REJECT C3 (`rhythm-step-down` again: no gain over the champion).

C4's compile result is `receipts/C4-compile-result.yaml` (output digest `sha256:30e1e00c…bf2031d`, the same tree as the preview recorded in `../20261219-live-vs-compiled/`); its presentation spec is `receipts/C4-presentation.yaml`.

Screenshots in `receipts/screenshots/`: all five routes at desktop and mobile, for C0 and C4, from the evidence harness. Chromium 158.0.8127.88 (this container's build, not the repository-pinned one).
