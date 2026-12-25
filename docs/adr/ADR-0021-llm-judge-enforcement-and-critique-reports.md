<!-- L9_META: layer=architecture, role=judge_enforcement_adr, status=accepted, version=1.0.0 -->
# ADR-0021: LLM Judge Enforcement Setting and Critique Reports

## Status
Accepted. Amends the gating clauses of `PreDeployBlindJudgeStage` and `VisualQAStage`
described in ADR-0016 (release evidence spine) and ADR-0019 (rendered-site validation).
ADR-0020 is **not** amended: Website-Bot keeps no provider fallback, no automatic retry
and no re-ask of any judge verdict.
Amended 2026-12-24 by [ADR-0028](ADR-0028-design-decided-by-blind-preference.md): a client with no
existing site is judged against a kept benchmark, so the `not_applicable` row of section 2 and the
`not_applicable` exception of section 3 no longer apply.

## Date
2026-11-29

## Authority
Current explicit operator instruction (AGENTS.md source-of-truth order #1), Campaign 8
(`docs/campaigns/campaign-8-spec-to-site-completion.md`), decisions D6, D7, D8 and Q3,
lane WB-4. The report shape serves the organization signal invariants L9-SIGNAL-001,
L9-SIGNAL-003 and L9-SIGNAL-004 (`Quantum-L9/.github` `semantics/invariants.yaml`).

## Context
Website-Bot runs two LLM judges: the pre-deploy **blind judge**
(`src/validation/blind-judge.ts`, `PreDeployBlindJudgeStage`), which compares the built
candidate with the client's current site, and **visual QA**
(`scripts/verify-visual-qa.mjs`, `VisualQAStage`), which asks the vision model for layout,
copy and imagery defects per screenshot. Both blocked every run on any non-PASS verdict.
An unparseable reply, a 404 on a baseline route, a client with no existing site or an
all-tie result each stopped a paid build, and the reason recorded was a bare status.
The only escape was the ad-hoc `WEBSITE_BOT_BLIND_JUDGE_WAIVER`, which covered one judge
and only its NOT_RUN / BLOCKED states.

While the bots are in development and under test, a judge verdict is information about
the site and about the judge; it must not stop the build (D7). Production is different:
a client's live site still needs the judges to pass.

## Decision

### 1. One enforcement setting, two values
`WEBSITE_BOT_JUDGE_ENFORCEMENT` is read from configuration by one function
(`src/validation/judge-enforcement.ts`), once per judging stage run, and recorded in
that judge's report.

| Value | Meaning |
|---|---|
| `advisory` (default) | Both judges run and write their report. No verdict stops local-proof, publish-proof or a preview deployment. |
| `blocking` | Today's behaviour: a non-passing verdict stops the run before publication. Required for production. |

Any other value is a configuration error (`VALIDATION_FAILED`), never a silent default.

`WEBSITE_BOT_BLIND_JUDGE_WAIVER=<reason>` is a **deprecated alias**: when it is set and the
new setting is not, enforcement is `advisory` and the waiver's reason is recorded with the
setting's source (`deprecated_waiver`) in every judge report. Setting both is a
configuration error: the two would contradict each other and are not reconciled silently
(L9-UNKNOWN-001). The alias is removed by a later ADR once no environment sets it.

### 2. What each judge does in each mode

| Situation | advisory | blocking |
|---|---|---|
| verdict pass | run continues | run continues |
| verdict fail | recorded with findings; run continues | publication refused (`PRE_DEPLOY_JUDGE_BLOCKED` / `VISUAL_QA_FAILED`) |
| unusable, incomplete or errored verdict | recorded as **inconclusive** together with what was received; run continues | publication refused |
| judge cannot run (no `DEEPSEEK_API_KEY`, no browser, no reachable baseline) | recorded as **not_run** with the reason; run continues | publication refused |
| blind judge, client with no existing site (`assets.sourceSite.url` absent) | **not_applicable** (Q3); run continues | **not_applicable**; run continues |
| blind judge, every decisive trial a tie | **inconclusive**, not fail | publication refused |

Deterministic checks are not judges and stay blocking in both modes: rendered-site
validation, the site-quality checker and every evidence gate (D6, D7).

No verdict is ever re-asked. A trial that returns nothing usable is recorded as such; no
code path repeats a provider call (ADR-0020).

### 3. Production requires blocking enforcement and passing verdicts
`VercelDeployStage` refuses a production deployment (`VERCEL_TARGET=production` with
`WEBSITE_BOT_ALLOW_PRODUCTION=true`) unless, for this build:

- enforcement is `blocking`;
- the blind judge's report for this build is `pass`, or `not_applicable` because the
  client has no existing site (Q3: the judge is mandatory only when a baseline exists);
- the pre-publish visual QA report for this build is `pass`.

It refuses with the typed error `PRODUCTION_DEPLOY_JUDGE_UNMET`, naming each missing condition, before any Vercel call. Preview deployments are
unaffected.

### 4. Where the judges run
- The blind judge runs before `client-source-publish`, as before.
- Visual QA evaluates the **local build** before publish (`pre-deploy-visual-qa`), so its
  findings exist before anything is live. After deployment, `visual-qa` checks that the
  deployed routes are reachable and reports a Vercel deployment-protection login wall as
  its own typed condition (`AUTH_WALL`). It does not ask the model again.
- Neither stage swallows its own failure: the cause recorded is the cause that occurred.

### 5. Blind judge baseline handling
Each candidate route is compared with the baseline page at the same path when that page
exists, otherwise with the baseline home page; the mapping is recorded in the report.
Baseline pages are captured on `load` plus a fixed settle delay, not on network idle,
because analytics beacons on live sites keep the network busy indefinitely.

### 6. Every judge writes a critique report (D8)
Each judge writes one report per run, in the shape of the campaign's section 10a,
under the build's evidence and referenced from the readiness ladder:

- **producer**: judge, model, settings (including that temperature is the adapter's and
  not pinned), prompt or rubric version and digest, trial count, enforcement setting;
- **subject and lineage**: build ID, client, routes, viewports, digests of the judged build
  and of every screenshot;
- **verdict**: per trial and overall, with how the overall verdict was computed;
- **findings**: one per problem for every failing trial and route, with location (route,
  viewport, section or selector, screenshot region or quoted text), what was observed, why
  it fails, severity, per-finding confidence and suggested direction (content, template or
  styling, spec, or the gate's own rule);
- **uncertainty**: disagreement between trials and what could not be assessed;
- **passes**: what was checked and found acceptable;
- **disposition**: written to evidence, returned to the caller, whether it was shown to
  the operator or fed to a repair, and what changed as a result.

A finding without a location or without evidence is kept and flagged as an unsupported
opinion; it is never dropped and never counted as a located defect. The prompts ask the
judges for these fields; the blind judge's ten dimension scores and visual QA's
severity-tagged defects are preserved and extended, not replaced.

The report written to evidence is the shared `JudgeReportV1` (`l9.judge-report/v1`,
`@quantum-l9/bot-interop` 1.4.0, Campaign 8 lane X-1), validated with its runtime validator
before it is written and again when production reads it; an invalid report is never written.
Each judge assembles its run in a Website-Bot working form (`src/validation/judge-report.ts`)
that one function converts to the shared report. Where the shared schema requires a value
the judge did not state (severity, confidence, suggested direction), the stand-in is named in
the finding's reason. A route counts as a location, per the shared schema; viewport, screenshot
region and section are carried in the location's section text. A not-applicable judge is
reported as `not_run` with the reason.

### 7. Console errors from third-party origins
Rendered-site validation records console errors whose source is another origin (for
example analytics) as warnings and fails only on first-party errors. An error with no
determinable source is treated as first-party.

## Consequences
- A development build finishes with a full critique instead of dying on an opinion, and
  the critique says where to look and whether the site or the gate is wrong.
- Production is stricter than before: a waiver can no longer let a NOT_RUN judge through
  to production.
- Operators that set `WEBSITE_BOT_BLIND_JUDGE_WAIVER` keep working and see its
  deprecation in the report.
- The enforcement setting must be added to `.env.example`, `RUNBOOK.md`, `DEPLOYMENT.md` and
  preflight by their owners.
