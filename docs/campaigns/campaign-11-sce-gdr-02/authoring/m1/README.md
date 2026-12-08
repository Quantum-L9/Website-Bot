# M1 evidence: an authored spec compiled at the pin, then W6

**Verdict: M1 does not hold yet.** The authoring and compile half passes. W6 fails on findings
owned by L3's frozen `templates/sce-gdr-02` and the QAP-v1 composition. The same failures appear
when L3's own committed QAP-v1 realization is run through W6. None comes from authoring.

**Reproduce** (no paid call, D-03):

```
L9_SEMANTIC_COMPILER_ROOT=<compiler checkout at config/semantic-compiler.json's sha, .venv installed> \
  npx tsx tests/fixtures/c11-authoring/m1.ts --evidence docs/campaigns/campaign-11-sce-gdr-02/authoring/m1
```

## The chain, as run

| Step | Evidence | Result |
|---|---|---|
| Recorded reply | `tests/fixtures/c11-authoring/valid.response.json` (constructed, not captured) | `sha256:2dfcbdcd…` |
| Authoring through `DesignIntelligenceStage` and the DeepSeek client, transport replayed | [`m1-receipt.json`](m1-receipt.json) `authored` | spec `sha256:f0214ec2…`, envelope `sha256:3644e7b9…` |
| Compile request | [`quantumaipartners_com.authored-replay.compile-request.yaml`](quantumaipartners_com.authored-replay.compile-request.yaml) | L3's frozen request, changed only in the presentation input, which is pinned to the authored envelope digest |
| **Actual compiler run** | [`realized.compile-result.yaml`](realized.compile-result.yaml) | **succeeded** at `9294e4ef` (v0.19.0). The executable digest equals the pin's `package_digest`. 21 files; `output_digest` `sha256:0feb40f7…`, `receipt_digest` `sha256:b3aa176b…` |
| Realized tree verified against the compiler's own observations (I03) | `verifyRealizedTree` (L6) | PASS |
| Reproducibility | `tests/unit/c11-authoring.test.ts` C11-L8-9 | A fresh compile reproduces `output_digest`. The test runs when `L9_SEMANTIC_COMPILER_ROOT` is set, and was run for this evidence |
| **W6** | [`discoverability-report.json`](discoverability-report.json), [`rendered-site-validation.json`](rendered-site-validation.json), [`axe.json`](axe.json), [`lab-vitals.json`](lab-vitals.json), [`run.json`](run.json) | **FAIL**: discoverability FAIL, rendered site FAIL, axe FAIL; lab vitals recorded (lab evidence) |

## W6 findings and their owners

The same W6 run over L3's committed `realized/sce-gdr-02/quantumaipartners_com.v1` gives the
identical failure set: the same four discoverability checks, the same two rendered-site checks and
10 colour-contrast nodes in each. That run is not committed; reproduce it with
`npm run c11:evidence -- --site l3-qap-v1-baseline --out build/c11-m1-baseline --realized realized/sce-gdr-02/quantumaipartners_com.v1`.

| Finding | Check | Owner (I06) | Why not authoring |
|---|---|---|---|
| M1-F1 | `sitemap.present`, `sitemap.exact_indexable_set`; rendered `sitemap_index` (`dist/sitemap-index.xml` missing) | `templates/sce-gdr-02` trusted shell (L3) | The shell owns the sitemap. The presentation schema has no key that can address it (L2 obligation 5) |
| M1-F2 | `jsonld.required_types`: Organization and WebSite missing on every route | `templates/sce-gdr-02` trusted shell (L3) | Structured data is a shell obligation (ADR-0023 §1, retained by ADR-0024) |
| M1-F3 | `page.canonical`: canonical without a trailing slash, page served with one | `templates/sce-gdr-02` trusted shell (L3) | Canonicals are a shell obligation |
| M1-F4 | rendered `critical_elements_in_viewport`: the primary action "Get AI Here" is outside the first viewport on 3 route/viewport pairs | `templates/sce-gdr-02` fold interpreter (L3) or the QAP-v1 fold decisions (L2) | The authored spec carries QAP-v1's composition unchanged, so authoring alone cannot account for this |
| M1-F5 | axe `color-contrast`, 10 nodes | the palette roles in QAP-v1 and how the templates apply them | Same as M1-F4. The revision loop (C11-L8-6) is how a targeted spec edit would answer an axe finding, once ownership is decided |

## Environment notes

- **Browser.** This container's Playwright expected Chromium build 1255, but only build 1243 is
  installed. The run used a scratch `PLAYWRIGHT_BROWSERS_PATH` that maps 1255 to the installed 1243.
  `run.json` records the browser actually used (`chromium` `158.0.8127.88`). No browser was
  downloaded and nothing under `/opt` was changed.
- **Scratch.** The spec, envelope, request and realized tree were written under `build/c11-m1/`,
  which is gitignored. Only this directory is committed.
- **CI.** The compiler is not a Website-Bot dependency, and CI has no checkout of it, so C11-L8-9
  skips there as NOT_RUN. That is the same as the real-compiler tests of L3 (W8) and L6 (6c).
  C11-L8-8 runs in CI. It binds this committed evidence to what the current code authors and
  requests, and it fails if the receipt claims more than W6 shows. It never turns a stored receipt
  into a pass (E15).
