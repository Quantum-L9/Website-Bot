# L3 REALIZE: compile QAP from presentation semantics (W3, W8)

Campaign `wb-c11-sce-gdr-02`. Depends on L2 merged.

## Goal

Realize QAP through the compiler's existing generic `compile` path (templated-text target, opaque-asset passthrough; compiler #123) from three pinned semantic inputs:

- the DomainSpec envelope;
- the SEO-Bot content package;
- the QAP-v1 presentation envelope.

The templates become an **interpreter of presentation semantics**, not a fixed layout.

## Deliverables

| Path | Content |
|---|---|
| `templates/sce-gdr-02/**` | Astro project templates. One shell layout owns every trusted obligation. Body renderers are driven only by the presentation spec and the content. They contain no client name, route path, palette or copy. |
| `semantic/sce-gdr-02/compilation-profile.yaml` | `website-bot.compilation/sce-gdr-02-site@1`, pinned by sha256 |
| `semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml` | Every input pinned, using the same pattern as `semantic/sce-gdr-01/` |
| `realized/sce-gdr-02/quantumaipartners_com.v1/**` + `.compile-result.yaml` | Compiler output from a clean output root, never edited by hand (same regeneration recipe as [`GDR-E4`](../../../sce-gdr-01/GDR-E4.spec.md)) |
| `tests/unit/c11-realize.test.ts` | Pins re-checked against files; realized tree equals a fresh compile (W8); no forbidden literals in templates (client ids, route paths and hex colours from any spec); every content section is rendered |

## Rules

- **Compiler source is not edited, vendored or forked** (`D-05`).
  - When the compiler refuses, commit the typed failure as `docs/campaigns/campaign-11-sce-gdr-02/findings/<id>.md`, with the pass, the `typed_failure` and a reproduction.
  - Then report CTO-BLOCKER and continue with what does not depend on it.
  - Known limit to test first: `$select` has no per-route filter on nested collections (GDR-E4). Selection inside the template, as GDR-E4 does, is acceptable. Encoding presentation logic as code strings in values is not.
- `realized/sce-gdr-01/**` stays byte-identical. SCE-GDR-01 is a closed witness.
- Run Website-Bot's own build on a copy outside `realized/`: `npm install && npm run check && npm run build`. `node_modules` and `dist` never land in the repository.
- Add the Sonar CPD exclusion for `realized/**` only if it is not already global (it is, as of #412). Check this; do not assume it.

## Acceptance

W3 holds when:

- the compile exits 0;
- the build reports one page per route;
- the auditor's browser check shows every content section and the Concept D composition intent from the L1 records the spec expresses.

W8 holds when two clean-root compiles are byte-identical and the result names every input digest.

## Non-goals

A second presentation or client (L4). Pipeline wiring. Deploy.
