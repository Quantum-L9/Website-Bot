# Campaign 16: competing designs, decided by blind preference

Campaign 16 asked whether Website-Bot can design a site people prefer, not only one without defects.
Every page here was compiled by the Semantic Compiler (pin 0.23.0, unchanged). AI wrote only
`website-bot.presentation-spec/v1`. Nothing was edited after compile. The rules are in
[ADR-0028](../../adr/ADR-0028-design-decided-by-blind-preference.md).

## Result

| Site | Outcome | Evidence |
|---|---|---|
| Scrap Management (industrial recycling) | **Qualified**, REVIEWABLE | Won over its starting version, the floor and the bar |
| Quantum AI Partners (enterprise AI) | **Not qualified** | Best judged design won 8 of 18; no design was promoted |
| Supplemental Insurance Pros (professional services) | **Not judged** | The spend cap was reached first; only the starting version was built |

One of three sites meets the standard, so the campaign's goal is not met. Distinct identities across
three finished sites are therefore not shown either.

## Scrap Management

Campaign `c16-scrap-g`, candidate C1. Three pages, desktop and phone, three looks each.

| Compared with | Won | Lost | Tied | Wilson 95% lower bound | Needed |
|---|---|---|---|---|---|
| Its starting version | 17 | 0 | 1 | 0.816 | over 0.5 |
| Floor: a sound, plain compiled site | 16 | 2 | 0 | 0.672 | over 0.5 |
| Bar: the live Quantum AI Partners site | 15 | 3 | 0 | 0.608 | at least half |

Two separate reviewers, given shuffled and unlabelled pictures, compared it with the client's own live
site on the same three pages. Both preferred the new pages on all six comparisons. They are not the
product's judge and count for nothing in the decision.

- **Gates:** 22 of 24 dimensions PASS and none regressed. axe found no violation in 10 renders and
  discoverability passed. Contrast is undecided where text stands on a picture in 8 places, and trust
  is a person's call; both are left to the reviewer.
- **Deterministic:** two clean compiles gave the same bytes, and all ten screenshots at the final
  templates equal the judged ones ([determinism.json](scrap-management/determinism.json)).
  Those templates include #538's contextual links. The content file gained a final newline after the
  judging, so its pinned digest differs from the one in the judged request.
- **Resumed without paying again:** the campaign stopped and resumed four times. The votes it held
  were read back each time, and only missing ones were bought.
- **Gaps both reviewers named:** no quote button in the phone's header, no accreditation badges (the live
  site shows BBB and IRF), and no quote form on the page about selling plastic.

Gallery: [`scrap-management/gallery/`](scrap-management/gallery/). `live-vs-new-*` has the client's live
site on the left; `start-vs-new-*` has the campaign's starting version on the left.

## What to know before relying on this

1. **The rule changed before the final count.** Until 2026-12-25 any single critical flag among 54 looks
   refused a site. Scrap Management's design was refused that way in `c16-scrap-f`, `-g` and `-h` while
   winning 16 or 17 of 18. The flags checked against the page were cuts in the judge's own pictures or
   faults that are not there. The operator then decided that two of the three looks at a page must
   agree. The floor comparison above holds one such lone flag, still in
   [floor.json](scrap-management/judge/floor.json).
2. **This design was judged more than once.** Against its starting version it won 15, 17, 17 and 17 of 18
   (`c16-scrap-e`, `-f`, `-g`, `-h`). Each run followed a named change to the templates or to what the
   judge is shown.
3. **The bar was handicapped on one page.** Its inner page on the phone was captured with two logo images
   missing, and six of the 18 votes used it. Without those six the result is 9 of 12, which still holds.
   The live site refused a new capture, so the benchmark needs a second version.
4. **The judge can see a real defect.** Shown a page broken on purpose it flagged it in 4 of 4 looks and
   preferred the sound one each time. Shown the same page twice it tied 4 of 4 and flagged nothing
   ([judge-calibration](judge-calibration/)).
5. **The judge leans towards the second site it is shown when two are close.** Quantum AI Partners' best
   design won 8 of 10 looks when shown second and 0 of 8 when shown first. Scrap Management's wins hold
   from both places: against the bar 8 of 10 when shown first and 7 of 8 when shown second.
6. **Per-quality averages in these reports are not usable.** When the judge preferred the first site it
   often scored it upward, although a score is of the second site against the first. Its preference and
   its written reason agree; only the numbers are turned round. No decision uses them. The code now
   leaves such scores out of the averages; the reports here are kept as they were written.
7. **Some raw records are lost.** `c16-scrap-h` and `c16-qap-i` were kept in memory-backed storage and
   went in a restart. Their figures come from the run logs. Nothing above depends on them except the
   last number in item 2.
8. **No pictures were generated.** Google refuses the image key, so every photograph is the client's own.

## Quantum AI Partners

Five designs were judged against the starting version. They won 4, 5, 6, 7 and 8 of 18; the third run was
stopped after 17 looks. Reviewers praised the dark, glowing identity and preferred the pale original for
reading. Others were refused by a gate before judging.

The third column of [the gallery](quantum-ai-partners/gallery/) joins the two: a dark opening and close
around pale reading pages. It is the best judged design with its colours and tones changed by the coding
agent, not by the authoring model. One free reviewer preferred it on 6 of 6 pages. The judge has not seen
it, so it counts as a direction, not a result.

## Spend

$4.21 recorded, of which $0.59 is counted at its upper bound, plus at most $0.70 for calls cut off before
the ledger had an entry. At worst $4.91 of the $5 cap ([spend.json](spend.json)).
