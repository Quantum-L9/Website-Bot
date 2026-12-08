# L6 6b: the compiler realization seam

Campaign `wb-c11-sce-gdr-02`, lane L6 part 6b. Spec: [`../lanes/L6-integration-qualification.md`](../lanes/L6-integration-qualification.md), added by the CTO pack PR #422 at commit `9f8e2db711f2ed71f39b03e694cf1d09aa17b5b5`. This is a design only: no `src/` file changes in 6a or 6b. Code was read at Website-Bot `main` `56502e8b2273488a581fa86d63cb590d8324f023`. The compiler is `l9-semantic-compiler-engine` `9294e4ef50621e922fb3d68335c1f9d36a004a0a`, qualified in [`compiler-qualification.yaml`](compiler-qualification.yaml).

Companion inventories:

- [`post-assembly-mutations.yaml`](post-assembly-mutations.yaml) lists every write into the realized tree after assembly.
- [`legacy-responsibilities.yaml`](legacy-responsibilities.yaml) classifies every SiteAssembler and template responsibility.

[`tests/unit/c11-integration-inventory.test.ts`](../../../../tests/unit/c11-integration-inventory.test.ts) checks every `path:line` citation in this file and the anchors in both inventories.

**Outcome.** The smallest seam is one new stage, `compiler-realization`. It **replaces** `site-assembler` in the plan when the run explicitly selects the compiler. This is the same replace-not-downgrade mechanism REDESIGN_IMPROVE already uses. Everything after assembly consumes it unchanged, except four gaps (G-01 to G-04, section 4) that the sce-gdr-02 templates or a decision must close before 6c.

## 1. How FactoryExecutionPlan selects realization today

There is no realization selection. `SiteAssemblerStage` is pushed unconditionally (`src/pipeline/FactoryExecutionPlan.ts:316`), between lead-endpoint verification (`src/pipeline/FactoryExecutionPlan.ts:315`) and image validation (`src/pipeline/FactoryExecutionPlan.ts:317`). It is mandatory in every mode (`src/pipeline/FactoryExecutionPlan.ts:72`), and a mandatory stage cannot be skipped (`src/pipeline/FactoryExecutionPlan.ts:268-273`).

The plan already switches mechanisms in one place: `buildIntent`. Under REDESIGN_IMPROVE the legacy content and schema stages are **absent**, not downgraded (`src/pipeline/FactoryExecutionPlan.ts:298-308`). Their mandatory names are rewritten through `REDESIGN_REPLACED_LEGACY` (`src/pipeline/FactoryExecutionPlan.ts:250-253`) in `mandatoryStagesFor` (`src/pipeline/FactoryExecutionPlan.ts:255-260`). Terminal convergence then fails any run whose mandatory stage did not converge (`src/pipeline/FactoryExecutionPlan.ts:169-183`).

**Design.** Add one option, `realization: "legacy-assembly" | "semantic-compiler"`, to `FactoryExecutionPlanOptions` (`src/pipeline/FactoryExecutionPlan.ts:42-54`). 6c keeps it default-off: an absent option means `legacy-assembly`, and that default flips only after W9 and operator acceptance.
- With `semantic-compiler`, the plan pushes `CompilerRealizationStage` where `SiteAssemblerStage` is today.
- A `REALIZATION_REPLACED_LEGACY = { "site-assembler": "compiler-realization" }` map is applied in `mandatoryStagesFor`, exactly as the redesign map is.
- `SiteAssemblerStage` is then **not in the plan**, so no code path can fall back to it (D-10). A compiler failure fails the mandatory stage, and terminal convergence refuses the run.

## 2. What the neighbouring stages consume and emit

