# Infisical boot acceptance: 20261130-infisical-boot-7

| Field | Value |
|---|---|
| Run | `20261130-infisical-boot-7`, 2026-11-30T00:23:17.484Z to 2026-11-30T00:25:10.967Z (UTC), lane ACC-1 |
| Purpose | Campaign 8 definition-of-done item 5 (D4, RC7): boot on the bot's own Infisical machine identity only; fail closed |
| Revisions | Website-Bot `509ea6acf4a01e3bbf8dea1d3330d3d6bb1c0f9c` (harness checkout); SEO-Bot `a3de1e97e5cfd5f69af006665580fd9e35512a0f` (origin/main `a3de1e97e5cfd5f69af006665580fd9e35512a0f`) |
| Mode and input | harness `scripts/acceptance/infisical-boot/run.mjs`; SEO-Bot image from `docker/Dockerfile`; `website:preflight` on `inputs/quantum_ai_partners/domain_spec.normalized.yaml`; no paid provider call, no site build |
| Result | completed: not as required 3c, 4a; furthest step: all cases run |
| Failure | none |
| Measurements | SEO-Bot image build 76660 ms; SEO-Bot boot to healthy 3778 ms |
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
| 4a | FAIL |
| 4b | RECORDED_FAIL_CLOSED |
| 4c | PASS |

## Teardown

Verified after teardown: no container, network or volume named `l9acc-20261130infisicalboot7*` remains. The work directory holds scrubbed logs only.

## Follow-up

- 3c BLOCKED_NO_EMPTY_FOLDER. For a secret path that does not exist, Infisical answered {"listed":false,"errorClass":"InfisicalSDKRequestError","status":"404"} and SEO-Bot failed closed as `load_failed` (the class a bad login also gets), not by naming missing configuration. The named-configuration branch needs an existing empty folder in seo-bot-runtime (INFISICAL_BOOT_EMPTY_PATH), which the read-only identities cannot create.
- 4b on this Website-Bot revision: with INFISICAL_REQUIRED=true exit 1 (untyped thrown error, preflight table not printed); without it exit 1 (hydration fails soft, then preflight `secrets.source` FAIL stops the run). Website-Bot PR #335 replaces both paths with a typed fail-closed hydration error; re-run 4b after it merges.
- SEO_BOT_URL in website-bot-runtime is a loopback development address; this run overrode it with the SEO-Bot container's network address. Its production value is a CTO question.
- 4a FAIL: see case details.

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
  "ms": 5517
}
```

### Case 3c: BLOCKED_NO_EMPTY_FOLDER

```json
{
  "verdict": "BLOCKED_NO_EMPTY_FOLDER",
  "reason": "INFISICAL_BOOT_EMPTY_PATH is not set: no pre-existing empty folder in seo-bot-runtime to boot against",
  "absent_path_information": {
    "secret_path": "/l9-acceptance-absent-20261130infisicalboot7",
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
    "[2026-11-30 00:24:53.626 +0000] INFO: Starting database migrations...",
    "module: \"migrate\"",
    "[2026-11-30 00:24:54.164 +0000] INFO: Migrations completed successfully",
    "module: \"migrate\""
  ],
  "reached_listen": true,
  "health": "{\"status\":\"healthy\",\"timestamp\":\"2026-11-30T00:24:58.234Z\",\"uptime\":3.551055261,\"components\":{\"database\":\"connected\",\"scheduler\":\"active\"},\"version\":\"1.0.0\"}",
  "boot_ms": 3778,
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
  "bot_interop_version": "1.5.0",
  "bot_interop_contract_digest": "89d41b088ac363fcbda950c30fe264a22a3369ae8572c8e05ed488817745cbf0",
  "server_lines": [
    "[2026-11-30 00:24:56.615 +0000] INFO: Infisical secrets hydrate",
    "[2026-11-30 00:24:56.616 +0000] INFO: Secrets plane ready",
    "[2026-11-30 00:24:56.620 +0000] INFO: Configuration validated"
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

### Case 4a: FAIL

```json
{
  "verdict": "FAIL",
  "exit": 1,
  "secrets_source": "absent",
  "seo_bot_preflight": "absent",
  "contract_digest": {
    "website_bot": "89d41b088ac363fcbda950c30fe264a22a3369ae8572c8e05ed488817745cbf0",
    "seo_bot": "89d41b088ac363fcbda950c30fe264a22a3369ae8572c8e05ed488817745cbf0",
    "match": true
  },
  "preflight_lines": [],
  "tail": [
    "throw new InfisicalHydrationError(",
    "InfisicalHydrationError: SEO_BOT_URL must be an https:// URL (http is allowed only for a loopback host)"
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
      "throw new InfisicalHydrationError(",
      "InfisicalHydrationError: Infisical secret load failed (login or fetch): Infisical secret load failed (required): [URL=https://app.infisical.com/api/v1/auth/universal-auth/login] [Method=POST] [StatusCode=401] Invalid credentials",
      "code: 'INFISICAL_HYDRATION_FAILED',"
    ]
  },
  "INFISICAL_REQUIRED unset": {
    "exit": 1,
    "table_printed": false,
    "secrets_source": "absent",
    "error_lines": [
      "throw new InfisicalHydrationError(",
      "InfisicalHydrationError: Infisical secret load failed (login or fetch): Infisical secret load failed (required): [URL=https://app.infisical.com/api/v1/auth/universal-auth/login] [Method=POST] [StatusCode=401] Invalid credentials",
      "code: 'INFISICAL_HYDRATION_FAILED',"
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
  "non_secret_config_occurrences": {},
  "log_bytes": 704
}
```
