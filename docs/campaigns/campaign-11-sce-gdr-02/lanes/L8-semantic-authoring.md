# L8 AUTHOR: schema-constrained semantic authoring (Creative PR 2 replacement)

Campaign `wb-c11-sce-gdr-02`. Starts after W2 (L2 merged). The authoring cycle is proven on replay before any paid call.

## Goal

Replace Creative PR 2's mechanism. The model authors **presentation specs that validate against `schemas/presentation-spec.schema.json`**: intent, storytelling, hierarchy, composition, responsive presentation, UX, conversion and targeted improvements. It never authors Astro, HTML, CSS or JS.

## Deliverables

- Authoring contract `contracts/presentation_authoring_contract.json`: the input (DomainSpec, content package digest, design-reference evidence) and the output (a presentation spec only).
  - The output is validated by schema before it reaches the compiler.
  - Invalid output is a typed failure. It is never repaired by free text.
- DesignIntelligenceStage authoring mode as a design document plus replay-fixture tests.
  - Cites the stage code it extends.
  - Reuses the existing DeepSeek client (ADR-0020), `llm-profiles.json`, the SpendLedger and checkpoints.
- Revision loop: acceptance findings (axe, discoverability, auditor or judge critique) map to targeted spec edits, which recompile to a new realized digest.
- `tests/unit/c11-authoring.test.ts`, run on recorded replay outputs only.

## Rules

- No paid model call without an operator spend cap (`D-03`). A calibration proposal is a CTO-QUESTION.
- No prompt may ask for site code. L7's E8 must stay green.

## Acceptance

A recorded authoring output validates, compiles under the frozen templates and profile, and passes W6 fundamentals. A malformed output fails closed.
