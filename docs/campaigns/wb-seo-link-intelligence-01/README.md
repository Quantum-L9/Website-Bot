<!-- L9_META: layer=documentation, role=campaign_receipt, status=active, version=1.0.0 -->

# WB-SEO-LINK-INTELLIGENCE-01 (Website-Bot)

SEO-Bot decides which pages link to which. Website-Bot compiles those links. SEO-Bot checks the live
result and proposes repairs. The SEO-Bot half of this record, with the operator's decisions and the file
claims of the parallel sessions, is in that repository under the same path.

## What Website-Bot does

| Step           | Where                                                          | What happens                                                                                                                                                                                                                                                                                                                           |
| -------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ask            | `seoContentBlueprintRequestRoutes`                             | Every route of the site, `indexable: false` for one kept out of search, so no page is asked to link to it, and `link_placements`: where the page can show a link. `contextual` is offered only for a page with a section of body copy                                                                                                  |
| Admit          | `packageLinkFaults`                                            | The package's links are compared with the contract by bot-interop's own `internalLinkFaults`: missing, misplaced, repeated, unknown and self links are refused, and so is a link in the copy that the contract did not ask for or whose words the copy does not say exactly once                                                       |
| Print          | `ContextualText.astro`, `ListItem.astro`, `RelatedLinks.astro` | The words the package links become a plain link inside their own sentence. No word changes, copy is never read as HTML, and no script is added. In an item written "Name: text" the link may stand in the name or in the text; one over both keeps the item whole. A page linked in the copy is not listed again under "Related pages" |
| Prove          | `required_internal_links`                                      | Each link the package asks for is found in the built page; one placed in the copy must be in the text of its own section, and the list of related pages does not stand in for it                                                                                                                                                       |
| Judge the site | `site_links`                                                   | Pages nothing links to, self links, repeated links and links that arrive only through the site's own redirect                                                                                                                                                                                                                          |
| Release        | `unreleasableRequest`                                          | `publish-proof` and `end-to-end` refuse a compile request of an older template family, before anything is paid for                                                                                                                                                                                                                     |

`site_links` counts a call to action as a link between two pages, so a page only buttons lead to is not
an orphan. A page only the header or footer links to is a fault when the contract planned a link to it
(bot-interop 1.12.0). Otherwise it is named in the check's detail, and SEO-Bot's live check proposes the
link.

## Qualification of the compiled sites

`scripts/link-intelligence/qualify-sites.ts` builds each committed tree, runs the discoverability contract
on the built files, reads robots.txt as each named crawler, and reads the links in a browser. Run on
2026-12-24, at contract 1.3.0. The full result is in [`qualification.json`](qualification.json).

| Compiled site              | Contract checks | Crawlers that may read every indexable page | Links         |
| -------------------------- | --------------- | ------------------------------------------- | ------------- |
| `ci-test-client.v1`        | 34 pass, 0 fail | 14 of 14                                    | pass, 3 pages |
| `l9-showcase.v1`           | 26 pass, 0 fail | 14 of 14                                    | pass, 2 pages |
| `quantumaipartners_com.v1` | 50 pass, 0 fail | 14 of 14                                    | pass, 5 pages |
| `quantumaipartners_com.v2` | 50 pass, 0 fail | 14 of 14                                    | pass, 5 pages |
| `quantumaipartners_com.v3` | 50 pass, 0 fail | 14 of 14                                    | pass, 5 pages |
| `replay-plumbing.v1`       | 26 pass, 0 fail | 14 of 14                                    | pass, 2 pages |

- Each site also has 7 rows that a built directory cannot prove (transport, certificates, recurring
  checks). They are `NOT_RUN` here and are judged on the live site.
- "May read" is what robots.txt and the page's own directives allow. Whether a crawler visits, indexes or
  cites a page is not measured here.
- The live QAP site answers `/contact` and `/contact/` with 200 and no redirect (read 2026-12-24), so a
  link without the trailing slash does not cost a redirect. The canonical names the form with the slash.
- `sce-gdr-01` trees carry no robots.txt and no sitemap. They stay in the repository as records.

## Links in the copy, on the recorded QAP site

The recorded proposals and copy of `fixtures/replay-qap` went through SEO-Bot's plan and word finder, and
the result was built and read in a browser. No provider was called. Inbound content links per page, with a
button counted as one; the full record is [`qap-contextual-links.json`](qap-contextual-links.json).

| Page                  | Before | After | Of these, in a sentence |
| --------------------- | ------ | ----- | ----------------------- |
| `/`                   | 1      | 1     | 0                       |
| `/crm-transformation` | 3      | 3     | 1                       |
| `/revops`             | 3      | 3     | 2                       |
| `/how-it-works`       | 4      | 4     | 1                       |
| `/contact`            | 4      | 4     | 0                       |

Buttons already led to `/contact` from four pages. Links that are not buttons go from 0 to 2: from `/` and
`/crm-transformation`.

Four links stand in sentences, for example, on the home page: "Activate RevOps: prioritize opportunities
and present [explainable next actions] for human approval", which leads to `/revops`.

The plan asked for nine links in the copy. The recorded copy was written before any was asked for, and it
names only four of the targets in words that can carry a link. In a real build SEO-Bot's writer is told
which pages to name and has one repair; a page whose copy still names none of them fails its content step.
How often that happens is unknown until a build with a live model runs.

## Negative controls

Each of these fails, in the test named.

| Control                                                                                       | Test                                                                                    |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Link missing, in the wrong section, only in the related list, or to a page that was not built | `site-links.test.ts`, `rendered-site-browser.test.ts`, `contextual-links-build.test.ts` |
| Words absent or present twice, overlapping links, a part of a longer word                     | `packages/bot-interop/tests/internal-links.test.ts`                                     |
| Unknown page, own page, the same page twice, a link nobody asked for                          | `site-links.test.ts`                                                                    |
| A page nothing links to, or only the menu; a link that arrives by redirect                    | `site-links.test.ts`                                                                    |
| Contract digest that differs between the bots                                                 | `seo-build-intelligence-port.test.ts`                                                   |
| robots.txt or sitemap missing                                                                 | `discoverability-validator.test.ts`                                                     |
| A compile request of the older template family offered for release                            | `compile-request-selection.test.ts`                                                     |

## After a release

`npm run e2e:improvement-loop` runs both bots together on a real Postgres. Case 18 carries a missing-link
proposal from SEO-Bot's list through the importer, the release and its registration to the opened
measurement window. Run on 2026-12-24 against SEO-Bot's branch of this campaign: 18 pass, 0 fail.

## Open for the operator

`quantumaipartners_com` has three compile requests of the current family (v1, v2 and v3) and no recorded
decision names the one to release. The pipeline refuses to guess: a release names its request. This
campaign does not choose one.
