# 20261201-qap-gallery-6

| Field | Content |
|---|---|
| Run | `20261201-qap-gallery-6`, 2026-12-01 21:17:23 UTC, lane VIS-1 (coding agent), `npm run visual:gallery:qap` |
| Purpose | Campaign 9 objective 2 ("Seen"), lane VIS-1: desktop and mobile screenshots of every QAP page for the operator's visual judgement (D12) |
| Revisions | Website-Bot `ca86135e3f8c`. SEO-Bot: no live SEO-Bot; its responses are the recording in `fixtures/replay-qap/seo-bot` (SEO-Bot `02265d5`, preflight re-recorded at `7cbe2db`; see `fixtures/replay-qap/README.md`) |
| Mode and input | local-proof, `--redesign`, spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, build `qap-replay`, `L9_MEMORY_MODE=disabled`. Recorded providers only: SEO-Bot replay behind `qap-seo-bot-proxy.ts` with no fault, DeepSeek and Gemini via `replay-preload.mjs`. Same as `tests/e2e-replay/qap-replay.test.ts` case (a) |
| Result | completed: pipeline exit 0, 25 replayed provider requests, 0 refused; 20 screenshots of 5 routes |
| Failure | none |
| Measurements | build 54 s, capture 19 s, 0 live provider calls, 0 USD, 13240 KB of PNG |
| Gates | the pipeline completed with its own gates, as in replay case (a); visual QA was answered by the authored pass verdict `fixtures/replay-qap/deepseek/visual-qa-zz-local-build-pass.json`, which is evidence that the judge path ran, not that the site looks right. No judge ran on these screenshots |
| Judge reports | none: no machine judge ran in this lane (D12: the operator judges) |
| Follow-up | `assessment.md` in this directory; the operator's decision feeds gate G3 and lane VIS-2 |

## Routes

Read from the built `dist`: `/`, `/contact`, `/crm-transformation`, `/how-it-works`, `/revops`. Planned by the recorded SEO content blueprint: `/`, `/crm-transformation`, `/revops`, `/how-it-works`, `/contact`.

## Captures

Viewports: desktop 1440x900 at device scale 1; mobile 390x844 at device scale 2 (touch, mobile user agent). `full` is the whole page; `fold` is the first viewport. Animations disabled, reduced motion, page scrolled once before capture so lazy content loads. Every request outside the local server was refused.

| Route | Viewport | Kind | File | Pixels | Size |
|---|---|---|---|---|---|
| / | desktop | full | `home--desktop--full.png` | 1440x3693 | 777 KB |
| / | desktop | fold | `home--desktop--fold.png` | 1440x900 | 296 KB |
| /contact | desktop | full | `contact--desktop--full.png` | 1440x1683 | 401 KB |
| /contact | desktop | fold | `contact--desktop--fold.png` | 1440x900 | 309 KB |
| /crm-transformation | desktop | full | `crm-transformation--desktop--full.png` | 1440x2881 | 711 KB |
| /crm-transformation | desktop | fold | `crm-transformation--desktop--fold.png` | 1440x900 | 395 KB |
| /how-it-works | desktop | full | `how-it-works--desktop--full.png` | 1440x2945 | 727 KB |
| /how-it-works | desktop | fold | `how-it-works--desktop--fold.png` | 1440x900 | 253 KB |
| /revops | desktop | full | `revops--desktop--full.png` | 1440x2740 | 663 KB |
| /revops | desktop | fold | `revops--desktop--fold.png` | 1440x900 | 293 KB |
| / | mobile | full | `home--mobile--full.png` | 780x10786 | 1519 KB |
| / | mobile | fold | `home--mobile--fold.png` | 780x1688 | 339 KB |
| /contact | mobile | full | `contact--mobile--full.png` | 780x4256 | 721 KB |
| /contact | mobile | fold | `contact--mobile--fold.png` | 780x1688 | 412 KB |
| /crm-transformation | mobile | full | `crm-transformation--mobile--full.png` | 780x8058 | 1407 KB |
| /crm-transformation | mobile | fold | `crm-transformation--mobile--fold.png` | 780x1688 | 498 KB |
| /how-it-works | mobile | full | `how-it-works--mobile--full.png` | 780x8244 | 1453 KB |
| /how-it-works | mobile | fold | `how-it-works--mobile--fold.png` | 780x1688 | 398 KB |
| /revops | mobile | full | `revops--mobile--full.png` | 780x6978 | 1241 KB |
| /revops | mobile | fold | `revops--mobile--fold.png` | 780x1688 | 427 KB |

## What this evidence cannot show

- The copy is recorded, not freshly generated: SEO-Bot's responses were recorded on 2026-11-29 from thin-facts model replies written only from the spec. A live run's copy will differ.
- The QAP spec disables image generation, so imagery is only what the spec and templates provide.
- No machine judge ran on these images. The pipeline's visual-QA verdict in this replay is a hand-written pass.
- One browser (Chromium) and two viewport widths. No tablet width, no other engine, no real device.

## Re-run

```bash
npm ci
npx playwright install chromium      # the browser build this repository's Playwright pins
npm run visual:gallery:qap            # writes docs/evidence/campaign-9/<YYYYMMDD>-qap-gallery-<n>/
npm run visual:gallery:qap -- --out <dir>
```

No credential. Network: the package registry, and Playwright's browser download once if that browser build is not already installed (CI installs it the same way). Open `gallery.html` from the directory; it makes no external request.
