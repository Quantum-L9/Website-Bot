# W6 on the re-realized QAP-v1 (M1 shell fixes)

Produced by `npm run c11:evidence -- --site sce-gdr-02-quantumaipartners_com.v1 --out docs/campaigns/campaign-11-sce-gdr-02/evidence/sce-gdr-02-quantumaipartners_com.v1 --realized realized/sce-gdr-02/quantumaipartners_com.v1` with every input committed (`volatile.json`: no dirty inputs). The commit named there is the one that recompiled the tree; this evidence is committed after it on the same branch, and the tree and compile-result digests are what bind the evidence.

| Gate | Result |
|---|---|
| Discoverability (contract 1.3.0, directory mode) | PASS |
| Rendered site (desktop 1440x900, mobile 390x844) | PASS |
| axe WCAG 2.2 A/AA | PASS |
| Lab vitals | RECORDED (lab evidence, never field data) |

Before the fix, the same run over L3's realization failed `sitemap.present`, `sitemap.exact_indexable_set`, `jsonld.required_types` and `page.canonical` (discoverability), `sitemap_index` and `critical_elements_in_viewport` (rendered site), and `color-contrast` on 10 nodes (axe): findings M1-F1 to M1-F5 of #430.

Rerun after the L4-G6 and L4-G7 template fixes (scheme-aware on-accent text; the fictional-figure disclosure now renders from `fictional: true`, so the three QAP-v1 diagrams without `caption_detail` carry it). Still PASS on all three gates.

`tests/unit/c11-m1-shell.test.ts` (in `make test-fast`) binds every file here to the committed realized tree and compile result by digest, so a later change to either fails CI until W6 is rerun.

**Browser.** This container's Playwright 1.65.1 expects Chromium build 1255; build 1243 is installed under `/opt/pw-browsers`. The run used a scratch `PLAYWRIGHT_BROWSERS_PATH` whose `*-1255` entries are symlinks to the installed `*-1243` builds, as L8 recorded for #430. No browser was downloaded and nothing under `/opt` changed. `run.json` records the browser actually used. The rerun of 2026-12-23 (lane W2 of WB-SB-ACCELERATION-01: related links, tracked email links, icon and share image, not-found page) did the same for Playwright's build 1259. So did the second rerun of that day (lane W3: heading scales that shrink with the screen), in which only the mobile screenshots changed. And the third (lane W3: visible defects), in which one name in the relationship graph moved from under its node to above it; its screenshots are stored with a reduced palette, so other pixels differ by a shade without anything having moved. And the fourth (lane W3: the design round: spacing, first sections, navigation name, grounds, contact action), in which every screenshot changed. And the fifth (lane W3: audit fixes), in which the page fades out under the dock. And the sixth (dependency overrides for the domutils advisories), in which the built site is byte-identical. And the seventh (lane W3: the open menu), in which no screenshot changed: none shows the menu open. A later rerun of 2026-12-24 (WB-SEO-LINK-INTELLIGENCE-01: links inside the body copy) changed no screenshot: this site's content package places no link in its copy.
