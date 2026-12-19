# Autonomy episode: QAP v1 on the compiler path

| Field | Content |
|---|---|
| Run | `c12-w-episode`, 2026-12-17 02:17:31–02:22:20 UTC, coding-agent lane |
| Purpose | Campaign 12 PR 2/5: the learning-plane loop improves a compiler-realized site with no human input |
| Revisions | Website-Bot `2aa77b83` (branch `claude/magical-bell-w94yqn`); Semantic Compiler 0.23.0 `d3b87e5` |
| Mode and input | `scripts/campaign.ts --realization=compiler --site-config=config/campaigns/quantumaipartners_com.json --max-candidates=8`; compile request `semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml`; recorded replay, no live provider |
| Result | Completed. Terminal `BLOCKED`, champion `C6`, 8 candidates built (C0–C7), 289 s wall |
| Failure | None in the loop. The stop is a correct block: the remaining failure (`font-not-shipped`, visual.coherence) belongs to the TEMPLATE layer, which the presentation catalog cannot change |
| Measurements | Provider calls 0, spend $0. Human interventions 0 |
| Gates | Every promotion cleared the 18 hard gates with no regression vs baseline (`receipts/watch.log`) |
| Judge reports | No LLM judge ran (operator spend decision: $0, replay only) |
| Follow-up | D3 font delivery (TEMPLATE layer), see `../README.md` blockers |

## Measured quality, C0 → C6

From `receipts/findings.json` (rendered-layout probe, 5 routes × 1440×900 and 390×844):

| Check | C0 | C6 |
|---|---|---|
| `label-truncated` (mobile nav) | 5 findings, 499 px overrun | 0 |
| `vertical-gap-excess` | 26 findings, 4439 px over the 225 px limit | 6 findings, 266 px |
| `font-not-shipped` | 26 | 26 (unchanged; TEMPLATE layer) |

Sequence: PROMOTE C1 (narrow-hide-current-route), C2 (rhythm-step-down), C4 and C6 (gutter-step-down). REJECT C3, C5, C7: each improved on the baseline but not over the champion.

C6's semantic change against C0 is five presentation fields: `gutter` generous→compact, `default_rhythm` chapter→normal, `show_current_route` true→false, one home section's rhythm chapter→normal, and the FAQ section's rhythm normal→tight. No template, content or compiler change. The site was realized by the compiler from the mutated presentation spec.

Screenshots in `receipts/screenshots/`: home (desktop and mobile) and how-it-works (desktop), for C0 and C6.
