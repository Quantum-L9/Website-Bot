# Campaign 15 L6: performance budget calibration

**Verdict: the criterion is not met. Enforcement stays `advisory`** ([`calibration.json`](calibration.json), computed by [`scripts/c15/calibration-verdict.ts`](../../../../scripts/c15/calibration-verdict.ts)). [ADR-0025](../../../adr/ADR-0025-performance-budgets-advisory-then-blocking.md) Decision 5 allows `blocking` only when at least 3 sites, each measured 3 times, meet every budget. Four of the five sites measured do. QAP v1 does not.

## Conditions

Lighthouse's DevTools mobile preset: 562.5 ms request latency, 1,474.56 Kbps down, 675 Kbps up, a 4x CPU slowdown and a 412×823 viewport. Headless Chromium against a loopback server, 3 runs per site, with the median taken for each timing. Byte figures are the gzip size of each built file a route requested. These are lab values, not field data.

## Results (worst route per site)

| Site | Runs | Verdict | LCP (ms) | CLS | TBT (ms) | JS (bytes) | Page (bytes) | Text without JS |
|---|---|---|---|---|---|---|---|---|
| `quantumaipartners_com.v1` | 3 | BREACH | 1,816 | 0 | 23 | 0 | 478,746 | 100% |
| `quantumaipartners_com.v3` | 3 | PASS | 1,588 | 0 | 8 | 0 | 407,437 | 100% |
| `l9-showcase` | 3 | PASS | 1,520 | 0 | 0 | 0 | 62,160 | 100% |
| `ci-test-client` | 3 | PASS | 1,512 | 0 | 0 | 0 | 55,039 | 100% |
| `replay-plumbing` | 3 | PASS | 1,516 | 0 | 0 | 0 | 55,947 | 100% |

Budgets: LCP ≤ 1,800 ms, CLS ≤ 0.05, TBT ≤ 150 ms, JS ≤ 51,200 bytes, page ≤ 512,000 bytes, text without JS 100%. The per-route reports are the five `<site>.json` files beside this one.

## What blocks the flip

QAP v1 breaches only LCP, on two routes: `/` at 1,804 ms and `/crm-transformation` at 1,816 ms. That is 4–16 ms over the budget. Every other budget passes on every site. No compiled site ships any JavaScript, and none shifts its layout.

QAP v3 renders the same content at 1,588 ms with about 71 KB less per page. So the gap is in what v1 delivers, not in the budget. ADR-0025 says a breach is cleared by a template change that clears it, never by moving the budget.

The flip to `blocking` is an operator-approved pull request that changes `enforcement` in [`config/performance-budgets.json`](../../../../config/performance-budgets.json) and cites a recalibration where every measured site passes.

## Reproduce

```bash
npx tsx scripts/c15/performance-budgets.ts --realized realized/sce-gdr-02/<site> --out <site>.json --runs 3
npx tsx scripts/c15/calibration-verdict.ts --out calibration.json <site>.json ...
```
