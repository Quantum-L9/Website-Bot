# Campaign 10 lane 1: remediation of the independent audit of PR #401 (2026-12-04)

**Result: completed.** All six `AUDIT-401-*` tests pass. The fixes are in product code only. The auditor's test file is unchanged: sha256 `fe357e50136dd4d6…`, identical to its commit at `77743ec`.

| Field | Content |
|---|---|
| Run | `20261204-audit-401-remediation`, 2026-12-04 19:20 to 19:50 UTC, Campaign 10 lane 1 coding agent (CTO REMEDIATE after audit verdict FAIL) |
| Revisions | Website-Bot `claude/campaign-10-discoverability`, starting from audit head `77743ec` |
| Check contract | Unchanged: 1.1.0, blob `c6a087e`, sha256 `71dffb81…50b8cd` (SEO-Bot #210 vendors it) |
| Mode and input | Local only. No provider, no deploy, no spend |

## Findings and fixes

| Finding | Root cause | Fix |
|---|---|---|
| AUDIT-401-1: `scripts/run-disposable-site-factory-e2e.ts` publishes without the gate | The script runs `ClientSourcePublishStage` and `VercelDeployStage` directly after `SiteBuildStage` | `DiscoverabilityGateStage` runs between `SiteBuildStage` and `ClientSourcePublishStage`. The script's hand-built schemas carry the Organization and WebSite nodes (name and `site_url`) that the schema authorities emit, so its site meets the contract. |
| AUDIT-401-2: a private page redirecting to itself on an alias host passed `protected.access_denied` | `redirectsAway` compared the target host only with the origin and the base | The same path on any host of the site (origin, the served base in URL mode, or a declared alias) is the page itself |
| AUDIT-401-3: `<meta name="bingbot" content="noindex">` on an indexable page passed | Meta directives were read only from `robots` and `googlebot` | The validator reads `robots`, `googlebot` and every contract crawler token as robots meta names (`extractPage(html, robotsMetaNames)`) |
| AUDIT-401-4: hosts resolving into `fe80::/10` beyond the `fe80` prefix were fetched | `isForbiddenIpv6` matched the literal prefix `fe80` | `src/ingestion/UrlPolicy.ts` parses IPv6 into eight groups and refuses `(group0 & 0xffc0) === 0xfe80` (and `fc00::/7`, `::`, `::1`). An unparseable literal is refused |
| AUDIT-401-5: IPv4-mapped loopback, metadata or private addresses in hex form were fetched | Only the dotted mapped form was recognised | Mapped addresses (`::ffff:x:y` in any form) are converted to IPv4 and checked with `isForbiddenIpv4` |
| AUDIT-401-6: an http production origin was accepted (via `SITE_URL`, `siteSpecFromDomainSpec`, `parseSiteSpec`) | `parseOrigin` accepted `http:` | `parseOrigin` requires `https:`, which covers both the factory gate and the CLI site spec |

The gate stage is now 1.3.0. The stage manifest records it, plus output-unchanged fingerprints with reasons for:
- `site-assembler` and `rendered-site-validation` (they import `site-spec.ts`);
- `design-reference-acquisition`, `domain-spec-loader` and `source-site-ingestion` (they import `UrlPolicy.ts`; every URL allowed before is still allowed).

## Proof that the gated disposable path still passes

Before relying on the new gate in the disposable script, I ran a credential-free copy of that script locally. It used the same fixture (`fixtures/ci-test-spec.yaml`) and the same context and stages, through `SiteBuildStage` (a real `astro build`) and then `DiscoverabilityGateStage`. It stopped before publication.

Result: **GATE PASSED**, 34 pass, 0 fail, 0 not run, contract 1.1.0 (`receipts/disposable-e2e-gate.report.json`). The live disposable run, which needs test GitHub and Vercel credentials, was NOT RUN.

## Tests and checks

| Check | Result |
|---|---|
| `tests/unit/discoverability-audit-401.test.ts` | 6/6 (was 0/6 at `77743ec`) |
| `discoverability-validator`, `-generate`, `-seam` | 25/25, 4/4, 5/5 |
| `url-policy` | 7/7 |
| `donor-acquisition`, `design-reference-acquisition`, `image-evidence-integration` (they exercise `UrlPolicy` indirectly) | 17/17, 13/13, 5/5 |
| `stage-version-manifest`, `factory-execution-plan`, `site-assembler`, `schema-generator` | 8/8, 13/13, 11/11, 6/6 |
| `npm run typecheck` (tsc), Biome on changed files | pass |
| Full suite | NOT RUN in chat (gate); CI is the authority |
