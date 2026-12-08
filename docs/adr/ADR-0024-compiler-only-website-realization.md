<!-- L9_META: layer=architecture, role=realization_authority_adr, status=accepted, version=1.0.0 -->
# ADR-0024: Compiler-Only Website Realization

## Status
**Accepted** (2026-12-08, operator). This ADR records the operator's ruling of
2026-12-08, Campaign 11 decision `D-02`
([`DECISIONS.yaml`](../campaigns/campaign-11-sce-gdr-02/DECISIONS.yaml)).
It does not re-decide that ruling, and its supersessions are not to be re-asked
because of a compiler limitation.

## Date
2026-12-08

## Authority
The operator's decision of 2026-12-08, recorded as Campaign 11 `D-02`. Its text:
"Compiler-only website realization, permanently. The semantic compiler is the sole
realization path for new websites. Direct LLM-to-Astro/HTML/CSS/JS generation
(Creative PR 2 mechanism, OD-5) is superseded, not paused, irrespective of whether
the initial presentation language proves sufficient."

The CTO recorded the mechanics in Campaign 11 `D-05` (compiler gaps), `D-10` (no
silent fallback), `D-11` (gap routing) and `D-13` (rollback and legacy assembly). This ADR cites them; it does not own them.

## Supersedes

Each item is superseded only to the extent stated. Historical text stays unchanged:
each superseded record carries an append-only notice that links here.

| Superseded | Extent | Record |
|---|---|---|
| ADR-0023 direct-generation provisions | The model-written per-route presentation body (Decision paragraph, "plus one **generated presentation body** per route … written by a model"), the site visual-language and per-route composition model calls (§6), and the generated body as the source of the sandboxed tree (§3 inputs, §4 "post-generation" points as applied to model output). | [ADR-0023](ADR-0023-generated-presentation-in-trusted-shell.md) |
| CREATIVE_REALIZATION_PLAN PR 2 mechanism | `src/presentation/prompt.ts`, `generate.ts`, `PresentationGenerationStage`, the visual-language call, and the per-route composition call with its cost table. | [`CREATIVE_REALIZATION_PLAN.md`](../campaigns/campaign-10/CREATIVE_REALIZATION_PLAN.md) §4 PR 2 |
| CREATIVE_REALIZATION_PLAN OD-5 | The `presentation-generation` stage between content authority and `site-assembler`. | same, §0 |
| CREATIVE_REALIZATION_PLAN OD-10 | Its only object is one recorded run of the PR 2 generator, so it cannot be exercised. The spend authority is **not** transferred to semantic authoring: any spend is a new operator decision (Campaign 11 `D-03`). | same, §0 |
| Campaign 11 `D-02` options A–C (2026-12-07) | Option A's "PR 2 resumes with that evidence" and option B's parallel build. Kept as unrewritten history in the decision ledger. | `DECISIONS.yaml` `D-02` |
| ADR-0007 Decisions 1, 3, 4 and 6, in part | Decision 1's SEO-Bot edits to the realized client source; Decisions 3 and 4's assembler-emitted, registry-driven route pages; Decision 6's `PostHogSnippetStage` write to the realized tree after assembly. These conflict with I01 and I03 ([invariants](../architecture/compiler-native-invariants.yaml)). The per-client publication target, materialized-source deploy, dir-per-route URL layout, client-neutral template and provisioning order are retained. | [ADR-0007](ADR-0007-per-client-factory-topology.md) |

## Decision

1. **The semantic compiler is the only realization path for new websites,
   permanently.** A new site is realized from Website-Bot-owned semantic specs,
   accepted SEO-Bot content and pinned templates, through the generic compiler.
2. **AI authors schema-constrained semantics, never site code.** A model may reason
   about intent, story, hierarchy, composition, responsive presentation, UX and
   conversion, and must emit them as a spec that validates against its schema. It
   never emits Astro, HTML, CSS or JavaScript for a customer site.
3. **A compiler limitation is a typed finding, never a workaround.** An
   expressiveness gap is fixed in the presentation vocabulary; a rendering gap in
   templates or qualified bindings; a generic compiler gap is a typed failure with a
   witness routed to the compiler owner (`D-05`, `D-11`). None of these reopens
   direct generation.
