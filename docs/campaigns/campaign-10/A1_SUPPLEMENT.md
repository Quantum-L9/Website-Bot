# A1 supplemental reference capture — QAP Concept D

Captured 2026-12-04 UTC (04:0x–04:14Z), Playwright headless Chromium, read-only. Same method as [../DOSSIER.md](../DOSSIER.md): desktop 1440x900 fold + full page, mobile 390x844 fold, 4 scroll checkpoints (15/35/55/80% of doc height) with two frames 600 ms apart, bounded DOM/CSS probe. Machine form: [supplement.json](supplement.json) (URL, final URL, HTTP status, UTC per capture, sha256 per screenshot, DOM, frame diffs). Screenshots: `shots/`; crops for reading: `crops/`; scripts: [scripts/acquire_supp.js](scripts/acquire_supp.js), [scripts/build_supp.py](scripts/build_supp.py), diff via [../scripts/diff.py](../scripts/diff.py).

Everything here is research evidence only. No code, CSS, imagery or text from these pages may enter a QAP deliverable. Image URLs were screenshotted as rendered in the browser; raw asset files were not saved.

## Status

| id | approval | URL | HTTP | status | limits |
|---|---|---|---|---|---|
| palantir_fedstart | operator reference (Palantir) | https://www.palantir.com/offerings/fedstart/ | 200 | acquired_with_limits | OneTrust consent banner in fold (desktop bottom-right, 12.5% of viewport; mobile ~half of fold). Declined via "Reject All" after fold capture; mobile fold still overlaid. Video not played. |
| baseten_enterprise | operator reference (Baseten) | https://www.baseten.co/enterprise/ | 307 -> 200 | acquired_redirected | `/enterprise/` redirects to the homepage (curl-verified). Captures duplicate the dossier's Baseten homepage entry; no enterprise page exists at this URL today. |
| karman_awwwards | **NOT operator-approved** | https://www.awwwards.com/sites/the-space-that-makes-us-human | 502 | **blocked** | Egress returned "upstream request failed" (curl: connection reset); retried 04:14Z, same. Only error-text screenshots. |
| karman_img | **NOT operator-approved** | assets.awwwards.com …/media-karmanproject-1.jpg | 200 | acquired_static_image | 1290x700 still; scroll/frame data meaningless (0%). |
| cultnorth_awwwards | **NOT operator-approved** | https://www.awwwards.com/inspiration/webgl-scroll-experience-cult-of-the-north | 502 | **blocked** | Same egress failure. Scroll/WebGL behaviour UNKNOWN. |
| cultnorth_img | **NOT operator-approved** | assets.awwwards.com …/65e33204b6dc6090019174.jpg | 200 | acquired_static_image | 1600x1200 still. |
| constellations_behance | **NOT operator-approved** | https://www.behance.net/gallery/139572063/Constellations | 403 (rendered) | acquired_with_limits | Document status 403 yet gallery rendered fully, no challenge or consent wall. Behance chrome and a sticky Follow/Appreciate toast overlay the imagery. Case-study images, not the live product. |
| constellations_img | **NOT operator-approved** | mir-s3-cdn-cf.behance.net …/8f9e13139572063.623201cf4c065.jpg | 200 | acquired_static_image | 1400x1273 still. |

## Palantir FedStart (operator reference)

