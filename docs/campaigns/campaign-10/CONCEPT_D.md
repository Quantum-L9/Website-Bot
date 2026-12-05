# QAP Concept D — "Records become a room"

Static HTML/CSS/vanilla JS. Five routes, one Canvas2D signature scene, static SVG stills generated from the same
engine. No third-party runtime code, no external URLs. Build: `node tools/build.js`. Shots: `node tools/capture.js`.
Proof: `node tools/prove.js` (104/104 checks pass, `proof/results.json`). Each tool serves `site/` on 127.0.0.1
itself and stops the server on exit.

## Thesis

The locked logo is a lit object in an obsidian/violet room, and the room is where the product story happens. The
home page opens on the logo as an aperture: the h1 is split either side of it, and the lede and "Get AI Here" sit
under it, all inside the first viewport. The signature scene is not the logo. It is a dotted spatial floor onto which
flat CRM rows lift and become a relationship graph, viewed by a camera that moves only with your scroll. One evidence
path lights up, and the scene ends with a proposed introduction that a person approves. Every word is baseline copy.
Every fictional record is labelled "Conceptual illustration".

## What D fuses — and what it refuses

| From | Carried into D | Deliberately not carried |
|---|---|---|
| A (brand + dock) | Low translucent dock, logo as fold focal point, obsidian/violet field | Logo as graph hub (forbidden); canvas label collisions; the new "See How It Works" wording is kept only where baseline has it (home hero) |
| B (editorial plates) | Annotation discipline (small caps captions, `Conceptual illustration` stage caption), restrained type | Left rail nav; headline overlapping ring labels; decorative micro-text |
| C (chapters + skip path) | Chapter rhythm per route, "Skip illustration" link past every scene | Proposition missing from fold; ledger shown twice; ~4 screens of sticky scroll (D's home scene is 4 steps at ~100svh each, with copy readable throughout) |
| slice (engine) | `scene.js` dataset, seed, `buildModel`, pure `computeState(p)`, `project()`, prove harness pattern | One mobile step under the sticky stage (now asserted: active copy below stage and above dock at every mobile checkpoint, 390 and 320) |

## Per-route identity (no card grids, no repeated CTA band)

- **/** — *Aperture.* The logo is centred on a sculpted field with an arched horizon. The h1 is split
  "Your CRM has the data." / "We bring it to life.", with the lede and two CTAs beneath. Then come the problem
  statement with three glyph items and a pull quote, the signature scene (connect → enrich → activate → close), a
  two-column duo (CRM Transformation | AI RevOps), the closing statement, FAQ, and a single invitation.
- **/crm-transformation** — *The room itself.* A full-bleed scene is the page. The four baseline h2 sections are the
  four steps of the camera move, ending on "Where CRM Transformation fits". The seal sits top-right of the hero, and
  the h1 is left-aligned at display scale.
- **/revops** — *A lane and a gate.* The hero has a vertical beam below the CTA. Three fictional opportunities sit
  in a prioritised lane with evidence glyph chains and no scores. Then an approval-gate diagram, and a stage track
  (Qualification → Discovery → Proposal → Negotiation).
- **/how-it-works** — *A spine.* Four numbered steps down a vertical spine, each with its own real static graph
  rendered from the engine at that step (connect/enrich/activate/close). It is not a repeat of home: the graphs are
  stills read side by side with the step copy.
- **/contact** — *Truthful and email-first.* The large logo, h1 and lede, then the address
  ib@quantumaipartners.com set at display scale as a mailto link, then engagement options, "How to get in touch" and
  the way back to the overview. There is no form, so there is nothing to fake.

## Dock spec

- One `<nav class="dock" aria-label>` fixed low: 18px above the viewport bottom on desktop and 10px on mobile, plus
  `env(safe-area-inset-bottom)`. It is a translucent pill (`backdrop-filter: blur(18px) saturate(1.5)`).
- Desktop: a scroll-progress cue (a ring driven by `--sp`, set on rAF from scroll events only), the five routes with
  an active inner pill (`aria-current="page"`), and a "Get AI Here" action.
- Mobile ≤900px: a bottom bar holding a `<details>` "Menu" disclosure, which works with no JS, the current route
  name, and "Get AI Here". JS adds only Escape-to-close with focus return, and closing on an outside tap. Targets
  are ≥44px.
- Keyboard order: "Skip to content", the 5 dock routes, then "Get AI Here". The focus ring is visible on the field.
- It never covers content. `body` has bottom padding equal to the dock band, and the proof asserts footer bottom ≤
  dock top at max scroll on all 5 routes × 4 viewports. On desktop the hero CTA sits above the dock in the fold.
- Only one `aria-current` is exposed per viewport. The other copy is in a `display:none` list or an unopened
  `<details>`.

## Graph spec (`site/assets/graph.js`)

- **Model:** the slice dataset (12 fictional accounts, 14 contacts, 6 opportunities, 26 evidence edges plus 1
  proposed action) is laid out by a seeded mulberry32 into three rows, then a 3D spatial layout. The variants are
  `full` (desktop) and `mobile` (fewer labels, larger discs).
- **State:** `computeState(p, model, {scene, reduced})` is pure. It gives the stage (thresholds .25/.5/.75),
  `rowsFlatness` (1 → 0: rows lift on an arc), the camera (yaw, pitch, dist and target, eased per scene
  choreography), `visibleEdges`, `highlightedPath` (A02 → P05 → A06 → O04 from activate) and
  `action {appear, approved}`. Under reduced motion `p` snaps to STILLS [0, .5, .74, 1], giving 4 discrete states.
- **Layout:** `layoutFor` reserves the caption band, the CRM text column and the dock band. `fitView` auto-fits the
  projected graph into the safe rect.
- **Composition:** `compose()` emits ONE display list consumed by both `drawCanvas` (live) and `toSVG` (fallbacks
  built at build time in headless Chromium, so the font metrics are real).
- **Label collision avoidance:** chips are placed first (4 candidate positions, then a grid search). Node labels
  follow (8 candidates; path labels may grid-search within 90px). Every label avoids placed labels, chips, node
  discs and reserved regions; a label with no free slot is dropped, never overlapped. Placed boxes are exported
  (`getState().labelBoxes`) and recounted independently in the proof.
- **Runtime:** rendering is rAF on scroll/resize only. IntersectionObserver gates it offscreen. DPR is capped at 2.
  There is no wheel/touch interception and no scroll hijack. `window.__qapScene.getState()` and `.metrics` are
  exposed for proof.
- **Fallbacks:** with JS off, the live stage is hidden and each step shows its own SVG still (desktop 760×480,
  mobile 360×320). With canvas unavailable, the page goes to `qap-scene-fallback` and shows the same stills. A
  "Skip illustration" link jumps to `#after-<scene>`.

## Reference principle → D expression (dossier `a1/DOSSIER.md`)

| Ref (dossier line) | Principle | D expression |
|---|---|---|
| Palantir (L56) | One dominant focal plane per chapter; atmospheric opening; editorial statements own the viewport | Each route has one focal object (aperture logo / room / lane+gate / spine / email). The closing statement on home is a single oversized line |
| Baseten (L93) | Explain a system by drawing its layers spatially, annotated in place | The signature scene: rows → floor → graph, annotated in place (row headers, evidence chip, action chip). The diagram is the explanation |
| Modal (L129) | One crisp glyph per concept from a consistent micro-primitive; annotate one highlighted element against a quiet grid | Shaded sphere nodes on a dotted floor (the micro-primitive). Only the evidence path is lit; everything else dims |
| NVIDIA App (L163) | Persistent compact nav with active indicator + one persistent primary action | Low dock: active inner pill, scroll-progress cue, "Get AI Here" always present |
| Linear (L196, guardrail) | Restraint: negative space, hairlines, FIG-style captions | Hairline rules, small-caps "Conceptual illustration" captions, a single scene per idea; Linear's chrome is not copied |
| Floating nav ref (L254-274) | Translucent pill low in viewport, active pill, scroll cue | Our own geometry: a centred dock, a progress ring in place of the mouse icon, a QAP violet tint |
| Mintlify (L223, negative) | Exclude: product-UI-screenshot hero, generic two-button hero + chat chip, sticky top bar | No UI screenshots, no chat chip, no top bar |
| Vercel (L248, negative) | Exclude: monochrome single-shape hero, sub-1% logo badge, logo wall | The logo is 14.4% of the 1440×900 fold area on home (12.5% at 390) and is never a top-left badge on desktop (on mobile the CRM and HIW seals do sit top-left above the h1 at 3.1% area, which fails the I03 corner test); there are no logo walls |

Measured logo area of the first viewport (dossier I03 asks for ≥3% and not top-left): home 14.4% / 12.5%, CRM
3.6% / 3.1%, HIW 6.4% / 3.1%, contact 4.6% / 6.0%, desktop / mobile. **RevOps is 1.1% on desktop (2.6% on
mobile), below the I03 bar.** That is deliberate, because the lane and gate own that page, but it is an open
choice for the operator.

## Proof (headless Chromium, `proof/results.json`)

- **Signature scene, home and CRM:**
  - 8 desktop, 4 wide, 4 mobile (390) and 4 narrow (320) checkpoints, with stages progressing connect → enrich →
    activate → close.
  - Rows are flat at the start and lifted by activate. The camera yaw/pitch changes at every checkpoint. The path
    is lit only from activate, and the action is approved at the end.
  - Every visible edge is dataset-declared with its evidence.
  - Canvas pixels differ at every consecutive checkpoint.
  - **0 label overlaps at every checkpoint**, on all viewports and in all 24 static SVGs.
- **Reversibility:** reverse scrolling gives deep-equal state, including label boxes, and identical canvas pixel
  hashes.
- **Purity:** browser state matches a Node recomputation of `computeState(rawP)`. Stage, edges, path, camera and
  rows all agree. Camera and rowsFlatness are compared within 2e-3 because the exported `rawP` is rounded to 1e-4
  (test defect found and fixed in round 1 of the proof, not hidden).
- **Idle and offscreen:** 0 renders over 2 s idle, and 0 renders offscreen (6 scroll events skipped).
- **rAF timing, scripted wheel scroll:**
  - home: p50/p95 16.7/16.7 ms, 1 frame >33 ms; renders p50 1.4 ms, p95 4.5 ms.
  - CRM: p50/p95 16.7/16.7 ms, 0 frames >33 ms; renders p95 2.8 ms.
- **Reduced motion:** ≤4 discrete states over 41 samples, no interpolated rows, no transitions.
- **DPR:** capped at 2 on a 3× device.
- **All 5 routes × 1440/1920/390/320:**
  - 1 h1;
  - no horizontal overflow;
  - no console errors;
  - the dock never covers the last content;
  - h1 and "Get AI Here" fully visible above the dock in the first viewport at 1440×900 and 390×844, and the home
    lede too.
- **LCP/CLS (headless lab, local server, not field data):** LCP 64–260 ms; CLS 0, with contact at 0.0023.
- **Bytes:**
  - graph.js is 15.4 KB gzip and is loaded only on home and CRM; qap.css is 8.0 KB gzip; dock.js 0.6 KB.
  - Fonts are 70–121 KB of woff2 per route.
  - Home HTML is 181 KB raw, 23.8 KB gzip, because of the inline SVG stills.
  - The logo JPG (348 KB) is the baseline file, unchanged (sha256 verified).
- **Fallbacks:**
  - JS off: the stills show (4 per scene) and the route disclosure opens from the keyboard.
  - Canvas unavailable: falls back to the stills.
- **Network:** every request is to 127.0.0.1.
- **Videos:** `proof/home-scroll.webm` and `proof/crm-scroll.webm` (a forward full scroll, then a reverse through
  the scene).

## Traceability (`proof/traceability.json`)

Every text node, SVG text, aria-label and canvas label on every route is classified as `baseline` (verbatim or
substring), `baseline-fragments`, `fictional-data` (dataset names and evidence strings, including ellipsised
chips), `numeral-or-glyph` or `NON-BASELINE`. **The non-baseline labels for sign-off:**

1. "Skip illustration" — the skip link past each scene (home, CRM).
2. "Conceptual illustration: a proposed introduction waits for human approval, then a rep approves it" — the
   aria-label on the RevOps gate figure.
3. "Conceptual illustration: the fictional New logo opportunity moves from Discovery to Proposal" — the
   aria-label on the RevOps track figure.
4. "About the illustration" — the aria-label on the HIW notes section.

The fixed composed canvas/SVG labels ("EVIDENCE-SUPPORTED LINK", "PROPOSES AN INTRODUCTION", "For human approval",
"✓ A rep approves", row headers) classify as baseline fragments or dataset strings. The stage caption
"Conceptual illustration · fictional illustrative example" is required labelling.

## Self-critique (candid)

- **The home page is long.** The scene plus duo, closing statement, FAQ and invite run to roughly 9 desktop screens.
  It is calm, but the second half is more conventional than the first.
- **The graph is still a diagram, not a world.** Shaded discs and a dotted floor read as depth, but there is no
  lighting continuity with the logo's glow. A WebGL pass could earn real atmosphere; it was out of scope
  (no libraries).
- **Off-path labels are sometimes dropped.** This is the honest cost of zero overlaps. At 320px, "Halden
  Logistics" can sit dim at the stage edge, and some contacts are unlabeled by design on mobile.
- **The RevOps logo is small** (1.1% on desktop), and the RevOps hero is the least distinctive fold.
- **Inline SVG stills cost HTML weight** (~180 KB raw on home, CRM and HIW). Moving them to `.svg` files with
  `<img>` would cut that, but loses in-document text for find-in-page and copy.
- **Full-page screenshots** show the sticky stage at one position only. That is a capture artifact; the
  checkpoint shots and the webm show the motion.

## Known limits / untested

- Everything is measured in headless Chromium with software raster on a local server. There are no real devices, no
  Safari or Firefox, no GPU, and no real network. LCP/CLS and frame timing are indicative lab numbers only.
- **Screen readers are untested** (VoiceOver, NVDA, TalkBack). Semantics were checked structurally only: one h1,
  landmarks, aria-current, `role="img"` with titles on the SVG figures, and skip links.
- **Touch** is emulated only (Playwright `hasTouch`). No iOS safe-area notch was rendered; the
  `env(safe-area-inset-bottom)` rule is present but unobserved.
- **Context7** was unavailable (needs authorisation). No external library APIs were used besides the Playwright
  tooling already in the environment.
- **START_HERE item 6** (factory proof on a second fixture) is outside the frontend builder's scope and was not
  attempted.
