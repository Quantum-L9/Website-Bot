# L6 6b: the compiler-native realization seam

Campaign `wb-c11-sce-gdr-02`, lane L6 part 6b. Spec: [`../lanes/L6-integration-qualification.md`](../lanes/L6-integration-qualification.md), corrected for D-13 and carried by the CTO pack PR #422 at commit `77a0e0c15acff4faaedd96bf077b09e2d9edd841`. The invariants are in [`../COMPILER_NATIVE_INVARIANTS.md`](../COMPILER_NATIVE_INVARIANTS.md) (I01–I10). This is a design only: no `src/` file changes in 6a or 6b. Code was read at Website-Bot `main` `56502e8b2273488a581fa86d63cb590d8324f023`. L6 6c re-anchored its `path:line` citations to the tree that carries `CompilerRealizationStage` (line-level remap from `main` `555f37f2`). The compiler is `l9-semantic-compiler-engine` `9294e4ef50621e922fb3d68335c1f9d36a004a0a`, qualified in [`compiler-qualification.yaml`](compiler-qualification.yaml).

Companion inventories:

- [`post-assembly-mutations.yaml`](post-assembly-mutations.yaml) lists every write into the realized tree after assembly.
- [`legacy-responsibilities.yaml`](legacy-responsibilities.yaml) classifies every SiteAssembler and template responsibility.

[`tests/unit/c11-integration-inventory.test.ts`](../../../../tests/unit/c11-integration-inventory.test.ts) checks every `path:line` citation in this file and the anchors in both inventories.

**Outcome.** 6c is one new stage, `compiler-realization`, which **replaces** `site-assembler` in the existing plan, plus in-place changes to the existing consumers listed in section 3. It reuses the replace-not-downgrade mechanism REDESIGN_IMPROVE already uses. Every consumer downstream of assembly reads a small, explicit contract (section 2.1), so the consumers change in place and nothing runs in parallel. Section 4 lists the gaps the current compiler tree would hit (G-01 to G-06). Each one names the existing file that 6c changes.

## 1. Realization selection in FactoryExecutionPlan

**Today** there is no realization selection. `SiteAssemblerStage` is pushed unconditionally (`src/pipeline/FactoryExecutionPlan.ts:359`), between lead-endpoint verification (`src/pipeline/FactoryExecutionPlan.ts:353`) and image validation (`src/pipeline/FactoryExecutionPlan.ts:360`). It is mandatory in every mode (`src/pipeline/FactoryExecutionPlan.ts:89`), and a mandatory stage cannot be skipped (`src/pipeline/FactoryExecutionPlan.ts:306-311`).

The plan already switches mechanisms in one place, `buildIntent`. Under REDESIGN_IMPROVE the legacy content and schema stages are **absent**, not downgraded (`src/pipeline/FactoryExecutionPlan.ts:336-346`). Their mandatory names are rewritten through `REDESIGN_REPLACED_LEGACY` (`src/pipeline/FactoryExecutionPlan.ts:267-270`) in `mandatoryStagesFor` (`src/pipeline/FactoryExecutionPlan.ts:277-297`). Terminal convergence refuses any run whose mandatory stage did not converge (`src/pipeline/FactoryExecutionPlan.ts:186-200`).

**6c.** Add `realization?: "semantic-compiler"` to `FactoryExecutionPlanOptions` (`src/pipeline/FactoryExecutionPlan.ts:43-71`).

- With it, the plan pushes `CompilerRealizationStage` where `SiteAssemblerStage` is. A `REALIZATION_REPLACED_LEGACY = { "site-assembler": "compiler-realization" }` map is applied in `mandatoryStagesFor`, as the redesign map is.
- `SiteAssemblerStage` is then **not in the plan**. No code path reaches it from a compiler-path run, and a compiler failure fails the mandatory stage (I05).
- **Default-off is qualification only (D-13).** While the option is absent, the plan is today's plan, and that state exists to qualify the compiler path. It is not authority to realize a new commercial website through legacy assembly. An unselected run that would realize a new site is a refusal for L7 (E10) to enforce, not a fallback. The default flips after W9 and operator acceptance (M4).

