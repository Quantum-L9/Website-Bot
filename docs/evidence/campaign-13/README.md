# Campaign 13: beat the live website

Campaign 13 repaired what stopped Campaign 12 (the compiled site shipped none of its fonts), realized two presentation fields the templates had ignored, requalified the committed realizations at Semantic Compiler 0.23.0, and compared the compiled QAP site with the live one. No AI-authored Astro, HTML, CSS or JS, and no post-compile edit. Spend: $0.

## Records

| Record | What it holds |
|---|---|
| [QAP v1 episode](20261219-qap-v1-episode/outcome.md) | The loop on `main` after the repairs: 5 compiles, champion C4, screenshots of every route for C0 and C4 |
| [QAP v2 episode](20261219-qap-v2-episode/outcome.md) | The same loop on the second spec: champion C2, correct block |
| [Live versus compiled](20261219-live-vs-compiled/README.md) | The live site and the challenger under the same checks, side-by-side first viewports, the preview deployment record |
| [Security dispositions](security-461-dispositions.md) | Every finding of nightly issue #461: fixed, or not a defect and why |

## Quality, QAP v1

| Check | Campaign 12 champion (C6) | Campaign 13 C0 | Campaign 13 champion (C4) |
|---|---|---|---|
| Fonts not shipped | 26 | 0 | 0 |
| Mobile nav labels truncated | 0 | 5 | 0 |
| Excess vertical gaps | 6 (266 px) | 26 (4829 px) | 8 (754 px) |

The gap totals are not comparable across the two campaigns one for one: the repaired templates change the hero and the split sections, so the baseline moved.

## Open

- The gap after the first-viewport section on the inner routes: no catalog mutation applies.
- The inner routes show one generic figure where the live site has bespoke illustrations.
- Evidence here was rendered with Chromium 158.0.8127.88, this container's build.
