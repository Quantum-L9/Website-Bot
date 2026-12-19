# Deliberately inferior candidate is rejected

| Field | Content |
|---|---|
| Run | `c12-w-inferior`, 2026-12-17 02:16:22–02:17:30 UTC, coding-agent lane |
| Purpose | Campaign 12 autonomy witness: the loop rejects a candidate that is worse than the baseline |
| Revisions | Website-Bot `2aa77b83`; Semantic Compiler 0.23.0 `d3b87e5` |
| Mode and input | QAP v1 config as the autonomy episode, plus `--hypothesis=rhythm-step-up --max-candidates=1`. `rhythm-step-up` is an operator-only catalog entry (`auto: false`) that loosens spacing on purpose |
| Result | Completed. Terminal `EXHAUSTED`, no champion promoted, 68 s wall |
| Failure | n/a. The rejection is the expected result |
| Measurements | Provider calls 0, spend $0. Human interventions 0 beyond choosing the hypothesis |
| Gates | `REJECT C1 (first challenger: hard gate failed: responsive.navigation; regressed: visual.spacing)` |
| Judge reports | None ran |
| Follow-up | none |

`vertical-gap-excess` overrun rose from 4439 px (C0) to 4591 px (C1), with the same 26 findings. Before 2aa77b83, a count-only comparison could not see this regression. The learning event records `REJECTED`, before `FAIL`, after `REGRESSED`: the measured outcome, not an assumed one.
