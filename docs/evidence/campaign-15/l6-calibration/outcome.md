# Campaign 15 L6: performance budget calibration

> **Superseded on 2026-12-23** by [`../budget-calibration/`](../budget-calibration/outcome.md): the calibration on the runner that enforces the budgets, with the repository's pinned Playwright Chromium. This record, measured in a container, is kept as it was.

**Verdict: the criterion is met on these lab measurements. Enforcement stays `advisory` until the operator changes it** ([`calibration.json`](calibration.json), computed by [`scripts/c15/calibration-verdict.ts`](../../../../scripts/c15/calibration-verdict.ts)). [ADR-0025](../../../adr/ADR-0025-performance-budgets-advisory-then-blocking.md) Decision 5 allows `blocking` only when at least 3 sites, each measured 3 times, meet every budget. All five sites measured do.

## Conditions

Lighthouse's DevTools mobile preset: 562.5 ms request latency, 1,474.56 Kbps down, 675 Kbps up, a 4x CPU slowdown and a 412×823 viewport. Headless Chromium 159.0.8154.112 against a loopback server that gzips the files whose gzip size is counted (measurement procedure 1.1.0), 3 runs per site, with the median taken for each timing. The five sites were measured one after another on 2026-12-22 on an otherwise idle container, with a one-minute load of 0.9 to 1.3 before each. This is not the Chromium build the repository's Playwright pins. These are lab values, not field data.

## Results (worst route per site)

| Site | Runs | Verdict | LCP (ms) | CLS | TBT (ms) | JS (bytes) | Page (bytes) | Text without JS |
|---|---|---|---|---|---|---|---|---|
| `quantumaipartners_com.v1` | 3 | PASS | 1,572 | 0 | 51 | 0 | 479,014 | 100% |
| `quantumaipartners_com.v3` | 3 | PASS | 1,532 | 0 | 49 | 0 | 407,711 | 100% |
| `l9-showcase` | 3 | PASS | 1,372 | 0 | 15 | 0 | 62,463 | 100% |
| `ci-test-client` | 3 | PASS | 1,404 | 0 | 19 | 0 | 55,287 | 100% |
| `replay-plumbing` | 3 | PASS | 1,400 | 0 | 16 | 0 | 56,270 | 100% |

Budgets: LCP ≤ 1,800 ms, CLS ≤ 0.05, TBT ≤ 150 ms, JS ≤ 51,200 bytes, page ≤ 512,000 bytes, text without JS 100%. The per-route reports are the five `<site>.json` files beside this one.

## What changed since the first record

The first record had QAP v1 breaching LCP at 1,804 and 1,816 ms. That measurement served every file uncompressed while the byte budget counted gzip sizes, so it timed a delivery no visitor gets (#510 F-510-1). No budget and no site was changed to clear the breach.

## What decides the flip

The flip to `blocking` is an operator-approved pull request that changes `enforcement` in [`config/performance-budgets.json`](../../../../config/performance-budgets.json) and cites a calibration where every measured site passes. The margin depends on the machine: ADR-0025 records a heavily loaded machine reaching 1,900 ms on QAP v1, over the budget. Before the flip, measure on the runner that will enforce it, with the Chromium build Playwright pins.

## Reproduce

```bash
npx tsx scripts/c15/performance-budgets.ts --realized realized/sce-gdr-02/<site> --out <site>.json --runs 3
npx tsx scripts/c15/calibration-verdict.ts --out calibration.json <site>.json ...
```
