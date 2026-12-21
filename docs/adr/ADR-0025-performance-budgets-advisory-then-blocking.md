<!-- L9_META: layer=architecture, role=performance_budget_adr, status=accepted, version=1.0.0 -->
# ADR-0025: Performance Budgets, Advisory Then Blocking

## Status
**Accepted** (2026-12-21, operator). This ADR records the operator's ruling of 2026-12-21 for
Campaign 15 lane L4: "Advisory, then block". Budgets are recorded as advisory from day one, and
they become blocking only after calibration on at least three representative compiled sites.

## Date
2026-12-21

## Context
Campaign 14 measured lab LCP and CLS for every compiled route, but nothing judged the
results. Its receipts state that no threshold decides pass
(`docs/evidence/campaign-14/20261220-qap-v3-episode/receipts/C2-lab-vitals.json`). Those
results were also measured on an unthrottled loopback, so they say little about a visitor on an
inexpensive phone. A gate that could not be cleared on the day it landed would block every site.
A measurement that decides nothing improves nothing.

## Decision
1. **Conditions.** A compiled site is measured under Lighthouse's DevTools mobile preset (live CDP
   Slow 4G: 562.5 ms request latency, 1,474.56 Kbps down, 675 Kbps up; a 4x CPU slowdown) at a
   412×823 mobile viewport. The conditions are recorded in every report. They are lab values,
   not field data.
2. **Budgets.** The budgets are per route, set in `config/performance-budgets.json`:

   | Metric | Budget |
   |---|---|
   | LCP | ≤ 1,800 ms |
   | CLS | ≤ 0.05 |
   | Total blocking time (the lab proxy for INP, which needs real interaction) | ≤ 150 ms |
   | Initial JavaScript, compressed | ≤ 51,200 bytes |
   | Page weight, compressed | ≤ 512,000 bytes |
   | Visible text present without JavaScript | 100% |

   Byte budgets are the gzip size of every built file the route requested, which makes them
   deterministic.
3. **Evidence.** `scripts/c15/performance-budgets.ts` measures a built `dist/` or a compiled tree and
   writes a `website-bot.performance-report/v1` report. Each row is `pass`, `breach` or `not_run`.
   A metric that could not be measured is `not_run`, never `pass`. The report's status is `PASS`
   only when every row passes.
4. **Enforcement is one field.** While `enforcement` is `advisory`, a breach or a `not_run` row is
   recorded and refuses nothing. Once `enforcement` is `blocking`, any report whose status is not
   `PASS` sets `refuses_release`, and the release receipt refuses the release (Campaign 15 L6).
5. **When it blocks.** `enforcement` moves to `blocking` by an operator-approved pull request, and
   only after calibration. At least `blocking_requires.calibrated_sites` (3) representative
   compiled sites must each be measured `blocking_requires.runs_per_site` (3) times, with each
   timing taken as the median. Every site must meet every budget, or its breaches must be traced
   to a template change that clears them. The calibration record names each site, its runs and
   its verdict. A budget is changed only by a pull request that cites that record, never to clear
   a breach.

## Consequences
- Performance evidence exists for every qualified site from the day this lands, with no release
  refused until the budgets are shown to be reachable.
- The first measurement, QAP-v1 under these conditions, recorded LCP 1.76–1.81 s, CLS 0,
  total blocking time ≤ 22 ms, no JavaScript, about 478 KB per page, and every word present
  without script. LCP breached by 4–8 ms on two routes, and nothing was refused. Page weight is
  dominated by self-hosted fonts.
- Lowering a budget to clear a breach is not a calibration. The record must show the sites
  meeting the budget.

## Supersedes
None.
