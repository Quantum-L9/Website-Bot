<!-- L9_META: layer=documentation, role=tracked_file, status=active, version=1.0.0 -->
# Website-Bot Site Factory Runbook

## Validate

```bash
npm ci --no-audit --no-fund
npm run verify:all
```

## Front door: `make website` (preflight, then run)

Start real builds here. It checks every environmental precondition in a few
seconds, before any paid call, and starts the pipeline only if all of them pass:

```bash
make website SPEC=inputs/quantum_ai_partners/domain_spec.normalized.yaml \
  ARGS="--compile-request=semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml"  # local-proof
make website SPEC=<spec> MODE=end-to-end ARGS="--build-id=<build>"
make website SPEC=<spec> PREFLIGHT_ONLY=1                                            # check only
```

The table prints PASS / FAIL / WARN / SKIP per check, and every check runs in
the same pass, so one run lists every missing dependency. Each FAIL names its
fix, and any FAIL exits non-zero without starting the pipeline. WARN reports a
dependency the build can run without and never blocks. Secret values are never
printed: only whether they are present.

| Check | What it proves | Typical fix |
|---|---|---|
| `secrets.source` | Infisical hydration worked when `INFISICAL_*` is set | fix the machine identity |
| `spec.load` / `spec.provided_images` | `validateDomainSpec` passes for the run's mode (named errors such as `unknown-component`, `empty-components`, `missing-site-url`, `nav-title-too-long`, `business-fact-id-collision`, `business-fact-value-invalid`, `route-target-slug-form`) and every `assets.providedImages[].path` exists | fix the spec or place the files |
| `browser.chromium` | headless Chromium launches (every mode renders and validates the built site) | `npx --no-install playwright install --with-deps chromium` (or `make setup`) |
| `memory.reachability` | memory token present and the memory service answers `health`; mode resolved as the pipeline resolves `L9_MEMORY_MODE` | FAIL only when the mode resolves to `required`; otherwise WARN (memory is optional for a build): start the service or set `L9_MEMORY_MODE=optional` |
| `secret.DEEPSEEK_API_KEY` / `llm.deepseek_model` | DeepSeek key present; `DEEPSEEK_MODEL` is a supported (priced) model | add the key to Infisical; unset a retired model |
| `secret.GEMINI_API_KEY` | needed when the image planner would generate a slot (no provided image fills it, generation not disabled); WARN when an enabled source-site crawl may still supply it, or under REDESIGN where the blueprint decides the slots | add `GEMINI_API_KEY` |
| `budget.llm_build_budget` | `LLM_BUILD_BUDGET_USD` ≤ per-build cap (`--build-cap-usd` / `WEBSITE_BUILD_CAP_USD`, default $10) | lower the allowance |
| `budget.spend_ledger` | when `SPEND_LEDGER_PATH` is set: ledger directory/file writable; remaining (`cap_usd − spent_usd`, or `SPEND_CAP_USD`) ≥ the cap | fix ownership; raise the cap |
| `seo_bot.preflight` | REDESIGN only: `SEO_BOT_URL` and `SEO_BOT_API_KEY` set, SEO-Bot reachable and its machine-authed `/api/build-intelligence/preflight` reports `ready` with the same bot-interop version and `bot_interop_contract_digest` as this build | start SEO-Bot; rotate `SEO_BOT_API_KEY`; fix SEO-Bot's DataForSEO/LLM config; deploy the same bot-interop contract on both sides |
| `judge.enforcement` | `WEBSITE_BOT_JUDGE_ENFORCEMENT` is `advisory` or `blocking` (WARN for the deprecated `WEBSITE_BOT_BLIND_JUDGE_WAIVER`); an end-to-end run with `VERCEL_TARGET=production` also needs `WEBSITE_BOT_ALLOW_PRODUCTION=true` and `blocking` | fix the value; set both for production |
| `publish.target` / `secret.github_publish_token` | publish modes: spec has `deploy` or `provision`; the `publish_credential_ref` env var (default `GITHUB_SITE_TOKEN`) is set | add the deploy block or the token |
| `secret.VERCEL_TOKEN` / `vercel.project` | end-to-end: token plus a project id or provisioning. A deploy hook without a project id fails; with one it is a WARN, because the site's `vercel.json` turns Git deployments off and Vercel does not say whether hooks still deploy | add the Vercel token / project; remove the hook |

After the table, the front door selects the client's compile request and verifies the pinned semantic
compiler at `L9_SEMANTIC_COMPILER_ROOT` (`bash scripts/c11/install-semantic-compiler.sh`). A client's
only request under `semantic/sce-gdr-02/` is used as is; with several, name one with
`ARGS="--compile-request=<request>"`. No request, a COPY spec or no compiler stops here, with the
reason and nothing spent.

SEO-Bot probes time out after `--timeout-ms` (default 5000).

LLM judges (blind judge, visual QA) follow `WEBSITE_BOT_JUDGE_ENFORCEMENT`:
`advisory` (default) records their verdicts without stopping a non-production
run; `blocking` stops on a non-passing verdict and is required for a
production deployment, which also needs passing verdicts for the build
(DEPLOYMENT.md, ADR-0021). `WEBSITE_BOT_BLIND_JUDGE_WAIVER` is a deprecated
alias for `advisory`.

## Pipeline modes

```bash
npm run pipeline:plan                    # dry run of the CI fixture client; builds nothing
npm run pipeline:local-proof -- --spec=<spec> --compile-request=<request> --build-id=<build>
npm run pipeline:publish-proof -- --spec=<spec> --compile-request=<request> --build-id=<build>
npm run pipeline:end-to-end -- --spec=<spec> --compile-request=<request> --build-id=<build> --auto-register-seo-bot
```

A building mode needs a `REDESIGN_IMPROVE` spec, the client's compile request and the pinned compiler
(`L9_SEMANTIC_COMPILER_ROOT`).

SEO-Bot registration happens in the `handoff-emitter` stage of an end-to-end
run started with `--auto-register-seo-bot`. There is no standalone handoff
job; the former `emit-handoff.yml` workflow is retired.

If SEO-Bot is unreachable, unauthorized or not ready, the site stays released
and the run ends with `SEO-Bot onboarding: INCOMPLETE`. Fix the cause and resume
the build (`--resume <build>`): only registration is retried, and the flag does
not have to be repeated. The build workflows show the same state as a warning
and keep `build/evidence` as an artifact.

## Evidence operations

```bash
npm run evidence:show -- --client-id=<client> --build-id=<build> --mode=<mode>
npm run evidence:validate -- --client-id=<client> --build-id=<build> --mode=<mode>
npm run evidence:repair-index -- --client-id=<client> --build-id=<build> --mode=<mode>
npm run evidence:resume -- --client-id=<client> --build-id=<build> --mode=<mode> --from=auto
```

A resume reuses the build's own spec and compile request. Only a build recorded before the request
was kept (`compile_request` absent from `build-economics.json`) needs `--compile-request=<request>`.

## Spec from a live site

```bash
npx tsx scripts/generate-spec.ts <url> --with-assets --out=<spec.yaml> --site-url=<showable-url>
```

When the crawl returns pages, routes, phone, palette, and `seo_contract.site_url` come from the crawl (or `--site-url`). LLM may fill only vertical, geography, and keywords.

## Canonical root

`build/evidence/<clientId>/<buildId>/`

Do not delete or edit evidence to force a retry. Fix the cause and resume the same build transaction.
