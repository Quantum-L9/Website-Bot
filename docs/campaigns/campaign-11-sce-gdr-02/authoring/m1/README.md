# M1 evidence: an authored spec compiled at the pin, then W6

**Verdict: M1 holds.** A recorded reply goes through the real authoring stage. The admitted spec is
compiled by the pinned compiler under the frozen `templates/sce-gdr-02`, and the result passes W6:
discoverability, rendered site and axe all PASS. The run made no paid call (D-03).

**Reproduce:**

```
L9_SEMANTIC_COMPILER_ROOT=<compiler checkout at config/semantic-compiler.json's sha, .venv installed> \
  npx tsx tests/fixtures/c11-authoring/m1.ts --evidence docs/campaigns/campaign-11-sce-gdr-02/authoring/m1
```

## The chain, as run

| Step | Evidence | Result |
|---|---|---|
| Recorded reply | `tests/fixtures/c11-authoring/valid.response.json` (constructed, not captured) | `sha256:2dfcbdcd…` |
| Authoring through `DesignIntelligenceStage` and the DeepSeek client, transport replayed | [`m1-receipt.json`](m1-receipt.json) `authored` | spec `sha256:f0214ec2…`, envelope `sha256:3644e7b9…` |
| Compile request | [`quantumaipartners_com.authored-replay.compile-request.yaml`](quantumaipartners_com.authored-replay.compile-request.yaml) | L3's frozen request (with the #437 shell fix, the #438 on-accent and disclosure changes, and the 6c M2 validation markers and delivered-images input), changed only in the presentation input, which is pinned to the authored envelope's digest |
| **Actual compiler run** | [`realized.compile-result.yaml`](realized.compile-result.yaml) | **succeeded** at `9294e4ef` (v0.19.0). The executable digest equals the pin's `package_digest`. 23 files; `output_digest` `sha256:254f82c0…`, `receipt_digest` `sha256:243dbc12…` |
| Realized tree checked against the compiler's own observations (I03) | `verifyRealizedTree` (L6) | PASS |
| Reproducibility | `tests/unit/c11-authoring.test.ts` C11-L8-9 | A fresh compile reproduces `output_digest`. The test runs when `L9_SEMANTIC_COMPILER_ROOT` is set, and was run for this evidence |
| **W6** | [`discoverability-report.json`](discoverability-report.json), [`rendered-site-validation.json`](rendered-site-validation.json), [`axe.json`](axe.json), [`lab-vitals.json`](lab-vitals.json), [`run.json`](run.json), `screenshots/` | **PASS**: discoverability PASS, rendered site PASS, axe PASS; lab vitals recorded (lab evidence, not field data) |

## History

The first run, before #437, failed W6 on M1-F1 to M1-F5: sitemap, JSON-LD types, canonicals, the
first-viewport primary action, and contrast. L3's own QAP-v1 realization failed identically, so the
findings were routed to the sce-gdr-02 shell and templates, and nothing was worked around in L8.
#437 fixed them in the templates. This evidence is the re-run against those fixed templates.

## Environment notes

- **Browser.** This container's Playwright expected Chromium build 1255, but only build 1243 is
  installed. The run used a scratch `PLAYWRIGHT_BROWSERS_PATH` that maps 1255 to the installed 1243.
  `run.json` records the browser actually used. No browser was downloaded and nothing under `/opt`
  was changed.
- **Scratch.** The spec, envelope, request and realized tree were written under `build/c11-m1/`,
  which is gitignored. Only this directory is committed.
- **CI.** The compiler is not a Website-Bot dependency, and CI has no checkout of it, so C11-L8-9
  skips there as NOT_RUN. That is the same as the real-compiler tests of L3 (W8) and L6 (6c).
  C11-L8-8 runs in CI. It binds this committed receipt and request to what the current code
  authors, and it fails if the receipt claims more than its W6 gates show. It never turns a stored
  receipt into a pass (E15).
