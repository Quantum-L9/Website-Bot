# Territory C — From signal to action

## Thesis
A quiet brand opening (the locked logo, centred on true black, a slow violet bloom rising beneath the headline) gives way to one story told in four chapters: **Records → Relationships → Evidence → Action**. Each chapter changes typography and layout so the reader feels the data change state. The graph is the focal object of chapters II and III only.

## Composition system
| Chapter | Rhythm / type | Layout |
|---|---|---|
| Opening | Space Grotesk display, mono eyebrow | Centred logo + headline on black; the bloom sits *under* the text so the logo's black JPEG field stays seamless |
| Prologue | Large grotesk statement | Centred lead, then the two offerings joined by a single rule and arrow (no cards) |
| I Records | Monospace headline, mono tick list, tabular-nums ledger | 5/7 split; a real HTML table of 17 fictional rows with the email and "Linked to" gaps showing |
| II Relationships | Grotesk, one large sentence per step | Wide sticky stage (8/12) with a narrow narrative column; the ledger rows morph into nodes and lift into a projected 3D field; edges draw in |
| III Evidence | Source Serif 4 (annotated, editorial voice) | Same stage; the camera (viewBox) moves in to the one evidence path. Other nodes dim. Edge annotations read "works at / advises / opportunity", and a leader-line callout reads "Proposed next action · introduction · awaiting approval by a rep" |
| IV Action | One centred column, very large heading, serif rule | An approval gate: Proposed → **Approved by a person on your team** → outreach or execution. Then "Built around closing deals" |
| After | Mono index | The four steps sit on a horizontal line, and the fourth (Close Deals) is visually terminal. Then a collapsible FAQ and one closing CTA |

Inner pages reuse the four-chapter frame with labels specific to each page:
- `/crm-transformation`: Rows / Graph / Evidence / Hand-off. Same signature stage.
- `/revops`: Prioritize / Approve / Advance / Measure. An ordered queue with "why" reasons and no scores, an approval gate, a pipeline track and a serif measurement statement.
- `/how-it-works`: Connect / Enrich / Activate / Close. Large outline numerals on four rows, then a static close-up plate of the fictional example path, so the homepage scene is not repeated.
- `/contact`: one decisive column with the email set as display type.

## Brand placement
The locked logo file is copied byte-identical (`cmp` verified). It is shown whole and only scaled. On the home page it is the centred focal point at about 44vh. Inner pages carry a smaller centred masthead. There is no top-left utility logo and no top menu.

## Navigation model
An original **floating chapter dock** sits low in the viewport. It is translucent and blurred, with three parts:
1. Chapter segments (I–IV). Each has a progress fill driven by scroll, and the active segment carries `aria-current="location"`.
2. Direct links to the routes (Overview, CRM Transformation, AI RevOps, How It Works).
3. A **Get AI Here** button that goes to `/contact`. This is the always-visible skip path. The opening also has a visible "Skip to contact →" link.

The dock comes first in the DOM, after the skip link, so it is reachable by keyboard right away. Below 1180px the chapter labels collapse to numerals. At 760px and below it becomes a full-width **compact bottom bar** with a page-progress rail, a `<details>` "Pages" menu (works without JS) and the CTA. Content then runs in normal flow.

## Signature interaction
- [`site/assets/graph-core.js`](site/assets/graph-core.js) holds a fixed seeded fictional dataset: 4 accounts, 9 contacts, 4 opportunities, 16 edges, with stable IDs. It defines a **pure** `state(progress)` that returns every rect, edge, label opacity, the camera viewBox and the stage name.
- Progress is a function of scroll position through the sequence section only. The page has no scroll hijack and no animation loop: it renders in at most one rAF per scroll or resize event, so the sequence is reversible.
- The build script ([`tools/build.js`](tools/build.js)) uses the same function to write a static SVG snapshot into the HTML. With JS off, the full graph and highlighted path render, and all narrative text is in the HTML.
- With reduced motion, the stage snaps to one discrete still frame per narrative step (p = 0.12 / 0.42 / 0.68 / 0.94) and the bloom and entrance animations are off.
- On mobile the stage is in normal flow and shows the evidence close-up as a still (p = 0.9).
- The bloom pauses through IntersectionObserver when the opening is off screen.

## How it differs
- **From the baseline:** the baseline has a top-left logo, a top menu, a left-text/right-diagram hero, uniform bordered section cards and a repeated CTA band on every page. C has a centred brand opening, a bottom dock, a different layout per chapter, a single closing CTA plus the dock CTA, and a graph that actually morphs records into relationships.
- **From A (centred orbital constellation, 3D fly-through):** C has no fly-through and no global spectacle. The opening is static and quiet. The graph appears only mid-page as a sticky 2D-projected stage that starts life as a ledger table, and the emphasis is the sequence of states rather than immersion.
- **From B (asymmetric editorial atlas, plates, masthead):** C is linear and chaptered with a chapter-progress dock, not a browsable atlas. Its hierarchy comes from changing type systems per chapter (mono → grotesk → serif → monumental single column) rather than from annotated plates around a masthead.

## Risks
- **Linear scroll length:** the sticky sequence is about 4 × 92vh. Mitigations are the dock chapter links, the "Skip to contact" path, the always-present CTA, short chapters and a mobile layout with no sticky stage.
- **The ledger appears twice on home:** once as the Chapter I table and again as the stage's opening frame. This is intentional, so the rows visibly become the graph, but it could read as repetition.
- **Small text on mobile:** the mobile stage is about 350px wide, so the node and edge labels are small. The meaning is carried by the HTML text beside it.
- **Full-page screenshots** show the sticky stage at its top position only. The scroll checkpoints are the true record.
- **Function labels:** "Skip to contact", the chapter names (Records/Relationships/Evidence/Action and the per-page sets), "Offering one/two", "Begin" and "Pages" are UI and navigation labels, not baseline sentences.

