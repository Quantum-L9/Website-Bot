# Concept D: independent verification and design critique

Reviewer: independent verifier. I did not build Concept D. All work was offline in headless Chromium (Playwright), served by `python3 -m http.server` on 127.0.0.1. `concepts/D/` was not modified. The builder's proof was re-run from a copy at `review-D/work/`.

Paths are relative to `/tmp/claude-0/s/252369128677/scratchpad/` unless absolute.

**Verdict.** D is the strongest of the four concepts, judged on the operator's stated likes. Its fold is the best brand moment produced so far: the h1 is split around a large, centred logo, with the lede and "Get AI Here" in view. The signature scene does what the storyboard asks: rows lift into a graph, the camera moves, a path lights up, and an approved action appears. The scene is reversible, collision-checked and has a fallback.

The weaknesses are below the fold. Three routes end with the same four-block template. Graph edges strike through labels, which the zero-overlap proof does not test. The logo JPG's black square shows on lighter fields. On 320 px phones the hero CTA sits under the dock.

---

## 1. Verification

### 1a. Builder proof re-run (`review-D/work/tools/prove.js`, log `review-D/prove-rerun.log`)

- **Result:** 104 of 104 checks pass, the same names in the same order as `concepts/D/proof/results.json`.
- **Evidence divergences:** 4, all non-deterministic lab numbers. No pass/fail state changed.

| Check | Builder | Re-run |
|---|---|---|
| LCP/CLS | e.g. home desktop 200 ms | home desktop 212 ms |
| Home rAF | 0 frames >33 ms, render max 7.3 ms | 1 frame >33 ms, render max 8.4 ms |
| CRM rAF | 0 frames >33 ms, render max 8.0 ms | 1 frame >33 ms, render max 10.2 ms |
| Webm byte size | (size differs) | (size differs) |

Notes on the builder's claims:
- `CONCEPT.md` says home had "1 frame >33 ms", but the shipped `results.json` says 0. The prose and the receipt disagree; the re-run happened to agree with the prose.
- The builder's overlap check uses the site's own `G.countOverlaps` on the site's own `labelBoxes`. It is therefore not independent; my independent version is check (i) below.
- The overlap check filters out labels with alpha ≤ 0.05. It also does not test labels against edges, discs or the step copy.

### 1b. My own checks (`review-D/checks/checks.js`, output `review-D/checks/out/results.json`)

