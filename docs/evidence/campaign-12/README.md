# Campaign 12: the improvement loop on the compiler-native build

Campaign 12 put Website-Bot's existing learning-plane loop (`src/campaigns/runner.ts`) on the compiler-native QAP build. Each candidate is a bounded change to the semantic presentation spec. The pinned Semantic Compiler (0.23.0, `d3b87e5`) realizes it, Chromium renders it, and the loop measures it, promotes it or rejects it. No AI-authored Astro, HTML, CSS or JS, and no post-compile edit. Spend: $0 (recorded replay; operator decision).

## Capabilities

| Capability | Before (main `8b9df03`) | After (this branch) |
|---|---|---|
| Campaign builds a real candidate | No: `buildIncrementally` returned a fake ref | Yes: the compiler realizes each candidate from its mutated presentation spec (`src/campaigns/compiler-pipeline.ts`) |
| Campaign measures the rendered site | No: hand-written `quality-delta.json` | Yes: Chromium layout probe over 5 routes × 2 viewports, mapped to the 24 quality dimensions (`src/validation/rendered-layout/`, `src/campaigns/site-quality-dimensions.ts`) |
| Earliest-failure locator | Hardcoded | From the measured findings (route, selector, viewport) |
| Mutation proposals | None on the compiler path | Deterministic finding → catalog mutation table, PRESENTATION layer (`src/campaigns/presentation-mutations.ts`). The TEMPLATE layer is declared as an invalidation frontier but has no catalog entry: a TEMPLATE finding is reported, not attempted |
| Regression rejection | Counts only | Count, then measured overrun (±8 px materiality) |
| Learning events | `before`/`after` hardcoded | Measured statuses and verdicts |
| Cross-campaign learning | Per campaign only | `--learn-from`: measured, catalog-bound, tenant-free learnings cross over; every decision is recorded (`src/campaigns/learning-transfer.ts`) |
| Compiler receipt verdict | A succeeded compile with a non-pass receipt was accepted | Refused (`COMPILER_REALIZATION_FAILED`) |

## Quality, QAP v1, C0 → C6

| Check | C0 | C6 |
|---|---|---|
| Mobile nav labels truncated | 5 (499 px overrun) | 0 |
| Excess vertical gaps | 26 (4439 px over the limit) | 6 (266 px) |
| Body font not shipped | 26 | 26 (TEMPLATE layer; blocked) |

Details: [`20261217-autonomy-episode/outcome.md`](20261217-autonomy-episode/outcome.md).

## Witnesses

| Witness | Record | Result |
|---|---|---|
| Autonomous improvement | [autonomy episode](20261217-autonomy-episode/outcome.md) | 8 candidates, 4 promoted, 3 rejected, no human input, 289 s |
| Inferior candidate rejected | [inferior candidate](20261217-inferior-candidate/outcome.md) | `rhythm-step-up` rejected: nav hard gate failed, spacing regressed (4439 → 4591 px) |
| Interruption and resume | [interrupt-resume](20261217-interrupt-resume/outcome.md) | SIGKILL during the C3 build; the resume reused C0 to C2 and rebuilt only C3 |
| Transfer, different spec | [v2 transfer](20261217-v2-transfer/outcome.md), [control](20261217-v2-control/outcome.md) | 7 of 7 learnings admitted, no leakage; **no measured benefit** over the control |
| Transfer, different client | none | **BLOCKED**: L4-G1, below |

## Ledger

- **Human interventions:** 2 operator answers at the start (spend and regeneration policy), plan approval, and 1 deliberate kill for the resume witness. None inside any loop run.
- **Spend:** $0. No live provider or LLM judge ran.
- **Wall time:** 68–289 s per run, listed in each record.

## Defects fixed

Found by running the loop:

- `649df6da`: a challenger that beat an already-improved champion was rejected, because the verdicts against the baseline saturate.
- `93763500`: the probe reported text inside closed `<details>`.
- `2aa77b83`: inferior candidates were invisible to a count-only comparison, and learning events recorded assumed outcomes.
- `5de26f8f`: a first challenger that changed nothing was promoted. The first v2 transfer run found it.

Found in review or in tests:

- `c7735abf`: a succeeded compile whose receipt verdict was not `pass` was accepted.
- `4af4639f`: a test fake lacked the receipt verdict that a real compiler emits.
- `590e47d0`: the enforcement test hardcoded the client count (L4-G5).

## Reusable intelligence

- `gutter-step-down` reduced gap overrun on both QAP specs (v1: 1643 → 363 → 266 px; v2: 464 → 376 px).
- `rhythm-step-down` helps only where sections inherit the default rhythm. On v2 it moved nothing, and the loop rejected it. A learning keyed by mutation and dimension alone overstates how general it is. Next step: key learnings on the field the change actually reached.
- A `REJECTED` event for "no gain over champion" is champion-relative, not evidence against the mutation. The loop therefore uses only confirmed learnings to order proposals; rejected ones are recorded and change no proposal.

## Blockers

| Item | Exact blocker |
|---|---|
| Cross-client transfer (Replay Plumbing) | L4-G1: `schemas/presentation-spec.schema.json` refuses hyphenated `client_id`. Fixing it changes a schema digest pinned through committed compiler evidence (QAP envelopes, request pins, 0.19.0-qualified compile results, W6 and CI-attested M1 evidence). Local regeneration was refused by the session's permission system. Needs authorized regeneration through the producers, M1 via the `regen-m1-evidence` workflow. See [`L4-realization-gaps.md`](../../campaigns/campaign-11-sce-gdr-02/findings/L4-realization-gaps.md) |
| Supplemental Insurance Pros | Its compile request (sce-gdr-01) has no presentation-spec input, so no presentation learning applies |
| D3 fonts (the remaining failure on every run) | A TEMPLATE change under `templates/sce-gdr-02/`. It needs the same committed-evidence regeneration |
| Live blind judge, $10 fresh build | Operator spend decision: founder packet |
| Merge, deploy | Not granted |

## Next opportunities

1. Authorize the L4-G1 and D3 regeneration through the producers. That unblocks W5, the cross-client transfer and the font fix in one evidence round.
2. Record the field a mutation actually changed in each learning event, so transfer can tell "helped" from "did nothing here".
3. `c11:evidence` prints a biome "No files were processed" warning on every campaign candidate, because `.l9/` is outside biome's includes. The JSON is left unformatted. It is harmless, but it is noise in every log.
