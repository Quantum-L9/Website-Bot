# Campaign 13: compiled QAP challenger against the live site (2026-12-19)

Champion A is the live site, frozen read-only before any change. The challenger is candidate C4 of
campaign `c13c`, compiled by the pinned Semantic Compiler from the QAP v1 presentation spec through
the repaired `templates/sce-gdr-02`. No generated file was edited. Spend: $0 (no provider call).

## Identities

| Item | Value |
|---|---|
| Live production deployment | `dpl_BWY5huMYFEmE2YFoBQvW6py3MgFd`, project `prj_lFpETpP7YTEw418Qpqpi34cvsfIB` ([`receipts/production-baseline.json`](receipts/production-baseline.json)) |
| Website-Bot source | branch `claude/wb-template-fonts-179770918926166` at `1471d511` (PR #484) |
| Compiler | l9-semantic-compiler 0.23.0 at `d3b87e5dc3159f83d8d020faba82e8a8220f739e` |
| Presentation spec | `website-bot.presentation-spec/quantumaipartners_com.v1` with three catalog mutations ([`receipts/C4-presentation.yaml`](receipts/C4-presentation.yaml)) |
| Compile receipt | output digest `sha256:30e1e00c…bf2031d`, receipt digest `sha256:c025e87a…01248e5`, verdict pass ([`receipts/C4-compile-result.yaml`](receipts/C4-compile-result.yaml)) |
| Built artifact | 16 files, tree sha256 `7aff6290…626e632` ([`receipts/preview-deployment.json`](receipts/preview-deployment.json)) |
| Preview | `dpl_4pjoTsMNretFPeYHxLatHVVf6u5H`, target none (preview), isolated project `qap-compiled-preview` (`prj_7JrZJJv46oR2YjlBLN5sTpfwBA6a`), all deployments behind Vercel login |

## Preview deployment, stated plainly

The first deployment into the new isolated project (`dpl_2gvrk47sfZUWC3DD1vJ3KEvPvTZW`) was created
with no production target, yet Vercel made it that project's own production deployment and gave it
the default `qap-compiled-preview.vercel.app` alias. It is not in the QAP production project and
no QAP domain points at it. The project was put behind Vercel login for all deployments at once;
every later deployment, including the one above, has target none and no alias. The production
project's deployment id, aliases and domains were read again after each deploy and equal
`receipts/production-baseline.json`.

## Campaign

`c13c`: 5 real compiles (C0 to C4), 167 s, 3 promotions, terminal EXHAUSTED, no human input
([`receipts/run-summary.json`](receipts/run-summary.json), [`receipts/proposals.json`](receipts/proposals.json)).

| Check (5 routes × 2 viewports) | C0 before template repair (main) | C0 after repair | C4 |
|---|---|---|---|
| Fonts not shipped | 26 | 0 | 0 |
| Mobile nav label truncated | 5 | 5 | 0 |
| Excess vertical gaps | 26 | 26 | 8 |
| Hard-gate failures | responsive.navigation | responsive.navigation | none |

The 8 remaining gap findings are the space between the first-viewport section and section 2 on the
four inner routes. No catalog mutation reaches it, so the loop stops there.

## Measured, identical conditions

Same code for both sites: the repository's layout probe and checks
(`src/validation/rendered-layout`), axe-core WCAG A/AA, 1440×900 and 390×844, reduced motion,
Chromium 158.0.8127.88 ([`receipts/measurements.json`](receipts/measurements.json)).

| Dimension | Live (A) | Challenger (B) | Measured winner |
|---|---|---|---|
| Layout findings | 61 (30 decoration over text, 31 gap excess) | 8 (gap excess) | B |
| axe violations (nodes) | 46, all `color-contrast` | 0 | B |
| Horizontal overflow | 0 px | 0 px | tie |
| Failed or 4xx/5xx requests | 0 | 0 | tie |
| Brand fonts delivered | 3 of 3 | 3 of 3 | tie |
| One `h1` per route | yes | yes | tie |
| Canonical and description | yes | yes | tie |
| JSON-LD (Organization, WebSite) | none | present | B |
| Open Graph title and description | none | present | B |
| Requests, 10 page loads | 82 | 60 | B |
| Transfer, 10 page loads | 1.17 MB | 1.09 MB | B |
| DOM nodes, 10 page loads | 13,466 | 1,428 | B |
| Conversion path | mailto link, no form | mailto link, no form | tie |

Reading these honestly: 25 of the live site's 30 decoration findings are the small dot beside each
dock label, which the check counts as painting across the label; that is a property of the check as
much as of the page. The contrast findings on the live site were measured with reduced motion, where
its scroll-revealed sections sit at low opacity.

## Not measured: visual judgement

Side-by-side first viewports for all five routes at both sizes are in [`side-by-side/`](side-by-side/).
These are judgements, not measurements:

- Home hero: now the same composition (mark between the two headline sentences). The live mark is
  larger and unframed; the challenger sets it in a round aperture, as its spec says.
- Inner routes: the live site carries bespoke illustrations (record tables, relationship graphs,
  pipeline stages). The challenger renders one generic four-node figure in their place. On visual
  richness the live site is ahead, and no existing template or catalog mutation closes that.
- The challenger's navigation labels the home route with the page title; the live site says "Home".

No blind judge ran (operator spend decision). The founder decides visual preference.
