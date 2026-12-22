# Campaign 15 L5: discoverability gaps on the compiled sites

**Outcome: no gap shown, so no check is added.** The operator's rule for this lane is to add a check only where a gap is shown. The probe found none on the compiled output.

## What was probed

[`scripts/c15/discoverability-gap-probe.ts`](../../../../scripts/c15/discoverability-gap-probe.ts) takes compiled trees as `--realized` arguments. Like `scripts/c15/performance-budgets.ts` and `scripts/c11/evidence.ts`, it addresses no realized source by path. It builds each tree in a scratch directory through the compiler pipeline. It was run on all eight committed compiled trees, 36 pages in total:

| Template | Sites (pages) |
|---|---|
| `sce-gdr-01` | `quantumaipartners_com` (5), `supplementalinsurancepros_com` (9) |
| `sce-gdr-02` | `ci-test-client` (3), `l9-showcase` (2), `quantumaipartners_com.v1` (5), `quantumaipartners_com.v2` (5), `quantumaipartners_com.v3` (5), `replay-plumbing` (2) |

It measures the built pages against the properties that [`contracts/discoverability_check_contract.json`](../../../../contracts/discoverability_check_contract.json) (1.3.0) does not check:

| Property | Rule probed | Result |
|---|---|---|
| Titles | present, unique across indexable pages | 36/36 present, no duplicates |
| Meta descriptions | present, unique across indexable pages | 36/36 present, no duplicates |
| h1 | exactly one per page | 36/36 |
| `<html lang>` | present | 36/36 |
| Image alt | every `<img>` has alt, and an empty alt only on an image inside an aria-hidden element or itself aria-hidden | no failures |
| Orphans | every indexable page except `/` is linked from another page | none |

[`tests/unit/c15-discoverability-gap-probe.test.ts`](../../../../tests/unit/c15-discoverability-gap-probe.test.ts) shows that the probe reports each of these gaps on synthetic pages, including a missing title. It also shows that a void or self-closed aria-hidden element (`<img>`, `<hr>`, an SVG `<path/>`) does not hide a content image after it. Removing the no-title check or the void-element rule from the probe fails that test. The full per-page record is [`probe.json`](probe.json).

## Already enforced, and what is not

- **Missing metadata is already a failed build.** `rendered-site-validation` ([`src/validation/rendered-site.ts`](../../../../src/validation/rendered-site.ts) `evaluateRouteFacts`) fails the run when a page has no title, no meta description, a number of h1 elements other than one, or an image without alt. That stage runs in local-proof, publish-proof and end-to-end.
- **Duplicate titles or descriptions across pages are not guarded.** Titles and descriptions come from SEO-Bot's content package, and the compiler path renders them as delivered. No committed site has a duplicate, so no check is added. The probe is the place to rerun when a new package lands.
- **`lang` is `en` in `templates/sce-gdr-02/src/layouts/BaseLayout.astro.template`.** Every committed site is English, so for a non-English client this is UNKNOWN, not shown.
- **SEO-Bot.** No new integration was added. SEO-Bot reaches the build only through the existing `seo-build-intelligence-preflight` stage and its structured content package.

## Already enforced elsewhere in Campaign 15

- HSTS moved from informational to required in discoverability contract 1.3.0 (L1, #507).
- Visible text present without JavaScript is measured as a performance budget (L4, #510).

## Reproduce

```bash
npx tsx scripts/c15/discoverability-gap-probe.ts --out probe.json \
  --realized realized/sce-gdr-01/quantumaipartners_com --realized realized/sce-gdr-01/supplementalinsurancepros_com \
  --realized realized/sce-gdr-02/ci-test-client --realized realized/sce-gdr-02/l9-showcase \
  --realized realized/sce-gdr-02/quantumaipartners_com.v1 --realized realized/sce-gdr-02/quantumaipartners_com.v2 \
  --realized realized/sce-gdr-02/quantumaipartners_com.v3 --realized realized/sce-gdr-02/replay-plumbing
```
