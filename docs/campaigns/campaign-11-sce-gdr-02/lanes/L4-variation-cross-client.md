# L4 VARY: semantic variation and cross-client reuse (W4, W5)

Campaign `wb-c11-sce-gdr-02`. Depends on L3 merged. It is the decisive lane: without W4 and W5, the campaign could merely reproduce QAP in a complicated way (roadmap doc 04 §10).

## Goal

Two proofs, both with **zero byte change** to `templates/sce-gdr-02/**`, the compilation profile, and compiler source.

1. **W4, variation.**
   - Author `quantumaipartners_com.v2.presentation.yaml`: the same business meaning, the same DomainSpec and content digests, and a materially different presentation hypothesis.
   - Example hypothesis: roadmap 01 §4 Challenger A, "editorial design and visual storytelling".
   - Compile it to `realized/sce-gdr-02/quantumaipartners_com.v2/`.
2. **W5, cross-client.**
   - Compile Replay Plumbing Co (`fixtures/replay/replay-spec.yaml`), with its own presentation spec and the content package `tests/quality/replay-overlay/seo-bot/05-structured-content.json`, to `realized/sce-gdr-02/<client_id>/`.
   - Envelope the spec with the GDR-E2 generator. Do not edit the source spec.

## Deliverables

- The two presentation specs plus envelopes, the compile requests, and the realized trees with their results.
- `docs/campaigns/campaign-11-sce-gdr-02/findings/W5-content-provenance.md`: what produced the replay overlay package, recorded as found (producer, seal, digest), with FACT and INFERENCE kept separate. If the package cannot stand as a pinned semantic input, apply `D-07`: fall back to `supplementalinsurancepros_com`, record the reason, and report CTO-STATUS.
- `tests/unit/c11-variation.test.ts`:
  - template and profile digests are identical across all three compile requests;
  - the content and DomainSpec digests are identical between QAP v1 and v2;
  - the presentation digests differ;
  - each realized tree equals a fresh compile.
- `docs/campaigns/campaign-11-sce-gdr-02/evidence/variation-diagnostics.json`, diagnostics only (`D-08`): DOM-structure distance and per-route region counts between v1 and v2.

## Rules

- When the presentation language cannot express v2 or the plumbing site, do not touch the templates. Report CTO-QUESTION with the missing primitive. A language extension goes back through L2's schema and coverage rules, as a new L2 PR.
- No hypothesis may change copy, claims, facts or the logo.

## Acceptance

- **W4** holds when the digest test passes and the auditor judges the v1 and v2 renders materially different in composition, not only in colour or font.
- **W5** holds when the plumbing site compiles and builds, every content section renders, and the auditor finds no QAP residue (copy, palette, motif) in it.
