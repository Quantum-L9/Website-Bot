# Campaign 10: production fundamentals, Website-Bot (2026-12-04/05)

**Result: completed.** All seven items (P-1 to P-7) are implemented with failing-before and passing-after evidence. No paid call, deploy, provisioning or live origin request was made.

| Field | Content |
|---|---|
| Lane | `c10-production-fundamentals-wb` (CTO ASSIGN, builder), branch `claude/campaign-10-production-fundamentals` |
| Base | `origin/main` `96eaea7`; `origin/main` `331aeb0` merged in (`1bd8632`) |
| Spec | [`docs/campaigns/campaign-10/PRODUCTION_FUNDAMENTALS_SPEC.md`](../../../campaigns/campaign-10/PRODUCTION_FUNDAMENTALS_SPEC.md), committed first (`468b2c9`), with the CTO amendments appended |
| Shared versions | Discoverability contract 1.2.0 (additive). bot-interop 1.9.0 (additive), parity set digest `5dde96283df44bdff9227ee0f5ef2a6c7bc93606c6eafe8653a5044d753e6a25` |

## Items

| Item | What changed | Failing before | Passing after |
|---|---|---|---|
| P-1 | Contract 1.2.0 adds the `transport` block and seven `transport.*` checks, with SEO-Bot #213's ids: five `url`, two `surveillance`. The validator judges certificates (origin and aliases), https enforcement (origin and aliases, 301/308, no loop, at most 2 hops), the apex/www counterpart redirect, mixed content (any `src`, stylesheet and icon links, `srcset`/`imagesrcset`, inline CSS `url()`), and records HSTS. Out-of-mode rows are `NOT_RUN` with `out_of_mode` and a reason (`not_applicable_offline` or `surveillance_only`) and do not decide status. DiscoverabilityGateStage 1.7.0 | `p1-failing-before.tap` (`eac9207`) | `p1-passing-after.tap`: 52/52 discoverability, including the auditor's #401 file, unchanged |
| P-2 | The discoverability gate is mandatory in local-proof, after the build and quality checks and before the release receipt | `p2-failing-before.tap` (`bd52863`) | `p2-passing-after.tap`. The REDESIGN e2e replay converges with the gate |
| P-3 | bot-interop 1.9.0: the handoff can carry `discoverability_site_spec`, exactly `l9.discoverability-site-spec/v1`, inside the payload digest, and it is validated. HandoffEmitterStage 5.1.0 fills it from `siteSpecFromDomainSpec` | `p3-failing-before.txt` (`cbbc3fe`) | `p3-passing-after.txt`. Interop `verify:all` 62/62; parity verified |
| P-4 | Preflight names each missing publish-target item. A new isolated-preview harness (`scripts/acceptance/isolated-preview/`) covers publish-proof and end-to-end with research as written, a preview-only target, protected projects from the environment, no source-site ingestion, a new build id and directories per run, and a dry run by default | `p4-preflight-failing-before.tap` (`fcfc084`), `p4-harness-failing-before.tap` (`69b4994`) | `p4-passing-after.tap` (10/10); QAP V2 dry run through the real front door: `p4-isolated-preview-dryrun-qapv2.txt` |
| P-5 | `UrlPolicy` refuses `::/96`, `64:ff9b::/96`, `fec0::/10` and, since CTO REMEDIATE #407, multicast `ff00::/8` (SEO-Bot parity); their neighbours stay allowed | `p5-failing-before.tap` (`1f18b00`), `p5-multicast-failing-before.tap` | `url-policy` 10/10 (`p5-multicast-passing-after.tap`) plus the UrlPolicy consumers |
| P-6 | SchemaGeneratorStage 3.0.0: the COPY FAQPage comes only from the accepted typed FAQ sections. The LLM FAQ call is removed, and crawled pairs the site does not render are not described | `p6-failing-before.tap` (`93ca678`) | `p6-passing-after.tap` |
| P-7 | Every admitted SEO-Bot leg is reserved at SEO-Bot's published per-leg worst case (#214 @ `4d68b47`, `config/seo-bot-spend-bounds.json` v2: landscape $0.288, blueprint $1.0239 and structured content $7.3897 for 5 routes, $8.7016 in all) and carries `x-l9-build-ceiling-usd` = the cumulative admitted allowance (0.288, 1.3119, 8.7016), truncated to 4 places and never decreasing, persisted across resumes. A leg whose worst case exceeds the remaining cap is refused before it is sent. SEO-Bot's `x-l9-build-spend` is recorded per leg, and admission uses its `counted_usd` where known. Names in one table, `SEO_BOT_BUILD_ECONOMICS_HEADERS` | `p7-failing-before.tap` (`ef2df87`), `p7-per-leg-failing-before.tap` (`e2b717e`) | `p7-per-leg-passing-after.tap` (64/64); the recorded 5-route QAP build replays end to end at the default $10 cap (`p7-qap-5-route-replay.tap`, 8/8) |

