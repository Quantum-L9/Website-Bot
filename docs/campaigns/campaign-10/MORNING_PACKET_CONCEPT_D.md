# QAP Concept D: morning review packet

**Outcome:** Concept D is built and browsable offline. All five routes are in place, and the builder's proof suite passes 104 of 104 checks. An independent critic re-ran that proof (results below). The factory seam and the sandbox are both feasible as prototypes. Nothing has been merged, spent, deployed or published, and no product repository was written.

CTO mode is still **BLOCKED**: `l9.projection/identity-attribution@1` is STALE (`NOT_CURRENT_AT_AUTHORITY_MAIN`). This work ran under the plain persona.

## Open it

| What | Path |
|---|---|
| Site (5 routes) | `/tmp/claude-0/s/252369128677/scratchpad/concepts/D/site/`. Serve with `python3 -m http.server` from that directory. Links are root-relative, so `file://` will not work. |
| Baseline vs A/B/C/D, desktop, all routes | `/tmp/claude-0/s/252369128677/scratchpad/packetD/desk-sheet.png` |
| Same, mobile 390 | `/tmp/claude-0/s/252369128677/scratchpad/packetD/mob-sheet.png` |
| D signature checkpoints, JS-off, reduced motion, dock | `/tmp/claude-0/s/252369128677/scratchpad/packetD/sig-sheet.png` |
| Recordings (forward full scroll, then reverse through the scene) | `/tmp/claude-0/s/252369128677/scratchpad/concepts/D/proof/home-scroll.webm`, `/tmp/claude-0/s/252369128677/scratchpad/concepts/D/proof/crm-scroll.webm` |
| Builder's own account | `/tmp/claude-0/s/252369128677/scratchpad/concepts/D/CONCEPT.md` |
| Independent critique | `/tmp/claude-0/s/252369128677/scratchpad/review-D/CRITIQUE.md` |
| Proof data | `/tmp/claude-0/s/252369128677/scratchpad/concepts/D/proof/results.json` and `/tmp/claude-0/s/252369128677/scratchpad/concepts/D/proof/traceability.json` |
| Full screenshot set | 72 PNGs in `/tmp/claude-0/s/252369128677/scratchpad/concepts/D/shots/` and 23 PNGs in `/tmp/claude-0/s/252369128677/scratchpad/concepts/D/js-off/` |

## What D is

- **Thesis:** "Records become a room." The locked logo sits as a lit aperture, with the h1 split on either side of it. CRM rows lift off a dotted spatial floor and become a graph. A camera moves only as you scroll, one evidence path lights up, and the sequence ends with a proposed introduction that a person approves.
- **Inherited from A, B and C:**
  - A's brand, aperture and low dock;
  - B's in-place annotation and captions;
  - C's chapter rhythm and "Skip illustration".
- **Defects fixed:**
  - the logo is no longer the graph hub;
  - labels collided on canvas;
  - the left rail;
  - the proposition was missing from the fold;
  - the ledger appeared twice.

## Measured (headless Chromium, software raster, local server: lab numbers, not field data)

| Check | Result |
|---|---|
| Label overlaps | 0 at every checkpoint: 1440, 1920, 390 and 320, plus all 24 static SVGs |
| Reversibility | Scrolling back gives deep-equal state and identical canvas pixel hashes |
| Purity | The browser's state equals a Node recomputation of `computeState(p)` |
| Idle and offscreen rendering | 0 renders over 2 s idle; 0 renders offscreen |
| Dock occlusion | The last content sits above the dock on 5 routes × 4 viewports. **Fails at 320×640** on home and CRM for the hero CTA (see below). |
| First viewport, 1440×900 and 390×844 | h1 and "Get AI Here" fully visible |
| Basics | 1 h1 per route; no horizontal overflow; 0 console errors; same-origin requests only |
| LCP / CLS | LCP 64–260 ms; CLS 0 to 0.0023 |
| rAF during scripted scroll | p95 16.7 ms; render p95 2.8 to 4.5 ms |
| Bytes | graph.js 15.4 KB gzip, loaded only on home and CRM; CSS 8.0 KB gzip; home HTML 181 KB raw / 23.8 KB gzip (inline SVG stills) |
| JS off | Every route is readable. The scene shows 4 SVG stills, and the mobile route menu still opens through `<details>`. |
| Reduced motion | 4 discrete stills; no transitions |
| Logo | Baseline bytes, unchanged (sha256 verified) |
| NOT RUN | Real devices, GPU rendering, screen readers, automated axe/contrast pass, field Web Vitals |

## Independent verification

A separate agent that did not build D re-ran the proof from a copy and also wrote its own checks. Its critique is in `/tmp/claude-0/s/252369128677/scratchpad/review-D/CRITIQUE.md`, its checks are in `/tmp/claude-0/s/252369128677/scratchpad/review-D/checks/checks.js`, and their output is in `/tmp/claude-0/s/252369128677/scratchpad/review-D/checks/out/`.

