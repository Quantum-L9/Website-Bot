# Campaign 14 final builds: the v3 challenger and the showcase, as shipped

| Field | Content |
|---|---|
| Run | `20261220-final-builds`, 2026-12-20 (UTC), coding-agent lane |
| Purpose | Campaign 14 plan items 7–9: the final v3 and showcase builds after drift and the scene image layer (#504) and the image-plane fix (this PR), measured under identical conditions and deployed as isolated previews |
| Revisions | Website-Bot PR 11 branch at `0e98082a` (main `08e97056` plus this PR); Semantic Compiler 0.23.0 `d3b87e5` |
| Mode and input | Replay, $0. Inputs are the committed realized trees `realized/sce-gdr-02/quantumaipartners_com.v3` (output `sha256:6cf24e81…eaffbae82`) and `realized/sce-gdr-02/l9-showcase` (output `sha256:2b6c3055…1251f1939f`). They are built with the compiler pipeline's `build`. |
| Result | Completed. Both builds pass every probe; both previews are READY. |
| Failure | One, found and fixed in this PR (see below) |
| Measurements | Tables below; full results in `receipts/measure-*.json` |
| Gates | Layout, site quality, axe with and without reduced motion, and the motion probe. Preview files verified by hash, and the production baseline read before and after. |
| Judge reports | None ran |
| Follow-up | Real photography needs generated images (paid), an operator decision |

## Measured, identical conditions

Chromium 158.0.8127.88, 1440×900 and 390×844, every route. The motion probe now runs:

- motion allowed, reduced, and with scroll timelines unsupported (#503);
- the long-frame budget (#503);
- sideways travel for drift (#504);
- whether each image plane covers its scene (this PR).

| Dimension | Live site (Campaign 13) | QAP v3 challenger | Showcase |
|---|---|---|---|
| Layout findings | 61 | 7 (gap excess) | 2 (gap excess) |
| Site quality | not run | PASS, 0 warnings | PASS, 0 warnings |
| axe nodes, reduced motion / motion allowed | 46 / not run | 0 / 0 | 0 / 0 |
| Motion probe | — | PASS: 32 scene observations, 0 findings | PASS: 10 scene observations, 0 findings |
| Fallback identical to reduced motion | — | yes, every route and width | yes, every route and width |
| Blocking long frames | — | 0 | 0 |

The showcase now uses every registered capability with every registered motion kind, including
drift. Its drift scene has a delivered image as its far plane. On the showcase home at desktop, the
drift planes moved sideways at the five positions as follows:

| Plane | Horizontal offset (px) |
|---|---|
| far | −44, −22, 0, 3, 3 |
| mid | −28, −14, 0, 2, 2 |

The far plane moves most. The last two positions repeat because that section ends the page, so the
page cannot scroll it further.

## The defect this run found

The first final screenshots showed a vertical edge inside the drift scene: its image plane stopped at
x = 1325 of a 1440 px section. The cause was in the shell. The global `img { max-width: 100% }` capped
the plane's width, and its left bleed pulled the right edge into view. Field planes fade to
transparent, so only image planes can show an edge.

The fix and its guard:

- **Template.** Image planes bleed 6rem past every side, more than the largest travel, and set
  `max-width: none`.
- **Probe.** The new `motion-exposed-edge` check failed on the pre-fix build, passes on this one,
  and its negative control restores the old rule and fails
  (`tests/unit/c14-motion-fallback.test.ts`).

## Preview deployments (isolated, preview target)

| Site | Deployment | Inspector |
|---|---|---|
| QAP v3 challenger | `dpl_AHvD8Sz5amuc4jssERMVRa5i5p9i`, `qap-compiled-preview-kl7ra7gzm-igor-beylins-projects.vercel.app`; 17 files, tree `1503869b…` | [open](https://vercel.com/igor-beylins-projects/qap-compiled-preview/AHvD8Sz5amuc4jssERMVRa5i5p9i) |
| Showcase | `dpl_6shKytz4Q7REoHXPcn6j58ttS7e8`, `qap-compiled-preview-ov1mh0sd5-igor-beylins-projects.vercel.app`; 10 files, tree `8ba3c232…` | [open](https://vercel.com/igor-beylins-projects/qap-compiled-preview/6shKytz4Q7REoHXPcn6j58ttS7e8) |

- Both are in the isolated project `qap-compiled-preview`, with target `null` and no alias, behind
  Vercel login (an anonymous request is redirected to SSO).
- Every built file is deployed with the same sha1 (`receipts/preview-deployment-*.json`).
- The QAP production project was only read. Its production deployment is still
  `dpl_BWY5huMYFEmE2YFoBQvW6py3MgFd` with the same three domains, before and after
  (`receipts/production-baseline-*.json`).
- No form was submitted.

## Screenshots

`screenshots/` holds:

- every route of both sites as `<site>-<route>-{desktop,mobile}-static.jpg`, the reduced-motion page;
- each route's first scene at desktop with motion allowed, as `…-motion-{enter,middle,leave}.jpg`;
- the showcase's drift section, as `showcase-home-drift-*.jpg`.

![Showcase drift section, motion allowed, middle](screenshots/showcase-home-drift-motion-middle.jpg)

![Showcase home, desktop](screenshots/showcase-home-desktop-static.jpg)

## Subjective, kept apart from the measurements

- Drift reads as a slow diagonal sway behind the invitation. With the image plane at 18 per cent
  opacity it is quiet rather than striking.
- The scene image is a synthetic pattern made for the replay fixture. It proves the image-layer path,
  not the look of real photography.
