# Outcome

| Field | Content |
|---|---|
| Run | `qap-replay`, recorder and probe passes, 2026-11-29 15:59–16:08 UTC; lane V-1a (agent J) |
| Purpose | V-1a, definition of done item 1: producing the recorded SEO-Bot responses for the five-route QAP replay |
| Revisions | Website-Bot `242632f` (origin/main; lane branch `agent/j/v-1a-qap-replay` on top, uncommitted while recording), SEO-Bot `f75b9d5` (read-only checkout, used only by the recorder), l9-ci-core not involved |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only. SEO-Bot's real build-intelligence routes ran in-process; their DeepSeek calls were answered from `fixtures/replay-qap/record/model/`. |
| Result | each pass stopped where the table below says; the final pass is recorded separately (`20261129-qap-recording`) |
| Failure | see table |
| Measurements | each pass 1–20 s; 0 live provider calls; 0 spend |
| Gates | see table |
| Judge reports | none: no Website-Bot judge ran; SEO-Bot's semantic judge calls were answered by recorded replies |
| Follow-up | RC6 observed: SEO-Bot refuses to import without nine unrelated configuration values (database, cache, PostHog, DataForSEO, PageSpeed, router and Perplexity keys); the recorder sets inert placeholders. Feeds SB-3a. |

| Pass | Stopped at | What it showed |
|---|---|---|
| probe 1 | `redesign-content-authority`, SEO-Bot blueprint 404 (no recording yet) | the QAP run makes no Website-Bot DeepSeek or Gemini call before the blueprint; design intelligence uses the spec palette |
| probe 2 | same | captured the blueprint request body |
| recorder 1 | `seo-build-intelligence-preflight`: `SEO-Bot reports readiness "not_ready" (seo_bot_machine_auth=FAIL)` | SEO-Bot needs its own `SEO_BOT_API_KEY` to report ready |
| recorder 2 | structured content 502: no recorded reply for the home generation call | blueprint sealed by SEO-Bot (5 routes, 2 batches, 3 model calls) |
| recorder 3 | structured content 422 `LLM_SCHEMA_INVALID_AFTER_REPAIR` | recorder defect: the judge prompt was answered with a content reply; fixed in the recorder's prompt routing |
| recorder 4 | structured content 502: no reply for the `/revops` repair | SEO-Bot's topic-coverage rule rejected the `/revops` first draft (missing "advancement") |
| recorder 5 | structured content 502: no reply for the `/contact` repair | the `/contact` first draft missed "strategy" |
| recorder 6 | `rendered-site-validation`: Chromium 1254 missing | container browser build mismatch (see environment note) |
| recorder 7 | completed: built site, partial local-proof receipt | first end-to-end completion of the honest content |
| recorder 8 | completed | adds the fault recordings |

Local container. Playwright 1.65.0 expects Chromium build 1254; the container ships build 1243, so `PLAYWRIGHT_BROWSERS_PATH` pointed at a scratch directory aliasing 1254 to 1243. CI installs the matching browser.
