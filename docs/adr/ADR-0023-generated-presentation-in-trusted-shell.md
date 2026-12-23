<!-- L9_META: layer=architecture, role=creative_realization_adr, status=accepted, version=1.0.0 -->
# ADR-0023: Generated Presentation Inside a Trusted Shell

## Status
> **Superseded in part (2026-12-08, operator)** by
> [ADR-0024](ADR-0024-compiler-only-website-realization.md): the model-written
> presentation body and the model calls of §6 are superseded; website realization is
> semantic-compiler only. The trusted shell, sandbox, CSP, content-authority, economics
> and acceptance obligations below are retained. The text below is unchanged history.

> **Amended on one point (2026-12-23, operator)** by
> [ADR-0026](ADR-0026-analytics-script-origin.md): a site on PostHog Cloud may also declare that
> region's assets origin in §1's `script-src` and `connect-src`.

**Accepted** (2026-12-04, operator), option (c). The operator's decision, verbatim: "accept OD-1 to OD-9 as proposed, approve OD-10".
The resolution of each open decision is recorded in
[`CREATIVE_REALIZATION_PLAN.md`](../campaigns/campaign-10/CREATIVE_REALIZATION_PLAN.md) §0.

## Date
2026-12-04

## Authority
Operator product standard of 2026-12-04 ("complete, secure, discoverable, researched,
original websites"), Campaign 10 finding F-010, handoff decision 2 (PR #399,
`docs/campaigns/campaign-10-handoff.md` §5). This ADR extends ADR-0002 (SEO-Bot build-time
boundary), ADR-0003 (capability routing), ADR-0016 (release evidence spine), ADR-0018
(WebsiteBuildBlueprintV2 single authority), ADR-0020 (no provider fallback) and ADR-0021
(judge enforcement). It supersedes none of them.

## Context

**Facts** (read at Website-Bot `origin/main` `0e4b0a1` unless marked):

1. Layout comes from a fixed registry of 14 Astro section components
   (`astro_template/src/components/SectionRegistry.ts:2-17`). Two opt-in static variants,
   `layout:editorial` and `layout:diagram` (`:32`), are selected only by the spec author through
   `route.template` (`src/stages/SiteAssemblerStage.ts:599-620`).
2. `resolveSectionRenderer` (`SectionRegistry.ts:126-139`) maps a class to a registered component,
   a variant or a generic prose renderer. Unsupported compositions fail the build (`:101`).
3. A model chooses section order and class only when market research is requested
   (`src/stages/CompetitiveIntelligenceStage.ts:520-524`, whose own prompt forbids layout and
   design). Otherwise the spec's `route.components` decide
   (`src/intelligence/WebsiteBuildBlueprintCompiler.ts:282`), padded to spec-component parity
   (`:269`), with a fabricated `canonical-coverage` prose section when both are empty (`:286`).
4. The only design model call returns colour and font tokens
   (`src/stages/DesignIntelligenceStage.ts:841`).
5. `SiteBuildStage` runs `npm ci|install`, `npm run check` and `npm run build` as the factory
   user with unrestricted network (`src/stages/SiteBuildStage.ts:130-175`).
6. No Content-Security-Policy is emitted anywhere (`astro_template/vercel.json` has no `headers`;
   grep of `astro_template/src` finds none). `PostHogSnippetStage` injects a third-party script
   from `POSTHOG_HOST` (default `https://us.i.posthog.com`, `src/stages/PostHogSnippetStage.ts:132-142`).
7. The accessibility floor today is `<main>` presence and `alt` on every image
   (`src/validation/rendered-site.ts:286, 314-320`). No automated WCAG audit runs.
