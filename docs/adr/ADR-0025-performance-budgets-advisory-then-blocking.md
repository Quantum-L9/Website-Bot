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
   412×823 mobile viewport. The loopback server gzips text files, as a host does, so the timings
   and the byte figures describe the same delivery. The conditions are recorded in every report.
   They are lab values, not field data.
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
   deterministic for a self-hosted page. Files the page requests from another host are added at the
   size that host sent. JavaScript is every script file plus the inline script in the page. When a
   file from another host cannot be sized, the budgets it belongs to are `not_run`.
3. **Evidence.** `scripts/c15/performance-budgets.ts` measures a built `dist/` or a compiled tree and
   writes a `website-bot.performance-report/v1` report. Each row is `pass`, `breach` or `not_run`.
   A metric that could not be measured is `not_run`, never `pass`. A route that does not load, or
   that navigates away, is `not_run` with the reason, and the other routes are still measured. The
   report's status is `PASS` only when every row passes.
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
- QAP-v1 (`realized/sce-gdr-02/quantumaipartners_com.v1`) under these conditions meets every
  budget: LCP 1.50–1.60 s, CLS 0, total blocking time 13–61 ms, no JavaScript, 477–479 KB per
  page, and every word present without script. Page weight is dominated by self-hosted fonts. These
  are the route medians of three reports of three runs each, measured locally on 2026-12-22 with
  headless Chromium 159.0.8154.112 (Playwright build 1243, not the build this repository's
  Playwright pins), while the machine was quiet. They are not a calibration record.
- An earlier version of this ADR recorded LCP breaches of 4–8 ms on two QAP-v1 routes. Those runs
  served text uncompressed while counting it compressed. That procedure, repeated in the same
  quiet period, gives 1.85–1.89 s. The breach was in the measurement, not in the site, and calls for
  no template change.
- A busy machine lengthens the timings. Two of three reports taken under heavy load put a QAP-v1
  route over the LCP budget, at up to 1.90 s. Calibration needs an otherwise idle machine. The byte
  figures do not depend on load.
- Lowering a budget to clear a breach is not a calibration. The record must show the sites
  meeting the budget.

## Correction (2026-12-23): page weight is the locked logo, not the fonts
The Consequences above say QAP-v1's page weight "is dominated by self-hosted fonts". The
per-route file list each report now carries (`routes[].files`) shows otherwise. QAP-v1's home
page weighs 480,021 bytes, exactly the sum of its listed files:

| File | Bytes | Share |
|---|---|---|
| `images/locked-quantum-logo.jpg` (the client's locked logo, published byte for byte under T08) | 348,237 | 72.5% |
| the three self-hosted fonts (Source Serif 4, Inter, Space Grotesk) | 121,480 | 25.3% |
| HTML and CSS | 10,304 | 2.1% |

It was measured locally on 2026-12-23 with measurement 1.1.0 (`scripts/c15/performance-budgets.ts`
on `realized/sce-gdr-02/quantumaipartners_com.v1`). The byte figures do not depend on the browser
build or the machine's load. The calibration that moves `enforcement` to `blocking` is measured on
the runner that enforces the budgets, with the repository's pinned Playwright Chromium, by
`.github/workflows/calibrate-performance-budgets.yml`.

## Enforcement: blocking (2026-12-23, by the operator-approved pull request that carries this section)
The calibration Decision 5 requires was taken on the runner that enforces the budgets
(`ubuntu-latest`, with the repository's pinned Playwright Chromium 160.0.8195.19). Five
representative compiled sites were measured three times each, and every one met every budget.
QAP-v1's worst route was at 1,516 ms LCP and its heaviest page at 180,204 bytes. The record is
`docs/evidence/campaign-15/budget-calibration/` (run 51413388326), and it supersedes the
container record in `l6-calibration/`. `config/performance-budgets.json` therefore moves
`enforcement` to `blocking`: a build whose performance report is not `PASS`, including a route that
could not be measured, refuses its release. That happens only when the operator approves and merges
this change. No budget was changed.

## Supersedes
None.
