# Campaign 10 · A0–A2 decision packet (D-A)

Status: discovery complete; nothing admitted, merged, spent, published or written to product repos.
CTO mode: BLOCKED — `l9.projection/identity-attribution@1` STALE (`NOT_CURRENT_AT_AUTHORITY_MAIN`); plain persona, no projection semantics cited.

## Baseline (A0)
| Item | Value |
|---|---|
| Website-Bot | `0e4b0a1` = pack pin |
| SEO-Bot | `3605abc` = pack pin |
| Cursor-Governance | `5b4615f` (pack pinned `e8c1bdc`, 51 commits drift) |
| .github authority | `7ed3ac5` (pack pinned `95015fc`) |
| Interop set digest | `203fd657…cfd14f`, recomputed identical in both repos |
| Pack | 44/44 sha256 verified |
| Deployed baseline | `qap-replay` static upload, `dpl_Dcg1p6L6mobh2d1zKTqb8VGBdLMG`, preview; not a live build |
| Open evidence PR | Website-Bot #398 blocked (SonarCloud + Biome red) |

## Runtime / authority blockers
| ID | Blocker | Smallest remedy | Owner |
|---|---|---|---|
| B1 | Six `*_INFISICAL_*` bot runtime identities absent from env and from the cursor-governance inventory | Add as environment secrets or to inventory | Operator / Infisical admin |
| B2 | Chromium 1243 installed; Website-Bot playwright 1.65.2 needs 1255 (blocks replay e2e, quality, gallery) | `npx --no-install playwright install chromium` | CTO runtime, needs OK |
| B3 | No aggregate cross-run spend cap; DataForSEO has call-count bound only (≤72 calls/landscape, no USD) | `--runs=1` + explicit cap per authorization | Operator (D-B) |
| B4 | No preview publish authority; first Vercel upload previously auto-promoted to production; project has no production deployment | Explicit preview target + production-alias readback | Operator (D-C) |
| B5 | CTO projection identity-attribution STALE | Re-admit at authority main | .github owner |
Docker is available (no longer a blocker). VERCEL_TOKEN, DEEPSEEK_API_KEY, SEO_BOT_API_KEY, GEMINI_API_KEY bindable from Infisical.

## Root cause confirmed in source (Website-Bot @0e4b0a1)
- One whole-site personality picked by word overlap: `src/stages/DesignIntelligenceStage.ts:550-581`; intent flattened to words `:111-120`.
- Unknown section → prose: `astro_template/src/components/SectionRenderer.astro:63`; fixed header/logo/nav: `astro_template/src/layouts/BaseLayout.astro:181-199`.
- Reference screenshot never sent to model: `src/intelligence/DesignReferenceAcquisition.ts:668`; single 1280×720 frame, failures swallowed `src/ingestion/ScreenshotCapturer.ts:61-75`; motion inferred from CSS rule counts `:284-291`. Vision path already exists `src/services/llm.ts:146-151,335-386`.
- QA is defect-centric; nothing measures originality.
- Campaign runner is scaffolding: plan digest returned as build `scripts/campaign.ts:186-196`; literal `true` readiness `src/campaigns/runner.ts:97,100,108`.
- No sandbox in build path: `SiteBuildStage.ts:131-170` runs npm install + astro build as same user, unrestricted network.

## Reference evidence (A1)
7/7 acquired 2026-12-04 02:08–02:11Z, 113 screenshots, paired temporal frames, one recording each: `scratchpad/a1/DOSSIER.md`.
Limits: Palantir hero video UNKNOWN; NVIDIA mobile lost; Modal now lime (old purple dislike moot). Prior reactions recovered verbatim (source yaml L442-555); superseded: cyan palette, no-violet rule, consulting positioning. I01–I11 all mapped; I04 (dock) has no spec field.

## Three concepts (A2) — same accepted content, logo bytes unchanged, offline, $0 provider spend
Contact sheet: `scratchpad/packet/A2-contact-sheet.png`. Sites: `scratchpad/concepts/{A,B,C}/site/`.

