# Infisical boot acceptance harness

Proves Campaign 8 definition-of-done item 5
([campaign document](../../../docs/campaigns/campaign-8-spec-to-site-completion.md), D4, RC7):
each bot boots with only its own Infisical machine identity in its environment,
and fails closed when that identity cannot supply what it needs.

It is run by hand. It needs Docker and live read-only credentials, so it is
not part of `repo-test-fast`, `Repo.mk` or any CI workflow.

## What it proves

| Case | Bot | Assertion |
|---|---|---|
| 3a | SEO-Bot | With only the bootstrap variables: migrations run, the server listens, `/health` is healthy, and the build-intelligence preflight (shared key) reports `ready`, with the DeepSeek provider configured and the contract version and digest |
| 3b | SEO-Bot | A wrong client secret exits non-zero with `InfisicalBootError INFISICAL_BOOT_FAILED load_failed` and never listens |
| 3c | SEO-Bot | A valid identity pointed at an empty secret path fails, naming the missing configuration |
| 3d | both | Each identity is refused the other bot's project |
| 3e | SEO-Bot | The migration and server logs contain none of the hydrated values (counts only) |
| 4a | Website-Bot | `website:preflight` on the QAP spec in `node:22`, repository mounted read-only: secrets hydrate, and the SEO-Bot health and preflight handshake passes with the shared key |
| 4b | Website-Bot | A wrong client secret is recorded with and without `INFISICAL_REQUIRED=true` (fail closed, or continues) |
| 4c | Website-Bot | The preflight output contains none of the hydrated values |

## Variables

`WEBSITE_BOT_INFISICAL_CLIENT_ID`, `WEBSITE_BOT_INFISICAL_CLIENT_SECRET`,
`WEBSITE_BOT_INFISICAL_PROJECT_ID`, `SEO_BOT_INFISICAL_CLIENT_ID`,
`SEO_BOT_INFISICAL_CLIENT_SECRET`, `SEO_BOT_INFISICAL_PROJECT_ID`: the two
read-only runtime identities. Inside each container they are mapped to the
un-prefixed `INFISICAL_*` names with `INFISICAL_ENV=prod`.

Optional: `INFISICAL_BOOT_WORKDIR` (parent of the per-run work directory,
which is created fresh with mode 0700; default the OS temp directory; must be
outside both repositories), `INFISICAL_BOOT_CA_FILE` (CA bundle for a
TLS-intercepting egress proxy; defaults to `NODE_EXTRA_CA_CERTS`), `HTTPS_PROXY`
(passed to containers; a loopback proxy is relayed from the private network's
gateway).

## Run

```bash
npm ci
SEO_BOT_CHECKOUT=/path/to/SEO-Bot npm run acceptance:infisical-boot -- \
  --evidence-dir=docs/evidence/campaign-8/<YYYYMMDD>-infisical-boot-<n>
```

The harness builds SEO-Bot's image from that checkout's `docker/Dockerfile`,
starts `postgres:16-alpine` and `redis:7-alpine` on a private network under the
names `postgres` and `redis`, runs the cases, and tears everything down, also on
failure or interrupt. It exits 0 only when every required case passes. The work
directory holds scrubbed logs and `results.scrubbed.json`; with
`--evidence-dir` it writes `outcome.md` there.

## Secret handling

1. Values read from Infisical stay in the harness's memory. Postgres credentials
   reach only the `docker run` for postgres, and the shared key only the one
   preflight request.
2. Containers get values by name (`-e NAME`), never on a command line or through
   an env file. The docker CLI does not inherit this process's environment.
3. Every log is scrubbed of all bootstrap and hydrated values before it is
   written or quoted. The leak checks report names and counts, never values.
