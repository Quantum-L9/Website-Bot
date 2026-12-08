# M5-WIT: parity and rollback witnesses buildable now

Brief-SHA256: b2052050b04ee1b2f626d91d855ac596c4d1985092897bc2b3eb851d6f1ba100

Campaign `wb-c11-sce-gdr-02`, sub-campaign M5 (legacy retirement), record `wb-c11-sce-gdr-02-m5`. Lane kind: builder. Base: Website-Bot `main` `096265e940cbdc6d40479fe7b55140de655c60aa`.

## Goal

M5 retires the legacy entry points only after parity, acceptance and rollback are independently shown ([I10](../COMPILER_NATIVE_INVARIANTS.md), E13, [`DECISIONS.yaml`](../DECISIONS.yaml) D-10 and D-13, E10). This lane builds every parity and rollback witness that current `main` supports without #439 (M2). It records each one it cannot build as a typed gap with an owner. It does not plan the retirement (lane M5-PLAN), delete legacy code, or change `src/stages/**` or the compiler.

## What the witnesses run on

Everything runs offline, on recorded fixtures, with no paid call and no network.

- **Recorded compiler output (RECORDED).** This is the pinned compiler's actual QAP-v1 output, committed by L3:
  - [`realized/sce-gdr-02/quantumaipartners_com.v1/`](../../../../realized/sce-gdr-02/quantumaipartners_com.v1/);
  - its [compile result](../../../../realized/sce-gdr-02/quantumaipartners_com.v1.compile-result.yaml);
  - its [request](../../../../semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml).

  [`tests/fixtures/c11-m5/replay.ts`](../../../../tests/fixtures/c11-m5/replay.ts) replays it through the real `CompilerRealizationStage` at its `ProcessRunner` seam. Every byte a parity witness reads is first checked against the digest the compiler itself observed for that file. The replay reads these files live, so it follows any later recompile of that tree.
- **6c stage (STAGE).** The L6 6c stage on its committed request fixture, through the L7 compiler double ([`tests/fixtures/c11-enforcement/compiler.ts`](../../../../tests/fixtures/c11-enforcement/compiler.ts)). It exercises the stage's own control-flow responsibilities.
- **Accepted release.** [`tests/fixtures/c11-m5/accepted-release.ts`](../../../../tests/fixtures/c11-m5/accepted-release.ts) produces a compiler-realized release with the existing stages only:
  1. realize;
  2. fixture build, publication and preview deployment;
  3. `ReleaseReceiptStage`;
  4. `ReleaseReceiptFinalizerStage`, after a passed visual QA.

  The rollback under test is the existing [`src/realization/rollback.ts`](../../../../src/realization/rollback.ts). No parallel rollback is built.

Status values:

- **RUN** passes on every run.
- **TODO(gap)** is a `node:test` `todo`. Its body runs on every run and reports the gap; it never passes silently.
- **WAITS_ON #439** needs the integrated M2 run.

No witness is skipped.

## Rollback witnesses: [`tests/unit/c11-m5-rollback-witness.test.ts`](../../../../tests/unit/c11-m5-rollback-witness.test.ts)