## 2. What each stage consumes and emits, and what it assumes about legacy assembly

### 2.1 The contract downstream stages read

Downstream of assembly, the stages read exactly these:

- the tree at `ctx.outputDir`;
- `ctx.siteConfig` and `ctx.deployTarget` (`src/stages/SiteAssemblerStage.ts:395-396`);
- the `assembly` evidence (`src/stages/SiteAssemblerStage.ts:444`);
- after the build, only the `build` evidence (`distDir`, `distDigest`).

`CompilerRealizationStage` must produce the same set, with realization evidence added (section 7).

### 2.2 Stage table

| Stage | Consumes | Emits | Legacy assumption the compiler path breaks | 6c change, in place |
|---|---|---|---|---|
| DesignIntelligenceStage | spec, vision or blueprint direction | `ctx.designTokens`, incl. layout tokens (`src/stages/DesignIntelligenceStage.ts:657`, `src/stages/DesignIntelligenceStage.ts:708`) | tokens feed the assembler's `tokens.css` and variants (legacy R-15, R-16) | none for realization. Authoring is L8 (D-14) |
| SiteAssemblerStage | spec, tokens (required, `src/stages/SiteAssemblerStage.ts:500-504`), content and schemas, image plan, lead evidence | the tree, `siteConfig`, `deployTarget`, `assembly` (`src/stages/SiteAssemblerStage.ts:388-457`) | is the realizer | not in a compiler-path plan (section 1) |
| ImageValidationStage | `ctx.siteConfig.images`, image plan, `image_assets`, `public/images` | `ctx.imageProvenanceWarnings` (`src/stages/ImageValidationStage.ts:44`, `src/stages/ImageValidationStage.ts:265`) | `siteConfig` is set only by the assembler (G-02) | none, if the new stage sets `siteConfig` |
| PostHogSnippetStage | `src/layouts/BaseLayout.astro`, environment key and host | mutated layout, `public/l9-shell/analytics.js` and `vitals.js` (`src/stages/PostHogSnippetStage.ts:70-156`) | the layout anchor path (G-01) | section 3.3 |
| SiteBuildStage | `assembly`, the tree | refreshed `assembly`, `build`, `dist/` (`src/stages/SiteBuildStage.ts:212-222`, `src/stages/SiteBuildStage.ts:481-488`) | REQUIRED_FILES and page paths (G-03); `templateVersion` and `templateDigest` (G-05); sandbox dependency parity (G-04); presentation mode registry or generated (G-06) | section 3.4 |
| RenderedSiteValidationStage | `build.distDir` (`src/stages/RenderedSiteValidationStage.ts:170`, `src/stages/RenderedSiteValidationStage.ts:193`) | report in the evidence root | none: it judges the built site | none expected. Re-run on compiler output is the parity witness |
| SiteQualityCheckStage | `build.distDir` (`src/stages/SiteQualityCheckStage.ts:198`) | `client_build_quality_check` readiness (`src/stages/SiteQualityCheckStage.ts:253`) | none | none expected |
| PreDeployVisualQAStage | `build.distDir`, `distDigest` (`src/stages/PreDeployVisualQAStage.ts:75`, `src/stages/PreDeployVisualQAStage.ts:107`) | QA verdict | none | none expected |
| DiscoverabilityGateStage | `build.distDir` (`src/stages/DiscoverabilityGateStage.ts:54`) | gate report (`src/stages/DiscoverabilityGateStage.ts:64-65`) | robots.txt and sitemap from the assembler (R-04, G-03) | none, if the shell inputs are pinned (section 3.2) |
| PreDeployBlindJudgeStage | `build.distDir` (`src/stages/PreDeployBlindJudgeStage.ts:229`) | `blind_judge_vs_baseline` readiness (`src/stages/PreDeployBlindJudgeStage.ts:159`) | none | none expected |
| ReleaseReceiptStage | `assembly`, `build`, publication and deployment evidence; `ctx.siteConfig.leadFormAction` (`src/stages/ReleaseReceiptStage.ts:55`, `src/stages/ReleaseReceiptStage.ts:174`) | `website-bot.release-receipt/v2`, binding `source_digest` and `assemblyManifestSha256` (`src/stages/ReleaseReceiptStage.ts:98-105`, `src/stages/ReleaseReceiptStage.ts:129-137`) | no realization evidence; `cta_rendered` read from the assembler's `siteConfig` | section 3.5 |
| RedesignIntegrityReceiptStage | redesign context; `executed_stages` from `ctx.stageResults` (`src/pipeline/evidence/RedesignExecutionIntegrityReceipt.ts:128-130`) | redesign integrity receipt (`src/stages/RedesignIntegrityReceiptStage.ts:36-42`) | records whichever realization stage ran, by name | section 3.5 |
| ReleaseReceiptFinalizerStage | the receipt bundle, deployment evidence (`src/stages/ReleaseReceiptFinalizerStage.ts:21-28`) | `status: succeeded` receipt (`src/stages/ReleaseReceiptFinalizerStage.ts:71-80`) | finalizes without checking realization provenance | section 3.5 |
| HandoffEmitterStage | `assembly`, `build`, publication, deployment and release evidence (`src/stages/HandoffEmitterStage.ts:69-75`) | handoff and the SEO-Bot POST (`src/stages/HandoffEmitterStage.ts:200-202`) | none in its inputs | carry the realization evidence reference (section 3.5). Not run in this campaign (D-04) |
| TerminalConvergenceStage | every mandatory stage result, required evidence kinds (`src/pipeline/FactoryExecutionPlan.ts:172-184`, `src/pipeline/FactoryExecutionPlan.ts:202-210`) | none | mandatory names include `site-assembler` (`src/pipeline/FactoryExecutionPlan.ts:89`) | the mandatory name is rewritten (section 1); add realization evidence to the required set for the compiler path (section 3.5) |

