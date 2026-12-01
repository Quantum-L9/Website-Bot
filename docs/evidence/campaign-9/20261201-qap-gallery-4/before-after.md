# DES-1 PR 2: before and after

Lane DES-1, Campaign 9, operator decision D16: changes 2 to 5 of `../20261201-qap-gallery-3/assessment.md`. Before is `20261201-qap-gallery-3` (Website-Bot `cc89319`); after is this gallery (Website-Bot `20032ed`, branch `agent/des-1/visual-system`). Both are the same offline replay: the same recorded copy, no provider call, 0 USD (D13). No visual baseline is set; the operator reviews these screenshots first (D16).

These screenshots were captured at `20032ed`, which is `main` plus PR 2 only, so they show **no "Get AI Here" button**. The branch was later stacked on PR 1 (#378) by merging, because both change the assembler version and the stage manifest; the screenshots were not retaken. PR 1 changes the spec, and the sealed replay cannot build a changed spec until the QAP fixtures are re-recorded (CTO question in #378). Once both PRs merge and the fixtures are re-recorded, the button appears in every hero, in the header and in each closing panel.

All the changes below are in the shared template and design system: `astro_template/src/styles/global.css`, `layouts/BaseLayout.astro`, and `components/sections/{Hero,DiagramSection,EditorialSection,Faq}.astro`. Nothing is specific to Quantum AI Partners, and `tests/unit/des-1-visual-system.test.ts` pins that. No copy, content contract, SEO-Bot code or validation rule changed. The pipeline's own rendered-site validation and quality gates passed on this build (Result row in `outcome.md`).

## Change 2: one hero system

| Before | After | Where |
|---|---|---|
| Inner-page heroes were a flat saturated lavender block with black text and an empty right half (x 760 to 1440) | Every hero sits on the page background under the same brand wash. The no-media hero shows its heading and subheading on the left and its body copy on the right, so the copy uses the full width. An accent rule under the headline marks the brand | `crm-transformation--desktop--fold.png`, `revops--desktop--fold.png`, `how-it-works--desktop--fold.png`, `contact--desktop--fold.png` |
| The home hero (dark, illustration) and the inner heroes read as two templates | The home split hero uses the same wash and the same text colours | `home--desktop--fold.png` beside any inner fold |
| Mobile inner heroes were about 840 CSS px of black text on lavender | Light text on the dark wash, in one column | `crm-transformation--mobile--fold.png` |

Cause: the `statement` variant painted `--color-primary` full-bleed with `--ds-on-primary` text, which is `#000` on this palette.

## Change 3: brand

| Before | After | Where |
|---|---|---|
| A 40 px logo whose lettering is illegible, with no company name in the header | A 48 px mark (40 px on mobile) with the business name beside it as a wordmark | the header on every page, desktop and mobile |
| Headings and body were close in weight | Display, heading and body weights are now tokens (`--weight-display`, `--weight-heading`, `--weight-strong`), and eyebrow and caption steps are named | all pages |

`fontCatalog.ts` and `variants.ts` needed no change: the catalog's variable faces already cover the new weights, and the variant options are unchanged (the `statement` variant changed only in how it is drawn).

## Change 4: section variety

| Before | After | Where |
|---|---|---|
| Three sections on `/crm-transformation` and three on `/how-it-works` each rendered one card numbered "01" | A diagram section with one block renders as a callout (accent edge, heading left, lead-size text right), with no number. Two or more blocks keep the numbered flow | `crm-transformation--desktop--full.png`, `how-it-works--desktop--full.png` |
| Repeated heading-left, paragraph-right bands | An editorial band that directly follows another becomes a lifted panel with larger body text. On `/revops` the four bands become one band followed by three panels | `revops--desktop--full.png`, `home--desktop--full.png` |
| FAQ answers were hidden in collapsed `<details>` | Every answer is visible: each question is an `h3` heading, each answer a paragraph, in two columns on desktop | the FAQ on every page that has one |

## Change 5: mechanics

| Before | After | Where |
|---|---|---|
| Split-section headings were indented 16 px from the content edge (x 116 against 100) | Aligned at x 100. Cause: the global `header, footer, main { width: calc(100% - 2rem); margin: auto }` also matched each editorial section's own `<header>`. The rule now applies only to `body > header/main/footer` | `home--desktop--full.png`, `revops--mobile--full.png` |
| The CTA panel was jammed into a full-bleed strip exactly its own height | The panel is a card with its own margin and padding; the alternating surface tint no longer paints behind it | the closing panel on every page |
| A dead gap of about 145 px between the FAQ and the CTA panel | The FAQ's bottom padding is dropped when a banner follows, so only the banner's margin remains | `home--desktop--full.png` |
| Footer groups were headed "HOME", "CONTACT", "REVOPS", with link labels that did not match | One-page groups join a single row of page links, with the home page labelled "Home". A group of several pages is headed by its index page's title, never by a URL segment | the footer on every page |
| Footer links were about 25 px tall on mobile | 44 px tap targets | `*--mobile--full.png`, last screen |
| "CONCEPTUAL ILLUSTRATION" in tracked capitals looked like a placeholder | "Conceptual illustration" as a small italic caption. The honest label stays (spec constraint `all_3d_graph_illustrations_must_be_clearly_labeled_conceptual`) | `home--desktop--fold.png` under the illustration |

## What still looks weak

- **No action anywhere in these screenshots.** The closing panels still end in copy alone, which leaves empty space on desktop. PR 1 (#378) adds the button; it cannot show here (see above).
- **`/how-it-works` repeats one form.** Its three single-block diagram sections become three callouts in a row: better than three "01" cards, still monotonous. The copy also refers to "the graph shown here" while no graph is drawn on that page. Only the planner can place the conceptual illustration there (the illustrations map gives only `/:hero`), and that is outside this lane.
- **Inner pages have no imagery.** The hero is honest and uses its width, but it is all type. The spec disables image generation.
- **`/contact`** still shows the recorded "Contact availability" copy saying contact details are not published. That copy predates D15. A re-record or live run after PR 1 replaces it, and PR 1 adds the email action below it.
- **The palette is unchanged** (the spec's resolved violet on near-black). The site now reads as one brand, but not as a distinctive one.
- **Long mobile pages:** `/crm-transformation` and `/how-it-works` are still over 6000 CSS px on mobile.

## After stacking on PR 1 (not in these screenshots)

A scratch render that combined both PRs, with PR 1's email contact action, showed that on narrow screens the header button truncated the wordmark to "Quantum AI Par…". The wordmark now wraps to two lines below 900 px (`.site-logo__name` in `global.css`). That render was a local check only and is not committed as evidence: the sealed replay cannot build PR 1's spec.
