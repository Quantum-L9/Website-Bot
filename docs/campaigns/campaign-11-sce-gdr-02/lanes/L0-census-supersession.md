# L0 CENSUS: legacy-realization census and supersession record

Campaign `wb-c11-sce-gdr-02`. No dependencies. Records the operator ruling of 2026-12-08 (`D-02`).

## Goal

Make compiler-only realization the binding, discoverable law of Website-Bot, without rewriting history.

## Deliverables

| Path | Content |
|---|---|
| `docs/campaigns/campaign-11-sce-gdr-02/census/legacy-realization-census.yaml` | Bounded census of every active ADR, contract, agent instruction, campaign plan, pipeline definition, prompt and test that authorizes or depends on direct code generation or legacy assembly. Each record names its path, line range, sha256, what it authorizes, and its disposition: `superseded`, `retained_obligation` or `unaffected`. State the search terms and roots used, so the census is reproducible. |
| `docs/adr/ADR-0024-compiler-only-website-realization.md` | New accepted ADR, authority: the operator decision of 2026-12-08. Supersedes ADR-0023's direct-generation provisions, CREATIVE_REALIZATION_PLAN PR 2's mechanism, OD-5 and Campaign 11 D-02. Lists retained obligations explicitly: trusted shell, sandbox, CSP, content authority, economics/spend ledger, acceptance (axe, discoverability, judges). Rollback restores accepted releases only. No silent fallback. |
| `docs/adr/ADR-0023-…md`, `CREATIVE_REALIZATION_PLAN.md` | **Append-only** supersession notice at the top of the status section, linking to ADR-0024. Body text stays unchanged. |
| `docs/adr/README.md` | Index row for ADR-0024. |
| `AGENTS.md` | **Append-only** lines under Locked Decisions: "Website realization: semantic compiler only (ADR-0024). AI authors schema-constrained semantics, never site Astro/HTML/CSS/JS." Also a Forbidden Changes line forbidding direct site-code generation, hand-written customer sites, a second compiler or renderer framework, fixed-preset catalogues, and silent legacy fallback. |
| `docs/architecture/compiler-native-invariants.yaml` | Authoritative local architecture (added 2026-12-08). It holds the operator's ten invariants from `docs/campaigns/campaign-11-sce-gdr-02/COMPILER_NATIVE_INVARIANTS.md`, quoted unchanged with that source's sha256. Each invariant carries its owner, enforcement, positive witness, negative witness and independent acceptance evidence. The enforcement columns are filled jointly with L7 (L7 lands its rows against L0's file). ADR-0024 and the AGENTS.md lock cite this file. |
| `tests/unit/c11-supersession.test.ts` | Asserts that ADR-0024 exists and is accepted, that ADR-0023 and the plan carry the notice, that AGENTS.md carries the lock, and that every census `superseded` record's file links ADR-0024. |

## Rules

- Never delete or reword a historical decision. Supersede it with forward and backward links.
- Prompts and code are only inventoried here. Their behaviour changes belong to L6, L7 and L8.
- Run `scripts/validate-l9-boundaries.mjs` (`npm run alignment:boundaries`) and the ADR index checks if they exist. A failure is evidence.

## Acceptance

A closure test fails when any of I01–I10 lacks a row, or when a row's quoted text differs from the operator source. The census is reproducible by the auditor from its stated search terms, and no active authorizing record is left without a disposition. The test passes.