## 3. In-place changes 6c makes to the existing consumers

### 3.1 Checkpoints and resume

PipelineRunner keys three things on the stage name `site-assembler`:

- the produced and consumed context fingerprint (`src/pipeline/PipelineRunner.ts:97-112`);
- the hydration of a skipped stage (`src/pipeline/PipelineRunner.ts:715-721`);
- reuse, through `STAGE_CONTEXT[stage.name]` (`src/pipeline/PipelineRunner.ts:849`).

6c adds a `compiler-realization` entry there. It produces the same fields (`outputDir`, `siteConfig`, `deployTarget`). It consumes the five versioned inputs (section 5) plus `compileRequestDigest`, so a changed pin, template or input forces recompilation (L9-COORD-001, I04). It hydrates the assembly evidence and the realization record.

The stage-version manifest needs the new stage (`config/stage-version-manifest.json:9`). Checkpoint validity is unchanged (`src/pipeline/StageCheckpoint.ts:76`, `src/pipeline/PipelineRunner.ts:390-419`). SiteBuild's own resume (`src/stages/SiteBuildStage.ts:217-222`) is unchanged.

### 3.2 Trusted shell (I08)

The shell obligations are head, canonical, robots, sitemap, schema, forms and CSP. Today the assembler writes them:

- CSP: `src/stages/SiteAssemblerStage.ts:1550-1572`;
- robots.txt and sitemap pages: `src/stages/SiteAssemblerStage.ts:1633-1634`;
- the CSP meta in `siteConfig`: `src/stages/SiteAssemblerStage.ts:1618`;
- the copied BaseLayout, for head, canonical and schema: `astro_template/src/layouts/BaseLayout.astro:31-45`.

On the compiler path these become **Website-Bot-computed, digest-pinned shell inputs**. The same functions compute them (`shellPolicy`, `renderRobotsTxt`, `sitemapPagesJson`), and the compile request binds them through qualified shell templates. Presentation semantics can only place them (legacy R-03, R-04, R-05, R-23, R-24, R-25).

6c moves the computations out of `writeProject` into a shared module that both the stage and the shell-input builder call. One implementation, no copy.

### 3.3 Analytics (PostHog)

The files `analytics.js` and `vitals.js` are client-invariant. Each becomes a pinned shell asset (mutation M-01). The `</head>` tag insertion stays a qualified deterministic transformation (M-02) with a provenance record. 6c changes `PostHogSnippetStage` (`src/stages/PostHogSnippetStage.ts:70-156`) in two ways:

