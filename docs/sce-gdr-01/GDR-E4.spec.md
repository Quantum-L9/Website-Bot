# GDR-E4: the QAP website realized by the L9 semantic compiler

Campaign SCE-GDR-01, witnesses W3, W5 and W6 (operator decisions GDR-1, GDR-2 option A, GDR-3).

- **The compiler is the only realizer.** This lane uses two merged pieces and nothing else:
  - the compiler's generic templated-text target and opaque-asset passthrough (`Quantum-L9/l9-semantic-compiler-engine` #123, compiler main `064cbf9e79e5fb0f6759abe520441228d7a184af`, version 0.19.0);
  - Website-Bot's DomainSpec envelope (GDR-E2, #408).
- **Website-Bot owns** the templates and the realization requests.
- **Unchanged by this lane:** no compiler source, no file under `inputs/quantum_ai_partners/`, and no realized file is edited by hand.

## What this lane adds

| Path | What it is | Owner |
|---|---|---|
| `templates/sce-gdr-01/` | The site templates: `package.json`, `astro.config.mjs`, `tsconfig.json`, the site types and data module, one layout, one sections component and one page template | Website-Bot (website semantics) |
| `semantic/sce-gdr-01/compilation-profile.yaml` | The compilation profile every request names, pinned by sha256 | Website-Bot |
| `semantic/sce-gdr-01/<client>.compile-request.yaml` | One compile request per client. Every input is pinned by sha256 | Website-Bot |
| `realized/sce-gdr-01/<client>/` | The compiler's output: an Astro project | compiler output, never edited |
| `realized/sce-gdr-01/<client>.compile-result.yaml` | The compiler's own stdout (status, receipt and provenance) from a clean output root, unedited | compiler output |
| `tests/unit/sce-gdr-01-e4-realization.test.ts` | The acceptance tests below | Website-Bot |

## Inputs of the QAP realization (W3)

| Input | Path | sha256 |
|---|---|---|
| Operator-chosen spec (GDR-1) | `inputs/quantum_ai_partners/domain_spec.normalized.yaml` | `9a6f6b4d3f6980dc6bd45a78039ebfb3d052ac22152667155fa37cc4e9fd7bc5` |
| Its `l9.semantic-spec/v1` envelope (the compile subject; GDR-E2) | `semantic/quantumaipartners_com.semantic-spec.yaml` | `1c56ad6632065404ee2e0b46aab442c901c20d49fc67a69110ed1f4c83b3abc9` |
| Locked logo | `inputs/quantum_ai_partners/assets/quantum-ai-partners-logo-LOCKED.jpg` | `0da4b5b16334950e2fc9bd955ca695b43644c15068761f76bb4e9baa51f89b02` |
| Page copy: the SEO-Bot StructuredContentPackage (GDR-3) | `fixtures/replay-qap/seo-bot/04-structured-content.json` | `dcfe7df98274da24fd23f7cf60b62445f5efd33cefcce5683af51d8ec0c688ed` |

The templates and the compilation profile are pinned in the request. Their digests are re-checked by the test against the current files.

### Provenance of the SEO-Bot package (GDR-3)

| Item | Value |
|---|---|
| Producer | `Quantum-L9/SEO-Bot`, version 2.1.0 (`seal.producer`) |
| Artifact | `structured_content_package`, schema `l9://website-intelligence/structured-content-package/v1`, client `quantumaipartners_com`, build id `qap-replay` |
| Produced at | `2026-12-02T20:25:24.054Z` (`seal.produced_at`) |
| How it was produced | SEO-Bot's own build-intelligence route (`POST /api/build-intelligence/structured-content`, status 201) generated the copy through its DeepSeek calls, validated it against its schemas and content rules (`validation.contract_passed: true`, no unsupported claims), and sealed it. The recording run was Campaign 9 lane DES-1 (Website-Bot #378), SEO-Bot `35cdf1f`, bot-interop contract digest `e286d408…`, against the D15-amended QAP spec. The structured-content file is unchanged by the later preflight re-record apart from `produced_at` (`fixtures/replay-qap/README.md`, "Current recording"). |
| Pinned as | the compile request's semantic input `seo-bot.structured-content-package/quantumaipartners_com`: revision `seo-bot@35cdf1f/qap-replay`, owner `Quantum-L9/SEO-Bot`, digest `sha256:dcfe7df9…`. The compiler checks the digest at P2 and refuses any other bytes (`REVISION_MISMATCH`). |