| Test title (prefix) | Property proven | Status |
|---|---|---|
| `M5 rollback positive (target)` | An accepted compiler-path release resolves to exactly its receipt's coordinates: receipt, client, build, source and dist digests, commit, deployment and realization output digest. Every evidence reference verifies, and its bytes hash to the receipt. | RUN |
| `M5 rollback positive (restore)` | The accepted realized source restores byte-identically. The restored digest equals the receipt's `source_digest`, and every file is the compiler's recorded output (`realizationDrift` reports none unrecorded). | RUN (test harness restore, see G03) |
| `M5 rollback positive (no legacy assembler)` | Resolving and restoring runs `SiteAssemblerStage`, `SiteBuildStage` and `CompilerRealizationStage` zero times (`run` is instrumented). `rollback.ts` reaches no `src/stages/**` and no `FactoryExecutionPlan`, directly or transitively. `rollbackFindings` is empty over the repository. | RUN |
| `M5 rollback negative (digest mismatch)` | A post-acceptance edit of realized source makes the restore report the file as a mismatch, and the digest no longer equals the receipt's. | RUN |
| `M5 rollback negative (tampered evidence)` | Tampered assembly, build, realization or receipt evidence: `resolveRollbackTarget` refuses, so nothing is restored. | RUN |
| `M5 rollback negative (tampered evidence, typed)` | The same refusals are a typed `BuildError LEGACY_REALIZATION_REFUSED`. | TODO(M5-WIT-G01) |
| `M5 rollback negative (legacy assembler)` | `refuseLegacyRealization` is typed. Four legacy rollbacks are refused by `rollbackBlockFindings`: constructs the assembler, calls it, regenerates through the plan, selects `'site-assembler'`. A planted rollback is found by the whole-tree `rollbackFindings` scan CI runs. | RUN |
| `M5 rollback (production restore executor)` | A production executor writes an accepted release's bytes back, bound to the resolved target. | TODO(M5-WIT-G03) |

## Parity witnesses: [`tests/unit/c11-m5-parity-witness.test.ts`](../../../../tests/unit/c11-m5-parity-witness.test.ts)

There is one test per row of [`integration/legacy-responsibilities.yaml`](../integration/legacy-responsibilities.yaml), plus analytics and three path-level tests. Legacy comparisons call the legacy output contract's own functions on the same DomainSpec: `renderRobotsTxt`, `sitemapUrls`, `canonicalUrl` and `siteSpecFromDomainSpec`.

