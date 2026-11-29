# Infisical boot acceptance: 20261129-infisical-boot-6

| Field | Value |
|---|---|
| Run | `20261129-infisical-boot-6`, 2026-11-29T23:07:21.756Z to 2026-11-29T23:08:42.216Z (UTC), lane ACC-1 |
| Purpose | Campaign 8 definition-of-done item 5 (D4, RC7): boot on the bot's own Infisical machine identity only; fail closed |
| Revisions | Website-Bot `fa6796ecf3606dc1d988703d05bcf38a635a4d0b` (harness checkout); SEO-Bot `5a92d150d27fb4ccef1f2f375312e3a10201b72a` (origin/main `5a92d150d27fb4ccef1f2f375312e3a10201b72a`) |
| Mode and input | harness `scripts/acceptance/infisical-boot/run.mjs`; SEO-Bot image from `docker/Dockerfile`; `website:preflight` on `inputs/quantum_ai_partners/domain_spec.normalized.yaml`; no paid provider call, no site build |
| Result | completed: not as required 3c; furthest step: all cases run |
| Failure | none |
| Measurements | SEO-Bot image build 61959 ms; SEO-Bot boot to healthy 2750 ms |
| Gates | per-case verdicts below; no waiver |
| Judge reports | none: no LLM judge runs in this lane |
| Follow-up | see Follow-up section |

## Verdicts

| Case | Verdict |
|---|---|
| 3d | PASS |
| 3b | PASS |
| 3c | BLOCKED_NO_EMPTY_FOLDER |
| 3a | PASS |
| 3e | PASS |
| 4a | PASS |
| 4b | RECORDED_FAIL_CLOSED |
| 4c | PASS |

## Teardown

Verified after teardown: no container, network or volume named `l9acc-20261129infisicalboot6*` remains. The work directory holds scrubbed logs only.

## Follow-up

- 3c BLOCKED_NO_EMPTY_FOLDER. For a secret path that does not exist, Infisical answered {"listed":false,"errorClass":"InfisicalSDKRequestError","status":"404"} and SEO-Bot failed closed as `load_failed` (the class a bad login also gets), not by naming missing configuration. The named-configuration branch needs an existing empty folder in seo-bot-runtime (INFISICAL_BOOT_EMPTY_PATH), which the read-only identities cannot create.
- 4b on this Website-Bot revision: with INFISICAL_REQUIRED=true exit 1 (untyped thrown error, preflight table not printed); without it exit 1 (hydration fails soft, then preflight `secrets.source` FAIL stops the run). Website-Bot PR #335 replaces both paths with a typed fail-closed hydration error; re-run 4b after it merges.
- SEO_BOT_URL in website-bot-runtime is a loopback development address; this run overrode it with the SEO-Bot container's network address. Its production value is a CTO question.

## Notes

- seo-bot-runtime supplies 30 names; website-bot-runtime supplies 24 names
- egress: loopback host proxy relayed from the private network gateway
- build: node:22-alpine base overridden with one trusting the egress CA (no Dockerfile change)

## Case details (scrubbed)

### Case 3d: PASS

```json
{
  "verdict": "PASS",
  "seo-bot-runtime -> Website-Bot project": {
    "allowed": false,
    "stage": "list",
    "errorClass": "InfisicalSDKRequestError",
    "status": "403"
  },
  "website-bot-runtime -> SEO-Bot project": {
    "allowed": false,
    "stage": "list",
    "errorClass": "InfisicalSDKRequestError",
    "status": "403"
  }
}
```

### Case 3b: PASS

```json
{
  "verdict": "PASS",
  "exit": 1,
  "typed_error": true,
  "reached_listen": false,
  "lines": [
    "Fatal startup error: InfisicalBootError INFISICAL_BOOT_FAILED load_failed"
  ],
  "ms": 1574
}
```

### Case 3c: BLOCKED_NO_EMPTY_FOLDER

```json
{
  "verdict": "BLOCKED_NO_EMPTY_FOLDER",
  "reason": "INFISICAL_BOOT_EMPTY_PATH is not set: no pre-existing empty folder in seo-bot-runtime to boot against",
  "absent_path_information": {
    "secret_path": "/l9-acceptance-absent-20261129infisicalboot6",
    "infisical_answer_for_path": {
      "listed": false,
      "errorClass": "InfisicalSDKRequestError",
      "status": "404"
    },
    "exit": 1,
    "failedClosed": true,
    "named": false,
    "missing_names_reported": [],
    "typed_error": "load_failed",
    "lines": [
      "Fatal startup error: InfisicalBootError INFISICAL_BOOT_FAILED load_failed"
    ]
  }
}
```

### Case 3a: PASS

