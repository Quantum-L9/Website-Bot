# Factory-seam feasibility proof (offline, disposable)

**Outcome:** a single generic seam (blueprint → derived composition → trusted-shell placement) reproduces two dissimilar briefs and responds to held-out perturbations with no client-specific code. **AT1 SURVIVED. AT2 SURVIVED. AT6 SURVIVED in prototype.** **AT3 is INCONCLUSIVE, leaning BROKEN for the strong claim.** The seam produces compositions that are distinct but combinatorial. It does not produce original ones, and the DOM is identical across compositions.

Base: Website-Bot `0e4b0a1d7d28fa6864a624bc15380b32b37e1a45`, exported with `git archive` to `factory/wb` and `factory/pristine`. The product repo has no changes (`git status` shows 0 entries), and no commit, push, deploy or provider call was made.

## What each artifact is

| Kind | Artifact | Status |
|---|---|---|
| **Prototype code (the seam)** | `seam.diff`: 10 product files, about 490 added lines, plus 2 new tests and 1 updated test fixture | written in scratch and unit-tested. Not merged and not reviewed. |
| **Pipeline-generated (real repo functions)** | `out/*/website-build-blueprint.json`, compiled through `compileWebsiteBuildBlueprint` on the first-party path, reproduced call for call from `CompetitiveIntelligenceStage.sealFirstPartyBlueprint` | real compiler, real V2 gates (`assertWebsiteBuildBlueprintV2`, provenance, route-set) |
| **Pipeline-recorded content** | QAP copy is from `fixtures/replay-qap/seo-bot/04-structured-content.json`, SEO-Bot's recorded output, used verbatim | recorded, not live |
| **Authored content** | SIP copy is from `harness/content.ts`, written only from facts in the SIP example spec | placeholder. It is **not** SEO-Bot output. |
| **Authored inputs** | the composition tokens for every case. For SIP, also the whole `client_vision` block, because the example declares `design.status: pending` and has no `client_vision`. | hypothetical client decisions, labelled in `harness/cases.ts` |
| **Mirror render (not Astro)** | `out/*/dist/**` from `harness/render.ts` | Astro is **not installed** anywhere offline, and installs were prohibited. The edited `.astro` files are therefore **NOT compiled**. The mirror emits the same markup shape and calls the real functions listed below. |
| **Validated pipeline output** | none | `astro build`, `SiteAssemblerStage.execute`, visual QA and the e2e replay were **NOT RUN** |

The mirror renderer calls these real functions: `placementAttributes` and `isSignatureSection` (seam), `resolveSectionRenderer`, `normalizeComponentName`, `primaryNavigationFor`, `conceptualIllustrationMarkup` and `illustrationFitsVertical`. It also loads the real `global.css` and `composition.css`. `tokens.css` is reproduced from the `writeProject` template.

## AT1 — Can blueprint V2 carry composition losslessly? **SURVIVED, with a vocabulary addition owned by Website-Bot**

`src/presentation/derive-composition.ts` defines `deriveComposition(blueprint) → SiteComposition`. It is pure and deterministic: the same input gives the same digest, a different input gives a different digest, and the output carries a digest of the blueprint payload. It reads only these sources:
- the closed tokens `composition.<axis>:<value>` in `design_direction.principles` and in `strategy.experience_attributes`;
- route and section order, `component_class` and `objective`;
- the `slot_id` values in `visual_requirements`.

It fails closed on any of the following:
- an unknown axis;
- an unsupported value;
- two different values for the same axis;
- a token that is both desired and rejected;
- a signature that names a slot the blueprint does not own;
- a malformed token.

**Evidence:**
- My offline compile of the unmodified QAP spec gives `website_build_blueprint:8e5664a2…c67f`. That is byte-identical to the blueprint id in the recorded replay request (`fixtures/replay-qap/record/requests/structured-content.json`). The test asserts this.
- The tokens travel from `client_vision.visual_preferences` through the WBV2-019 ladder (`resolveDesignDirection`), `assertNoRawExpressionTransfer` and `assertWebsiteBuildBlueprintV2` without change. No bot-interop schema change is needed.
- Unmodified QAP and unmodified SIP both derive the legacy shell with all four axes defaulted. This shows free text such as `wide_cinematic_presentation` is never interpreted, which is the correct WBV2-020 behaviour.

