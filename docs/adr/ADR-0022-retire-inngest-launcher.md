<!-- L9_META: layer=architecture, role=autonomy_adr, status=accepted, version=1.0.0 -->
# ADR-0022: Retire the Inngest Launcher

## Status
Accepted. Supersedes [ADR-0006](ADR-0006-inngest-durable-pipeline-wrapper.md).

## Date
2026-11-29

## Authority
Current explicit operator instruction (AGENTS.md source-of-truth order #1): campaign 8
("spec-to-site completion"), pre-launch decision Q1, answered by the operator on
2026-11-29: retire the Inngest launcher.

## Context
ADR-0006 wrapped `PipelineRunner` in one Inngest function so that builds would be durable,
retried and scheduled. It was made of three pieces: the weekly and manual workflow
`.github/workflows/agent-pipeline.yml`, the event sender `scripts/fire-inngest-event.mjs`,
and the function `src/inngest/website-pipeline.ts`, with `src/lib/budget-guard.ts`,
`src/lib/compensation.ts` and `src/lib/schema.sql` (Postgres job-cost persistence through
`POSTGRES_URL` and `COST_CAP_USD`) as its only consumers.

It never ran a build. It had four independent defects:

- The sender sent no `buildId`, and the function throws without one.
- Nothing in the repository served the function, so no process could receive the event.
- The workflow's default spec path `inputs/domain-spec.yaml` does not exist, and
  `INNGEST_EVENT_KEY` was never configured.
- The function wrapped the whole pipeline in one step with two retries. That gave no
  stage-level durability, and every retry bought the SEO-Bot blueprint again.

## Decision
The Inngest launcher is removed, together with everything that existed only for it:

- `src/inngest/website-pipeline.ts`, `scripts/fire-inngest-event.mjs`,
  `.github/workflows/agent-pipeline.yml`, and the `inngest` dependency;
- `src/lib/budget-guard.ts`, `src/lib/compensation.ts`, `src/lib/schema.sql`;
- the `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` and `POSTGRES_URL` probes in
  `scripts/verify-secrets-live.mjs` and their entries in `secrets-doctor.yml`.

A build is started directly: `make website` (preflight, then `scripts/run-pipeline.ts`),
or `run-pipeline` from a workflow or a service unit. Durability comes from the
pipeline's own stage checkpoints and `--resume <buildId>`, not from a wrapper that
restarts the whole run. Spend is bounded by the per-build budget (`LLM_BUILD_BUDGET_USD`,
`WEBSITE_BUILD_CAP_USD`) and the optional shared spend ledger (`SPEND_LEDGER_PATH`).

## Consequences
- One code path starts a build; there is no second launcher that can skip gates.
- A third-party dependency and two secrets are gone; no Postgres is needed for job cost.
- Scheduled builds, if they are wanted later, are a scheduler that calls the same
  `run-pipeline` entry point. They are not part of this decision.
- `ADR-0006`'s budget pressure modes and compensation registry are withdrawn with it.
  Rollback of an external mutation remains a manual operator action.

## Related Artifacts
- Removed: the paths listed under Decision.
- Kept: `scripts/run-pipeline.ts`, `src/pipeline/ResumeTarget.ts`,
  `src/pipeline/SpendLedger.ts`, `src/preflight/**`.
