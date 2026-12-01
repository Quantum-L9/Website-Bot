# Live local-proof: c9-live-5

| Field | Value |
|---|---|
| Run | `c9-live-5`, 2026-12-01 19:09 to 19:15 (UTC), CTO |
| Purpose | Campaign 9 live proof, live run 5 (first run after LIVE-F-4, SEO-Bot #197); acceptance item 1 ("Live") and gate G1 |
| Revisions | Website-Bot `eb18e33`; SEO-Bot `c85c267` |
| Mode and input | local-proof, redesign intent; spec `inputs/quantum_ai_partners/domain_spec.normalized.yaml` (QAP); live DeepSeek, no DataForSEO, image generation disabled by the spec; both bots hydrated from Infisical only; per-build cap 10 USD |
| Result | **completed**: all 24 stages through `terminal-convergence`, in one pass. This is the first live QAP build to complete end to end |
| Failure | none |
| Measurements | 335 s wall; 24 stage attempts, one pass; Website-Bot ledger 0.0276 USD (its own vision calls for visual QA); SEO-Bot's DeepSeek spend was not captured by the run (lane COST-1 is open) |
| Gates | rendered-site quality checker: PASS, 0 failures and 3 warnings (2 cross-page near-duplicates, 1 cross-page duplicate). Pre-deploy visual QA ran live for the first time: release receipt `qa.visual_qa` = failed, advisory, so not blocking (see Judge reports). No waiver |
| Judge reports | Visual QA: report at `build/assets/quantumaipartners_com/c9-live-5/judge-reports/visual_qa.json` in the CTO's working tree, not committed; summarised below with no raw model output. Blind judge: not run, because no baseline exists |
| Follow-up | trace why 21 of 25 visual evaluations were inconclusive (not yet traced); live run 6 on the same code (`20261201-live-6`) |

## Visual QA (pre-deploy, live, advisory)

The run evaluated 25 screenshots: 5 routes, each at 5 viewports (`desktop_1920`, `desktop_1440`, `ipad`, `iphone_14`, `pixel_7`).

| Item | Value |
|---|---|
| Overall verdict | inconclusive |
| Per screenshot | 4 pass, 21 inconclusive |
| Inconclusive reasons | `EVALUATION_FAILED`, `EVALUATION_INCONCLUSIVE`, `INCOMPLETE_COVERAGE` |
| Findings | 45, of which 14 major: `copy_legibility` 6, `imagery_relevance` 4, `layout` 2, `page_itself` 2 |
| Release receipt | `qa.visual_qa` = failed; advisory while the bots are in development (decision D14), so not blocking |

The CTO's report records the reasons above but not how many screenshots each reason applies to. Nothing here shows why most evaluations were inconclusive. Until that is traced, a "failed" visual QA in this run cannot be read as a verdict on the site's look. The operator's visual judgement stays with the screenshots (D12, `20261201-qap-gallery-3`).

## What this run shows and does not show

- It shows that a live QAP build can complete with every gate running, at about 6 minutes of wall time.
- It does not show the build's total cost: SEO-Bot's spend is not in Website-Bot's ledger (COST-1).
- It does not show repeatability. The next run on the same code failed (`20261201-live-6`), so gate G2 is not met.
