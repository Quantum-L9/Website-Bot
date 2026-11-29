# Outcome

| Field | Content |
|---|---|
| Run | `npm run e2e:replay:qap`, 2026-11-29 16:42–16:44 UTC; lane V-1a (agent J) |
| Purpose | V-1a, definition of done items 1 to 3: the cases on main `ab572e1` with the re-recorded fixtures |
| Revisions | Website-Bot `ab572e1` merged at `b338fbf`, plus the re-recording; SEO-Bot not involved at run time |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only, served from `fixtures/replay-qap/` |
| Result | seal check, (a), (b) and (c) passed; (d), (e) and (f) failed |
| Failure | (d) and (e): failure evidence still has `code: "UNKNOWN"` rather than SEO-Bot's typed code (WB-1 #324). (f): no judge ran against the local build (WB-4). |
| Measurements | suite 108.9 s: (a) 18.6 s, (b) 20.8 s, (c) 37.8 s, (d) 1.5 s, (e) 1.5 s, (f) 27.8 s; 0 live calls; 0 spend |
| Gates | client_build_quality_check PASS on (a), rendered words 423 / 299 / 249 / 327 / 114 against floors 300 / 200 / 200 / 200 / 60, 0 findings; blind_judge_vs_baseline NOT_RUN (no baseline, Q3); no waiver |
| Judge reports | none: no judge ran |
| Follow-up | WB-1 #324 for (d) and (e), WB-4 for (f) |

Local container; Chromium alias as in `20261129-qap-suite-6`.
