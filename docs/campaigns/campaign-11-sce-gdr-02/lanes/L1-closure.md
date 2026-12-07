# L1 CLOSURE: the semantic closure of Concept D (W1)

Campaign `wb-c11-sce-gdr-02`. Docs, fixture and test only. Base: Website-Bot `main` at lane start (pack base `7380d98`).

## Goal

Recover every presentation decision in Concept D, the hand-built site live on QAP, and classify it. This is roadmap doc 04 §10 steps 01–02. The output is the input of L2: the list of what the presentation language must express, and nothing more.

## Inputs (read-only, pin each by sha256 in the inventory)

| Input | Where |
|---|---|
| Concept D full source | Website-Bot #399 head `2363ed480510ca1ac17ae6fd3de33dda37734600`, `docs/campaigns/campaign-10/evidence-source.tar.gz`, subtree `campaign-10/concepts/D/` (sha256 `f8289cbc48c59277a24bed2845c830ed3dfbc6676e6675ad17efb60919158ed0`) |
| Concept D brief, critique and morning packet | same head: `CONCEPT_D.md`, `CONCEPT_D_BRIEF.md`, `INDEPENDENT_CRITIQUE_D.md`, `MORNING_PACKET_CONCEPT_D.md` |
| Vendored HTML on main | `tests/fixtures/discoverability/concept-d/site-pre-patch.tar.gz` |
| QAP DomainSpec and content | `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, `fixtures/replay-qap/seo-bot/04-structured-content.json` |
| Current realization | `templates/sce-gdr-01/**`, `realized/sce-gdr-01/quantumaipartners_com/**` |

## Deliverables

| Path | Content |
|---|---|
| `docs/campaigns/campaign-11-sce-gdr-02/closure/concept-d-closure.yaml` | One record per decision: `id`, `route` or `site`, `aspect` (composition, hierarchy, rhythm/spacing, typography, colour, imagery/graphic, motion/interaction, responsive behaviour, navigation, conversion placement), `evidence` (file + selector or line), `class` (`meaningful` / `incidental` / `shell` / `unresolved`), `reason`, `owner` for unresolved |
| `docs/campaigns/campaign-11-sce-gdr-02/closure/concept-d-closure.md` | Human summary: counts per class and aspect, the candidate primitives L2 needs, what SCE-GDR-01's templates already express, what nothing expresses |
| `tests/unit/c11-concept-d-closure.test.ts` | Asserts the YAML parses, every record has the required fields, every `evidence` path exists in the pinned source (vendored or digest-checked), and the input digests equal the pins |

## Rules

- `shell` marks decisions owned by the trusted shell (head, canonical, schema, robots, forms, CSP, analytics). They are inventoried, not expressed as presentation (ADR-0023).
- `incidental` needs a reason, such as "a hand-tuned pixel value whose intent is captured by spacing-scale step X".
- **Unknown is never defaulted.** If the source tarball lacks styles or scripts, record that as an `unresolved` input gap and report CTO-QUESTION. Do not reconstruct the styles from screenshots.
- No new dependency. Extract the tarball into a scratch directory, never into the repository.

## Acceptance

W1 holds when the auditor finds no Concept D presentation decision that is missing from the inventory. The auditor samples every route on desktop and mobile against the source. The test must pass in `Analyze (central Core)`.

## Non-goals

Designing the schema (L2). Changing any realized or template file.
