# Campaign 11 evidence (lane L5: W6, W7)

Produced by [`scripts/c11/evidence.ts`](../../../../scripts/c11/evidence.ts) (`npm run c11:evidence`). Harness tests: [`tests/unit/c11-evidence.test.ts`](../../../../tests/unit/c11-evidence.test.ts). Each site directory holds `discoverability-report.json`, `rendered-site-validation.json`, `axe.json`, `lab-vitals.json` (`"kind": "lab"`), `screenshots/` and `run.json`. Every file carries `inputs` (the source tree or archive digest, plus the expectation digest) and `built_site` (the digest of the tree that was served). `run.json` records the commands, the revision, the tool versions and the network posture.

This file is the first pass, which proves the harness on the existing inputs. It is not a W6 or W7 verdict. W6 is read from L3 and L4 realized sites, and W7 needs the auditor's written comparative judgment.

## Results (harness revision `835196a`)

| Site | Source | Discoverability | Rendered site | axe WCAG 2.2 A/AA | Lab vitals |
|---|---|---|---|---|---|
| `concept-d` (pre-patch) | `tests/fixtures/discoverability/concept-d/site-pre-patch.tar.gz`, HTML only | FAIL | FAIL | FAIL (`target-size`, 10/10 renders) | RECORDED |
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
| `target-size` (serious), images, console errors, failed requests | concept-d | fixture limitation: styles, scripts and images are not vendored | L1 recovers the full source, then rerun (README §5 UNKNOWN) |

Validator-originated failures: none observed.

## Reproduce

```bash
npm run c11:evidence -- --site concept-d --out docs/campaigns/campaign-11-sce-gdr-02/evidence/concept-d \
  --dist-archive tests/fixtures/discoverability/concept-d/site-pre-patch.tar.gz --archive-root site \
  --site-spec tests/fixtures/discoverability/concept-d/site-spec.json --label pre-patch
npm run c11:evidence -- --site sce-gdr-01-quantumaipartners_com \
  --out docs/campaigns/campaign-11-sce-gdr-02/evidence/sce-gdr-01-quantumaipartners_com \
  --realized realized/sce-gdr-01/quantumaipartners_com
```

The harness takes its expectation from an input the site did not produce. That is either `--site-spec`, `--semantic-spec`, or the semantic spec named by the realized tree's `*.compile-result.yaml`, which is digest-checked against that receipt. It exits 1 when any gate is not PASS.

## Limits

- Lab vitals come from headless Chromium against a loopback server, with no CPU or network throttling. They are not field data, and no threshold decides a pass.
- The browser passes this harness drives abort every request outside `127.0.0.1`, and record each one. The existing rendered-site renderer is used unaltered, and its report lists any `external_requests`.
- Building a realized tree runs `npm install --ignore-scripts`, which resolves its declared dependencies from the npm registry. The realized trees ship no lockfile.
- Screenshots are the renderer's full-page captures, resized to at most 960 px wide as 128-colour palette PNGs. They are evidence for judgment (`D-08`), not a gate.
