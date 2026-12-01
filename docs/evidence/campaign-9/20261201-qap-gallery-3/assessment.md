# QAP replay build: visual assessment

Lane VIS-1, Campaign 9, criteria of section 5 (decision D12). Assessed by the VIS-1 coding agent by looking at the 20 screenshots in this directory (`gallery.html`), not by reading HTML or CSS. Template files are named only for the improvement list at the end. Coordinates are CSS pixels from the top of the page: desktop at 1440 wide, mobile at 390 wide (the mobile PNGs are 2x, so divide their pixel positions by 2).

This is the replay build at Website-Bot `cc89319`: recorded thin-facts copy, no generated imagery, no machine judge. See `outcome.md`.

**Verdict:** the site works and nothing overflows. On desktop it is tidy. It is also generic, text-only below the home hero, and **no page on the site gives a buyer a button to press or a way to make contact**. It would not pass a buyer's first look as a credible consultancy.

## Summary

| Page | Defects | Weaknesses |
|---|---|---|
| `/` home | 4 | 7 |
| `/crm-transformation` | 4 | 5 |
| `/revops` | 4 | 4 |
| `/how-it-works` | 5 | 4 |
| `/contact` | 4 | 4 |
| **Total** | **21** | **24** |

Five of the defects are one site-wide issue, the footer, counted once per page. Two CTA-related defects follow from a spec rule (see X1).

## Site-wide

- **X1, defect, all pages, desktop and mobile: closing CTA panels have no action.** Each page ends in a bordered "call to action" panel: "Start with a strategy conversation", "Talk about your CRM", "Discuss AI RevOps", "See where your data could lead". Each has a heading and a paragraph, but no button and no link. On desktop the right half of each panel is empty. The cause is upstream, not visual: the QAP spec (`inputs/quantum_ai_partners/domain_spec.normalized.yaml`, the `/contact` purpose) forbids a live booking CTA until a verified lead endpoint exists. The template therefore renders the panel without its button. The visitor sees a CTA that does nothing.
- **X2, defect, all pages: footer grouping is broken.** Below "© 2026 Quantum AI Partners" (home desktop, y about 3040 to 3100):
  - The first column has no heading and lists "CRM Transformation" and "How It Works".
  - The next three columns are headed by route keys in caps ("HOME", "CONTACT", "REVOPS") over one link each, and the link labels do not match those headings ("HOME / CRM Transformation & AI RevOps").
  - On mobile this becomes a long, illogical stack (home mobile, last 450 CSS px).
- **X3, weakness, all pages: no hero CTA.** No hero has a button, so no above-the-fold view, desktop or mobile, has a next step except the nav's "Start the Conversation" link. That link leads to a page with no way to start one (see `/contact`).
- **X4, weakness: two unrelated hero identities.** Home uses a dark near-black hero with a violet illustration. Every inner page uses a flat, saturated lavender block with black text. The two treatments read as two templates, not one brand.
- **X5, weakness: generic type and palette.** The headings use a geometric grotesque and the body a neutral sans. The palette is one violet accent on near-black. Everything is competent, and it is indistinguishable from a thousand dark SaaS templates. Nothing is ownable: no brand colour beyond the accent, no typographic contrast between display and body sizes on inner pages, no texture or imagery.
- **X6, weakness: tiny logo with no wordmark.** The nav logo is about 40 px square. The word "QUANTUM" inside it is illegible on desktop and only just legible at mobile 2x. The company name never appears in the header.

## `/` home

**Desktop.** Fold (`home--desktop--fold.png`): the eyebrow, the two-line headline "Your CRM has the data. We bring it to life." and the CRM-to-graph illustration on the right make a decent hero. It is the best view on the site.

Defects:
1. X1: "Start with a strategy conversation" panel, y about 2455 to 2795, no button; the right 55% is empty.
2. The CTA panel fills its band with no vertical padding. The panel's top and bottom edges sit on the band's edges (y about 2455 and 2795), so the card looks jammed into a strip.
3. In the split sections ("Valuable data, hard to act on", "CRM Transformation", "AI RevOps", "Built around closing deals"), the heading is indented 16 px (x 116) from the section rule and container edge (x 100). The left edge does not line up. Mobile has the same problem; see below.
4. X2: footer.

