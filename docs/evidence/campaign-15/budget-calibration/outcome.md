# Campaign 15 wave 3: performance budget calibration on the enforcing runner

**Verdict: the criterion is met on the runner that enforces the budgets** ([`calibration.json`](calibration.json), [`calibration.md`](calibration.md), computed by [`scripts/c15/calibration-verdict.ts`](../../../../scripts/c15/calibration-verdict.ts)). [ADR-0025](../../../adr/ADR-0025-performance-budgets-advisory-then-blocking.md) Decision 5 allows `blocking` when at least 3 sites, each measured 3 times, meet every budget. All five measured sites do, so the pull request that carries this record moves `enforcement` to `blocking`, which needs the operator's approval.

## Where it was measured

- **Run:** [`calibrate-performance-budgets.yml`](../../../../.github/workflows/calibrate-performance-budgets.yml), run [51413388326](https://github.com/Quantum-L9/Website-Bot/actions/runs/51413388326), dispatched on `claude-code-web/friendly-cori-blwl7t-w3c` at `230f4fde`. That is the tree this record's pull request flips, with the brand mark's renditions (wave 3 C) in it.
- **Machine:** `ubuntu-latest` with 4 CPUs, the runner class that runs the pipeline and its performance stage. The five sites were measured one after another in one job, at a one-minute load of 1.04 to 1.95 before each.
- **Browser:** the repository's pinned Playwright Chromium, chromium 160.0.8195.19.
- **Conditions:** measurement procedure 1.1.0 under Lighthouse's DevTools mobile preset: 562.5 ms request latency, 1,474.56 Kbps down, 675 Kbps up, a 4x CPU slowdown and a 412×823 viewport. The loopback server gzips the files whose gzip size is counted.
- **Runs:** 3 per site, with the median taken for each timing.
- These are lab values, not field data. The five `<site>.json` files and both verdict files are the run's `performance-calibration` artifact. The JSON is committed as Biome formats it, with its content unchanged; `calibration.md` is byte for byte.

## Results (worst route per site)

| Site | Runs | Verdict | LCP (ms) | CLS | TBT (ms) | JS (bytes) | Page (bytes) | Text without JS |
|---|---|---|---|---|---|---|---|---|
| `quantumaipartners_com.v1` | 3 | PASS | 1,516 | 0 | 0 | 0 | 180,204 | 100% |
| `quantumaipartners_com.v3` | 3 | PASS | 1,396 | 0 | 0 | 0 | 66,251 | 100% |
| `l9-showcase` | 3 | PASS | 1,368 | 0 | 0 | 0 | 63,420 | 100% |
| `replay-plumbing` | 3 | PASS | 1,356 | 0 | 0 | 0 | 57,307 | 100% |
| `ci-test-client` | 3 | PASS | 1,356 | 0 | 0 | 0 | 56,328 | 100% |

Budgets: LCP ≤ 1,800 ms, CLS ≤ 0.05, TBT ≤ 150 ms, JS ≤ 51,200 bytes, page ≤ 512,000 bytes, text without JS 100%.

## Against the earlier records

- **The same runner, before the logo renditions.** The first runner calibration ran on pull request #525's tree (run [51406674221](https://github.com/Quantum-L9/Website-Bot/actions/runs/51406674221), the same Chromium build). QAP-v1 was 1,488 ms and 480,021 bytes, and QAP-v3 408,793 bytes; it also met the criterion. The renditions take the heaviest QAP-v1 page from 480,021 to 180,204 bytes and QAP-v3's from 408,793 to 66,251. LCP moves within run-to-run noise, since every route's LCP element is text.
- **The container record.** The `l6-calibration` record was measured in a container with a Chromium build Playwright does not pin. This record supersedes it; the old files are kept.
- No budget was changed to reach this verdict.

## Reproduce

Dispatch the workflow on the tree to judge, or run it locally:

```bash
npx tsx scripts/c15/performance-budgets.ts --realized realized/sce-gdr-02/<site> --out <site>.json --runs 3
npx tsx scripts/c15/calibration-verdict.ts --out calibration.json --markdown calibration.md <site>.json ...
```