4. **Forbidden:** direct LLM-to-Astro/HTML/CSS/JS generation; a hand-written
   customer site; a second compiler or renderer framework; a catalogue of fixed page
   presets; a silent fallback to legacy assembly.
5. **No silent fallback** (`D-10`). A compiler-path build that fails is a typed
   failure, never a legacy-assembly success. Rollback restores accepted,
   digest-verified artifacts only and never regenerates; it never realizes a new
   website (`D-13`). Legacy assembly realizes no new commercial site, including
   while the compiler path is default-off. Each legacy assembly
   responsibility is classified retain, migrate, replace or retire (Campaign 11 L6),
   and retires only after parity, acceptance and rollback are independently shown.
   Deployed websites are preserved.

## Architectural invariants

The operator's ten compiler-native invariants, I01–I10, are the authoritative local
architecture: [`docs/architecture/compiler-native-invariants.yaml`](../architecture/compiler-native-invariants.yaml).
It quotes them unchanged with the source's sha256 and maps each to its owner,
enforcement, positive and negative witnesses and independent acceptance evidence.
An invariant is closed only when every field is filled and independently confirmed
against a real execution (`D-15`); Campaign 11 L7 fills the enforcement and witness
fields.

## Retained obligations

The ruling supersedes a mechanism, not the obligations that mechanism was built to
meet. Each of these stays in force, owned where it is owned today:

| Obligation | Source | Applies now to |
|---|---|---|
| **Trusted shell**: head, canonical, robots, sitemap, JSON-LD, navigation, logo bytes, contact facts, CTA destinations, functional primitives, accessibility floor | ADR-0023 §1 | Every realized site. Presentation semantics cannot address shell obligations. |
| **Sandbox**: network none, read-only inputs, uid 65534, cap-drop, limits, symlink-refusing copy-out, pre- and post-validators | ADR-0023 §3, PR 1 (`src/build-sandbox/`) | Any build of untrusted or compiled presentation source |
| **CSP**: static policy, no inline executable code, no origin added by presentation | ADR-0023 §1, OD-4 | Every realized site |
| **Content authority**: accepted SEO-Bot content verbatim; presentation never writes copy, claims, FAQs, headings, alt text or labels; closed interface-label list (OD-3) | ADR-0023 §2, ADR-0002, ADR-0018 | Every realized site |
| **Economics**: capability routing, spend ledger admission, recorded-provider replay, per-build caps; no spend without operator authority | ADR-0003, ADR-0020, plan OD-9, Campaign 11 `D-03` | Semantic authoring calls (Campaign 11 L8) |
| **Acceptance**: axe WCAG 2.2 A/AA (OD-7), discoverability gate (contract ≥1.1.0), rendered-site validation, LLM judges (ADR-0021), operator-ratified distinctness thresholds (OD-8) | ADR-0023 §4 E5–E8, plan PR 3, ADR-0002 | Every realized site |
| **Declared, reported presentation source**: never a fallback (OD-2) | ADR-0023 §5 | Evidence records; new-site realization in registry mode is classified under `D-10` by L6 |

## Consequences

- **Positive:**
  - One realization authority. Creative capability grows by extending semantics,
    templates or the generic compiler, and is reusable across clients and bots.
  - The security, shell and acceptance work already built (PR 1) keeps its value.
- **Negative:**
  - Creative range is bounded by the presentation vocabulary until it grows; Concept
    D may not be fully expressible at first (Campaign 11 W1 measures this).
  - Legacy assembly must be classified and retired with evidence, not switched off.
- **Not decided here:** the presentation schema (Campaign 11 L2), the compiler
  integration seam and default selection (L6), the enforcement tests (L7) and
  semantic authoring (L8).

## Census

The census of records that authorized or depend on direct generation or legacy
assembly, with each record's disposition, is
[`legacy-realization-census.yaml`](../campaigns/campaign-11-sce-gdr-02/census/legacy-realization-census.yaml).
`tests/unit/c11-supersession.test.ts` fails if this ADR, a supersession notice or
the AGENTS.md lock is removed.
