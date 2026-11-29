<!-- L9_META: layer=architecture, role=llm_provider_adr, status=accepted, version=1.1.0 -->
# ADR-0020: Direct DeepSeek LLM Provider (LLM-Router Retired From the Execution Path)

## Status
Accepted. Supersedes, in part, ADR-0003 (the provider-resolution clauses listed below) and
amends ADR-0017 (its credential list and model-selection clause; its launch-vs-generation-claim
policy stands). Amended 2026-11-29 by Amendment 1 (judging-stage verdict re-ask), at the end of
this document.

## Date
2026-11-06

## Authority
Current explicit operator instruction (AGENTS.md source-of-truth order #1), campaign
`WB-DEEPSEEK-DIRECT-01`: replace the runtime LLM-Router dependency with direct DeepSeek for
text and reasoning, and keep Nano Banana (Gemini) for image generation.

## Context
ADR-0003 placed provider/model resolution in `@quantum-l9/llm-router` and forbade direct
provider HTTP calls from Website-Bot. The router dispatched to OpenRouter (general) and
Perplexity (search-grounded) and required both keys before any call.

## Decision
1. `src/services/llm.ts` is the **single approved provider adapter**. It calls the DeepSeek
   Chat Completions API (`https://api.deepseek.com/chat/completions`) directly and is the only
   module permitted to hold the DeepSeek hostname or read `DEEPSEEK_API_KEY`.
2. Runtime credentials for text, reasoning and vision: `DEEPSEEK_API_KEY` only. Image
   generation keeps `GEMINI_API_KEY` in `src/services/images/GeminiImageGenerator.ts` and never
   crosses the text adapter.
3. Default model `deepseek-v4-pro` (the reasoning model) serves every call without images.
   Calls that carry images (donor screenshots, visual QA) use `DEEPSEEK_VISION_MODEL`,
   default `deepseek-flash`, because the reasoning model rejects image input. Both are fixed
   by configuration; `DEEPSEEK_MODEL` may select `deepseek-flash` for text too. Only models
   with verified pricing are accepted; there is **no automatic model escalation** and no
   fallback.
4. Thinking is enabled (`reasoning_effort: low`, output bounded by
   `expectedOutputTokens + DEEPSEEK_REASONING_TOKEN_ALLOWANCE`) only for tasks that declare
   `requiresReasoning`; routine content, schema and vision calls run with thinking disabled.
5. **No provider fallback and no automatic retry.** HTTP errors, timeouts, empty content and
   any `finish_reason` other than `stop` are explicit `LLM_CALL_FAILED` errors.
6. **Search-grounded intelligence is not provided.** Tasks that request search, or whose type
   was search-grounded (competitor research, fact verification, market research, citation
   check, link prospecting), fail closed. No web-search subsystem or chargeable DeepSeek
   server-side tool is enabled by this decision.
7. Spending boundary, enforced before every dispatch, per adapter instance (one per build):
   `LLM_MAX_REQUESTS_PER_BUILD` (default 200), `LLM_BUILD_BUDGET_USD` (default 10, a reservation
   of worst-case cost at verified **peak** rates), `LLM_MAX_INPUT_TOKENS` (default 400000,
   bounded by UTF-8 bytes plus DeepSeek's 1024-token per-image ceiling) and explicit per-call
   `max_tokens`. Actual cost is computed from provider-reported usage at peak rates (an upper
   bound; off-peak bills half). A failure without reported usage keeps its full reservation
   charged, because billing of failed requests is not verified.

ADR-0003 remains in force for capability-based declarations: stages declare capability
(`TaskType`, `TaskComplexity`, `requiresReasoning`, `requiresSearch`) and never name a
provider or model; `REDESIGN_IMPROVE` still may not use `generateContent`. The capability
vocabulary now lives in `src/services/llm.ts` with unchanged string values.

### ADR-0003 clauses superseded
- "Provider/model resolution belongs to `@quantum-l9/llm-router` policy." → belongs to the
  DeepSeek adapter in `src/services/llm.ts`.
- "Direct provider HTTP calls from Website-Bot are forbidden." → forbidden everywhere except the
  approved adapter `src/services/llm.ts`.

## Known limits (not claimed)
- The per-build allowance is process-local. It is **not** durable across workers, restarts or
  Inngest step retries; a durable cross-worker hard budget is BLOCKED (no existing store
  provides reservation semantics). The retired router's monthly/weekly per-client windows were
  also process-local (`InMemoryBudgetStore`); they are not reproduced.
- `@quantum-l9/llm-router` stays a declared dependency (`file:packages/llm-router`) solely
  because two consumers outside the pipeline execution path still require it:
  1. `src/intelligence/SeoBuildIntelligenceHttpClient.ts` preflight step 6 compares the
     installed router version with SEO-Bot's (`SEO_BOT_ROUTER_VERSION_MISMATCH`), an interop
     contract mirrored in the peer-identical `contracts/WEBSITE_INTELLIGENCE_LOCK.json`;
  2. the golden SafeHaven visual adjudication harnesses (`scripts/run-safehaven-golden-visual.ts`,
     `scripts/golden-safehaven/run-visual-trials.mjs`) dispatch through the router and still
     need `OPENROUTER_API_KEY`/`PERPLEXITY_API_KEY` when an operator runs them.
  Retiring either requires a coordinated SEO-Bot change or a visual-QA harness decision and is
  out of scope here. `npm run llm:wiring` proves no module under `src/` imports or dispatches
  through the router.

## Enforcement
- `npm run llm:wiring` (`scripts/validate-llm-wiring.mjs`): static scan of `src/` for the retired
  router, OpenRouter and Perplexity paths and for DeepSeek egress outside the adapter; Gemini
  isolation; and a behavioral probe (capturing transport) proving a real call reaches
  `api.deepseek.com` with only `DEEPSEEK_API_KEY` and that retired keys alone never dispatch.
- `npm run alignment:boundaries`: the adapter must not import the router and must target DeepSeek.
- `tests/unit/llm-adapter.test.ts` (D01–D18): deterministic adapter contract.

## Related Artifacts
- `src/services/llm.ts`, `contracts/llm_router_integration.yaml` (revised to v2.0.0)
- DeepSeek API reference and pricing, verified 2026-11-06:
  `https://api-docs.deepseek.com/api/create-chat-completion`,
  `https://api-docs.deepseek.com/quick_start/pricing`

## Amendment 1 (2026-11-29): judging-stage verdict re-ask

### Authority
Operator decision of 2026-11-29, recorded in Campaign 8
(`docs/campaigns/campaign-8-spec-to-site-completion.md`, lane WB-4).

### Context
Decision 5 forbids provider fallback and automatic retry. Two stages do not use the model to
produce content; they ask it for a verdict and then require many verdicts to agree. The
pre-deploy blind judge runs 18 trials and visual QA runs one evaluation per route and viewport
(25 for a five-route site). One reply that is unparseable, incomplete or inconclusive blocks
publication or fails the build, although nothing about the site was judged. At an assumed 99%
rate of usable replies, 18 trials all succeed about 83% of the time and 25 about 78%.

### Decision
1. Decision 5 stands for the adapter. `src/services/llm.ts` still makes exactly one provider
   request per call and still reports HTTP errors, timeouts, empty content and any
   `finish_reason` other than `stop` as explicit `LLM_CALL_FAILED` errors. It does not retry,
   fall back or escalate the model.
2. A **judging stage** may ask again for a verdict it could not use. This applies only to the
   pre-deploy blind judge and to visual QA.
3. A re-ask is allowed only when the provider call succeeded and the reply is not a usable
   verdict: it does not parse, it omits a required field or dimension, or it is explicitly
   inconclusive. A failed provider call is not re-asked under this amendment and stays an
   explicit failure.
4. The bound is **one re-ask per trial or evaluation**. If the second reply is also unusable,
   the stage reports what it reports today.
5. A re-ask sends the same prompt, the same images, the same model and the same settings. It
   never changes the question, the threshold or the model in order to obtain a verdict.
6. A usable verdict is never re-asked. A verdict that fails the candidate is a result, not an
   unusable reply, and is final for that trial.
7. Every re-ask is recorded in the stage's evidence with the trial it belongs to, the reason
   the first reply was unusable, and both outcomes. Each re-ask is a separate provider call and
   counts against the build's request limit and spend budget like any other.

### Consequences
- The claim "no automatic retry" in this ADR, in `AGENTS.md` and in `ARCHITECTURE.md` now means:
  none in the adapter, and none anywhere for content generation. The one exception is the
  bounded verdict re-ask above.
- Content generation, schema generation, design intelligence and every other stage keep the
  fail-fast behaviour of Decision 5.
- Whether a failed provider call in a judging stage may be repeated is not decided here.

### Enforcement
- `tests/unit/llm-adapter.test.ts` keeps proving the adapter makes one request per call.
- Lane WB-4 adds tests that a judging stage re-asks at most once per trial, only for an
  unusable reply, never for a usable or failing verdict, and records each re-ask in evidence.