| Material decision | Expressible today? | How |
|---|---|---|
| Chapter structure (order, identity, objective) | **Yes, losslessly** | already owned by the blueprint: `routes[].sections[]` |
| Signature visual binding | **Yes** | a token naming an existing `visual_requirements[].slot_id`, validated against the blueprint |
| Brand placement | **Only through the token vocabulary** | the existing fields are free strings. Today's QAP blueprint says nothing about "centered logo". That decision lives only in operator chat (direction A). |
| Navigation placement | **Only through the token vocabulary** | same as brand |
| Rhythm (global) | **Only through the token vocabulary** | same as brand |
| Rhythm or treatment per section | **No** | `pattern_refs` must point into the `PatternPortfolio`, which is empty on the first-party path, and sections have no free-placement field |
| Composition guidance for imagery | partly | `composition_guidance` is compiler-hardcoded prose ("trade and locality"), used only for image-generation prompts. It is not a placement carrier, and it is wrong for QAP. |

**The smallest addition owned by Website-Bot:**
- a closed composition vocabulary in `astro_template/src/lib/composition.ts`, carried inside the existing `principles` and `experience_attributes` string fields, with no new authority;
- compiler-side validation so a bad token fails at blueprint seal time, not at render time. This is not done in the prototype, where validation happens in `deriveComposition`.

The repo already has a precedent for this pattern: the `template: "layout:<variant>"` token in `SiteAssemblerStage.routeLayout`, which fails closed. The difference is that `routeLayout` reads the spec directly rather than the blueprint, which is a small WBV2-020 inconsistency in its own right.

## AT2 — Semantic data separated from visual placement? **SURVIVED**

`BaseLayout.astro` adds `{...placementAttributes(siteConfig.composition)}` to `<html>`. `SectionRenderer.astro` adds one hidden marker element, `.cmp-signature-anchor`, before the signature section only. All placement lives in `composition.css` and is keyed on `data-cmp-*` attributes. Head, canonical, JSON-LD, nav items, CTA, contact and footer markup are not edited. A default composition emits no attribute, so legacy output is unchanged.

**Evidence** (`out/evidence.json`): across all pages, I stripped only the `data-cmp-*` attributes and the marker, then hashed the HTML.
- For QAP's 5 pages and SIP's 9 pages, the stripped hash is the same for all three cases. QAP gives `2204affc…`, which equals the unmodified hash, and SIP gives `448a701f…`. The raw hashes are distinct three ways in both.
- So brand moves to a centered masthead and nav moves to a bottom dock or side index while title, canonical, nav labels and hrefs, CTA label and href, and copy stay byte-identical.

**Grep proof:** added non-test lines in `seam.diff` contain 0 matches for `quantum|qap|supplemental|insurance|client_?id|clientId|business_?name|vertical|scrap`. The scope name `@quantum-l9` was excluded from the search.

**Caveat:**
- Placement is CSS over a fixed DOM order. That keeps accessibility order stable, but it cannot express a structural change, for example a brand element placed after the hero.
- The `popover` override for the dock and side index was not tested for keyboard behaviour.

## AT3 — Materially different compositions from dissimilar briefs through one mechanism? **INCONCLUSIVE, leaning BROKEN for "original"**

