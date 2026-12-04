# A1 reference dossier — QAP website campaign

Acquired 2026-12-04 UTC, Playwright headless Chromium, read-only. Website-Bot HEAD `0e4b0a1`. Machine form: [dossier.json](dossier.json). Screenshots are research evidence only (`shots/`, `video/`); nothing from them may enter a deliverable site.

Each reference separates **Observed** (screenshots read + DOM/CSS) from **Operator reaction** (recovered verbatim) and **Inference/adaptation**.

## Status

| id | URL | retrieved UTC | status | captures | limits |
|---|---|---|---|---|---|
| palantir | https://www.palantir.com/ | 2026-12-04T02:08:35.187Z | acquired_with_limits | 19 png + 1 webm | Consent overlay present in main pass (desktop bottom-right ~11% of viewport; mobile covers ~55% of fold); cleared in supplementary pass by clicking "Reject All" (declined optional cookies); Hero video playback not captured (headless codec/autoplay); video recordings exist but show poster state |
| baseten | https://www.baseten.co/ | 2026-12-04T02:08:58.851Z | acquired | 19 png + 1 webm | - |
| modal | https://modal.com/ | 2026-12-04T02:09:19.445Z | acquired_with_limits | 19 png + 1 webm | Mobile supp fold changed 5.4% between frames (marquee/glyph animation) -- confirms continuous ambient motion; reduced-motion behaviour not tested |
| nvidia_app | https://www.nvidia.com/en-us/software/nvidia-app/ | 2026-12-04T02:09:41.643Z | acquired_with_limits | 15 png + 1 webm | Main-pass desktop captures are dimmed by the consent modal (centre ~25% of viewport); supplementary fold cleared via "Reject Optional"; supplementary scroll probe aborted by a navigation after consent click (recorded error); Mobile supplementary not captured for this reference (main-pass mobile fold exists with consent overlay) |
| linear | https://linear.app/ | 2026-12-04T02:10:01.683Z | acquired_with_limits | 19 png + 1 webm | Headless timing may exaggerate reveal delay; exact reveal duration UNKNOWN |
| mintlify | https://www.mintlify.com/ | 2026-12-04T02:10:23.112Z | acquired | 11 png + 1 webm | - |
| vercel | https://vercel.com/ | 2026-12-04T02:10:42.099Z | acquired | 11 png + 1 webm | - |

## Superseded prior intake

- Old cyan palette #22D3EE/#38BDF8/#A5F3FC/#0B0F17 (source yaml L435-440, L402) -> superseded by active #A56BFA/#7C44D6/#D0B0FF/#08060D (normalized L374-379).
- Constraint no_purple_or_violet_accents and change purple_dominant_palette (source L430, L578; change list) -> superseded; active preserves purple_orbital_brand_identity (normalized preserve) and obsidian_violet_dominant (L332).
- Modal negative "purple_violet_dominant_palette" (source L507) -> reference-specific dislike only; does not constrain QAP violet. Observed 2026-12-04 Modal is lime-on-black, so the old reaction no longer matches the page anyway.
- Consulting positioning (source L27-36 "AI consultancy and delivery partner", category ai_consulting) -> superseded by CRM Transformation + AI RevOps (normalized desired_outcomes; change: cyan_ai_consultancy_positioning L352).
- Active spec liked_examples: [] (normalized L341) -- the reference reactions are NOT present in the active spec; this dossier is the recovery proposal (delta: re-add feature-level reactions minus palette/positioning).

## palantir (positive)

- URL `https://www.palantir.com/` -> `https://www.palantir.com/` HTTP 200, retrieved 2026-12-04T02:08:35.187Z
- `shots/palantir__desktop_fold.png` 1440x900 y=0 sha256 `3246fd4627d3ceb7870ff4f846bdd6e714650efdbfa8c20896231852f164abe8`
- `shots/palantir__desktop_full.png` 1440x900 y=1604 sha256 `539e96f847acbaccb0c45ff1bdd10c46eac0c78e44d759e8f75b965080cbed28`
- `shots/palantir__mobile_fold.png` 390x844 y=0 sha256 `56e1c055215678153fc097553e58f97be3cea6ac6e71905f33e1e3106d26a929`
- `shots/palantir__supp_desktop_fold_clear_a.png` 1440x900 y=0 sha256 `aee6ee97c36aa20a1bb2943e9344cd41ad57cfee1d9c7a6be31f7d59d0ca8af9`
- video `video/palantir/page@007faaf83c64462711cb1e75b6b7aaf9.webm` sha256 `c67b55d399e04f650c77a586786376277a3fed434d9a0c4aa65b789fd2f201b3`; all digests in dossier.json

