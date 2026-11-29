# Outcome

| Field | Content |
|---|---|
| Run | `qap-replay`, recorder re-run, 2026-11-29 23:30 UTC; lane V-1a (agent J) |
| Purpose | V-1a: prove the recorder still records after its stand-in DeepSeek reply stopped naming a model id. It now echoes the requested model, because `Analyze (central Core)` on PR #343 failed `npm run llm:wiring`: "names model id …; models are configuration (src/services/llm-profiles.json)", the WB-5a rule |
| Revisions | Website-Bot `b5f2b9c` plus the recorder change; SEO-Bot `02265d5` (read-only checkout); l9-ci-core not involved |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only; SEO-Bot real routes in-process |
| Result | completed: built site, receipt; SEO-Bot statuses 200, 200, 201, 201; fault recordings 502 and 422; no unused or refused model reply |
| Failure | none |
| Measurements | about 38 s. The new recordings differed from the committed ones only in timestamps and ids, so the committed recordings were kept. `npm run llm:wiring` and `make validate` exit 0 locally. 0 live calls; 0 spend |
| Gates | as in `20261129-qap-recording-6` |
| Judge reports | none: no Website-Bot judge ran |
| Follow-up | none |

Local container; Chromium alias as in `20261129-qap-suite-12`.
