<!-- L9_META: layer=architecture, role=design_by_blind_preference_adr, status=accepted, version=1.0.0 -->
# ADR-0028: Competing Designs, Decided By Blind Preference

## Status
**Accepted** (2026-12-24, operator: approval of the WB-CREATIVE-INTELLIGENCE-01 plan). Amends the
"client with no existing site" row of
[ADR-0021](ADR-0021-llm-judge-enforcement-and-critique-reports.md) and extends
[ADR-0024](ADR-0024-compiler-only-website-realization.md) and
[ADR-0027](ADR-0027-presentation-authored-within-the-run.md). It supersedes none of them.

## Date
2026-12-24

## Context
A campaign measured defects and changed one presentation value at a time. It could make a site
sounder, never better designed, and it promoted nothing for looking better because nothing looked.
The blind judge existed but no campaign asked it. A new client's site was judged against nothing: the
judge was "not applicable" and the build proceeded, so a page without a defect that nobody would
remember qualified.

## Decision
1. **Competing directions.** A site campaign config may carry a `creative` block. The campaign then
   tries several worded creative directions, proposed from the business's brief or written by the
   operator. Each is authored as a `website-bot.presentation-spec/v1`, gets its pictures through the
   ordinary image stages, and is compiled, built and measured like any other candidate. Nothing but
   the compiler writes a site.
2. **Soundness first, then preference.** A design is judged only if every hard gate passes, or is
   one only a person can decide, and nothing that got worse, against the baseline or the champion,
   now fails its own check. It is promoted
   only if the blind judge prefers it over the champion: Wilson lower bound over 0.5, and no critical
   defect. Everything else is rejected. There is no beauty score and no threshold on one (D-08).
3. **No verdict is not a verdict.** A tie or an undecided comparison never promotes. A comparison that
   is not complete (no credentials, a failed capture or call, a reply that holds no verdict, a spent
   budget) stops the campaign as BLOCKED. Resumed, it asks only for what is missing. Within a run no
   reply is ever asked for again (ADR-0021).
4. **A benchmark for a site with nothing to beat.** Two anchors are kept as screenshots pinned by
   digest in `config/aesthetic/benchmark.v1/`: a **floor**, a sound and plain compiled site, which
   must be beaten by the rule of clause 2; and a **bar**, a site worth being compared with, against
   which at least as many trials must be won as lost, a tie counting half, with no critical defect. A
   standard is never edited in place; a new one is a new version. A campaign's best version is
   REVIEWABLE only if it also qualifies.
5. **This replaces "not applicable".** The pre-deploy judge holds a client with no
   `assets.sourceSite.url` to the benchmark. Production deployment requires a passing verdict for
   every client. A client with a site is still judged against that site, by the ADR-0021 instruction.
6. **Critique is used.** What a check or the judge found against a candidate goes back to an author as
   findings for a revision of that candidate's spec, in words that do not depend on which side it was
   shown on. How often is bounded by the config.
7. **Spend.** Every paid call of a campaign goes through one spend ledger in the campaign's own
   directory, under one cap that holds across resumes; no call may reserve more than is left of it. A call the provider
   accepted but never billed for in its reply is charged at its upper bound, also when the process stopped
   while it was in flight. Directions, accepted specs, pictures and judge
   replies are kept under a digest of what was asked, so a resumed campaign buys none of them twice. A campaign
   whose config or compile request changed is refused, because its earlier work answered another
   question; a new campaign is started instead.
8. **Learning.** The judge's reasons, and a person's recorded preference between two candidates, are
   kept as learning events and told to the next author of that client's site as advice. They are
   free text about one client's site, so they never leave that client.
9. **Told the rules, and corrected twice at most.** The rules a schema cannot state are sent to the
   author with the request, and each refusal says what to change. ADR-0027 allowed one correction.
   The composition rules are checked only once the schema holds, so one correction could answer the
   first list and never see the second. Two are allowed; every other refusal is still final.

10. **A design is held to what the run has, before it is built.** A reply that names a logo, picture,
   list item, contact or content section the run does not hold, that leaves a section out, that draws a
   diagram with the same words in two states, or that sets a third plain section in a row in one
   arrangement on one ground, goes back with every such reason at once
   (`src/realization/presentationFit.ts`). Each was a paid design the build or a gate refused, or a page
   that read as a document. The same list refuses what the judge marked down on nearly every page it saw:
   an opening that leaves half a wide screen empty, the logo again over a title the navigation already
   carries it above, a label that repeats a heading, copy that speaks of a drawing on a page that shows
   none, and questions set apart from the section that introduces them. What a logo's file is drawn on is measured from its pixels and told to the author.
11. **The site's own content is answered for first.** If the starting version fails a gate that only its
   content decides, every design would fail it too: the campaign stops BLOCKED before a design is bought.
12. **Three judge replies in a row without a verdict end the comparison** as incomplete, and only a
   complete reply with both sites' scores and defect lists is kept.

13. **A new campaign may go on from an earlier design.** `creative.continues` names designs of the same
   site's earlier campaigns. Each counts as one of the directions and is tried first. A design the judge
   preferred and something else refused is taken as it stands, and an author corrects only what
   today's rules refuse in it. Any other goes back to an author with what the judge said against it, and
   with the operator's `note` where one is given: words about what to change, never a value. It
   arrives with no standing: it is admitted, compiled, measured and judged again like any other. With `--learn-from`, the judge's reasons of those
   campaigns also reach the author and whoever proposes new directions, for the same client only.

14. **A critical defect is one that most looks at a page agree on** (operator decision, 2026-12-25). A
   flag blocks when at least two of the three trials of one page and viewport report a critical defect.
   Before, any single flag of the 54 trials a qualification asks for refused the site, and flags were
   raised for faults that are not on the page. Every flag, agreed on or not, stays in the report and
   reaches the author as critique. The pre-deploy comparison with a client's own site keeps ADR-0021's
   rule: there, one flag blocks.

## Consequences
- Blocking enforcement now refuses a new client's build whose judge could not run. Advisory, the
  default, still records the verdict and continues.
- The judge looks at the first screens and the last at reading size as well as whole pages, because a provider scales
  a whole page down to a thumbnail. Those screens are cut from one long capture between things, never
  through one, and the judge is told that a picture's own edge is no defect of the page: it had called a
  heading clipped that only the capture had cut.
- The bar is the live site of one business in one trade. The judge is told each site's trade and
  audience and asked how well each serves its own; a benchmark with more trades is a later version.
- The measured single-value mutations and their promotion rule are unchanged for every campaign
  without a `creative` block, and still run on a preferred design that has a finding they can fix.
