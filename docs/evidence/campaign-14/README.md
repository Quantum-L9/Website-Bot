# Campaign 14: visual experience compilation (foundations and native motion)

Campaign 14 turned the compiled site's visual layer into a closed vocabulary of registered
capabilities. It added:

- a strict CSP on the compiled shell;
- a capability registry with dispatch;
- `section.scene` with three CSS-only motion capabilities;
- a motion qualification probe;
- motion in the learning loop.

It then compiled a showcase that uses every capability and a QAP challenger with motion.

The Semantic Compiler was not changed: its pin stays 0.23.0. No AI-authored Astro, HTML, CSS or JS
was used, and nothing was edited after compile. Spend: $0.

The plan, gap register and findings are in
[`docs/campaigns/campaign-14-visual-experience/README.md`](../../campaigns/campaign-14-visual-experience/README.md).

## Records

| Record | What it holds |
|---|---|
| [Final builds](20261220-final-builds/outcome.md) | The v3 challenger and the showcase as shipped, after drift, the scene image layer and the image-plane fix: every probe, every route at both widths with motion frames, and two isolated preview deployments with the production baseline before and after |
| [QAP v3 episode](20261220-qap-v3-episode/outcome.md) | The v3 challenger through the campaign loop with the motion evaluator: 4 compiles, champion C2, correct block; lab vitals for the champion |
| [Showcase and challenger](20261220-showcase-and-challenger/outcome.md) | QAP v2, the v3 challenger and the showcase under the same checks. It also has v2 \| v3 side-by-side first viewports, every route at both widths with motion frames, and two isolated preview deployments with the production baseline before and after. |

## PRs

| PR | Scope |
|---|---|
| #493 | Wave 0 witness, capability census, gap register |
| #494 | Strict CSP on the compiled shell; no inlined script or style |
| #495 | Capability registry and `Figure` dispatch |
| #496 | `section.scene`; `layered-parallax@1`, `scroll-reveal@1`, `kinetic-heading@1` |
| #497 | Motion qualification probe |
| #498 | Motion in the learning loop; a run's authored presentation reaches its compile request |
| #499 | `l9-showcase` and the QAP v3 challenger |
| #500 | Evidence for #499 |
| #501 | Authoring seam: plan selection on the compiler path; the authoring request lists the registry |
| #503 | Motion probe: static fallback identity, long-frame budget; motion in W6 evidence |
| #504 | `drift`; a scene image layer generated once by the real image stages on replay |
| this PR | QAP v3 through the campaign loop; final builds and previews; image planes cover their scene |

## Quality

| Check | Live site (Campaign 13) | QAP v2 | QAP v3 challenger | Showcase |
|---|---|---|---|---|
| Layout findings | 61 | 7 | 7 | 2 |
| axe nodes (reduced motion / motion allowed) | 46 / not run | 0 / 0 | 0 / 0 | 0 / 0 |
| Motion probe (final builds) | — | no scenes | PASS, 0 findings | PASS, 0 findings |
| Fallback identical to reduced motion | — | — | every route | every route |

## Open

- **Plan order (W0-G4, W0-G5).** Open when this evidence was recorded; closed since by the
  `presentation-authoring` stage, which authors after the content is accepted and before a picture is
  planned.
- **Photography.** The challenger has no photography; adding it needs generated images (paid).
- **Other browsers.** Only Chromium is measured; other engines get the static fallback by design.
- **Rendering.** Evidence was rendered with Chromium 158.0.8127.88, this container's build.