**Observed (screens + DOM).**
- Fold: dark charcoal utility bar + nav block (logo top-left, small, ~83x20 px visual; "Get Started" outlined CTA + search + menu at right; second row of 5 nav items) sitting over a white editorial page. H1 "Palantir FedStart" 100px / weight 400 / letter-spacing -2px, Alliance No.2, left-aligned, occupying left ~55%; a 34px-ish intro statement sits in a right column at the same baseline band. Mobile H1 34px.
- Below the fold, a full-bleed dark photographic band with a large blurred wordmark composition.
- On scroll (cp1–cp4) the nav collapses to just logo left + filled "Get Started" + search/menu at right, floating with transparent background; at cp2/cp4 the CTA and logo overlap content (logo tiles, a heading) — header is `sticky`, no backdrop.
- Section rhythm: a full-width 1px rule, then a two-column split — section title left (~50px light), statement paragraph right (~34px). Repeats for "How It Works", "Why FedStart?", "Contact Us".
- "How It Works" is a restrained dashed-outline system diagram (three rounded dashed containers, tiny arrows, monochrome logos) with one caption line.
- "Why FedStart?" pairs arrow-prefixed (↳) feature headings with a before/after comparison table: ruled rows, small-caps row labels, icon per cell, a grey arrow between "Typical" and "FedStart" columns.
- DOM logo heuristic misfired (picked a centred 49x61 svg inside the hero image); logo size above is read from the screenshot.
- 0 canvas, 0 video elements detected in DOM probe (video is an image with play control); frame diffs 0% at all checkpoints → no ambient motion while idle.
- Partner grid: 4-column uniform black squares with white logos, tiny uppercase labels.

**Inference.** Hierarchy is carried almost entirely by type scale contrast (100px vs 16px) and rules, not colour or effects; graphic richness on this page is lower than the homepage in the dossier. The comparison table is the most transferable artifact: a "before → after" grid states the value proposition without prose.

**Transferable principle for QAP.** Use a ruled two-column section grammar (title left, thesis statement right) and an explicit before/after matrix for "CRM as rows → CRM as graph" (e.g., data model, lead routing, attribution, time to insight) with one icon per cell and a single violet arrow between columns.

**Anti-pattern.** A collapsed sticky header with no background that collides with content on scroll; logo-wall grids of identical black tiles that add length without story; a consent banner covering half the mobile fold.

## Baseten /enterprise/ (operator reference — redirected to homepage)

**Observed.** URL 307-redirects to `https://www.baseten.co/`. Fold: white ground, small logo (117x22) top-left, horizontal nav centred, "Log in" + black "Get started" right. H1 104px / weight 400 / -3.1px tracking (beausite), two lines, left-aligned. Below, an isometric tile field (pale green/lilac/peach/blue tiles on a fine grid) with green isometric "server" blocks carrying monospace telemetry text (e.g. requests/min, latency ms, replicas running); customer logo tiles break into the illustration at the lower right. At cp2 a larger isometric cube cluster (black/green/purple) with a white product card overlapping the scene: product name, one-line value, "Featured customer" quote, CTA. Section labels use a black chip with mono caps (":: OUTCOMES") and a left tab list (Reliability/Capacity/Latency/Performance). 3 canvas elements; frame diff 0.21% at cp2 (small canvas animation), 0% elsewhere. Header `fixed` and hidden above viewport (y=-72) while scrolled. Mobile: H1 56px stacked four lines, illustration follows CTAs, hamburger as a heavy black block.

**Inference.** Diagrams read as "system state" because every block carries live-looking numbers; overlapping cards bind narrative copy to a specific part of the diagram.

**Transferable principle.** Render the CRM-to-graph story as a layered isometric/structural scene where each node carries a plausible metric label (record counts, edges, match confidence), and anchor explanatory cards to specific nodes. Hide-on-scroll header keeps the diagram unobstructed.

**Anti-pattern.** Pastel multi-hue tile palette (conflicts with obsidian/violet); logo tiles collaged into the hero illustration so brand proof and product diagram compete.

## The Karman Project — supplemental, NOT operator-approved

Website locator **blocked** (502). Evidence is the single still image only.

**Observed (still).** Dark near-black frame with a soft radial warm glow behind the headline; thin hairline grid dividing the viewport into a left rail (~280px) and content; left rail is a chapter index ("ORIGIN, CH I … CH IV") in small mono caps, active item white, others dimmed; headline "the space / that makes us / human" in very large geometric sans with mixed solid and outline (stroked) words, staggered indents; a curved, bent media ribbon of photos crossing the headline; top bar minimal (ABOUT left, wordmark centre, MENU with a circular control right); "SCROLL TO DISCOVER" and an audio waveform toggle at bottom corners.

**Inference.** Chapter rail + "scroll to discover" imply chapter-paced scroll; the image alone does not prove the motion. Curved media likely WebGL; UNKNOWN.

