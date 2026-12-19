# Interruption and resume

| Field | Content |
|---|---|
| Run | `c12-qap-episode`, 2026-12-17 02:05:01–02:10:09 UTC, two processes, coding-agent lane |
| Purpose | Campaign 12 autonomy witness: a killed campaign resumes without rebuilding finished candidates |
| Revisions | Website-Bot `649df6da` working tree (before `185bb4a6`); Semantic Compiler 0.23.0 `d3b87e5` |
| Mode and input | QAP v1 config, `--max-candidates=8`. The first process was killed with SIGKILL during the C3 build (log ends at 02:06:50, after `INVALIDATION` for C3). The same command was then re-run |
| Result | Completed after resume. Terminal `BLOCKED` (TEMPLATE-layer font), champion `C6`, 172 s for the resumed process |
| Failure | n/a |
| Measurements | Provider calls 0, spend $0. Human interventions 1: the deliberate kill |
| Gates | As in the autonomy episode |
| Judge reports | None ran |
| Follow-up | none |

The resumed process began at `CHAMPION C2` and printed `REUSE C0 (inputs 4b8e0d659d0f already built)`. C1 and C2 were not rebuilt. C3, whose build the kill interrupted, was rebuilt. This run predates the overrun measurement, so `receipts/findings.json` holds counts only.