- **Second brief:** I searched `Website-Bot`, `SEO-Bot` and the scratch export, with node_modules excluded, and found no Scrap Management source facts. The `SEO-Bot/SECURITY.md` hit is about scraping. SIP (`examples/supplemental-insurance-pros`, a local insurance agency) is therefore the alternate backed by evidence.
- **Same blueprint path:** its blueprint compiles through the same first-party path. All of its component classes resolve through the real `resolveSectionRenderer`.
- **Cases:** 6, namely QAP and SIP × {unmodified control, chosen, held-out perturbation}. Every case has a distinct composition digest, a distinct dist digest and a distinct screenshot set. Screenshots are 24 PNGs in `shots/` and per case in `out/<id>/shots/`.
- **Inputs drive the output:** QAP-A shows a centered masthead with the logo, a bottom dock, editorial two-column chapters and a signature hero band. QAP-perturbed, with identical content, shows a left serif masthead, a numbered side index and alternating bands. SIP-B shows a serif masthead, top bar, alternating rhythm and numbered chapters. SIP-perturbed takes QAP-like placement on SIP content. The composition follows the input, not the client.
- **Why this does not settle AT3:**
  - The output is a choice from 3×3×3×2 placements plus one signature binding. In effect that is a reviewed preset vocabulary, and this is exactly the counterexample AT3 raises.
  - The DOM is identical across compositions. No asymmetric material-flow narrative, new primitive or section-specific structure was produced. Section copy and visuals come from the existing component registry.
  - SIP's lack of a hero image means a statement hero with an empty right half, so it is visibly weak.
- **SIP would not pass the real assembler as-is:** it has a `confirmation` section without `lead_form_action`, so `assertNoPretendInquiry` would throw `pretend-inquiry`. It also has unresolved contact and compliance `wom_flags`. This is a property of the example spec, not of the seam.

**Visual defects observed** (not scored):
- the bottom dock covers hero body text at the 1440 fold;
- the centered masthead pushes the H1 below the fold;
- full-page screenshots show the fixed dock mid-page, which is a capture artifact;
- the SIP `editorial-wide` hero stays left-weighted against centered text.

## AT6 — Review bound to rendered bytes; negative control? **SURVIVED (prototype)**

`src/campaigns/render-proof.ts` provides `computeRenderProof` and `verifyRenderProof`. It records a source digest, a dist digest, a per-file screenshot set digest, the mutation-plan digest and a self-digest, and recomputes them from disk at verification time.

`runner.ts` `championReviewableOutcome` now computes `build_passed` and `artifact_lineage_passed` from the verified proof instead of the literal `true`. A missing `renderEvidence` dependency fails closed. `CampaignDeps.renderEvidence` is optional in the type.

**Tests** (`node --import tsx --test`):
- `tests/unit/render-proof-binding.test.ts`: **7/7 pass**.
  - Positive control: REVIEWABLE.
  - **Negative control:** a valid mutation-plan digest with no rendered output gives reasons `[dist-empty, dist-has-no-page, screenshots-absent]` and the run is not REVIEWABLE.
  - A missing dependency produces the watch event `RENDER PROOF REJECTED C0: render-evidence-absent`.
  - A swapped screenshot, a rebuilt or deleted dist, a foreign candidate or plan, and a forged field are each rejected.
- `tests/unit/derive-composition.test.ts`: **4/4 pass**.
- `tests/unit/learning-plane-runner.test.ts`: before the fixture update, **3/6 failed**, as expected. Those REVIEWABLE tests now lacked rendered evidence, which is a fixture defect under the new contract. I fixed the fixture to supply real on-disk evidence. No assertion was weakened, and it now passes **6/6**.
- Nearest groups: `website-build-blueprint-compiler`, `wb-glue-01-redesign-assembly`, `learning-plane-reviewable-determinism`, `design-intelligence` and the two new files pass **54/54**. `site-assembler` and all `learning-plane-*` pass **62/62**.
- `tsc --noEmit -p tsconfig.json`: **1 error**, `packages/infisical-config/src/secrets.ts` cannot find `@infisical/sdk`. That is an environment defect: the package is absent from node_modules and the file is untouched. The seam files produce 0 errors.
- The full suite, `npm run verify:all` and `e2e:replay:qap` were **NOT RUN**.

Each of the 6 cases is bound by `out/<id>/render-proof.json` and passes `verifyRenderProof`.

