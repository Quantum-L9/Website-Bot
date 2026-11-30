# Campaign 8: spec-to-site completion (Website-Bot + SEO-Bot)

Status: ACTIVE. Operator GO given 2026-11-29. Wave 0 in progress; Wave 1 dispatched.

This document is the campaign's specification and work-unit register. It is maintained only by the CTO session, in a docs-only pull request. Coding agents never push to that pull request or edit this file; a needed change to it is a CTO-QUESTION.
Prepared 2026-11-29 by the CTO session `session_01X2K62HFQRsA8xiS9Sp3fsP`.
Baselines: Website-Bot `0f580c2`, SEO-Bot `2cb3838`, l9-ci-core `b210ed8`.

## 1. Objective and definition of done

Make the two bots build a website from a client spec to a finished site, reliably, on a server.

Done means all of these, each proven separately:

1. **Offline:** a recorded five-route QAP replay with realistic thin-facts content reaches a built site and a release receipt in local-proof, with every gate running (no overlay of hand-written copy, no waiver).
2. **Recovery:** a run killed after the SEO-Bot leg, and a run killed after site build, each resume to completion without re-buying the blueprint or regenerating accepted routes.
3. **Fault injection:** one injected provider 503 and one blank JSON reply do not fail the run; one injected unevidenced judge veto does not fail the run.
4. **Live:** one capped QAP local-proof run against real DeepSeek completes; then a second run completes. One green run is not acceptance.
5. **Secrets:** each bot boots with only its Infisical machine identity in its environment and fails closed when a required name is missing.

Out of scope: production deployment of a client site, new product features, the QAP spec itself (no change is justified), raising content-repair counts or weakening schemas to get green.

Two kinds of retry are kept apart throughout. A **content repair** asks the model to rewrite a draft that failed validation; its bound of one is not raised. A **transport retry** repeats a provider request that returned no usable reply (429, 5xx, timeout, blank body); it is added only in SEO-Bot's direct DeepSeek adapter (lane SB-1), bounded, recorded per attempt, and decided in a new SEO-Bot ADR. Website-Bot's own adapter keeps ADR-0020's rule of no provider fallback and no automatic retry.

## 2. Operator decisions already recorded