8. Summary (UPSTREAM_GAPS.md §C, PR #402): no model output reaches markup, CSS layout, composition
   or imagery placement. **Model-generated presentation does not exist.**
9. The build-sandbox spike (`docs/campaigns/campaign-10/SANDBOX_SPIKE.md`, PR #399) built generated
   Astro, CSS, SVG and vanilla JS under `--network none --read-only --user 65534 --cap-drop ALL`,
   pids, memory, CPU and wall limits. 15 of 15 hostile controls were blocked or contained; none
   failed. Dist was byte-identical in 6 of 6 builds. Builds took 1.6–1.9 s. Output symlinks (N3')
   escape a naive copy-out, so production must refuse symlinks. Five controls passed the static
   validator (N1b, N5b, N5c, N5d, N7b): the static validator is a first filter, not the boundary.
10. Concept D is hand-built, not factory output (handoff §6). Its open defect 3, "inner-route first
    viewports look alike", is the failure this ADR must prevent in generated output.

**Problem.** The operator requires original, route-specific compositions and visual storytelling
from a generic factory mechanism, with no handcrafted site, fixed preset or unreported fallback.
The existing mechanism can only reorder 14 fixed components. At the same time, every deterministic
obligation (discoverability, transport, accessibility, content authority) must survive any amount
of creative freedom (UPSTREAM_GAPS.md §0).

## Options

| Criterion | (a) Extend SectionRegistry and compiler vocabulary | (b) Trusted shell + sandboxed generated body | (c) Hybrid: (b) plus shell-owned functional primitives |
|---|---|---|---|
| **Originality** | Low. More components and variants enlarge a preset catalogue; the factory-seam proof found this vocabulary "works as a preset catalogue" (handoff §3, AT3). Two sites with the same classes render the same. | High. The model writes each route's composition, CSS and SVG. | High. Same as (b) for composition, storytelling, CSS, SVG and motion. |
| **Security** | High. No untrusted code. | High if the sandbox, validators and symlink-refusing copy-out are all present (spike: 15/15). Residual: rootful runc, client JS. | Higher than (b): forms, FAQ and compliance text, which carry claims and user data, are never model-authored markup. |
| **Accessibility** | Fixed components can be audited once. | Every generated route must be audited at build time. | As (b), but the riskiest widgets (forms, accordions, nav) are shell-owned and audited once. |
| **Determinism and replay** | Fully deterministic. | Deterministic given recorded generation: the spike's dist was byte-identical given identical source. Generation is recorded like every other provider reply. | As (b). |
| **Cost** | $0 added. | One model call per route plus one site-level call (plan §4). | As (b). |
| **Reuse of existing stages** | Extends `SectionRegistry`, the compiler and `SiteAssemblerStage`. | Extends `DesignIntelligenceStage`, `SiteAssemblerStage` and `SiteBuildStage`, plus the spike's runner and validators. | As (b), and keeps the existing `contact_form`, `faq`, `compliance_note` and `disclaimer` components as shell primitives. |
| **Meets "no fixed presets"** | **No.** | Yes. | Yes. Primitives are placed and styled by the generated body; they carry function, not composition. |

## Decision (accepted 2026-12-04)

**Adopt option (c).** Each built site is a **trusted shell** that owns every deterministic obligation, plus one **generated presentation body** per route. The body is written by a model, built in the sandbox, validated, and allowed only to arrange and style accepted content.

No new frontend framework is introduced. The body is Astro components, CSS, SVG and vanilla JS. It is built by the same pinned Astro toolchain as `astro_template`, now baked into one trusted image.

### 1. Trusted shell (deterministic, never generated)

The shell is emitted by `SiteAssemblerStage` from the DomainSpec and accepted content. Generated
output cannot override it, because the generated tree is mounted read-only and can only fill the
body slot. The shell owns:

- **Head:** title, meta description, canonical, robots meta, JSON-LD (`SchemaGeneratorStage`,
  `RedesignSchemaSerializerStage`), sitemap and `robots.txt` (#401 `src/discoverability/generate.ts`).
- **Navigation, header, footer, the logo bytes** (copied verbatim, never re-encoded), contact facts
  and CTA destinations (the spike's `ContactAction` renders only `tel:`, `mailto:` and relative URLs).
- **Functional primitives:** the contact form, the FAQ list and the compliance note or disclaimer.
  Each is rendered from typed props only. The generated body must place each primitive the route's
  blueprint requires exactly once, and may style its container but not its internals.
- **Accessibility floor:** `lang`, a skip link, one `<main>`, the landmark order, focus styles and a
  `prefers-reduced-motion` reset that applies to the body.
- **CSP:** emitted as a response header in the generated `vercel.json` and as a meta tag:
  `default-src 'self'`, `script-src 'self'` plus the shell-declared analytics origin (OD-4),
  `connect-src 'self'` plus that origin, `img-src 'self' data:`, `font-src 'self'`,
  `style-src 'self'`, `style-src-attr 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`,
  `form-action` set to the shell's lead endpoint only. The body can add no origin.
  The policy is static: it carries no `'unsafe-inline'`, no nonce and no hash. That works only
  if the built site has **no executable inline code**, so the shell externalizes what is
  inline today (FACT):
  - the design-token `style` attribute on `<html>`
    (`astro_template/src/layouts/BaseLayout.astro:161`) becomes a generated `:root { … }`
    rule in a shell stylesheet;
  - the inline `@font-face` `<style>` (`BaseLayout.astro:177`) becomes a shell stylesheet file;
  - the inline PostHog bootstrap (`src/stages/PostHogSnippetStage.ts:142`, which uses
    `define:vars`) becomes a shell-owned static script. It reads its key and host from `data-`
    attributes on its own `<script src>` tag. Allowing or proxying the remote `array.js` alone
    would not authorize an inline bootstrap.

  Astro is configured with `build.inlineStylesheets: "never"`. JSON-LD stays inline, because a
  `type="application/ld+json"` data block is not executed and `script-src` does not govern it.
  The post-validator (E4) rejects any other inline `<script>`, `<style>` or `style=` attribute,
  in the shell or the body. A browser check (E5) records zero `securitypolicyviolation` events.
  Hash-based authorization is rejected: hashes would have to be computed over the built bytes
  and written back after the build, which changes the digested source.
- **Transport and access rules:** HTTPS-only `site_url`, redirects, HSTS and the protected-route rules
  stay in the deploy configuration and the contract 1.2.0 `transport.*` checks (UPSTREAM_GAPS.md §A).
  The body has no access to them.

### 2. Content authority

The body consumes accepted SEO-Bot content verbatim, through typed `RouteProps`. The props come
from the accepted `StructuredContentPackage`, projected by `StructuredContentProjectionStage` and
`RedesignContentAuthorityStage` (ADR-0002, ADR-0018). The body **never writes copy, FAQs, claims,
headings, alt text or labels**. Astro's default escaping renders every fact; the spike proved this by
rendering `<b>only</b>` as literal text.

The post-build validator extracts every visible text node and every `alt`, `aria-label` and `title`
value inside the body slot. Each must equal a value in the route's props, or a string on the
operator-approved interface-label list (OD-3). Anything else fails the build.

### 3. Sandbox contract

This is the spike's design, made normative.

| Item | Rule |
|---|---|
| Inputs | `/gen` (generated tree, read-only), `/trusted` (shell, page wrappers, props JSON, approved image assets; read-only). Nothing else. |
| Output envelope | `src/generated/routes/<route-id>.astro`, `parts/*.astro`, `styles/*.css`, `scripts/*.js` (vanilla, no imports), `art/*.svg`. Nothing outside it. No config, `package.json`, lockfile, integration or Vite file. |
| File types | `.astro`, `.css`, `.js`, `.svg` only. Raster images come only from the trusted asset manifest, referenced by id. |
| Size limits | 64 KiB per file, 64 files and 512 KiB per site of source. 32 MiB built output. |
| Imports | Relative imports inside `/gen`, plus the shell's `@shell/types` and `@shell/primitives`. No dynamic `import()`, `process`, `fetch`, storage, navigation or inline event handlers. |
| Symlinks | Refused at intake (pre-validator) and refused at copy-out (`lstat`; no symlink, device, FIFO or socket is ever copied). |
| Network | `--network none`. No dependency install in the untrusted step: the toolchain is baked into a trusted image whose image id and lockfile digest are recorded in the assembly manifest. |
| Process limits | uid 65534, read-only rootfs, `--cap-drop ALL`, `no-new-privileges`, `--pids-limit 256`, `--memory 1g`, `--cpus 2`, `noexec` tmpfs, no environment variables, no docker socket. |
| Time budget | `astro check` 60 s, `astro build` 60 s. Wall-clock enforced on the host (`docker kill`) and again inside the entry (`timeout`), plus a reaper for orphaned containers (spike residual risk 8). |
| Validation | Pre-validator (structural allowlist plus denylist) → sandboxed `check` and `build` → symlink-refusing copy-out → post-validator (envelope, sizes, external URLs, CSP-compatible output, the text-authority rule) → the existing `SiteBuildStage` per-route and source-digest checks → assembly. Any failure is `BuildError("BUILD_FAILED", …)`. |

### 4. Enforcement points (post-generation)

Each point runs on the built bytes, never on the generator's claims.

| # | Point | Enforces |
|---|---|---|
| E1 | `SiteAssemblerStage` (shell emission, config overwrite) | Head, nav, logo, primitives, CSP, `vercel.json`. Generated files cannot reach these paths. |
| E2 | Pre-validator, in `SiteBuildStage` before the container | Envelope, types, sizes, imports, symlinks, denylisted APIs |
| E3 | Sandbox runner, in `SiteBuildStage` | Network, filesystem, privilege, time, memory, process limits |
| E4 | Copy-out plus post-validator, in `SiteBuildStage` | Symlinks, external URLs, output size, text authority, **shell integrity**: head, nav and footer DOM equal to the shell-only reference render |
| E5 | `RenderedSiteValidationStage` | Rendered DOM facts, `externalRequests: []` beyond the shell's declared origin, the accessibility audit (plan §3) |
| E6 | `DiscoverabilityGateStage` (#401, contract ≥1.1.0) and its successors | robots, sitemap, canonical, indexing directives, no-JS content, JSON-LD types and facts, noindex, protected routes. Later, contract 1.2.0 `transport.*`. |
| E7 | `SiteQualityCheckStage` and `PlaceholderScanStage` | Copy floors, duplicates, placeholders |
| E8 | Distinctness gate (plan §3), in `SiteQualityCheckStage` | Route-specific, non-preset composition |

### 5. Fallback policy

There is no silent fallback. If generation, validation or the sandboxed build fails, or the
distinctness gate fails, the build fails with a named finding. The release receipt and the
acceptance verdict record `presentation.source`, which is `generated` or `registry`.

A registry-rendered build happens only when the spec explicitly declares
`presentation.mode: registry` (OD-2). It is reported in the evidence, and it fails creative
acceptance by definition. ADR-0020 still applies: no provider fallback, no automatic retry.

### 6. Where the model call lives

`DesignIntelligenceStage` keeps the token call and gains a site-level **visual-language** call (OD-5).
A per-route **composition** call runs after content authority and before `SiteAssemblerStage`.
It goes through capability routing (ADR-0003), the spend ledger, and recorded-provider replay.
Its prompt carries the route's props schema and content, the visual language, the shell slot
contract, and the reference evidence (A1) where available. It never carries the copy-writing
role: the model is told that every visible string is bound by prop reference.

## Consequences

- **Positive:**
  - Original composition per route.
  - The deterministic obligations get a single owner (the shell) and a named enforcement point each.
  - `SiteBuildStage` loses its per-build `npm install` and its network exposure.
  - A CSP exists for the first time.
- **Negative:**
  - A Docker image becomes a build dependency: a new protected file that needs approval (OD-6).
  - The factory host needs a container runtime.
  - Per-build model cost rises (plan §4).
  - Generated client JS ships to browsers, bounded by the CSP.
- **Residual risks** (from the spike):
  - A kernel or runtime escape under rootful runc (gVisor or rootless are not tested);
  - supply chain through the pinned lockfile;
  - the quality of model-generated structure is **UNKNOWN** until a recorded generation is judged.
- **Not decided here:**
  - the distinctness thresholds (calibrated in PR 3, ratified by the operator);
  - the paid acceptance run (standing hold).

## Alternatives rejected

- **(a)**, because it cannot meet "no fixed presets". It remains available only as the declared
  `registry` mode.
- **(b) without shell primitives**, because model-authored forms and FAQ markup put claims and user
  data inside untrusted code for no originality gain.
- **A new frontend framework or a second renderer**, because it is forbidden by the operator
  standard ("no parallel architecture") and is unnecessary: Astro already builds the spike's
  generated tree.
- **Concept D as a template**, because it is hand-built (handoff §6) and would be a preset.