The page copy is SEO-Bot's, produced by a model and validated by SEO-Bot. This realization renders it verbatim and adds no copy of its own. The templates contribute only structure and presentation: navigation, the primary action button from `conversion_authority.primary_action`, and the contact email from `seo_contract.contact_email`.

## Realized output

`realized/sce-gdr-01/quantumaipartners_com/` contains:

- `package.json`, `astro.config.mjs` and `tsconfig.json`.
- `src/data/site.ts`: the spec body, the package's routes and the spec's provided images, as canonical JSON.
- `src/lib/types.ts`, `src/layouts/Base.astro` and `src/components/Sections.astro`.
- One page per route, `src/pages/{index,crm-transformation,revops,how-it-works,contact}.astro`.
- `public/images/quantum-ai-partners-logo-LOCKED.jpg`, byte-identical to the locked master.

Each page selects its own route from the spec and from the package by path. The compiler's `$select` takes no per-route filter on a nested collection, so the route is chosen in the page itself.

### Regenerate

From the Website-Bot root, with a compiler checkout at the pinned commit (`<compiler>`):

```bash
rm -r realized/sce-gdr-01/quantumaipartners_com
<compiler>/.venv/bin/python -m l9_semantic_compiler compile \
  semantic/sce-gdr-01/quantumaipartners_com.compile-request.yaml \
  | sed -e '${/^$/d}' > realized/sce-gdr-01/quantumaipartners_com.compile-result.yaml
```

The CLI's `print` adds a blank line after YAML that already ends in a newline. `sed` drops that one trailing blank line, which the repository's `end-of-file-fixer` hook requires; nothing else of the stdout changes.

Run the same commands for `supplementalinsurancepros_com`. The output root is removed first because the compiler's result records incremental state against what is already there. Output bytes are identical either way; the committed result is the clean-root one, which is reproducible.

## W4 for the auditor: build and browser check

This is Website-Bot's existing build, the `SiteBuildStage` sequence. Run it in a copy of the realized directory, so that `node_modules` and `dist` never land in `realized/`:

```bash
cp -r realized/sce-gdr-01/quantumaipartners_com /tmp/qap-site && cd /tmp/qap-site
npm install && npm run check && npm run build
npx astro preview --port 4321
```

Browser routes to check (five): `/`, `/crm-transformation`, `/revops`, `/how-it-works`, `/contact`. On each:

- the title and description are the package's `metadata` for that route;
- every section heading and block from the package is present;
- the locked logo is in the header;
- the primary action "Get AI Here" links to `/contact`;
- the footer carries `ib@quantumaipartners.com` as a `mailto:` link.

Observed by this lane, not a W4 verdict: `npm run check` reports 0 errors, and `npm run build` reports "5 page(s) built".

## W5: byte stability and provenance

- **Regeneration.** Two regenerations produce byte-identical files, for both clients. The test checks this when `L9_SEMANTIC_COMPILER_ROOT` points at a compiler checkout at the pinned commit.
- **Provenance.** `provenance.pinned_inputs` and the receipt's `l9.pinned-input/<output>/<role>` inputs list every template and the logo by sha256. The receipt also lists the spec envelope and the SEO-Bot package coordinate.
- **Always-on test.** Every committed realized file's sha256 equals the digest the compiler recorded for it (`target_observation.observations[].observed_content_digest`), and the tree holds nothing else. Every request pin equals the current input's sha256. So a stale realization, or an edited realized file, fails the test.

## W6: a materially different client, no compiler change

