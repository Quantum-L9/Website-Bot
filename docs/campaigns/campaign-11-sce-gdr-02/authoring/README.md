# L8 AUTHOR: schema-constrained semantic authoring (M1)

Campaign `wb-c11-sce-gdr-02`, lane L8 ([spec](../lanes/L8-semantic-authoring.md), `D-14`).
The contract is [`contracts/presentation_authoring_contract.json`](../../../../contracts/presentation_authoring_contract.json).

## What runs

`DesignIntelligenceStage` gains an explicitly selected authoring step:
`new DesignIntelligenceStage({ presentationAuthoring })`. Without that option, the
stage behaves exactly as before and makes no authoring call (selection is explicit
and off by default, `D-13`).

When it is selected, [`authorPresentationSpec`](../../../../src/stages/DesignIntelligenceStage.ts) does five things:

1. It sends one request through the existing DeepSeek client (`src/services/llm.ts`, ADR-0020). The request carries the pinned DomainSpec, the content package digest with its route and section ids, digest-pinned design-reference evidence and the closed schema. The prompt asks for presentation semantics only.
2. It admits the reply only through these gates, in order:
   1. one bare JSON object;
   2. the opaque-code scan (`executableFragments`; I02, L7 E4);
   3. the pinned identity (`client_id`, `spec_id`, `domain_spec`);
   4. the closed schema and its cross-field rules (`validatePresentationSpec`);
   5. content references inside the pinned package.
3. It renders the `l9.semantic-spec/v1` envelope with the L2 generator's `renderPresentationEnvelope`. That is the same validator and envelope code the committed specs use, not a parallel one.
4. It records the result for the build (`authoredPresentationOf(ctx)`).
5. `presentationCompileInput(authored, path)` gives the compile-request `semantic_inputs` entry that pins the envelope by its sha256.

A refused reply is `BuildError("DESIGN_REASONING_FAILED")` with `recoverable: false` and a `failure_class`. The classes are `provider_failure`, `truncated`, `malformed`, `opaque_code`, `identity_mismatch`, `schema_violation` and `unknown_content_reference`. Nothing repairs the reply, escalates to another model or substitutes a default spec, and this stage never retries the call. No authored spec is recorded, so no compile request can be produced.

**Authoring inside a build.** `--author-presentation` on `scripts/run-pipeline.ts` selects
[`PresentationAuthoringStage`](../../../../src/stages/PresentationAuthoringStage.ts), which calls the
same entry point after the run accepted its content and before it plans a picture. It adds a creative
brief ([`creative-brief.ts`](../../../../src/intelligence/creative-brief.ts)): the business, its
positioning, brand, copy, available pictures and loadable typefaces, all from the run's own evidence,
with what is not known listed as unknown. There a reply refused for its identity, its schema or its
content references is sent back once with the validator's errors; any other refusal still ends the
build. The accepted spec is kept with the build's evidence, so a resume admits it again and calls no
provider.

**Revision loop.** The same entry point takes `revision: { prior, findings }`. Each finding is an axe, discoverability, auditor or judge finding for a route. The request asks for targeted edits only. The revised reply passes the same gates and yields new spec bytes, so a recompile yields a new realized digest.

## Seam (cited and justified)

| Choice | Why |
|---|---|
| `DesignIntelligenceStage` | The lane names it. It already owns design decisions and runs before content and assembly. Authoring sits after the token and layout work, so the default output is unchanged. |
| `ctx.llm.strategize` | It is the only general-purpose method on the existing client. `designReasoning` has a fixed system prompt for colour and font tokens. No method or second client was added. |
| `LlmTransport` (`createWebsiteFactoryLLM(…, { transport })`) | This is the client's existing lowest seam. Replay swaps only the HTTP call, so request building, the budget reservation, usage, the `finish_reason` checks and the stage's admission code all run unchanged. `llm.ts` is not edited. |
| `strategic_reasoning` profile | It is reused as is (`llm-profiles.json` unchanged). The call declares `requiresReasoning` and `expectedOutputTokens: 12000`, so the client reserves the worst case before dispatch. |

**Spend attribution.** `strategize` used to record every call under stage `competitive-intelligence`. A minimal `llm.ts` change, authorized by the CTO as a path expansion, adds an optional `TaskDescriptor.stage`. Authoring sets it to `design-intelligence`, so its spend is attributed to the stage that made the call; that is part of the retained economics obligation. Other callers are unchanged. C11-L8-1 asserts the recorded usage.

**Path expansions (CTO-authorized on #430):**

- `src/services/llm.ts`: the optional `stage` on `TaskDescriptor` described above.
- `tests/unit/stage-version-manifest.test.ts`: its copy of the real stages now includes `scripts/generate-presentation-envelope.ts`, because `design-intelligence` imports the L2 validator.
- `config/stage-version-manifest.json`: `design-intelligence` moves to 1.1.0. The other stages that import the client are recorded output-unchanged.

## Replay fixtures

`tests/fixtures/c11-authoring/` holds DeepSeek replies in the real response shape. They are **constructed, not captured**: no paid call was made (`D-03`). The valid reply's content is the L2 QAP-v1 spec, re-identified as `quantumaipartners_com.authored-replay`. It is labelled hand-authored and is never presented as model output ([fixture README](../../../../tests/fixtures/c11-authoring/README.md)).

## M1 status

The evidence is in [`m1/`](m1/README.md), produced by `tests/fixtures/c11-authoring/m1.ts`.

| M1 step | Status |
|---|---|
| Valid recorded output → schema-valid spec | PASS: `tests/unit/c11-authoring.test.ts` C11-L8-1 and C11-L8-3 |
| Spec pinned into a compile request | PASS: the envelope digest is the request's presentation input (C11-L8-3); the committed request is bound to the code (C11-L8-8) |
| Malformed, opaque-code, schema-violating, truncated and prototype-key outputs fail closed, with no compile request | PASS: C11-L8-5 (also the identity-mismatch and unknown-content cases) |
| **Actual compiler run** at the pin, under the frozen `templates/sce-gdr-02` and profile | **PASS**: succeeded at `9294e4ef` with 23 files, and the realized tree was verified against the compiler's own observations. A fresh compile reproduces the output digest (C11-L8-9, which runs when `L9_SEMANTIC_COMPILER_ROOT` is set; NOT_RUN in CI, which has no compiler checkout) |
| W6 fundamentals | **PASS**: discoverability, rendered site and axe ([m1/README.md](m1/README.md)), after #437 fixed the shell findings M1-F1 to M1-F5 in the templates |

**M1 holds.** The committed receipt is bound to the current code in CI by C11-L8-8. The fresh
compile runs wherever a compiler checkout is provided.
