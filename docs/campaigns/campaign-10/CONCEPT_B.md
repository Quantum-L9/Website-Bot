# Concept B: Intelligence atlas

## Thesis
QAP reads like a technical atlas. Each page is a set of numbered plates, and the main plate is an exploded isometric cutaway in which flat CRM rows lift through an enrichment layer into an evidence-linked graph. That graph resolves into one highlighted path, a proposed introduction that a rep approves, and a measured progression track. The brand opens each page as a frontispiece, and the index rail works like the book's thumb index.

## Composition system
- Asymmetric 12-column editorial grid. Each plate is a full-bleed sheet divided by hairline rules, never a card. Plate numbers ("Plate 02") and lettered/numbered callouts tie text to drawings.
- Type: Source Serif 4 (light display serif) for headlines and pull statements, Space Grotesk for plate labels, legends, coordinates and the index, Inter for body text. All three are OFL files copied from the baseline.
- Palette comes from the domain spec (#08060D, #A56BFA, #7C44D6, #D0B0FF, #F4F0FA). Gradient is atmosphere only. The differentiators are the drawings and the typography.
- Rhythm changes from plate to plate: frontispiece, annotated fragment plate, sticky cutaway sheet, two-offering spread with inset drawings (staggered diagonally), a big serif statement, an FAQ ledger, and a coda. On How It Works the cutaway becomes a strip of 4 small multiples rather than repeating the home scene.

## Brand placement
On every route the masthead ("Plate 00") puts the unaltered logo jpg (sha256 `0da4b5b1…`, same bytes) inside an original hairline graticule. The graticule has degree ticks and labels, crosshairs, and a pure-black disc that the logo's own black ground dissolves into, so there is no crop, filter or blend mode. It is 720px on the home page and 480px on inner pages. The h1 sits lower-left and overlaps the graticule's edge. There is no top-left utility logo and no top menu.

## Navigation model
- **Desktop (≥1100px):** a floating, translucent, gradient-edged index rail on the left. It lists the 5 routes (I–V, baseline nav labels, `aria-current="page"`). Under the current route it lists that page's plates as anchor links, each with a live scroll-progress bar and `aria-current="location"`. A "Get AI Here" CTA sits at the foot. Main content is offset by the rail width, so nothing is covered.
- **Mobile/tablet (<1100px):** the rail collapses to a bottom dock with three parts. A `<details>` "Index" disclosure opens upward with all 5 routes and works without JS (Escape closes it, no focus trap). A row of plate ticks acts as anchors and progress meters. A "Get AI Here" button completes the dock. The body has 84px bottom padding.
- The footer repeats all routes.

## Signature interaction: the cutaway (`site/assets/atlas.js`)
- `render(p)` is a pure, deterministic function of scroll progress, projecting a fixed fictional seeded dataset into SVG. The dataset has 6 rows (R01–R06), 6 nodes and 5 evidence edges (E1–E5), using fictional names Aster Co., Borealis Ltd., J. Okafor, M. Lindqvist and R. Tanaka.
- **Layers:**
  - L0 "CRM records": a skewed table with its gaps shown as dashes.
  - L1 "Enrichment": the gaps fill in.
  - L2 "Relationship graph": nodes interpolate up from their source rows, provenance lines stay attached, and evidence diamonds mark each edge.
  - L3 "Action": a proposed introduction with a "Rep approves" stamp, then a progression track running Approved, Follow-through, Progression, Measured.
- **Scroll behaviour:** scroll separates the layers (z), dollies the camera out and rotates it (θ readout), draws the edges and highlights the Aster → Okafor → Borealis → Opportunity path. The numbered key on the right is the plate legend, and the active step is highlighted.
- **Per-route framing:**
  - Home: full 0 to 1 range.
  - CRM Transformation: 0 to 0.8, a different camera, and the enrichment/evidence/dimensional-view copy.
  - AI RevOps: 0.55 to 1, with the camera rotating the other way.
- **Implementation:** a sticky stage with no scroll hijack. It works only on scroll/resize events via rAF and only while an IntersectionObserver reports the section visible, so nothing loops offscreen.
- **Mobile:** one plate at a time. A compact render with larger labels and only active-stage callouts is sticky at the top, and the key items flow beneath it and drive the state.
- **Reduced motion:** the state snaps to the discrete key states (a still sequence), and transitions and smooth scroll are disabled.
- **No JS:** a static final-state SVG is prerendered at build time in both wide and compact versions, and all text is in the HTML.

## How it differs
- **From the baseline:** the baseline is a top-left logo with a top menu, a symmetric hero with a small table-arrow-graph icon, and uniform section rhythm. This concept has a logo frontispiece, a side index rail, precise annotated cutaway drawings that carry the explanation, and editorial asymmetry.
- **From A (centered cinematic orbital constellation with a floating dock):** B is not centered and not a 3D constellation you fly through. It is a static-feeling technical drawing sheet whose layers separate. Navigation is a book-style index rail with per-plate progress, not a floating horizontal dock (it only becomes a bottom bar on mobile).
- **From C (quiet cinematic opening into a chaptered signal-to-action sequence):** B opens loud, with a large brand masthead, not quietly. The explanation lives inside the drawing through a numbered key, legend and coordinate rulers, rather than in chapter text with the graph as a focal visual. The hierarchy is plate-and-legend rather than chapter-by-chapter.

## Risks
- Diagram density: L0/L1 micro-text on desktop is decorative, and the readable labels are the unskewed node, evidence and key labels. On mobile the cutaway is about 48vh tall, so labels are around 12px.
- A tall sticky section (440vh on desktop) makes the full-page screenshots show a long empty band. That is a capture artifact of sticky layout, not what a visitor sees.
- Mobile dock truncates longer route names ("How It…"); the Index disclosure shows the full labels.
- Plate labels such as "Plate 02", "Frontispiece", the θ readout and the "Fictional seeded dataset" caption are structural, invented labels, not sentences. The operator should confirm they are acceptable.
- The home h1 overlaps the graticule's 270° label. This is a deliberate overlap, but a minor collision.

## Content traceability (visible headings → baseline file)
| Concept heading / key text | Baseline source |
|---|---|
| Your CRM has the data. We bring it to life. (h1) | baseline-site/index.html |
| Valuable data, hard to act on (+3 list items, paragraph, "CRM insights rarely…") | index.html |
| Four steps from data to closed deals (+4 step paragraphs) | index.html |
| CRM Transformation / AI RevOps (offering paragraphs), Built around closing deals, Questions (+2 Q&A), Start with a strategy conversation | index.html |
| CRM Transformation (h1), From rows to a relationship graph, Enrichment and evidence, A dimensional view, Where CRM Transformation fits (3 items), CRM Transformation questions, Talk about your CRM | crm-transformation/index.html |
| AI RevOps (h1), Finding the opportunities worth pursuing, Actions with human approval, Moving deals forward, Measuring what actually closes, AI RevOps questions, Discuss AI RevOps | revops/index.html |
| How It Works (h1), The four steps, An illustrative relationship graph, From opportunity to action (fictional example), Where the journey ends, How It Works questions, See where your data could lead | how-it-works/index.html |
| Start the Conversation (h1), Engagement options (and its 5 strict-subset phrases), How to get in touch, Email Quantum AI Partners, Write to us at, ib@quantumaipartners.com | contact/index.html |
| Nav labels Home / CRM Transformation / AI RevOps / How It Works / Start the Conversation; CTA "Get AI Here"; link labels Explore CRM Transformation / Explore RevOps / See How It Works / Back to overview; © 2026 Quantum AI Partners | all baseline pages |
| Graph labels (Account, Contact, Opportunity, works at, advises, Proposed next action, Introduction, Rep approves, Approved/Follow-through/Progression/Measured, CRM records, Enrichment, Relationship graph, Action, Evidence) | word-level subsets of index/how-it-works/revops copy; fictional dataset names labelled "Conceptual illustration · Fictional seeded dataset" |

An automated check (text nodes outside `<svg>`/`<head>` compared against the baseline corpus) found only the structural labels listed under Risks as non-verbatim.

## Functional contract checklist
| Item | Result | Evidence |
|---|---|---|
| 5 routes as real pages with full HTML text | PASS | site/{index,crm-transformation,revops,how-it-works,contact}/index.html |
| Essential content readable with JS off | PASS | js-off/home--desktop--fold.png, js-off/crm-transformation--desktop--signature.png (static prerendered plate and all key text), js-off/crm-transformation--mobile--*.png |
| Keyboard-reachable nav, visible focus | PASS | Playwright Tab order: Skip to content → rail routes → plate links. On mobile the dock `<summary>` is focusable; `:focus-visible` outline in lilac |
| Dock never obscures content | PASS | Desktop: main offset by rail width. Mobile: 84px body padding. No horizontal overflow on any route (capture log) |
| 390px normal-flow fallback | PASS | shots/*--mobile--full.png |
| prefers-reduced-motion still sequence | PASS | Under reduced motion p is only ever a key state: 0.040, 0.040, 0.500, 0.500, 1.000 (tools/capture-log.txt); transitions disabled |
| No scroll hijack, focus trap, autoplay audio, offscreen loops | PASS | Native scroll; rAF only on scroll/resize; IntersectionObserver gates the cutaways; no audio; Escape closes the index |
| One h1 per page, alt text, semantic headings | PASS | grep: h1=1 per page; logo alt="Quantum AI Partners"; SVGs have title/desc |
| AA body contrast | PASS (computed) | Body 10.0:1, muted labels 5.75:1, inactive key text at .72 opacity ≥4.5:1, CTA 5.8:1. No automated axe run: NOT RUN |
| Scene-state progression asserted (not class existence) | PASS | The `data-p`/`data-stage` attributes of the rendered SVG change across checkpoints (tools/capture-log.txt) |
| Logo bytes unchanged | PASS | sha256 identical to baseline-site/images/global-logo.jpg |
| No external URLs, CDN or installs | PASS | The only http strings are inside the OFL licence texts |
| Screenshots: desktop/mobile fold and full ×5 routes, ≥4 signature checkpoints | PASS | shots/ (48 files), including home/crm/revops signature-1..5 desktop and 1..4 mobile |
| Cross-browser (Firefox/Safari), real device, screen reader | NOT RUN | |

## Files
- site/: static pages and assets. Serve with `python3 -m http.server` from site/.
- tools/build.js: regenerates the pages and prerenders the static plates.
- tools/capture.js: Playwright capture. It expects a server on port 8742.
