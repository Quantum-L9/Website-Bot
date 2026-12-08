# Campaign 10: creative realization (F-010) plan

> **Superseded in part (2026-12-08, operator)** by
> [ADR-0024](../../adr/ADR-0024-compiler-only-website-realization.md): the PR 2
> mechanism (direct LLM-to-Astro presentation generation), OD-5 and OD-10, whose only
> object is that generator, are superseded. PR 1's sandbox and shell, PR 3's acceptance
> and the economics obligations are retained. The text below is unchanged history.

**Status:** accepted plan (operator, 2026-12-04), docs only. Nothing has been built. No model call, paid call or deploy was
made. The next QAP build remains on standing hold; OD-10 below is the only spend authority.

| Field | Content |
|---|---|
| Lane | `c10-creative-realization` (architecture decision) |
| Decision record | [ADR-0023](../../adr/ADR-0023-generated-presentation-in-trusted-shell.md), status **Accepted** (2026-12-04, operator), option (c) |
| Revisions read | Website-Bot `origin/main` `0e4b0a1`; PR #399 (`SANDBOX_SPIKE.md`, `campaign-10-handoff.md`); PR #401 (discoverability contract 1.1.0, `DiscoverabilityGateStage`); PR #402 (`UPSTREAM_GAPS.md`) |
| Fact or inference | A **FACT** was read in code or in a cited evidence record. An **INFERENCE** is reasoned and was not executed. Every cost below is an INFERENCE. |

## 0. Operator decisions (resolved 2026-12-04)

Operator decision, 2026-12-04, verbatim: "accept OD-1 to OD-9 as proposed, approve OD-10". Each recommendation below is therefore the decision, as recorded in the Resolution column.

| # | Decision | Recommendation | Blocks | Resolution |
|---|---|---|---|---|
| OD-1 | Accept ADR-0023, option (c): a trusted shell, plus a sandboxed generated body, plus shell-owned functional primitives | Accept | all | **Accepted.** ADR-0023 is Accepted, option (c). |
| OD-2 | Registry mode. Should a spec be able to declare `presentation.mode: registry`? It would be reported and would fail creative acceptance. The alternative is to forbid it. | Allow it, declared and reported only. It is never a fallback. | PR 2 | **Accepted.** `presentation.mode: registry` may only be declared; it is reported and fails creative acceptance. It is never a fallback. |
| OD-3 | Interface-label list: the only non-content strings a generated body may render. Examples are "Menu" and "Step 2 of 4". This overlaps the Concept D label sign-off (handoff §5, item 4). | Approve a short, closed list kept in the presentation contract | PR 2 | **Accepted.** A short, closed interface-label list lives in the presentation contract (PR 2). |
| OD-4 | Analytics versus "no third-party script". `PostHogSnippetStage` loads `https://us.i.posthog.com/static/array.js` (FACT, `src/stages/PostHogSnippetStage.ts:132-142`). The choices are: (i) allow it as the single shell-declared CSP origin; (ii) proxy it first-party through a shell rewrite; (iii) drop client analytics. | (ii), with (i) as an interim | PR 1 | **Accepted.** PostHog is proxied first-party through a shell rewrite. Until that ships, it is allowed as the single declared CSP origin. |
| OD-5 | Where the per-route composition call runs. The options are a new `presentation-generation` stage in `FactoryExecutionPlan`, after content authority and before `site-assembler`, or folding it into `DesignIntelligenceStage`. That stage runs before content in `end-to-end` (FACT, `src/pipeline/FactoryExecutionPlan.ts:107-128`), so folding would mean reordering stages. | A new stage. It reuses the `Stage` interface, capability routing, the spend ledger and replay. It is not a parallel framework. | PR 2 | **Accepted.** A new `presentation-generation` stage runs after content authority and before `site-assembler`. |
| OD-6 | Approve a build-sandbox `Dockerfile`, which is a protected file class, and a container runtime on the factory host. Choose the runtime hardening: runc with the spike's flags now, or gVisor, rootless or userns-remap first. | runc with the spike flags, gVisor tracked as a follow-up (spike residual risk 1) | PR 1 | **Accepted.** The operator approves the build-sandbox `Dockerfile`, a protected file class, and a container runtime on the factory host: runc with the spike's flags now, gVisor later. |
| OD-7 | Accessibility audit engine: add a pinned `@axe-core/playwright` and require WCAG 2.2 A/AA. No WCAG audit exists today (FACT, `src/validation/rendered-site.ts:286, 314-320`). | Add it | PR 3 | **Accepted.** A pinned `@axe-core/playwright` runs the WCAG 2.2 A/AA audit. |
| OD-8 | Ratify the distinctness thresholds after PR 3 calibrates them (§3) | Ratify the calibrated values | PR 3 | **Accepted.** The operator ratifies the calibrated thresholds once PR 3 has measured them. |
| OD-9 | Spend. Set a per-build creative cap, and raise `LLM_BUILD_BUDGET_USD` for the 29-route Safe Haven acceptance run (§4). Decide whether image generation is on or off per spec. | Creative cap of $1 for QAP and $5 for Safe Haven. Images stay off for QAP. | PR 2 | **Accepted.** Creative caps of $1 for QAP and $5 for Safe Haven; `LLM_BUILD_BUDGET_USD` raised for the Safe Haven run as §4 requires; images off for QAP. |
| OD-10 | A capped spend authority for **one** recorded generation of QAP inside the sandbox, so that generator quality stops being UNKNOWN before PR 3 is calibrated (handoff decision 5) | $1 cap, recorded, no deploy | PR 3 calibration | **Approved.** A capped $1.00 spend authority for one recorded QAP presentation generation, under the conditions below. |

