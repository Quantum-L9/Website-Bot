# Outcome

| Field | Content |
|---|---|
| Run | `qap-replay`, recorder re-run, 2026-11-29 16:39 UTC; lane V-1a (agent J) |
| Purpose | V-1a: prove the recorder still records after its proxy was narrowed to the four build-intelligence endpoints and two headers each way (SonarCloud findings on PR #340) |
| Revisions | Website-Bot `a73404f` plus the recorder change; SEO-Bot `f75b9d5` (read-only checkout); l9-ci-core not involved |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only; SEO-Bot real routes in-process, DeepSeek answered from `fixtures/replay-qap/record/model/` |
| Result | completed: built site, receipt; SEO-Bot statuses 200, 200, 201, 201; fault recordings 502 and 422 |
| Failure | none |
| Measurements | about 20 s. The new recordings differed from the committed ones only in `produced_at`, `preflight_id`, artifact ids and digests, so the committed recordings were kept. 0 live calls; 0 spend |
| Gates | as in `20261129-qap-recording` (client_build_quality_check PASS, no waiver) |
| Judge reports | none: no Website-Bot judge ran |
| Follow-up | none |

Local container; Chromium alias as in `20261129-qap-suite-6`.