Weaknesses:
1. X3: no button in the hero.
2. The hero carries a subtitle and two paragraphs, about 90 words, so the headline competes with a wall of text.
3. Below the hero, four bands repeat one stock pattern: heading left, one to three sentences right. The two products, CRM Transformation and AI RevOps, get the same weight as "Built around closing deals". Hierarchy is flat.
4. Dead gap of about 145 px between the FAQ and the CTA panel (y about 2310 to 2455).
5. The FAQ has only two collapsed questions. It reads as filler.
6. No proof of any kind: no case, no metric, no person, no partner logo. The spec has none, so this is correct, but nothing in the design compensates, such as a "how we work" visual, a team or a principle.
7. X5 and X6.

**Mobile.** Fold (`home--mobile--fold.png`): the logo, the hamburger, the headline over three lines and then body text. The fold holds no button and no image. The illustration starts at about y 675, below an 844-tall viewport.

The heading indent of desktop defect 3 is larger here: "Valuable data, hard to act on" and "CRM Transformation" start about 13 CSS px to the right of their body text. This is counted in defect 3.

The four-step cards stack cleanly and nothing is clipped.

## `/crm-transformation`

**Desktop.** Fold: a flat lavender hero, with the heading and copy in the left 45%.

Defects:
1. The right half of the hero is an empty lavender field (x about 760 to 1440, y 66 to 637). The split layout reserves a media column and nothing fills it.
2. Three consecutive sections, "From rows to a relationship graph", "Enrichment and evidence" and "A dimensional view" (y about 640 to 1470), each render a single numbered card labelled "01". A numbered list of one item looks like a broken list.
3. X1: "Talk about your CRM" panel with no button.
4. X2: footer.

Weaknesses:
1. A product page about seeing relationships in a graph shows no graph. The copy even refers to "any 3D CRM visualization shown on this site".
2. The lavender hero with black text reads as unstyled next to the home page (X4).
3. X3: no button in the hero.
4. The three-step "Where CRM Transformation fits" row is the strongest block on the page, but it is small and sits below three full-width text cards.
5. X5.

**Mobile.** No clipping. The hero is about 840 CSS px of text on lavender before any section starts, and the single "01" cards repeat down the page. Readable but monotonous.

## `/revops`

**Desktop.** Fold: the same lavender hero, headline "AI RevOps".

Defects:
1. The right half of the hero is empty (x about 760 to 1440, y 66 to 670).
2. The heading indent in the four split bands, "Finding the opportunities worth pursuing" through "Measuring what actually closes", is the same as home defect 3. It is plain on mobile: the headings start about 13 CSS px right of the body text and the violet rule.
3. X1: "Discuss AI RevOps" with no button.
4. X2: footer.

Weaknesses:
1. Four identical heading-plus-paragraph bands, with nothing to scan. The page is text from top to bottom.
2. X3: no button in the hero.
3. No visual of prioritised opportunities or of the approval step, which is the product's point.
4. X4 and X5.

**Mobile.** Clean stacking and nothing clipped. The misaligned headings (defect 2) are the most visible flaw.

## `/how-it-works`

**Desktop.** Fold: the lavender hero, "How It Works", "Four steps from CRM data to closed deals".

Defects:
1. The right half of the hero is empty.
2. The section "An illustrative relationship graph" (y about 1080 to 1260) says "The graph shown here is a conceptual illustration", but no graph is rendered anywhere on the page. The copy refers to missing media.
3. Three single "01" cards: "An illustrative relationship graph", "From opportunity to action" and "Where the journey ends".
4. X1: "See where your data could lead" with no button.
5. X2: footer.

Weaknesses:
1. The four-step card row repeats the home page's row almost word for word, so the page adds little beyond it.
2. The page explains a flow without any diagram of the flow.
3. X3: no button in the hero.
4. X4 and X5.

**Mobile.** The four step cards stack well. The page is long, at about 3990 CSS px, for little content.

## `/contact`

**Desktop.** Fold: the lavender hero, "Start the Conversation".

