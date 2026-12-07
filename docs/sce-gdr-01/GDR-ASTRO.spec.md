# GDR-ASTRO: clear the astro advisories on the realized sites

Campaign SCE-GDR-01, security follow-up to GDR-E4 (master CTO ruling 2026-12-06: this lane runs ahead of the SCE-GDR-01 closing proof).

## Outcome

- **Before:** both compiler-realized sites (`realized/sce-gdr-01/{quantumaipartners_com,supplementalinsurancepros_com}/package.json`) pinned `astro` 5.16.9. Each carried 14 open Dependabot alerts on `astro`: **28 in total**. Repository-wide, 35 alerts were open; the other 7 are on `minimatch`, `glob` and `zod` lockfiles outside this lane.
- **After:** both sites pin `astro` **7.4.14**, the latest 7.x. The highest `first_patched_version` among the 28 alerts is 7.4.7 (GHSA-r3h5-4585-7x3w), so 7.4.14 clears every one of them.
- **Other versions:** `@astrojs/check` moves to 0.9.12, the latest, whose peer is `typescript ^5 || ^6`. `typescript` stays 5.8.3. `engines.node` becomes `>=22.23.4`, astro 7's floor.
- **How:** the change is made in one template, `templates/sce-gdr-01/package.json.template`. Both sites are regenerated through the compiler's generic path at the same pinned compiler commit as GDR-E4 (`064cbf9e79e5fb0f6759abe520441228d7a184af`). The compiler is unchanged, and nothing under `inputs/` changed.
- **Verification:** `npm audit --omit=dev` reports **0 vulnerabilities** in a fresh install of either realized site. After this PR merges, the CTO re-queries the open-alert count.

Alerts list query: `gh api "repos/Quantum-L9/website-bot/dependabot/alerts?state=open&per_page=100"`.

| Severity | GHSA | Fixed in |
|---|---|---|
| critical | GHSA-26w7-cxv4-gfx2 (RCE via AVIF image optimization) | 7.2.8 |
| high | GHSA-2pvr-wf23-7pc7 (Host-header SSRF) | 6.4.6 |
| high | GHSA-8hv8-536x-4wqp (reflected XSS via slot name) | 6.3.3 |
| medium | GHSA-r3h5-4585-7x3w | **7.4.7** (highest) |
| medium | GHSA-98hj-9722-w3j8, GHSA-376h-93r7-7g6f, GHSA-4g3v-8h47-v7g6, GHSA-f48w-9m4c-m7f5, GHSA-jrpj-wcv7-9fh9, GHSA-j687-52p2-xcff | 7.3.2, 7.2.4, 7.1.0, 7.0.6, 6.4.6, 6.1.6 |
| low | GHSA-mh32-jxcr-mh9f, GHSA-7pw4-f3q4-r2p2, GHSA-xr5h-phrj-8vxv, GHSA-g735-7g2w-hh3f | 7.4.5, 7.0.4, 6.1.10, 5.18.1 |

(14 advisories, each open once per site.)

## Versions and the documentation consulted

