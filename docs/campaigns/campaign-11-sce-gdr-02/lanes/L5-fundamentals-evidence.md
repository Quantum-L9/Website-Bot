# L5 EVIDENCE: fundamentals non-regression and comparative evidence (W6, W7)

Campaign `wb-c11-sce-gdr-02`. Starts with L1. Build and prove the harness against `realized/sce-gdr-01/**` first, then rerun it on every L3 and L4 output.

## Goal

One local, offline harness that builds a realized tree in a scratch copy, serves it, and writes committed evidence. It reuses existing validators and adds no parallel framework (UPSTREAM_GAPS §0 "no parallel architecture").

## Deliverables

| Path | Content |
|---|---|
| `scripts/c11/evidence.ts` | Input: a realized directory and an output directory. It builds in a scratch copy and runs the existing discoverability validator in directory mode (`scripts/discoverability.ts`, contract ≥1.1.0), the existing rendered-site validation, a pinned `@axe-core/playwright` WCAG 2.2 A/AA audit (OD-7, already accepted), lab LCP and CLS via the pre-installed Playwright Chromium, and desktop and mobile screenshots per route. |
| `package.json` script `c11:evidence` | Thin entry. `@axe-core/playwright` is pinned exactly in `devDependencies`, with the lockfile updated by `npm install`. |
| `docs/campaigns/campaign-11-sce-gdr-02/evidence/<site>/` | `discoverability-report.json`, `rendered-site-validation.json`, `axe.json`, `lab-vitals.json` (labelled `"kind": "lab"`), screenshots, and `run.json` (commands, revision, input digests, tool versions) |
| `docs/campaigns/campaign-11-sce-gdr-02/evidence/concept-d/` | The same evidence for the vendored Concept D pages. HTML-only on `main`; when L1 recovers the full source, rerun against it. Discoverability is reported as pre-patch, as the fixture states. |
| `tests/unit/c11-evidence.test.ts` | Harness unit tests on a tiny fixture. Each evidence file must carry its input digests. |

## Rules

- No network beyond `127.0.0.1`, no deploy, no paid call.
- **A FAIL is evidence.** Do not tune a check to pass.
  - A shell-owned failure (canonical, robots, sitemap, schema) is a defect in `templates/sce-gdr-02` shell code, routed to L3.
  - A failure that originates in a validator is reported as CTO-QUESTION.
- Screenshots are evidence for the auditor's judgment (`D-08`), not a gate.
- Keep the evidence small: compressed PNGs, at most 2 widths × routes per site. Do not commit `node_modules`, `dist` or traces.

## Acceptance

- **W6** holds when every L3 and L4 realized site shows discoverability PASS, rendered-site PASS and zero axe A/AA violations, each read from committed evidence at the realized tree's digest.
- **W7** holds when evidence exists for Concept D, QAP-v1, QAP-v2 and the W5 client, and the auditor's comparative judgment is committed.