| Test title (prefix) | Responsibility (class) | Source | Legacy comparison | Status |
|---|---|---|---|---|
| `M5 parity (plan)` | Plan topology: the compiler stage holds the assembler's mandatory slot on the recorded request, and the assembler is absent (local-proof, publish-proof, end-to-end). | plan | — | RUN |
| `M5 parity (recorded output)` | The recorded tree is exactly the compiler's observed outputs, digest for digest. | RECORDED | — | RUN |
| `M5 parity (stage accepts the recorded compiler output)` | The plan's stage realizes the recorded QAP-v1 output. | RECORDED | — | TODO(M5-WIT-G02) |
| `M5 parity (rendered acceptance, WAITS_ON #439)` | Integrated build, rendered-site validation (single H1, head), discoverability on dist, image validation and axe. | — | — | WAITS_ON #439 |
| `R-01 parity` | Input validation (retain) | STAGE | Legacy and compiler both refuse a client mismatch with `BuildError`; no compile runs. | RUN |
| `R-02 parity` | Lead capture from verified evidence (retain) | RECORDED | — | TODO(M5-WIT-G04) |
| `R-03 parity` | Trusted-shell CSP header and meta (retain) | RECORDED | `shellPolicy()` | TODO(M5-WIT-G05) |
| `R-04 parity` | robots.txt and sitemap page set (retain) | RECORDED (endpoints executed) | robots.txt byte-equal to `renderRobotsTxt`; sitemap URLs equal `sitemapUrls` | RUN |
| `R-05 parity` | JSON-LD placement (retain) | RECORDED | Organization and WebSite name and url equal the legacy site spec | TODO(M5-WIT-G06) |
| `R-06 parity` | Deploy target and identity (retain) | STAGE | — | TODO(M5-WIT-G07) |
| `R-07 parity` | Atomic materialization (retain) | STAGE | Same contract: a refused compile leaves the prior tree and writes no evidence | RUN |
| `R-08 parity` | Assembly manifest (retain) | STAGE | Same evidence kind and schema, and `sourceDigest` binds the tree | RUN |
| `R-09 parity` | Template identity (replace) | STAGE | Template version and digest are the profile's; inputs are pinned by digest | RUN |
| `R-10 parity` | Project scaffold (migrate) | RECORDED | Sandbox image astro version | TODO(G-04, D-20) |
| `R-11 parity` | Site configuration (migrate) | RECORDED + STAGE | — | TODO(G-02) |
| `R-12 parity` | Route head (migrate) | RECORDED | REDESIGN contract: title and description verbatim from the pinned SEO-Bot package | RUN |
| `R-13 parity` | Route pages (migrate) | RECORDED | Exactly one page per route at `pagePathForRoute` (the rendered single H1 is in the #439 test) | RUN |
| `R-14 parity` | Section composition (replace) | RECORDED | No section registry or renderer; sections resolved from the presentation spec | RUN |
| `R-15 parity` | Section variants (replace) | RECORDED | No variants module and no `ds_*_variant` | RUN |
| `R-16 parity` | Design tokens (replace) | RECORDED | No literal value; every token maps to a presentation-spec property (contrast and axe are in the #439 test) | RUN |
| `R-17 parity` | Delivered images (migrate) | RECORDED | Opaque-asset outputs pinned by digest (ImageValidation half is G-02) | RUN |
| `R-18 parity` | Gallery extras (migrate) | RECORDED | — | TODO(M5-WIT-G08) |
| `R-19 parity` | Conceptual illustrations (replace) | RECORDED | No catalogue; every image is a spec-declared slot (D-23 Q2) | RUN |
| `R-20 parity` | Visual enhancement slots and structured blocks (replace) | RECORDED | None realized | RUN |
| `R-21 parity` | REDESIGN_IMPROVE pages (replace) | plan + RECORDED | — | TODO(M5-WIT-G09) |
| `R-22 parity` | COPY content lookup (retire) | RECORDED | Content per route is the pinned package; no component-keyed copy | RUN |
| `R-23 parity` | Base layout head (retain) | RECORDED (siteConfig executed) | Canonical URL per route equals the legacy `canonicalUrl` | RUN |
| `R-24 parity` | Shell stylesheet and fonts (retain) | RECORDED | — | TODO(M5-WIT-G10) |
| `R-25 parity` | Lead form component (retain) | RECORDED | — | TODO(M5-WIT-G04) |
| `R-26 parity` | Template verification scripts (retire) | RECORDED | Not shipped (the script-to-validator mapping belongs to M5-PLAN) | RUN |
| `A-01 parity` | Analytics, post-realization M-02 (retain) | RECORDED + `PostHogSnippetStage` | Same stage, same anchor path and bootstrap as on the legacy layout (G-01 closed) | RUN |

Totals:

- Rollback witness: 8 tests, of which 6 are RUN and 2 TODO.
- Parity witness: 31 tests, of which 19 are RUN, 11 TODO and 1 WAITS_ON #439.

## Gap register

Each gap is typed, has an owner, and is open until its `todo` witness passes. M5 retires no row whose witness is not RUN (D-10).

| Gap | Statement | Evidence | Owner | Blocks |
|---|---|---|---|---|
| M5-WIT-G01 | `resolveRollbackTarget` lets `FileEvidenceStore.loadValidatedReleaseBundle`'s untyped `Error` ("`<kind>` evidence hash mismatch") escape for tampered assembly, build and receipt evidence. Only a stale realization reference is typed. It fails closed but not typed (I05: "failures MUST remain explicit, attributable"). | [`src/realization/rollback.ts:30-35`](../../../../src/realization/rollback.ts); [`src/pipeline/evidence/FileEvidenceStore.ts:592-598`](../../../../src/pipeline/evidence/FileEvidenceStore.ts) `readRaw` | L6 (rollback seam); CTO-QUESTION M5-Q2 | rollback leg of D-10 |
| M5-WIT-G02 | `CompilerRealizationStage` refuses the real QAP-v1 output with `SITE_ASSEMBLY_FAILED: missing required file: public/robots.txt`. `validateGeneratedSite` requires a static `public/robots.txt`, but the L3 trusted shell realizes robots as the endpoint `src/pages/robots.txt.ts`. | [`src/validation/validate-generated-site.ts:24-34`](../../../../src/validation/validate-generated-site.ts) | L6 seam (G-03 follow-on); CTO-QUESTION M5-Q2 | every stage-level parity row; M2 |
| M5-WIT-G03 | Main has no production executor that writes an accepted release's artifacts back: rollback ends at `resolveRollbackTarget`. The byte-identical restore here is a test harness. | `src/realization/rollback.ts` exports | L6 / CTO (M4 cutover) | rollback leg of D-10 |
| M5-WIT-G04 | No lead-capture semantic input derived from `LeadEndpointVerification` evidence enters the compile request, and the sce-gdr-02 shell realizes no form component. | recorded request `semantic_inputs`; recorded tree | L3 shell templates + L6 seam | R-02, R-25 |
| M5-WIT-G05 | The recorded output has no CSP: `vercel.json` has no headers and the layout has no meta. The layout also sets an inline `style` attribute, which the legacy `style-src-attr 'none'` forbids. | `realized/.../vercel.json`, `src/layouts/BaseLayout.astro` | L3 shell templates (ADR-0023) + L6 seam | R-03, W6 |
| M5-WIT-G06 | Per-route JSON-LD (legacy `routeSchemas` from `SchemaGeneratorStage` / `RedesignSchemaSerializerStage`) is not a compile input. Only the site-wide schema is emitted. | recorded request; `BaseLayout.astro` | L6 seam + L3 shell layout | R-05 |
| M5-WIT-G07 | `CompilerRealizationStage` sets no `ctx.deployTarget`; R-06 says it "moves unchanged into the compiler-path stage". | `src/stages/CompilerRealizationStage.ts` | L6 | R-06 |
| M5-WIT-G08 | No compiler-path step prepares gallery renditions as pinned assets, and no fixture exercises a gallery. | recorded request | L6 seam | R-18 |
| M5-WIT-G09 | No compiler-path request or fixture carries an accepted redesign blueprint; REDESIGN_IMPROVE is unexercised on the compiler path. | recorded request | L6 seam | R-21 |
| M5-WIT-G10 | The recorded output ships no `@font-face` or `public/fonts`. Font delivery is a trusted-shell obligation (closure SITE-TYP-01). | `realized/.../src/styles/global.css` | L3 shell templates | R-24 |
| G-02 (seam-design) | `ImageValidationStage` reads `ctx.siteConfig`, which only the assembler sets. | [`integration/seam-design.md`](../integration/seam-design.md) | L6 (D-23 Q3) | R-11, R-17 |
| G-04 (seam-design, D-20) | The compiled astro version is not the sandbox image's. | `build-sandbox/image/package.json` | sandbox image owner | R-10 |

## Decisions recorded (lane-local)

- **The parity source is the recorded real compiler output, not the 6c stage's test double.** The double writes placeholder bytes, so asserting a shell responsibility on it would prove nothing. The recorded output is the compiler's own, verified against its own observations. The stage path is still witnessed:
  - the plan test;
  - the stage-acceptance `todo` (G02);
  - the STAGE rows R-01 and R-06 to R-09.
- **Recorded TypeScript endpoints are executed.** `robots.txt.ts`, `sitemap-*.xml.ts` and `siteConfig.ts` are imported and called, so R-04 and R-23 compare behaviour, not text.
- **The byte-identical restore is a test harness, and the gap is named G03.** Production code was not changed. The brief allows a production change only for a witness-exposed defect, after a CTO-QUESTION.
- **Wiring into `make test-fast`.** Both tests run under `scripts/run-site-factory-tests.mjs --scope=local` automatically (all of `tests/unit`). The `Repo.mk` `repo-test-fast` line waits for CTO ANSWER [M5-Q1].

## Commands

```bash
L9_MEMORY_MODE=disabled node --import tsx --test tests/unit/c11-m5-rollback-witness.test.ts
L9_MEMORY_MODE=disabled node --import tsx --test tests/unit/c11-m5-parity-witness.test.ts
```
