# Outcome

| Field | Content |
|---|---|
| Run | `qap-replay`, recorder against SEO-Bot main, 2026-11-29 16:42 UTC; lane V-1a (agent J) |
| Purpose | V-1a: re-record after the bot-interop 1.4.0 contract change (X-1) |
| Revisions | Website-Bot `b338fbf` (main `ab572e1` merged); SEO-Bot `eb08e8f` (main: X-1 #160, SB-2a #163, SB-1 #158), read-only checkout |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only; SEO-Bot real routes in-process, DeepSeek answered from the unchanged `fixtures/replay-qap/record/model/` |
| Result | completed: built site, receipt; SEO-Bot statuses 200, 200, 201, 201; fault recordings 502 (DeepSeek 503 persisting past SEO-Bot's transport retries) and 422 |
| Failure | none |
| Measurements | about 29 s. Content repairs used: still 2 of 5 (`/revops`, `/contact`), and both routes still seal after their repair under SB-2a's whole-word rules. Recordings changed only in the reported bot-interop version, timestamps and ids; the fault bodies were unchanged. 0 live calls; 0 spend |
| Gates | client_build_quality_check PASS on (a), rendered words 423 / 299 / 249 / 327 / 114 against floors 300 / 200 / 200 / 200 / 60, 0 findings; blind_judge_vs_baseline NOT_RUN (no baseline, Q3); no waiver |
| Judge reports | none: no Website-Bot judge ran; SEO-Bot's semantic judge replies are recorded passes |
| Follow-up | none |

Local container; Chromium alias as in `20261129-qap-suite-6`.
