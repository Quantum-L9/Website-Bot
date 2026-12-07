# Concept A — Orbital intelligence

**Thesis.** The brand is the centre of gravity. The first view is the official lockup, centred and orbited, with the plain offer and "Get AI Here" beneath it. The visitor then scrolls *through* one spatial scene: flat CRM rows lift into a 3D constellation around the logo, one evidence path lights up, and a proposed action is approved by a person. Each inner route turns the same orbital grammar into its own diagram.

## Composition system
- **Hero (home only).** A black aperture sits at the centre of an obsidian→violet field, so the logo JPG's black square disappears into it and no crop or blend mode is needed. Three hairline SVG orbits circle the lockup and stay clear of the logo square. Below the lockup come the eyebrow, the h1, one explanatory paragraph and two CTAs. Everything is in the first viewport at 1440×900 and at 390×844.
- **Signature scene.** A sticky full-viewport stage holds a hand-written Canvas 2D projection with yaw, pitch and dolly. Text chapters scroll over it as plain HTML in a left plate with a hairline. The stage also shows a chapter rail on the right (active state), a "Conceptual illustration" label and a "Skip the illustration" link.
- **Editorial chapters.** A continuous left "orbit thread" (hairline plus node marks) runs through these chapters. They use statement headings, split measures, a duet for the two offerings around a central orbital axis, a horizon gradient band for "Built around closing deals", and Q&A as a definition list. There are no card grids and no rounded tiles. The CTA appears in the hero, the finale and the dock only (no repeated CTA bands).
- **Inner routes.** The h1/lede/CTA chapter is placed over that route's live stage, so the route's focal visual is in the first viewport. A smaller logo sits centred at the top. Contact has no canvas: a compact centred masthead, then the email set as the focal object inside an orbit.

## Brand placement
- The logo bytes are unchanged (sha256 `0da4b5b1…9b02` matches the baseline), and the logo is never cropped, recoloured or filtered.
- It appears as the large centred hero lockup and as the gravitational centre of the home constellation, drawn into the canvas by scaling only.
- It also appears as the centred home mark on inner routes and in the finale.

## Navigation model
- **Desktop.** A translucent floating dock low in the viewport: a scroll-progress ring, the five route links (active route filled), and a "Get AI Here" pill. There is a scroll cue on the hero.
- **960px and narrower.** The dock collapses to Menu plus CTA. Menu is a native `<details>` element, so it works without JS and traps no focus.
- **Mobile (390).** A full-width bottom bar.
- **Spacing.** The body has bottom padding of dock height + 48px. Measured with the page fully scrolled, the last footer text bottom (768) is above the dock top (816) on desktop, and 736 is above 774 on mobile. The dock never covers content.
- **Keyboard.** The dock comes first in the DOM after the skip link. Tab order: Skip, Home, CRM Transformation, AI RevOps, How It Works, Start the Conversation, Get AI Here.

## Signature interaction (scroll-driven, reversible, deterministic)
| Route | Mode | States (scroll progress → state) |
|---|---|---|
| `/` | journey | connect: 17-row fictional CRM table → enrich: rows lift into 3 orbits around the logo, 17 edges form, camera dollies → activate: Halvard–M. Reyes–Pellucid–opportunity path lights, others dim, "evidence: advises" tag → close: action node, approval check ("your team approves ✓"), progression arc |
| `/crm-transformation/` | transform | rows → graph · enrichment rings fill per record plus a provenance callout on CON-221 (CRM row / enriched / inferred / enterprise record) · dimensional: camera orbits, depth rings and axis appear |
| `/revops/` | priority | opportunities migrate onto ranked orbits (position = priority, no scores) · approval gate ("explainable next actions" → "a person approves it ✓") · progression track · "recorded as they happen" |
| `/how-it-works/` | stages | four stations on one orbit with the camera turning to the active station; the fictional example (works at / also advises → proposes an introduction → "which a rep approves ✓") travels toward Close Deals |

Scene state is exposed as `section[data-state]` and `window.__qapScene` for tests. `tools/capture-log.json` records the progression at each checkpoint, for example home `connect(0 edges) → enrich(15–17 edges) → activate(pathLit) → close(actionApproved)`.

**Performance and other runtime behaviour:**
- DPR is capped at 1.75 and glow sprites are cached.
- The requestAnimationFrame loop runs only while the scene section intersects the viewport and the tab is visible. The decorative CSS orbits are paused offscreen.
- Total JS is about 29 KB with no libraries.
- If canvas setup fails, the static SVG fallback stays in place.

## How it differs
- **From the baseline.** The baseline used a top-left utility logo, a top menu, a left-text/right-diagram hero, boxed chapters with a left rule, a 3-card grid and repeated CTA bands. This concept replaces those with a centred brand, a bottom dock, an actual spatial scene the visitor passes through, editorial non-card chapters and a single CTA rhythm.
- **From B (asymmetric editorial atlas with technical plates).** A is symmetric and brand-centred, with one immersive full-bleed stage per route rather than annotated static plates in an asymmetric grid. Hierarchy runs logo → offer → scene, not masthead → typographic atlas.
- **From C (quiet cinematic opening into a chaptered signal-to-action sequence).** A opens loud, with the lockup as spectacle and visible orbits, rather than quiet. Its graph is a 3D orbital constellation centred on the brand, with camera movement and a sticky stage, rather than a typographically paced linear sequence. Every inner route reuses the orbital grammar in a different diagram (table→graph, ranked orbits, a four-station orbit).