## Content traceability (visible headings → baseline source)
| Visible heading / key text | Baseline source |
|---|---|
| Your CRM has the data. We bring it to life. | index.html h1 |
| CRM Transformation and AI RevOps for B2B revenue teams | index.html |
| Quantum AI Partners helps revenue teams… / CRM Transformation enriches… / AI RevOps then prioritizes… | index.html hero paragraph (split into its sentences) |
| Valuable data, hard to act on (+ list, paragraph) | index.html |
| CRM insights rarely turn into deals… | index.html |
| CRM Transformation (home ch. II, sentences split) | index.html |
| Enrichment and evidence | crm-transformation/index.html |
| In a fictional illustrative example… (+ disclaimer) | how-it-works/index.html "From opportunity to action" |
| AI RevOps (home ch. IV) | index.html |
| Built around closing deals | index.html |
| Four steps from data to closed deals (01–04) | index.html |
| Questions (+ 2 Q&A) | index.html |
| Start with a strategy conversation | index.html |
| CRM Transformation (h1), sub, lead | crm-transformation/index.html |
| From rows to a relationship graph / A dimensional view / Enrichment and evidence / Where CRM Transformation fits / CRM Transformation questions / Talk about your CRM | crm-transformation/index.html |
| AI RevOps (h1), sub, lead; Finding the opportunities worth pursuing; Actions with human approval; Moving deals forward; Measuring what actually closes; AI RevOps questions; Discuss AI RevOps | revops/index.html |
| How It Works (h1); the four steps; An illustrative relationship graph; From opportunity to action; Where the journey ends; How It Works questions; See where your data could lead | how-it-works/index.html |
| Start the Conversation (h1); Engagement options; How to get in touch; Email Quantum AI Partners; ib@quantumaipartners.com (mailto) | contact/index.html |
| Diagram labels (works at, advises, opportunity, Proposed next action, introduction, awaiting approval by a rep, Approved by a person on your team, why: …) | Noun-phrase subsets of the how-it-works fictional example and the index/revops approval sentences. All are labelled "Conceptual illustration" |
| Fictional dataset names (Arden Co., Belmont Labs, J. Mercer, …) | Invented for the labelled conceptual illustration only. No customers are claimed |

## Functional contract checklist
| Item | Result | Evidence |
|---|---|---|
| Five routes exist as real pages with full HTML text | PASS | `site/{index,crm-transformation/index,revops/index,how-it-works/index,contact/index}.html` are generated by `tools/build.js` and all narrative is in the HTML |
| Essential content readable with JS disabled | PASS | `js-off/home--desktop--fold.png`, `js-off/*--stage.png`: the static SVG snapshot (p = 0.96) and all text render |
| Graph renders on /crm-transformation | PASS | `shots/crm-transformation--desktop--seq-*.png` |
| Scroll-driven state is a pure, reversible function of progress | PASS | The capture log shows p = 0 → 1 with stages records / relationships / evidence / action and viewBox zooming 0 0 1000 700 → 234.5 70.9 746.4 522.5. Scrolling back to t = 0.35 reproduces an identical state (p = 0.350, C1 x = 426.9) |
| Keyboard-reachable navigation and visible focus | PASS | The Tab order is skip link → dock chapters I–IV → routes → Get AI Here → Begin → Skip to contact → offerings, each with `outline-style: solid` |
| Dock never obscures content | PASS | Body padding-bottom is dock height + 24px. At page end the footer bottom is at 736px and the dock top at 822px (1440×900) |
| Mobile 390px normal-flow fallback, no horizontal overflow | PASS | `scrollWidth` is 390 on all five routes. The stage is static (not sticky) and the compact bar uses a `<details>` Pages menu (`shots/*--mobile--*.png`) |
| prefers-reduced-motion gives a still sequence | PASS | Discrete frames p = 0.12 / 0.42 / 0.68 / 0.94, no transitions, bloom off (`shots/home--desktop--reduced-motion.png`) |
| No scroll hijack, focus trap, autoplay audio or offscreen loops | PASS (by construction) | No wheel or touch interception and no audio. Rendering happens only in a rAF per scroll or resize event. The bloom is a CSS animation paused by IntersectionObserver when the opening is off screen |
| One h1 per page, alt text, labelled figures | PASS | One `h1` count on each of the 5 routes. Logo alt is "Quantum AI Partners official orbital globe and wordmark". The SVG has title and desc. Every illustration is tagged "Conceptual illustration" |
| AA contrast for body text | PASS (computed by hand, not tool-audited) | Body #F4F0FA and muted #BDB2CF on #08060D are both well above 4.5:1. Dim #8E84A0 (about 5.5:1) is used only for small labels |
| Logo bytes unchanged | PASS | `cmp` against `baseline-site/images/global-logo.jpg` is identical. No crop, filter or blend mode |
| No installs, CDN or external URLs | PASS | `grep` finds external URLs only inside the OFL licence texts |
| Console errors | PASS | 0 page or console errors on desktop and mobile across all routes |
| Automated a11y audit (axe/Lighthouse) | NOT RUN | No tool was available without installs |
| Breakpoints between 760 and 1180 px | NOT RUN | Only 1440 and 390 were captured. The dock labels collapse to numerals below 1180 |
