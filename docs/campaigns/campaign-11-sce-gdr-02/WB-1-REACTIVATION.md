# WB-1 — Campaign 11 commercial reactivation: compiler-native QAP rebuild

Lane of campaign `wb-c11-sce-gdr-02` (resumed) under the Master CTO, founder directive 2026-12-15
"WEBSITE-BOT + SEO-BOT COMMERCIAL REACTIVATION". Milestone: the factory produced the Quantum AI
Partners website reproducibly, with no manual engineering.

## Spec (from the CTO brief)

- **Write target:** Quantum-L9/Website-Bot only. SEO-Bot, l9-semantic-compiler-engine and
  Quantum-L9/.github are read-only. Compiler defects route as `SCE-DEFECT`, SEO-Bot defects as
  `SB-DEFECT`. #456 and #458 are held (Phase 6, after founder acceptance).
- **Prohibited:** paid provider calls (recorded-provider replay only), production change, new
  credentials, deploy, semantic admission, altered verification requirements, and hand edits to
  generated customer HTML, Astro, CSS or JS. Compiler pin: v0.19.0 at `9294e4ef`.
- **Phase 0:** reconcile the readiness ledger (W1–W9, E1–E15, I01–I10, milestones) against source.
- **Phase 1:** finish #460, verify #439's M2 witness, and fix the December 15 full-suite failures at
  their owners. `make repo-c11-m2` must run the real compiler witness, with the compiler installed
  outside the repository; a skip is not acceptance.
- **Phase 2:** compile QAP from `inputs/quantum_ai_partners/domain_spec.normalized.yaml` with
  recorded-provider replay (0 paid calls). Prove reproducibility from clean roots, and prove that
  resume does not repeat accepted research, content or compilation.
- **Phase 3:** compare against the Concept D reference, Home / RevOps / CRM transformation / How it
  works / Contact, desktop and mobile. Classify each finding to its owner, fix the reusable mechanisms
  this lane owns, route the rest, recompile.
- **Phase 5:** reuse valid evidence. One bounded founder decision packet for any paid authoring,
  research, asset generation or external preview. Nothing is run before the answer.

### Acceptance

1. `make repo-c11-m2` executes the real pinned-compiler witness and passes; the command, compiler
   identity and receipts are reported verbatim.
2. The full local suite is run and reported with counts. Every failure is classified and fixed at its
   owner or routed; none is skipped or weakened.
3. QAP compiled twice from clean roots with identical digests, with 0 paid calls proven. The resumed
   run is proven not to redo accepted stages.
4. A Phase 3 findings table with an owner and disposition per finding, browser evidence per route and
   viewport, and a before/after comparison.
5. #456 and #458 are untouched. No hand-edited generated output.

## Results

Labels: **[obs]** observed in this lane; **[inf]** inferred; **UNKNOWN** not established.
Environment: Node 22.23.5, Python 3.13.18. Playwright 1.65.1 needs Chromium 1255; the host image has 1243,
so `make setup` installed the project's browser into a scratch `PLAYWRIGHT_BROWSERS_PATH` [obs].

### Phase 0 — ledger reconciliation

Evidence was gathered by a read-only helper and spot-checked in this lane.
`W9-READINESS.md` was read at `d253e1dd`; eleven PRs have landed since then.