Defects:
1. The page offers no means of contact: no form, no email, no phone, no booking link. "Contact availability" (y about 870 to 905) reads "Online booking and a contact form are not available on this preview yet. Contact details ... will be published here once they are confirmed." This is placeholder copy on the conversion page. It is truthful and spec-mandated, and it is still a dead end.
2. The right half of the hero is empty.
3. The heading indent in the split bands, "Engagement options" and "Contact availability", is clear on mobile.
4. X2: footer.

Weaknesses:
1. The nav's primary item, "Start the Conversation", lands here and goes nowhere.
2. The page is short and thin, with two text bands, and has the least design of any page.
3. The related-page pill "Back to overview" is the strongest action on the page.
4. X4 and X5.

**Mobile.** No clipping. The fold is hero text only.

## Criteria scores (1 = poor, 5 = excellent)

| Criterion | Desktop | Mobile | Basis |
|---|---|---|---|
| Visual identity and typography | 2 | 2 | competent defaults, no ownable brand; two hero identities (X4, X5, X6) |
| Hierarchy and spacing | 2 | 2 | flat bands of equal weight, empty hero halves, misaligned split headings, jammed CTA bands |
| Consistency and originality | 2 | 2 | consistent components, inconsistent heroes; stock layouts; repeated four-step row and single "01" cards |
| Mobile presentation | n/a | 3 | nothing clipped or overflowing; but text-only folds, indented headings, very long pages |
| Credibility and conversion | 1 | 1 | no button anywhere, no contact method, no proof; the CTA panels do nothing |

## Five changes that would most improve the look, by impact

1. **Give every page a real next step.** Render the primary action in each hero and CTA banner. Where no lead endpoint exists, fall back to a working internal action the spec allows, such as "See How It Works" or the `/contact` route, rather than an empty panel. Give `/contact` a contact method once the client supplies one.
   - Touches: `src/stages/SiteAssemblerStage.ts` (`primaryCta`, `resolveSectionCta`), `astro_template/src/components/sections/Hero.astro` (the CTA block), `astro_template/src/components/sections/CtaBanner.astro`, and the QAP spec's contact facts.
   - This crosses the spec's `/contact` rule, so it needs the operator's decision.
2. **Stop rendering an empty media column in inner-page heroes.** With no image or illustration, use the full-width statement variant instead of a split layout. Better, give `/crm-transformation` and `/how-it-works` the conceptual relationship-graph illustration their copy already describes.
   - Touches: `astro_template/src/components/sections/Hero.astro` (variant selection and the illustration slot), `.hero[data-variant="split"]` in `astro_template/src/styles/global.css`, and the illustrations map built in `src/stages/SiteAssemblerStage.ts`.
3. **Unify the brand.** Use one hero treatment across all five pages, a legible logo lockup with the company name in the header, a display type scale with real contrast, and one accent system instead of dark-violet on home and flat lavender elsewhere.
   - Touches: `astro_template/src/styles/tokens.css`, `astro_template/src/styles/variants.ts`, `astro_template/src/styles/fontCatalog.ts`, and the header in `astro_template/src/layouts/BaseLayout.astro`.
4. **Replace single-item numbered cards and repeated heading/paragraph bands with varied section forms.** Use prose for a one-item block, and a diagram or two-column feature for product pages. Do not number a list of one.
   - Touches: `astro_template/src/components/StructuredBlocks.astro`, `astro_template/src/components/sections/Process.astro`, `EditorialSection.astro` and `ProseSection.astro`, and section selection in `astro_template/src/components/SectionRegistry.ts`.
5. **Fix the layout mechanics.** Align split-section headings to the container edge (`.content-block--split` and the editorial heading in `astro_template/src/styles/global.css`). Add vertical padding to the CTA band (`.cta-banner`). Remove the dead gap after the FAQ. Rebuild the footer as labelled groups (`.footer-nav` in `astro_template/src/layouts/BaseLayout.astro` and `global.css`).

## What this assessment cannot show

- The copy is recorded thin-facts content from 2026-11-29, not freshly generated, so a live run's copy will differ.
- The QAP spec disables image generation, so the imagery is only what the spec and templates provide: one illustration on home.
- No machine judge ran. These are one reviewer's observations, to inform the operator's judgement (D12), not replace it.
- Chromium only, at two widths. No tablet width, no real device, no interaction states (the FAQ accordions were captured closed and the mobile menu was not opened).