## Found and fixed along the way

- **`required-faq-missing` had no producer counterpart.** It is a content rule that #405 added; my own #405. It failed `content-rule-producer-parity` on main and at #405's head (`faq-counterpart-failing-before.tap`). bot-interop 1.9.0 now names SEO-Bot's claim-grounding substance check (`faq-counterpart-passing-after.tap`).
- **Recorded SEO-Bot preflight replies.** They were re-recorded at bot-interop 1.9.0 and the new digest, as `tests/unit/seo-build-intelligence-port.test.ts` requires.

## Checks

| Check | Result |
|---|---|
| `npm run typecheck` (tsc) | pass |
| Biome on every changed file | pass |
| `scripts/stage-version-manifest.ts` | PASS (versions bumped, or output-unchanged with reasons) |
| `npm run site:test:local` | 1462/1462 |
| `npm run e2e:replay` (REDESIGN local-proof, gated) | 1/1 |
| `npm run quality:test` | 56/56 |
| Interop `verify:all`, `interop:parity` | 62/62, ok |
| Full repository suite | NOT RUN in chat (gate); CI is the authority |

## Coordination

- Until SEO-Bot copies bot-interop 1.9.0 byte for byte, a live Website-Bot 1.9.0 build stops at SEO-Bot preflight with `SEO_BOT_CAPABILITY_MISMATCH`, because the bot-interop version and contract digest must be equal. The recorded replies are already at 1.9.0.
- SEO-Bot consumes contract 1.2.0 through its vendored fixture in a later step.

## Review remediation on #407

- **CodeQL "Disabling certificate validation"** in the URL-mode TLS probe. Fixed: the probe uses Node's default verification (trust store, plus the name against the SNI host). A refused certificate (`CERT_HAS_EXPIRED`, self-signed, `ERR_TLS_CERT_ALTNAME_INVALID` and the like) is the FAIL verdict; only a network failure leaves the check NOT_RUN. This is SEO-Bot #213's rule ("never disables verification for the verdict"). DiscoverabilityGateStage is now 1.7.0 (1.8.0 after the Codex fixes below). The probe's network path is not exercised against a local TLS server here: URL-mode tests inject a probe, and the SSRF policy refuses loopback addresses.
- **SonarCloud new-code findings,** all fixed without behavior changes:
  - the validator, HTML extraction and bot-interop handoff checks are below the cognitive-complexity limit;
  - transport probes run concurrently and are reported in host order;
  - no backtracking regex in the ceiling formatter;
  - no nested ternary or nested template literal;
  - the contract mode list is a Set;
  - the harness runner is synchronous.
- **bot-interop 1.9.0 parity digest** after the bot-interop refactor: `5dde96283df44bdff9227ee0f5ef2a6c7bc93606c6eafe8653a5044d753e6a25`. The recorded preflight replies were re-recorded with it.
- **Codex P1: the isolated-preview harness checked only the declared `provision.vercel.project`.** Fixed: the protected-project check now uses the project provisioning will actually create or reuse. That comes from `buildProvisioningRequest`'s defaults: the declared project, else the repository, else `<client_id slug>-site`. Receipts: `codex-407-failing-before.tap` and `codex-407-passing-after.tap`.
- **Codex P2: a quoted `>` inside an attribute ended the start-tag scan early.** Fixed: the HTML extractor finds the closing `>` outside quoted attribute values. As in HTML, a quote opens a value only right after `=`. DiscoverabilityGateStage is now 1.8.0. Same receipts.
