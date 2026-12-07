# Campaign 11 (SCE-GDR-02): website presentation semantics through the semantic compiler

**Status:** CTO pack, compiled 2026-12-07. Docs only. No code, paid call, deploy or merge is authorized by this file. Launch waits on the operator decision in [`DECISIONS.yaml`](DECISIONS.yaml) `D-02`.

| Field | Value |
|---|---|
| Campaign id | `wb-c11-sce-gdr-02` |
| Owner | CTO (`/lcto`), session `session_013kCcgPZVUuZAK3LKqtTMxQ` |
| Write repository | `Quantum-L9/Website-Bot` |
| Read-only repositories | `Quantum-L9/l9-semantic-compiler-engine`, `Quantum-L9/SEO-Bot`, `Quantum-L9/.github`, `Quantum-L9/Cursor-Governance` |
| Base revisions | Website-Bot `main` `7380d985b52d80e77a3ccb3ee0b66249ec1d6f39`; compiler `main` `09d1c372f03850d60443cec2c6399961e904d81f` (v0.19.0; GDR-E4 realized at `064cbf9e79e5fb0f6759abe520441228d7a184af`) |
| Machine form | [`CAMPAIGN.yaml`](CAMPAIGN.yaml), decision ledger [`DECISIONS.yaml`](DECISIONS.yaml), lane specs under [`lanes/`](lanes/), digests in [`SHA256SUMS`](SHA256SUMS) and [`MANIFEST.json`](MANIFEST.json) |

## 1. Why this campaign is next

**Sources read** (each pinned in `CAMPAIGN.yaml` `sources`):

- the five-part Website-Bot roadmap in Cursor-Governance PR #1518 (head `574659cd`), `docs/roadmap/website-bot/01`–`05`;
- this repository's Campaign 10 [`UPSTREAM_GAPS.md`](../campaign-10/UPSTREAM_GAPS.md) and [`CREATIVE_REALIZATION_PLAN.md`](../campaign-10/CREATIVE_REALIZATION_PLAN.md);
- [ADR-0023](../../adr/ADR-0023-generated-presentation-in-trusted-shell.md);
- the SCE-GDR-01 lane specs in [`docs/sce-gdr-01/`](../../sce-gdr-01/);
- the compiler's `docs/campaigns/sce-gdr-01/SCE-GDR-01-W1.spec.md`.

