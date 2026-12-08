# L6 INTEGRATE: compiler qualification and production integration

Campaign `wb-c11-sce-gdr-02`. Parts 6a and 6b have no dependencies. 6c depends on W3. Corrected 2026-12-08 (operator review of #422, `D-13`).

## Goal

A **working compiler-native realization path through the existing `FactoryExecutionPlan`**, not an isolated compiler invocation.

- Reuse the existing pipeline, checkpoints, spend ledger, content authority, trusted shell, validators, receipts, publication and deploy machinery.
- Create no parallel implementation of any of them.

## 6a: qualification (start immediately)

- Consume `l9-semantic-compiler-engine` at `9294e4ef50621e922fb3d68335c1f9d36a004a0a` (v0.19.0, `D-09`), through its public interface only.
- Re-run the SCE-GDR-01 realization (`semantic/sce-gdr-01/*.compile-request.yaml`) at that pin, twice, from clean roots.
- Compare each run byte for byte with the committed `realized/sce-gdr-01/**` and with the other run.
- Deliver `docs/campaigns/campaign-11-sce-gdr-02/integration/compiler-qualification.yaml`: pin, install method, commands, digests and verdict.
- A difference from the 064cbf9e output is a finding. Never silently re-baseline.

## 6b: seam design and inventories (start immediately)

Deliver these under `docs/campaigns/campaign-11-sce-gdr-02/integration/`, each with `file:line` citations:

- **`seam-design.md`.** Cover:
  - how `FactoryExecutionPlan` selects realization;
  - what `SiteAssemblerStage`, `DesignIntelligenceStage`, `SiteBuildStage`, the validators and the receipt consumers (`ReleaseReceipt`, `RedesignIntegrityReceipt`, `ReleaseReceiptFinalizer`, `HandoffEmitter`, `TerminalConvergence`) consume and emit;
  - the five versioned inputs;
  - checkpoint and spend-ledger reuse;
  - the typed-failure surface;
  - the realization evidence record;
  - rollback.
- **`post-assembly-mutations.yaml`.** Every stage that mutates the site tree after assembly: `PostHogSnippetStage`, `ImageValidation`, and any other found. Classify each as a pinned compiler input, or as a qualified deterministic transformation with a provenance record.
- **`legacy-responsibilities.yaml`.** Classify every SiteAssembler and template responsibility as retain, migrate, replace or retire. Give each one its parity witness and its retirement precondition (`D-10`).

## 6c: the integration (after W3 holds)

Implement the path that 6b designs, end to end through the existing stages.

**Realization.** A compiler realization stage, or a SiteAssembler compiler mode, invokes the pinned compiler on the five pinned inputs. It emits a realization evidence record: input digests, compiler sha, profile and template digests, output tree digest, and the transformation records.

**Existing consumers.** Modify the existing consumers wherever they assume legacy assembly: checkpoints and resume, the trusted shell (head, canonical, robots, sitemap, schema, forms, CSP), analytics (PostHog as a pinned input or a recorded transformation), `SiteBuildStage`, `RenderedSiteValidation`, `SiteQualityCheck`, `PreDeployVisualQA`, `DiscoverabilityGate`, `PreDeployBlindJudge` and the receipts. Each must consume compiler output and its evidence. Readiness is computed only from a recorded compiler run.

**Selection.**

- The compiler path is explicitly selected and is default-off during qualification.
- Default-off is **not** authorization to realize new commercial websites through legacy assembly. Legacy assembly realizes nothing new.
- A compiler failure is a typed stage failure. There is no fallback.

**Rollback.**

- Rollback restores a previously accepted, digest-verified release artifact.
- Rollback **never** invokes the legacy assembler to regenerate a site.
- An explicit legacy selection presented as rollback is refused (L7 E10).

**Path expansion.** Implementation paths beyond `CAMPAIGN.yaml` may be added only where the integration demonstrably needs them.

- Record each added path with its reason in the PR.
- Report it as CTO-STATUS. It needs no prior question.
- Dockerfile, compose, `.env*` and deploy configuration stay forbidden.

**Integrated witness, milestone M2.** A local factory run on a replay fixture must go DomainSpec → content → presentation spec → **actual compiler run** → build → every existing validation stage → release receipt. It runs with no paid call and no deploy, and the receipt carries the realization evidence.

## Acceptance

- 6a: the auditor reproduces the qualification.
- 6b: every row cites code.
- 6c:
  - M2 runs green in CI from the PR head;
  - L7's tests pass against the real stages;
  - the auditor confirms no legacy assembler is reachable on the compiler path or on rollback.