**OD-10 conditions.** The CTO triggers this run; no agent runs it on its own initiative.
- It runs only inside the implemented native path, after the implementation PRs it depends on have merged.
- It uses the native budget controls, set so the run cannot exceed $1.00.
- It runs once, with a new build ID and isolated directories.
- It produces no deploy and changes no production alias.
- Its spend is recorded in the build economics ledger.

## 1. Objective and non-goals

**Objective:** every generated website gets original, route-specific compositions and visual
storytelling from a generic factory mechanism. The mechanism leaves every deterministic obligation
under trusted, post-generation enforcement.

**Non-goals:**
- a new frontend framework or second renderer;
- handcrafted sites or Concept D as a template;
- model-written copy;
- changes to the discoverability contract (owned by #401);
- transport checks (UPSTREAM_GAPS.md §A, a separate lane);
- the paid acceptance run itself, which is on standing hold.

## 2. Acceptance criteria for the mechanism

| # | Criterion | Verified by |
|---|---|---|
| AC-1 | Head metadata, canonical, robots, sitemap, JSON-LD, nav, logo bytes, the accessibility floor, CSP, transport and access rules are emitted by the shell only, and are identical with or without a generated body | E1 and E4 shell-integrity check (ADR-0023 §4); E6 `DiscoverabilityGateStage` PASS |
| AC-2 | Every visible string, `alt`, `aria-label` and `title` in the body slot equals a prop value or an approved interface label | E4 text-authority rule; a negative test that injects a literal claim |
| AC-3 | The sandbox contract (ADR-0023 §3) holds: envelope, types, sizes, symlink refusal, no network, time budget, validation before assembly | The 15 spike controls plus N3' ported as tests (PR 1) |
| AC-4 | Compositions are route-specific and original (§3, D1–D4) | E8 distinctness gate |
| AC-5 | The accessibility audit passes (§3, A1–A4) | E5 |
| AC-6 | A recorded generation replays to a byte-identical `dist` digest | Two replay builds per fixture (D6) |
| AC-7 | No silent fallback. Failure is a `BuildError`. `presentation.source` is recorded in the release receipt and the acceptance verdict. | Fallback tests (PR 2) |

## 3. Distinctness and accessibility acceptance (measurable)

The fixtures are QAP V2 (`inputs/quantum_ai_partners/domain_spec.normalized.yaml`: 5 routes, depth 1, B2B) and
`tests/golden/safehaven/domain_spec.normalized.yaml` (29 routes, depth 3, roofing; chosen in
UPSTREAM_GAPS.md §G). Each check reads the built `dist/` through the existing pinned Chromium capture in
`src/validation/visual-regression.ts`: fixed viewports, a vendored font, animations off, and stable-capture
retries. The shell header and footer are masked so that only the body slot is compared.

| ID | Check | Metric | Proposed threshold | Existing mechanism reused |
|---|---|---|---|---|
| D1 | Route-specific composition within a site | A body skeleton per route at 1440×900 and 390×844: the elements under `<main>` down to depth 4 whose area is ≥ 2 % of the viewport, encoded as (role, column-span bucket, row, x/width bucket). Compare each route pair by the Jaccard similarity of its 3-shingles. | Max similarity of any route pair ≤ 0.55 | `rendered-site.ts` DOM capture; the `jaccard` helper in `site-quality/checks.ts` |
| D2 | Cross-site originality | The same skeleton, compared between QAP and Safe Haven for routes of the same page type (home with home, service with service) | ≤ 0.40 | as D1 |
| D3 | Distinct first viewports | Fraction of differing pixels between the body slots of two routes' first viewports at 1440×900. This addresses Concept D defect 3. | ≥ 0.35 for every route pair | `compareScreenshots` canvas comparison in `visual-regression.ts` |
| D4 | Not a disguised preset | Compare each route's skeleton with a `registry`-mode render of the same props. That render is deterministic, costs $0, and is built in the same sandbox. | ≤ 0.50 | as D1, plus `SectionRegistry` as the baseline |
| D5 | Visual storytelling present | At least one generated SVG or CSS art element bound to a prop covers ≥ 15 % of the first viewport at 1440 | per route | DOM box capture |
| D6 | Determinism | Two builds from the recorded generation give identical `dist` digests | equal | `digestDirectory`; spike 6/6 |
| J1 | Semantic judge | `scripts/verify-visual-qa.mjs` gains a `route_identity` criterion. The blind judge stays as it is. | Advisory or blocking under `WEBSITE_BOT_JUDGE_ENFORCEMENT` (ADR-0021) | `VisualQAStage`, `PreDeployVisualQAStage` |
| A1 | WCAG audit | axe-core with WCAG 2.2 A and AA tags, on every route at both viewports | 0 serious or critical violations (OD-7) | Playwright already pinned |
| A2 | Existing floor | `main_landmark` and `images_have_alt` | PASS | `rendered-site.ts:286, 314-320` |
| A3 | Reduced motion | With `reducedMotion: "reduce"`, `document.getAnimations()` has no running animation | 0 | `visual-regression.ts` capture context |
| A4 | Keyboard | Every focusable element in the body slot can be reached by Tab and has a visible focus indicator | all | Playwright |

**Rules**

- **Blocking:** D1–D6 and A1–A4 are deterministic and block in every mode, under `SiteQualityCheckStage` and `RenderedSiteValidationStage`.
- **Not blocking:** J1 is evidence. It blocks only when judge enforcement is `blocking`, because a model verdict is not a deterministic gate.

**Calibration (PR 3)**

The thresholds above are proposals. PR 3 measures them against three sets:
- **Negative controls, which must fail:**
  - a registry render of QAP, which fails D4 by construction;
  - Concept D's routes from the PR #399 archive, which are expected to fail D3 on inner routes.
- **Positive control, which must pass:** the spike witness's two routes.

The operator then ratifies the values (OD-8).

## 4. Implementation plan (three bounded PRs)

**Costs.** Every per-build cost here is an INFERENCE from configured prices; no token count has been measured:
- `deepseek-v4-pro` costs $1.32 per million input tokens and $3.96 per million output tokens (`src/services/llm-profiles.json:5-21`).
- An image costs $0.03 (`src/services/images/image-providers.json`).

ADR-0020 means there are no automatic transport retries on the Website-Bot side.

### PR 1: Build sandbox in `SiteBuildStage` (no model)

**Paths**
- `build-sandbox/image/Dockerfile` (needs OD-6 approval) and `build-sandbox/image/entrypoint.sh`;
- `src/build-sandbox/runner.ts`, `prevalidate.ts`, `postvalidate.ts` and `copy-out.ts`;
- `src/stages/SiteBuildStage.ts`;
- `src/stages/SiteAssemblerStage.ts` (CSP header and meta, generated `vercel.json`, per OD-4);
- `astro_template/src/layouts/BaseLayout.astro`, `astro_template/astro.config.mjs` and the shell stylesheets. They externalize:
  - the design-token `style` attribute (`:161`);
  - the inline `@font-face` block (`:177`);
  - `inlineStylesheets: "never"`.
- `src/stages/PostHogSnippetStage.ts`: its inline bootstrap becomes a shell-owned static script configured by `data-` attributes (ADR-0023 §1, CSP);
- `config/stage-version-manifest.json`.

**Change**
- Install moves into the trusted image.
- `check` and `build` run under the spike flags with dual timeouts and a reaper.
- Copy-out refuses symlinks.
- The image id and lockfile digest are recorded in the assembly manifest.
- The current registry body is the only input, so **the oracle is an unchanged rendered result**:
  - `rendered-site-validation` passes;
  - `site-quality-check` passes;
  - `discoverability-gate` passes;
  - the replay `dist` is identical between two sandboxed builds.

**Tests**
- `tests/unit/build-sandbox-controls.test.ts` covers the 15 spike controls plus N3'. Each must be blocked or contained.
- `tests/unit/build-sandbox-copy-out.test.ts` covers symlinks, devices and FIFOs.
- `tests/e2e-replay/build-sandbox-replay.test.ts` builds the replay fixture with the overlay and checks the digest twice. It runs in CI in `npm run e2e:replay` (job "E2E replay — REDESIGN local-proof").
- The CSP is asserted through `externalRequests` in `rendered-site.ts`.
- The registry build records zero `securitypolicyviolation` events, with analytics configured and without it.
- The post-validator rejects an inline `<script>` that is not JSON-LD, an inline `<style>`, and a `style=` attribute.

**Cost per build:** $0. It removes the per-build `npm install` and the network exposure.

### PR 2: Presentation contract, generation, and the shell/body split

**Paths**
- `contracts/presentation_envelope_contract.json`: envelope, limits, imports, interface labels (OD-3), `presentation.source`;
- `src/presentation/props.ts`, `prompt.ts`, `generate.ts` and `record.ts`;
- `src/stages/PresentationGenerationStage.ts` and `src/pipeline/FactoryExecutionPlan.ts` (OD-5);
- `src/stages/DesignIntelligenceStage.ts` (the site visual-language call);
- `src/stages/SiteAssemblerStage.ts` (emits the trusted page wrappers that bind props into the body slot);
- `astro_template/src/layouts/BaseLayout.astro` and `astro_template/src/shell/primitives/*` (the contact form, FAQ list and compliance note, lifted from the existing registry components);
- `src/services/llm-profiles.json` (the capability entry);
- `src/build-sandbox/postvalidate.ts` (the text-authority and shell-integrity rules);
- `src/pipeline/SpendLedger.ts` admission.

**Requirements decided during PR 1 (#406 audit, CTO 2026-12-05)**
- **No generated JavaScript of any kind:** no `scripts/` directory, no `.js` file, no `<script>` (inline, `src` or module), no `client:` hydration directive, no event-handler attribute and no `javascript:` URL. All interactivity comes from shell-owned functional primitives (option (c)), so every visible text stays checkable at build time. PR 1 already refuses all of it, in the pre-validator and at the trusted-shell boundary. The ADR-0023 §3 envelope table still lists `scripts/*.js`; it needs an amendment to match.
- **Generated CSS stays within the PR 1 allowlist** (`src/build-sandbox/generated-css.ts`): layout and spacing only, with selectors scoped to classes the generated body owns. Horizontal spacing is literal `px`, at most 16px per side, and the slot nests at most 6 levels. Visual order always follows source order: no reversed flex, no `grid-auto-flow` and no `order`. Grids have one column on phones and up to 4 above 48rem. It ships as its own stylesheet, never merged into the shell's bundle.
- **Slot markup stays within the PR 1 element allowlist.** No `hidden` attribute, and no shell class.
- **Generated SVG carries no text.**

**Tests**
- Any generated script is refused: a `.js` file, `<script>`, `client:`, an event handler or a `javascript:` URL.
- A text-authority rejection: an injected literal claim fails.
- A shell-integrity rejection: a body that alters nav or head fails.
- The primitive placement rule.
- The fallback rule (AC-7):
  - a generation failure fails the build;
  - registry mode is recorded and fails creative acceptance.
- Spend admission refusal.
- Replay determinism, from a recorded generation fixture.

  The fixture for the replay test is the hand-authored spike witness. It is labelled as hand-authored and is never presented as model output.

**Cost per build (INFERENCE)**

| Item | Assumed tokens (input / output) | Expected cost | Worst case, with one repair per call |
|---|---|---|---|
| Site visual-language call | 12k / 4k | $0.032 | $0.063 |
| Composition call, per route | 24k / 12k | $0.079 | $0.158 |
| **QAP (5 routes)** | | **$0.43** | **$0.85** |
| **Safe Haven (29 routes)** | | **$2.33** | **$4.65** |
| Images, only if enabled: ≤ 2 per route × $0.03 | | QAP +$0.30, Safe Haven +$1.74 | same |

**Fit with the proposed combined cap (UPSTREAM_GAPS.md §E)**

QAP fits the cap:
- **Expected:** the existing measured $0.37 plus $0.43 is about $0.80, against the proposed `--budget-usd=3`.
- **Worst case:** $0.85 for this creative leg plus the existing Website-Bot LLM worst case of about $0.09 is about $0.94. That is under the proposed `LLM_BUILD_BUDGET_USD=1`, but only with images off.

Safe Haven fits the proposed $12 cap, but the default $1 LLM budget does not cover it. OD-9 must raise that budget to about $5.

The stage reserves its worst case before dispatch and is refused rather than truncated.

### PR 3: Distinctness and accessibility acceptance

**Paths**
- `src/validation/presentation-distinctness.ts`;
- `src/validation/accessibility.ts`;
- `src/stages/SiteQualityCheckStage.ts` and `src/stages/RenderedSiteValidationStage.ts`;
- `src/validation/site-quality/finding-rules.json`;
- `scripts/verify-visual-qa.mjs` (the `route_identity` criterion);
- `package.json` (a pinned `@axe-core/playwright`, OD-7);
- `src/stages/ReleaseReceiptStage.ts` (records `presentation.source` and the D, A and J results in the verdict).

**Tests**
- The D1–D6 and A1–A4 unit tests.
- Calibration fixtures (§3), which must fail or pass as listed.
- An acceptance-verdict test showing that registry mode or any blocking finding fails acceptance.

**Cost per build:** $0 for the deterministic checks. The `route_identity` criterion rides on the existing visual-QA calls, which were measured at $0.0282 in total (`live-7`). INFERENCE: it adds ≤ $0.01.

**After PR 3, not a PR:** the paid acceptance run of UPSTREAM_GAPS.md §G, extended with D1–D6, A1–A4 and J1. It needs explicit operator authorization and the §G preconditions.

## 5. Evidence cited

- ADR-0023 *Context* lists every code fact with its file and line.
- `docs/campaigns/campaign-10/SANDBOX_SPIKE.md` (PR #399) is the source for:
  - the design and flags;
  - the negative-control table (15 of 15 controls blocked or contained, none failed);
  - the N3' symlink copy-out finding;
  - the measurements (1.6–1.9 s builds, a byte-identical dist in 6 of 6 builds);
  - residual risks 1–8.
- `docs/campaigns/campaign-10/UPSTREAM_GAPS.md` (PR #402) supplies:
  - §0, the product standard;
  - §C, the creative realization mechanism;
  - §E, spend and the proposed cap;
  - §F, the ownership matrix;
  - §G, the dissimilar fixture and the acceptance protocol.
- `docs/campaigns/campaign-10-handoff.md` (PR #399) supplies:
  - §3, the factory seam AT3, a "preset catalogue";
  - §4, Concept D defects 3 and 7;
  - §5, decisions 2 and 5;
  - §6, "model-generated presentation does not exist yet".

## 6. NOT RUN and UNKNOWN

- NOT RUN: any model generation, sandboxed build, test, paid call or deploy. This lane writes docs only.
- UNKNOWN:
  - whether a model produces good original structure inside the envelope (spike "Not proven");
  - behaviour under gVisor or rootless Docker;
  - the real token counts behind the §4 costs.
- Not done, because it is outside this lane's write scope: the ADR index row for ADR-0023 in
  `docs/adr/README.md`. It should land with OD-1 acceptance.