| Item | Ledger | Main `6bfb141` | Verdict |
|---|---|---|---|
| M2 | OPEN, "#439 open" (W9-READINESS.md:90) | #439 merged as `8c6f653`. `make repo-c11-m2` passes (below) | STALE: now witnessed [obs] |
| E11 | OPEN, "4 RUN" (W9-READINESS.md:79) | E11 positive failed in main's Gate 5 because the M2 compiler was installed in-tree. Fixed by #460 plus this lane's Repo.mk alignment | STALE (was red) [obs] |
| W4 | PASS (W9-READINESS.md:52) | The committed v2 build evidence predates #439 (`realized/sce-gdr-02/quantumaipartners_com.v2.run.json:27`). The clean-root W4 compile still matches the committed tree (below) | the compile is CONSISTENT; the build evidence is STALE [obs] |
| W5 blockers | L4-G1/G2/G5 | L4-G2 is fixed by #437 (`templates/sce-gdr-02/src/lib/siteConfig.ts.template`); G1 and G5 are open | the list is STALE [obs] |
| M5 plan | B-M2 is a blocker; M5-WIT rows NOT_BUILT | B-M2 is met. The M5-WIT witnesses exist. #457 retired code before M4 although the plan says M5 follows M4 | STALE, with a sequencing conflict for the CTO [obs] |
| G-02, G-03, M5-WIT-G07 | open TODOs in `tests/unit/c11-m5-parity-witness.test.ts` | `CompilerRealizationStage.ts:249-250` sets siteConfig and deployTarget. `validate-generated-site.ts:25-35` accepts `robots.txt.ts` | STALE TODO text [obs]; routed (the parity witness is not this lane's) |
| E1, E3–E5, E8, E10, E15, I02 | PASS | witnesses present and green | CONSISTENT [obs] |
| E2, E6, E7, E9, E12–E14 and I01, I03–I10 | OPEN | the open findings F02/F04/F06–F10 are unchanged | CONSISTENT [obs] |

### Phase 1 — deterministic compiler-native execution

- **M2 [obs]:** compiler `{"status":"VERIFIED","repository":"Quantum-L9/l9-semantic-compiler-engine","sha":"9294e4ef50621e922fb3d68335c1f9d36a004a0a","version":"0.19.0","executable_digest":"sha256:0ab8c712d4e969850e7ffaa52f5ba0b48851a3f53a9af83367e24a0139056f6f"}`.
  - The compiler was installed outside the repository at `L9_SEMANTIC_COMPILER_ROOT`.
  - `make repo-c11-m2` on main `6bfb141`: 1 test, 1 pass, 0 skipped, 45.5 s.
  - At this lane's head the target runs 3 (m2) tests: 3 pass, 0 skipped, 2 m 31 s.
- **#460 [obs]:** main merged in. The ADR-0052 footprint check kept Repo.mk out of #460, so the
  witness-line root default was aligned here (`Repo.mk` repo-c11-m2, `tests/unit/c11-m2-witness-root.test.ts`).
  M2 then `make test-fast` in one checkout: 448 tests, 0 fail.
- **Full local suite (`make test`, `--scope=local`) [obs]:**
  - main `6bfb141`: 1949 tests, 1915 pass, **3 fail**, 13 skipped, 18 todo, 8 m 48 s.
  - this lane: 1952 tests, 1921 pass, **0 fail**, 13 skipped, 18 todo, 5 m 04 s.
- **Failures, classified [obs]:** all four are test or fixture defects; no product code changed for them.

| Test | Class | Cause and repair |
|---|---|---|
| post-assembly-mutations (c11-integration-inventory) | test defect | Ten SiteBuildStage citations were stale after #457. They are re-anchored at the lines their anchors now occupy. |
| C11-L0-7 (c11-supersession) | test defect | #457 retired the files that census C11-L0-017 and C11-L0-019 name. The census stays immutable. An absent path passes only when an M5 plan entry retires that path for that census id. |
| WB-QAP-02 slot (wb-qap-02-visual-slot) | test defect | #406 moved the slot's inline style to `global.css` (static CSP). The test now requires no style in the component and the rules in the shell stylesheet. |
| legacy-responsibilities coverage | order dependence (shared state) | The walk counted the gitignored `astro_template/validation/*.jsonl` written by verify scripts. It now lists files with `git ls-files -co --exclude-standard`. |

- **Skips (13) [obs]:**
  - 5 are compiler-gated. Run with the compiler, all pass:
    - W4, W8, C11-L8-9 and stage determinism at `9294e4ef`: 55 of 55 run.
    - W5 at its own pin `064cbf9e` (sce-gdr-01): 11 of 11.
  - 8 are declared NOT_RUN with named owners: E6, E7, E11-negative, E12, E13-retirement, browser-dist,
    CI-only W4 build, CI-only rendered check.

### Phase 2 — QAP compile, reproducibility and resume

- **Path [obs]:** the real CLI `scripts/run-pipeline.ts --mode=local-proof --redesign`, spec
  `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, run with
  `--compile-request=semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml` and
  `SITE_BUILD_ISOLATION=host` (G-04).
  - SEO-Bot is the recorded replay server. DeepSeek and Gemini go through `replay-preload.mjs`.
  - The run uses the per-run SEO-Bot content package and a per-run, digest-bound compile request
    (`build/realization-inputs/…`).
  - It produces generated Astro, a built dist, every validation stage, and the realization evidence
    and release receipt.
- **Reproducibility [obs]:** two runs from clean output and evidence roots on unchanged inputs gave
  identical digests:

  | Field | Digest |
  |---|---|
  | request | `sha256:ffc86621ba1d9033ca6245e7f4751e7572dd076f6f81a62dcaff7bfd4abe568e` |
  | compiler output | `sha256:5318bb5665fefd79fa2083897deee9e1ec4235915cf6ed8bc3d1ced6099d02d6` |
  | output tree | `sha256:cb94cc093a20ef81efe676e07d6e2e809f38b8cad92bc73c71602b9ead27779b` |
  | source | `457afe852e6effa149886fc76abe41d11c68dfc2b1966cd42e127ec922786c1c` |
  | dist | `9873521a5df51716f0612828976d1398b3c0473df3eddc4dee385808bd579325` |

  Witness: `(m2) reproducibility…` in `tests/e2e-replay/qap-replay.test.ts`, run by Gate 5.
- **Paid calls: 0 [obs].**
  - Every provider request in each run was served from recordings: 25 `api.deepseek.com` replies.
    None was refused or unmatched, so none reached a live provider.
  - SEO-Bot was the local replay server.
  - The ledger's $0.0132 (Website-Bot) is the provider-reported cost of the recorded replies, not a
    live charge.
  - The SEO-Bot $0.1106 comes from the hand-authored fixture `fixtures/replay-qap/seo-bot/05-provider-attempts.json:5`.
  - The file header's claim that this path makes no DeepSeek call was wrong and is corrected.
- **Resume [obs]:** a run SIGKILLed after `compiler-realization` resumes to a release receipt.
  - The resume frontier is `site-build`. No reuse is refused, and the compiler stage does not start
    again.
  - Its checkpoint and realization evidence are byte-identical, and the blueprint and content are
    requested once in total.
- **Product defect found and fixed [obs]:** before this lane, that resume failed image QA with
  "required slot not delivered: locked-quantum-logo". The cause is that `PipelineRunner` STAGE_CONTEXT
  declared compiler-realization produced only `outputDir`, so `siteConfig` and `deployTarget` were
  not restored. The entry now matches what the stage sets.
- **Timing [obs]:** one M2 compile-to-receipt run takes 45–53 s. The three (m2) witnesses take 2 m 31 s.
  Spend: $0 live.

### Phase 3 — commercial analysis (before)

- **Compiled site:** QAP-v1 from the M2 run, kept with `C11_M2_KEEP_DIR`.
- **Reference:** Concept D live at `https://www.quantumaipartners.com` (read-only GET).
- **Capture:** each route at 1440×900 and 390×844, fold and full page. Facts recorded: the SEO head,
  structure, axe (WCAG 2.1 AA), overflow, console errors, off-origin requests, image load, reduced
  motion, LCP and CLS (headless lab).

| Measure (desktop) | Compiled QAP | Concept D |
|---|---|---|
| axe violations | 0 on all 5 routes | color-contrast on `/` (9 nodes), `/revops` (3), `/crm-transformation` (11) |
| JSON-LD | Organization and WebSite on every route; no per-route types | none |
| canonical / robots / sitemap | present / `index, follow` / `sitemap-index.xml`, referenced by robots.txt | canonical present; `sitemap.xml` |
| lab LCP, CLS, bytes | 40–1488 ms, 0, ~365–372 KB | 264–2088 ms, n/a, 511–737 KB |
| console errors, off-origin requests, overflow | none / none / none (desktop and mobile) | none / none / n/a |
| CSP | no header, no meta | n/a |

Findings. Every one stays visible; none is averaged away.

| # | Finding (route, viewport) | Owner | Disposition |
|---|---|---|---|
| P3-01 | The logo is circle-cropped and the wordmark is clipped (every route, both viewports). Cause: `.mark-ground-aperture img { border-radius: 50% }`. Logo integrity is broken | templates (sce-gdr-02 shell, Website-Bot L3) | fix in this lane |
| P3-02 | The decorative horizon arc strikes through body text: home hero lede, CTA bands on every route, contact hero (mobile). Cause: `.horizon` paints over copy | templates | fix in this lane |
| P3-03 | `/crm-transformation`: the overlay figure (diamond) sits under the body copy, so labels collide with text (desktop) | templates (`.layout-overlay`) and presentation semantics (overlay chosen) | fix the template; route the layout choice |
| P3-04 | `/revops` hero: a vertical axis line runs through the eyebrow and lede | templates | fix in this lane |
| P3-05 | The same connect/enrich/activate/close diamond appears on home and on `/crm-transformation`, where the route's subject is relationships. Duplication weakens route value | presentation semantics (`semantic/sce-gdr-02/presentation`) | CTO-QUESTION: presentation-spec change is semantic authoring |
| P3-06 | The RevOps illustrations are minimal pills ("top / next / later", "proposed → approved"), well below Concept D's visual value | presentation semantics and templates | route (design decision; possible paid asset step → founder packet) |
| P3-07 | No fonts ship. Inter, Space Grotesk and Source Serif 4 have no `@font-face`, so rendering depends on the visitor's fonts, and statement headings fall back to a system serif | templates (trusted shell) | known gap M5-WIT-G10; route to L3 |
| P3-08 | No Content-Security-Policy header or meta on the compiler path; Concept D parity requires the trusted-shell CSP | templates and L6 seam (trusted shell, ADR-0023) | known gap M5-WIT-G05; route |
| P3-09 | No per-route JSON-LD (FAQPage, Service) although every route renders a FAQ | L6 seam (pinned schema input) and SEO-Bot content | known gap M5-WIT-G06; route |
| P3-10 | Contact is email-only (`mailto:`), no lead form. Truthful, but no conversion capture | templates and L6 seam | known gap M5-WIT-G04; route |
| P3-11 | The dock and footer label `/` as "CRM Transformation & AI RevOps" (the site name) instead of a route name; the mobile dock truncates the active label ("Menu CRM …") | templates (nav binding) and DomainSpec route label | investigate in this lane |
| P3-12 | Long empty vertical gaps (~300–400 px at 1440) between sections on every route weaken hierarchy | templates (spacing tokens) and presentation rhythm | investigate in this lane |
| P3-13 | On `/crm-transformation` and `/revops` the primary CTA sits above the lede, so it asks before it explains; the hero logo is cropped top-right | presentation semantics (hero order) and templates | route |
| P3-14 | The compiler path builds only under host isolation (sandbox image astro 5.16.9 < template 7.4.14) | sandbox image owner | known gap G-04 (D-20); route |
| P3-15 | Deploy readiness: not deployed (prohibited). Missing CSP (P3-08) blocks trusted-shell parity before any preview | CTO / founder | Phase 5 packet |
| P3-16 | Positive: 0 axe violations, no console errors, no off-origin requests, no overflow, reduced motion leaves no running animation, route-local FAQ present, canonical/robots/sitemap correct | n/a | keep |

Browser evidence (PNGs and `report.json`) is in this lane's session scratch; it is not committed,
because it is derived output. UNKNOWN: real-device rendering and screen-reader behaviour (not run).

### Phase 3 — after (template fixes P3-01..P3-04, branch `agent/wb-1/c11-p3-templates`, unpublished)

Same capture after the shell-template fixes, compiled through the same M2 path [obs]:
- P3-01: the logo shows whole inside a round ground, at its previous size, with no square edge.
- P3-02: the horizon crest sits below every line of copy.
- P3-03: the overlay drawing keeps no labels behind copy; its faint edges remain, and the layout choice
  is routed.
- P3-04: the beam stays in the top padding.
- axe 0, overflow none, console errors none, on all five routes and both viewports.
- Regeneration cascade: 8 committed witnesses bind the old template bytes (C11-L8-8, C11-L8-9, E1, E7,
  W8 provenance, W8, the v2 run.json binding, W4). They require regenerating the committed v1/v2
  realized trees, their compile results, the v2 run.json and the M1 authoring record through the
  compiler, which re-opens audited W3/W4/M1 evidence. CTO decision pending.

### Phase 5 — founder decision packet (one bounded request; nothing runs before the answer)

The no-spend path is exhausted. QAP compiles reproducibly from recorded inputs. What recordings
cannot settle is whether today's SEO-Bot and model output, and a real preview, meet the founder's
bar.

| Field | Request |
|---|---|
| Purpose | One fresh, research-enabled QAP build on the compiler path. Under `fresh-build-acceptance.md`, this is the clean-build proof a replay or resume cannot be (:25). It authors fresh SEO-Bot content and runs the Website-Bot LLM stages live, with no resume of old QAP artifacts. Optional, only if P3-06 is accepted as a paid fix: generated route illustrations for `/revops` and `/crm-transformation` |
| Maximum spend | **$10.00** combined measured cap (`--budget-usd=10`, SpendLedger `combined_measured`). Reference: the last live QAP run measured $0.2779 for 16 SEO-Bot calls, Website-Bot $0 (`docs/evidence/campaign-9/20261201-live-8/outcome.md:11`). Image generation, if approved, is inside the same cap |
| New build identity | `--build-id=qap-c11-fresh-1`, new evidence and output roots, compile request built from that run's own evidence (D-23 Q3), compiler `9294e4ef` |
| External preview | Optional and separate: one isolated Vercel preview of that build, with no production alias and no DNS change. It also needs the CSP gap (P3-08) closed first, or recorded as a known gap of the preview |
| Not requested | Production deploy, DNS, new credentials (the run uses the existing Infisical-bound keys), and any change to #456/#458 |
| Decision asked | (a) approve the fresh build at $10.00; (b) approve image generation within it, yes or no; (c) approve one isolated preview, yes or no |

### Re-witness at compiler 0.23.0 (2026-12-17, Campaign 12 PR 1; rows above are the 0.19.0 record and are not rewritten)

| Field | Value |
|---|---|
| Compiler | `l9-semantic-compiler` 0.23.0 at `d3b87e5dc3159f83d8d020faba82e8a8220f739e`, installed outside the repo; install check `VERIFIED`, executable digest `sha256:be7e450c…` (the `config/semantic-compiler.json` pin) |
| Base | Website-Bot main `8b9df03` |
| `make repo-c11-m2` (real compiler, recorded replay) | 3 tests, 3 pass, 0 fail, **0 skipped**, 177.5 s: five-route QAP release receipt; two clean-root compiles with identical digests and no paid call; resume without recompiling |
| Spend | $0 (recorded replay only; operator answer 2026-12-17) |

**Receipt verdict hardening.** From 0.23.0 a compiler receipt carries its stage's real verdict
(`pass`, `fail`, `unknown`, `unresolved`) where earlier releases wrote a fixed `pass`.
`runCompile` (`src/realization/semanticCompiler.ts`) accepted any `status: succeeded` document
with an output digest, observations and a receipt digest, and never read `receipt.result`, so a
non-pass verdict would have been accepted as a realization. It now refuses with
`COMPILER_REALIZATION_FAILED` unless the verdict is `pass`. Regression:
`tests/unit/c11-enforcement-realization.test.ts` "E1 negative (receipt verdict)" covers
`unknown`, `unresolved`, `fail` and an absent verdict. Every committed compile result carries
`result: pass`, so no accepted realization changes (stage manifest recorded output-unchanged at
`compiler-realization` 2.4.0).

**Post-compile mutation census.** `integration/post-assembly-mutations.yaml` M-01..M-10 are each
classified (`pinned_compiler_input`, `qualified_deterministic_transformation` or
`not_a_tree_mutation`) with a compiler-path status; no unclassified write into realized source was
found. The legacy default realization (`SiteAssemblerStage` without `--compile-request`) stays
open finding C11-L7-F07, and its retirement is owned by the held PRs #456 and #458, which this
campaign does not touch.
