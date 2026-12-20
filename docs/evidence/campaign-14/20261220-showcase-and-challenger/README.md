# Campaign 14: the L9 Visual Capability Showcase and a QAP v3 challenger (2026-12-20)

Two new compiled sites. Both are built by the pinned Semantic Compiler from presentation specs
through the shared `templates/sce-gdr-02`; no realized file was edited by hand.

- **The showcase** (`l9-showcase`) is a fixture client that uses every registered capability.
- **The challenger** (QAP v3) is QAP v2 with native motion added.

Spend: $0 (no provider call). No deployment was made.

## Identities

| Item | Value |
|---|---|
| Compiler | l9-semantic-compiler 0.23.0 at `d3b87e5dc3159f83d8d020faba82e8a8220f739e` |
| QAP v2 (the C4 lineage, no motion) | output `sha256:5b3da9db…6f93681`, receipt `sha256:15c5fcba…6b9e02` ([`compile result`](../../../../realized/sce-gdr-02/quantumaipartners_com.v2.compile-result.yaml)) |
| QAP v3 challenger | output `sha256:e7dd3771…31dcd83`, receipt `sha256:9b243de1…6abfa3` ([`presentation spec`](../../../../semantic/sce-gdr-02/presentation/quantumaipartners_com.v3.presentation.yaml), [`compile result`](../../../../realized/sce-gdr-02/quantumaipartners_com.v3.compile-result.yaml)) |
| Showcase | output `sha256:63e632c4…4e54d307` ([`presentation spec`](../../../../semantic/sce-gdr-02/presentation/l9-showcase.v1.presentation.yaml), [`compile result`](../../../../realized/sce-gdr-02/l9-showcase.compile-result.yaml)) |
| Browser | Chromium 158.0.8127.88 |

### What the challenger changes

v3 differs from v2 only in the scenes and the motion policy, and
[`tests/unit/c14-showcase.test.ts`](../../../../tests/unit/c14-showcase.test.ts) holds it to that:

- the motion policy is `scroll_linked`;
- the first section of each route is a `layered-parallax@1` scene (generated field planes, far and
  mid, medium intensity);
- middle sections without a figure get a low-intensity `scroll-reveal@1`.

The copy, the order and the tokens are unchanged.

### What the showcase uses

The showcase home page uses:

- `kinetic-heading@1` on the hero;
- `layered-parallax@1` with three planes (far, mid and near) at high intensity;
- `scroll-reveal@1`;
- `relationship-graph-illustration@1`, captioned "Conceptual illustration".

The contact page uses a low `kinetic-heading@1` above the lead form. The copy is placeholder text,
and the lead-form action is a reserved `showcase.example` address that is never submitted.

## Measured, identical conditions

The same code runs on all three sites. Each site is measured at 1440×900 and 390×844 on every route.

| Probe | Code | Run |
|---|---|---|
| Layout probe and checks | [`src/validation/rendered-layout`](../../../../src/validation/rendered-layout) | reduced motion |
| Site quality | [`src/validation/site-quality`](../../../../src/validation/site-quality) | — |
| axe-core WCAG 2.0, 2.1 and 2.2 A/AA | — | twice: with reduced motion, and with motion allowed |
| Motion probe | [`src/validation/motion-probe.ts`](../../../../src/validation/motion-probe.ts) | motion allowed; each scene scrolled through five positions |

The full results are in [`receipts/`](receipts).

| Dimension | Live site (Campaign 13) | QAP v2 | QAP v3 challenger | Showcase |
|---|---|---|---|---|
| Layout findings | 61 | 7 (gap excess) | 7 (gap excess) | 2 (gap excess) |
| Site quality | not run | PASS, 0 warnings | PASS, 0 warnings | PASS, 0 warnings |
| axe nodes, reduced motion | 46 | 0 | 0 | 0 |
| axe nodes, motion allowed | not run | 0 | 0 | 0 |
| Motion probe | not applicable | NO_SCENES | PASS, 32 scene observations, 0 findings | PASS, 8 scene observations, 0 findings |

A scene observation is one scene on one route at one viewport.