| Stage | Consumes | Emits | Cited |
|---|---|---|---|
| DesignIntelligenceStage | spec, client vision or blueprint direction | `ctx.designTokens`, including layout tokens | `src/stages/DesignIntelligenceStage.ts:657`, `src/stages/DesignIntelligenceStage.ts:708` |
| SiteAssemblerStage | spec, design tokens (required: `src/stages/SiteAssemblerStage.ts:500-504`), generated content and schemas, image plan, lead evidence | the tree at `ctx.outputDir`; `ctx.siteConfig`; `ctx.deployTarget`; `assembly` evidence | `src/stages/SiteAssemblerStage.ts:388-457`, `src/stages/SiteAssemblerStage.ts:395-396`, `src/stages/SiteAssemblerStage.ts:444` |
| ImageValidationStage | `ctx.siteConfig.images`, image plan, `image_assets` evidence, `public/images` | `ctx.imageProvenanceWarnings` | `src/stages/ImageValidationStage.ts:44`, `src/stages/ImageValidationStage.ts:265` |
| PostHogSnippetStage | `src/layouts/BaseLayout.astro`, environment key and host | mutated layout and `public/l9-shell/analytics.js` | `src/stages/PostHogSnippetStage.ts:149-181` |
| SiteBuildStage | `assembly` evidence and the tree | refreshed `assembly`, `build` proof, `dist/` | `src/stages/SiteBuildStage.ts:197-207`, `src/stages/SiteBuildStage.ts:569-576` |
| Rendered, quality, visual QA and discoverability validators | `build.distDir` | reports under the evidence root | `src/stages/RenderedSiteValidationStage.ts:193`, `src/stages/SiteQualityCheckStage.ts:198`, `src/stages/PreDeployVisualQAStage.ts:75`, `src/stages/DiscoverabilityGateStage.ts:54` |
| ReleaseReceiptStage | `assembly`, `build` and optional publication and deployment evidence | release receipt binding `source_digest` | `src/stages/ReleaseReceiptStage.ts:51`, `src/stages/ReleaseReceiptStage.ts:104-111` |

Everything downstream of assembly reads only `ctx.outputDir`, `ctx.siteConfig`, `ctx.deployTarget` and the `assembly` evidence. That is the contract the new stage must meet, and it is why the seam is a stage replacement, not a parallel pipeline.

## 3. Where CompilerRealizationStage plugs in

At the `site-assembler` position (`src/pipeline/FactoryExecutionPlan.ts:316`), with the `Stage` interface (`src/pipeline/PipelineRunner.ts:164-168`):

- **name** `compiler-realization`, **version** declared so checkpoint reuse can key on it. The stage-version manifest needs an entry; today it lists `site-assembler` (`config/stage-version-manifest.json:9`).
- **evidence**: `inputs` are `image_assets` when images are planned, as for the assembler (`src/stages/SiteAssemblerStage.ts:363-368`). `outputs` are `assembly` (`src/stages/SiteAssemblerStage.ts:369`). `resumable: true`, `externalMutation: false`.
- **run**:
  1. Reuse R-01 and R-02 validation (`src/stages/SiteAssemblerStage.ts:483`, `src/stages/SiteAssemblerStage.ts:1426`).
  2. Build the compile request from the five versioned inputs (section 5).
  3. Run the compiler's public CLI into a fresh temporary `output_root`.
  4. Map stdout to success or a typed failure (section 8).
  5. Swap the root into `ctx.outputDir` with the assembler's backup and rollback (`src/stages/SiteAssemblerStage.ts:411-440`).
  6. Write `assembly` evidence through the existing `buildAssemblyManifest` (`src/validation/validate-generated-site.ts:187`), extended by the realization evidence record (section 7).
  7. Set `ctx.siteConfig` and `ctx.deployTarget`, so downstream stages see the same contract.
- **compiler invocation**: the pin is a full sha (D-09), installed as in 6a (`compiler-qualification.yaml` `install`). The compiler is not a Website-Bot npm dependency (GDR-E4 precedent: `tests/unit/sce-gdr-01-e4-realization.test.ts:36`). How the trusted build obtains the pinned compiler is an open decision for 6c (Q-2).

## 4. Gaps the compiler-path tree must close before 6c

These were observed by checking the SCE-GDR-01 compiled tree (`realized/sce-gdr-01/quantumaipartners_com`) against the unchanged downstream stages. They are not compiler gaps: each belongs to Website-Bot templates or a Website-Bot decision.

