# Learning transfer to the QAP v2 presentation spec

| Field | Content |
|---|---|
| Run | `c12-v2-transfer2`, 2026-12-17 02:38:36–02:40:44 UTC, coding-agent lane |
| Purpose | Campaign 12 PR 4 transfer witness: learnings from one campaign are admitted into another and used, with no tenant leakage |
| Revisions | Website-Bot `5de26f8f`; Semantic Compiler 0.23.0 `d3b87e5` |
| Mode and input | `--site-config=config/campaigns/quantumaipartners_com.v2.json --learn-from=.l9/campaigns/quantumaipartners_com/c12-w-episode`; a different presentation spec (`quantumaipartners_com.v2.presentation.yaml`), same client |
| Result | Completed. Terminal `BLOCKED` (TEMPLATE-layer font), champion `C2`, 4 candidates, 128 s |
| Failure | n/a |
| Measurements | Provider calls 0, spend $0. Human interventions 0 |
| Gates | C1 rejected (target did not improve), C2 promoted, C3 rejected (no gain over champion) |
| Judge reports | None ran |
| Follow-up | Cross-client transfer is blocked by L4-G1, see `../README.md` |

`receipts/learning-transfer.json` admits 7 of 7 source learnings. Each names a catalog mutation, was measured, and carries no other client's identity literal.

**Measured result: no benefit over the control.** `../20261217-v2-control` ran the same spec without `--learn-from` and proposed the same sequence, with the same champion and the same findings (`vertical-gap-excess` 464 → 376 px; `font-not-shipped` 10). The transferred learnings confirmed `rhythm-step-down` and `gutter-step-down`, which the catalog already tries first, so they changed no decision. The transferred `rhythm-step-down` did not hold here. v2 already uses the `normal` default rhythm, and the gapped section sets its own rhythm, so lowering the default moved nothing (464 → 464 px). The loop rejected that candidate.

The first transfer run (`c12-v2-transfer`, 02:34:45, `c72dd6e8` plus the then-uncommitted v2 config) exposed a defect: it promoted that no-change C1. Fixed in `5de26f8f`, with a regression test. This record is the re-run.
