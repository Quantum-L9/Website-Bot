# Campaign 15 L5: discoverability gaps on the compiled sites

**Outcome: no gap shown, so no check is added.** The operator's rule for this lane is to add a check only where a gap is shown. The probe found none on the compiled output.

## What was probed

[`scripts/c15/discoverability-gap-probe.ts`](../../../../scripts/c15/discoverability-gap-probe.ts) builds every committed compiled site through the compiler pipeline: `ci-test-client`, `l9-showcase`, and `quantumaipartners_com` v1, v2 and v3. It measures the built pages against the properties that [`contracts/discoverability_check_contract.json`](../../../../contracts/discoverability_check_contract.json) (1.3.0) does not check:

| Property | Rule probed | Result |
|---|---|---|
| Titles | present, unique across indexable pages | 22/22 pages, no duplicates |
| Meta descriptions | present, unique across indexable pages | 22/22 pages, no duplicates |
| h1 | exactly one per page | 22/22 |
| `<html lang>` | present | 22/22 (`en` on every site) |
| Image alt | every `<img>` has alt, and an empty alt only on a decorative (aria-hidden) image | no failures |
| Orphans | every indexable page except `/` is linked from another page | none |

[`tests/unit/c15-discoverability-gap-probe.test.ts`](../../../../tests/unit/c15-discoverability-gap-probe.test.ts) proves that the probe detects each of these gaps on synthetic pages, so the zero findings here are a real result. The full per-page record is [`probe.json`](probe.json).

## Not shown, so not built

- **Titles and descriptions come from SEO-Bot's content package.** The compiler path renders `page.metadata` as delivered, so a future package with duplicate or empty metadata would ship it. No committed package does, so no check is added. The probe is the place to rerun when a new package lands.
- **`lang` is `en` in `templates/sce-gdr-02/src/layouts/BaseLayout.astro.template`.** Every committed site is English, so for a non-English client this is UNKNOWN, not shown.
- **SEO-Bot.** No new integration was added. SEO-Bot reaches the build only through the existing `seo-build-intelligence-preflight` stage and its structured content package.

## Already enforced elsewhere in Campaign 15

- HSTS moved from informational to required in discoverability contract 1.3.0 (L1, #507).
- Visible text present without JavaScript is measured as a performance budget (L4, #510).
