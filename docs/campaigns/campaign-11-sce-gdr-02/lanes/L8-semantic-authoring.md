# L8 AUTHOR: schema-constrained semantic authoring, implemented (Creative PR 2 replacement)

Campaign `wb-c11-sce-gdr-02`. Starts after W2 (L2 merged). Corrected 2026-12-08 (operator review of #422, `D-14`): a design document and replay fixtures alone are insufficient.

## Goal

Implement the real authoring path.

- The model authors **presentation specs that validate against `schemas/presentation-spec.schema.json`**. A spec covers intent, storytelling, hierarchy, composition, responsive presentation, UX, conversion and targeted improvements.
- The model never authors Astro, HTML, CSS or JS.

## Implementation

**Where it runs.** Through the existing `DesignIntelligenceStage` and the existing DeepSeek client (`src/services/llm.ts`, ADR-0020), or the smallest existing seam the code shows to be more appropriate. Cite the seam and justify it in the PR. Reuse `llm-profiles.json`, the SpendLedger, checkpoints and the existing structured-output handling. Add no second client or stage framework.

**Contract.** `contracts/presentation_authoring_contract.json`.

- Input: DomainSpec, content package digest, and design-reference evidence.
- Output: a presentation spec only.

**Validation.** Schema validation and L7's E4/E8 opaque-code checks run before compilation. Invalid output is a typed stage failure. It is never repaired by free text, retried with escalation (ADR-0020), or replaced by a default spec.

**Revision loop.** Map acceptance findings (axe, discoverability, auditor or judge critique) to targeted spec edits, then recompile to a new realized digest.

**Recorded provider responses.** Capture or construct real-shaped provider responses as fixtures. Replay them through the actual client code path, with the transport stubbed at its lowest existing seam, so the real stage code runs end to end with no spend.

## Witness: milestone M1, replay-qualified semantic authoring

1. Valid recorded output → the stage produces a schema-valid spec → the spec is pinned into a compile request → the **actual compiler run** compiles it under frozen templates and profile → the result passes W6 fundamentals.
2. Malformed, opaque-code-bearing, schema-violating and truncated recorded outputs each **fail closed** with a typed failure. No compile request is produced.
3. `tests/unit/c11-authoring.test.ts` and an integration test through the stage cover both directions.

## Rules

- No paid model call without an operator spend cap (`D-03`). The W9 calibration request is prepared by the CTO, not by this lane.
- No prompt may ask for site code. L7's E8 must stay green.

## Acceptance

- M1 holds in CI at the PR head.
- The auditor feeds a new malformed fixture and sees it fail closed.
- The auditor traces the spec bytes from the stage output to the compile request digest.
