# Campaign 14: Visual Experience Compilation, campaign 1 (foundations and native motion)

Operator decision (2026-12-20): foundations plus native motion. #456 is parked; main is merged into it after each PR.

The Campaign 13 comparison (`docs/evidence/campaign-13/20261219-live-vs-compiled/`) measured the compiled QAP site above the live site: 61 to 8 layout findings and 46 to 0 accessibility violation nodes. The live site still looks richer. The compiled templates have one generic four-node figure and almost no motion. This campaign gives compiled sites depth and motion from a closed, qualified capability vocabulary. That motion is native CSS only, served under a strict CSP with static fallbacks, and proven by a motion probe. The Semantic Compiler does not change, and no runtime dependency is added.

## Order

| PR | Scope | Status |
|---|---|---|
| 1 | Wave 0 witness, capability census, gap register (this file) | merged (#493) |
| 2 | Strict CSP on the compiled shell; no inlined script or style (W0-G1); M5-WIT-G05 | merged (#494) |
| 3 | Capability registry and `Figure` dispatch | merged (#495) |
| 4 | `section.scene` and CSS-only capabilities `layered-parallax@1`, `scroll-reveal@1`, `kinetic-heading@1` | merged (#496) |
| 5 | Motion qualification probe beside the stable harness | merged (#497) |
| 6 | Motion in the learning loop: a `motion` evaluator, three bounded motion mutations; a run's authored presentation reaches its compile request | merged (#498) |
| 7 | `l9-showcase` fixture client and the QAP v3 challenger; evidence in [`docs/evidence/campaign-14/20261220-showcase-and-challenger`](../../evidence/campaign-14/20261220-showcase-and-challenger/outcome.md) | merged (#499) |
| 8 | Authoring seam: the factory plan selects authoring on the compiler path; the authoring request lists every registered capability | merged (#501) |
| 9 | Motion probe completion: static-fallback and reduced-motion pixel identity, long-animation-frame budget; motion in W6 evidence | merged (#503) |
| 10 | `drift` motion kind; scene image layers generated once through the pipeline on replay | merged (#504) |
| 11 | QAP v3 through the campaign loop; final builds, evidence and previews; image planes cover their scene. Evidence in [`final-builds`](../../evidence/campaign-14/20261220-final-builds/outcome.md) and [`qap-v3-episode`](../../evidence/campaign-14/20261220-qap-v3-episode/outcome.md) | this PR |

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
| W0-G3 | CSS scroll-driven animation support outside Chromium is UNKNOWN. | Website-Bot capabilities | PR 4: `@supports` gate, static fallback. The probe measures Chromium only; other engines get the static composition by design |
| W0-G4 | In the factory plan, design intelligence (where authoring runs) comes before the run receives its SEO-Bot content package, so a normal run cannot author against its own content. Since PR 8 a run selects authoring through `buildFactoryExecutionPlan({ presentationAuthoring, realization })`, with an accepted, pinned content package (as M1 does), and its request carries the authored presentation (PR 6). | Website-Bot plan order | closed by the `presentation-authoring` stage (`src/stages/PresentationAuthoringStage.ts`, selected by `--author-presentation`): it runs in the same run, after the content is accepted and before a picture is planned |
| W0-G5 | Image planning reads the placed pictures from the committed presentation in the request, not from a presentation the run authored. | Website-Bot image planning | closed with W0-G4: planning reads the presentation the run authored, and only when it authored none the committed one |
| W0-G6 | On a build that is not REDESIGN_IMPROVE, image planning does not read the presentation's placed pictures (scene image layers included): slots come only from the DomainSpec's `assets.imageSlots` (`src/stages/ImageAssetPlanningStage.ts` `resolveSlots`). The showcase therefore declares its `/:background` slot in its spec. | Website-Bot image planning | closed with W0-G4: a COPY build also plans the pictures its presentation places, beside its DomainSpec's slots |

No Semantic Compiler gap.

## Findings while building

- **Minifier folds animation longhands.** Astro's CSS minifier merged `animation` and `animation-timeline: view()` into one shorthand, which drops the timeline. Every gated rule uses longhands only (tested).
- **`overflow: hidden` freezes view timelines.** A section with `overflow: hidden` is a scroll container, so it became the nearest scroller of its own planes, and their timelines never advanced. Scene sections use `overflow: clip`. The motion probe's negative control reintroduces the defect and fails.
- **The probe's own defect.** It first read `inset(0px 0% 0px 0px)` as clipped; any all-zero inset now counts as unclipped.
- **The sticky top bar is not motion.** The probe first counted the sticky header as covering a call to action. A call to action counts as covered only when the covering element is a scene's own layer or belongs to another scene.
- **Reveal faded text below contrast.** With motion allowed, the opacity fade from 0.4 gave axe 114 `color-contrast` nodes on the challenger. Reveal is now a transform only; axe reports 0.
- **Import order in `Section.astro.template`.** The PR 4 import order failed Biome's organizeImports in every realized tree. CI lints changed files only, so it surfaced only when PR 7 added new realized trees.
- **Line citations move with their files (PR 8).** The Campaign 11 integration maps cite `file:line` with an anchor. Lines added above an anchor break the citation test, and the parked #456 recomputes the same lines, so the two conflicted on derived data only. Each citation is re-anchored to where its anchor text now is.
- **A lazy image raced the fallback comparison (PR 10).** The showcase's first image plane was still loading in one render when the full-page screenshot fired, so the probe reported load timing as a composition difference. Images are now loaded and decoded before renders are compared.
- **An image plane showed its edge (PR 11).** The template's global `img { max-width: 100% }` capped the drift scene's image plane, pulling its right edge into the scene. Image planes now bleed 6rem and set `max-width: none`; the probe's new `motion-exposed-edge` check guards it.