- **Re-run:** 104/104 again, the same checks in the same order. Only lab timing, LCP and video byte counts differ.
- **Its own checks pass:**
  - copy traceability;
  - logo bytes, both on disk and as served;
  - same-origin network;
  - one h1 per route;
  - keyboard order with a visible focus ring;
  - all 5 routes readable with JS off at 390px;
  - reduced motion;
  - scroll forward then back, identical at all 28 points;
  - zero label-on-label overlap;
  - no overflow at 320px.
- **Found by the critic, and I confirmed it:**
  - **At 320×640, the hero "Get AI Here" sits 6–7px under the dock** on home and CRM (`/tmp/claude-0/s/252369128677/scratchpad/review-D/checks/out/cta-vs-dock.json`). The builder tested only 1440 and 390.
  - **The logo JPG's black square is visible** on the lighter CRM and RevOps hero fields and in every footer (`/tmp/claude-0/s/252369128677/scratchpad/review-D/checks/out/zoom-crm-logo.png`). Because the bytes are locked, the fix is to darken the field behind the logo, not to edit the image.
- **Found by the critic, not re-checked by me:**
  - Graph edges and the floor border strike through some off-path labels. The "0 overlaps" claim covers only label against label.
  - Home, RevOps and How It Works close with the same four blocks: statement, FAQ, invite band, footer. "Get AI Here" appears three times per route, which repeats the CTA band you dislike.
  - Three typefaces (Space Grotesk, Inter, Source Serif 4) feel stitched together. The serif email on contact is the worst case.
  - The RevOps arc line cuts through the invite text.
  - CONCEPT.md says home had 1 slow frame; results.json says 0.
  - The builder's overlap counter reuses the site's own function.
  - The webm files have no seek index: they play, but you cannot scrub them.
- **Non-baseline strings are 10, not 4.** In addition to the builder's four, they are: the stage caption made of two baseline fragments joined by "·", the RevOps "·"/"→" composites of fictional data, and the nav aria-label "Site".
- **Strengths it named:**
  - the home first viewport is better than A, B or C;
  - the signature scene is honest and well engineered;
  - the dock works fully with keyboard, touch and no JS.

## My own read of the contact sheets (`/tmp/claude-0/s/252369128677/scratchpad/packetD/desk-sheet.png`)

- **Home fold.** This is the strongest of the five territories. The large centred logo, the split headline, the gradient horizon and the dock read as a brand rather than a template.
- **Signature scene.** It reads as an explanation, not decoration: rows become a cloud, then a lit path with an evidence chip, then an approved action. Off-path labels are faint, and some are dropped by design.
- **Inner-route folds are too alike.** CRM, RevOps, How It Works and Contact all open as a big h1, a lede, a pill CTA and a logo seal. Their identities (room, lane-and-gate, spine, email) only appear below the fold. The operator asked for five distinct route identities, and the first viewport does not yet deliver them. This is the main design gap.
- **Home tail.** The second half of home (duo, FAQ, closing) is conventional.
- **Mobile menu.** When it is open, the translucent panel lets the heading behind it bleed through (`/tmp/claude-0/s/252369128677/scratchpad/concepts/D/shots/dock--mobile--menu-open.png`). The panel needs more opacity. The focused "Menu" button also shows an off-brand blue.
- **RevOps logo.** The seal covers 1.1% of the desktop fold, which is below the dossier's 3% bar. That was the builder's deliberate choice and is open for you.

## Prototype vs generated vs pipeline: exactly what each thing is

| Artifact | Kind | Made by | Has it run through Website-Bot? |
|---|---|---|---|
| Concepts A, B, C and D, plus the slice | **Hand-built prototype** | Agents, as hand-written HTML/CSS/JS | **No.** Not factory output and not reproducible from a brief. These are design targets. |
| `factory/` seam (`seam.diff`, 10 files, about 490 lines plus tests) | **Prototype product code** | Agent, in a scratch export of Website-Bot `0e4b0a1` | Partly. It uses the real blueprint compiler and real V2 gates, but a **stand-in renderer**: Astro was not run, and `SiteAssemblerStage`, visual QA and the e2e replay were NOT RUN. |
| `factory/out/*/website-build-blueprint.json` | **Pipeline-generated** | Real `compileWebsiteBuildBlueprint` | Yes, offline. The QAP id is byte-identical to the recorded replay (`8e5664a2…c67f`). |
| QAP copy | **Pipeline-recorded** | SEO-Bot's recorded output (`fixtures/replay-qap`) | Recorded, not live |
| SIP (second brief) copy and composition tokens | **Authored placeholder** | Agent, from the SIP example spec facts | No. It is not SEO-Bot output, and there are no Scrap Management facts anywhere. |
| `sandbox/` | **Prototype infrastructure** | Agent: Docker image, runner and validators | It built a hand-written witness Astro site, not model-generated code |
| Model-generated presentation code | **Does not exist** | n/a | Needs spend authority. It was never attempted. |

