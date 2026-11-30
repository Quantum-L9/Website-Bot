# Outcome

| Field | Content |
|---|---|
| Run | `npm run e2e:replay:qap`, after merging main, 2026-11-29 16:41 UTC; lane V-1a (agent J) |
| Purpose | V-1a: re-run the cases after X-1 #326 and WB-1 #323 landed |
| Revisions | Website-Bot `ab572e1` (origin/main) merged into `agent/j/v-1a-qap-replay` at `b338fbf`; recordings still from SEO-Bot `f75b9d5` |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only, served from `fixtures/replay-qap/` |
| Result | seal check passed; all six pipeline cases failed at `seo-build-intelligence-preflight` |
| Failure | `REDESIGN preflight failed: SEO-Bot bot-interop 1.3.0 is not compatible with Website-Bot 1.4.0`. Correct behaviour: the recorded preflight came from an SEO-Bot that predates X-1 |
| Measurements | suite 8.5 s; 0 live calls; 0 spend |
| Gates | preflight refused the recorded SEO-Bot; nothing after it ran |
| Judge reports | none: no judge ran |
| Follow-up | Contract change: re-recorded against SEO-Bot main (`20261129-qap-recording-3`) |

Local container; Chromium alias as in `20261129-qap-suite-6`.
