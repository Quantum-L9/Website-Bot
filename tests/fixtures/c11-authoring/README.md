# Campaign 11 L8 authoring replay fixtures

Each `*.response.json` is a DeepSeek Chat Completions reply in the provider's real
response shape (`id`, `model`, `choices[].finish_reason`, `choices[].message.content`,
`usage`). The tests replay them through `createWebsiteFactoryLLM`'s `transport` seam,
so the real client and the real `DesignIntelligenceStage` code run with no network
and no spend (D-03).

**Provenance: constructed, not captured.** No paid call was made. The message
content of `valid.response.json` is the QAP-v1 presentation spec
(`semantic/sce-gdr-02/presentation/quantumaipartners_com.v1.presentation.yaml`, L2)
with `spec_id` set to `quantumaipartners_com.authored-replay`. It is a hand-authored
spec in a model reply's shape, never presented as model output. Token counts are
illustrative.

| Fixture | Built from the valid content by | Expected failure class |
|---|---|---|
| `valid.response.json` | none | admitted |
| `revision.response.json` | `spec_id` `…authored-replay-r1`; `/how-it-works` first section `measure: narrow` | admitted (revision) |
| `malformed.response.json` | prose and a fenced block around the JSON | `malformed` |
| `opaque-code.response.json` | a `</style><script>` fragment in the display font role | `opaque_code` |
| `schema-violation.response.json` | an arrangement layout outside the closed vocabulary | `schema_violation` |
| `truncated.response.json` | the first 5000 characters, `finish_reason: length` | `truncated` |
| `identity-mismatch.response.json` | a different DomainSpec revision | `identity_mismatch` |
| `prototype-key.response.json` | an own top-level `__proto__` key (audit L8-P1) | `schema_violation` |
| `nested-prototype-key.response.json` | own `constructor` and `prototype` keys inside `visual_system` | `schema_violation` |
| `unknown-content.response.json` | a `/contact` section reference absent from the content package | `unknown_content_reference` |