| | A Orbital intelligence | B Intelligence atlas | C Signal to action |
|---|---|---|---|
| Brand | Huge centered lockup in orbit aperture | Logo in compass masthead, serif headline asymmetric left | Quiet centered lockup on black |
| Nav | Floating bottom dock + progress ring (matches I04) | Fixed left index rail (desktop); bottom bar mobile only | Floating bottom chapter dock + route links |
| Signature | Records lift into 3D orbits around brand; path + approval | Annotated isometric 4-layer cutaway plates | Ledger → sticky graph → evidence close-up → action column |
| Strength | Closest to stated likes; strongest first impression | Most legible explanation of data-to-deals | Clearest narrative; typographic chapter rhythm |
| Weakness | Canvas label collisions; spectacle risk | Not a bottom dock; headline overlaps ring labels | First viewport lacks explanation + primary CTA in body; long scroll; ledger shown twice |
| Contract | JS-off, reduced motion, dock clearance, 0 console errors, verbatim copy | same | same |
| Not run | Automated contrast/axe, perf profiling, real devices | same | same |

Feasibility slice: `scratchpad/concepts/slice/` — 41/41 proofs: scroll-pure state, reversible pixels, offscreen idle, JS-off/no-canvas SVG fallback, reduced-motion stills, 390px variant, 12.3 KB gz, render p95 2.0 ms (headless, no GPU).
New labels needing sign-off across concepts: "Proposed introduction", "Human-approved next action", "Awaiting rep approval", "Illustrative only — not a verified win", "See How It Works", "Begin", "Skip to contact", plate/chapter labels.

## Recommendation
**Direction: A as the base, borrowing B's annotated evidence callouts for inner routes and C's "skip to contact" path.** A is the only concept that hits all four stated likes (centered brand, gradient, bottom floating dock, spatial scroll graph); B's annotation discipline fixes A's label legibility.

**Architecture: S1 hybrid — Website-Bot-local sealed `PresentationPlan` rendered by vetted trusted primitives, plus one data-driven spatial-graph primitive derived from the slice.**
- Trusted shell keeps head/canonical/JSON-LD/nav semantics/CTA/contact/analytics.
- Per-client composition is data (plan), creative code is reviewed primitives; no generated `.astro` executes at build (no sandbox exists).
- No bot-interop/contract/blueprint schema change, no parity re-record. Requires one ADR ruling under WBV2-020.
- Rejected: more presets (fails I2); generated per-section `.astro` (S2) until a sandbox exists; blueprint V3 (S5) as disproportionate.
- Falsifier owed by I2: the same plan schema + primitives must render a dissimilar Scrap Management brief without QAP purple/dock/graph.

## Proposed lanes after approval (pool ≤5, one owner each)
| Slot | Lanes | Repo (write) | Write envelope |
|---|---|---|---|
| 1 realization builder | D2 → D3 | Website-Bot | new `src/presentation/*`, new `src/stages/PresentationPlanningStage.ts`, `FactoryExecutionPlan.ts` registration, `BuildContext.ts`, `SiteAssemblerStage.ts` (redesignPlans/writeRedesignPages/writeProject), new `astro_template/src/components/presentation/*`, `SectionRenderer.astro`, `SectionRegistry.ts` types, `global.css`, `TEMPLATE_VERSION`, tests, ADR |
| 2 reference/vision builder | D1 | Website-Bot | `DesignReferenceAcquisition.ts`, `ScreenshotCapturer.ts`, tests (no new analyzer) |
| 3 assurance builder | Q1 | Website-Bot | `src/campaigns/**`, `scripts/campaign*.ts`, tests |
| 4 SEO builder | T1 then T2 | Website-Bot + SEO-Bot | T1: serializer, `BaseLayout` head lines 25-39/162-175, `buildSiteConfig` schema distribution — **stacked before D2** on shared files; T2: CTA destination + controls-as-copy parity, both repos |
| 5 independent auditor | all PRs | read-only + test commits | — |
Forbidden to all: `packages/bot-interop/**`, `contracts/**`, replay recordings, spec inputs, production/Vercel settings.
Deferred: M1 research, O1/L1 live (B1/B3), P1 preview (B4), I2 brief material.

## Decision requested (one)
1. Approve direction A (+B annotation, +C skip path) — or name another.
2. Approve architecture S1 hybrid and the five-slot write envelope above, Website-Bot + SEO-Bot, through `make pr`; merges still yours.
3. Approve installing Chromium 1255 here (B2).
4. Approve the new interface labels listed above, or tell me which to drop.
Not requested now: spend (D-B), preview (D-C), production.
