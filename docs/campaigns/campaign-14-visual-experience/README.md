# Campaign 14: Visual Experience Compilation, campaign 1 (foundations and native motion)

Operator decision (2026-12-20): foundations plus native motion. #456 is parked; main is merged into it after each PR.

The Campaign 13 comparison (`docs/evidence/campaign-13/20261219-live-vs-compiled/`) measured the compiled QAP site above the live site: 61 to 8 layout findings and 46 to 0 accessibility violation nodes. The live site still looks richer. The compiled templates have one generic four-node figure and almost no motion. This campaign gives compiled sites depth and motion from a closed, qualified capability vocabulary. That motion is native CSS only, served under a strict CSP with static fallbacks, and proven by a motion probe. The Semantic Compiler does not change, and no runtime dependency is added.

## Order

| PR | Scope | Status |
|---|---|---|
| 1 | Wave 0 witness, capability census, gap register (this file) | this PR |
| 2 | Strict CSP on the compiled shell; no inlined script or style (W0-G1); M5-WIT-G05 | planned |
| 3 | Capability registry and `Figure` dispatch | planned |
| 4 | `section.scene` and CSS-only capabilities `layered-parallax@1`, `scroll-reveal@1`, `kinetic-heading@1` | planned |
| 5 | Motion qualification probe beside the stable harness | planned |
| 6 | Bounded motion mutations; authoring seam behind its opt-in | planned |
| 7 | `l9-showcase` fixture client and a QAP v2 challenger | planned |

## Capability census at `origin/main` 88ea9f79

| Finding | Evidence |
|---|---|
| Capability references are validated by pattern only and select nothing. `Figure` always draws the node graph. One capability is named by specs: `relationship-graph-illustration@1`. | `schemas/presentation-spec.schema.json` `$defs/capability_ref`; `templates/sce-gdr-02/src/components/Figure.astro.template` |
| Motion vocabulary is `visual_system.motion.policy` (`none`, `subtle`, `scroll_linked`). Its only effect is the scroll progress bar. | `templates/sce-gdr-02/src/styles/global.css.template` |
| Every visual harness forces reduced motion. | `src/validation/visual-regression.ts`, `src/validation/rendered-layout/probe.ts`, `scripts/c11/evidence.ts` |
| The compiled `vercel.json` has no headers and the layout has no CSP meta (M5-WIT-G05). Inline styles were removed in #491. | `templates/sce-gdr-02/vercel.json.template`; `src/build-sandbox/shell-policy.ts` |
| A normal run cannot ship an authored presentation. The plan builds `DesignIntelligenceStage()` without `presentationAuthoring`, and the run request keeps the committed presentation input. | `src/pipeline/FactoryExecutionPlan.ts`; `src/realization/runCompileRequest.ts` |
| The mutation catalog has four spacing mutations and none for motion. | `src/campaigns/presentation-mutations.ts` |

## Wave 0 witness: the compiler suffices

`tests/unit/c14-wave0-witness.test.ts` derives a scratch request from the committed Replay Plumbing request. It adds four outputs:

- a component with a processed `<script>`, through `l9.binding/templated-text@1`;
- a stylesheet, through `l9.binding/templated-text@1`;
- a page that uses both;
- a PNG, through `l9.binding/opaque-asset@1`.

At compiler 0.23.0 (`d3b87e5`), measured 2026-12-20 locally:

- two clean compiles are byte-identical;
- every realized file equals its template, and the asset matches byte for byte;
- Astro builds the tree and ships the asset unchanged;
- the component script is emitted as one external module under `/_astro/`.

No compiler gap is filed.

## Documentation checked (Context7)

- **Astro** (`/withastro/docs`, client-side scripts; directives reference):
  - A `<script>` with no attributes is processed, bundled as `type="module"` and deduplicated.
  - **When the bundle is small enough it is inlined into the HTML.** `is:inline` and `define:vars` always inline.
  - `build.inlineStylesheets` defaults to `auto`, which inlines stylesheets under `vite.build.assetsInlineLimit` (4 KiB). That limit also governs script inlining.
- **CSS scroll-driven animations** (`/mdn/content`, `animation-timeline`, `view()`, `animation-range`):
  - A view progress timeline tracks an element's visibility in its nearest scroller.
  - `animation` must be declared before `animation-timeline`, so the shorthand does not reset it.
  - The finished state belongs in an early keyframe, because 100% is reached as the element leaves the view.
  - Browser support was not established from these pages; it stays UNKNOWN. Capabilities gate on `@supports (animation-timeline: view())`, and a static fallback with the same layout is the default.

## Gap register

| Id | Gap | Owner | Closed by |
|---|---|---|---|
| W0-G1 | With the shipped `astro.config.mjs.template`, Astro inlines any processed script or stylesheet under 4 KiB. An inline `<script>` or `<style>` breaks the strict CSP and is refused by the sandbox post-build validator (`src/build-sandbox/postvalidate.ts`). Today's pages pass only because `global.css` is larger than the limit and the shell has no script. | Website-Bot shell template | PR 2: `build.inlineStylesheets: "never"` and `vite.build.assetsInlineLimit: 0`, with a test that a small component script and stylesheet are emitted as files |
| W0-G2 | The compiled shell sends no Content-Security-Policy (M5-WIT-G05). | Website-Bot shell template and realization input | PR 2 |
| W0-G3 | CSS scroll-driven animation support outside Chromium is UNKNOWN. | Website-Bot capabilities | PR 4: `@supports` gate, static fallback; PR 5 probes the fallback |

No Semantic Compiler gap.