`semantic/sce-gdr-01/supplementalinsurancepros_com.compile-request.yaml` realizes supplemental-insurance-pros (`semantic/supplementalinsurancepros_com.semantic-spec.yaml`, GDR-E2) through the same templates, pinned by the same digests, and the same compiler (0.19.0 at `064cbf9`). The test asserts that the template sets are identical. Only the inputs differ:

| Input | QAP | supplemental-insurance-pros |
|---|---|---|
| Spec envelope | `quantumaipartners_com` (5 routes, violet palette) | `supplementalinsurancepros_com` (9 routes, palette `pending`) |
| Page copy | the pinned SEO-Bot package | none exists for this client; `content` is the literal `[]` |
| Provided images | the spec's `assets.providedImages` | none in the spec; `images` is the literal `[]`, and no asset output |

Each page without a content route renders the spec's own route title and purpose, and the layout falls back to template default colors. Observed: `astro check` reports 0 errors, and `astro build` reports "9 page(s) built". W6 is therefore shown with the client's spec semantics only. A content package for this client is UNKNOWN (none is pinned anywhere in this repository).

## Tests (`tests/unit/sce-gdr-01-e4-realization.test.ts`)

| Assertion | Test |
|---|---|
| Every request pin is the current input's sha256 (both clients) | `<client>: every request pin is the current input's sha256` |
| The realized tree is exactly the requested outputs, byte-equal to the compiler's recorded digests; compiler identity 0.19.0 | `<client>: the realized tree is exactly the compiler's recorded output` |
| Provenance and receipt list the spec, every template, every asset and the content package | `<client>: provenance and receipt list every consumed input's digest` |
| The operator-chosen spec (`9a6f6b4d…`), five routes, the locked logo, the pinned package, and each route's copy present | `QAP: the operator-chosen spec, five routes, the locked logo and the pinned SEO-Bot copy` |
| W6: same templates and compiler, only inputs differ | `W6: both clients use the same templates and compiler; only the inputs differ` |
| W5: two regenerations byte-identical to the committed tree, at the pinned compiler commit | `W5: regenerating each site twice is byte-identical to the committed tree` |

**The W5 regeneration test needs the compiler.** The compiler is a separate Python product, not a Website-Bot dependency, so this one test runs only when `L9_SEMANTIC_COMPILER_ROOT` is set, and it reports SKIP otherwise:

| Item | Value |
|---|---|
| Condition | `L9_SEMANTIC_COMPILER_ROOT` unset |
| Why a mock does not fit | the test's subject is the real compiler's bytes |
| Owner and removal trigger | this lane; remove the condition if the compiler becomes a Website-Bot test dependency |
| What still runs without it | the always-on tests above still prove the committed tree equals the compiler's recorded output and that no input is stale |
| Evidence | run with the variable set: 9 passed, 0 skipped |

## Decisions recorded in this lane

- **Self-contained Astro project.** The templates render one, rather than reusing `astro_template/`. That template's components expect the `siteConfig` that `SiteAssemblerStage` computes in code, and the compiler's `$select` only selects. The page and layout logic therefore lives in the Website-Bot templates themselves, the website semantics.
- **No `@astrojs/sitemap` dependency.** The realized `package.json` pins the same `astro`, `@astrojs/check` and `typescript` versions as `SiteAssemblerStage`, without the sitemap integration.
- **Biome on compiler output.** The realized files are new changed files, so the repository's Biome check judges them. They are made Biome-clean at the source, the templates:
  - double quotes and sorted imports;
  - `biome-ignore-all format` where the compiler's bytes are canonical and pinned: the one-line canonical JSON in `site.ts`, and the Astro files;
  - in `.astro` frontmatter, `biome-ignore-all lint/correctness/noUnusedVariables` and `noUnusedImports`. Biome lints only the frontmatter, so variables and imports the markup uses look unused to it.

  `npx biome ci realized templates semantic` is clean. A realized file is never formatted by hand; a formatting change is a template change and a regeneration.
- **No copy invented by the templates.** Text that does not come from the spec or the package is limited to structural labels: the `FAQ` and `Primary` / `Related` ARIA labels.
