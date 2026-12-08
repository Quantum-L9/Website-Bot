# M5-PLAN: retirement plan for every superseded legacy entry point

Campaign `wb-c11-sce-gdr-02`, sub-campaign M5 (legacy retirement), record `wb-c11-sce-gdr-02-m5`.
Brief-SHA256: 96e08d27b8be10a87d8ca34c2ce24e0e0058c5997583627f175b9a8d1bac22cb

## Goal

Milestone M5 ([README](../README.md) §9): superseded legacy entry points are removed only after parity, acceptance and rollback are independently shown (I10, E13, `D-10`). This lane produces the machine-checked plan for that removal. It deletes nothing and changes no code.

## Deliverables

| Path                                                                                                 | What it is                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`retirement/m5-retirement-plan.yaml`](../retirement/m5-retirement-plan.yaml)                        | One entry per legacy entry point: its responsibilities classified retain / migrate / replace / retire (`D-10`), the compiler-path owner of each surviving responsibility, the parity, acceptance and rollback evidence each retirement requires, and its blockers |
| [`tests/unit/c11-m5-retirement-plan.test.ts`](../../../../tests/unit/c11-m5-retirement-plan.test.ts) | Checks the plan against the census and the L6 inventory, with negative cases on altered copies                                                                                                                                                                    |

## Scope

- Every [census](../census/legacy-realization-census.yaml) record of class `code`, `pipeline_definition` or `test` (17 records) has a plan entry.
- Named by the brief beyond those classes: the two F02 scripts ([C11-L7-F02](../enforcement/findings/C11-L7-F02.md)), `DEPLOYMENT.md`'s deploy identity (C11-L0-046) and the F04 legacy page-source grant ([C11-L7-F04](../enforcement/findings/C11-L7-F04.md), `D-22`).
- `build-sandbox/image/Dockerfile` (C11-L0-023) is a protected file: inventoried only, disposition retain.
- The `SiteAssemblerStage` entry carries all 26 rows of [`integration/legacy-responsibilities.yaml`](../integration/legacy-responsibilities.yaml) with the L6 classification unchanged; the test fails if a row is dropped or reclassified.

## Evidence rules

- Every entry that retires anything (entry disposition `retire`, or any responsibility `retire`) carries at least one parity, one acceptance and one rollback requirement.
- A requirement names a test file and title, or an auditor check and the record it lands in. Prose alone fails the test.
- `EXISTS` requirements must resolve to a file on main that contains the title. `NOT_BUILT` requirements name the lane that builds them, and cite that lane's real files and titles (CTO ANSWER [M5-A3]): `M5-WIT` builds `tests/unit/c11-m5-parity-witness.test.ts` and `tests/unit/c11-m5-rollback-witness.test.ts` (#447, spec `lanes/M5-WIT-parity-rollback.md`), and `M5-F02A` builds `tests/unit/c11-f02-assertion-move.test.ts` (#446). `witness_status` copies that lane's own status for the witness: RUN, TODO(gap) or WAITS_ON. Each cited title was checked verbatim against those PR heads before publishing.
- Acceptance is always an auditor check. Its evidence is the auditor's AUDIT PASS comment on the retirement PR at its live head (`audit_verdict.py`), never a file. An acceptance requirement may be marked `EXISTS` only with `verdict_ref` naming that comment.
- No rollback requirement invokes the legacy assembler (`invokes_legacy_assembler: false`; E10, `D-13`). Rollback restores an accepted, digest-verified release.

## Blockers

Declared once in the plan and referenced per entry: `#439` (M2, `D-23`), M4 (operator default flip), C11-L7-F02, C11-L7-F07, C11-L7-F04, G-04, `#442` (stage-version manifest and `src/stages`), `#440` (W4/W5), and W3/W4/W6/W7.

## Decisions recorded in this lane

- Entry disposition names the fate of the legacy part the entry describes, not the whole file. For example `FactoryExecutionPlan` is `retire` for its site-assembler planning while its stage topology is retained.
- The generated-body validators (`prevalidate.ts`, `generated-css.ts`, `presentationBoundary` in `postvalidate.ts`) serve only a `src/generated` body. They retire. Their obligations migrate to the closed presentation-spec schema and the E4/E12 witnesses. `postvalidateDist` is retained.
- `SiteBuildStage` keeps its sandboxed build, dependency parity and compiled-presentation evidence. Its `presentation.mode` and generated-body branch retires.
- The `Repo.mk` line sits in `repo-test-fast` directly after the on-accent disclosure line, as its own hunk: the L7-line slot of [M5-A3] is taken by #447 (M5-WIT), and this slot is disjoint from #444, #446 and #447 (merge-tree probed).

## Non-goals

This lane does not build witnesses (M5-WIT does), delete anything, or edit the census, `SHA256SUMS` or `MANIFEST.json`. It adds one line to `Repo.mk` and nothing else there.
