# W6 on the re-realized QAP-v1 (M1 shell fixes)

Produced by `npm run c11:evidence -- --site sce-gdr-02-quantumaipartners_com.v1 --out docs/campaigns/campaign-11-sce-gdr-02/evidence/sce-gdr-02-quantumaipartners_com.v1 --realized realized/sce-gdr-02/quantumaipartners_com.v1` on commit `b1875de4` (no dirty inputs, see `run.json`).

| Gate | Result |
|---|---|
| Discoverability (contract 1.2.0, directory mode) | PASS |
| Rendered site (desktop 1440x900, mobile 390x844) | PASS |
| axe WCAG 2.2 A/AA | PASS |
| Lab vitals | RECORDED (lab evidence, never field data) |

Before the fix, the same run over L3's realization failed `sitemap.present`, `sitemap.exact_indexable_set`, `jsonld.required_types` and `page.canonical` (discoverability), `sitemap_index` and `critical_elements_in_viewport` (rendered site), and `color-contrast` on 10 nodes (axe): findings M1-F1 to M1-F5 of #430.

`tests/unit/c11-m1-shell.test.ts` (in `make test-fast`) binds every file here to the committed realized tree and compile result by digest, so a later change to either fails CI until W6 is rerun.

**Browser.** This container's Playwright 1.65.1 expects Chromium build 1255; build 1243 is installed under `/opt/pw-browsers`. The run used a scratch `PLAYWRIGHT_BROWSERS_PATH` whose `*-1255` entries are symlinks to the installed `*-1243` builds, as L8 recorded for #430. No browser was downloaded and nothing under `/opt` changed. `run.json` records the browser actually used.
