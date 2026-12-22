# M5-RET-ASM — retire the legacy SiteAssembler realization

Brief-SHA256: 0bfa86dd7a13840b42fe04720520f4d202d04818e15ea56cf78bffa7e5d60a8e

Campaign `wb-c11-sce-gdr-02`, sub-campaign M5 (record `wb-c11-sce-gdr-02-m5`), lane M5-RET-ASM.
Authority: DECISIONS D-10, D-13, D-17, D-21, D-23; COMPILER_NATIVE_INVARIANTS I05, I10;
enforcement E13; ADR-0024. Retirement plan entries: M5-FEP, M5-SVM, M5-SA, M5-SR
(`retirement/m5-retirement-plan.yaml`, PR #448). Parity and rollback witnesses: M5-WIT (PR #447).
Lane test: `tests/unit/c11-m5-ret-asm.test.ts`.

This PR deletes production pipeline code. **It must not merge** until the master CTO confirms
every wait below is cleared.

## Waits

| Wait             | What clears it                                                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| #439 (M2)        | compiler-native factory execution merged: the compiler stage builds each run's request from its own evidence (D-23 Q3, closes G-02 siteConfig) and the integrated witness runs in CI. Then `origin/main` is merged here. **Cleared**: merged 2026-12-09. |
| #442             | touches `src/stages/SiteAssemblerStage.ts`, `config/stage-version-manifest.json`, `scripts/validate-l9-boundaries.mjs` and other stages; merge `origin/main` after it lands. **Cleared**: merged.                        |
| G02              | robots path fix, carried by #439. **Cleared**: "M5 parity (stage accepts the recorded compiler output)" runs without `todo`.                                                                                             |
| M4               | operator flips the default to the compiler path; C11-L7-F07 closed. F07's E13 negative witness passes at this head and keeps its `todo` marker until then. **Open**: the repository holds no record of the flip.         |
| M5-PLAN          | #448 merged (entries M5-FEP, M5-SVM, M5-SA, M5-SR). **Cleared**.                                                                                                                                                         |
| M5-WIT           | #447 merged, and every R-row parity witness for a responsibility this PR removes runs without `todo` (rows marked WAITS_ON below). **Open** for R-05 (G06), R-18 (G08), R-21 (G09) and the rollback executor (G03).      |
| Rollback witness | `tests/unit/c11-m5-rollback-witness.test.ts` passes unchanged against this head (it imports the tombstone, which keeps its export).                                                                                      |
| G-04             | compiled template astro 7.4.14 vs sandbox image 5.16.9 (R-10); SiteBuildStage refuses the mismatch. **Cleared**: the sandbox image and the templates both pin astro 7.4.14 (R-10).                                       |
| AUDIT PASS       | the auditor's AUDIT PASS comment on this PR at its live head is the acceptance (D-10). **Open**: no PASS verdict names the live head.                                                                                    |

Deployed websites are preserved: the F04 legacy page-source grant for already-deployed legacy
sites stays until their verified retirement (D-22) and is not part of this PR.

## What changes

- `src/pipeline/FactoryExecutionPlan.ts`: every MANDATORY list names `compiler-realization`;
  `REALIZATION_REPLACED_LEGACY` and the `new SiteAssemblerStage()` branch are gone; a plan without
  a compiler selection is refused with `LEGACY_REALIZATION_REFUSED`; every building mode requires
  `realization` evidence.
- `src/stages/SiteAssemblerStage.ts`: replaced by a fail-closed tombstone (v4.0.0). It is planned
  by no mode; `run()` always throws `LEGACY_REALIZATION_REFUSED` and writes nothing.
- `src/stages/CompilerRealizationStage.ts` (1.2.0): carries R-01 (pre-compile input gate) and R-06
  (deploy target) from the assembler. `src/pipeline/PipelineRunner.ts`: the compiler stage's
  resume snapshot now restores `deployTarget`.
- `src/pipeline/deployTarget.ts`: `resolveDeployTarget`, moved unchanged from the assembler.
- `src/pipeline/sectionClasses.ts`: the component-class vocabulary (`resolveSectionRenderer`,
  `rendersRouteFaqs`, `sectionShowsBoundImage`), moved unchanged from `SectionRegistry.ts` and the
  assembler. It imports no template and renders nothing.
- Deleted: `astro_template/src/components/SectionRegistry.ts`, `SectionRenderer.astro`,
  `StructuredBlocks.astro`, `VisualEnhancementSlot.astro`, `ConceptualIllustration.astro`,
  `LeadForm.astro`, and all 14 `sections/*.astro` (reachable only through the registry).
- `config/stage-version-manifest.json`: `extra_sources.site-assembler` removed; site-assembler
  recorded at its 4.0.0 tombstone; compiler-realization 1.2.0; the stages that only re-import the
  moved resolver recorded output-unchanged.
- `scripts/validate-l9-boundaries.mjs`: the assembler is no longer a reviewed site-tree writer.

## CI red-check classification at 173c3108 (CTO REMEDIATE M5-R33)

Live head `173c3108` already passes `--compile-request=semantic/sce-gdr-02/ci-test-client.v1.compile-request.yaml`
from `package.json` `pipeline:plan`. Gate 5, validate, Site quality, and E2E replay — REDESIGN
succeed on that head. The remaining required red check is Analyze (central Core): `make test`
records 178 failures, almost all `LEGACY_REALIZATION_REFUSED`, because tree-producer suites still
invoke the retired assembler. Class (a) below is that remaining compiler-path fixture migration.
Class (b) is F02-V0; its fix is held for the stacked child. The historical `cc49da8` rows that
named a missing compile request are closed on this head.

| Check (job)                                             | Failing step or test                                                                                                                                                                                                            | Refusal                                                           | Class                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gate 5                                                  | none on 173c3108                                                                                                                                                                                                                | none                                                              | closed: `pipeline:plan` now passes `--compile-request`                                                                                                                                                                                                                     |
| validate                                                | none on 173c3108                                                                                                                                                                                                                | none                                                              | closed: `pipeline:plan` now passes `--compile-request`                                                                                                                                                                                                                     |
| Site quality                                            | none on 173c3108                                                                                                                                                                                                                | none                                                              | closed: local-proof compile request is supplied                                                                                                                                                                                                                            |
| E2E replay — REDESIGN                                   | none on 173c3108                                                                                                                                                                                                                | none                                                              | closed: local-proof compile request is supplied                                                                                                                                                                                                                            |
| Analyze (central Core), `make test`                     | wb-1-resume-after-build: all 5 tests ("WB-1: a run killed after site-build …", "… checkpoint stays valid …", "… edited live evidence file …", "… tampered assembler context snapshot …", "… replaced client image on resume …") | `SiteAssemblerStage: legacy assembly realizes no new website`     | (a) compiler-path tree fixture, still red on this head                                                                                                                                                                                                                     |
| same                                                    | wb-build-contract-resume: all 4 tests (F15 COPY content, F15 COPY asset, F15 REDESIGN content, F15 REDESIGN blueprint)                                                                                                          | same                                                              | (a) compiler-path tree fixture, #439                                                                                                                                                                                                                                       |
| same (not reached in CI; local run)                     | build-sandbox-controls: all 18 tests (N1 … N5a and the rest)                                                                                                                                                                    | same                                                              | (a) compiler-path tree fixture, #439 (plus G-04 for the sandbox build)                                                                                                                                                                                                     |
| same (not reached in CI; local run)                     | build-sandbox-csp-browser: "registry build without analytics …", "registry build with analytics …"                                                                                                                              | same                                                              | (a) compiler-path tree fixture, #439                                                                                                                                                                                                                                       |
| same (not reached in CI; local run)                     | c11-f02-assertion-move: F02-V1 to F02-V7 (run-pipeline local-proof)                                                                                                                                                             | `local-proof: no compiler realization selected`                   | (a) per-run compile request, #439                                                                                                                                                                                                                                          |
| same (not reached in CI; local run)                     | c11-f02-assertion-move: "F02-V0: the realization stages these rows rely on are mandatory in the local-proof plan"                                                                                                               | `local-proof: no compiler realization selected`                   | (b) a defect of this PR; the fix (plan check passes the compiler selection, asserts compiler-realization and realization evidence mandatory and site-assembler absent) ships in the stacked child #458 (`lanes/M5-RET-ASM-child-f02-v0.md`): this PR's allowed file scope refuses adding `tests/unit/c11-f02-assertion-move.test.ts` to #456 (CTO-QUESTION M5-R33) |

Not this PR's failures: locally, `site-quality-check-stage` (3 tests) and the csp-browser negative
control need a Chromium build this container lacks; in CI job 147895009730 those three
site-quality tests pass (ok 129, 130, 133).

## Validator retirement (decision M5D-6, CTO ANSWER M5-A13)

`scripts/validate-site-factory.ts`, `site:validate` and `site:validate:build` retire together with
legacy assembly. M5-F02A (#446, merged) moved every pull-request assertion they made into
`make test-fast` (`tests/unit/c11-f02-assertion-move.test.ts`; obligation map in
`enforcement/findings/C11-L7-F02.md`).

| Caller                                                                       | Disposition                                                                                                     |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| package.json `site:validate`, `site:validate:build`                          | retired; removed from `verify:all`                                                                              |
| .github/workflows/build-and-validate.yml "Site-factory structural proof"     | retired step                                                                                                    |
| .github/workflows/ci.yml "Real generated Astro build and browser validation" | retired step; `ci-gate5-test-fast-dedupe` asserts Gate 5 no longer runs it                                      |
| scripts/validation-executor.ts `source`, `build`, `ci` profiles              | `npm run site:validate` removed; the list names only what the executor runs: `npm run evidence:test`, with site building in the `site:test:local` preflight gate |
| packages/validation-executor WebsiteBotAdapter core E2E list                 | the `site:validate` entry removed (it already ran only when the script existed)                                 |
| scripts/validate-site-factory.ts                                             | retired (deleted), with the preview below (CTO ANSWER M5-A15)                                                   |
| scripts/validate-l9-boundaries.mjs `RECORDED_REALIZER_BYPASSES` entry        | removed after #450 (M5-F02B) merges: #450 deletes the adjacent entry, and both edits in one hunk would conflict |

`tests/unit/c11-f02-assertion-move.test.ts` runs `run-pipeline.ts` local-proof without a compile
request, so it joins the tree-producer suites that WAIT_ON #439.

## C11-L7-F02 closure for the validator (CTO ANSWER M5-A18)

- Row F02-V2b of `enforcement/findings/C11-L7-F02.md` is `RETIRED_WITH_SCRIPT` (owner M5-RET-ASM): the
  legacy COPY branch it covered is unreachable once no mode plans SiteAssemblerStage (E13).
- `enforcement/obligations.yaml` records C11-L7-F02 `closed_for` the validator and adds the witness
  "E14 negative (local workaround, validator retired)" (status RUN, passing). The record carries a
  closure section.
- The combined witness "E14 negative (local workaround)" keeps its F02 `todo` until #450 retires
  `run-disposable-site-factory-e2e.ts`. The F02 Status row and the finding entry's other lines
  are #450's, so this PR stays merge-tree disjoint from it. Whichever of the two merges second
  removes the last `RECORDED_REALIZER_BYPASSES` entry and flips that witness.

## C11-L7-F02 closed (CTO ANSWER M5-A22)

#450 (M5-F02B) is merged, so this PR finishes the finding. The last `RECORDED_REALIZER_BYPASSES`
entry (`scripts/validate-site-factory.ts`) is removed and the map is empty.
`enforcement/obligations.yaml` records C11-L7-F02 `status: closed` with `closed_by`, and the F02
record's Status row reads Closed. The auditor flipped the witness "E14 negative (local workaround,
open)" from `todo` to executing in its own commit (`09ba84b`), and it passes. Its obligations row is
now `status: RUN`.

## Preview retirement (CTO ANSWER M5-A15)

`scripts/site-preview.mjs` (WB-FACTORY-08) and
`tests/integration/local/wb-factory-08-preview.test.ts` are retired with
`validate-site-factory.ts`. A preview through the legacy validator cannot outlive legacy
assembly. `docs/site-preview-handoff.md` is now a retirement notice pointing to the compiler-path
local build. MANIFEST.md and ADR-0019 no longer present the validator as live.

| Preview assertion (deleted test)                                                               | Compiler-path replacement, or typed gap                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NEGATIVE invocation: bad, out-of-scope or remote invocations are BLOCKED before anything runs  | local-proof plans no publish or deploy stage (factory-execution-plan: "plan mode contains no provider mutation stages", "publish-proof deploys a preview only when a Vercel token is present"); the child-process env allowlist stays `wb-5b-child-env` (WAITS_ON #439). Gap M5-RET-ASM-G01 for a credential-free preview entry point that refuses remote flags |
| NEGATIVE malformed spec: the native validator rejects it and the receipt is FAIL               | DomainSpec validation at spec load (`domain-spec-fail-early.test.ts`, e.g. "validation rejects a missing site_url in every mode that assembles a site")                                                                                                                                                                                                         |
| a fictional spec builds and renders through the native stages into one verifiable PASS receipt | `c11-f02-assertion-move` F02-V1..V7 on a real local-proof run plus the release receipt (WAITS_ON #439: per-run compile request)                                                                                                                                                                                                                                 |
| NEGATIVE verify: tampered or missing build, report, screenshot or input never stays PASS       | release receipt and evidence chain (`release-receipt.test.ts` "rejects a succeeded receipt with missing evidence or correlation"; `evidence-store.test.ts`; `c11-compiler-realization` "realizationDrift names realized files changed without a recorded transformation")                                                                                       |
| F03 NEGATIVE editing the receipt's coverage alone never verifies, even with valid hashes       | release-receipt digest correlation (as above). Gap M5-RET-ASM-G01 for a stand-alone re-verify command over a kept local build                                                                                                                                                                                                                                   |
| F04 the preview builds each fixture with its own native design tokens                          | `c11-variation` "W4: same DomainSpec and content digests, a different presentation" (presentation is per client, never shared tokens)                                                                                                                                                                                                                           |
| NEGATIVE stale receipt: after a rebuild from changed input, the earlier receipt fails          | resume invalidation `wb-build-contract-resume` (WAITS_ON #439) and the compiler stage's request-digest checkpoint (`c11-compiler-realization`)                                                                                                                                                                                                                  |
| NEGATIVE no browser: a missing Chromium yields a FAIL receipt, never PASS                      | `site-quality-check-stage` "a checker that cannot judge the site stops the build as BLOCKED, never PASS"; rendered validation fails closed (ADR-0019)                                                                                                                                                                                                           |
| without KEEP the validator removes only this run's output; other clients' output survives      | Gap M5-RET-ASM-G01 (per-run output isolation of a local preview)                                                                                                                                                                                                                                                                                                |

Typed gap **M5-RET-ASM-G01**: a credential-free local preview over the compiler path (a remote-flag
refusal, kept per-run output, and a stand-alone receipt re-verify). Owner: CTO routing; it is new
compiler-path work, not a revival of legacy preview.

## Decisions (lane-local, recorded)

1. **Tombstone, not deletion, of `SiteAssemblerStage.ts`.** The M5-WIT witnesses (#447) import it
   and the rollback witness must pass unchanged; the spec also requires a legacy request to fail
   closed with a typed error. The tombstone is that typed refusal. Its manifest entry therefore
   stays (the manifest describes every `src/stages/*Stage.ts`), as the 4.0.0 tombstone with no
   extra sources. Accepted (CTO ANSWER M5-A10 item 1). The tombstone itself is removed in a final cleanup once no
   witness imports it.
2. **The component-class vocabulary moves, it is not retired.** Five live modules upstream of
   realization (spec validation, the page content contract, the blueprint FAQ rule, schema
   placement, rendered validation) read it. Moving it unchanged satisfies "no source imports
   SectionRegistry" without changing content generation (another lane). Accepted (M5-A10 item 2); proof below.
3. **Inventory citations into retired files are checked against a frozen ledger** (appendix), at
   base `d253e1d`, because a shallow CI clone cannot `git show` the base. Where git still has the
   blob, the test also checks the recorded span against it. Accepted (M5-A10 item 3): every retired
   citation stays checkable against the ledger.

## Vocabulary move proof (CTO ANSWER M5-A10 item 2)

`src/pipeline/sectionClasses.ts` is its 9-line header plus three blocks copied byte for byte from
base `d253e1d`. Each block's sha256 is over its lines joined with `\n`.
`tests/unit/c11-m5-ret-asm.test.ts` ("vocabulary move proof") recomputes every hash on the new
file, and also on the base blob when git still has it.

| Base source                                      | Base lines | sectionClasses.ts lines | sha256                                                           |
| ------------------------------------------------ | ---------- | ----------------------- | ---------------------------------------------------------------- |
| astro_template/src/components/SectionRegistry.ts | 2-36       | 10-44                   | 5b678da42de89855f53178f1ffc18545c5acf39f19bc8263ad960d3b7e76a14b |
| astro_template/src/components/SectionRegistry.ts | 71-151     | 46-126                  | 3b75ec15e07c827c10d1c66e8d94f478abe90ede6c2d085a01a64388e4f5ac82 |
| src/stages/SiteAssemblerStage.ts                 | 144-171    | 127-154                 | 7ec8fd44c1b3bc61f3618387755e867e15ec3b0c58bd89b57b00ffc351428781 |

Not moved: `SectionRegistry.ts` lines 37-70 (`StructuredBlock`, `StructuredSectionView`), the
template view types only the deleted components used.

## R-01..R-26

Classification is unchanged from `integration/legacy-responsibilities.yaml` (L6). Parity witness
titles are in `tests/unit/c11-m5-parity-witness.test.ts` (M5-WIT, #447) unless noted. PROVEN means
the witness runs (no `todo`) against compiler-path output; WAITS_ON names what is open.

| Row  | Classification | Compiler-path owner                                                          | Parity witness                                                                                                                                                   | Status                                         |
| ---- | -------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| R-01 | retain         | CompilerRealizationStage.validateInputs (moved here)                         | R-01 parity (input validation, retain); R-01 migrate check (c11-m5-ret-asm)                                                                                      | PROVEN                                         |
| R-02 | retain         | LeadEndpointVerification evidence as a pinned compile input                  | R-02 parity (lead capture from verified evidence, retain)                                                                                                        | PROVEN                                         |
| R-03 | retain         | src/build-sandbox/shell-policy.ts as a pinned shell input                    | R-03 parity (CSP, retain)                                                                                                                                        | PROVEN                                         |
| R-04 | retain         | src/discoverability generator as pinned shell outputs                        | R-04 parity (robots.txt and sitemap page set, retain)                                                                                                            | PROVEN                                         |
| R-05 | retain         | SchemaGenerator / RedesignSchemaSerializer schemas as a pinned input         | R-05 parity (JSON-LD placement, retain)                                                                                                                          | WAITS_ON M5-WIT-G06                            |
| R-06 | retain         | src/pipeline/deployTarget.ts called by CompilerRealizationStage (moved here) | R-06 parity (deploy identity, retain); R-06 migrate check (c11-m5-ret-asm) | PROVEN                                         |
| R-07 | retain         | CompilerRealizationStage atomic swap                                         | R-07 parity (atomic materialization, retain)                                                                                                                     | PROVEN                                         |
| R-08 | retain         | CompilerRealizationStage + website-bot.realization-evidence/v1               | R-08 parity (assembly manifest, retain)                                                                                                                          | PROVEN                                         |
| R-09 | replace        | compilation profile ref and digest in the compile request                    | R-09 parity (template identity, replace)                                                                                                                         | PROVEN                                         |
| R-10 | migrate        | templates/sce-gdr-02 scaffold templates                                      | R-10 parity (project scaffold, migrate)                                                                                                                          | PROVEN                                         |
| R-11 | migrate        | templates/sce-gdr-02 templated output; compiler stage sets ctx.siteConfig    | R-11 parity (site configuration, migrate)                                                                                                                        | PROVEN                                         |
| R-12 | migrate        | templates/sce-gdr-02 route templates over content-package metadata           | R-12 parity (route head, migrate)                                                                                                                                | PROVEN                                         |
| R-13 | migrate        | templates/sce-gdr-02 per-route output                                        | R-13 parity (route pages, migrate)                                                                                                                               | PROVEN                                         |
| R-14 | replace        | website-bot.presentation-spec/v1 + templates/sce-gdr-02                      | R-14 parity (section composition, replace)                                                                                                                       | PROVEN                                         |
| R-15 | replace        | presentation-spec semantics authored through DesignIntelligenceStage (L8)    | R-15 parity (section variants, replace)                                                                                                                          | PROVEN                                         |
| R-16 | replace        | presentation-spec design semantics through pinned templates                  | R-16 parity (design tokens, replace)                                                                                                                             | PROVEN                                         |
| R-17 | migrate        | l9.binding/opaque-asset@1 outputs pinned in the request                      | R-17 parity (delivered images, migrate)                                                                                                                          | PROVEN                                         |
| R-18 | migrate        | pre-compile deterministic optimization emitting pinned assets                | R-18 parity (gallery extras, migrate)                                                                                                                            | WAITS_ON M5-WIT-G08                            |
| R-19 | replace        | presentation-spec imagery slots with pinned assets (D-23 Q2)                 | R-19 parity (conceptual illustrations, replace)                                                                                                                  | PROVEN                                         |
| R-20 | replace        | presentation-spec composition through templates/sce-gdr-02                   | R-20 parity (visual enhancement slots and structured blocks, replace)                                                                                            | PROVEN                                         |
| R-21 | replace        | accepted blueprint and content package as compile inputs                     | R-21 parity (REDESIGN_IMPROVE pages, replace)                                                                                                                    | WAITS_ON M5-WIT-G09                            |
| R-22 | retire         | none (content is the pinned SEO-Bot package)                                 | R-22 parity (COPY content lookup, retire)                                                                                                                        | PROVEN                                         |
| R-23 | retain         | pinned shell template src/layouts/BaseLayout.astro                           | R-23 parity (base layout head, retain)                                                                                                                           | PROVEN                                         |
| R-24 | retain         | pinned shell stylesheet and fonts                                            | R-24 parity (shell stylesheet and fonts, retain)                                                                                                                 | PROVEN                                         |
| R-25 | retain         | pinned shell lead-form component                                             | R-25 parity (lead form component, retain)                                                                                                                        | PROVEN                                         |
| R-26 | retire         | none (the compiler realizes only requested outputs)                          | R-26 parity (template verification scripts, retire)                                                                                                              | PROVEN                                         |

Plan-level witnesses: "M5 parity (plan)" and "M5 parity (recorded output)" run;
"M5 parity (stage accepts the recorded compiler output)" and "M5 parity (rendered acceptance, the
M2 witness)" run. Rollback (`c11-m5-rollback-witness`):
"M5 rollback positive (no legacy assembler)", "(restore)" and "(target)" run;
"M5 rollback (production restore executor)" WAITS_ON M5-WIT-G03.

## Build entry points

With no legacy plan to fall back to, every entry point that starts or resumes a build names a
compile request, and `tests/unit/compile-request-selection.test.ts` fails if one stops doing so.
`src/realization/compileRequestSelection.ts` selects it: the explicit `--compile-request`, else the
client's only committed request under `semantic/sce-gdr-02`. A client with none, or with several and
no choice, is refused before anything is paid for.

| Entry point | Compile request |
| --- | --- |
| build-site.yml, deploy-to-vercel.yml, provision-and-build-client.yml, site-factory-local-proof.yml | `scripts/select-compile-request.ts` step (optional `compile_request` input), then the pinned compiler is installed |
| `make website` | selected and shown with the preflight; the installed compiler is verified there too |
| `run-pipeline.ts --resume`, `npm run evidence:resume` | the build's own request, recorded in `build-economics.json`; the printed resume command names it |
| golden Safe Haven run, `recursive:improve` | selected before the run; neither client has a committed request today, so both are refused until one is committed or named |
| live local-proof harness | selected in its preconditions; the QAP client has three, so `--compile-request` is required |
| QAP recorder and gallery capture | the request `qap-replay.test.ts` realizes |

A COPY build produces no SEO-Bot structured content package, which every committed SCE-GDR-02
request pins, so the plan refuses it in every building mode (`BUILD_INTENT_REQUIRED`) before a paid
stage. Plan mode still accepts it: it builds and pays for nothing, and says the plan cannot be built.

## Callers of SiteAssemblerStage | SectionRegistry

| Caller                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Disposition                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| src/pipeline/FactoryExecutionPlan.ts                                                                                                                                                                                                                                                                                                                                                                                                                                | retired: no import, no `site-assembler` slot (M5-FEP)                                                                                                                                             |
| config/stage-version-manifest.json                                                                                                                                                                                                                                                                                                                                                                                                                                  | retired: extra sources removed; tombstone 4.0.0 (M5-SVM)                                                                                                                                          |
| src/stages/RenderedSiteValidationStage.ts                                                                                                                                                                                                                                                                                                                                                                                                                           | migrated: `sectionShowsBoundImage`, resolver from sectionClasses                                                                                                                                  |
| src/stages/RedesignSchemaSerializerStage.ts                                                                                                                                                                                                                                                                                                                                                                                                                         | migrated: `rendersRouteFaqs` from sectionClasses                                                                                                                                                  |
| src/pipeline/validateDomainSpec.ts                                                                                                                                                                                                                                                                                                                                                                                                                                  | migrated: resolver from sectionClasses                                                                                                                                                            |
| src/intelligence/compile-page-content-contract.ts                                                                                                                                                                                                                                                                                                                                                                                                                   | migrated: resolver from sectionClasses                                                                                                                                                            |
| src/intelligence/WebsiteBuildBlueprintCompiler.ts                                                                                                                                                                                                                                                                                                                                                                                                                   | migrated: `rendersRouteFaqs` from sectionClasses                                                                                                                                                  |
| src/stages/CompilerRealizationStage.ts                                                                                                                                                                                                                                                                                                                                                                                                                              | migrated: R-01 and R-06 moved in                                                                                                                                                                  |
| scripts/validate-l9-boundaries.mjs                                                                                                                                                                                                                                                                                                                                                                                                                                  | migrated: assembler removed from the reviewed site-tree writers                                                                                                                                   |
| scripts/validate-site-factory.ts                                                                                                                                                                                                                                                                                                                                                                                                                                    | retired (deleted) here under M5D-6 and M5-A15                                                                                                                                                     |
| scripts/run-disposable-site-factory-e2e.ts                                                                                                                                                                                                                                                                                                                                                                                                                          | F02 (lane M5-F02B, #450): meets the tombstone's typed refusal until #450 deletes it; recorded open in `RECORDED_REALIZER_BYPASSES`                                                                |
| astro_template components (sections/\*, SectionRenderer, StructuredBlocks, LeadForm, VisualEnhancementSlot, ConceptualIllustration)                                                                                                                                                                                                                                                                                                                                 | retired: deleted                                                                                                                                                                                  |
| src/realization/rollback.ts, src/stages/CompilerRealizationStage.ts, src/stages/PlaceholderScanStage.ts, src/stages/PostHogSnippetStage.ts, src/build-sandbox/shell-policy.ts, src/build-sandbox/presentation.ts, src/services/content/primaryNavigation.ts, src/discoverability/site-spec.ts, packages/bot-interop/src/content-rules.ts, build-sandbox/image/package.json, astro_template/src/components/ContactAction.astro, astro_template/src/lib/siteConfig.ts | comment or description text only; no reference to the code. `presentation.ts` is M5-RET-GEN's; `content-rules.ts` and the build-sandbox image are outside this lane                               |
| DEPLOYMENT.md                                                                                                                                                                                                                                                                                                                                                                                                                                                       | non-goal                                                                                                                                                                                          |
| tests/unit/c11-enforcement-lifecycle.test.ts                                                                                                                                                                                                                                                                                                                                                                                                                        | migrated: E13 positive passes a selection; E13 negative (before cutover) now asserts the typed refusal in every mode and intent and passes; it keeps its F07 `todo` marker until F07 closes at M4 |
| tests/unit/c11-supersession.test.ts                                                                                                                                                                                                                                                                                                                                                                                                                                 | migrated: a census path retired by this lane is accounted for by the ledger                                                                                                                       |
| tests/unit/c11-integration-inventory.test.ts                                                                                                                                                                                                                                                                                                                                                                                                                        | migrated: retired citations checked against the ledger; plan position located at the compiler stage; R-15/R-16 anchors re-pinned (already drifted on main after #430)                             |
| tests/unit/c11-compiler-realization.test.ts                                                                                                                                                                                                                                                                                                                                                                                                                         | migrated: "no selection" refusal replaces the superseded default-off case                                                                                                                         |
| tests/unit/factory-execution-plan.test.ts, redesign-integrity-receipt.test.ts, wb-1-mandatory-stage-stop.test.ts                                                                                                                                                                                                                                                                                                                                                    | migrated: plans carry the compiler selection                                                                                                                                                      |
| tests/unit/stage-version-manifest.test.ts                                                                                                                                                                                                                                                                                                                                                                                                                           | migrated: import and declared-extra claims shown on DesignIntelligenceStage                                                                                                                       |
| tests/unit/page-content-contract-quality-rules.test.ts, tests/helpers/buildContractOracle.ts                                                                                                                                                                                                                                                                                                                                                                        | migrated: resolver from sectionClasses                                                                                                                                                            |
| the six deleted test files                                                                                                                                                                                                                                                                                                                                                                                                                                          | retired (mapping below)                                                                                                                                                                           |
| fixture-producer tests (next section)                                                                                                                                                                                                                                                                                                                                                                                                                               | WAITS_ON #439 + G-04                                                                                                                                                                              |

## Deleted tests

| Deleted test                                                                                                                                         | Maps to                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| site-assembler: materializes the fixture into a client-specific Astro project                                                                        | R-13/R-14 parity; M5 parity (recorded output)                                                                                         |
| site-assembler: restores the prior site and cleans temp/backup state when the atomic swap fails                                                      | R-07 parity (atomic materialization, retain)                                                                                          |
| site-assembler: serializes route data through Astro expressions instead of raw HTML attributes                                                       | R-12 parity (route head); compiler value expansion is the compiler's (E4)                                                             |
| site-assembler: the assembler stage version moves past the release that emitted headered route pages                                                 | M5-SVM: tombstone 4.0.0 (c11-m5-ret-asm manifest test)                                                                                |
| site-assembler: binds each published placement to the section it was planned for                                                                     | R-17 parity (delivered images, migrate)                                                                                               |
| site-assembler: gives each section at most one image and binds required placements first                                                             | R-17 parity                                                                                                                           |
| site-assembler: a required placement with no image-eligible section fails assembly                                                                   | R-17 parity; `sectionShowsBoundImage` moved unchanged (c11-m5-ret-asm vocabulary test)                                                |
| site-assembler: an optional placement with no image-eligible section is omitted, not rendered elsewhere                                              | R-17 parity                                                                                                                           |
| site-assembler: a published placement that names no spec route fails assembly                                                                        | R-17 parity                                                                                                                           |
| site-assembler: assembly depends on image evidence whenever the resolved image plan has assets                                                       | CompilerRealizationStage `evidence.inputs` (same image dependency); c11-compiler-realization                                          |
| site-assembler: an optional role match never takes the only section a required placement can use                                                     | R-17 parity                                                                                                                           |
| site-assembler: COPY grounds FAQPage in the complete pairs the FAQ route renders (F-008)                                                             | R-05 parity (WAITS_ON M5-WIT-G06); `rendersRouteFaqs` moved unchanged                                                                 |
| site-assembler: COPY drops a FAQPage when no route renders an FAQ pair (no leakage)                                                                  | R-05 parity (WAITS_ON M5-WIT-G06)                                                                                                     |
| wb-qap-01-layout (whole file: layout variants editorial/diagram)                                                                                     | R-14 and R-15 parity; layout variants are presentation-spec semantics                                                                 |
| wb-qap-02-visual-slot (10 tests: VisualEnhancementSlot and its allowlist)                                                                            | R-20 parity (no enhancement allowlist or block renderer is realized)                                                                  |
| wb-qap-03-cta (11 tests: verified CTA destination, no manufactured label, pretend inquiry, phone, template offers, stage version)                    | R-02 and R-25 parity; LeadEndpointVerification stays (lead-endpoint-verification.test.ts) The pretend-inquiry refusal is `assertNoPretendInquiry` in the compiler stage's input gate (compile-request-selection.test.ts) |
| wb-glue-01-redesign-assembly (12 tests: redesign pages, CTAs, FAQ schema, unsupported/ambiguous classes, images, rebuild, resume)                    | R-21 parity (WAITS_ON M5-WIT-G09); unsupported/ambiguous class rejection stays in validateDomainSpec (c11-m5-ret-asm vocabulary test) |
| wb-factory-05-seo-metadata (14 tests: REDESIGN heads from the content package, hostile metadata, producer route failures, COPY heads, stage version) | R-12 parity (route head, migrate)                                                                                                     |

## Tests still failing at this head (WAITS_ON #458)

These use the retired assembler only to produce a site tree for a retained downstream stage. They
fail with the typed `LEGACY_REALIZATION_REFUSED`; none is skipped. #439 and G-04 are
cleared; the suites move onto the compiler-path fixture in the stacked child #458. Until that is on
this head they are a stated wait, never a skip, and this PR is not reported ready.

`build-sandbox-controls` (test-fast), `wb-1-resume-after-build` (test-fast),
`wb-build-contract-resume` (test-fast), `wb-build-contract-tests`, `wb-build-contract-release`,
`client-source-publish`, `posthog-snippet`, `image-validation`, `image-gallery-dedupe`,
`image-asset-planning` (1), `site-build`, `wb-reuse-first-assets`, `wb-5b-child-env` (1),
`wb-5b-image-degrade` (1), `rendered-site-validation` (1), `wb-rendered-contract` (1),
`wb-factory-07-fixture-contract` (4), `des-1-contact-action` (3), `content-plumbing` (4),
`hero-static-illustration` (4), and the local-integration files that build through the assembler
(`build-sandbox-csp-browser` in test-fast, `site-factory-local-proof`, `wb-factory-07-golden`,
`wb-glue-01-redesign-build`, `faq-route-local-build`, `wb-build-contract-rendered`,
`wb-design-system-rendered`, `content-rule-producer-renderer-parity`, `des-1-cta-band-controls`,
`des-1-headingless-sections`, `cta-no-duplicate-call`, `live-f-12-template-adversarial`,
`github/disposable-publication`), and the nightly `tests/e2e-replay/pipeline-replay-resume.test.ts`.

Template-source tests over the deleted components, retired or adapted under CTO ANSWER M5-A10:

| Test                                                                                                                                                   | Disposition | Maps to                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| astro-template-contract: canonical Astro template is versioned and exposes the required section registry                                               | retired     | R-09 parity (template identity, replace); R-14 parity                                                                                      |
| astro-template-contract: the section renderer shows the image the assembler bound to each section                                                      | retired     | R-17 parity (delivered images, migrate)                                                                                                    |
| astro-template-contract: Gallery section types its image array so empty text-only builds pass astro check                                              | retired     | R-14 parity; R-18 (WAITS_ON M5-WIT-G08)                                                                                                    |
| astro-template-contract: every Astro component starts with its real frontmatter, without inline L9_META                                                | adapted     | runs on the retained shell files, which it now names (BaseLayout, ContactAction) instead of a count of 17 that included retired components |
| des-1-visual-system: one hero system; a single diagram block renders as a callout; FAQ answers are visible and questions are headings                  | retired     | R-14 and R-16 parity (presentation-spec semantics)                                                                                         |
| des-1-visual-system: nothing in the template is specific to one client                                                                                 | adapted     | the retained shell files only (global.css, BaseLayout, ContactAction)                                                                      |
| des-1-no-name-fallback: no template component falls back to the business name or a component name                                                      | adapted     | scans components and layouts; the floor is the retained shell's 2 fallback operands (BaseLayout)                                           |
| des-1-no-name-fallback: the CTA band and hero render a heading or eyebrow only from authored copy                                                      | retired     | R-14 parity; R-22 parity (content is the pinned package)                                                                                   |
| live-1-content-rules: the template prints a section eyebrow only from the producer's authored eyebrow                                                  | retired     | R-14 and R-22 parity                                                                                                                       |
| wb2a-template-self-check: no section's fallback heading is an internal component label; EditorialSection never prints the component name as an eyebrow | retired     | R-14 parity; the rendered internal-label rule stays in site-quality checks (wb2a-site-quality-rules)                                       |

CI steps still red on this head: Analyze (central Core) `make test` (tree-producer suites and
F02 rows). `npm run pipeline:plan` now passes a compile request. `npm run site:validate:build`
remains a retired F02 script (lane M5-F02B).

## Appendix: retired citation ledger

Every file this PR retires (code, template components and the six retired test files) with its
base blob and line count, the cited spans of every `legacy-responsibilities.yaml` citation into
them, recorded at the base revision, and the assembler's private methods.
`tests/unit/c11-integration-inventory.test.ts` reads this block.

<!-- m5-ret-asm:citation-ledger -->

```json
{
  "schema": "website-bot.c11-m5-ret-asm-citation-ledger/v1",
  "base_revision": "d253e1dde2aa815f7c0b264ccaaba644bc850566",
  "retired_paths": {
    "src/stages/SiteAssemblerStage.ts": {
      "blob": "b2827bd9766ee41bc1e932ff686d46be7e1f5905",
      "disposition": "tombstoned",
      "lines": 1914
    },
    "astro_template/src/components/SectionRegistry.ts": {
      "blob": "6d3e6687c2950f6e49456a8dbff7cbcc80171f9f",
      "disposition": "deleted",
      "lines": 152
    },
    "astro_template/src/components/SectionRenderer.astro": {
      "blob": "6feca3033f99423ce428220dc412e5a5c4085002",
      "disposition": "deleted",
      "lines": 130
    },
    "astro_template/src/components/StructuredBlocks.astro": {
      "blob": "676244fa9d12f00236fba3720bc90e2926b742be",
      "disposition": "deleted",
      "lines": 38
    },
    "astro_template/src/components/VisualEnhancementSlot.astro": {
      "blob": "158d61e6f621b83a9112ef749e8401983db7e166",
      "disposition": "deleted",
      "lines": 38
    },
    "astro_template/src/components/ConceptualIllustration.astro": {
      "blob": "6094e7a157cef30c7ca1919492b0dd6eb14e2ec6",
      "disposition": "deleted",
      "lines": 19
    },
    "astro_template/src/components/LeadForm.astro": {
      "blob": "fedbd935f00de6faf3f4a5feabc3d25e0f76e5dc",
      "disposition": "deleted",
      "lines": 55
    },
    "astro_template/src/components/sections/AudiencePaths.astro": {
      "blob": "6d9aabbc293bf4a38b330c88250ae645fb7b7e6b",
      "disposition": "deleted",
      "lines": 30
    },
    "astro_template/src/components/sections/ComplianceNote.astro": {
      "blob": "2b23a2afba38c155570b25bbb2fe65ea7e738e88",
      "disposition": "deleted",
      "lines": 30
    },
    "astro_template/src/components/sections/Confirmation.astro": {
      "blob": "0bcea6a67805ff94554e55362c5de3eaa3647ce3",
      "disposition": "deleted",
      "lines": 30
    },
    "astro_template/src/components/sections/CtaBanner.astro": {
      "blob": "db93104269b2a283e4d5e481c9c7b8b9159c0d4f",
      "disposition": "deleted",
      "lines": 65
    },
    "astro_template/src/components/sections/DiagramSection.astro": {
      "blob": "2b85bcdeedd1e19bfe6939eb04d4d54065ba5ccc",
      "disposition": "deleted",
      "lines": 144
    },
    "astro_template/src/components/sections/EditorialSection.astro": {
      "blob": "571c7bd7d8c957e41fd82ac48833f7cf0e544a2a",
      "disposition": "deleted",
      "lines": 106
    },
    "astro_template/src/components/sections/Faq.astro": {
      "blob": "6eab883c3081ebfa3f3140e8604df070ef1701c2",
      "disposition": "deleted",
      "lines": 35
    },
    "astro_template/src/components/sections/Gallery.astro": {
      "blob": "207efeb59376236349a565763a3b4217db1b82f0",
      "disposition": "deleted",
      "lines": 77
    },
    "astro_template/src/components/sections/Hero.astro": {
      "blob": "df7b64d85a71eb7ca66cc53901ec48d8be5f0bc8",
      "disposition": "deleted",
      "lines": 141
    },
    "astro_template/src/components/sections/Process.astro": {
      "blob": "a59437b59798c277c0fdafa3139e9d061dccdf31",
      "disposition": "deleted",
      "lines": 21
    },
    "astro_template/src/components/sections/ProseSection.astro": {
      "blob": "fecf2f413f22f86fcc62c41a2c13fd897254ac10",
      "disposition": "deleted",
      "lines": 24
    },
    "astro_template/src/components/sections/ServiceArea.astro": {
      "blob": "fa9cf6c2a3a4750342848ce1b9f21f09f7d64a48",
      "disposition": "deleted",
      "lines": 21
    },
    "astro_template/src/components/sections/ServicesGrid.astro": {
      "blob": "5e97067b9c2c380341b9c2d0d37da92e79cc7936",
      "disposition": "deleted",
      "lines": 62
    },
    "astro_template/src/components/sections/TrustBar.astro": {
      "blob": "ce1a806768065215c38310823e30e300a5cd1753",
      "disposition": "deleted",
      "lines": 29
    },
    "tests/unit/site-assembler.test.ts": {
      "blob": "97dae035a48dbf06dd6ae2f06d974cad3dec4ffd",
      "disposition": "deleted",
      "lines": 468
    },
    "tests/unit/wb-qap-01-layout.test.ts": {
      "blob": "2f639abad2b37b62b9af57c41d35ffc78638a4de",
      "disposition": "deleted",
      "lines": 196
    },
    "tests/unit/wb-qap-02-visual-slot.test.ts": {
      "blob": "d3c0f3e9675052dc3ee1419d74b21ba33363212f",
      "disposition": "deleted",
      "lines": 303
    },
    "tests/unit/wb-qap-03-cta.test.ts": {
      "blob": "9b8bfaf440d663d08e61da22ef7ea222f4da8ad1",
      "disposition": "deleted",
      "lines": 223
    },
    "tests/unit/wb-glue-01-redesign-assembly.test.ts": {
      "blob": "f155eb7b64db45d0e2a9bd1bf9b9185c05b0603c",
      "disposition": "deleted",
      "lines": 374
    },
    "tests/unit/wb-factory-05-seo-metadata.test.ts": {
      "blob": "a56526d77ec30a5f274d9ebbf11b85211acad202",
      "disposition": "deleted",
      "lines": 337
    },
    "scripts/site-preview.mjs": {
      "blob": "cfc045b10b5d57131774a8bc91b11a4be3df6b15",
      "disposition": "deleted",
      "lines": 438
    },
    "scripts/validate-site-factory.ts": {
      "blob": "8f8f1be40e30bb9502b99460f2addc58cfaad360",
      "disposition": "deleted",
      "lines": 169
    },
    "tests/integration/local/wb-factory-08-preview.test.ts": {
      "blob": "f54ac8b906f8da78411d252f82c5626051c7bd5d",
      "disposition": "deleted",
      "lines": 412
    }
  },
  "assembler_private_methods": [
    "templateIdentity",
    "resolveOutputDir",
    "validateInputs",
    "routeHeads",
    "routeLayout",
    "redesignPlans",
    "lookupRedesignContent",
    "resolveSectionCta",
    "resolveRouteCta",
    "relatedLinks",
    "assertRouteContentAvailable",
    "buildSiteConfig",
    "buildIllustrationRegistry",
    "assertIllustrationsRenderable",
    "buildImageRegistry",
    "bindSectionImages",
    "bindByIdentity",
    "bindImageTier",
    "imageRouteTarget",
    "sectionOwnsRole",
    "galleryExtras",
    "collectGalleryExtras",
    "prepareGalleryExtras",
    "buildGalleryRegistry",
    "copyResolvedImages",
    "copyGalleryImages",
    "leadFormAction",
    "primaryCta",
    "contactPage",
    "contactAction",
    "phoneCta",
    "assertNoPretendInquiry",
    "resolveDeployTarget",
    "legacyStructuredView",
    "lookupContent",
    "writeProject",
    "writeRedesignPages",
    "assertGalleryCoverage"
  ],
  "citations": [
    {
      "row": "R-01",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 483,
      "anchor": "private validateInputs(ctx: BuildContext)",
      "span": "  private validateInputs(ctx: BuildContext): void {"
    },
    {
      "row": "R-01",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 488,
      "anchor": "ctx.domainSpec.client_id !== ctx.clientId",
      "span": "    if (ctx.domainSpec.client_id !== ctx.clientId) {"
    },
    {
      "row": "R-02",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1350,
      "anchor": "private leadFormAction(ctx: BuildContext)",
      "span": "  private leadFormAction(ctx: BuildContext): string | undefined {"
    },
    {
      "row": "R-02",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1366,
      "anchor": "private primaryCta(ctx: BuildContext)",
      "span": "  private primaryCta(ctx: BuildContext): { label: string; href: string } | null {"
    },
    {
      "row": "R-02",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1403,
      "anchor": "private contactAction(ctx: BuildContext)",
      "span": "  private contactAction(ctx: BuildContext): VerifiedContactAction | null {"
    },
    {
      "row": "R-02",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1426,
      "anchor": "private assertNoPretendInquiry(ctx: BuildContext)",
      "span": "  private assertNoPretendInquiry(ctx: BuildContext): void {"
    },
    {
      "row": "R-03",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1540,
      "line_end": 1554,
      "anchor": "const policy = shellPolicy({",
      "span": "    // The trusted shell's Content-Security-Policy (ADR-0023 \u00a71, OD-4): written\n    // here, as a response header and a meta tag, from verified configuration\n    // only. Nothing generated can add an origin to it.\n    let analytics: ReturnType<typeof posthogConfiguration>;\n    try {\n      analytics = posthogConfiguration();\n    } catch (error) {\n      throw new BuildError(\"SITE_ASSEMBLY_FAILED\", `analytics configuration: ${String(error)}`);\n    }\n    const contactAction = this.contactAction(ctx);\n    const policy = shellPolicy({\n      analyticsOrigin: analytics?.host,\n      leadFormAction: config.leadFormAction,\n      embeddedFormUrl: contactAction?.kind === \"embedded_form\" ? contactAction.embedUrl : undefined,\n    });"
    },
    {
      "row": "R-03",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1555,
      "line_end": 1572,
      "anchor": "\"vercel.json\"",
      "span": "    write(\n      \"vercel.json\",\n      `${JSON.stringify(\n        {\n          framework: \"astro\",\n          buildCommand: \"npm run build\",\n          outputDirectory: \"dist\",\n          headers: [\n            {\n              source: \"/(.*)\",\n              headers: [{ key: \"Content-Security-Policy\", value: policy.header }],\n            },\n          ],\n        },\n        null,\n        2,\n      )}\\n`,\n    );"
    },
    {
      "row": "R-04",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1631,
      "line_end": 1634,
      "anchor": "renderRobotsTxt(discoverability)",
      "span": "    // robots.txt and the sitemap's page set belong to the publishing layer\n    // (Campaign 10): derived from the site spec, never from generated code.\n    write(\"public/robots.txt\", renderRobotsTxt(discoverability));\n    write(ASTRO_SITEMAP_PAGES_FILE, sitemapPagesJson(discoverability));"
    },
    {
      "row": "R-04",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1573,
      "anchor": "siteSpecFromDomainSpec(ctx.domainSpec)",
      "span": "    const discoverability = siteSpecFromDomainSpec(ctx.domainSpec);"
    },
    {
      "row": "R-05",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1685,
      "anchor": "config.schemas.perRoute[slug]",
      "span": "      const routeSchemas = config.schemas.perRoute[slug] ?? [];"
    },
    {
      "row": "R-05",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1839,
      "anchor": "function placeSchema(",
      "span": "function placeSchema("
    },
    {
      "row": "R-06",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 396,
      "anchor": "ctx.deployTarget = this.resolveDeployTarget(ctx)",
      "span": "    ctx.deployTarget = this.resolveDeployTarget(ctx);"
    },
    {
      "row": "R-06",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1439,
      "anchor": "private resolveDeployTarget(ctx: BuildContext)",
      "span": "  private resolveDeployTarget(ctx: BuildContext): DeployTarget | undefined {"
    },
    {
      "row": "R-07",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 411,
      "line_end": 440,
      "anchor": "this.rename(temporaryRoot, outputDir)",
      "span": "    const temporaryParent = resolve(dirname(outputDir), \".tmp\");\n    mkdirSync(temporaryParent, { recursive: true });\n    const temporaryRoot = mkdtempSync(\n      join(temporaryParent, `${safePathSegment(ctx.buildId, \"buildId\")}-`),\n    );\n    const backupRoot = `${outputDir}.backup-${safePathSegment(ctx.buildId, \"buildId\")}`;\n    rmSync(backupRoot, { recursive: true, force: true });\n\n    try {\n      this.writeProject(temporaryRoot, ctx, siteConfig, template.root);\n      const manifest = buildAssemblyManifest(\n        temporaryRoot,\n        ctx.buildId,\n        ctx.clientId,\n        resolveGeneratorVersion(),\n        ctx.domainSpec.routes,\n        template.version,\n        template.digest,\n      );\n      writeAssemblyManifest(temporaryRoot, manifest);\n\n      mkdirSync(dirname(outputDir), { recursive: true });\n      if (existsSync(outputDir)) this.rename(outputDir, backupRoot);\n      try {\n        this.rename(temporaryRoot, outputDir);\n      } catch (error) {\n        if (existsSync(backupRoot) && !existsSync(outputDir)) this.rename(backupRoot, outputDir);\n        throw error;\n      }\n      rmSync(backupRoot, { recursive: true, force: true });"
    },
    {
      "row": "R-07",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 375,
      "anchor": "private readonly rename",
      "span": "  constructor(private readonly rename: (from: string, to: string) => void = renameSync) {}"
    },
    {
      "row": "R-08",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 421,
      "line_end": 430,
      "anchor": "writeAssemblyManifest(temporaryRoot, manifest)",
      "span": "      const manifest = buildAssemblyManifest(\n        temporaryRoot,\n        ctx.buildId,\n        ctx.clientId,\n        resolveGeneratorVersion(),\n        ctx.domainSpec.routes,\n        template.version,\n        template.digest,\n      );\n      writeAssemblyManifest(temporaryRoot, manifest);"
    },
    {
      "row": "R-08",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 444,
      "anchor": "ctx.evidenceStore.writeAssembly(manifest)",
      "span": "      await ctx.evidenceStore.writeAssembly(manifest);"
    },
    {
      "row": "R-09",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 459,
      "line_end": 472,
      "anchor": "TEMPLATE_VERSION",
      "span": "  private templateIdentity(): { root: string; version: string; digest: string } {\n    if (!existsSync(TEMPLATE_ROOT))\n      throw new BuildError(\n        \"SITE_ASSEMBLY_FAILED\",\n        `Canonical Astro template is missing: ${TEMPLATE_ROOT}`,\n      );\n    const versionPath = join(TEMPLATE_ROOT, \"TEMPLATE_VERSION\");\n    if (!existsSync(versionPath))\n      throw new BuildError(\"SITE_ASSEMBLY_FAILED\", \"astro_template/TEMPLATE_VERSION is required\");\n    const version = readFileSync(versionPath, \"utf-8\").trim();\n    if (!/^\\d+\\.\\d+\\.\\d+$/.test(version))\n      throw new BuildError(\"SITE_ASSEMBLY_FAILED\", `Invalid Astro template version: ${version}`);\n    const digest = digestDirectory(TEMPLATE_ROOT).digest;\n    return { root: TEMPLATE_ROOT, version, digest };"
    },
    {
      "row": "R-10",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1533,
      "anchor": "cpSync(templateRoot, root",
      "span": "    cpSync(templateRoot, root, { recursive: true, errorOnExist: false, force: true });"
    },
    {
      "row": "R-10",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1575,
      "line_end": 1591,
      "anchor": "\"package.json\"",
      "span": "    write(\n      \"package.json\",\n      `${json({\n        name: `${config.namespace}-site`,\n        private: true,\n        version: \"1.0.0\",\n        type: \"module\",\n        engines: { node: \">=20.3.0\" },\n        scripts: { check: \"astro check\", build: \"astro build\" },\n        dependencies: {\n          \"@astrojs/check\": ASTRO_CHECK_VERSION,\n          \"@astrojs/sitemap\": ASTRO_SITEMAP_VERSION,\n          astro: ASTRO_VERSION,\n          typescript: TYPESCRIPT_VERSION,\n        },\n      })}\\n`,\n    );"
    },
    {
      "row": "R-10",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1592,
      "line_end": 1595,
      "anchor": "\"astro.config.mjs\"",
      "span": "    write(\n      \"astro.config.mjs\",\n      `// L9_META: layer=generated_site, role=astro_configuration, status=generated, version=1.0.0\\nimport { defineConfig } from 'astro/config';\\nimport sitemap from '@astrojs/sitemap';\\n${ASTRO_SITEMAP_CONFIG_PRELUDE}\\nexport default defineConfig({\\n  site: ${json(config.siteUrl)},\\n  output: 'static',\\n  build: { inlineStylesheets: 'never' },\\n  integrations: [${ASTRO_SITEMAP_INTEGRATION}],\\n});\\n`,\n    );"
    },
    {
      "row": "R-10",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 103,
      "anchor": "const ASTRO_VERSION = \"5.16.9\"",
      "span": "const ASTRO_VERSION = \"5.16.9\";"
    },
    {
      "row": "R-11",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 866,
      "anchor": "private buildSiteConfig(ctx: BuildContext",
      "span": "  private buildSiteConfig(ctx: BuildContext, routeSlugs: string[]): SiteConfig {"
    },
    {
      "row": "R-11",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1596,
      "line_end": 1621,
      "anchor": "\"src/lib/siteConfig.ts\"",
      "span": "    write(\n      \"src/lib/siteConfig.ts\",\n      // `as const` types absent values as the literal \"\" \u2014 the template\n      // components' truthiness guards then narrow to `never` and astro check\n      // fails (live run: quantumaipartners_com). The two optional keys are\n      // re-declared with a widening cast so they type as plain string, and the\n      // verified primary CTA (or null) is typed the same way.\n      `// L9_META: layer=generated_site, role=site_configuration, status=generated, version=1.0.0\nexport interface ContactAction {\n  kind: \"embedded_form\" | \"email\";\n  route: string;\n  provider?: \"cognito_forms\";\n  embedUrl?: string;\n  email?: string;\n}\nexport const siteConfig = {\n  ...(${json(config)} as const),\n  leadFormAction: ${json(config.leadFormAction ?? \"\")} as string,\n  phone: ${json(config.phone ?? \"\")} as string,\n  primaryCta: ${json(this.primaryCta(ctx))} as { label: string; href: string } | null,\n  contactAction: ${json(this.contactAction(ctx))} as ContactAction | null,\n  illustrations: ${json(config.illustrations ?? {})} as Record<string, { illustrationId: string; source: string }>,\n  contentSecurityPolicy: ${json(policy.meta)} as string,\n};\n`,\n    );"
    },
    {
      "row": "R-12",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 533,
      "anchor": "private routeHeads(ctx: BuildContext)",
      "span": "  private routeHeads(ctx: BuildContext): RouteHead[] {"
    },
    {
      "row": "R-13",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1652,
      "anchor": "for (const [index, route] of ctx.domainSpec.routes.entries())",
      "span": "    for (const [index, route] of ctx.domainSpec.routes.entries()) {"
    },
    {
      "row": "R-13",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1686,
      "line_end": 1691,
      "anchor": "Exactly one H1 per rendered page",
      "span": "      // Exactly one H1 per rendered page (rendered-site single_h1 gate). The hero\n      // section owns it when present; otherwise the layout renders the route\n      // title as the page heading (L2-S16-001).\n      const pageHeading = sections.some((section) => section.name === \"hero\")\n        ? \"\"\n        : ` pageHeading={${json(route.title)}}`;"
    },
    {
      "row": "R-13",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1697,
      "line_end": 1700,
      "anchor": "import BaseLayout from",
      "span": "      write(\n        pagePath,\n        `---\\nimport BaseLayout from '${prefix}layouts/BaseLayout.astro';\\nimport SectionRenderer from '${prefix}components/SectionRenderer.astro';\\n${this.contactPage(ctx, slug).importLine(prefix)}const sections = ${json(sections)} as const;\\nconst routeSchemas: readonly object[] = ${json(routeSchemas)};\\n${layoutDeclaration}---\\n<BaseLayout title={${json(head.title)}} description={${json(head.description)}} noindex={${Boolean(route.noindex)}} routeSchemas={routeSchemas}${pageHeading}>\\n  {sections.map(section => <SectionRenderer name={section.name} content={section.content} structured={section.structured ?? undefined}${layoutProp}${imageProp} />)}${this.contactPage(ctx, slug).markup}\\n</BaseLayout>\\n`,\n      );"
    },
    {
      "row": "R-14",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 608,
      "anchor": "private routeLayout(",
      "span": "  private routeLayout("
    },
    {
      "row": "R-14",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1660,
      "anchor": "route.components.map((component, componentIndex)",
      "span": "      const sections = route.components.map((component, componentIndex) => {"
    },
    {
      "row": "R-14",
      "path": "astro_template/src/components/SectionRegistry.ts",
      "line": 2,
      "anchor": "export const SECTION_COMPONENTS",
      "span": "export const SECTION_COMPONENTS = ["
    },
    {
      "row": "R-14",
      "path": "astro_template/src/components/SectionRenderer.astro",
      "line": 7,
      "anchor": "import AudiencePaths",
      "span": "import AudiencePaths from \"./sections/AudiencePaths.astro\";"
    },
    {
      "row": "R-16",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1623,
      "line_end": 1630,
      "anchor": "\"src/styles/tokens.css\"",
      "span": "    const tokens = config.designTokens;\n    const cleanFont = (value: string | undefined, fallback: string) =>\n      `'${(value ?? fallback).replace(/[\"'\\\\;]/g, \"\")}', sans-serif`;\n    const scheme = colorSchemeFromBackground(tokens.background);\n    write(\n      \"src/styles/tokens.css\",\n      `/* L9_META: layer=generated_site, role=design_tokens, status=generated, version=1.0.0 */\\n:root {\\n  color-scheme: ${scheme};\\n  --color-primary: ${tokens.primary ?? \"#17324d\"};\\n  --color-secondary: ${tokens.secondary ?? \"#eef4f8\"};\\n  --color-accent: ${tokens.accent ?? \"#1677ff\"};\\n  --color-background: ${tokens.background ?? \"#ffffff\"};\\n  --color-text: ${tokens.text ?? \"#17212b\"};\\n  --font-heading: ${cleanFont(tokens.font_heading, \"Inter\")};\\n  --font-body: ${cleanFont(tokens.font_body, \"Inter\")};\\n}\\n`,\n    );"
    },
    {
      "row": "R-16",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 89,
      "anchor": "function colorSchemeFromBackground",
      "span": "function colorSchemeFromBackground(background: string | undefined): \"dark\" | \"light\" {"
    },
    {
      "row": "R-17",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 968,
      "anchor": "private buildImageRegistry(ctx: BuildContext)",
      "span": "  private buildImageRegistry(ctx: BuildContext): Record<string, SiteImageEntry> {"
    },
    {
      "row": "R-17",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1012,
      "anchor": "private bindSectionImages(",
      "span": "  private bindSectionImages("
    },
    {
      "row": "R-17",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1309,
      "anchor": "private copyResolvedImages(root: string",
      "span": "  private copyResolvedImages(root: string, ctx: BuildContext): void {"
    },
    {
      "row": "R-17",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1534,
      "anchor": "this.copyResolvedImages(root, ctx)",
      "span": "    this.copyResolvedImages(root, ctx);"
    },
    {
      "row": "R-18",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1280,
      "anchor": "private async prepareGalleryExtras(ctx: BuildContext)",
      "span": "  private async prepareGalleryExtras(ctx: BuildContext): Promise<void> {"
    },
    {
      "row": "R-18",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1335,
      "anchor": "private copyGalleryImages(root: string",
      "span": "  private copyGalleryImages(root: string, ctx: BuildContext): void {"
    },
    {
      "row": "R-18",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1770,
      "anchor": "private assertGalleryCoverage(",
      "span": "  private assertGalleryCoverage("
    },
    {
      "row": "R-19",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 926,
      "anchor": "private buildIllustrationRegistry(ctx: BuildContext)",
      "span": "  private buildIllustrationRegistry(ctx: BuildContext): Record<string, SiteIllustrationEntry> {"
    },
    {
      "row": "R-20",
      "path": "astro_template/src/components/SectionRenderer.astro",
      "line": 4,
      "anchor": "slotForSection",
      "span": "import { slotForSection } from \"../lib/visualEnhancements\";"
    },
    {
      "row": "R-21",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 643,
      "anchor": "private redesignPlans(ctx: BuildContext)",
      "span": "  private redesignPlans(ctx: BuildContext): RedesignRoutePlan[] {"
    },
    {
      "row": "R-21",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1711,
      "anchor": "private writeRedesignPages(",
      "span": "  private writeRedesignPages("
    },
    {
      "row": "R-21",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1637,
      "line_end": 1639,
      "anchor": "this.writeRedesignPages(ctx, config, heads, write)",
      "span": "    if (ctx.buildIntent === \"REDESIGN_IMPROVE\") {\n      this.writeRedesignPages(ctx, config, heads, write);\n      return;"
    },
    {
      "row": "R-22",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 850,
      "anchor": "private assertRouteContentAvailable(ctx: BuildContext)",
      "span": "  private assertRouteContentAvailable(ctx: BuildContext): void {"
    },
    {
      "row": "R-22",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1480,
      "anchor": "private legacyStructuredView(",
      "span": "  private legacyStructuredView("
    },
    {
      "row": "R-22",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1507,
      "anchor": "private lookupContent(",
      "span": "  private lookupContent("
    },
    {
      "row": "R-25",
      "path": "astro_template/src/components/LeadForm.astro",
      "line": 34,
      "anchor": "<form method=\"post\" action={action} data-lead-form>",
      "span": "  <form method=\"post\" action={action} data-lead-form>"
    },
    {
      "row": "R-25",
      "path": "astro_template/src/components/SectionRenderer.astro",
      "line": 5,
      "anchor": "import LeadForm",
      "span": "import LeadForm from \"./LeadForm.astro\";"
    },
    {
      "row": "R-26",
      "path": "src/stages/SiteAssemblerStage.ts",
      "line": 1533,
      "anchor": "cpSync(templateRoot, root",
      "span": "    cpSync(templateRoot, root, { recursive: true, errorOnExist: false, force: true });"
    }
  ]
}
```