**Residual gap:** `reviewableOrExhaustedOutcome` still returns REVIEWABLE for a manifest that was already persisted as `reviewable`, without re-verifying the proof. That is the resume path. `campaign_confidence_sufficient` is still the literal `true`. Reviewability by machine stays separate from human creative acceptance.

## Digests

| Input | sha256 |
|---|---|
| QAP spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml` | `9a6f6b4d3f6980dc6bd45a78039ebfb3d052ac22152667155fa37cc4e9fd7bc5` |
| SIP spec `examples/supplemental-insurance-pros/domain_spec.normalized.yaml` | `b3488be1f897f18b98fec409ba0c6fe5714b992c1d5e7921506bb29299768f7f` |
| Recorded QAP content `fixtures/replay-qap/seo-bot/04-structured-content.json` | `dcfe7df98274da24fd23f7cf60b62445f5efd33cefcce5683af51d8ec0c688ed` |
| Locked logo, bytes unchanged | `0da4b5b16334950e2fc9bd955ca695b43644c15068761f76bb4e9baa51f89b02` |
| `seam.diff` | `ab60f78646ad8fa1a3594e150e79ded898aa6aba849a65267f4a927c0d40c6c4` |

| Case | blueprint payload | composition | dist | screenshot set |
|---|---|---|---|---|
| qap-unmodified | `8e5664a2…c67f` | `5acfddda…5aec` | `26d4888a…be75` | `bb67f4e9…619e` |
| qap-A | `db2d1617…b5e0` | `e85b2701…ec66` | `31d8193a…dd29` | `afde5f5e…e343` |
| qap-perturbed | `3ca0190b…2816` | `d01a7541…111e` | `570a4b0c…8bd0` | `5724978f…86a9` |
| sip-unmodified | `ca542621…4d7e` | `771c9368…23ca` | `d133c485…b3ce` | `c67a9234…a9cbc4` |
| sip-B | `988778f4…9b92` | `50297aa8…35a5` | `f1c0c0fe…d923` | `5f03d63a…91d9` |
| sip-perturbed | `d5355b98…07f5` | `a91caa8e…54c2` | `62395643…4d14826` | `fd53dd17…2bce` |

Full values are in `out/evidence.json`. Compile output is deterministic: two runs produce identical logs. Screenshot byte-determinism was not tested.

## Unresolved architecture decisions

1. **Where composition decisions enter.** Through `client_vision` in the spec, as here, or through accepted design-reference intelligence. Either way the QAP spec must be amended, and the replay README shows an amended spec changes `domain_spec_digest`. That means the **replay fixtures would need re-recording**, which is forbidden to product lanes today.
2. **Closed vocabulary or a sandbox.** The vocabulary is safe and auditable, but it is a catalog, so AT3's original-composition bar is not met. Original structure needs either new reviewed primitives per brief or generated code under a sandbox, and no sandbox exists.
3. **Where token validation lives.** Seal time (the compiler) or derivation time (`deriveComposition`, as in this prototype). This also raises whether `routeLayout` should move from reading the spec to reading the blueprint.
4. **Structural placement.** CSS over a fixed DOM is enough for the dock, side index and masthead. It is not enough for reordered chapters or for brand-after-hero layouts.
5. **AT6 completion.** Re-verify the proof on resume, replace `campaign_confidence_sufficient: true`, and decide where the real Astro `src`/`dist` and screenshots are produced inside `buildIncrementally`.
6. **Content for a second brief.** SIP needs SEO-Bot content and resolved contact and compliance facts before it can pass the real pipeline.

## Layout

All paths are under `/tmp/claude-0/s/252369128677/scratchpad/factory/`:
- `harness/` holds `cases.ts`, `compile.ts`, `content.ts`, `render.ts`, `shots.ts`, `evidence.ts` and `renderers.ts`;
- `out/<case>/` holds the spec input, blueprint, composition, dist, shots and render proof;
- `shots/` holds the screenshots;
- `seam.diff` is the prototype diff.

`interop/` is a scratch `tsc` emit of `packages/bot-interop`. It was needed because the shared node_modules has no `dist`. It emitted despite type errors in its own tests.
