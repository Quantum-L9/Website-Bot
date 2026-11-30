# Outcome

| Field | Content |
|---|---|
| Run | `qap-replay`, recorder re-run, 2026-11-29 16:49 UTC; lane V-1a (agent J) |
| Purpose | V-1a: prove the recorder still records after the last SonarCloud fixes on PR #340 (one inert constant for credential-shaped names; no `TMPDIR` pass-through) |
| Revisions | Website-Bot `dc94c17` plus the recorder change; SEO-Bot `eb08e8f` (read-only checkout); l9-ci-core not involved |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only; SEO-Bot real routes in-process |
| Result | completed: built site, receipt; fault recordings 502 and 422; no unused or refused model reply |
| Failure | none |
| Measurements | about 30 s; new recordings differed only in timestamps and ids, so the committed recordings were kept; 0 live calls; 0 spend |
| Gates | as in `20261129-qap-recording-3` |
| Judge reports | none: no Website-Bot judge ran |
| Follow-up | none |

Local container; Chromium alias as in `20261129-qap-suite-6`.