**Transferable principle.** A persistent chapter index (e.g., Capture / Resolve / Connect / Activate) on a hairline-grid layout to pace the CRM-to-graph narrative; contrast one outline word against solid words for a single emphasis per headline.

**Anti-pattern.** Portrait/photo content and a warm orange glow (off-brand); body copy laid over busy imagery at low contrast (the paragraph over the photos is barely legible).

## Cult of the North — supplemental, NOT operator-approved

Website locator **blocked** (502); scroll and WebGL behaviour UNKNOWN. Evidence is the still image only.

**Observed (still).** Full-bleed deep violet/indigo atmosphere with aurora-like teal-green light streaks and soft volumetric beams; large dark foreground silhouettes (rock, carved forms) at left and right edges create depth; centred condensed display headline in white with a small ornamental rule ("IN THE") between two lines; minimal top-right nav in small caps; centred eyebrow + two-line subhead near the bottom; a scroll-cue icon in a hexagonal outline; two hexagonal icon buttons bottom-right.

**Inference.** Depth comes from three planes (atmosphere, mid-light, dark foreground); this would translate to parallax but is not proven by the still.

**Transferable principle.** Build the hero atmosphere from layered planes in the obsidian→violet range with one cool secondary light, keeping the headline in a calm centre column; foreground "framing" shapes at the edges could be abstract graph structures rather than objects.

**Anti-pattern.** Game-style ornamental display type and decorative hex UI (reads as entertainment, not enterprise RevOps); low-contrast small body text on a mid-tone gradient.

## Constellations — supplemental, NOT operator-approved

