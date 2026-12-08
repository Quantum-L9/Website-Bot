# L6 INTEGRATE: compiler qualification and production integration seam

Campaign `wb-c11-sce-gdr-02`. No dependencies for 6a and 6b. 6c depends on W3.

## Goal

Prepare the smallest change that makes the compiler the normal realization path, reusing the existing pipeline, checkpoints, spend ledger, validators, publication and deploy machinery. There is no parallel pipeline.

## 6a: qualification (start immediately)

- Consume `l9-semantic-compiler-engine` at `9294e4ef50621e922fb3d68335c1f9d36a004a0a` (v0.19.0, `D-09`), through its public interface only.
- Re-run the SCE-GDR-01 realization (`semantic/sce-gdr-01/*.compile-request.yaml`) at that pin from a clean root, twice.
- Compare byte for byte with the committed `realized/sce-gdr-01/**` and with each other.
- Deliver `docs/campaigns/campaign-11-sce-gdr-02/integration/compiler-qualification.yaml`: the pin, the install method, the commands, the digests, and a verdict. Any difference from the 064cbf9e output is a finding, not a silent re-baseline.

## 6b: seam design and inventories (start immediately; documents and tests only)

Deliver `docs/campaigns/campaign-11-sce-gdr-02/integration/`:

- `seam-design.md`, with `file:line` citations, covering:
  - how FactoryExecutionPlan selects realization;
  - what SiteAssemblerStage, DesignIntelligenceStage, SiteBuildStage and the validators consume and emit;
  - where a `CompilerRealizationStage` (or a SiteAssembler mode) plugs in;
  - the five versioned inputs (DomainSpec, SEO content package, presentation spec, asset references, realization profile);
  - checkpoint and spend-ledger reuse;
  - the typed-failure surface;
  - the realization evidence record (inputs, compiler sha, output digest);
  - explicit rollback selection.
- `post-assembly-mutations.yaml`: every stage that mutates the realized tree after assembly, beginning with `PostHogSnippetStage` (FactoryExecutionPlan:318) and ImageValidation. Classify each as a pinned compiler input or as a qualified deterministic transformation with a provenance record.
- `legacy-responsibilities.yaml`: every SiteAssembler and template responsibility, classified as retain, migrate, replace or retire, with its parity witness and its retirement precondition (`D-10`).

## 6c: smallest integration (after W3 holds)

- Implement the seam behind an explicit, default-off selection. Compiler failure is a typed stage failure with no legacy fallback.
- Every compiler-path build emits a realization evidence record consumed by the existing ReleaseReceipt.
- Do not promote experimental contracts before their witnesses pass.
- No deploy and no paid call. Tests run on replay fixtures.

## Forbidden

Dockerfile, compose and `.env*` files; deploy configuration; compiler source; switching the default path. The default flips only after the W-success run and operator acceptance.

## Acceptance

- 6a: the auditor reproduces the qualification.
- 6b: every mutation and responsibility row cites code.
- 6c: L7's tests pass against the real stage.