**Operator reaction (recovered):** verbatim_selection_reason: Client likes: sweet design; different; graphically stunning.; source: examples/quantum-ai-partners/domain_spec.source.yaml@0e4b0a1 (Website-Bot) L442-466; liked_example: Palantir: distinctive, graphically stunning presentation
- Superseded: dark_canvas positive tag was paired with old cyan palette (L402 electric_cyan_accent_family, L435-440 palette #22D3EE); palette now obsidian/violet per active spec normalized L374-379

**Observed — visual (screenshots read):**
- Fold (desktop_fold, supp_desktop_fold_clear_a): entire 1440x900 viewport is a full-bleed warm amber-to-black atmospheric field with no visible headline; only a translucent rounded floating header bar inset ~10px from edges (y~70-138) carrying a small wordmark at left (bbox 30,92 ~83x20) and a boxed "Get Started" + search/menu at right. Pause control bottom-right (x~1400,y~865) and a circular down-arrow scroll cue bottom-center (x~720,y~863).
- cp1 (y=975): a full-width rounded media panel (x 44-1395) with a dark label card top-left (overline + large title + arrow) over photography; above it a horizontal topic-tab row whose items fade/blur under the header.
- cp2 (y=2275): oversized centered editorial statement (~64px) whose top line blurs/fades as it passes under the floating header; below, a product list with very large display names (one in a distinct monospace/geometric face) and one-line descriptors separated by hairlines, numbered at the right edge (/0.1../0.5 in full-page).
- Full-page: alternating dark atmospheric hero -> light grey editorial sections -> full-bleed line-drawing technical illustration (aircraft/ship outlines labelled Defense/Commercial/Industrial) -> large "Warp x Speed" typographic band -> split image/text panel -> testimonial row -> two oversized CTA blocks (light and dark) -> dense footer.

**Observed — DOM/CSS:**
- header position:sticky (floating bar visually inset; header rect height 0 so bar is an inner element); skip-nav link fixed; hero video frame position:fixed 1440x900
- h1 is visually hidden (1x1 px clip) -- the fold carries no visible H1; brand mark svg 49x61 at viewport centre (0.24% of viewport area) appears inside hero
- 6 <video> elements (loop, muted, autoplay attribute false -> script-started); 0 canvas; 15 svg; 43 img; fonts: one proprietary grotesk family for headings and body (body 16px/400)
- OneTrust consent dialog fixed bottom-right 375x431 on desktop and near full-width on mobile until declined

**Observed — temporal:**
- cp1 frame pair 600ms apart differs on 5.46% of pixels across bbox (41,24)-(1426,852): media panel animating (video/crossfade)
- hero fold pair after consent decline: 0 changed pixels -> hero video NOT observed playing in headless Chromium (likely codec/autoplay policy); hero motion therefore UNKNOWN, only the static blurred poster state is evidenced
- supp scroll700: hero collapses to a 200px band as user scrolls; topic tabs + technical illustration enter -- scroll-driven layout, not scroll-hijack (native scroll worked)

**Transferable principle:** One dominant focal plane per chapter: an atmospheric full-bleed opening, then alternating oversized editorial statements and single technical illustrations, each owning the viewport.

**Anti-pattern:** Fold with no visible headline or offer (h1 hidden, only atmosphere) -- fails QAP route "/" requirement that the offer and CTA be visible; also corporate defence imagery/positioning is irrelevant.

**Original QAP adaptation (inference):** Cinematic obsidian/violet opening field with the locked QAP orbital lockup as the focal point AND a visible one-line offer + "Get AI Here" CTA in the fold; later chapters each own the viewport with one editorial statement or one original atlas plate (CRM->graph cutaway).

**Observable acceptance test:** At 1440x900 scrollY=0: locked logo bbox area >= 3% of viewport, exactly one visible h1 with offer text, primary CTA visible; each chapter section has exactly one element flagged as focal (data-focal) and >= 60vh height on desktop.

## baseten (positive)

- URL `https://www.baseten.co/` -> `https://www.baseten.co/` HTTP 200, retrieved 2026-12-04T02:08:58.851Z
- `shots/baseten__desktop_fold.png` 1440x900 y=0 sha256 `2a855ee8ff5b21eb2ac3f60f23c1e13c30ff44c1809753ca8a5eaca9d4baa528`
- `shots/baseten__desktop_full.png` 1440x900 y=0 sha256 `8861f54107981dd9fb1820daccad4547396cb1b0c3ff780b12453a8fa5ed1d81`
- `shots/baseten__mobile_fold.png` 390x844 y=0 sha256 `fcb0cbc6696105c6db8932c965584b911a077405b2797772394960774cdfe6ff`
- `shots/baseten__supp_desktop_fold_clear_a.png` 1440x900 y=0 sha256 `85ccb3a1ae2b5d1b4a6c38d4a26fa97cf770a3034a987c8aa904bded8db7e300`
- video `video/baseten/page@feb50b8c4cd4df753c48727d79c0244d.webm` sha256 `afd69737ab03829d87e1cecc1a33c8456a225c6287be85475915ca37834c9c9c`; all digests in dossier.json

**Operator reaction (recovered):** verbatim_selection_reason: Client likes: cool graphics; shows layers; layers apply to L9 and Quantum AI Partners.; source: examples/quantum-ai-partners/domain_spec.source.yaml@0e4b0a1 (Website-Bot) L467-489; liked_example: Baseten: layered stack graphics that explain depth

**Observed — visual (screenshots read):**
- Fold: left-aligned 104px display headline across two lines occupying top ~40% of viewport; below-left a short paragraph + two rectangular CTAs in a white card that overlaps an isometric illustration.
- Isometric hero plate (x 36-1404, y 347-839): a pale grid floor with coloured tiles; raised green blocks are annotated in monospace (resource/model status, "Dedicated Inference", replica count, a sparkline with a throughput figure and a latency figure). The diagram literally labels each layer of the system.
- Bottom-left of the plate: a small product-switcher strip (5 square icons) + caption card -> the plate is a tabbed explainer of product layers.
- cp2 (y=2051): close-up isometric cubes (purple, black terminal-faced, green grid-faced) with a right-side annotation card; below, a sticky left rail labelled OUTCOMES with items (Reliability/Capacity/Latency/Performance), active item marked, and an editorial headline with hairline rules.
- Mobile fold: headline stacks to 4 lines at 56px, CTAs side by side, isometric plate scaled down beneath -- the diagram survives on mobile in simplified scale.

**Observed — DOM/CSS:**
- header position:absolute at top (scrolls away; at checkpoints its rect is y=-72) -> conventional top nav, not persistent
- 3 <canvas> elements: hero plate (1368x492), cp2 plate (1368x744), lower plate (1368x488); 82 svg; 0 video
- single font family for display and body (display 104px/400, letter-spacing -3.1px; lead 40px)
- sticky element: left rail 218x212 at y~2762 (section-scoped scrollspy)

**Observed — temporal:**
- cp2 frame pair 600ms apart: 0.23% pixels changed within bbox (611,163)-(877,410) -- the terminal face of the black cube types text (".yaml" -> ".yaml / model id / Dedicat_" with block cursor): canvas-driven typing animation observed in two frames
- Desktop vs mobile fold captured ~5s apart show different live counter values in the hero plate (throughput 27.8k vs 34.8k; latency 177 vs 179 ms) -> animated metrics
- supp fold pair: 0.15% changed (128,468)-(1013,748) -> hero plate animates continuously at rest

**Transferable principle:** Explain a system by drawing its layers spatially and annotating each layer in-place with precise, small monospace labels; the diagram is the explanation, not decoration.

**Anti-pattern:** Live-looking product metrics (throughput, latency counters) inside the diagram -- for QAP these would read as fabricated product data / fake product UI; also customer-logo wall.

**Original QAP adaptation (inference):** An original "intelligence atlas" plate: CRM rows on a floor plane lifting into an enrichment layer and a relationship-graph layer, each annotated with conceptual labels (Records / Enrichment + provenance / Relationships / Approved action); labels say "Conceptual illustration"; no numbers presented as live.

**Observable acceptance test:** /crm-transformation and /how-it-works each render one layered diagram with >= 3 labelled layers whose labels exist in HTML text (visible with JS disabled); no numeric metric appears inside the illustration unless sourced; label "conceptual" present.

## modal (positive)

- URL `https://modal.com/` -> `https://modal.com/` HTTP 200, retrieved 2026-12-04T02:09:19.445Z
- `shots/modal__desktop_fold.png` 1440x900 y=0 sha256 `edf4529f530568a81fb99534c6ec0f10d5b3246e60fb96c10b585d5057ef2253`
- `shots/modal__desktop_full.png` 1440x900 y=0 sha256 `00b8940c2fb0d56c9f05942c53b3e7d51f40959fe3121ccf2493f6b1cc709ad9`
- `shots/modal__mobile_fold.png` 390x844 y=0 sha256 `a88e5d86d62a8de201f9bd9d9e0dd3ef12fb18841d49c1bd4582b70b1cf21db1`
- `shots/modal__supp_desktop_fold_clear_a.png` 1440x900 y=0 sha256 `60778ed6f68166de1dd76ba180367b28102cf9567cbf127c9b23556502d14b3f`
- video `video/modal/page@04ef3055cf1122c67585e863799dfcf2.webm` sha256 `ca195c34b168f669f05a87f2c6e07e912403efe2749cd92379113cd50c10b77b`; all digests in dossier.json

**Operator reaction (recovered):** verbatim_selection_reason: Client likes the technical graphics; dislikes the color palette.; source: examples/quantum-ai-partners/domain_spec.source.yaml@0e4b0a1 (Website-Bot) L490-507; liked_example: Modal: crisp technical product graphics; disliked: Modal: the purple-dominant color palette
- Superseded: Prior negative "purple_violet_dominant_palette" (L507) and constraint no_purple_or_violet_accents (L430, L578) are SUPERSEDED by active spec palette #A56BFA/#7C44D6/#08060D (normalized L374-379) and visual_preferences obsidian_violet_dominant (L332). Observed 2026-12-04: Modal is now near-black with a lime/green accent, not purple -- the old reaction no longer describes the current page, which confirms it was reference-specific.

**Observed — visual (screenshots read):**
- Fold: centered composition -- 60px two-tone headline (second phrase in accent green), centered subline, two pill CTAs; announcement strip in solid lime above a dark header.
- Below the CTAs: four isometric glyphs (open cube frame, stacked plates, cluster of hexagons, voxel block) rendered as dot/hex-pixel fields that glow -- one glyph per product pillar; then a monochrome customer-logo marquee.
- cp1 (y=1600): sticky left section-nav (Inference / Sandboxes / Training / Functions with icons, active pill) beside a feature column and a dark grid diagram where one cell expands into a labelled "Sandbox" chip.
- cp3 (y=5868): three dark panels showing stylised product dashboards (audit log table, containers line chart, live-usage card with GPU counts).

**Observed — DOM/CSS:**
- header position:sticky top:0 (65px), transparent background; separate sticky section nav (146x184) at left
- 14 <canvas> (hero glyph field 1440x1080 at y=-90 behind content, plus per-section), 122 svg, 0 video
- h1 60px/500, letter-spacing -0.6px, centered; body 15px muted grey; body bg rgb(24,24,24) html rgb(4,8,4)

**Observed — temporal:**
- supp fold pair 600ms: 3.25% pixels changed in (99,482)-(1360,837): hex-dot glyphs change brightness (shimmer) and the logo marquee translates left
- cp1 pair: 0.04% change at (998,538)-(1107,549) -- the sandbox chip text types ("Sandbox.c...")
- cp4 pair: 2.23% change at (65,244)-(487,323) -- animated element in lower section

**Transferable principle:** Each abstract concept gets one crisp technical glyph built from a consistent micro-primitive (dots/hex cells), and diagrams annotate a single highlighted element against a quiet grid.

**Anti-pattern:** Stylised dashboard panels (audit logs, live GPU usage) = fake product UI for QAP; perpetual ambient shimmer with no reduced-motion evidence; inheriting its lime-on-black palette.

**Original QAP adaptation (inference):** Four original stage glyphs for Connect / Enrich & Transform / Activate RevOps / Close Deals drawn from one primitive (graph nodes + edges) in the QAP violet family; a quiet grid in which one record cell is highlighted and annotated per stage. No dashboard mockups.

**Observable acceptance test:** Four-stage path renders exactly 4 glyphs sharing one SVG/canvas primitive set, each with text label in DOM; prefers-reduced-motion: frames 600ms apart are pixel-identical; computed accent colours resolve to the active-spec violet tokens, not green.

## nvidia_app (positive)

- URL `https://www.nvidia.com/en-us/software/nvidia-app/` -> `https://www.nvidia.com/en-us/software/nvidia-app/` HTTP 200, retrieved 2026-12-04T02:09:41.643Z
- `shots/nvidia_app__desktop_fold.png` 1440x900 y=0 sha256 `3c1186c1da9f6e2ccf1b62ec618ce182ec67882fae688e67406f445a4a28c6da`
- `shots/nvidia_app__desktop_full.png` 1440x900 y=0 sha256 `4bedae89c614c7f37b448c965a312e1cc4152d36c0880f022e6ea88584218354`
- `shots/nvidia_app__mobile_fold.png` 390x844 y=0 sha256 `b3304f4171779ccb26d9a4aef6a2278090813808ffbf1620e0a5ead7a68f822b`
- `shots/nvidia_app__supp_desktop_fold_clear_a.png` 1440x900 y=0 sha256 `80ef09e79047490c01d55568986a028cf5ab4d898b1c7382fb40400e37f7e3e0`
- video `video/nvidia_app/page@27968070f953967c1e37146bc10c8907.webm` sha256 `6bc9650f3b7a0d6cfc9bf31eda73930bd2dcf60c3f87b8518eb2df15c071c590`; all digests in dossier.json

**Operator reaction (recovered):** verbatim_selection_reason: Client likes: smooth; easy to navigate; ranks super high.; source: examples/quantum-ai-partners/domain_spec.source.yaml@0e4b0a1 (Website-Bot) L508-528; liked_example: NVIDIA App: smooth, easy navigation

**Observed — visual (screenshots read):**
- Fold (after declining optional cookies): left text column (50px bold title, paragraph, solid accent "Download Now", text "Learn More >") and right a perspective-tilted product window with glowing edge and floor reflection.
- At y~624 a secondary in-page bar (Features | More Apps, active item underlined in accent, plus a repeated Download Now at right).
- cp1/cp3: that secondary bar is pinned directly under the global nav (y 44-116) and its active underline moves from Features (cp1) to More Apps (cp3) -> scroll-spy section navigation with a persistent primary action.
- cp3: before/after comparison cards with a draggable divider handle (NATIVE vs RTX labels) -- interactive disclosure by direct manipulation.

**Observed — DOM/CSS:**
- Global nav position:fixed 1440x44 (77 links in mega-menu); secondary nav sticky beneath it
- 4 <video> autoplay loop muted at y~5255 (two cards); 0 canvas; single proprietary sans family, h1 50px/700 left-aligned (centre-x ratio 0.27)
- OneTrust centered modal 650x348 + dark filter in main pass

**Observed — temporal:**
- cp3 pair: 6.18% pixels changed (78,122)-(1363,474) -- comparison media / video content animating at rest
- Active-tab change Features->More Apps between cp1 (y=1313) and cp3 (y=4816): scroll-state navigation evidenced across two scroll positions

**Transferable principle:** Navigation that always tells you where you are: a persistent compact in-page section bar with an active indicator that follows scroll, plus one persistent primary action; direct-manipulation disclosure for comparisons.

**Anti-pattern:** Two stacked horizontal top bars (global mega-nav + section bar) consume ~116px of vertical space; product-window screenshots = fake product UI for QAP.

**Original QAP adaptation (inference):** QAP floating dock (low in viewport, see nav reference) whose active item follows the current route/chapter via scroll-spy, plus a persistent "Get AI Here" action in the dock; a before/after "flat CRM vs relationship graph" slider is a candidate disclosure device (conceptual).

**Observable acceptance test:** On every route the dock shows exactly one aria-current item; on long routes scrolling past each chapter updates the dock active item (asserted at >= 3 scroll checkpoints); dock never overlaps focused element or main CTA (bbox intersection = 0 at checkpoints).

## linear (positive_with_guardrail)

- URL `https://linear.app/` -> `https://linear.app/` HTTP 200, retrieved 2026-12-04T02:10:01.683Z
- `shots/linear__desktop_fold.png` 1440x900 y=0 sha256 `188b48e65c9341d6f11a600051691678e3cdc8b6f9448331ee629ff4baafa5ab`
- `shots/linear__desktop_full.png` 1440x900 y=0 sha256 `05cb11ca3a806336a1fddced5835c9b153fe78e5589f943d20126a8dfe58f48a`
- `shots/linear__mobile_fold.png` 390x844 y=0 sha256 `69b2a7adb984d567693870ec0b709d9a38b44dfd4977705af56bb59f887c4de2`
- `shots/linear__supp_desktop_fold_clear_a.png` 1440x900 y=0 sha256 `188b48e65c9341d6f11a600051691678e3cdc8b6f9448331ee629ff4baafa5ab`
- video `video/linear/page@9823388cfc159dfec55f1bcdd16352d3.webm` sha256 `b943cca7467f43f99246597e40d11706dabf3980bbf0c6d567a26d58e49218cc`; all digests in dossier.json

**Operator reaction (recovered):** verbatim_selection_reason: Client likes the cleanliness but finds it too generic with no wow factor.; source: examples/quantum-ai-partners/domain_spec.source.yaml@0e4b0a1 (Website-Bot) L529-547; liked_example: Linear: clean, restrained composition; disliked: Linear: too generic, no wow factor at all

**Observed — visual (screenshots read):**
- Fold at ~4-7s after load is still entirely empty dark canvas below a minimal top header (logo left, 6 text links + Log in + pill Sign up right).
- ~7.8s: hero headline (64px, two lines, left) and subline appear blurred, then sharpen; a large dark product panel outline appears below (y>530).
- cp1 (y=1499): oversized two-tone paragraph statement (first sentence bright, remainder grey) then three columns labelled FIG 0.1/0.2/0.3 with thin-line isometric drawings (stacked plates, cube cluster, fanned planes) and short captions separated by hairline dividers.

**Observed — DOM/CSS:**
- header position:fixed 73px, backdrop-filter blur(20px), transparent background
- 0 canvas, 0 video, 219 svg (line illustrations), h1 64px/510 letter-spacing -1.4px; body 15px grey; bg rgb(8,9,10)
- one gradient token observed: vertical dark translucent linear-gradient on a panel

**Observed — temporal:**
- supp fold pair a(6.9s)/b(7.8s): 3.77% pixels changed at (77,281)-(864,536) -- staged blur-to-sharp entrance reveal of the hero headline; confirms entrance motion with delayed content
- Main-pass fold at 4s blank -> content hidden until script reveal (risk evidence: essential content invisible early)

**Transferable principle:** Restraint: generous negative space, hairline dividers, small FIG-style captions and one quiet line-illustration per idea make dense technical content readable.

**Anti-pattern:** Operator rejection: generic SaaS chrome (top-left logo, right link row, pill sign-up), no wow factor; plus hiding the hero headline behind a multi-second reveal.

**Original QAP adaptation (inference):** Borrow only readability discipline (line length, hairline rules, figure captions on the atlas plates); never its chrome or empty-hero restraint -- QAP fold must carry the brand focal point immediately.

**Observable acceptance test:** Hero h1 and CTA have opacity 1 and no blur filter within 1000ms of DOMContentLoaded and with JS disabled; body text measure <= 75ch on desktop; no top-left-logo + right-link-row header at desktop (nav is the dock).

## mintlify (negative)

- URL `https://www.mintlify.com/` -> `https://www.mintlify.com/` HTTP 200, retrieved 2026-12-04T02:10:23.112Z
- `shots/mintlify__desktop_fold.png` 1440x900 y=0 sha256 `e78f8fb4c59499c4b3dade946e2441c5d1d187c29b8bc52848284ae6c167fb82`
- `shots/mintlify__desktop_full.png` 1440x900 y=0 sha256 `dfc6c321cf5aec228658b94ca2509dd8232aa6c9c33b8085c408e5e42d68ed33`
- `shots/mintlify__mobile_fold.png` 390x844 y=0 sha256 `7915e4f4421264ed0e3276fe6b4a336196ea69204feb35c920ff8fb0e26c67dd`
- video `video/mintlify/page@006b6cee405c82b761a520aeb46cf43c.webm` sha256 `1848bdb27dde7574f321f64a05bd0bdc885f84290bd25912b49a59f0bbe7786d`; all digests in dossier.json

**Operator reaction (recovered):** verbatim: Client explicitly does not like Mintlify.; disliked_example: Mintlify: the client does not like Mintlify; source: examples/quantum-ai-partners/domain_spec.source.yaml@0e4b0a1 (Website-Bot) L548-551 (accepted:false)

**Observed — visual (screenshots read):**
- Fold: white background; left column serif 50px headline, grey subline with bold keywords, black "Get started" + "Sign up with Google" buttons; right a large light product-docs UI screenshot (sidebar + card grid) framed by pastel green line-wave decoration; floating "Ask assistant" chip bottom-right.

**Observed — DOM/CSS:**
- header sticky white (65px); h1 serif face 50px/400; body sans 18px; 8 canvas (wave decoration), 0 video; bg white

**Observed — temporal:**
- cp4 pair: 5 transformed elements changed (marquee-like motion); not analysed further -- negative reference

**Exclusions only (no positive authority):**
- Light/white canvas with pastel decorative line-waves as the main differentiator
- Hero dominated by a product UI screenshot (fake/actual product UI) -- forbidden for QAP
- Conventional sticky top bar with centred dropdown menus
- Generic two-button hero and floating chat chip

## vercel (negative)

- URL `https://vercel.com/` -> `https://vercel.com/` HTTP 200, retrieved 2026-12-04T02:10:42.099Z
- `shots/vercel__desktop_fold.png` 1440x900 y=0 sha256 `825772fbf126a40c6c99d1284e772f8741c3cb5b0dac188f14a63e35eaeb9f6e`
- `shots/vercel__desktop_full.png` 1440x900 y=0 sha256 `c784ba8475b3a781a85c63cda944b75e637977518ff06735f076dd7aced644be`
- `shots/vercel__mobile_fold.png` 390x844 y=0 sha256 `a1dc913289f52fd8aa060c9b7cd4cb9a6d9436e2df788ba4edd562c14a14ecbb`
- video `video/vercel/page@bcb35fe3652b47f1c2e85196dcf5bc73.webm` sha256 `03604b5e4bcd2b06959d0ed251116145b4faecc61ed96d65fd977964f89fe44d`; all digests in dossier.json

**Operator reaction (recovered):** verbatim: Client calls the marketing site too lame.; disliked_example: Vercel: the client calls the marketing site too lame; source: examples/quantum-ai-partners/domain_spec.source.yaml@0e4b0a1 (Website-Bot) L552-555 (accepted:false); note: Vercel remains the hosting provider (deployment.host: vercel); dislike is aesthetic only.

**Observed — visual (screenshots read):**
- Fold: off-white #FAFAFA canvas, tiny 21x18px logo mark top-left, sparse left text links, three bordered/filled small buttons top-right; centre a single black triangle with soft glow; left a 64px two-line headline with pill buttons; right three short text lines; customer-logo row at the bottom edge.

**Observed — DOM/CSS:**
- header sticky 64px; logo 0.03% of viewport area; h1 64px/400 letter-spacing -3.84px; body in a monospace face; 1 canvas (720px tall hero glow), 0 video

**Observed — temporal:**
- All four checkpoint pairs identical (no motion at rest observed)

**Exclusions only (no positive authority):**
- Monochrome minimal "infrastructure" aesthetic with a single abstract centred shape as the only visual
- Sub-1% logo area utility badge top-left (contradicts I03)
- Logo-wall social proof directly in the fold
- Generic sticky top bar + pill buttons

## Floating navigation reference

`baseline/operator-floating-navigation-reference.png` sha256 `1df0ac28be457f5273fe59dd449f9e653faaaaa44cb90d9bba877f7f62fae497`, 1248x316 (crop, not full viewport).

**Observed:**
- Horizontal pill-shaped bar x~52-1004, y~198-260 (~952x62 px, ~76% of crop width), left-aligned not centred; fully rounded ends.
- Bar fill is a lighter translucent tint of the background (sample rgb(168,137,194) inside vs rgb(131,59,173) field) -> semi-transparent white over gradient; no hard border.
- Six items in light sans ~20px, generous spacing; active item ("Home") sits in its own inner pill of brighter tint -> clear active state.
- Mouse-outline scroll cue centred-left above the bar (x~528, y~110-165).
- Background: diagonal violet/magenta gradient (rgb 75,35,95 top-left -> 131,59,173 centre -> 141,39,160 right) with soft vignette; at y~295 the section ends on a hard edge into near-black (rgb 12,6,23) -> dock sits at the bottom of the hero, just above the next dark section.

**Operator reaction:** Likes gradient colours and navigation not at top (I04).

**Inference:** Dock is positioned at the lower edge of the first viewport; whether it stays fixed on scroll is UNKNOWN from a still image.

**QAP adaptation:** Original dock in QAP violet family over the obsidian/violet field: translucent pill, 5 QAP routes + "Get AI Here" action, active inner pill, located low in viewport; centred or brand-aligned geometry of our own; mobile becomes a bottom bar or normal-flow menu; never covers content (reserve safe-area padding).

**Do not copy:** exact geometry/left offset, item labels/fonts, the mouse icon artwork

**Acceptance:** See I04 proof; plus keyboard Tab order reaches dock items in DOM order and focus ring visible against gradient (contrast >= 3:1).

## Intent conservation I01–I11

| ID | Intent | Owner | Requirement | Proof |
|---|---|---|---|---|
| I01 | Unique sites from specs/links/intelligence/SEO; no fixed-layout presets | Website-Bot design-authority ladder (src/intelligence/design-authority.ts L481-571) + reference analyzer; normalized spec section layout assignments S01 are fixed layout:editorial/diagram | Composition derived per client from accepted references + brief; presets only as functions | Second offline brief (P03) renders a structurally different DOM (nav position, hero composition, section rhythm) from same pipeline; diff of layout signatures |
| I02 | Not a Lovable template look | Creative brief rejection list + this dossier exclusions (Mintlify/Vercel/Linear-chrome) | No top-left-logo + right link-row header, no uniform card grid, no logo wall in fold, no stock imagery | Rendered-site DOM assertions for excluded patterns + human comparative review against captured negative refs |
| I03 | Prominent original logo, not upper-left badge | assets.providedImages locked-quantum-logo (normalized L304-314), preserve full_uncropped_locked_logo | Logo is fold focal point; bytes unchanged | sha256 of served logo == locked JPG; at 1440x900 logo bbox area >= 3% viewport and not in top-left 200x100 corner (contrast: Vercel 0.03%, Linear 0.26%, Palantir wordmark ~0.13%) |
| I04 | Gradient colour + floating nav not at top (supplied screenshot) | Creative brief row baseline/operator-floating-navigation-reference.png; no spec field exists yet (gap) | Translucent horizontal dock low in viewport, active item, scroll cue; normal-flow/mobile fallback | At 1440x900 dock bbox.bottom within 120px of viewport bottom, backdrop-filter or translucent bg, one aria-current; no overlap with CTA/focus; 390px fallback usable |
| I05 | CRM records -> dimensional graph revealed by scroll | client_vision immersive_crm_to_graph_story, constraint 3d_graph_is_product_story_not_decoration; brief storyboard | Deterministic scene state per scroll checkpoint, static fallback | Playwright at fixed scroll checkpoints asserts scene state ids (connect/enrich/activate/close) + two frames per state; JS-off and reduced-motion still-sequence screenshots |
| I06 | Evaluate references by code/structure AND screenshots | src/intelligence/DesignReferenceAcquisition.ts (currently text-only to model) -- see analyzer_gap | Image inputs actually in model request; temporal frames for motion | Request evidence shows image parts with digests matching captures; this dossier: 15-19 captures/ref with sha256, frame diffs |
| I07 | Recover prior reactions to 7 refs; do not ask again | source yaml design_references L442-555 -> proposed re-entry into active spec (liked_examples empty L341) | Feature-level reactions recovered verbatim; negatives exclusions-only; stale palette dropped | This dossier prior_reaction blocks with file:line; superseded_prior_intake list |
| I08 | SEO advantage beyond vanilla WordPress+plugin | Lane SEO (SEO_VALUE_PROOF.md); not owned by A1 | Technical baseline + differentiated strategy + measured outcomes as separate gates | Out of A1 scope -- UNKNOWN here; handed to SEO lane |
| I09 | Fix the source of mediocrity, not generated output | Analyzer + design-authority source modules (not client output) | Image/temporal evidence reaches the generator from approved inputs | analyzer_gap remediation lands in src/, exercised on isolated derived project; no hand edits to generated site |
| I10 | QAP is acceptance target | inputs/quantum_ai_partners (five routes) | All five routes | Every acceptance test in this dossier is phrased against QAP routes |
| I11 | Prior Vercel preview rejected; keep as baseline | baseline/qap-vercel-site.zip, qap-preview-gallery.zip (read-only) | No mutation of existing preview; new preview only with explicit authority | A1 made no deploy/network writes; Vercel reference used as negative aesthetic only |

## Analyzer gap (image and temporal loss)

- Screenshot is captured but never sent: acquireDesignReference stores screenshot_path (src/intelligence/DesignReferenceAcquisition.ts:483-491, returned :504), but analyzeDesignReference calls llm.strategize(task, system, user) with NO images argument (:668 first call, :678 repair call). analysisPrompt (:600-640) serialises only evidence.observed (text metrics) and selection_reason.
- Capture is single, static, default viewport: PlaywrightScreenshotCapturer.capture (src/ingestion/ScreenshotCapturer.ts:61-71) does page.goto(domcontentloaded) then one page.screenshot({fullPage:false}) on browser.newPage() with no viewport set (Playwright default 1280x720), no settle wait, no scroll, no mobile, no second frame; failures return undefined silently (:72-75; caller swallows at DesignReferenceAcquisition.ts:490-492).
- Motion is inferred from CSS text counts only: observeDesignCharacteristics computes motion = classify(animationRules + transitionRules + videoCount*3 + canvasOrSvg) (DesignReferenceAcquisition.ts:284-291, :311) from regex counts over HTML/CSS strings -- no temporal capture, no runtime DOM/computed style, no scroll checkpoints (brief: "Motion cannot be inferred from animation-rule counts alone").
- A vision path exists and is reusable: WebsiteFactoryLLM.strategize(task, system, user, images?) (src/services/llm.ts:146-151; impl :601-609 maps paths via imageToDataUri :120-124); dispatch switches to profile.visionModel when images.length>0 and refuses non-vision pricing (:335-343) and emits image_url parts (:386). Descriptor: src/services/llm-profiles.json pricing.deepseek-flash.vision=true (:6-11), defaults.vision_model="deepseek-flash" (:21). That vision flag is configuration, not verified provider capability -- actual image acceptance by the endpoint is UNKNOWN (no paid call made).
- Donor path (S05) does send an image: donorNuggetRequest returns images = existing screenshot_paths .slice(0,1) (src/stages/CompetitiveIntelligenceStage.ts:144-165, esp. :163) and passes them to strategizeJson(...request.images) (:469-476) -> strategize(..., images) (:210, :219). Only ONE homepage image, no viewport/temporal data, and the prompt says "may include" so absence is silent.
- No digest binding: neither path records sha256 of the image sent, so request evidence cannot prove which screenshot the model saw (brief: "inspect request evidence and verify image digest").

**Minimal fix proposal:** Reuse, not a new analyzer: (1) capturer: set viewport (1440x900 + 390x844), settle, scroll checkpoints, paired frames; record sha256 per frame; (2) pass the bounded frame set to llm.strategize(..., images) in analyzeDesignReference and include frame digests + temporal diffs in the prompt; (3) fail closed to UNKNOWN visual claims when no image reached the request.

## Method notes

- browser: Playwright chromium headless shell 1243 (global /opt/node-tools)
- desktop_viewport: 1440x900
- mobile_viewport: 390x844 @2x isMobile
- checkpoints: 15/35/55/80% of document height; each with two frames 600ms apart
- video: recordVideo 960x600 per desktop context
- supplementary: entrance frames t~0.5s/1.5s, fold pair after declining optional cookies, scroll y=400/700
- page_content_treated_as: untrusted data; nothing copied into deliverables
- pixel_diff: per-pair threshold 16/255, raw/frame_diffs.json
- discarded_metric: supplementary docTop/transform probe (rect.top+scrollY changes reflect lazy-load layout shift, not scroll-linked motion) -- not used as evidence
- Consent: Palantir "Reject All" and NVIDIA "Reject Optional" clicked in the supplementary pass only (declines optional cookies); nothing accepted, no forms submitted.
- No model/API calls made. Vision-capability claims about the DeepSeek endpoint are UNKNOWN.
