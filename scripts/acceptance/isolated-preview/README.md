# Isolated-preview acceptance harness

Campaign 10 P-4. It lets a fresh spec enter `publish-proof` or `end-to-end` with research as written, against an isolated preview target, through the existing deploy and provision configuration. `scripts/acceptance/live-local-proof` is no longer the only acceptance path.

## Run

```bash
WEBSITE_BOT_PROTECTED_VERCEL_PROJECTS=<prod project id>,<prod project name> \
  npx tsx scripts/acceptance/isolated-preview/run.ts --spec=<spec.yaml> --mode=end-to-end
```

| Flag | Meaning |
|---|---|
| `--spec=S` | Required. The spec; it is copied, never modified |
| `--mode=M` | `publish-proof` (default) or `end-to-end` |
| `--work-root=D` | Parent of the run directories. Default `build/isolated-preview` |
| `--build-id-prefix=P` | Build ids are `P-<UTC yyyymmddhhmmss>-<random>`. Default `c10-preview` |
| `--execute` | Run the build. Without it (the default) the harness runs preflight only and nothing is built, provisioned or deployed |

Exit status: the front door's (0 when preflight, or the build, passes), or 2 when the harness refused before starting.

## What it guarantees

- **Isolation.** Every run gets a new build id and its own directory, holding the derived `spec.yaml`, `site/` and `evidence/`. An existing run directory is never reused.
- **Preview only.**
  - `VERCEL_TARGET=preview` and `WEBSITE_BOT_ALLOW_PRODUCTION=false` are set for the run.
  - A run that sets production is refused.
  - A deploy hook (spec or `CLIENT_VERCEL_DEPLOY_HOOK`) is refused, because it cannot prove a preview.
- **Protected projects.**
  - `WEBSITE_BOT_PROTECTED_VERCEL_PROJECTS` must name the production Vercel projects, by id or name. The harness never hard-codes one.
  - A spec `deploy.vercel_project_id`, a `provision.vercel.project` or a `CLIENT_VERCEL_PROJECT_ID` in that list is refused.
  - Use a separate preview project, never a production alias or custom domain.
- **No live-site ingestion.** `assets.sourceSite.enabled` is set to `false` in the derived spec.
- **Research as written.** `market_research` is never changed; a run is never made green by disabling research.
- **The spec is never rewritten.** A provision block runs with `--provision --no-persist-provision` and `persist_deploy_block: false`.
- **Exactly what is missing.** Refusals name each missing item (`deploy.github_repo`, `provision.github.owner`, `WEBSITE_BOT_PROTECTED_VERCEL_PROJECTS`), and the front door's preflight names every missing secret and setting.

Tests: `tests/unit/isolated-preview-harness.test.ts` (plan and dry run with a stub runner; nothing deploys).