```json
{
  "verdict": "PASS",
  "migrate_exit": 0,
  "migrate_lines": [
    "[2026-11-29 23:08:33.889 +0000] INFO: Starting database migrations...",
    "module: \"migrate\"",
    "[2026-11-29 23:08:34.316 +0000] INFO: Migrations completed successfully",
    "module: \"migrate\""
  ],
  "reached_listen": true,
  "health": "{\"status\":\"healthy\",\"timestamp\":\"2026-11-29T23:08:37.463Z\",\"uptime\":2.543090294,\"components\":{\"database\":\"connected\",\"scheduler\":\"active\"},\"version\":\"1.0.0\"}",
  "boot_ms": 2750,
  "preflight_status": "ready",
  "preflight_checks": [
    "seo_bot_reachable=PASS",
    "seo_bot_machine_auth=PASS",
    "dataforseo_configured=PASS",
    "competitive_landscape_capability=PASS",
    "llm_provider_configured=PASS",
    "seo_content_blueprint_capability=PASS",
    "structured_content_capability=PASS",
    "bot_interop_compatible=PASS",
    "llm_router_compatible=PASS"
  ],
  "llm_provider_detail": "\"DEEPSEEK_API_KEY present\"",
  "version": "2.1.0",
  "bot_interop_version": "1.4.0",
  "bot_interop_contract_digest": "b0102ab48ffa56c8054aff5013005677917bb90e5f49f967f509133ca5beb803",
  "server_lines": [
    "[2026-11-29 23:08:36.599 +0000] INFO: Infisical secrets hydrate",
    "[2026-11-29 23:08:36.600 +0000] INFO: Secrets plane ready",
    "[2026-11-29 23:08:36.602 +0000] INFO: Configuration validated"
  ]
}
```

### Case 3e: PASS

```json
{
  "verdict": "PASS",
  "values_checked": 60,
  "secret_value_occurrences": 0,
  "secret_names_found": [],
  "non_secret_config_occurrences": {},
  "log_bytes": 6281
}
```

### Case 4a: PASS

```json
{
  "verdict": "PASS",
  "exit": 0,
  "secrets_source": "secrets.source             PASS    source_mode=infisical_hydrated",
  "seo_bot_preflight": "seo_bot.preflight          PASS    http://seo-bot:3100 status=ready version=2.1.0 router=1.3.1",
  "contract_digest": {
    "website_bot": "b0102ab48ffa56c8054aff5013005677917bb90e5f49f967f509133ca5beb803",
    "seo_bot": "b0102ab48ffa56c8054aff5013005677917bb90e5f49f967f509133ca5beb803",
    "match": true
  },
  "preflight_lines": [
    "secrets.source             PASS    source_mode=infisical_hydrated",
    "spec.load                  PASS    client_id=quantumaipartners_com build_intent=REDESIGN_IMPROVE",
    "spec.provided_images       PASS    1 provided image(s) present",
    "secret.DEEPSEEK_API_KEY    PASS    present",
    "llm.deepseek_model         PASS    model=[scrubbed:seo-bot-runtime:DEEPSEEK_MODEL]",
    "llm.deepseek_vision_model  PASS    model=deepseek-flash",
    "secret.GEMINI_API_KEY      SKIP    assets.generation.enabled is not true",
    "budget.llm_build_budget    PASS    LLM allowance $10 <= build cap $10",
    "budget.spend_ledger        SKIP    SPEND_LEDGER_PATH unset; in-process LLM_BUILD_BUDGET_USD bounds this build",
    "seo_bot.preflight          PASS    http://seo-bot:3100 status=ready version=2.1.0 router=1.3.1",
    "publish.target             SKIP    local-proof does not publish",
    "PREFLIGHT PASS — no paid call has been made."
  ],
  "tail": [
    "PREFLIGHT PASS — no paid call has been made."
  ]
}
```

### Case 4b: RECORDED_FAIL_CLOSED

```json
{
  "verdict": "RECORDED_FAIL_CLOSED",
  "INFISICAL_REQUIRED=true": {
    "exit": 1,
    "table_printed": false,
    "secrets_source": "absent",
    "error_lines": [
      "/work/packages/infisical-config/dist/secrets.js:123",
      "throw new Error(`Infisical secret load failed (required): ${message}`);",
      "Error: Infisical secret load failed (required): [URL=https://app.infisical.com/api/v1/auth/universal-auth/login] [Method=POST] [StatusCode=401] Invalid credentials",
      "at loadSecrets (/work/packages/infisical-config/dist/secrets.js:123:19)"
    ]
  },
  "INFISICAL_REQUIRED unset": {
    "exit": 1,
    "table_printed": true,
    "secrets_source": "secrets.source             FAIL    INFISICAL_* bootstrap is set but Infisical hydration failed",
    "error_lines": [
      "secrets.source             FAIL    INFISICAL_* bootstrap is set but Infisical hydration failed",
      "-> FIX: Check INFISICAL_CLIENT_ID / INFISICAL_CLIENT_SECRET / INFISICAL_PROJECT_ID (machine identity) and network reach to Infisical.",
      "-> FIX: Add DEEPSEEK_API_KEY to the Infisical project Website-Bot hydrates from (INFISICAL_* bootstrap), or to .env.local for a local run; then re-run make website.",
      "-> FIX: Add SEO_BOT_API_KEY to the Infisical project Website-Bot hydrates from (INFISICAL_* bootstrap), or to .env.local for a local run; then re-run make website.",
      "Infisical secret load failed — continuing with process.env {",
      "error: '[URL=https://app.infisical.com/api/v1/auth/universal-auth/login] [Method=POST] [StatusCode=401] Invalid credentials'"
    ]
  }
}
```

### Case 4c: PASS

```json
{
  "verdict": "PASS",
  "values_checked": 60,
  "secret_value_occurrences": 0,
  "secret_names_found": [],
  "non_secret_config_occurrences": {
    "seo-bot-runtime:DEEPSEEK_MODEL": 1,
    "website-bot-runtime:DEEPSEEK_MODEL": 1
  },
  "log_bytes": 1077
}
```
