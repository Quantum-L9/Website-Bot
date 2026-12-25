<!-- L9_META: layer=architecture, role=run_authored_presentation_adr, status=accepted, version=1.0.0 -->
# ADR-0027: A Run Authors Its Presentation From Its Own Content, With One Correction

## Status
**Accepted** (2026-12-24, operator: approval of the WB-CREATIVE-INTELLIGENCE-01 plan). Extends
[ADR-0024](ADR-0024-compiler-only-website-realization.md) and clarifies clause 5 of
[ADR-0020](ADR-0020-direct-deepseek-llm-provider.md). It supersedes neither.

## Date
2026-12-24

## Context
An authored presentation could only be selected before a run had its content, so the author knew
section ids and nothing about the business, its copy or its pictures. Image planning read the
committed presentation while the compiler realized the authored one. A reply that broke one schema
rule ended a build that had already paid for its content.

## Decision
1. **Order.** When a build selects authoring, the presentation is authored after the run accepts its
   content and before it plans a picture (`presentation-authoring` stage). Image planning, typefaces
   and the compile request all read that one spec. Off by default.
2. **Input.** The author receives a creative brief compiled from the run's own evidence. What is not
   known is listed as unknown, and a palette merely observed at a competitor is never passed as the
   brand's.
3. **Pictures.** A spec is admitted only if the run's own image plan has a source for every picture it
   places.
4. **One correction.** A reply refused for its identity, its schema or its content references goes
   back to the author once, with the validator's errors. It is a new, bounded request with new input,
   admitted by the same gates and charged to the same budget. It is not the automatic retry ADR-0020
   forbids: a provider error, a cut-off reply, a malformed reply and a reply carrying code are never
   sent again, and no second correction is made. (Amended by ADR-0028: two corrections at most.)
5. **Replay.** The accepted spec is kept with the build's evidence, beside a digest of each thing it
   was authored from. A resume admits it again and calls no provider.

## Consequences
- The model still authors only `website-bot.presentation-spec/v1`; the compiler still writes every
  file (ADR-0024).
- An authoring stage costs at most two calls (three since ADR-0028).
- A client whose brief changes on a resume keeps its design while that design still fits the run.