## Risks / honest limits
- **Spectacle over explanation.** This is mitigated by having the explanation and CTA in the first viewport and every step's text in HTML. On mobile, though, the chapter plates scroll over the stage and partly occlude it mid-scroll.
- **Label collisions.** Canvas labels can overlap at some camera angles: a few contact labels near the logo, and evidence tags in the CRM provenance state.
- **Logo square.** The black square of the logo is visible as a faint box against lighter violet wherever the black aperture does not fully surround it. This is most noticeable on inner-route marks; a halo was added.
- **Full-page screenshots** show the sticky stage at one position only. Use the scene checkpoint shots for the scene itself.
- **Canvas annotation labels** such as "proposes next actions", "a person approves it", "recorded as they happen" and "evidence: advises" are short fragments of baseline sentences or dataset relationship names. They are not new claims. Record names and IDs (Halvard Systems, CON-221, …) are an invented, fixed dataset (`tools/data.py`).
- **No real browser recording** was made; checkpoint screenshots and the state log stand in for it. Not measured: performance numbers (FPS, LCP), a contrast checker, or a screen-reader pass.

## Content traceability (visible headings → baseline file)
| Heading / key text | Baseline source |
|---|---|
| Your CRM has the data. We bring it to life.; eyebrow; hero paragraph | `index.html` |
| Four steps from data to closed deals; step texts 01–04 (home scene) | `index.html` |
| Valuable data, hard to act on (+ list) · CRM Transformation · AI RevOps · Built around closing deals · Questions · Start with a strategy conversation | `index.html` |
| CRM Transformation (h1, sub, lede) · From rows to a relationship graph · Enrichment and evidence · A dimensional view · Where CRM Transformation fits · CRM Transformation questions · Talk about your CRM | `crm-transformation/index.html` |
| AI RevOps (h1, sub, lede) · Finding the opportunities worth pursuing · Actions with human approval · Moving deals forward · Measuring what actually closes · AI RevOps questions · Discuss AI RevOps | `revops/index.html` |
| How It Works (h1, sub, lede) · Connect / Enrich & Transform / Activate RevOps / Close Deals step texts · An illustrative relationship graph · From opportunity to action · Where the journey ends · How It Works questions · See where your data could lead | `how-it-works/index.html` |
| Start the Conversation (h1, sub, lede) · Email Quantum AI Partners · How to get in touch · Engagement options · ib@quantumaipartners.com | `contact/index.html` |
| Scene captions | how-it-works ("The graph shown here is a conceptual illustration…", "This example is invented…"), crm ("Rows alone hide…"), revops ("Opportunities are surfaced…", "…we do not publish uplift figures…") |
| Nav labels, "Get AI Here", "Skip to content", footer © line | all baseline pages |

A sentence-level check script compares every visible sentence against the baseline text. The only remaining non-matches are mid-sentence strict subsets and structural labels ("01 · Connect", "Offering 01", rail labels, "Skip the illustration").

## Functional contract checklist
| Requirement | Result | Evidence |
|---|---|---|
| Five routes as real pages with full HTML text | PASS | `site/{index,crm-transformation,revops,how-it-works,contact}/index.html` |
| Essential content readable with JS disabled | PASS | `js-off/*`; with JS off, scene steps are HTML and an SVG fallback graph replaces the canvas |
| Graph renders on /crm-transformation | PASS | `shots/crm-transformation--desktop--scene-*.png` |
| Keyboard-reachable navigation | PASS | Tab order in `tools/capture-log.json` |
| Dock never obscures content | PASS | dockCover check, all 10 route/viewport pairs `clear: true` |
| 390px normal-flow fallback | PASS | `shots/*--mobile--*.png` |
| prefers-reduced-motion = still sequence | PASS | progress snaps to the settled chapter state; no drift; CSS animations and transitions off; `shots/home--desktop--reduced-motion-85.png`; log states connect→enrich→activate→close |
| No scroll hijack / focus trap / autoplay audio | PASS | native scroll; `<details>` menu; no audio |
| No offscreen animation loops | PASS (by construction) | IntersectionObserver + `visibilitychange` gate the rAF loop; decorative orbits are paused via IO. Not profiled. |
| One h1 per page, alt text, visible focus | PASS | one h1 per page; logo alt "Quantum AI Partners official logo"; `:focus-visible` outline; canvas `aria-hidden` with an SVG `title`/`desc` |
| AA contrast for body text | PASS (computed) / NOT RUN (tool) | body #F4F0FA / muted #C4B8D8 on #08060D, both well above 4.5:1 by calculation; no automated contrast checker was run |
| Console errors | PASS | 0 errors on all 10 loads |
| No installs / external URLs / CDN fonts | PASS | local OFL woff2 only; vanilla JS |
| Logo bytes unchanged | PASS | sha256 identical |