| Gap | Observation | Cited | Owner and route |
|---|---|---|---|
| G-01 | PostHog needs `src/layouts/BaseLayout.astro`, but SCE-GDR-01 realizes `src/layouts/Base.astro`. With a key configured the stage throws `POSTHOG_INJECT_FAILED`. Without a key it skips analytics. | `src/stages/PostHogSnippetStage.ts:149-151`, `src/stages/PostHogSnippetStage.ts:129-136` | L3 templates realize the shell layout at the anchor path (legacy R-23) |
| G-02 | ImageValidation reads `ctx.siteConfig`, which only the assembler sets. Unset, it reports "No site images". | `src/stages/ImageValidationStage.ts:44`, `src/stages/ImageValidationStage.ts:53-60`, `src/stages/SiteAssemblerStage.ts:395` | 6c stage sets the delivered-image view from pinned assets |
| G-03 | `validateGeneratedSite` requires nine shell files, of which SCE-GDR-01 has three. It also requires `src/pages/<slug>/index.astro`, while SCE-GDR-01 writes `src/pages/<slug>.astro`. Both the assembly manifest and SiteBuild's refresh throw `SITE_ASSEMBLY_FAILED`. | `src/validation/validate-generated-site.ts:24-34`, `src/validation/validate-generated-site.ts:125-128`, `src/validation/validate-generated-site.ts:153-170`, `src/stages/SiteBuildStage.ts:277` | L3 templates realize the shell files and validator page paths (R-03, R-04, R-13, R-24) |
| G-04 | The compiled template pins astro 7.4.14 (the GDR-ASTRO security floor). The build-sandbox image pins 5.16.9, and SiteBuild refuses any dependency mismatch. The legacy assembler is also on 5.16.9. | `build-sandbox/image/package.json:10`, `src/stages/SiteBuildStage.ts:357-364`, `src/stages/SiteAssemblerStage.ts:103` | CTO decision Q-1: the sandbox image is built from a Dockerfile, which this campaign forbids |

## 5. The five versioned inputs

Every input is pinned by sha256 in the compile request, with the shape of `semantic/sce-gdr-01/quantumaipartners_com.compile-request.yaml:4-22`. The compiler refuses other bytes at P2 (`REVISION_MISMATCH`).

| Input | Source on the compiler path | Pin |
|---|---|---|
| DomainSpec | the `l9.semantic-spec/v1` envelope from `scripts/generate-semantic-spec.ts`, over the spec `DomainSpecLoaderStage` loaded (`src/stages/DomainSpecLoaderStage.ts:45`) | `semantic_spec.digest` and `revision` |
| SEO content package | the SEO-Bot `structured_content_package` the content stages already accept | `semantic_inputs[]` with owner `Quantum-L9/SEO-Bot` |
| Presentation spec | `website-bot.presentation-spec/v1` (L2), authored by L8 | `semantic_inputs[]`, enveloped, by sha256 (W2) |
| Asset references | delivered images from `image_assets` evidence, plus the shell's fixed assets (analytics bootstrap M-01, fonts R-24, sandbox lockfile M-05) | `l9.binding/opaque-asset@1` outputs by digest |
| Realization profile | the compilation profile and its templates (`templates/sce-gdr-02/`, L3) | `compilation_profile.digest` plus each template digest |

Verified configuration (the lead action R-02, CSP R-03, schemas R-05) enters as a pinned semantic input that Website-Bot computes before the compile. Templates bind it and never compute it.

## 6. Checkpoint and spend-ledger reuse

- **Checkpoints.** PipelineRunner reuses a stage when its checkpoint and input evidence still hold (`src/pipeline/PipelineRunner.ts:384-413`, `src/pipeline/StageCheckpoint.ts:76`). The new stage declares the same `assembly` output as the assembler, so SiteBuild's resume logic (`src/stages/SiteBuildStage.ts:202-207`) and terminal convergence (`src/pipeline/FactoryExecutionPlan.ts:185-193`) are unchanged. The checkpoint must also key on the compile request digest, so a changed pin forces recompilation (L9-COORD-001).
- **Spend.** Realization makes no paid call. SpendLedger is reached only through `admitPaidStage` (`src/pipeline/PaidStageAdmission.ts:72`) and `budgetedLLM` (`src/pipeline/BudgetedLLM.ts:28`), and the new stage calls neither. The paid presentation-authoring call is L8's, under D-03.
- **Isolation evidence.** SiteBuild records `presentation` in `.l9/build-sandbox.json` (`src/stages/SiteBuildStage.ts:611-612`). A compiler-path build must report `compiler_realized` there with the compile request digest, not a registry render.