The live-site figures are Campaign 13's, measured with the same layout code and axe rules
([`campaign-13 evidence`](../../campaign-13/20261219-live-vs-compiled/README.md)). The live site was
not measured again, and nothing was sent to it.

The challenger's measured result: it adds motion and keeps every v2 measurement. Its layout
findings, site quality and axe results are equal to v2's, and the motion probe finds no plane out of
depth order, no hidden or incomplete content, no covered call to action and no layout shift.

### What the motion probe saw (showcase home, desktop)

| Plane | Offset at the five scroll positions (px) |
|---|---|
| far | −79.0, −39.5, 0.0, 39.5, 79.0 |
| mid | −47.4, −23.7, 0.0, 23.7, 47.4 |
| near | −23.7, −11.9, 0.0, 11.9, 23.7 |

The far plane moves most and the near plane least, in depth order. The kinetic heading is
unclipped at every position, and reveal content stays at opacity 1.

## A defect this round found and fixed

With motion allowed, axe first reported 114 `color-contrast` nodes on the challenger. The cause was
the reveal animation: it faded content from opacity 0.4. Reveal now moves content with a transform
only, and never changes its opacity. axe now reports 0 with motion allowed, and
[`tests/unit/c14-scenes.test.ts`](../../../../tests/unit/c14-scenes.test.ts) refuses any opacity
keyframe.

## Screenshots

| Name | Shows |
|---|---|
| `*-static` | the full page with reduced motion, which is the static fallback |
| `*-motion-enter`, `-middle` and `-leave` | the first scene as it enters, crosses and leaves the viewport, with motion allowed |

| Page | Static (desktop, mobile) | Motion (enter, middle, leave) |
|---|---|---|
| QAP v2 home | [desktop](screenshots/qap-v2-home-desktop-static.jpg), [mobile](screenshots/qap-v2-home-mobile-static.jpg) | [enter](screenshots/qap-v2-home-motion-enter.jpg), [middle](screenshots/qap-v2-home-motion-middle.jpg), [leave](screenshots/qap-v2-home-motion-leave.jpg) |
| QAP v3 home | [desktop](screenshots/qap-v3-home-desktop-static.jpg), [mobile](screenshots/qap-v3-home-mobile-static.jpg) | [enter](screenshots/qap-v3-home-motion-enter.jpg), [middle](screenshots/qap-v3-home-motion-middle.jpg), [leave](screenshots/qap-v3-home-motion-leave.jpg) |
| Showcase home | [desktop](screenshots/showcase-home-desktop-static.jpg), [mobile](screenshots/showcase-home-mobile-static.jpg) | [enter](screenshots/showcase-home-motion-enter.jpg), [middle](screenshots/showcase-home-motion-middle.jpg), [leave](screenshots/showcase-home-motion-leave.jpg) |
| Showcase contact | [desktop](screenshots/showcase-contact-desktop-static.jpg), [mobile](screenshots/showcase-contact-mobile-static.jpg) | [enter](screenshots/showcase-contact-motion-enter.jpg), [middle](screenshots/showcase-contact-motion-middle.jpg), [leave](screenshots/showcase-contact-motion-leave.jpg) |

![QAP v3 home, desktop](screenshots/qap-v3-home-desktop-static.jpg)

![Showcase home, desktop](screenshots/showcase-home-desktop-static.jpg)

## Subjective, kept apart from the measurements

- The challenger's hero now has depth: two generated field planes move at different speeds behind
  the heading, and the sections below slide in. It still reads as a quieter site than the live one,
  which uses photography and more decoration. No photography was added, because that needs generated
  images (a paid provider call) that this campaign did not make.
- The showcase reads as a demonstration rather than a client site. That is its job: one page shows
  each capability once.

## Not measured

| What | Why |
|---|---|
| Firefox and Safari | Not run. Where `animation-timeline: view()` is unsupported, the static fallback renders by design. |
| Long-animation-frame budget | Not part of this probe. |
| Lab vitals for v3 and the showcase | Not recorded here. |
| A deployed preview | No deployment was made. |
