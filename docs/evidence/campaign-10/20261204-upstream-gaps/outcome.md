# Campaign 10 lane c10-upstream-gaps: evidence (2026-12-04)

**Result: completed.** The gap inventory is `docs/campaigns/campaign-10/UPSTREAM_GAPS.md`. Docs only. No provider was called and nothing was deployed or submitted. The standing hold on the next QAP build was respected.

| Field | Content |
|---|---|
| Run | `20261204-upstream-gaps`, 2026-12-04 19:00 to 19:45 UTC, Campaign 10 coding agent (CTO ASSIGN `c10-upstream-gaps` plus CTO DIRECTIVE adding sections 0, F and G) |
| Purpose | Evidence for sections A to G of the inventory |
| Revisions | Website-Bot `origin/main` `0e4b0a1`. Website-Bot PR #401 tree at `1149be4`. SEO-Bot `main` `3605abc` (read clone). SEO-Bot PR #210 `fcb2c95` (fetched as `refs/pull/210/head`, read only). |
| Mode and input | Recorded providers only (replay fixtures). No credentials were present in the container. |
| Method | Five independent read-only research passes: A, B, D and E, F, and section C, which I ran myself. I re-read the load-bearing citations myself; they are listed below. |

## Commands run and results

| # | Command (on `origin/main` `0e4b0a1`) | Result | Receipt |
|---|---|---|---|
| 1 | `npx tsx scripts/quality/build-replay-site.ts --out <scratch>/gaps-replay` | exit 1, `pipeline_exit_code 1`. Site-quality `word-count-floor /: main content has 74 words; floor is 300`, plus a second floor finding (52 < 60 words) | `receipts/c-replay-without-overlay.json` |
| 2 | `npx tsx scripts/quality/build-replay-site.ts --out <scratch>/gaps-replay-ov --overlay tests/quality/replay-overlay` | exit 0, `status built`, 0 refused requests | `receipts/c-replay-with-overlay.json` |
| 3 | Read the assembled `src/pages/*.astro` section lists and the recorded blueprint reply from run 2 | `/`: hero, services_overview, faq. `/contact`: contact_form. All `layout: null`. The section classes come from the recorded `CompetitiveIntelligenceStage WEBSITE_BLUEPRINT` reply, which equals the spec's component list. | `receipts/c-sections-decided.json` |
| 4 | `validateDomainSpec(parsed, path, {mode})` for the QAP spec and `tests/golden/safehaven/domain_spec.normalized.yaml`, local-proof and end-to-end | PASS × 4 | `receipts/d-validate-domain-spec.txt` |
| 5 | `npm run website -- --spec=<spec> --mode=<local-proof|end-to-end> --preflight-only` for both specs, with no credentials | Expected FAILs: `DEEPSEEK_API_KEY`, `SEO_BOT_URL`. In end-to-end, also `publish.target` (no deploy or provision block) and `GITHUB_SITE_TOKEN`. Nothing was started or spent. | `receipts/d-preflight-only.txt` |
| 6 | Grep of all four trees for `hsts`, `strict-transport`, `mixed content`, `getPeerCertificate`, `checkServerIdentity`, `certificate`, `issuer`, `expir` | No transport check exists (section A) | (search; not a file) |
| 7 | `git -C <seo-bot> diff --stat 3605abc fcb2c95` | 34 files, none under `src/build-intelligence/` | (in the inventory, D-6) |

## Citations I re-read before relying on them

| Citation | What it says |
|---|---|
| `SEO-Bot:src/core/scheduler.ts:107-115` | `vitals:check-all-sources`, every 6 h, enabled |
| `#210:src/core/scheduler.ts:178-216` | four discoverability jobs, all `enabled: false` |
| `src/validation/rendered-site.ts:357-362` | `no_failed_requests` |
| `src/validation/judge-enforcement.ts:67` | default mode `advisory` |
| `src/validation/validate-generated-site.ts:103-105` | `site_url` accepts `http:` and `https:` |
| `src/stages/SiteAssemblerStage.ts:870-882` | FAQPage placement on the first `faq` route, or site-wide |
| `src/stages/RedesignSchemaSerializerStage.ts:131-160` | one merged FAQPage |
| `src/stages/SchemaGeneratorStage.ts:135` | the generic FAQ prompt |
| `SEO-Bot:src/services/dataforseo.ts:362-365` | PAA excluded |
| `SEO-Bot:src/build-intelligence/same-page-duplicates.ts:23` | no deterministic question coverage |
| `src/stages/CompetitiveIntelligenceStage.ts:524, 661` | the blueprint system prompt, and the seal from the spec |
| `src/stages/DesignIntelligenceStage.ts:841` | design tokens only |
| `astro_template/src/components/SectionRegistry.ts:2, 32, 101, 126-139` | 14 fixed renderers |
| `src/pipeline/SpendLedger.ts:54` | default cap of $10 |
| `config/seo-bot-spend-bounds.json:11-17` | SEO-Bot reserve inputs |
| `docs/BUILD_ECONOMICS.md:213-221` | SEO-Bot has no per-build cap |
| `docs/evidence/campaign-9/20261201-live-8/outcome.md:11` | $0.2779 measured |
| `#401:src/stages/HandoffEmitterStage.ts` | no discoverability site spec in the handoff |

## NOT RUN

| Item | Why |
|---|---|
| A real (non-replay) build of QAP or Safe Haven, in any mode | Standing hold; no credentials |
| The section G acceptance runs | The paid build is not authorized |
| Direct observation of QAP's FAQPage placement in a built five-route site | `e2e:replay:qap` deletes its workspace (`tests/e2e-replay/qap-replay.test.ts:106, 125`). Section B's QAP placement finding is therefore an INFERENCE from code and fixtures. |
| Any live-origin probe (TLS, redirects, HSTS) | No network checks against client domains in this lane |
| Section E figures marked INFERENCE | They come from configuration arithmetic; no paid call was made |
| Full test suite | Docs-only change; CI is the authority |

## Follow-up

The fix lanes are named per section in the inventory. The ordering that unblocks acceptance (section G preconditions) is:
1. merge #401;
2. add the gate to local-proof;
3. add a deploy or provision block (operator decision);
4. fix FAQ and schema placement;
5. contract 1.2.0 transport checks plus the SEO-Bot handoff of the site spec.