**Observed (Behance page + still).** Deep aubergine/violet ground (#1E0F2E-ish by eye; Behance page bodyBg is its own grey #F9F9F9). Case-study frames show an isometric low-poly city rendered monochrome violet, connected by thin white lines between numbered circular nodes (I, II, III), with one active node showing a ring and "Explorer" label; a faint ellipse orbit around a cluster; scattered white star dots in the margins; a framed "device" panel with hairline border and small centred serif wordmark; elegant condensed serif display ("À propos") with a soft glow; small sans body text in a left-bottom column. Later frames switch to pink-paper illustrated story panels. No canvas/video in Behance DOM; frame diffs ≤0.003% (static).

**Inference.** The "constellation" metaphor — stories as nodes, themes as edges — is a direct analogue to records-as-nodes and relationships-as-edges. Monochrome violet geometry keeps depth without hue noise.

**Transferable principle.** Express the CRM-to-graph transformation as a single-hue violet spatial scene where entities light up and connect with hairline edges, one active node at a time with a label; use restraint (one hue, varying value) for depth, consistent with the obsidian/violet brand.

**Anti-pattern.** Literal starfield dots and orbit ellipses as decoration (cliché "space" signalling); switching to an unrelated palette mid-story (the pink panels); serif-with-glow display that would undercut a precise enterprise voice.

## Cross-reference takeaways (inference)

- Operator-approved pages supply structure: ruled editorial grid and before/after matrix (Palantir), metric-labelled system diagrams with anchored cards (Baseten).
- Unapproved supplements only suggest atmosphere and pacing (chapter rail, layered violet depth, node-and-edge metaphor). None of them is design authority; motion claims for Karman and Cult of the North remain UNKNOWN because their pages were blocked.

## Capture index

| id | capture | viewport | scrollY | UTC | sha256 |
|---|---|---|---|---|---|
| baseten_enterprise | [desktop_fold](shots/baseten_enterprise__desktop_fold.png) | 1440x900 | 0 | 2026-12-04T04:11:18.869Z | `50afd4390fd4578d…` |
| baseten_enterprise | [desktop_cp1_a](shots/baseten_enterprise__desktop_cp1_a.png) | 1440x900 | 879 | 2026-12-04T04:11:20.564Z | `afdb834af3991dbc…` |
| baseten_enterprise | [desktop_cp1_b](shots/baseten_enterprise__desktop_cp1_b.png) | 1440x900 | 879 | 2026-12-04T04:11:21.209Z | `afdb834af3991dbc…` |
| baseten_enterprise | [desktop_cp2_a](shots/baseten_enterprise__desktop_cp2_a.png) | 1440x900 | 2051 | 2026-12-04T04:11:22.524Z | `c17025b5db53b9b2…` |
| baseten_enterprise | [desktop_cp2_b](shots/baseten_enterprise__desktop_cp2_b.png) | 1440x900 | 2051 | 2026-12-04T04:11:23.461Z | `87f8238573fca617…` |
| baseten_enterprise | [desktop_cp3_a](shots/baseten_enterprise__desktop_cp3_a.png) | 1440x900 | 3222 | 2026-12-04T04:11:24.542Z | `558891d2bb4adb73…` |
| baseten_enterprise | [desktop_cp3_b](shots/baseten_enterprise__desktop_cp3_b.png) | 1440x900 | 3222 | 2026-12-04T04:11:25.205Z | `558891d2bb4adb73…` |
| baseten_enterprise | [desktop_cp4_a](shots/baseten_enterprise__desktop_cp4_a.png) | 1440x900 | 4687 | 2026-12-04T04:11:26.175Z | `afe40f9a84327b97…` |
| baseten_enterprise | [desktop_cp4_b](shots/baseten_enterprise__desktop_cp4_b.png) | 1440x900 | 4687 | 2026-12-04T04:11:26.857Z | `afe40f9a84327b97…` |
| baseten_enterprise | [desktop_full](shots/baseten_enterprise__desktop_full.png) | 1440x900 | 0 | 2026-12-04T04:11:28.488Z | `1bd2fe9cd297753f…` |
| baseten_enterprise | [mobile_fold](shots/baseten_enterprise__mobile_fold.png) | 390x844 | 0 | 2026-12-04T04:11:33.453Z | `76ce931039cc79b2…` |
| constellations_behance | [desktop_fold](shots/constellations_behance__desktop_fold.png) | 1440x900 | 0 | 2026-12-04T04:12:11.417Z | `644e9758eb8a43c5…` |
| constellations_behance | [desktop_cp1_a](shots/constellations_behance__desktop_cp1_a.png) | 1440x900 | 2673 | 2026-12-04T04:12:12.493Z | `700eab50a1e79638…` |
| constellations_behance | [desktop_cp1_b](shots/constellations_behance__desktop_cp1_b.png) | 1440x900 | 2673 | 2026-12-04T04:12:13.180Z | `700eab50a1e79638…` |
| constellations_behance | [desktop_cp2_a](shots/constellations_behance__desktop_cp2_a.png) | 1440x900 | 6238 | 2026-12-04T04:12:14.154Z | `5a5400370147d9ca…` |
| constellations_behance | [desktop_cp2_b](shots/constellations_behance__desktop_cp2_b.png) | 1440x900 | 6238 | 2026-12-04T04:12:14.815Z | `34aa0a4a792e1a52…` |
| constellations_behance | [desktop_cp3_a](shots/constellations_behance__desktop_cp3_a.png) | 1440x900 | 9802 | 2026-12-04T04:12:15.792Z | `201d815fc1b1a4bc…` |
| constellations_behance | [desktop_cp3_b](shots/constellations_behance__desktop_cp3_b.png) | 1440x900 | 9802 | 2026-12-04T04:12:16.460Z | `67b73127844a9899…` |
| constellations_behance | [desktop_cp4_a](shots/constellations_behance__desktop_cp4_a.png) | 1440x900 | 14258 | 2026-12-04T04:12:17.432Z | `c22fc3d9a52152f0…` |
| constellations_behance | [desktop_cp4_b](shots/constellations_behance__desktop_cp4_b.png) | 1440x900 | 14258 | 2026-12-04T04:12:18.094Z | `c22fc3d9a52152f0…` |
| constellations_behance | [desktop_full](shots/constellations_behance__desktop_full.png) | 1440x900 | 0 | 2026-12-04T04:12:19.965Z | `ed3ea8114218cd3c…` |
| constellations_behance | [mobile_fold](shots/constellations_behance__mobile_fold.png) | 390x844 | 0 | 2026-12-04T04:12:26.391Z | `63257d61ddacac96…` |
| constellations_img | [desktop_fold](shots/constellations_img__desktop_fold.png) | 1440x900 | 0 | 2026-12-04T04:13:04.325Z | `65b917d87e66adbf…` |
| constellations_img | [desktop_cp1_a](shots/constellations_img__desktop_cp1_a.png) | 1440x900 | 0 | 2026-12-04T04:13:05.290Z | `65b917d87e66adbf…` |
| constellations_img | [desktop_cp1_b](shots/constellations_img__desktop_cp1_b.png) | 1440x900 | 0 | 2026-12-04T04:13:05.921Z | `65b917d87e66adbf…` |
| constellations_img | [desktop_cp2_a](shots/constellations_img__desktop_cp2_a.png) | 1440x900 | 0 | 2026-12-04T04:13:06.859Z | `65b917d87e66adbf…` |
| constellations_img | [desktop_cp2_b](shots/constellations_img__desktop_cp2_b.png) | 1440x900 | 0 | 2026-12-04T04:13:07.493Z | `65b917d87e66adbf…` |
| constellations_img | [desktop_cp3_a](shots/constellations_img__desktop_cp3_a.png) | 1440x900 | 0 | 2026-12-04T04:13:08.428Z | `65b917d87e66adbf…` |
| constellations_img | [desktop_cp3_b](shots/constellations_img__desktop_cp3_b.png) | 1440x900 | 0 | 2026-12-04T04:13:09.068Z | `65b917d87e66adbf…` |
| constellations_img | [desktop_cp4_a](shots/constellations_img__desktop_cp4_a.png) | 1440x900 | 0 | 2026-12-04T04:13:10.006Z | `65b917d87e66adbf…` |
| constellations_img | [desktop_cp4_b](shots/constellations_img__desktop_cp4_b.png) | 1440x900 | 0 | 2026-12-04T04:13:10.639Z | `65b917d87e66adbf…` |
| constellations_img | [desktop_full](shots/constellations_img__desktop_full.png) | 1440x900 | 0 | 2026-12-04T04:13:11.476Z | `65b917d87e66adbf…` |
| constellations_img | [mobile_fold](shots/constellations_img__mobile_fold.png) | 390x844 | 0 | 2026-12-04T04:13:15.387Z | `15bdd2c5643c6514…` |
| cultnorth_awwwards | [desktop_fold](shots/cultnorth_awwwards__desktop_fold.png) | 1440x900 | 0 | 2026-12-04T04:11:53.458Z | `6a858f6abe8de8e7…` |
| cultnorth_awwwards | [desktop_cp1_a](shots/cultnorth_awwwards__desktop_cp1_a.png) | 1440x900 | 0 | 2026-12-04T04:11:54.417Z | `6a858f6abe8de8e7…` |
| cultnorth_awwwards | [desktop_cp1_b](shots/cultnorth_awwwards__desktop_cp1_b.png) | 1440x900 | 0 | 2026-12-04T04:11:55.047Z | `6a858f6abe8de8e7…` |
| cultnorth_awwwards | [desktop_cp2_a](shots/cultnorth_awwwards__desktop_cp2_a.png) | 1440x900 | 0 | 2026-12-04T04:11:55.979Z | `6a858f6abe8de8e7…` |
| cultnorth_awwwards | [desktop_cp2_b](shots/cultnorth_awwwards__desktop_cp2_b.png) | 1440x900 | 0 | 2026-12-04T04:11:56.605Z | `6a858f6abe8de8e7…` |
| cultnorth_awwwards | [desktop_cp3_a](shots/cultnorth_awwwards__desktop_cp3_a.png) | 1440x900 | 0 | 2026-12-04T04:11:57.558Z | `6a858f6abe8de8e7…` |
| cultnorth_awwwards | [desktop_cp3_b](shots/cultnorth_awwwards__desktop_cp3_b.png) | 1440x900 | 0 | 2026-12-04T04:11:58.186Z | `6a858f6abe8de8e7…` |
| cultnorth_awwwards | [desktop_cp4_a](shots/cultnorth_awwwards__desktop_cp4_a.png) | 1440x900 | 0 | 2026-12-04T04:11:59.113Z | `6a858f6abe8de8e7…` |
| cultnorth_awwwards | [desktop_cp4_b](shots/cultnorth_awwwards__desktop_cp4_b.png) | 1440x900 | 0 | 2026-12-04T04:11:59.740Z | `6a858f6abe8de8e7…` |
| cultnorth_awwwards | [desktop_full](shots/cultnorth_awwwards__desktop_full.png) | 1440x900 | 0 | 2026-12-04T04:12:00.573Z | `6a858f6abe8de8e7…` |
| cultnorth_awwwards | [mobile_fold](shots/cultnorth_awwwards__mobile_fold.png) | 390x844 | 0 | 2026-12-04T04:12:04.625Z | `3218162a7f99c991…` |
| cultnorth_img | [desktop_fold](shots/cultnorth_img__desktop_fold.png) | 1440x900 | 0 | 2026-12-04T04:12:47.746Z | `a96ac3c12dd40e07…` |
| cultnorth_img | [desktop_cp1_a](shots/cultnorth_img__desktop_cp1_a.png) | 1440x900 | 0 | 2026-12-04T04:12:48.782Z | `a96ac3c12dd40e07…` |
| cultnorth_img | [desktop_cp1_b](shots/cultnorth_img__desktop_cp1_b.png) | 1440x900 | 0 | 2026-12-04T04:12:49.474Z | `a96ac3c12dd40e07…` |
| cultnorth_img | [desktop_cp2_a](shots/cultnorth_img__desktop_cp2_a.png) | 1440x900 | 0 | 2026-12-04T04:12:50.475Z | `a96ac3c12dd40e07…` |
| cultnorth_img | [desktop_cp2_b](shots/cultnorth_img__desktop_cp2_b.png) | 1440x900 | 0 | 2026-12-04T04:12:51.149Z | `a96ac3c12dd40e07…` |
| cultnorth_img | [desktop_cp3_a](shots/cultnorth_img__desktop_cp3_a.png) | 1440x900 | 0 | 2026-12-04T04:12:52.129Z | `a96ac3c12dd40e07…` |
| cultnorth_img | [desktop_cp3_b](shots/cultnorth_img__desktop_cp3_b.png) | 1440x900 | 0 | 2026-12-04T04:12:52.859Z | `a96ac3c12dd40e07…` |
| cultnorth_img | [desktop_cp4_a](shots/cultnorth_img__desktop_cp4_a.png) | 1440x900 | 0 | 2026-12-04T04:12:53.883Z | `a96ac3c12dd40e07…` |
| cultnorth_img | [desktop_cp4_b](shots/cultnorth_img__desktop_cp4_b.png) | 1440x900 | 0 | 2026-12-04T04:12:54.589Z | `a96ac3c12dd40e07…` |
| cultnorth_img | [desktop_full](shots/cultnorth_img__desktop_full.png) | 1440x900 | 0 | 2026-12-04T04:12:55.494Z | `a96ac3c12dd40e07…` |
| cultnorth_img | [mobile_fold](shots/cultnorth_img__mobile_fold.png) | 390x844 | 0 | 2026-12-04T04:12:59.857Z | `f7d84e02e41c0e80…` |
| karman_awwwards | [desktop_fold](shots/karman_awwwards__desktop_fold.png) | 1440x900 | 0 | 2026-12-04T04:11:37.932Z | `6a858f6abe8de8e7…` |
| karman_awwwards | [desktop_cp1_a](shots/karman_awwwards__desktop_cp1_a.png) | 1440x900 | 0 | 2026-12-04T04:11:38.926Z | `6a858f6abe8de8e7…` |
| karman_awwwards | [desktop_cp1_b](shots/karman_awwwards__desktop_cp1_b.png) | 1440x900 | 0 | 2026-12-04T04:11:39.554Z | `6a858f6abe8de8e7…` |
| karman_awwwards | [desktop_cp2_a](shots/karman_awwwards__desktop_cp2_a.png) | 1440x900 | 0 | 2026-12-04T04:11:40.483Z | `6a858f6abe8de8e7…` |
| karman_awwwards | [desktop_cp2_b](shots/karman_awwwards__desktop_cp2_b.png) | 1440x900 | 0 | 2026-12-04T04:11:41.114Z | `6a858f6abe8de8e7…` |
| karman_awwwards | [desktop_cp3_a](shots/karman_awwwards__desktop_cp3_a.png) | 1440x900 | 0 | 2026-12-04T04:11:42.050Z | `6a858f6abe8de8e7…` |
| karman_awwwards | [desktop_cp3_b](shots/karman_awwwards__desktop_cp3_b.png) | 1440x900 | 0 | 2026-12-04T04:11:42.700Z | `6a858f6abe8de8e7…` |
| karman_awwwards | [desktop_cp4_a](shots/karman_awwwards__desktop_cp4_a.png) | 1440x900 | 0 | 2026-12-04T04:11:43.652Z | `6a858f6abe8de8e7…` |
| karman_awwwards | [desktop_cp4_b](shots/karman_awwwards__desktop_cp4_b.png) | 1440x900 | 0 | 2026-12-04T04:11:44.280Z | `6a858f6abe8de8e7…` |
| karman_awwwards | [desktop_full](shots/karman_awwwards__desktop_full.png) | 1440x900 | 0 | 2026-12-04T04:11:45.115Z | `6a858f6abe8de8e7…` |
| karman_awwwards | [mobile_fold](shots/karman_awwwards__mobile_fold.png) | 390x844 | 0 | 2026-12-04T04:11:49.035Z | `3218162a7f99c991…` |
| karman_img | [desktop_fold](shots/karman_img__desktop_fold.png) | 1440x900 | 0 | 2026-12-04T04:12:31.239Z | `06653371b8baab5a…` |
| karman_img | [desktop_cp1_a](shots/karman_img__desktop_cp1_a.png) | 1440x900 | 0 | 2026-12-04T04:12:32.219Z | `06653371b8baab5a…` |
| karman_img | [desktop_cp1_b](shots/karman_img__desktop_cp1_b.png) | 1440x900 | 0 | 2026-12-04T04:12:32.900Z | `06653371b8baab5a…` |
| karman_img | [desktop_cp2_a](shots/karman_img__desktop_cp2_a.png) | 1440x900 | 0 | 2026-12-04T04:12:33.854Z | `06653371b8baab5a…` |
| karman_img | [desktop_cp2_b](shots/karman_img__desktop_cp2_b.png) | 1440x900 | 0 | 2026-12-04T04:12:34.507Z | `06653371b8baab5a…` |
| karman_img | [desktop_cp3_a](shots/karman_img__desktop_cp3_a.png) | 1440x900 | 0 | 2026-12-04T04:12:35.462Z | `06653371b8baab5a…` |
| karman_img | [desktop_cp3_b](shots/karman_img__desktop_cp3_b.png) | 1440x900 | 0 | 2026-12-04T04:12:36.119Z | `06653371b8baab5a…` |
| karman_img | [desktop_cp4_a](shots/karman_img__desktop_cp4_a.png) | 1440x900 | 0 | 2026-12-04T04:12:37.080Z | `06653371b8baab5a…` |
| karman_img | [desktop_cp4_b](shots/karman_img__desktop_cp4_b.png) | 1440x900 | 0 | 2026-12-04T04:12:37.748Z | `06653371b8baab5a…` |
| karman_img | [desktop_full](shots/karman_img__desktop_full.png) | 1440x900 | 0 | 2026-12-04T04:12:38.609Z | `06653371b8baab5a…` |
| karman_img | [mobile_fold](shots/karman_img__mobile_fold.png) | 390x844 | 0 | 2026-12-04T04:12:42.866Z | `1a3ca87dc5850c56…` |
| palantir_fedstart | [desktop_fold](shots/palantir_fedstart__desktop_fold.png) | 1440x900 | 0 | 2026-12-04T04:10:53.624Z | `5ed354d7bd8eee56…` |
| palantir_fedstart | [desktop_fold_after_consent](shots/palantir_fedstart__desktop_fold_after_consent.png) | 1440x900 | 0 | 2026-12-04T04:10:55.609Z | `274a38e65d527985…` |
| palantir_fedstart | [desktop_cp1_a](shots/palantir_fedstart__desktop_cp1_a.png) | 1440x900 | 2069 | 2026-12-04T04:10:57.375Z | `b49215c826fe6124…` |
| palantir_fedstart | [desktop_cp1_b](shots/palantir_fedstart__desktop_cp1_b.png) | 1440x900 | 2069 | 2026-12-04T04:10:58.039Z | `b49215c826fe6124…` |
| palantir_fedstart | [desktop_cp2_a](shots/palantir_fedstart__desktop_cp2_a.png) | 1440x900 | 4827 | 2026-12-04T04:10:59.935Z | `98ae7bd38474214f…` |
| palantir_fedstart | [desktop_cp2_b](shots/palantir_fedstart__desktop_cp2_b.png) | 1440x900 | 4827 | 2026-12-04T04:11:00.580Z | `98ae7bd38474214f…` |
| palantir_fedstart | [desktop_cp3_a](shots/palantir_fedstart__desktop_cp3_a.png) | 1440x900 | 7585 | 2026-12-04T04:11:02.469Z | `69ee290a1654dbbb…` |
| palantir_fedstart | [desktop_cp3_b](shots/palantir_fedstart__desktop_cp3_b.png) | 1440x900 | 7585 | 2026-12-04T04:11:03.127Z | `69ee290a1654dbbb…` |
| palantir_fedstart | [desktop_cp4_a](shots/palantir_fedstart__desktop_cp4_a.png) | 1440x900 | 11032 | 2026-12-04T04:11:05.142Z | `a9072dc6bf5073d9…` |
| palantir_fedstart | [desktop_cp4_b](shots/palantir_fedstart__desktop_cp4_b.png) | 1440x900 | 11032 | 2026-12-04T04:11:05.812Z | `a9072dc6bf5073d9…` |
| palantir_fedstart | [desktop_full](shots/palantir_fedstart__desktop_full.png) | 1440x900 | 1199 | 2026-12-04T04:11:09.063Z | `834c8199c00e2677…` |
| palantir_fedstart | [mobile_fold](shots/palantir_fedstart__mobile_fold.png) | 390x844 | 0 | 2026-12-04T04:11:13.534Z | `9d7a2d8421b4c8e8…` |

Full sha256 values are in supplement.json. Frame diffs (pct of pixels changed >16/255 between frames 600 ms apart):

- baseten_enterprise: {'desktop_cp1': 0.0, 'desktop_cp2': 0.21, 'desktop_cp3': 0.0, 'desktop_cp4': 0.0}
- constellations_behance: {'desktop_cp1': 0.0, 'desktop_cp2': 0.003, 'desktop_cp3': 0.003, 'desktop_cp4': 0.0}
- constellations_img: {'desktop_cp1': 0.0, 'desktop_cp2': 0.0, 'desktop_cp3': 0.0, 'desktop_cp4': 0.0}
- cultnorth_awwwards: {'desktop_cp1': 0.0, 'desktop_cp2': 0.0, 'desktop_cp3': 0.0, 'desktop_cp4': 0.0}
- cultnorth_img: {'desktop_cp1': 0.0, 'desktop_cp2': 0.0, 'desktop_cp3': 0.0, 'desktop_cp4': 0.0}
- karman_awwwards: {'desktop_cp1': 0.0, 'desktop_cp2': 0.0, 'desktop_cp3': 0.0, 'desktop_cp4': 0.0}
- karman_img: {'desktop_cp1': 0.0, 'desktop_cp2': 0.0, 'desktop_cp3': 0.0, 'desktop_cp4': 0.0}
- palantir_fedstart: {'desktop_cp1': 0.0, 'desktop_cp2': 0.0, 'desktop_cp3': 0.0, 'desktop_cp4': 0.0}