The other open Cursor-Governance PRs (#1522, #1552, #1553, #1558–#1560, #1563, #1565, #1566) hold no Website-Bot campaign or roadmap material. Their file lists and bodies were checked.

**What is already true** (FACT):

1. **Commercial delivery is achieved, but autonomous production is not.**
   - QAP is live.
   - The live site is Concept D, which was built by hand and patched after the build (UPSTREAM_GAPS §0).
2. **The factory's creative ceiling is structural.**
   - Layout comes from 14 fixed Astro sections plus 2 variants.
   - The only design call returns colours and fonts (UPSTREAM_GAPS §C).
3. **SCE-GDR-01 closed on 2026-12-06.**
   - The compiler realizes the QAP DomainSpec and a second client into Astro projects: #408, #409 and #413, closing receipt on compiler #121.
   - The compiler core contains no Website-Bot logic.
4. **SCE-GDR-01 moved the ceiling but did not remove it.**
   - [`templates/sce-gdr-01/src/components/Sections.astro.template`](../../../templates/sce-gdr-01/src/components/Sections.astro.template) renders every section identically: heading, blocks, CTA.
   - The compiled site is a fixed layout filled with content. It is the same 14-component limit, now located in templates.
5. **Creative PR 2 is accepted but not built** (CREATIVE_REALIZATION_PLAN OD-5).
   - It adds a direct LLM-to-Astro `PresentationGenerationStage`.
   - Roadmap docs 03–05 recommend reassessing that mechanism against compiler-driven realization *before* building it.

**Options ranked by strategic value** (`l9.projection/strategic-value@1`, loaded in CTO mode):

| Option | What it buys | Why not first |
|---|---|---|
| **A. SCE-GDR-02 presentation semantics (chosen)** | Removes the creative ceiling at its root: website meaning becomes compilable. Proves compiler generality on a non-L9 artifact class. Decides Creative PR 2's mechanism with evidence instead of opinion. The capability carries over to Advertising-Bot and Social-Media-Bot (roadmap 04 §11, 05 §5). | — |
| B. Campaign 10 closeout (#406 sandbox, #407 fundamentals, §G fresh-spec acceptance) | Production correctness for the existing factory | High value but incremental: a correct factory that still produces fixed-layout sites. Its owners already exist; it continues in parallel and does not conflict (`D-06`). |
| C. Creative PR 2 as planned | Original markup soonest | Risks investing in the production model the roadmap aims to replace (roadmap 05 §7). Single-pass generation is not engineering (roadmap 03 §4). Blocked on the `D-02` reassessment. |
| D. SEO-Bot hosting and observation | Starts the evidence clock (roadmap 01 §3) | A different repository and an operator infrastructure decision (C1/VPS); outside this pack's write set |

**Recommendation confidence: 80%.** The residual risk is roadmap 04 §9C: the presentation language may prove too weak to express Concept D. If so, W1 and W3 localize that failure cheaply, without any paid call, and Creative PR 2 resumes with the evidence (`D-02` option B).

## 2. Objective

> Express a website's **presentation** as Website-Bot-owned semantics. Realize it through the unchanged generic compiler path. Prove that changing those semantics, and not templates or compiler code, yields materially different, fundamentals-clean sites for one client and for a dissimilar client.

This is the first architectural experiment in roadmap doc 04 §10, steps 01, 02 and 04. SCE-GDR-01 already discharged steps 03 and 05 for content-only realization.

## 3. Witnesses (campaign acceptance)

Every witness is automated or auditor-run, and is read from committed evidence. Any FAIL or NOT_RUN keeps the campaign open.

| W | Witness | Discriminating proof |
|---|---|---|
| W1 | **Semantic closure of Concept D** | Every presentation decision in Concept D is classified in a committed inventory as one of: meaningful (expressed), incidental (dropped, with a reason), or unresolved (typed gap with an owner). Nothing is silently omitted. |
| W2 | **Presentation spec v1** | `website-bot.presentation-spec/v1` has a JSON Schema and a generator or validator. It is enveloped as `l9.semantic-spec/v1` and pinned into compile requests by sha256. It carries no opaque code (no markup, CSS or JS strings). A test rejects a spec that embeds them. |
| W3 | **Realization** | QAP is compiled from (DomainSpec envelope, SEO-Bot content package, presentation spec) with templates under `templates/sce-gdr-02/`. Compiler source is unchanged. A generic compiler gap is a typed failure routed to the compiler owner, never a workaround. |
| W4 | **Semantic variation** | A second QAP presentation spec, with the same DomainSpec and content digests, yields a materially different site. **The template and compiler bytes are identical** between the two compilations (test asserts digests). Difference is measured and recorded as a diagnostic, not as a quality gate. |
| W5 | **Cross-client reuse** | Replay Plumbing Co (`fixtures/replay/replay-spec.yaml`, local-trades B2C, with the committed content package `tests/quality/replay-overlay/seo-bot/05-structured-content.json`) compiles through the same templates with its own presentation spec. The content's provenance is recorded as found; the fallback is `D-07`. No client-specific template, branch or constant is allowed. |
| W6 | **Fundamentals non-regression** | All realized sites pass the existing discoverability gate (contract ≥1.1.0, directory mode), rendered-site validation and an axe WCAG 2.2 A/AA run (OD-7). Trusted-shell obligations (head, canonical, robots, sitemap, schema, forms, CSP) are owned by the shell and **cannot be addressed by presentation semantics** (ADR-0023 principle). |
| W7 | **Comparative evidence** | Per route, desktop and mobile: screenshots, lab LCP and CLS, and axe results for Concept D, QAP-v1 and QAP-variant. These are labelled lab evidence, never field data. An independent auditor gives a written comparative judgment. No numeric distinctness threshold decides pass (roadmap 01 §2). |
| W8 | **Determinism and provenance** | Recompiling from a clean output root is byte-identical. Every result records template, profile, spec and content digests. |

## 4. Lanes

| Lane | Spec | Depends on | Pool slot |
|---|---|---|---|
| L1 CLOSURE | [`lanes/L1-closure.md`](lanes/L1-closure.md) | — | builder-1 |
| L2 SCHEMA | [`lanes/L2-presentation-spec.md`](lanes/L2-presentation-spec.md) | L1 draft inventory (may start on it; freezes after L1 merges) | builder-2 |
| L3 REALIZE | [`lanes/L3-realize.md`](lanes/L3-realize.md) | L2 merged | builder-3 |
| L4 VARY | [`lanes/L4-variation-cross-client.md`](lanes/L4-variation-cross-client.md) | L3 merged | builder-1 (reassigned) |
| L5 EVIDENCE | [`lanes/L5-fundamentals-evidence.md`](lanes/L5-fundamentals-evidence.md) | starts with L1 (harness against SCE-GDR-01 output), and is rerun on L3 and L4 outputs | builder-4 |
| AUDIT | [`lanes/AUDIT.md`](lanes/AUDIT.md) | every lane PR | auditor |

The pool is five agents: four builders and one independent auditor, launched once. One PR per lane. The spec travels in the lane PR, and the auditor commits findings as failing tests onto that PR. A PR is ready to merge when required CI (`Analyze (central Core)`) is green and an audit PASS is recorded at the same head, with the head not `behind` or `blocked`. Merges go through `stack_safe_merge.py`. Campaign close is a `cto_integrate.py run --purpose campaign_close` receipt naming the proven heads.

## 5. Non-goals

- No paid model call, image generation, deploy, preview, production change or Concept D mutation (`D-03`, `D-04`).
- No change to compiler source, `Quantum-L9/.github`, SEO-Bot, or `realized/sce-gdr-01/**`. Generic compiler gaps go to the compiler owner as typed findings (`D-05`).
- No LLM authoring of presentation specs in this campaign. Presentation specs are authored from the L1 closure as declared inputs, and model authoring of *semantics* is a follow-on question.
- No new pipeline stage in `FactoryExecutionPlan`. Wiring the compiled path into the production pipeline is a follow-on, after W4 and W7.
- No numeric distinctness gate, and no global Foundation admission of website semantics. Presentation semantics stay Website-Bot-owned (roadmap 04 §9A).
- No touching #406, #407, #399, #398 or Dependabot #366.

## 6. What changes elsewhere

- **Creative PR 2** pauses pending this campaign's W4/W7 verdict (`D-02`, operator).
- **Campaign 10 closeout (#406, #407, §G)** continues under its own owners. Its shell and fundamentals are exactly what W6 relies on, so it is complementary.
- **Compiler.** A typed realization gap found in W3 becomes a compiler finding, generic only, routed through the master CTO.

## 7. Unknowns

- Whether the compiler's `$select` (no per-route filter on nested collections, GDR-E4) is enough for presentation selection, or needs a generic extension. W3 answers this.
- Whether Concept D's full source in `docs/campaigns/campaign-10/evidence-source.tar.gz` at #399 head `2363ed48` contains its styles and scripts. Only the five HTML pages are vendored on `main`. L1 confirms.
- Rendered quality of any compiled presentation: NOT RUN until W7.
