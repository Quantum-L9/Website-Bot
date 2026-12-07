# L2 SCHEMA: `website-bot.presentation-spec/v1` (W2)

Campaign `wb-c11-sce-gdr-02`. Depends on L1. Start from L1's draft inventory, and freeze the schema only after L1 merges.

## Goal

Define the smallest Website-Bot-owned language that can express every `meaningful` record of the L1 closure. It must stay mechanically interpretable and contain no opaque code. This is the productive middle ground of roadmap doc 04 §9C: between "ten layouts" and "arbitrary code as a string".

## Deliverables

| Path | Content |
|---|---|
| `schemas/presentation-spec.schema.json` | JSON Schema 2020-12 for the spec body. Closed vocabularies for every enumerable aspect. Objects are closed where an unknown key would be a silent no-op. |
| `scripts/generate-presentation-envelope.ts` | Wraps a presentation spec as `l9.semantic-spec/v1`, the same shape and rules as [`GDR-E2`](../../../sce-gdr-01/GDR-E2.spec.md): content-addressed `revision`, derived provenance, `--check` byte-identical mode, refusal of invalid specs |
| `semantic/sce-gdr-02/presentation/quantumaipartners_com.v1.presentation.yaml` (+ envelope) | QAP-v1: Concept D's meaningful decisions expressed in the language |
| `tests/unit/c11-presentation-spec.test.ts` | Schema acceptance and rejection cases, envelope determinism, and the opaque-code refusals below |

## Design obligations

1. **Composition, not component choice.**
   - A route is described by what it must communicate and how it is arranged: regions, hierarchy, emphasis, rhythm, the relationship to content sections by `section_id`, and responsive intent.
   - A name that resolves to a fixed prewritten component is the ceiling this campaign removes. Name-to-component indirection must not reappear under another key.
2. **The visual language is a system.**
   - It covers type scale, spacing scale, colour roles, surfaces, graphic motifs and motion policy.
   - Values come from closed scales or validated tokens.
3. **No opaque code.**
   - The schema and a test reject markup, CSS, JavaScript, `url(`, `<`, `{` in free strings, and any field whose value would be pasted verbatim into output as code.
   - Free text is allowed only for copy-free labels from the OD-3 closed list.
4. **Content stays SEO-Bot's.** The spec references content by route and `section_id`. It never carries copy.
5. **The shell is out of reach.** No key can address head, canonical, robots, sitemap, schema.org, forms, CSP or analytics.
6. **Every L1 `meaningful` record maps** to a schema path, listed in `closure/coverage.yaml` with a test asserting full coverage. A record that cannot be expressed is reported as CTO-QUESTION with the smallest proposed primitive. It is never dropped.

## Acceptance

W2 holds when every point below holds and the auditor finds no `meaningful` record unexpressible:

- the schema validates QAP-v1;
- the coverage test passes;
- the opaque-code rejection tests fail on the unmodified negative fixtures;
- the envelope is byte-stable across two generations.

## Non-goals

Templates or realization (L3). LLM authoring of specs. Any `.github` admission.