Context7 was consulted for `/withastro/docs` (Astro's official documentation). It served the current docs because no v7-specific index exists. Sources:

- **`install-and-setup.mdx`:** "Node.js — v22.23.4 or higher. Odd-numbered versions like v23 are not supported." Hence `engines.node: ">=22.23.4"`.
- **`guides/upgrade-to/v6.mdx`:** drops Node 18 and 20; removes experimental flags; `Astro.site` / `Astro.generator` in `getStaticPaths` are deprecated; `emitESMImage` is removed. None of these is used by the templates: they have no `getStaticPaths`, no experimental flags and no image APIs.
- **`guides/upgrade-to/v7.mdx`:** experimental flags (`logger`, `queuedRendering`, `rustCompiler`, `advancedRouting`, `cache`, `routeRules`) are removed or stable, and astro moves to Vite 8. None is used. The templates carry no Vite configuration.
- **`guides/upgrade-to/v5.mdx`:** `output: 'hybrid'` is removed and `'static'` is the default. The templates use `output: "static"`.

Package versions come from the npm registry (`npm view`): `astro` `latest` is 7.4.14, and `@astrojs/check` `latest` is 0.9.12 with peer dependency `typescript: ^5.0.0 || ^6.0.0`.

The templates use **no adapter and no integration**. The realized `package.json` depends only on `@astrojs/check`, `astro` and `typescript`, so there is no `@astrojs/node`, `@astrojs/vercel` or `@astrojs/sitemap` to bump.

## Reachability of the critical and high advisories (file evidence)

| Advisory | Needs | Used by either site? | Evidence |
|---|---|---|---|
| GHSA-26w7-cxv4-gfx2 (AVIF RCE) | astro image optimization (`astro:assets`, `<Image>`, `<Picture>`, `getImage`, the image service) | **No** | `grep -rn "astro:assets\|getImage\|<Image\|<Picture"` over `templates/sce-gdr-01` and `realized/sce-gdr-01` matches nothing. The logo is a plain `<img src="/images/<file>">` served from `public/` (`templates/sce-gdr-01/src/layouts/Base.astro.template`). `public/` files are copied verbatim, never processed. |
| GHSA-2pvr-wf23-7pc7 (Host-header SSRF) | on-demand server rendering (an adapter, `output: 'server'`, or a page opting out of prerendering) | **No** | `templates/sce-gdr-01/astro.config.mjs.template` sets `output: "static"`, with no `adapter`. The realized `package.json` lists no adapter. No page exports `prerender = false`. |
| GHSA-8hv8-536x-4wqp (XSS via slot name) | rendering a slot name derived from request input | **No** at build time | Static output is rendered once at build from pinned inputs, not from requests. |

Neither the critical nor the two high advisories was reachable on these static sites. They are fixed regardless, because the alerts count against the pinned manifests.

## Regeneration (W5)

From the Website-Bot root, with the compiler checkout at `064cbf9e79e5fb0f6759abe520441228d7a184af` (`<compiler>`), run for each client:

```bash
rm -r realized/sce-gdr-01/<client>
<compiler>/.venv/bin/python -m l9_semantic_compiler compile \
  semantic/sce-gdr-01/<client>.compile-request.yaml \
  | sed -e '${/^$/d}' > realized/sce-gdr-01/<client>.compile-result.yaml
```

- **What changed:** only `package.json` changed in each realized tree, along with each request's pinned digest of `package.json.template` and each compile result.
- **Byte-identical regeneration:** `tests/unit/sce-gdr-01-e4-realization.test.ts` regenerates each site twice, with `L9_SEMANTIC_COMPILER_ROOT` set, and both match the committed tree byte for byte.
- **Provenance:** every template, the logo, the spec envelope and the SEO-Bot package are still listed by digest in each compile result's provenance and receipt.
- **Always-on checks:** the request pins match the current inputs, and the realized trees equal the compiler's recorded digests.

**Lockfiles.** None is committed under `realized/`. A lockfile is not compiler output, and Website-Bot's existing build (`SiteBuildStage`) runs `npm install` when no lockfile exists. Versions are pinned exactly in `package.json`.

## W4 for the auditor

This is Website-Bot's existing build (the `SiteBuildStage` sequence), run in a copy so that `node_modules` and `dist` never land in `realized/`. Node must be v22.23.4 or later.

```bash
cp -r realized/sce-gdr-01/quantumaipartners_com /tmp/qap-site && cd /tmp/qap-site
npm install && npm run check && npm run build
npx astro preview --port 4321
```

The same commands apply to `supplementalinsurancepros_com`.

QAP routes to check in Chromium (five): `/`, `/crm-transformation`, `/revops`, `/how-it-works`, `/contact`. Expected on each:
- 0 console errors;
- the locked logo loads, and `dist/images/quantum-ai-partners-logo-LOCKED.jpg` is byte-identical to `inputs/quantum_ai_partners/assets/quantum-ai-partners-logo-LOCKED.jpg`;
- the header CTA "Get AI Here" links to `/contact`;
- the package's copy is present (title, description, every section heading and block).

supplemental-insurance-pros routes (nine): `/`, `/insurance-supplementing`, `/homeowners`, `/contractors`, `/service-area`, `/about`, `/faq`, `/contact`, `/thank-you`.

Observed by this lane, not a W4 verdict:

| Check | QAP | supplemental-insurance-pros |
|---|---|---|
| `astro --version` | `v7.4.14` | — |
| `npm run check` | 0 errors, 0 warnings, 0 hints | 0 errors, 0 warnings, 0 hints |
| `npm run build` | 5 pages | 9 pages |
| `npm audit --omit=dev` | 0 vulnerabilities | 0 vulnerabilities |

For QAP, a Chromium probe found: all five routes return 200 with 0 console errors, the CTA reads "Get AI Here", the logo loaded, and the package's `h1` is present on each.

For supplemental-insurance-pros, a Chromium probe found: all nine routes return 200 with 0 console errors. The CTA reads the spec's "Request a Claim Review", and each `h1` is the route's title.

## Tests

The new test in `tests/unit/sce-gdr-01-e4-realization.test.ts` is `<client>: astro is pinned at or above every patched version, static output, no image service`. It asserts, for both clients:
- an exact `astro` version at or above 7.4.7;
- `engines.node >=22.23.4`;
- dependencies exactly `@astrojs/check`, `astro`, `typescript` (no adapter);
- `output: "static"`;
- no image-service usage in any realized source file.

It fails on the pre-lane tree (astro 5.16.9). No existing assertion changed. Results: 11 passed with `L9_SEMANTIC_COMPILER_ROOT` set; without it, the W5 regeneration test is skipped, as documented in `GDR-E4.spec.md`.

## Supersedes

This supersedes `docs/sce-gdr-01/GDR-E4.spec.md` "Decisions recorded in this lane" on one point. The realized `package.json` no longer pins `SiteAssemblerStage`'s `astro` 5.16.9 and `@astrojs/check` 0.9.4. It now pins 7.4.14 and 0.9.12, as above. Website-Bot PR #410 (Dependabot) is left open and untouched; Dependabot closes it once this fix lands.