| Check | Result | Evidence path |
|---|---|---|
| (a) Visible text traced to baseline (5 routes × 1440 & 390; whitespace-normalised, word-boundary match against every baseline text node and attribute) | **Mostly passes.** 393 visible nodes are verbatim. 26 differ only in case or typography. 86 are fictional dataset/engine strings. 10 are non-baseline (listed in §4). | `review-D/checks/out/results.json` → `a_traceability` |
| (a') Canvas-drawn text (captured by hooking `fillText`) | Every string is either dataset fiction or a re-cased baseline fragment ("EVIDENCE-SUPPORTED LINK", "PROPOSES AN INTRODUCTION"). None is unexplained. | same, `counts.canvas` |
| (b) Logo bytes | **Pass.** File sha256 `0da4b5b16334950e…` equals `baseline-site/images/global-logo.jpg`. The bytes served over HTTP hash the same. It is the only raster image requested. | `b_logo` |
| (c) Network | **Pass.** 659 requests (13 unique), all to 127.0.0.1. No foreign origin. | `c_network` |
| (d) One h1 per page | **Pass.** Exactly 1 h1, and it is visible, on all 5 routes at both 1440 and 390. | `d_h1` |
| Console errors | **Pass.** None on any route or viewport. | `consoleErrors` |
| (e) Keyboard, desktop 1440 | **Pass.** Tab 1 is "Skip to content". Tabs 2–6 are the dock routes Home → Start the Conversation. Tab 7 is the dock "Get AI Here". Every stop has a 2 px `#D0B0FF` outline and is in view. | `e_keyboard.desktop`, `review-D/checks/out/kbd-desktop-tab1..8.png` |
| (e) Keyboard, mobile 390 | **Pass.** The order is Skip, then "Menu" (summary), then dock "Get AI Here", then the hero CTAs. Each stop shows a visible ring. | `kbd-mobile-tab*.png` |
| (f) JS disabled at 390 | **Pass.** All 5 routes render an h1 in the fold with full body text and no canvas. The `<details>` menu reaches all 5 routes from every route (25 of 25 navigations). Hidden nodes on home and CRM are only the duplicate stage-rail labels. | `f_jsoff`, `jsoff-390-*.png`, `jsoff-390-menu-open.png` |
| (g) prefers-reduced-motion | **Pass.** While wheel-scrolling every route: 0 running animations, 0 elements with transition-duration > 0, 0 with an animation declared. The scene takes only the 4 discrete values p ∈ {0, .5, .74, 1}. | `g_reducedMotion` |
| (h) Reversibility by real wheel scrolling (7 points forward, past the end, then back) | **Pass.** `getState()` and the canvas PNG hash are identical forward and back for home and CRM at 1440 and 390 (28 of 28). | `h_reverse` |
| (i) Label overlap, independent | **Pass for label-vs-label.** My own box intersection on `labelBoxes`, and on `fillText` boxes measured with `measureText` (any alpha > .05), finds 0 overlaps at 11 scroll points × home/CRM × 1440/390. **Not covered by anyone:** label-vs-edge and label-vs-floor-border crossings (visible strike-throughs; see §2). Canvas text vs DOM step copy shows geometric intersections at 390 (p .6–.9), but screenshots show the copy sits under the opaque sticky stage, so they are not visible collisions. | `i_overlap`, `overlap-*-mobile-p0.7.png`, `overlap-home-mobile-p0.9.png` |
| (j) Horizontal overflow at 320 | **Pass.** `scrollWidth` is 320 on all 5 routes, with JS on and off. Decorative `span.rim` and SVG strokes extend past the edge but are clipped. | `j_overflow320`, `w320-*.png` |
| Extra: hero CTA vs dock | **FAIL at 320×640 on home and CRM.** The hero "Get AI Here" bottom is at 578/579 and the dock top at 572, so 6–7 px of the button sits under the dock in the fold. It clears at 360, 390, 1440 and 1920. The builder only asserted 1440 and 390. | `review-D/checks/out/cta-vs-dock.json`, `concepts/D/shots/home--narrow--fold.png` |
| Webm recordings | **Exist and play.** Home is 11.0 s (1.43 MB) and CRM 9.2 s (1.15 MB). Real-time frames show a forward scroll, then a reverse through the scene. Seeking fails because the webm has no cues, so all seeked frames show frame 0, where the logo has not yet painted (a black square). | `review-D/checks/out/webm-play-sheet.png`, `webm-frames-sheet.png` |
| Real devices, Safari/Firefox, screen readers, GPU raster, real network | **NOT RUN** | — |

---

## 2. Defects, ranked

1. **The bottom half of three routes is one template.** Home, AI RevOps and How It Works each end with the same four blocks in the same order:
   - a centred Source Serif statement (`Built around closing deals` / `Measuring what actually closes` / `Where the journey ends`);
   - a two-column FAQ;
   - a centred invite with the same arc horizon, the same "Get AI Here" pill and secondary links;
   - the footer.

   This is the "repeated CTA band" the operator dislikes. Every route also shows "Get AI Here" three times: dock, hero and invite. On the fold it appears twice at once. Evidence: `concepts/D/shots/home--desktop--full.png`, `revops--desktop--full.png`, `how-it-works--desktop--full.png`.
2. **Edges and the floor border strike through labels.** The zero-overlap claim is true only for label-vs-label. Examples:
   - The dashed evidence path runs through "Corvane Systems" (`concepts/D/shots/home--signature--desktop--cp4-p0_6.png`).
   - Lines cross "Expansion" and "Ostrava Freight", and the floor border crosses "Sundial Robotics" (`home--signature--desktop--cp7-p1.png`).
   - The same crossing appears in the no-JS stills (`concepts/D/js-off/home--desktop--signature-section.png`) and on mobile (`review-D/checks/out/overlap-crm-transformation-mobile-p0.9.png`, "Corvane Systems").

   Dim labels with a line through them read as cancelled data.
3. **The logo JPG's black square is visible.** Wherever the field behind the logo is lighter than `#000`, the bitmap's edge shows: the CRM hero seal (`review-D/checks/out/zoom-crm-logo.png`), the RevOps hero (`zoom-revops-logo.png`), and the footer mark on every route (`zoom-home-invite.png`). The home fold hides it because the aperture is black. The bytes are locked, so the fix is compositional: keep a pure-black aperture behind every placement.
4. **The hero CTA sits under the dock at 320×640** on home and CRM (6–7 px). See the table above.
5. **Type system drift.** Three families: Space Grotesk for display, Inter for body, Source Serif 4 for statements and the contact email. The serif blocks feel imported from B rather than part of D's voice, most of all the serif email on contact (`contact--desktop--full.png`).
6. **The invite text collides with the arc.** On RevOps, the horizon rim line runs through the invite paragraph (`review-D/checks/out/zoom-revops-invite.png`).
7. **How It Works shows four framed stills in bordered panels.** They are effectively a vertical card stack (`how-it-works--desktop--full.png`), and the graph is the same one home and CRM animate. It satisfies "an actual graph", but the route identity is thin.
8. **Mobile seals are small and top-left** on CRM and HIW (about 3% of the fold). The dock label truncates to "START THE CONVERSA…" on contact (`review-D/checks/out/mobile-sheet.png`).

---

## 3. Design critique

### Against the operator's likes and dislikes

- **Prominent centred brand:** best in class on home (`concepts/D/shots/home--desktop--fold.png`). The split h1 turns the logo into the hinge of the proposition rather than a badge. It is better than A, where the logo floats above the headline, and better than C, where the logo dominates and the proposition is absent. The RevOps fold puts the logo above "AI RevOps" (`review-D/checks/out/compare-revops-desktop-fold.png`), which is close to C's composition.
- **Gradients:** the sculpted obsidian field and arched horizon are well judged on folds. The same arc reused as every page's closing band dilutes it.
- **Low floating dock:** well executed. It has an active pill, a progress ring, 44 px targets, a no-JS `<details>` menu and visible focus. It is the clearest adoption of the operator's reference so far.
- **Meaningful scroll-driven spatial graph:** yes. It has real narrative states, the logo is not the hub, the path is evidence-labelled, and an approval chip appears. The camera move is modest, and the graph remains a diagram on a dotted floor, which the builder concedes.
- **Five distinct identities:** partial. Each fold is distinct (aperture / display-scale left h1 / centred beam / numbered spine / email). Below the fold, three routes converge on one template.
- **Not template SaaS, no card grids:** the folds succeed. Some sections slip:
  - the RevOps "lane" rows;
  - the HIW panels;
  - the two-column FAQ, which is a generic pattern.

### Per route

**/ (home)**
- *Works:* the fold. The split h1 is a genuinely original move; the lede and both CTAs are visible at 1440 and 390. The scene's four chapters read clearly, and the closing frame with the approved introduction is the best single image in the project (`home--signature--desktop--cp7-p1.png`).
- *Weak:* about 9 screens long. After the scene come the duo, the serif statement, the FAQ and the invite, which read as a conventional landing page. The stage takes the right 2/3 while the step copy floats in an empty left column (`cp0-p0.png`).
- *Most valuable fix:* end the page at the scene's approved state. Fold the duo into the scene's last chapter, and replace the statement + FAQ + invite stack with a single closing line.

**/crm-transformation**
- *Works:* the display-scale left-aligned h1 with gradient fill is confident and unlike baseline. The scene owns the page, and its copy is the baseline h2 sequence.
- *Weak:* the fold has no visual hint of the room to come, only type and a seal in a visible black box. The scene is the same model and camera path as home, so CRM's "relationships" identity is the same animation again.
- *Most valuable fix:* give CRM a different camera path through the same model (for example, start inside the rows at floor level), and drop the boxed seal in favour of the black aperture.

**/revops**
- *Works:* no fake scores. The prioritised lane uses evidence glyphs; the approval gate and stage track are honest, small and clear.
- *Weak:*
  - The fold is the least distinctive. It is a centred stack close to C.
  - The diagrams are small and sit in the right half of otherwise empty sections.
  - The logo box shows.
  - The arc line crosses the invite text.
- *Most valuable fix:* make the approval gate the hero object at scene scale (proposal → gate → approved) so that "prioritisation and approval" is seen in the fold.

**/how-it-works**
- *Works:* the numbered spine with large outlined numerals and a real per-step graph is a sound idea, and it differs from home in tempo.
- *Weak:* the four bordered panels read as a card stack, and the graph is the same one shown twice elsewhere.
- *Most valuable fix:* remove the panel frames and let one continuous still grow down the spine, adding nodes and edges per step, so the four steps are one evolving picture.

**/contact**
- *Works:* truthful, email-first, no fake form. Strong hierarchy: logo, h1, lede, then the address at display scale.
- *Weak:*
  - The serif email clashes with the rest of the type.
  - "Get AI Here" points to `#contact` on the contact page. This matches baseline, but here it is a CTA that goes nowhere.
  - The second half repeats the address twice more.
- *Most valuable fix:* set the email in the display family and remove the redundant hero "Get AI Here". The address is the action.

### Cross-cutting

- **Craft/typography:** spacing and hierarchy are disciplined and small caps captions are tidy. The three-family mix and the boxed-JPG seams are the visible flaws.
- **Clarity:** the four steps (connect → enrich → activate → close) are explained better than in baseline or A, B and C, and every claim carries a "Conceptual illustration" label.
- **Conversion:** a single action is always visible in the dock. Its repetition in hero and invite adds noise, not paths.
- **Accessibility:** structurally good: skip link, one h1, visible focus, no-JS menu, reduced motion honoured, SVG stills with title and desc. Screen readers were NOT RUN.
- **Performance:**
  - Graph JS is about 15 KB gzip and loads only on two routes.
  - 0 idle or offscreen renders (re-run).
  - Inline SVG stills put about 180 KB of raw HTML on home, CRM and HIW.
  - The 348 KB logo JPG is served at every size with no responsive variant, and in the recording the logo paints after first frame.
  - Lab numbers only; real-device performance is NOT RUN.

### Top strengths

1. The home fold: a split h1 around a centred logo, the proposition and CTA in view, on a sculpted field. It is original and it is on-brief.
2. The signature scene is honest and engineered: it is a pure function of scroll, reversible (28 of 28), has 0 label-label overlaps, a no-JS SVG fallback from the same model, reduced-motion stills, and labelled fiction.
3. The dock: a QAP-specific, keyboard- and touch-complete, no-JS-safe low navigation.

---

## 4. Every non-baseline visible string (from my trace, not the builder's)

Visible HTML/SVG text that is not verbatim baseline:

1. "Skip illustration" (home, CRM). It is also in the builder's list.
2. "· fictional illustrative example" and "Conceptual illustration · fictional illustrative example". These join two baseline fragments with a "·" (stage caption on home, CRM, RevOps, HIW).
3. RevOps composite fiction labels that join dataset strings with "·" or "→":
   - "Lumenfield Energy · New logo"
   - "Elias Brandt · CEO"
   - "Jonah Pike · CTO"
   - "Priya Shah · Founder"
   - "Pilot · Discovery"
   - "Pilot · Qualification"
   - "New logo · Discovery → Proposal · fictional illustrative example"

Re-cased baseline fragments (case or typography only):
- "Prioritized"
- "Proposes an introduction" / "PROPOSES AN INTRODUCTION"
- "EVIDENCE-SUPPORTED LINK"
- "For human approval"
- "✓ A rep approves"
- "ACCOUNTS", "CONTACTS", "OPPORTUNITIES"

Accessible-only (not visible):
- aria-label "Conceptual illustration: a proposed introduction waits for human approval, then a rep approves it" (RevOps)
- aria-label "Conceptual illustration: the fictional New logo opportunity moves from Discovery to Proposal" (RevOps)
- aria-label "About the illustration" (HIW)
- nav aria-label "Site" (all routes; not in the builder's list)

Fictional dataset strings: company and person names, roles, IDs A01–O06, and evidence text such as "advisor listing on account record". These are labelled as conceptual illustration and are not baseline by design.

The builder's sign-off list (4 items) is accurate, but it omits the composed caption, the RevOps "·" composites and the "Site" aria-label.
