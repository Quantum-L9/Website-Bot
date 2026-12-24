<!-- L9_META: layer=documentation, role=campaign_receipt, status=active, version=1.0.0 -->

# WB-SEO-LINK-INTELLIGENCE-01 (Website-Bot)

SEO-Bot decides which pages link to which. Website-Bot compiles those links. SEO-Bot checks the live
result and proposes repairs. The SEO-Bot half of this record, with the operator's decisions and the file
claims of the parallel sessions, is in that repository under the same path.

## What Website-Bot does

| Step           | Where                              | What happens                                                                                                                                                                                                                                                                     |
| -------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ask            | `seoContentBlueprintRequestRoutes` | Every route of the site, and `indexable: false` for one kept out of search, so no page is asked to link to it                                                                                                                                                                    |
| Admit          | `packageLinkFaults`                | The package's links are compared with the contract by bot-interop's own `internalLinkFaults`: missing, misplaced, repeated, unknown and self links are refused, and so is a link in the copy that the contract did not ask for or whose words the copy does not say exactly once |
| Prove          | `required_internal_links`          | Each link the package asks for is found in the built page; one placed in the copy must be in the text of its own section, and the list of related pages does not stand in for it                                                                                                 |
| Judge the site | `site_links`                       | Pages nothing links to, self links, repeated links and links that arrive only through the site's own redirect                                                                                                                                                                    |
| Release        | `unreleasableRequest`              | `publish-proof` and `end-to-end` refuse a compile request of an older template family, before anything is paid for                                                                                                                                                               |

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

## Open for the operator

`quantumaipartners_com` has three compile requests of the current family (v1, v2 and v3) and no recorded
decision names the one to release. The pipeline refuses to guess: a release names its request. This
campaign does not choose one.
