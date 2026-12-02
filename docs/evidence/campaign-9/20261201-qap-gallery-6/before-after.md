# DES-1 PR 2 on PR 1: the combined design

This is Website-Bot #379 after merging #378's head, which carries the D15 spec and the re-recorded QAP fixtures (`../20261201-qap-rerecord-1/outcome.md`). It was built from the offline replay with 0 provider calls and 0 USD. This is the first gallery showing both changes together. No visual baseline is set (D16).

Read it beside:

- `../20261201-qap-gallery-3`, the design before DES-1;
- `../20261201-qap-gallery-4/before-after.md`, which lists each PR 2 change with its page and viewport (captured before stacking, without the button);
- `../20261201-qap-gallery-5/before-after.md`, PR 1 alone (call to action on the old heroes).

## What this gallery adds to those

| What | Where |
|---|---|
| "Get AI Here" in the header on every page, beside the wordmark. On mobile the wordmark wraps to two lines instead of being cut off | every `*--fold.png` |
| "Get AI Here" in every hero, on the unified dark hero | every `*--fold.png`; on mobile, below the hero copy |
| Every closing panel ends in a "Get AI Here" button inside the card | the closing panel in `home`, `crm-transformation`, `revops` and `how-it-works` `*--full.png` |
| `/contact`: "How to get in touch" gives the verified email, then a contact card with a visible `mailto:` link to ib@quantumaipartners.com, before the related pages. The page shows and promises no form | `contact--desktop--full.png`, `contact--mobile--full.png` |

## What still looks weak

- `/how-it-works` still renders three single-block callouts in a row. Its copy names "the graph shown here", but no graph is drawn on that page.
- Inner pages carry no imagery, and the palette is unchanged.
- `/contact` states the email twice, once in the copy and once in the card. Both are true.
- The closing panels on desktop still leave the right side of the card empty beside the copy and button.
- Mobile pages remain long.