| # | Decision |
|---|---|
| D1 | DeepSeek is the primary LLM for text, reasoning and vision in both bots. In SEO-Bot the LLM-Router stays as an optional adapter. In Website-Bot the router stays retired from the execution path and `src/services/llm.ts` stays the single provider adapter, as ADR-0020 and the repository's locked decisions require. |
| D2 | Port/adapter architecture: bot logic names a task profile, never a model or vendor. Models are configuration. SEO-Bot's router-based modules migrate onto the port, recorded in a new SEO-Bot ADR. In Website-Bot the port sits in front of the one DeepSeek adapter; adding a second text provider there would need an ADR that supersedes ADR-0020 and is not part of this campaign. |
| D3 | Gemini stays for image generation, behind an image port. DeepSeek has no hosted image API; Janus-Pro rejected (384px output, not on DeepSeek's API). |
| D4 | Secrets come from Infisical: one project and one machine identity per bot. Adding missing tokens to Infisical is the LAST step of the campaign. |
| D5 | `Quantum-L9/l9-ci-core` is in scope for the cost-guard fix. TypeScript gets its own first-class classifier; it is not judged through Python logic. |
| D6 | Gates are not deleted or weakened. Each over-restrictive gate gets the narrowest change that keeps its protection. |
| D7 | While the bots are in development and under test, an LLM judge's verdict does not stop a build. This covers all three LLM judges: Website-Bot's pre-deploy blind judge and visual QA, and SEO-Bot's semantic content judge. Each runs, reports, and the run continues. Deterministic checks are not judges and stay blocking. A production deployment still requires the judges to pass. No verdict is re-asked: ADR-0020 stays unamended, with no automatic retry anywhere in Website-Bot. |
| D8 | A judge reports a critique, not a bare verdict. Pass, fail or inconclusive alone carries too little to fix the site or to decide whether the gate is wrong, and does not meet the organization's signal invariants (`Quantum-L9/.github` `semantics/invariants.yaml`, L9-SIGNAL-001, -003, -004). Every judge emits the report defined in section 10a. |

## 3. Pre-launch decisions (answered by the operator 2026-11-29)

| # | Question | Decision |
|---|---|---|
| Q1 | Inngest launcher in Website-Bot | **Retire.** See section 4. |
| Q2 | Memory service during a build | **Optional for the build path**, checked in preflight; an outage is recorded and does not kill a paid build. |
| Q3 | Blind judge for clients with no existing site | Record **not applicable** and proceed; mandatory when a baseline site exists. |
| Q4 | SEO-Bot answer-engine (Perplexity) | Spike DeepSeek's built-in web search first; if citations fall short, that one module uses the optional router adapter and is disabled when its key is absent. |
| Q5 | Pool size | Five: the two existing agents plus three launched at GO. |
| Q6 | `pip-audit` and `no-bytecode` checks on Website-Bot | **Resolved, no change.** They are jobs of the org-wide required workflow (`l9-ci-core` `org-ci.yml`), not of Website-Bot. `pip-audit` detects no Python project and passes as not applicable; `no-bytecode` confirms no compiled Python is tracked. Removed from lane WB-3. |
| Q7 | PR test policy | Both bots migrate to make-v2: pull requests run a bounded `test-fast` selection; the full suites run nightly and on dispatch, and the CTO runs them on the combined revision at every gate. In progress as part of Wave 0. |

## 4. The Inngest launcher

**What it is.** Three pieces in Website-Bot: a weekly and manual GitHub workflow (`agent-pipeline.yml`), a script that sends a `website/pipeline.requested` event to Inngest's cloud (`scripts/fire-inngest-event.mjs`), and a function meant to receive that event and run the pipeline (`src/inngest/website-pipeline.ts`). The idea was durable, retried, scheduled builds.

**Why it does not work.** Four independent breaks:

- The launcher sends no `buildId`; the function throws without one.
- Nothing in the repo serves the function, so no process can receive the event.
- The workflow's default spec path `inputs/domain-spec.yaml` does not exist, and `INNGEST_EVENT_KEY` is not set.
- The function wraps the whole pipeline in one step with two retries, so it gives no step-level durability and each retry re-buys the blueprint.

**Recommendation: retire it.** On a server the pipeline is started directly (a service unit or a small job runner). Durability should come from the pipeline's own checkpoints, which lane WB-1 repairs. Retiring it removes a third-party dependency, two secrets, and a second code path that skipped redesign gates until recently. If scheduled builds are wanted later, add a scheduler that calls the same CLI entry point.

## 5. Campaign repository set

| Repository | Access | Role |
|---|---|---|
| Quantum-L9/Website-Bot | write | lanes WB-*, X-1, V-1 |
| Quantum-L9/SEO-Bot | write | lanes SB-*, X-1, V-1 |
| Quantum-L9/l9-ci-core | write | lane L0 only |
| Quantum-L9/.github | read | authority checkout; never written |
| Quantum-L9/Cursor-Governance | read | session source for every agent |

## 6. Findings consolidated into root causes

Seven auditors plus two follow-ups produced about 90 findings. They reduce to eight root causes. IDs are used in the lane table.

| RC | Root cause | Key evidence |
|---|---|---|
| RC1 | **No recovery.** One provider error fails the whole five-route package; accepted routes are discarded; resume is broken past site build; a retry buys a different blueprint. | SEO-Bot `deepseek-llm.ts:480-585`, `structured-content.ts:224-253`; Website-Bot `PipelineRunner.ts:412-416`, `RedesignContentAuthorityStage.ts:115-151`. Reproduced. |
| RC2 | **Two rulebooks.** Website-Bot's rendered-site checker enforces word floors, a banned-heading list and duplicate rules that the content producer is never told; rule vocabularies are hand-copied between repos. | Website-Bot `site-quality/checks.ts:124-196`; SEO-Bot `claim-grounding.ts:354-361`. Reproduced. |
| RC3 | **Unsatisfiable page contract.** Uncovered content slots are dumped on the hero; the two bots disagree on what an FAQ section is; the template fails its own checker. | Website-Bot `WebsiteBuildBlueprintCompiler.ts:198-203`, `SiteAssemblerStage.ts:680-685`, `LeadForm.astro:48`, `ServiceArea.astro:16`. |
| RC4 | **Verdicts without evidence or tolerance.** The LLM judge vetoes with no finding and no pinned temperature; one repair is shared by about 15 checks; substring matching flags honest prose; blind judge and visual QA need unanimous single-shot verdicts. | SEO-Bot `structured-content.ts:1845-1877`, `claim-grounding.ts`; Website-Bot `blind-judge.ts`, `VisualQAStage.ts`. Reproduced on the SEO-Bot side. |
| RC5 | **Errors surface late and unlabelled.** SEO-Bot's typed failures arrive as `UNKNOWN`; bad component names and missing `site_url` pass validation then fail after the paid calls; "recoverable" failures let a run publish before failing. | Website-Bot `PipelineRunner.ts:292-315`, `SiteAssemblerStage.ts:817-826`, `SchemaGeneratorStage.ts:155-159`. |
| RC6 | **Hidden environment dependencies.** Memory is `required` by default and kills every LLM call; SEO-Bot needs nine keys to boot including two retired ones; workflows lack a browser or skip mandatory stages. | Website-Bot `memory-credentials.ts:83-88`; SEO-Bot `config.ts:29-60`; `emit-handoff.yml:51`. Reproduced. |
| RC7 | **Secrets plane is not fail-closed or isolated.** Config validates before Infisical loads; `.env` shadows the vault; one Admin identity spans every project; the generated site's build gets every secret; secret references are not allow-listed. | SEO-Bot `logger.ts:23`, `config.ts:264-275`; Website-Bot `SiteBuildStage.ts:134`, `VercelProvisioner.ts:214-216`. |
| RC8 | **No realistic rehearsal.** No offline QAP replay exists; no test shows thin-facts content passing; the one passing fixture reaches the word floor with unverified claims. | Website-Bot `tests/quality/replay-overlay`, `tests/e2e-replay`. Reproduced. |

Findings checked and closed: the four defects in the original external audit (fixed on main by #141, #142, #152); the bot-interop contract (byte-identical in both repos); spec normalization as a cause of QAP failures (the QAP input never passes through the normalizer); timeouts for five routes.

## 7. Lanes

Pool of five agents. Each agent owns a chain; lanes in a chain run in order and stack. Paths are disjoint across chains.

### Wave 0: unblock CI (in progress)

| Lane | Repo | Scope | Acceptance |
|---|---|---|---|
| L0 | l9-ci-core | Cost guard gets a first-class TypeScript classifier (PR #376, merged 2026-11-29 as `16f097f`). | Guard classifies both repos truthfully: SEO-Bot whole suite, Website-Bot unreadable runner. |
| L0a | SEO-Bot | Migrate to make-v2 with a literal `repo-test-fast` vitest selection; full suite on nightly and dispatch. | `Analyze (central Core)` green on the migration PR; Dependabot #156 then merged. |
| L0b | Website-Bot | Migrate to make-v2 with a literal `repo-test-fast` selection; full local suite, browser gates and replay on nightly and dispatch. | `Analyze (central Core)` green on the migration PR; Dependabot #319 then merged. |

Nothing else can merge until L0 lands.

### Wave 1: recovery, fail-early, boot (parallel)

| Lane | Agent | Repo | RC | Scope | Owned paths | Acceptance |
|---|---|---|---|---|---|---|
| SB-1 | A | SEO-Bot | RC1, RC4 | Transport retry with backoff for 429, 5xx, timeout and blank JSON, recorded as attempts and not as content repairs. Pin temperature per operation. Persist accepted routes keyed by contract digest and route ID so a re-request resumes at the failed route. Fix run-evidence validation that rejects successful runs. Type ledger I/O errors. Record attempt duration. Model IDs and pricing read from config. The transport-retry decision is recorded in a new SEO-Bot ADR in this lane. | `src/build-intelligence/deepseek-llm.ts`, `structured-content.ts`, `run-llm-audit.ts`, `src/services/seo-blueprint-output-budget.ts`, their tests, one new file under `adr/` | Injected 503 and blank reply on route 3 of 5: package seals, routes 1-2 not regenerated. Run evidence validates for a run with a judge re-ask. |
| SB-3a | B | SEO-Bot | RC6, RC7 | Infisical hydration before any config validation; no cached config taken before hydration. Fail closed when the bootstrap is set. Router and Perplexity keys optional at boot; DeepSeek key required for build-intelligence. `.env` git-ignored. Allow-list for `env://` references. Log redaction. Keys out of request URLs. Fix or remove the `autonomy-ops` workflow entry point. | `src/core/**`, `src/index.ts`, `src/services/secret-ref.ts`, `src/api/security.ts`, `.gitignore`, `.env.example`, `docker/**`, `.github/workflows/autonomy-ops.yml` | Server boots with only the Infisical bootstrap plus a stubbed vault; boot fails with a named missing key; a handoff naming `env://DATABASE_URL` is refused. |
| WB-1 | C | Website-Bot | RC1, RC5, RC6 | Resume that works past site build and with images (stop overwriting digested evidence; restore output directory on skip). Reuse an accepted blueprint when only the content package is missing. Carry SEO-Bot's typed error, run ID and attempt path through as a typed build error; send `run_ref`. Mandatory-stage failure stops the run. Memory per Q2. Provisioning no longer breaks the resume digest. | `src/pipeline/PipelineRunner.ts`, `FactoryExecutionPlan.ts`, `SpendLedger.ts`, `evidence/**`, `src/services/memory*.ts`, `src/intelligence/SeoBuildIntelligenceHttpClient.ts`, `src/stages/RedesignContentAuthorityStage.ts`, `SiteBuildStage.ts` (evidence write only), `SchemaGeneratorStage.ts`, `DesignIntelligenceStage.ts`, `src/provisioning/SpecDeploymentWriter.ts` | Kill after SEO-Bot leg and after site build: both resume to a receipt with zero new blueprint calls. A 422 from SEO-Bot shows its code and run ID in failure evidence. |
| X-1 | D | both | RC2, D8 | Add the shared judge-report schema of section 10a to `bot-interop` so all three judges emit one shape. Extend the shared contract (`bot-interop`) to carry presentation and quality rules: word floors per route class, anchor and label limits, banned-heading list, no-repeat rule, credential-token vocabulary. Bump the version; expose the source digest in preflight. Land byte-identical in both repos. | `packages/bot-interop/**` in both repos, `contracts/**` | Parity validator green in both repos; preflight rejects a mismatched digest. |
| WB-3 | E | Website-Bot | RC5, RC6 | Spec validation rejects unknown component names, empty component lists, missing `site_url`, duplicate fact IDs, raw-versus-normalized slug mismatches. Preflight checks browser launch, memory per Q2, SEO-Bot contract digest, model pricing. Normalizer: `--check` agrees with write; unquoted scalars rejected loudly. Workflows install a browser and stop skipping mandatory stages. Retire Inngest per Q1. Docs and `.env.example` match code. | `src/pipeline/validateDomainSpec.ts`, `src/preflight/**`, `scripts/normalize-spec.ts`, `scripts/preflight-website.ts`, `.github/workflows/**`, `src/inngest/**`, `scripts/fire-inngest-event.mjs`, `RUNBOOK.md`, `DEPLOYMENT.md`, `TODO.md`, `.env.example` | Each bad spec fails before any paid call, with a named error. Preflight on a clean host lists every missing dependency. |

### Wave 2: one rulebook and evidence-based gates

| Lane | Agent | Repo | RC | Scope | Owned paths | Acceptance |
|---|---|---|---|---|---|---|
| SB-2 | A (after SB-1) | SEO-Bot | RC4, RC2, D7, D8 | The semantic judge becomes advisory under an enforcement setting (advisory by default in development, blocking required for production use): its findings no longer fail a route or consume the repair, and its report (section 10a) is returned in the response and run evidence. It must cite a quoted span or requirement per finding and state its uncertainty; it is given the clamped requirements, not the raw search context. Deterministic rules stay blocking, with these corrections: whole-word matching; "N years" scoped to tenure; verified URLs allowed; shape errors do not consume the authored repair; deterministic fixes for unsupported quotes and exact-duplicate items; functional sections exempt from the 10-word floor; verified contact facts exempt from cross-route duplication; `competitive_gaps` check moved inside the batch repair. Rule limits are read from the X-1 contract. The enforcement setting is recorded in a new SEO-Bot ADR. | `src/build-intelligence/content-validator.ts`, `claim-grounding.ts`, `content-duplication.ts`, `schema-guards.ts`, `seo-content-blueprint.ts`, repair logic in `structured-content.ts`, one new file under `adr/` | A route with a judge objection and no deterministic finding seals in advisory mode, with the full judge report in the response and evidence. The nine honest sentences from the audit pass; invented credentials still fail. A thin-facts five-route fixture with a generated (not hand-written) reply set seals. |
| WB-2 | D (after X-1) | Website-Bot | RC2, RC3 | Assign uncovered slots to the section that renders them, never by default to the hero; FAQ section definition aligned with SEO-Bot and rendered wherever assigned. Template stops failing its own checker. Checker: severity tiers, template-owned copy exempt, utility routes classified by component, internal-label and artifact matches narrowed, nav rule scoped to primary nav. Findings returned to SEO-Bot for one bounded repair of the named routes, producing a new sealed package. | `src/intelligence/WebsiteBuildBlueprintCompiler.ts`, `compile-page-content-contract.ts`, `src/validation/site-quality/**`, `src/stages/SiteQualityCheckStage.ts`, `SiteAssemblerStage.ts`, `StructuredContentProjectionStage.ts`, `astro_template/**` | QAP home hero owns only hero slots. A site with two form routes passes. A leaked internal label still fails. |
| SB-3b | B (after SB-3a) | SEO-Bot | D1, D2 | New SEO-Bot ADR for the port, superseding the router-first parts of ADR-0003 and ADR-0011. LLM port with named task profiles and a config-driven provider and model map. DeepSeek adapter default; router adapter loads only with its key. Migrate SERP, link-building, behaviour, plan-synthesis and answer-engine (per Q4) onto the port. | `src/llm/**` (new), `src/services/llm*.ts`, `src/modules/**`, `src/intelligence/plan-synthesizer.ts` | Server boots and each module runs with no router keys. Changing a profile's model is a config edit with no code change. |
| WB-5 | E (after WB-3) | Website-Bot | D1-D3, RC7 | LLM port with config-driven models in front of the single DeepSeek adapter (ADR-0020 unchanged). Image port with Gemini adapter; optional slots skipped with a recorded note when no key. Every entry point hydrates and fails closed. Generated-site build receives a filtered environment. Allow-list for `env://` pushed to Vercel. The vendored router package stays a declared dependency for the reasons ADR-0020 gives. | `src/services/llm.ts`, `src/services/images/**`, `src/stages/Image*.ts`, `scripts/lib/hydrate-secrets.mjs`, entry scripts not owned by WB-3, `SiteBuildStage.ts` (child env only, stacked on WB-1), `src/provisioning/VercelProvisioner.ts`, `package.json` | Build with no Gemini key completes when only optional slots need images. Generated-site build environment contains no bot secret. |
| WB-4 | C (after WB-1) | Website-Bot | RC4, D7 | Judge enforcement becomes a setting with two values: advisory (the default during development) and blocking. In advisory, the blind judge and visual QA run, write the judge report of section 10a (every finding with its location, evidence, reason and uncertainty, for every failing trial and route, not only the first), and never stop local-proof, publish-proof or a preview deployment; an unusable or errored verdict is recorded as inconclusive with what was received. A production deployment requires blocking enforcement and a passing verdict, and refuses otherwise. No re-ask of any verdict. Also: no-baseline clients record not applicable (Q3); baseline pages are mapped with a home-page fallback so a redesign with new routes can be compared; visual QA also runs against the local build before publish so its finding is known before anything is live; the console-error check ignores third-party origins. The decision is recorded in a new Website-Bot ADR in this lane. | `src/validation/blind-judge.ts`, `rendered-site.ts`, `src/stages/PreDeployBlindJudgeStage.ts`, `VisualQAStage.ts`, `ReleaseReceiptFinalizerStage.ts` (stacked on WB-1), `VercelDeployStage.ts` (production precondition only), `scripts/verify-visual-qa.mjs`, `scripts/quality/judge.ts`, one new file under `docs/adr/` | In advisory mode a failing, an unparseable and an errored judge verdict each let a preview run finish, and the evidence holds a report from which each failure can be located and its reason read without re-running the judge. In either mode a production deployment without a passing verdict is refused. |

### Wave 3: proof

| Lane | Agent | Repo | Scope | Acceptance |
|---|---|---|---|---|
| V-1 | E + A | both | Recorded five-route QAP replay with realistic thin-facts content on both sides, including fault-injection cases. | Definition-of-done items 1 to 3, in CI. |
| INT | CTO | both | Integration on the combined revision: offline suites, replay, then two capped live local-proof runs. | Definition-of-done item 4. Never delegated. |

### Wave 4: secrets finalization (last, per D4)

| Step | Owner | Scope |
|---|---|---|
| SEC-1 | CTO drafts, operator applies | Per-bot secret manifest: exact names each project holds, shared values, names to remove. |
| SEC-2 | Operator | One machine identity per bot, read-only, own project, Production only. Remove the shared Admin identity from both bot projects. |
| SEC-3 | Operator | Add missing names. SEO-Bot: `DATABASE_URL`, `REDIS_URL`, `OPERATOR_API_KEY`, site-maintenance GitHub token and deploy hook, memory token if Q2 keeps memory. Website-Bot: provisioning tokens, memory token if kept. |
| SEC-4 | Operator, agent verifies | Remove names neither bot reads; retire duplicate GitHub Actions secrets; remove router and Perplexity keys once SB-3b is merged, unless Q4 keeps the router for one module. |

## 7a. Dispatch register (updated 2026-11-30 00:50 UTC)

The operator suspended the five-agent pool limit on 2026-11-29, so every lane that can run without editing another lane's files was dispatched at once. Agents are archived once every pull request they published is merged.

| Agent | Lane | Repo | State | Pull requests |
|---|---|---|---|---|
| A | SB-1 provider retry, per-route resume, run-evidence fix | SEO-Bot | merged, archived | #158, #159 |
| B | SB-3a boot order, fail-closed secrets, compose from Infisical, config registration | SEO-Bot | merged, archived | #168, #176, #177, #178, #185 |
| C | WB-1 resume, typed SEO-Bot errors, mandatory stop, memory optional | Website-Bot | merged | #324, #325, #328, #330, #349 |
| C | WB-5b child-process environment allow-list; image-stage degrade | Website-Bot | assigned | |
| D | X-1 shared rulebook and judge-report schema | both | merged, archived | SEO-Bot #161; Website-Bot #342 |
| E | WB-3 fail-early validation, preflight, Inngest retirement | Website-Bot | merged | #327, #329, #332, #337, #338, #341 |
| F | SB-3b LLM port and module migration | SEO-Bot | port merged (#171); adapters and module migration open | #172, #173 |
| G | WB-2a template, checker severity tiers, slot assignment | Website-Bot | template and checker merged (#347, #348); slots open | |
| H | WB-4 advisory judges with reports | Website-Bot | slice 1 merged (#333); slices 2 to 6 open | |
| I | WB-5a provider ports, fail-closed secrets loading | Website-Bot | ports and loading merged (#331, #334, #335); env allow-list and redaction open | |
| J | V-1a five-route QAP replay harness | Website-Bot | merged | #343 |
| K | SB-2a deterministic content-rule corrections | SEO-Bot | merged, archived | #164, #165 |
| L | SB-2b advisory semantic judge with reports; deterministic fixes | SEO-Bot | enforcement, evidence-bound judge, deterministic fixes merged (#179, #180, #183); reports open | #184 |
| M | WB-2b available slots on the contract; contract-driven checker | both | merged so far: SEO-Bot #174, #181, #182; Website-Bot #344, #346 | |
| N | ACC-1 Infisical boot acceptance in Docker; Biome pin | Website-Bot | merged | #345, #350, #351 |
| CTO | INT integration and two capped live runs | both | queued | gates G1 and G2 |
| operator's Infisical keeper | empty folder for boot case 3c; production `SEO_BOT_URL`; prune unused names | Infisical | pending | |

Not yet dispatched: M-1, the bots' memory client moved to the hosted Memory service's OAuth, waits for the operator.

Every agent drives its own pull requests to green and reports readiness in its own transcript. The CTO does not subscribe to lane pull requests; it reads agent status on its own check-ins, reviews each ready pull request against its lane, and merges.

## 8. Sequencing and gates

1. **G0:** L0 merged; both Dependabot PRs merged.
2. **G1:** Wave 1 merged; offline suites green on both mains.
3. **G2:** Wave 2 merged; V-1 replay green in CI.
4. **G3:** INT passes two live runs.
5. **G4:** Wave 4 applied; each bot boots from its own identity.

Stacking: A = SB-1 then SB-2. B = SB-3a then SB-3b. C = WB-1 then WB-4. D = X-1 then WB-2. E = WB-3 then WB-5 then V-1. Two files are touched by two chains and are sequenced, not edited concurrently: `SiteBuildStage.ts` (WB-1 before WB-5) and `structured-content.ts` (single chain A).

## 9. Risks

- **A lucky green run.** Mitigated by acceptance that falsifies each failure mechanism on its own (fault injection, two live runs).
- **Contract change breaks the seam.** X-1 lands in both repos together with a version bump and a preflight digest check.
- **Gate loosening by accident.** Every gate lane carries a negative test proving the protected defect still fails.
- **Advisory judges hide a bad site.** Mitigated by recording every verdict in the readiness ladder and evidence, by the deterministic rendered-site and quality checks staying blocking, and by production deployment still requiring a passing verdict.
- **Live spend.** Live runs are capped, local-proof only, no DataForSEO, and run by the CTO.
- **Unknowns not resolved by the audit:** which SEO-Bot revision is deployed; whether a proxy with a short idle limit fronts it; real failure rates of the judge and of DeepSeek. The first live run measures the last one.

## 10. Evidence

Every build run made for this campaign saves its outcome under `docs/evidence/` in the repository where the run was started; a run that crosses both bots is recorded in Website-Bot. The layout and required fields are in [`docs/evidence/README.md`](../evidence/README.md). A run with no evidence record does not count toward any acceptance in this document.

- Lane agents commit the evidence for their own runs in their own lane pull request.
- The CTO commits integration and live-run evidence in a separate evidence pull request, never in a lane's branch.
- Evidence holds measurements and sanitized receipts only: no secret, no credential, no raw model output, no client-confidential copy.

## 10a. Judge report

Every LLM judge (blind judge, visual QA, SEO-Bot semantic judge) writes one report per run in this shape. The schema lives in `bot-interop` (lane X-1) so both bots and any later consumer read the same thing. The deterministic quality checker and rendered-site validation report their findings in the same shape where a field applies.

| Part | Content | Invariant it serves |
|---|---|---|
| Producer | which judge, model and settings, prompt or rubric version, trial number | L9-SIGNAL-001 (producer) |
| Subject and lineage | build ID, route, viewport or section, and the digests of the artifacts judged (site build, content package, screenshots) | L9-SIGNAL-001 (lineage) |
| Verdict | pass, fail, inconclusive or not run, per trial and overall, with how the overall verdict was computed | L9-SIGNAL-001 (governing meaning) |
| Findings | one entry per problem, for every failing trial and route: the criterion or dimension; where it is (route, section, selector, screenshot region or quoted text span); what was observed; why that fails the criterion; severity | L9-SIGNAL-001 (pertinent evidence) |
| Uncertainty | the judge's stated confidence per finding, disagreement between trials, and anything it could not assess | L9-SIGNAL-001 (uncertainty) |
| Suggested direction | for each finding, which of these it points at: content, template or styling, spec, or the gate's own rule or threshold | consumer need: fix the site or change the gate |
| Passes | what was checked and found acceptable, so a pass is not an empty claim | L9-SIGNAL-001 (material context) |
| Disposition | what happened to the report: written to evidence, returned to the caller, shown to the operator, fed to a repair, and whether anything changed as a result | L9-SIGNAL-004 (production, delivery and consumption kept distinct); L9-SIGNAL-003 (a finding nobody acted on is a challenge, not learning) |

Rules: a finding with no location or no evidence is recorded as an unsupported opinion and marked as such, never dropped and never counted as a located defect. A report is evidence under section 10 and follows its rules (no secret, no client-confidential copy beyond the committed spec; quoted spans of generated site copy are allowed because the report is about that copy).

## 11. Launch protocol

At GO: the CTO launches three more agents in one sitting, assigns Wave 1, and schedules its own check-in. Agents report by transcript, publish through `make pr`, own their PRs to ready-to-merge. The CTO integrates and merges on the operator's authority, and contacts the operator only for an authority question, a stalled permission prompt, or the gate reports G0 to G4.
