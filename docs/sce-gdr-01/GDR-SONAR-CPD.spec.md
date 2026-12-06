# GDR-SONAR-CPD: copy-paste detection skips realized/

Campaign SCE-GDR-01, follow-up to GDR-SONAR (#411). Decision: master CTO, 2026-12-06, after #411. It follows the DES-1 precedent, the CTO decision on #379, which made `docs/evidence/**/*.html` duplication-only.

## Change

`.sonarcloud.properties`, one setting:

```properties
sonar.cpd.exclusions=docs/evidence/**/*.html, realized/**
```

- The existing `docs/evidence/**/*.html` entry and its DES-1 comment block are kept as they were.
- A new comment above the setting names the decision and states that only duplication detection skips `realized/`.
- `sonar.exclusions` is unchanged (`docs/reports_and_test_results/**/*, reports/test-runs/**/*`), so `realized/**` stays in analysis for reliability, security and maintainability. That matters because Sonar does not analyze the `templates/sce-gdr-01/**/*.template` sources: the realized output is the only place a template defect is reported.
- No gate, other exclusion, template, realized, test or `.github/dependabot.yml` byte changes. `dependabot.yml` is rendered by `Quantum-L9/.github` (ADR 0019) and is held as a separate CTO question.

## Why (analysis in #411, `docs/sce-gdr-01/GDR-SONAR.spec.md`)

On #409 the only failed quality-gate condition was `new_duplicated_lines_density`: 26.39% against a 3% threshold. #409 had 0 issues and 0 hotspots.
- The duplication is 90 of 341 new lines, in 2 blocks.
- Both blocks are one pair: `realized/sce-gdr-01/{quantumaipartners_com,supplementalinsurancepros_com}/src/lib/types.ts`.
- The two files are byte-identical, and each is a verbatim copy of `templates/sce-gdr-01/src/lib/types.ts.template`.
- W6 requires that: two clients realized from the same templates, with only the inputs differing, and each realized site a standalone project carrying its own copy.

## Evidence

**Baseline.** `main` at `51fdb62`, last SonarCloud analysis `2026-12-06T16:24:56Z`, measured through `GET api/measures/component?…&branch=main`:

| Component | `duplicated_lines` | `duplicated_blocks` |
|---|---|---|
| `realized/sce-gdr-01/quantumaipartners_com/src/lib/types.ts` | 45 (of 47 lines) | 1 |
| `realized/sce-gdr-01/supplementalinsurancepros_com/src/lib/types.ts` | 45 (of 47 lines) | 1 |
| project | 2950 (2.0%) | |

**Why this PR's own gate cannot show the effect.**
- SonarCloud automatic analysis of a pull request computes the new-code conditions over the files the PR changes. On #409, the PR's component tree listed only the 7 changed JS/TS files.
- This PR changes only `.sonarcloud.properties` and this Markdown spec, and Sonar analyzes neither as code.
- So its `new_duplicated_lines_density` has no realized lines to exclude: the PR gate reports duplication over zero new code lines with or without the setting.

**Where the effect shows.**
- **Main branch, after merge.** The first `main` analysis after this merges must report `duplicated_lines` 0 for both `realized/sce-gdr-01/*/src/lib/types.ts`, down from 45 each. The project total falls by at least those 90 lines. Every other `realized/` file's duplicated lines also become 0.
- **The next PR that adds or changes realized output** (a further client, for example). Its `new_duplicated_lines_density` is computed without `realized/` files.

## Acceptance criteria

| # | Criterion | Evidence |
|---|---|---|
| P1 | `sonar.cpd.exclusions` covers `realized/**` and still covers `docs/evidence/**/*.html` | `.sonarcloud.properties` |
| P2 | `sonar.exclusions` is unchanged | diff: one setting and its comment, nothing else in the file |
| P3 | The comment names the decision (master CTO, 2026-12-06, after #411) and says only duplication detection skips `realized/` | `.sonarcloud.properties` comment |
| P4 | No other file changes | the PR changes exactly `.sonarcloud.properties` and this spec |
| P5 | Effect evidence, or why a properties-only PR's analysis cannot show it | "Evidence" above: baseline recorded, PR-scope reason stated, post-merge check defined |
