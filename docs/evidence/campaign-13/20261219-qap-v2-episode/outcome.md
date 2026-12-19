# Improvement episode: QAP v2 on the compiler path, after the template repairs

| Field | Content |
|---|---|
| Run | `c13-episode-v2`, 2026-12-19 21:58:16–22:00:24 UTC, coding-agent lane |
| Purpose | Campaign 13: the same loop on the second presentation spec, on `main` after #484 and #485 |
| Revisions | Website-Bot `9c88678b` (`main`); Semantic Compiler 0.23.0 `d3b87e5` |
| Mode and input | `scripts/campaign.ts --realization=compiler --site-config=config/campaigns/quantumaipartners_com.v2.json --watch`; compile request `semantic/sce-gdr-02/quantumaipartners_com.v2.compile-request.yaml` |
| Result | Completed. Terminal `BLOCKED`, champion `C2`, 4 candidates compiled and built (C0–C3), 127 s wall |
| Failure | None in the loop. The stop is a correct block: `no presentation mutation applies to visual.spacing (vertical-gap-excess main section:nth-of-type(2))` |
| Measurements | Provider calls 0, spend $0. Human interventions 0 |
| Gates | Every candidate: discoverability, rendered site and axe PASS; no hard-gate failure on any (`receipts/candidate-builds.json`) |
| Judge reports | No LLM judge ran (operator spend decision: $0, replay only) |
| Follow-up | Same residual as v1: the gap after the first-viewport section on the inner routes |

## Measured quality, C0 → C2

From `receipts/findings.json`:

| Check | C0 | C2 |
|---|---|---|
| `font-not-shipped` | 0 | 0 |
| `label-truncated` | 0 | 0 |
| `vertical-gap-excess` | 7 findings, 1094 px over the limit | 6 findings, 978 px |

Sequence (`receipts/watch.log`): REJECT C1 (`rhythm-step-down`), PROMOTE C2 (`gutter-step-down`), REJECT C3 (`rhythm-step-down`). As in Campaign 12, `rhythm-step-down` moves nothing on v2.

Screenshots in `receipts/screenshots/`: home (desktop and mobile) and how-it-works (desktop), for C0 and C2.