- it takes the layout anchor from the realization profile instead of the hard-coded path (G-01);
- it returns `{pre_digest, post_digest, config_digest}` for the realization record.

The single key resolution shared with the CSP (`src/stages/PostHogSnippetStage.ts:71-74`) stays shared.

### 3.4 SiteBuildStage

- **G-03.** `refreshAssemblyManifest` re-runs `validateGeneratedSite` (`src/stages/SiteBuildStage.ts:283`, `src/validation/validate-generated-site.ts:196`). The compiler tree must carry the nine REQUIRED_FILES (`src/validation/validate-generated-site.ts:24-34`) and the page paths (`src/validation/validate-generated-site.ts:125-128`) through sce-gdr-02 templates. The validator is not loosened.
- **G-05.** The assembly manifest requires `templateVersion` and a sha256 `templateDigest` (`src/pipeline/evidence/AssemblyManifest.ts:36-44`, `src/pipeline/evidence/AssemblyManifest.ts:83`). On the compiler path they become the compilation profile revision and digest. That is a value mapping, not a schema relaxation.
- **G-06.** Presentation evidence knows only the `registry` and `generated` modes (`src/build-sandbox/presentation.ts:93-138`, recorded by `src/stages/SiteBuildStage.ts:564`). 6c adds a `compiled` mode that requires the realization record. The superseded `generated` direct-body mode (D-02) is then refused for new sites (L7).
- **G-04.** Sandbox dependency parity (`src/stages/SiteBuildStage.ts:355-358`); see Q-1.
- **M-05.** The sandbox lockfile becomes a pinned input, so the source digest after the build equals the compiler `output_digest` plus only the recorded transformations (section 7).

### 3.5 Receipts and convergence

- **ReleaseReceiptStage.** It gains `evidence.realization` (a reference to the realization record) and `correlation.realization_output_digest`. `all_required_identities_match` (`src/stages/ReleaseReceiptStage.ts:98-105`) also checks that the assembly `sourceDigest` equals the compiler `output_digest` with the recorded transformations applied. `cta_rendered` (`src/stages/ReleaseReceiptStage.ts:174`) keeps reading `ctx.siteConfig`, which the new stage sets. The readiness ladder (`src/pipeline/evidence/ReadinessLadder.ts:11-18`) is computed only from a recorded compiler run (I09). A compiler-path receipt without a realization record is invalid in `validateReleaseReceipt` (`src/pipeline/evidence/ReleaseReceipt.ts:135`).
- **RedesignIntegrityReceiptStage.** `executed_stages` records `compiler-realization` (`src/pipeline/evidence/RedesignExecutionIntegrityReceipt.ts:128-130`). The receipt adds the realization record digest, so the redesign veto, which runs before success is recorded (`src/pipeline/FactoryExecutionPlan.ts:407-415`), covers realization provenance.
- **ReleaseReceiptFinalizerStage.** Before `status: succeeded` (`src/stages/ReleaseReceiptFinalizerStage.ts:71-80`), it refuses a compiler-path receipt whose realization record is missing or does not verify.
- **HandoffEmitterStage.** It carries the realization record reference in the handoff it emits. It is unchanged otherwise, and not exercised here (D-04).
- **TerminalConvergenceStage.** The mandatory name is rewritten (section 1). For a compiler-path plan, `realization` joins the required evidence kinds (`src/pipeline/FactoryExecutionPlan.ts:151-156`), which needs one new `EvidenceKind` (`src/pipeline/evidence/EvidenceReference.ts:2-15`).

## 4. Gaps the compiler-path tree hits today

Each gap was observed against the SCE-GDR-01 compiled tree (`realized/sce-gdr-01/quantumaipartners_com`) or by reading the consumer. None is a compiler gap. Each is a Website-Bot template or an in-place change in 6c.

