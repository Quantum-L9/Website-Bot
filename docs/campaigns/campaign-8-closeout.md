# Campaign 8 close-out brief

Date: 2026-11-30. Scope: `Quantum-L9/Website-Bot`, `Quantum-L9/SEO-Bot`, `Quantum-L9/l9-ci-core`. Specification: `campaign-8-spec-to-site-completion.md`.

## Outcome

Every lane of the campaign is merged and the offline proof is green. The live proof was not run, so the campaign's definition of done is met in part.

| # | Definition of done | State | Evidence |
|---|---|---|---|
| 1 | Offline: five-route QAP replay reaches a built site and release receipt with every gate running | Proven | `docs/evidence/campaign-8/20261130-int-1`, QAP replay 8 of 8 on Website-Bot `92c832e` |
| 2 | Recovery: a run killed after the SEO-Bot leg, and after site build, resumes without re-buying or regenerating | Proven in replay | same run, cases (b) and (c) |
| 3 | Fault injection: provider 503, blank JSON reply, unevidenced judge veto | Proven in replay for the 5xx fault and the veto, cases (e) and (f). The blank-reply case is covered by SEO-Bot's unit suite and was not exercised separately in integration |
| 4 | Live: two capped QAP local-proof runs against real DeepSeek | Not run. Needs the operator's go-ahead to spend |
| 5 | Secrets: each bot boots with only its Infisical identity and fails closed | Proven in Docker for boot, wrong secret, cross-project isolation and log scrubbing (`20261129-infisical-boot-*`). The empty-secret-path case was not run: it needs an empty folder in the SEO-Bot Infisical project |

## What changed

- **SEO-Bot:** transport retry and per-route resume; deterministic content rules; advisory, evidence-bound semantic judge with reports; LLM port with DeepSeek as the default adapter and the router optional; boot order with fail-closed secrets; Compose reads no secrets file.
- **Website-Bot:** typed SEO-Bot failures, mandatory-stage stop, resume after provisioning and after a kill, memory optional; fail-early preflight and spec normalization; Inngest launcher retired (ADR retiring ADR-0006); advisory judges with critique reports (ADR-0021); LLM and image ports; fail-closed Infisical loading at every entry point; allow-listed environment for client-site pushes and child processes; value-based log redaction; image stage degrades instead of failing; contract-driven quality checker.
- **Shared:** rulebook and judge-report schema in `bot-interop`; available slots on the SEO contract.
- **CI:** both bots on make-v2 with a bounded pull-request subset; the cost guard classifies TypeScript repositories on their own terms.

The dispatch register in the specification lists each lane's pull requests.

## Decisions made during the campaign

- Judges are advisory while the bots are in development; they emit critiques with locations and reasons, never a bare verdict.
- The internal-label rule does not report a heading the content contract authored for that section; a heading the renderer invents from a component name still fails.
- The QAP replay answers visual QA with one authored pass verdict. The replay therefore proves the pipeline path, not the visual judge's opinion of the site.
- When the only overlap between open pull requests was the generated stage manifest, agents were allowed to publish past the overlap gate.

## Residual work

| Item | Owner | Note |
|---|---|---|
| Two capped live QAP runs (item 4), evidence under `docs/evidence/campaign-8/` | CTO, on the operator's go-ahead | The only proof of real model output against the gates and of the real visual judge |
| Empty folder in the SEO-Bot Infisical project, then boot case 3c | Infisical keeper, then a re-run of `npm run acceptance:infisical-boot` | SEO-Bot also reports a missing path with the same error as a failed login |
| Production value of Website-Bot `SEO_BOT_URL` (loopback today); plain HTTP on the private Compose network recommended | operator, Infisical keeper | |
| Remove names SEO-Bot never reads from its Infisical project; remove the stale bootstrap entries in the old secret store | operator, Infisical keeper | |
| Bots' memory client moved to the hosted Memory service's OAuth, with per-bot principals (lane M-1) | not dispatched, waits for the operator | Memory is optional for a build today |
| QAP replay is not in the pull-request check; it runs nightly and on dispatch | follow-up | It was red on `main` for several merges before integration caught it |
| A GitGuardian finding on the closed #362 was never identified; the branch was discarded and the republished #364 passed | follow-up | The gitleaks finding on #354 was a test fixture |
| Returning rendered-checker findings to SEO-Bot for a repair pass | scope after the first live run | |
| SEO-Bot Biome reports 146 warnings, no errors | follow-up | Not checked against the pre-campaign count |
