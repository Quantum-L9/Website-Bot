# L7 ENFORCE: mechanical regression prevention

Campaign `wb-c11-sce-gdr-02`. No dependencies. It hardens alongside L6 6c.

## Goal

Make the compiler-only ruling mechanically unbreakable, with permanent positive and negative tests for each obligation. Reuse the existing test runner (`make test-fast`, Vitest), `scripts/validate-l9-boundaries.mjs` and `scripts/validate-llm-wiring.mjs`, the Assurance checks and CI. Add no new CI workflow.

| # | Obligation | Negative test must fail when |
|---|---|---|
| E1 | No successful compiler-path build without realization evidence | a stage result reports success with no evidence record, or with an incomplete one |
| E2 | No silent fallback to legacy assembly | the compiler fails and any legacy assembler runs without an explicit rollback selection |
| E3 | No modification of realized source outside qualified, recorded transformations | a realized-tree digest changes between realization and build with no matching transformation record |
| E4 | No opaque code in presentation specs | a spec carries markup, CSS, JS, `<script>`, `style=`, a URL `javascript:` scheme, or free template strings (extends L2's refusal) |
| E5 | No client-specific template posing as generic | a `templates/sce-gdr-*` file contains client identifiers, copy, palette or domain literals from any `semantic/**` client |
| E6 | No readiness claim when the compiler was skipped | a readiness or release receipt says ready with no compiler run recorded |
| E7 | No provenance mismatch | the compiler sha, input digests or output digest in the evidence disagree with the pin or the bytes |
| E8 | No direct site-code generation path | `llm-wiring` finds an LLM profile, prompt or stage whose output is written into the site tree as code (static check over `src/stages`, `llm-profiles.json` and prompts) |

## Deliverables

- `tests/unit/c11-enforcement-*.test.ts`: for each obligation, one positive fixture that passes and one or more negative fixtures that fail.
- Validator extensions in the existing scripts, with no parallel validator.
- `docs/campaigns/campaign-11-sce-gdr-02/enforcement/obligations.yaml`, mapping each of E1–E8 to its tests, its validator and the CI job that runs it.

## Rules

- Where an obligation needs L6 6c's stage to exist, write the test against the contract now and point it at the stage when 6c lands. A test that cannot run is reported as NOT_RUN, never skipped silently.
- The auditor verifies against actual executions, so the CI logs must show each test ran.

## Acceptance

Every obligation has a positive and a negative test that execute in CI on the PR head. The auditor mutates each guarded condition and watches the test fail.
