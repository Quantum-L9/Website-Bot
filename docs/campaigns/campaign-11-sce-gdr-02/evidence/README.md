# Campaign 11 evidence (lane L5: W6, W7)

Produced by [`scripts/c11/evidence.ts`](../../../../scripts/c11/evidence.ts) (`npm run c11:evidence`). Harness tests: [`tests/unit/c11-evidence.test.ts`](../../../../tests/unit/c11-evidence.test.ts). Each site directory holds `discoverability-report.json`, `rendered-site-validation.json`, `axe.json`, `lab-vitals.json` (`"kind": "lab"`), `screenshots/` and `run.json`. Every file carries `inputs` (the source tree or archive digest, plus the expectation digest) and `built_site` (the digest of the tree that was served). `run.json` records the commands, the revision, the tool versions, the network posture, and, for a built realized tree, the dependency set npm resolved (`resolved_dependencies`).

This file is the first pass, which proves the harness on the existing inputs. It is not a W6 or W7 verdict. W6 is read from L3 and L4 realized sites, and W7 needs the auditor's written comparative judgment.

## Results (harness revision `fba113f5`)

| Site | Source | Discoverability | Rendered site | axe WCAG 2.2 A/AA | Lab vitals |
|---|---|---|---|---|---|
| `concept-d` (pre-patch, with L1 sources) | the five pre-patch pages (`tests/fixtures/discoverability/concept-d/site-pre-patch.tar.gz`) layered with L1's vendored `qap.css`, `boot.js`, `dock.js` and `graph.js` (`closure/source/concept-d-sources.tar.gz`, #424) | FAIL | FAIL | FAIL (`color-contrast`, 6 renders) | RECORDED |
| `sce-gdr-01-quantumaipartners_com` | `realized/sce-gdr-01/quantumaipartners_com`, built in scratch with astro 7.4.14 | FAIL | FAIL (site checks) | PASS | RECORDED |
| `sce-gdr-01-supplementalinsurancepros_com` | `realized/sce-gdr-01/supplementalinsurancepros_com`, built in scratch with astro 7.4.14 | FAIL | FAIL (site checks) | FAIL (`color-contrast`, 18 renders) | RECORDED |

Each FAIL is committed as observed. No check was tuned.

## Classification and routing

| Finding | Sites | Owner | Route |
|---|---|---|---|
| `robots.txt` and sitemap absent (`robots.*`, `sitemap.present`, `robots_txt`, `sitemap_index`) | both SCE-GDR-01 sites | trusted shell | L3 (`templates/sce-gdr-02` shell) |
| canonical without its trailing slash (`page.canonical`) | both SCE-GDR-01 sites | trusted shell | L3 |
| Organization and WebSite JSON-LD missing (`jsonld.required_types`) | all three | trusted shell | L3 |
| `/thank-you/` declared non-indexable, but no noindex (`noindex.respected`) | supplementalinsurancepros | trusted shell | L3 |
| `color-contrast` (serious) | supplementalinsurancepros | presentation | L2/L3 presentation tokens; W6 rerun on L3 output |
| `color-contrast` (serious) | concept-d | presentation, as shipped pre-patch | W7 comparative evidence (auditor judgment, D-08) |
| canonical absent (`canonical_tag`, `page.canonical`) | concept-d | pre-patch page, as the fixture states (the launch patch added it) | none: reported as pre-patch |
| fonts and logo 404 (`images_loaded`, `no_failed_requests`, `no_console_errors`): `/assets/fonts/{inter,space-grotesk,source-serif-4}-latin-wght.woff2`, `/assets/global-logo.jpg` | concept-d | fixture limitation: neither vendored archive carries these files | L1 (vendor them with pinned digests) or record as a permanent fixture gap; then rerun |

Validator-originated failures: none observed. No site requested any origin beyond loopback (`network.rendered_site_external_requests` is empty for all three).

## Reproduce

```bash
npm run c11:evidence -- --site concept-d --out docs/campaigns/campaign-11-sce-gdr-02/evidence/concept-d \
  --dist-archive tests/fixtures/discoverability/concept-d/site-pre-patch.tar.gz \
  --dist-archive docs/campaigns/campaign-11-sce-gdr-02/closure/source/concept-d-sources.tar.gz --archive-root site \
  --site-spec tests/fixtures/discoverability/concept-d/site-spec.json --label pre-patch-with-l1-sources
npm run c11:evidence -- --site sce-gdr-01-quantumaipartners_com \
  --out docs/campaigns/campaign-11-sce-gdr-02/evidence/sce-gdr-01-quantumaipartners_com \
  --realized realized/sce-gdr-01/quantumaipartners_com
```

The harness takes its expectation from an input the site did not produce. That is either `--site-spec`, `--semantic-spec`, or the semantic spec named by the realized tree's `*.compile-result.yaml`, which is digest-checked against that receipt. It exits 1 when any gate is not PASS.

## Limits

- Lab vitals come from headless Chromium against a loopback server, with no CPU or network throttling. They are not field data, and no threshold decides a pass.
- Every browser pass reaches `127.0.0.1` only. That includes the existing rendered-site renderer: `src/validation/rendered-site.ts` is used unaltered, and the harness confines each browser context it opens. Every other request is aborted and recorded. Any `external_requests` in the renderer's report make the rendered-site gate non-PASS and are listed in `run.json`.
- Building a realized tree runs `npm install --ignore-scripts`, which resolves its declared dependencies from the npm registry (CTO answer: allowed at build time). The realized trees ship no lockfile, because they are compiler output and are never edited. So `run.json` `resolved_dependencies` records the installed set from `npm ls --all --json`: sorted `name@version` entries with their digest, the raw output digest and the scratch lockfile digest. Every evidence file binds that digest in `inputs.dependencies` (I04).
- Screenshots are the renderer's full-page captures, resized to at most 960 px wide as 128-colour palette PNGs. They are evidence for judgment (`D-08`), not a gate.
