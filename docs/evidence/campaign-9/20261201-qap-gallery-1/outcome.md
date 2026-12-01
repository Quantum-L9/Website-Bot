# 20261201-qap-gallery-1

| Field | Content |
|---|---|
| Run | `20261201-qap-gallery-1`, 2026-12-01 15:59:09 UTC, lane VIS-1 (coding agent), `npm run visual:gallery:qap` |
| Purpose | Campaign 9 objective 2 ("Seen"), lane VIS-1: desktop and mobile screenshots of every QAP page for the operator's visual judgement (D12) |
| Revisions | Website-Bot `ac2afaf7992a` (working tree had uncommitted changes). SEO-Bot: no live SEO-Bot; its responses are the recording in `fixtures/replay-qap/seo-bot` (SEO-Bot `02265d5`, preflight re-recorded at `7cbe2db`; see `fixtures/replay-qap/README.md`) |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, build `qap-replay`, `L9_MEMORY_MODE=disabled`. Recorded providers only: SEO-Bot replay behind `qap-seo-bot-proxy.ts` with no fault, DeepSeek and Gemini via `replay-preload.mjs`. Same as `tests/e2e-replay/qap-replay.test.ts` case (a) |
| Result | failed: pipeline exit 1, 0 replayed provider requests, 0 refused; 0 screenshots of 0 routes |
| Failure | pipeline exited 1 |
| Measurements | build 31 s, capture 0 s, 0 live provider calls, 0 USD, 0 KB of PNG |
| Gates | the pipeline's own gates ran as in replay case (a); visual QA was answered by the authored pass verdict `fixtures/replay-qap/deepseek/visual-qa-zz-local-build-pass.json`, which is evidence that the judge path ran, not that the site looks right. No judge ran on these screenshots |
| Judge reports | none: no machine judge ran in this lane (D12: the operator judges) |
| Follow-up | `assessment.md` in this directory; the operator's decision feeds gate G3 and lane VIS-2 |

## Routes

Read from the built `dist`: . Planned by the recorded SEO content blueprint: `/`, `/crm-transformation`, `/revops`, `/how-it-works`, `/contact`.

## Captures

Viewports: desktop 1440x900 at device scale 1; mobile 390x844 at device scale 2 (touch, mobile user agent). `full` is the whole page; `fold` is the first viewport. Animations disabled, reduced motion, page scrolled once before capture so lazy content loads. Every request outside the local server was refused.

| Route | Viewport | Kind | File | Pixels | Size |
|---|---|---|---|---|---|


## What this evidence cannot show

- The copy is recorded, not freshly generated: SEO-Bot's responses were recorded on 2026-11-29 from thin-facts model replies written only from the spec. A live run's copy will differ.
- The QAP spec disables image generation, so imagery is only what the spec and templates provide.
- No machine judge ran on these images. The pipeline's visual-QA verdict in this replay is a hand-written pass.
- One browser (Chromium) and two viewport widths. No tablet width, no other engine, no real device.

## Re-run

```bash
npm ci
npm run visual:gallery:qap            # writes docs/evidence/campaign-9/<YYYYMMDD>-qap-gallery-<n>/
npm run visual:gallery:qap -- --out <dir>
```

No credential and no network beyond the package registry. Open `gallery.html` from the directory; it makes no external request.

## Diagnosis (added by the runner, same session; the result above is unchanged)

Environment defect, not a product defect. The pipeline's rendered-site validation stage failed with `browserType.launch: Executable doesn't exist at /opt/pw-browsers/chromium_headless_shell-1255/...`: this container's preinstalled browsers are Playwright build 1243, and the repository pins Playwright 1.65.1, which needs build 1255. Fixed for the next run by `npx playwright install chromium` into a separate `PLAYWRIGHT_BROWSERS_PATH`, as CI does; no repository change. The script at this run recorded only the exit code; it was then changed to record the pipeline's `Pipeline FAILED:` line and to stop describing gates for a run that did not complete. Next run: `20261201-qap-gallery-2`.
