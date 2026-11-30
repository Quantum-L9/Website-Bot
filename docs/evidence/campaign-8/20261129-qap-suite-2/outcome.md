# Outcome

| Field | Content |
|---|---|
| Run | `npm run e2e:replay:qap` (cases b and c, two runs), 2026-11-29 16:15–16:16 UTC; lane V-1a (agent J) |
| Purpose | V-1a, definition of done items 1 to 3: baseline of where a QAP run stops on current main |
| Revisions | Website-Bot `242632f` plus this lane's new files (branch `agent/j/v-1a-qap-replay`); SEO-Bot not involved (recorded responses only); l9-ci-core not involved |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only, served from `fixtures/replay-qap/` |
| Result | (b) and (c) failed |
| Failure | run 2: `pipeline exited 1` with a 60-line tail that did not show the cause (test defect: tail too short, fixed). Run 3: `Cannot resume qap-replay: checkpoint for completed stage site-assembler failed identity or evidence-digest verification` for both (RC1, WB-1). |
| Measurements | about 20 s per case; 0 live calls; 0 spend |
| Gates | case (a) was not run; in (b) and (c) the killed first runs reached their kill stage and the resumes stopped at resume verification, before any gate after it |
| Judge reports | none: no judge ran in any case (case f fails because none runs) |
| Follow-up | WB-1. Test now also asserts each kill landed before the next slow stage. |

Local container. Playwright 1.65.0 expects Chromium build 1254; the container ships build 1243, so `PLAYWRIGHT_BROWSERS_PATH` pointed at a scratch directory aliasing 1254 to 1243. CI installs the matching browser.
