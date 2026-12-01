# DES-1 PR 1: before and after (call to action, D15)

Website-Bot #378 at the commit in `outcome.md`, built from the offline replay re-recorded against the D15 spec (`../20261201-qap-rerecord-1/outcome.md`). 0 provider calls, 0 USD. Before is `../20261201-qap-gallery-3`. The visual system changes are PR 2 (#379), so the heroes here are still the old lavender block. No baseline is set.

| Before | After | Where |
|---|---|---|
| No page had a button or any way to respond | A "Get AI Here" button in the header on every page, leading to `/contact`, at desktop and mobile | every `*--fold.png`, top right |
| Heroes had no action | "Get AI Here" under the hero copy on every page. On `/contact` it jumps to the contact action on the same page | every `*--fold.png` (on mobile, below the hero copy in `*--mobile--full.png`) |
| Closing CTA panels had no action | The panel links to `/contact`, with "Get AI Here" as its button | the closing panel of `/`, `/crm-transformation`, `/revops`, `/how-it-works` (`*--full.png`) |
| `/contact` said online booking and a contact form were unavailable and contact details were unpublished | The copy gives the verified email and invites a first conversation. An "Email Quantum AI Partners" card follows the page's sections, with a visible `mailto:` link to ib@quantumaipartners.com. No form is shown or promised, because the Cognito embed address is not yet supplied | `contact--desktop--full.png`, `contact--mobile--full.png` |

## What still looks weak

- The inner-page hero is still the flat lavender block with black text; PR 2 replaces it. Over that block, the hero's "Get AI Here" button is inverted (black with violet text).
- The footer still shows the route-key headings ("HOME", "CONTACT", "REVOPS"); PR 2 replaces them.
- On mobile the header shows the logo, the button and the menu, with no company name: the lockup is PR 2.
- `/contact` states the email twice, once in the copy and once in the card. Both are true. The card is the action; the copy is SEO-Bot's text built from the verified fact.
