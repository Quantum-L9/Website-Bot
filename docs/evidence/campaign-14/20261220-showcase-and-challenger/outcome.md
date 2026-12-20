# Campaign 14: the L9 Visual Capability Showcase and a QAP v3 challenger

## Run

| Field | Value |
|---|---|
| Run | `20261220-showcase-and-challenger`, 2026-12-20 (UTC), coding agent (no CTO lane) |
| Purpose | Campaign 14 PR 7 acceptance: a compiled site that uses every registered visual capability, and a QAP challenger with native motion, measured against v2 and the live site under identical checks |
| Revisions | Website-Bot `main` at `7ddc0dea` (#499); l9-semantic-compiler 0.23.0 at `d3b87e5dc3159f83d8d020faba82e8a8220f739e` |
| Mode and input | Replay. Spend: $0, with no provider call. Inputs: the [v3 presentation spec](../../../../semantic/sce-gdr-02/presentation/quantumaipartners_com.v3.presentation.yaml) and the [showcase presentation spec](../../../../semantic/sce-gdr-02/presentation/l9-showcase.v1.presentation.yaml), compiled through `templates/sce-gdr-02`. No realized file was edited by hand. |
| Result | Completed. Every probe passed; both previews are READY. |
| Failure | None in the final run. One defect was found and fixed while building it (see below). |

## Identities

| Item | Value |
|---|---|
| QAP v2 (the C4 lineage, no motion) | output `sha256:5b3da9db…6f93681`, receipt `sha256:15c5fcba…6b9e02` |
| QAP v3 challenger | output `sha256:e7dd3771…31dcd83`, receipt `sha256:9b243de1…6abfa3`; built artifact: 17 files, tree sha256 `06b88311…e1b4711` |
| Showcase | output `sha256:63e632c4…4e54d307`; built artifact: 9 files, tree sha256 `2e7a63e1…b3d133a81` |
| Browser | Chromium 158.0.8127.88 |

The builds here are byte-identical to the builds measured for #499.

## What the two sites are

### QAP v3 challenger

v3 differs from v2 only in the scenes and the motion policy, and
[`tests/unit/c14-showcase.test.ts`](../../../../tests/unit/c14-showcase.test.ts) holds it to that:

- the motion policy is `scroll_linked`;
- the first section of each route is a `layered-parallax@1` scene (generated field planes, far and
  mid, medium intensity);
- middle sections without a figure get a low-intensity `scroll-reveal@1`.

The copy, the order and the tokens are unchanged.

### Showcase

The showcase home page uses:

- `kinetic-heading@1` on the hero;
- `layered-parallax@1` with three planes (far, mid and near) at high intensity;
- `scroll-reveal@1`;
- `relationship-graph-illustration@1`, captioned "Conceptual illustration".

The contact page uses a low `kinetic-heading@1` above the lead form. The copy is placeholder text,
and the form posts to a reserved `showcase.example` address. No form was submitted.

## Measurements

The same code runs on every site. Each site is measured at 1440×900 and 390×844 on every route.

| Probe | Code | Run |
|---|---|---|
| Layout probe and checks | [`src/validation/rendered-layout`](../../../../src/validation/rendered-layout) | reduced motion |
| Site quality | [`src/validation/site-quality`](../../../../src/validation/site-quality) | — |
| axe-core WCAG 2.0, 2.1 and 2.2 A/AA | — | twice: with reduced motion, and with motion allowed |
| Motion probe | [`src/validation/motion-probe.ts`](../../../../src/validation/motion-probe.ts) | motion allowed; each scene scrolled through five positions |

| Dimension | Live site (Campaign 13) | QAP v2 | QAP v3 challenger | Showcase |
|---|---|---|---|---|
| Layout findings | 61 | 7 (gap excess) | 7 (gap excess) | 2 (gap excess) |
| Site quality | not run | PASS, 0 warnings | PASS, 0 warnings | PASS, 0 warnings |
| axe nodes, reduced motion | 46 | 0 | 0 | 0 |
| axe nodes, motion allowed | not run | 0 | 0 | 0 |
| Motion probe | not applicable | NO_SCENES | PASS: 32 scene observations, 0 findings | PASS: 8 scene observations, 0 findings |

A scene observation is one scene on one route at one viewport.

The live-site figures are Campaign 13's, measured with the same layout code and axe rules
([record](../../campaign-13/20261219-live-vs-compiled/README.md)). The live site was not measured
again, and nothing was sent to it.

The challenger adds motion and keeps every v2 measurement. Its layout findings, site quality and
axe results equal v2's. The motion probe finds no plane out of depth order, no hidden or
incomplete content, no covered call to action and no layout shift.

### What the motion probe saw on the showcase home (desktop)

| Plane | Offset at the five scroll positions (px) |
|---|---|
| far | −79.0, −39.5, 0.0, 39.5, 79.0 |
| mid | −47.4, −23.7, 0.0, 23.7, 47.4 |
| near | −23.7, −11.9, 0.0, 11.9, 23.7 |

The far plane moves most and the near plane least, in depth order. The kinetic heading is
unclipped at every position, and reveal content stays at opacity 1.

The full results are in `receipts/measure-*.json` and `receipts/measure-*.quality.json`.

## Gates

| Gate | Verdict |
|---|---|
| Unit suites c11–c14 on the #499 head | 408 pass, 0 fail, 15 recorded to-dos |
| CI on #499 (Analyze (central Core), Site quality, E2E REDESIGN, Gate 5, CodeQL, Biome and the rest) | all passed |
| M1 reproducibility | committed from the `regen-m1-evidence` CI artifact, byte for byte |
| Preview file check | every built file is deployed with the same sha1 (v3: 17 of 17; showcase: 9 of 9) |
| Production unchanged | the protected project's production deployment and domains equal Campaign 13's baseline, before and after both deploys |

No gate was waived.

## A defect this run found and fixed

With motion allowed, axe first reported 114 `color-contrast` nodes on the challenger. The cause was
the reveal animation, which faded content in from opacity 0.4. Reveal now moves content with a
transform only, and never changes its opacity. axe now reports 0 with motion allowed, and
[`tests/unit/c14-scenes.test.ts`](../../../../tests/unit/c14-scenes.test.ts) refuses any opacity
keyframe.

## Preview deployments (isolated, preview target)

| Site | Deployment | Inspector |
|---|---|---|
| QAP v3 challenger | `dpl_5NtvxuChvbfdmGh8aVp5E2jBLmpN`, `qap-compiled-preview-9yureijei-igor-beylins-projects.vercel.app` | [open](https://vercel.com/igor-beylins-projects/qap-compiled-preview/5NtvxuChvbfdmGh8aVp5E2jBLmpN) |
| Showcase | `dpl_AfGFqdTyg2L4ydumMLNMSANJfbys`, `qap-compiled-preview-efy1vdb9c-igor-beylins-projects.vercel.app` | [open](https://vercel.com/igor-beylins-projects/qap-compiled-preview/AfGFqdTyg2L4ydumMLNMSANJfbys) |

- **Project:** both are in the isolated project `qap-compiled-preview`
  (`prj_7JrZJJv46oR2YjlBLN5sTpfwBA6a`), which has no custom domain.
- **No production target:** both have target `null` and no alias. They behave as previews, not as
  that project's production deployment.
- **Behind login:** an anonymous request to either URL is redirected to Vercel's SSO login.
- **Live site untouched:** the QAP production project (`prj_lFpETpP7YTEw418Qpqpi34cvsfIB`) was only
  read. Its production deployment is still `dpl_BWY5huMYFEmE2YFoBQvW6py3MgFd`, with the same three
  domains ([before](receipts/production-baseline-before.json),
  [after](receipts/production-baseline-after.json)).
- **CSP:** the previews are static uploads of the built `dist`. The compiled `vercel.json` header
  therefore does not apply there; the page's own `<meta http-equiv="Content-Security-Policy">`
  does. This is the same as the Campaign 13 preview.

Receipts: [`preview-deployment-v3.json`](receipts/preview-deployment-v3.json) and
[`preview-deployment-showcase.json`](receipts/preview-deployment-showcase.json). Each lists every
deployed file with its sha1 and sha256.

## Screenshots

### Side by side

[`side-by-side/`](side-by-side) shows the first viewport of every QAP route, v2 on the left and the
v3 challenger's static fallback on the right, at both widths.

| Route | Desktop | Mobile |
|---|---|---|
| Home | [desktop](side-by-side/home-desktop.jpg) | [mobile](side-by-side/home-mobile.jpg) |
| CRM Transformation | [desktop](side-by-side/crm-transformation-desktop.jpg) | [mobile](side-by-side/crm-transformation-mobile.jpg) |
| AI RevOps | [desktop](side-by-side/revops-desktop.jpg) | [mobile](side-by-side/revops-mobile.jpg) |
| How It Works | [desktop](side-by-side/how-it-works-desktop.jpg) | [mobile](side-by-side/how-it-works-mobile.jpg) |
| Contact | [desktop](side-by-side/contact-desktop.jpg) | [mobile](side-by-side/contact-mobile.jpg) |

![Home, v2 and v3, desktop](side-by-side/home-desktop.jpg)

### Every route

[`screenshots/`](screenshots) holds every route of QAP v2, QAP v3 and the showcase. Names are
`<site>-<route>-<view>.jpg`:

| View | Shows |
|---|---|
| `desktop-static`, `mobile-static` | the full page with reduced motion, which is the static fallback |
| `motion-enter`, `motion-middle`, `motion-leave` | at desktop with motion allowed, the route's first scene as it enters, crosses and leaves the viewport. For v2, which has no scene, the first section. |

![Showcase home, desktop](screenshots/showcase-home-desktop-static.jpg)

## Subjective, kept apart from the measurements

- The challenger's hero now has depth: two generated field planes move at different speeds behind
  the heading, and later sections slide in. It still reads as a quieter site than the live one,
  which uses photography. No photography was added, because that needs generated images (a paid
  provider call) that this campaign did not make.
- The showcase reads as a demonstration rather than a client site. That is its job.
- The showcase hero heading breaks as "com-piled" at desktop width. This comes from the template's
  `.heading { hyphens: auto }` rule; no probe checks for it.

## Not measured

| What | Why |
|---|---|
| Firefox and Safari | Not run. Where `animation-timeline: view()` is unsupported, the static fallback renders by design. |
| Long-animation-frame budget | Not part of the motion probe. |
| Lab vitals for v3 and the showcase | Not recorded here. |
| The previews in a logged-in browser | Not opened by this run. The deployed files are checked by hash instead. |

## Follow-up

- Photography for the challenger needs a decision on generated images (paid).
- The stray deployment `dpl_2gvrk47sfZUWC3DD1vJ3KEvPvTZW` from Campaign 13 is still that isolated
  project's production deployment. Deleting it is the operator's decision.