| Gap | Observation | Cited | Closed by |
|---|---|---|---|
| G-01 | PostHog needs `src/layouts/BaseLayout.astro`, but SCE-GDR-01 realizes `src/layouts/Base.astro`. With a key configured the stage throws `POSTHOG_INJECT_FAILED`; without one it skips analytics. | `src/stages/PostHogSnippetStage.ts:98-107`, `src/stages/PostHogSnippetStage.ts:79-87` | L3 shell layout at the anchor path; section 3.3 |
| G-02 | ImageValidation reads `ctx.siteConfig`, which only the assembler sets. Unset, it reports "No site images". | `src/stages/ImageValidationStage.ts:44`, `src/stages/ImageValidationStage.ts:53-60` | the new stage sets `siteConfig` |
| G-03 | `validateGeneratedSite` requires nine shell files (SCE-GDR-01 has three) and `src/pages/<slug>/index.astro` (SCE-GDR-01 writes `src/pages/<slug>.astro`). | `src/validation/validate-generated-site.ts:24-34`, `src/validation/validate-generated-site.ts:125-128`, `src/validation/validate-generated-site.ts:153-170` | L3 templates; section 3.2 |
| G-04 | Compiled templates pin astro 7.4.14 (GDR-ASTRO floor). The sandbox image and the legacy assembler pin 5.16.9, and SiteBuild refuses the mismatch. | `build-sandbox/image/package.json:10`, `src/stages/SiteBuildStage.ts:355-358`, `src/stages/SiteAssemblerStage.ts:103` | Q-1 |
| G-05 | The assembly manifest needs `templateVersion` and a sha256 `templateDigest` that only the assembler supplies. | `src/pipeline/evidence/AssemblyManifest.ts:36-44`, `src/pipeline/evidence/AssemblyManifest.ts:83` | profile revision and digest (section 3.4) |
| G-06 | Presentation evidence has no compiled mode. | `src/build-sandbox/presentation.ts:93-138` | section 3.4 |

## 5. The five versioned inputs

Every input is pinned by sha256 in the compile request, with the shape of `semantic/sce-gdr-01/quantumaipartners_com.compile-request.yaml:4-22`. The compiler refuses other bytes at P2 (`REVISION_MISMATCH`).

| Input | Source on the compiler path | Pin |
|---|---|---|
| DomainSpec | the `l9.semantic-spec/v1` envelope from `scripts/generate-semantic-spec.ts`, over the spec `DomainSpecLoaderStage` loaded (`src/stages/DomainSpecLoaderStage.ts:45`) | `semantic_spec.digest` and `revision` |
| SEO content package | the SEO-Bot `structured_content_package` the content stages already accept | `semantic_inputs[]`, owner `Quantum-L9/SEO-Bot` |
| Presentation spec | `website-bot.presentation-spec/v1` (L2), authored through the existing DesignIntelligenceStage seam (L8, D-14) | `semantic_inputs[]`, enveloped, by sha256 (W2) |
| Asset references | delivered images from `image_assets` evidence, plus the shell's fixed assets (analytics bootstrap M-01, fonts R-24, sandbox lockfile M-05) | `l9.binding/opaque-asset@1` outputs by digest |
| Realization profile | the compilation profile and its templates (`templates/sce-gdr-02/`, L3), including the shell templates | `compilation_profile.digest` plus each template digest |

Verified configuration (the lead action R-02, CSP R-03, schemas R-05) enters as a pinned semantic input that Website-Bot computes before the compile. Templates bind it and never compute it.

## 6. Spend-ledger reuse

Realization makes no paid call. SpendLedger is reached only through `admitPaidStage` (`src/pipeline/PaidStageAdmission.ts:72`) and `budgetedLLM` (`src/pipeline/BudgetedLLM.ts:28`), and the new stage calls neither. The authoring call is L8's, under D-03, on the existing model client.

## 7. Realization evidence record

The new stage writes `website-bot.realization-evidence/v1` as evidence kind `realization`. The assembly manifest and the release receipt reference it (section 3.5). Fields:

- `compiler`: repository, full sha, version and the installed distribution digest (I04, executable identity);
- `request_digest` and the five input digests of section 5;
- `status`, `output_digest`, `receipt_digest` and `receipt_identity`, copied from compiler stdout, which is kept unedited as in GDR-E4;
- `semantic_equivalence.independence`, copied verbatim. At the pin it reads `producer_self_check` (F-6A-01), and it is never presented as independent verification (L9-EVIDENCE-001, I09);
- `post_realization_transformations[]`: one entry per `qualified_deterministic_transformation` row of `post-assembly-mutations.yaml` that ran, `{id, stage, version, pre_digest, post_digest, config_digest}`;
- `source_digest_delta`: the files whose bytes differ between the compiler `output_digest` and the refreshed assembly `sourceDigest`. Each must be named by a transformation above, or the record is invalid (I03).

## 8. Typed-failure surface

The compiler CLI exits 2 and prints a `CompilationFailure` with `status`, `typed_failure`, `failing_pass_ref`, `exact_subject_coordinates` and `diagnostic_coordinates` (`CompilationFailure` in the compiler's `l9_semantic_compiler/engine/models.py`, lines 106-114 at the pin). It exits 0 with `status: succeeded`.

The stage maps exit 2 to a `BuildError` carrying `typed_failure` and `failing_pass_ref` verbatim, and writes the stdout as failure evidence. There is no retry through another mechanism (I05). Website-Bot has no compiler error code yet (`src/pipeline/BuildError.ts:2`), so 6c adds `COMPILER_REALIZATION_FAILED` beside `SITE_ASSEMBLY_FAILED` (`src/pipeline/BuildError.ts:14`). A generic compiler gap gets a handoff under `findings/compiler-gaps/<id>.md` (D-18), never a workaround.

## 9. Rollback (D-13, I05)

- Rollback **restores a previously accepted, digest-verified release artifact**. That is the published source and deployment that an accepted, finalized release receipt names (`src/stages/ReleaseReceiptStage.ts:121-137`, `src/stages/ReleaseReceiptFinalizerStage.ts:71-80`). Before restoring, it verifies `source_digest`, `dist_digest` and the realization reference against the stored evidence.
- Rollback **never** invokes `SiteAssemblerStage` or any realizer to regenerate a site. It runs no `FactoryExecutionPlan` assembly at all.
- A request that selects legacy assembly and calls it rollback is refused (L7 E10). Restoring an accepted release is recovery, not authority to generate (I05).

## 10. Decisions (CTO answer D-20) and 6c dependencies

- **Q-1 (G-04), answered D-20.** The Dockerfile stays forbidden, and G-04 stays a recorded gap. The sce-gdr-02 templates must not drop below the GDR-ASTRO floor to dodge it. Until the image owner moves the sandbox, the compiler path builds only under host isolation in local-proof (`src/stages/SiteBuildStage.ts:325`). If that blocks M2, L6 reports a CTO-STATUS blocker.
- **Q-2, answered D-20.** The compiler is installed from git at the pinned sha, and the stage calls only its public CLI. Before running, the stage verifies the checkout sha and the executable (installed distribution) digest, and records both in the realization evidence (section 7). An absent or mismatched compiler is a typed failure (`COMPILER_REALIZATION_FAILED`, section 8). There is no vendored or forked copy (E11) and never a floating tag (D-09).
- **Q-0, answered D-20.** QUALIFIED_WITH_FINDING satisfies D-09 because both runs at the pin are byte-identical and the only difference from 064cbf9e, F-6A-01, is recorded and classified (`compiler-qualification.yaml`).
- **Q-4, answered D-20.** The lane spec lives in #422 only.
- **Paths 6c expects to touch** under the D-13 expansion rule, each recorded with its reason in the PR when touched:
  - `src/pipeline/FactoryExecutionPlan.ts`, `src/pipeline/PipelineRunner.ts`, `config/stage-version-manifest.json`, `src/pipeline/BuildError.ts`;
  - `src/pipeline/evidence/{EvidenceReference,ReleaseReceipt,RedesignExecutionIntegrityReceipt,AssemblyManifest}.ts` and the evidence store;
  - `src/stages/{PostHogSnippet,SiteBuild,ReleaseReceipt,ReleaseReceiptFinalizer,RedesignIntegrityReceipt,HandoffEmitter}Stage.ts`;
  - `src/build-sandbox/presentation.ts`;
  - a shared module for the shell computations now inside `SiteAssemblerStage.writeProject`.
- 6c depends on W3 (L3). G-01 and G-03 close there.