## 7. Realization evidence record

The compiler-path stage writes `website-bot.realization-evidence/v1` beside the assembly manifest. The assembly evidence carries its digest, so ReleaseReceipt, which binds `assembly` by reference (`src/stages/ReleaseReceiptStage.ts:104-111`), binds it transitively. Fields:

- `compiler`: repository, full sha, version (from the result's `receipt` and the request pin);
- `request_digest` and the five input digests of section 5;
- `status`, `output_digest`, `receipt_digest` and `receipt_identity`, copied from compiler stdout, which stays unedited as in GDR-E4;
- `semantic_equivalence.independence`, copied verbatim. At the pin it reads `producer_self_check` (F-6A-01), and it must never be presented as independent verification (L9-EVIDENCE-001);
- `post_realization_transformations[]`: one provenance entry per `qualified_deterministic_transformation` row of `post-assembly-mutations.yaml` that ran, as `{id, stage, version, pre_digest, post_digest, config_digest}`;
- `source_digest_delta`: the files whose bytes differ between the compiler `output_digest` and the refreshed assembly `sourceDigest`. Each must be named by a transformation above, or the record is invalid.

## 8. Typed-failure surface

The compiler CLI exits 2 and prints a `CompilationFailure` with `status`, `typed_failure`, `failing_pass_ref`, `exact_subject_coordinates` and `diagnostic_coordinates` (`CompilationFailure` in the compiler's `l9_semantic_compiler/engine/models.py`, lines 106-114 at the pin). It exits 0 with `status: succeeded`. The stage maps exit 2 to a `BuildError` that carries `typed_failure` and `failing_pass_ref` verbatim, and writes the stdout as failure evidence. It never retries through legacy assembly.

Website-Bot's error codes include no compiler code (`src/pipeline/BuildError.ts:2`). 6c either adds one or reuses `SITE_ASSEMBLY_FAILED` (`src/pipeline/BuildError.ts:14`) with the typed reference in the message. That file is outside the L6 path list (Q-3). A generic compiler gap is a finding routed under D-05 and D-11, never a workaround.

## 9. Explicit rollback selection

D-10 says legacy assembly never realizes a new site. While the default is still `legacy-assembly`, selecting it is the status quo, not a rollback. After the flip:

- **Rollback** means restoring an already-accepted release: republishing the source and deployment that an accepted `release-receipt` names (`src/stages/ReleaseReceiptStage.ts:96-111`). It is not a re-run of `SiteAssemblerStage`.
- **An explicit `realization: legacy-assembly`** is allowed only with a reference to that accepted receipt. The receipt of the run records the selection. A run with neither selection nor receipt uses the default, and the stage never infers a fallback from a compiler failure.

## 10. Open questions (CTO) and 6c dependencies

- **Q-1 (G-04).** Should the build-sandbox image move to the astro floor that the compiled templates pin (7.4.14), given that this campaign forbids Dockerfile changes? Or do the sce-gdr-02 templates pin the sandbox's 5.16.9, against the GDR-ASTRO security floor? Recommended: route the image bump to its owner (Campaign 10 #406 lineage). Until then the compiler path builds only under host isolation in local-proof (`src/stages/SiteBuildStage.ts:319`).
- **Q-2.** How does the factory obtain the pinned compiler at run time (a pinned wheel built from the sha, or a checkout path in configuration)? It is never a floating tag (D-09).
- **Q-3.** 6c also touches `src/pipeline/BuildError.ts` (a typed code), `config/stage-version-manifest.json` (the new stage) and `src/pipeline/PipelineRunner.ts`, which are not in L6's path list. Should the lane paths be widened for 6c?
- 6c depends on W3 (L3). G-01 and G-03 close there.