**Therefore:** D shows what the target looks like. The factory proof shows that one generic seam can carry composition for two dissimilar briefs without any client-specific code. Nothing yet shows that the pipeline can **produce** something of D's quality from a brief.

## Architecture recommendation (updated from the first packet)

The first packet recommended S1: a sealed PresentationPlan rendered by vetted primitives, with no generated code, because there was no sandbox. Two findings change that.

1. **AT3 leans BROKEN for a closed vocabulary.** The token seam (`composition.<axis>:<value>`) works losslessly (AT1 and AT2 SURVIVED, with 0 client conditionals). However, it is effectively a 3×3×3×2 preset catalogue over a fixed DOM order. It cannot express D: the split headline, a route-specific structure, the room, the lane and gate, the spine. More presets would just rebuild the template look the operator rejected.
2. **A sandbox is feasible here.** It runs with no network, a read-only root, uid 65534, no capabilities, pids/memory/CPU limits and pre/post validators. 15 of 15 hostile controls were contained or blocked. The pre-validator alone missed 5; the post-validator caught a symlink exfiltration on copy-back. Overhead is about 0.1 to 0.2 s.

**Recommended shape: S1 + S2 layered.**

- **Trusted shell (unchanged authority).** Head, canonical, JSON-LD, nav semantics, CTA and contact, all from the blueprint. The AT2 byte-identity test becomes a permanent gate: semantic HTML must hash the same whatever the presentation.
- **Generated presentation body, per route.** Astro, CSS, SVG and vanilla JS, built only inside the sandbox from a pinned image, and bound to the blueprint digest. The AT6 render-proof binding re-verifies on resume.
- **Production rules:**
  - copy-out refuses symlinks;
  - the post-validator is mandatory;
  - confidence becomes measured instead of the literal `true` in `src/campaigns/runner.ts:97,100,108`.
- **Reference and vision work** moves to a separate `fixtures/replay-qap-references/` set. Any QAP spec change breaks the seo-bot/03 seal, and reference fetches are denied at the replay boundary (AT4).
- **Ruling needed:** one ADR under WBV2-020, saying that realization may render, but material decisions stay sealed in the blueprint.
- **Residual risks:**
  - Docker runs as root without userns;
  - originality from a model is unproven (it needs spend);
  - Astro was never run on the seam.

This is a recommendation, not a freeze. The pack forbids a canonical architecture freeze without you.

## Evidence binding (sha256, first 16 hex characters; tree digest = sha256 over sorted file hashes)

| Item | Digest |
|---|---|
| D site tree | `948e313a8f1e54b0` |
| A / B / C site trees | `62592fee2e0fc37e` / `ffeb26d9a7502e33` / `1eb39205be1a181d` |
| Slice tree | `eb07e124b1eaa2e6` |
| D results.json / traceability.json | `538eecc85f67277c` / `f8dce2bc3cb77805` |
| home-scroll.webm / crm-scroll.webm | `411726347f327fe2` / `f46998ebd69f392a` |
| factory seam.diff | `ab60f78646ad8fa1` (base Website-Bot `0e4b0a1d7d28…`) |
| Sandbox image / lockfile | `sha256:6c3d49a26b633da8…` / `3c52422e23a1c807…` |

## Decision request (one consolidated request; it replaces the first packet's)

1. **Direction:** approve D as the visual target, with these fixes before any product work:
   - distinct inner-route first viewports;
   - a single ending per route instead of the repeated statement/FAQ/invite tail;
   - the 320px CTA clearance;
   - a darker field behind the logo;
   - edge-vs-label clearance;
   - two typefaces, not three;
   - a stronger second half on home;
   - an opaque mobile menu;
   - the RevOps logo bar.
   Or name what to change.
2. **Architecture:** approve S1+S2 layered (trusted shell plus a sandboxed generated presentation body), and one ADR under WBV2-020. The write scope would be the five-slot Website-Bot + SEO-Bot envelope from the first packet, plus `SiteBuildStage.ts` for the sandbox runner. Publication goes through `make pr`; merges stay yours.
3. **Runtime:** approve installing Chromium 1255 (B2) so the real replay, e2e and Astro build can run.
4. **Labels:** approve or drop the non-baseline strings: "Skip illustration", "See How It Works", the 3 screen-reader labels, the "·"-joined stage caption, the RevOps "·"/"→" composites, and the aria-label "Site". The full list is in `/tmp/claude-0/s/252369128677/scratchpad/review-D/CRITIQUE.md`.
5. **Spend (new, optional):** a capped budget (a USD cap you name, `--runs=1`) to test whether a model generates D-grade presentation inside the sandbox. This is the only way to settle AT3 "original". Without it, the honest status is unproven.
6. **Second brief (optional):** Scrap Management facts if you want that brief instead of SIP.

Not requested: preview, production, DNS or merges.
