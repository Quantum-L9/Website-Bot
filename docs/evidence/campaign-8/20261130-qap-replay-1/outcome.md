# QAP replay 1: baseline on main (V-1b)

| Field | Value |
|---|---|
| Run | `npm run e2e:replay:qap`, 2026-11-30, finished 02:50 UTC (146.8 s), lane V-1b (pool agent O) |
| Purpose | V-1b baseline: reproduce the CTO's 3/8 measurement before any change; definition-of-done item 1 to 3 |
| Revisions | Website-Bot `c5ecca2` (main); SEO-Bot not run (recorded responses); l9-ci-core not involved |
| Mode and input | local-proof, `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, recorded providers only (`fixtures/replay-qap`), `L9_MEMORY_MODE=disabled`, real git clone |
| Result | failed: 4 of 8 pass. (a), (b), (c), (e) fail; (d) passes; (f) reported as passing but is **invalid** (see Failure) |
| Failure | (a), (b), (c), (e): stage `site-quality-check`, `SITE_QUALITY_CHECK_FAILED`: "built site failed the rendered-site quality checker with 3 finding(s)": `internal-label-visible` on `/` (`crm_transformation`, "CRM Transformation"), `/contact` (`contact_availability`, "Contact availability"), `/crm-transformation` (`enrichment_and_evidence`, "Enrichment and evidence"). (f): the V-1b checker change was written into the working tree while this run was in progress; (f), the last case, spawned its pipeline after that edit and so ran changed code. Its result does not describe main; run 2 is the valid main measurement of (f). An earlier attempt in the same container stopped at `rendered-site-validation` because the pinned Playwright (1.65.1) expected Chromium build 1255 and the container ships 1243; the container was given a path alias to the installed build (environment only, no repository change) |
| Measurements | suite 146.8 s; (a) 20.9 s, (b) 22.7 s, (c) 37.3 s, (d) 1.5 s, (e) 23.2 s. Provider spend $0.0000 (recorded replies only); no live provider call |
| Gates | rendered-site-validation PASS; site-quality-check FAIL (3 findings); later gates not reached in (a), (b), (c), (e) |
| Judge reports | none: no LLM judge ran in the failing cases (the run stopped at the deterministic checker) |
| Follow-up | V-1b checker repair (runs 3 and 4) |
