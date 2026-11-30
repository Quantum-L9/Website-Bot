# Outcome

| Field | Content |
|---|---|
| Run | `npm run e2e:replay:qap`, after merging main, 2026-11-29 16:23–16:24 UTC; lane V-1a (agent J) |
| Purpose | V-1a: re-run the cases after a lane landed on main |
| Revisions | Website-Bot `e4658d3` (origin/main, including WB-1 #322) merged into `agent/j/v-1a-qap-replay` at `5dbe8d7`; SEO-Bot not involved (recorded responses only); l9-ci-core not involved |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only, served from `fixtures/replay-qap/` |
| Result | fixture seal check passed; all six pipeline cases failed at `rendered-site-validation` |
| Failure | `rendered-site validation could not run: browserType.launch: Executable doesn't exist at .../chromium_headless_shell-1255/...` in every case; (d) and (e) also recorded `UNKNOWN` codes before reaching the browser |
| Measurements | suite 87.5 s; 0 live calls; 0 spend |
| Gates | rendered-site validation could not launch a browser; nothing after it ran |
| Judge reports | none: no judge ran |
| Follow-up | Environment: main moved to Playwright 1.65.1 and the container's browser alias named the old build. Re-run as `20261129-qap-suite-6`. |

Local container. Playwright 1.65.1 (on main since this merge) expects Chromium build 1255; the container ships build 1243, so `PLAYWRIGHT_BROWSERS_PATH` pointed at a scratch directory aliasing 1255 to 1243. CI installs the matching browser.
