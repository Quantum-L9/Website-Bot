# Campaign 10: upstream gaps before the next QAP build

**Status:** inventory, docs only. No code changed. No paid call, deploy or submission was made. The next QAP build is on standing hold.

| Field | Content |
|---|---|
| Lane | `c10-upstream-gaps` |
| Revisions read | Website-Bot `origin/main` `0e4b0a1`. Website-Bot PR #401 at `1149be4` (discoverability gate, contract 1.1.0, blob `c6a087e`). SEO-Bot `main` `3605abc`. SEO-Bot PR #210 at `fcb2c95` (post-deploy discoverability verifier). |
| Path convention | Unprefixed paths are Website-Bot `main`. `#401:` is the PR #401 tree. `SEO-Bot:` is SEO-Bot `main`. `#210:` is the PR #210 tree. Line numbers were read in those trees. |
| Evidence | [`docs/evidence/campaign-10/20261204-upstream-gaps/`](../../evidence/campaign-10/20261204-upstream-gaps/outcome.md): commands run, receipts, and the NOT RUN list. |
| Facts and inferences | A **FACT** was read in code or produced by a command named in the evidence record. An **INFERENCE** is reasoned from facts and was not executed. |

## 0. Product acceptance standard (operator, 2026-12-04)

Website-Bot and SEO-Bot must autonomously produce complete, secure, discoverable, researched, original websites.

**The fundamentals belong to the reusable product.** They are:
- crawler access;
- `robots.txt`;
- an XML sitemap;
- HTTPS;
- certificate and hostname validation;
- canonical URLs;
- structured data;
- unique per-page content;
- researched FAQs.

**They may not depend on:**
- client-specific instructions;
- manual coding-agent intervention;
- handcrafted site edits;
- post-build patches;
- optional creative-renderer behaviour;
- an operator remembering to ask.

**Owners**
- **Website-Bot (WB)** owns website realization and release verification.
- **SEO-Bot (SEO)** owns research, content intelligence, discovery and continuing surveillance.

**Rules**
- Deterministic technical obligations stay outside the creative-generation boundary. Creative freedom never compromises them.
- There is no parallel architecture. Missing enforcement is fixed upstream, at its existing owner: the shared discoverability contract, the content contracts, the build pipeline, the validators and monitoring.
- If the factory produces a defective site, fix the factory and regenerate. Never patch the site.
- **Acceptance test:** a fresh domain spec enters the pair and a complete site emerges, with no agent adding missing functionality. It must be proven on QAP and on one dissimilar client fixture (section G).

**Known violation.** The current QAP production deployment (`dpl_BWY5huMYFEmE2YFoBQvW6py3MgFd`, Concept D) got its canonical links, `robots.txt` and sitemap from a post-build patch: Website-Bot PR #400, `receipts/launch-patch.diff`. Concept D is a hand-built tree, not factory output. It is the preserved legacy, not an example to follow. Even after the patch it fails `jsonld.required_types` on all five routes. That is a FACT, from `docs/evidence/campaign-10/20261204-discoverability-remediation/receipts/concept-d-launch-patch.report.json` on #401.

## Summary

| § | Top finding |
|---|---|
| A | Of the six transport obligations, only anonymous access is checked. Certificate, http→https and HSTS, apex/www redirects, mixed content and certificate surveillance have **no check anywhere** in either repository. |
| B | FAQ questions are chosen by an LLM. No People-Also-Ask or SERP question is ever captured. In REDESIGN builds, one site-level FAQPage merges every route's FAQs and is placed on one page. On QAP, that puts 8 questions on `/`, which shows 2 (inference from code and fixtures). On the COPY path, FAQPage comes from a separate, ungrounded LLM call. |
| C | No model-generated presentation exists. Layout is a fixed registry of 14 Astro section components plus 2 opt-in layout variants. An LLM chooses at most the order and class of sections, and only when market research is requested; for QAP the spec's component list decides. Design LLM output is color and font tokens only. |
| D | QAP and the dissimilar fixture both pass `validateDomainSpec`, but neither can enter a publishing mode: the `deploy`/`provision` block is missing, so `publish.target` FAILs. The discoverability gate (#401) does not run in local-proof, so today no fresh-spec build can be gated without publishing. |
| E | **Expected:** about $0.31 for local-proof and about $0.37 for end-to-end (measured). **Worst case under the default $10 cap:** $13.27, because a SEO-Bot leg cannot be interrupted. **Proposal:** a combined cap of $3 Website-Bot plus SEO-Bot `DAILY_SPEND_CAP=5`, a hard ceiling of about $6. |
| F | Of nine fundamentals, only robots, sitemap, canonical and part of structured data are enforced automatically, and only after #401 merges. HTTPS, certificate and hostname, researched FAQs and FAQ/schema fidelity are enforced nowhere. SEO-Bot's surveillance (#210) ships disabled and needs a hand-filled per-client site spec. |
| G | **Fixture:** `tests/golden/safehaven/domain_spec.normalized.yaml` (roofing, 29 routes, 3 levels deep, REDESIGN). **Protocol:** `make website … MODE=end-to-end` with `--budget-usd=3` and fully automated pass/fail. **Before it can run, three gaps must close:** the publish target, the gate in local-proof, and `site_url` for safehaven's URL. |

---

## A. Transport security

**FACT:** no source file in the four trees mentions HSTS, `Strict-Transport-Security`, mixed content, `getPeerCertificate`, `checkServerIdentity`, certificate expiry or an issuer. I grepped all four trees for these terms.

| Obligation | What covers it today | Gap |
|---|---|---|
| Valid certificate with hostname match | Nothing names it. URL-mode clients refuse non-https (`#401:src/discoverability/source.ts:127-130`, `#210:src/services/outbound-guard.ts:111-115`). Node `fetch` verifies chain and hostname by default (INFERENCE), so a bad certificate appears only as an unnamed request failure: NOT_RUN in `#401:validate.ts`, `null` then `not_run` in `#210:src/modules/web-vitals/discoverability-verifier.ts:152-173`, `unreachable` in `src/stages/VisualQAStage.ts:791-800`. VisualQA probes the **Vercel deployment URL**, not `seo_contract.site_url` (`VisualQAStage.ts:776, 844`). | No named check. The production hostname is never probed. |
| HTTPS enforced (http→https 301/308) and HSTS present or deliberately absent | Nothing. Both URL-mode clients refuse `http:` outright, so the redirect can never be observed. `normalizeSiteUrl` **accepts `http:`** for `site_url` (`src/validation/validate-generated-site.ts:103-105`), and `#401:site-spec.ts` `parseOrigin` accepts it too. | Full gap. An `http://` `site_url` would yield http canonicals, sitemap and JSON-LD with no failure (INFERENCE from the code path). |
| Canonical-domain redirects (apex↔www, no chains, no loops) | `#401` site-spec `aliases` is only an allow-list of hosts a redirect may reach (`#401:src/discoverability/site-spec.ts:49`). Robots and sitemap fetches follow ≤5 hops of 301/302/303/307/308 (`#401:source.ts:168-188`). `page.public_200` fails a redirecting origin page. #210 has the same model. | Nothing asserts that an alias redirects to the origin in one 301/308 hop. 302 and 307 are accepted, and chains of up to 5 hops pass. |
| No mixed content | `rendered-site.ts:357-362` `no_failed_requests` runs against `http://127.0.0.1` (`:195`), where a browser does not block http subresources (INFERENCE). | Full gap. |
| Anonymous accessibility | Main: `VisualQAStage.ts:856-892` (`auth_wall` on 401/403 or the `isAuthWall` heuristic, `scripts/verify-visual-qa.mjs:374-389`). It blocks **only** when `WEBSITE_BOT_JUDGE_ENFORCEMENT=blocking`; the default is advisory (`src/validation/judge-enforcement.ts:67`). #401: `page.public_200` and `page.no_login_wall` (contract 1.1.0). #210: the same ids in URL mode. | Main lets a walled deployment pass in advisory mode. |
| Certificate surveillance (expiry window, issuer change) | Nothing. Scheduling exists: the `SEO-Bot:src/core/scheduler.ts` BullMQ registry `JOB_DEFINITIONS`, `vitals:check-all-sources` at `:107-115` (every 6 h, enabled), and alerts via `SEO-Bot:src/services/notifications.ts:52`. #210 adds `vitals:verify-discoverability` (`#210:src/core/scheduler.ts:183-190`, **`enabled: false`**). | Full gap. |

**Proposed fix (smallest, at existing owners).** None of this exists today.
1. **Contract 1.2.0** (WB owns `contracts/discoverability_check_contract.json`):
   - Add class `transport` with URL-mode-only checks:
     - `transport.tls_valid`: chain and SAN for the origin and each alias. Evidence: issuer and `notAfter`.
     - `transport.cert_not_expiring`: threshold `min_cert_days_remaining`.
     - `transport.https_redirect`: `http://host/` answers one 301/308 to the https origin. This needs a scoped http exception for this single unfollowed request.
     - `transport.hsts`: site-spec `hsts: "required" | "absent"`, threshold `min_hsts_max_age`.
     - `transport.canonical_host_redirect`: each alias answers one 301/308 to the same path on the origin, then 200.
   - Add `page.no_mixed_content` in both modes, as a static scan of subresource attributes for `http://`.
   - The directory gate cannot prove transport, so these are proven in URL mode.
2. **Website-Bot release verification:**
   - In end-to-end, after `vercel-deploy`, run the same validator in URL mode against the receipt-bound deployment URL.
   - Run it against `https://<site_url host>` only after an explicit, authorized production promotion whose deployment identity matches the release receipt. Deploys are preview-first (`AGENTS.md:26`; `VercelDeployStage.ts:232` defaults `VERCEL_TARGET` to `preview`).
   - Make the login-wall condition blocking regardless of judge enforcement (`VisualQAStage.ts:881-889`).
   - Reject `http:` in `normalizeSiteUrl`.
3. **SEO-Bot surveillance:** host the transport checks plus a persisted last-seen issuer and `notAfter` per host in `vitals:verify-discoverability` (#210). Enable it and add it to baseline enrollment (`SEO-Bot:src/api/clients/monitoring-enrollment.ts:26-31`). Issuer change is stateful, so it stays out of the stateless contract.

Fix lane: **WB contract 1.2.0 + release verification**, then **SEO-Bot #210 follow-up**.

## B. FAQ authority and route-specific rendering and schema

### Facts: where FAQ content comes from

**Research input (SEO-Bot)**
- DataForSEO keeps organic results only. People-Also-Ask and other SERP features are dropped; only their type labels are kept (`SEO-Bot:src/services/dataforseo.ts:362-365`).
- No `people_also_ask` or `related_searches` exists anywhere in `SEO-Bot:src`.
- On a first-party build (QAP), there is no donor evidence at all (`SEO-Bot:src/build-intelligence/seo-content-blueprint.ts:370-375`).

**Questions (SEO-Bot blueprint LLM)**
- The blueprint model decides "search intent, supporting queries, topics, entities, questions" (`seo-content-blueprint.ts:380-388`).
- The output field is `requirements[].questions`, tied to slots such as `faq` (`SEO-Bot:src/build-intelligence/schema-guards.ts:36-48`).

**Answers (SEO-Bot structured-content LLM)**
- The model writes route-level `faqs: [{question, answer}]` (`schema-guards.ts:253, 283-286`).
- The prompt asks it to answer every required question (`structured-content.ts:1535-1537`) and to "give the route real faqs" to reach a word floor (`:1521-1522`).

**Coverage**
- SEO-Bot says itself that "required questions have no deterministic coverage check" (`SEO-Bot:src/build-intelligence/same-page-duplicates.ts:23`). Only an LLM judge criterion covers it.

**Website-Bot REDESIGN path**
- `compile-page-content-contract.ts:474-498` passes the questions on. It filters out any question with an unbacked marker ("how long", "cost", "guarantee", …; `:370-444`).
- `SiteAssemblerStage.ts:689-694` renders route `faqs` only in the first section whose renderer is `faq`.
- `RedesignSchemaSerializerStage.ts:131-160` builds **one** FAQPage. It merges FAQ-rendering routes in order and dedupes by question, so the first route wins.
- `SiteAssemblerStage.ts:872-878` places that FAQPage on the **first spec route whose joined component names contain "faq"**, else on `/faq`, else **site-wide**.
- Every other schema goes site-wide (`:879-881`). `BaseLayout.astro:38` emits site-wide plus per-route schemas on every page.

**Website-Bot COPY path**
- The visible FAQ comes from `ContentGenerationStage.ts:49` (one LLM call per page: spec facts, no research).
- FAQPage comes from a **separate** prompt: "Generate 5 FAQ pairs for a ${vertical} company serving ${states}" (`SchemaGeneratorStage.ts:135`).
- With a crawl, FAQPage uses `faqsFromManifest` (`src/services/content/sourceCopy.ts:64-91`). For blockless pages it reuses the first paragraph as most answers (`:85`).

**Fixture evidence**
- **QAP** (`fixtures/replay-qap/seo-bot/04-structured-content.json`): FAQs on four routes (`/` :134-143, `/crm-transformation` :256-265, `/revops` :370-379, `/how-it-works` :489-498). All four list a `faq` component in the spec (`inputs/quantum_ai_partners/domain_spec.normalized.yaml:20-68`).
- **QAP, missing required question:** the contract required "Can AI RevOps guarantee more closed deals?" on `/revops` (`fixtures/replay-qap/record/requests/structured-content.json:1785-1788`). It is absent from the accepted `/revops` faqs and answered only in prose (`04-structured-content.json:341`).
- **Replay fixture:** `fixtures/replay/seo-bot/04-seo-content-blueprint.json` has `"questions": []` on every requirement. Yet `05-structured-content.json:63-67` carries the FAQ "Do you offer same-day service? / Yes. Most Raleigh calls received before noon are scheduled the same day." No spec fact supports "before noon" (`fixtures/replay/replay-spec.yaml` grep).
- **Caveat:** the QAP model replies were hand-written (`fixtures/replay-qap/README.md:7, 15`).

### Defects

| ID | Defect | Evidence | Trigger | Single authority it should come from |
|---|---|---|---|---|
| FAQ-01 | COPY: the FAQPage JSON-LD comes from an ungrounded LLM call, not from the visible FAQ. | `SchemaGeneratorStage.ts:98-111, 135` vs `ContentGenerationStage.ts:49` | COPY with no crawl | The FAQ pairs accepted on the FAQ route in `generatedContent`, serialized deterministically |
| FAQ-02 | COPY reconstruct: FAQPage comes from the first FAQ-like source page, with answers guessed from paragraphs. | `sourceCopy.ts:68-73, 85` | Crawl whose FAQ page has no blocks, or is another page | The pairs ported for that route by `reconstructPageSections` (`sourceCopy.ts:268-282`) |
| FAQ-03 | COPY: the visible FAQ is invented with no research and no required questions. | `ContentGenerationStage.ts:49, 335-358` | COPY with a `faq` component | SEO-Bot blueprint questions (ADR-0013, SEO-Bot `adr/ADR-0013-…:27`), or the crawled source |
| FAQ-04 | REDESIGN: one site-level FAQPage merges every route's FAQs. | `RedesignSchemaSerializerStage.ts:131-160` | More than one FAQ route (QAP has four) | Each route's own `StructuredContentRoute.faqs`, serialized per route |
| FAQ-05 | FAQPage placement uses a different "is FAQ" test (a substring of spec components) than rendering does (the blueprint renderer). | `SiteAssemblerStage.ts:873-876` vs `:689`, `RedesignSchemaSerializerStage.ts:165-180` | Spec and blueprint disagree, or there are several FAQ routes | Blueprint section renderer `rendersRouteFaqs` (`astro_template/src/components/SectionRegistry.ts:148`) |
| FAQ-06 | FAQPage can be emitted on **every** page. | `SiteAssemblerStage.ts:878` | No spec route named "faq", no `/faq` route | FAQ-rendering routes only; never site-wide |
| FAQ-07 | Cross-route dedupe keeps the first route's answer, while SEO-Bot asks for a different answer per route. | `RedesignSchemaSerializerStage.ts:144-148` vs `SEO-Bot:structured-content.ts:1915-1941` | The same question appears on two routes | Per-route faqs (as FAQ-04) |
| FAQ-08 | Rendering ignores `schema_content_inputs.faq === false`; JSON-LD honours it. | `RedesignSchemaSerializerStage.ts:135` vs `SiteAssemblerStage.ts:689-691` | The model sets `faq:false` with non-empty faqs | Route faqs plus the presence of a rendered section; one rule in both places |
| FAQ-09 | Required questions are not enforced as FAQ items. | `SEO-Bot:same-page-duplicates.ts:23`; QAP `/revops` evidence above | Any FAQ section with required questions | `content_requirements.questions`, with a deterministic presence check in `faqs[].question` |
| FAQ-10 | The FAQ word floor forces invented FAQs when no question is required. | `SEO-Bot:structured-content.ts:1521-1522`, `claim-grounding.ts:812-828`; replay "before noon" | A FAQ section with an empty or filtered question list | Blueprint questions. With none, plan no FAQ section |
| FAQ-11 | Blueprint questions are model-generated; no PAA or SERP question is captured. | `SEO-Bot:dataforseo.ts:362-365`, `seo-content-blueprint.ts:380-388` | Always | A PAA capture in SEO-Bot competitive landscape (proposed; does not exist) |
| FAQ-12 | FAQ items carry no provenance. | `packages/bot-interop/src/website-intelligence.ts:563-566` (`question`, `answer` only) | Always | `requirement_id` from the blueprint (proposed field) |
| SCH-01 | REDESIGN ignores `schema_content_inputs.service` and `.local_business`, and the blueprint's `aeo_geo.schema_requirements`. LocalBusiness is emitted for QAP even though every QAP route says `local_business: false`. | `RedesignSchemaSerializerStage.ts:62-120`; `fixtures/replay-qap/seo-bot/04-structured-content.json:161` | Always (REDESIGN) | SEO-Bot `schema_content_inputs` (`website-intelligence.ts:571-574`) |
| SCH-02 | Organization, LocalBusiness and Service go on every page. | `SiteAssemblerStage.ts:879-881`, `BaseLayout.astro:38` | Always | Organization site-wide; Service and LocalBusiness per route from `schema_content_inputs` |
| SCH-03 | BreadcrumbList lists **every** route, including noindex ones, on every page. It is a sitemap, not a breadcrumb. | `RedesignSchemaSerializerStage.ts:110-119`, `SchemaGeneratorStage.ts:112-121` | Always | Each route's own path ancestry, per route |

**INFERENCE (from code and fixtures, not observed in a built QAP site):**
- QAP's FAQPage lands on `/` only and holds the 8 distinct questions of four routes. So `/` describes 6 answers it does not show, and three routes show FAQs without FAQPage markup.
- This contradicts the stated rule at `SectionRegistry.ts:144-146`.
- It was not observed directly because the QAP replay test deletes its workspace (`tests/e2e-replay/qap-replay.test.ts:106, 125`). That part is NOT RUN.

Fix lane: **WB schema placement and serializer** (FAQ-01, -02, -04 to -08, SCH-01 to -03), then **SEO-Bot content contract** (FAQ-09 to -12). FAQ-11 needs a SEO-Bot research addition and is the only one that is not a refactor of existing data.

## C. Creative realization mechanism

**What decides layout** (FACT, run on a non-QAP fixture; receipts `c-*.json`):

**Commands**
- `npx tsx scripts/quality/build-replay-site.ts --out <scratch> [--overlay tests/quality/replay-overlay]`
- Spec: `fixtures/replay/replay-spec.yaml` (Replay Plumbing Co, plumbing, `build_intent: REDESIGN_IMPROVE`, `market_research: requested`).
- Revision: `origin/main` `0e4b0a1`, with recorded providers only.

**Run results**
- **Without the overlay:** it fails `SITE_QUALITY_CHECK_FAILED`, `word-count-floor /: main content has 74 words; floor is 300`. The committed replay fixture copy is too thin for the factory's own quality gate; CI always passes the overlay.
- **With the overlay:** `status: built`, pipeline exit 0.

**Sections assembled**
- `/` = `hero`, `services_overview`, `faq`. `/contact` = `contact_form`. All have `layout: null`.
- Those classes came from the recorded `CompetitiveIntelligenceStage WEBSITE_BLUEPRINT` model reply (`hero`, `services-overview`, `faq`, `contact-form`). That is exactly the spec's own component list (`fixtures/replay/replay-spec.yaml:20-29`).

### The decision chain

1. **Section list**
   - With `market_research: requested`, an LLM call (`src/stages/CompetitiveIntelligenceStage.ts:520-524`) returns per-route sections. Its own system prompt says "No layout/design/prose generation — abstractions only" (`:524`).
   - Without research (QAP), the blueprint is "sealed from the domain spec" (`:661`) and **the spec's `route.components` decide** (`src/intelligence/WebsiteBuildBlueprintCompiler.ts:282`).
2. **Renderer**
   - Each section's class resolves deterministically to one of **14 fixed Astro components** (`astro_template/src/components/SectionRegistry.ts:2-17`, `resolveSectionRenderer` `:126-139`), or to a generic prose renderer.
   - 2 opt-in static variants, `layout:editorial` and `layout:diagram`, are selectable only through `route.template` (`SectionRegistry.ts:32`; `SiteAssemblerStage.ts:599-620`).
3. **Visual identity**
   - The only design LLM call returns "ONLY a JSON object with primary, secondary, accent, background, text, font_heading, and font_body" (`src/stages/DesignIntelligenceStage.ts:841`). That is CSS tokens, no layout.

### Every fallback path and when it triggers

| Fallback | Trigger | Evidence |
|---|---|---|
| Spec component list decides sections | `market_research` not requested (QAP) | `CompetitiveIntelligenceStage.ts:661`, `WebsiteBuildBlueprintCompiler.ts:282` |
| Fabricated `canonical-coverage` prose section | No SEO-Bot sections **and** no spec components | `WebsiteBuildBlueprintCompiler.ts:286` |
| Generic prose renderer | Class has no registered token | `SectionRegistry.ts:132, 139` |
| Build failure, not a fallback | Unsupported composition (video, carousel, calculator, booking, …) or an ambiguous class | `SectionRegistry.ts:101` |
| Fixed-layout variants | `route.template: layout:editorial` or `layout:diagram`, chosen by the spec author | `SiteAssemblerStage.ts:599-620` |
| Replay substitution | Tests and replay only (`tests/e2e-replay/replay-preload.mjs`); none in `src` | grep of `src` |
| Hand-built concept injection | None in `src`, `scripts` or `astro_template` (grep). Concepts A–D and the live Concept D are hand-built outside the factory. | PR #399 handoff `docs/campaigns/campaign-10-handoff.md:100` |

**Model-generated presentation does not exist: confirmed.** The PR #399 handoff says so (`campaign-10-handoff.md:101`), and the code agrees. No model output reaches markup, CSS layout, composition or imagery placement. The model chooses colors and fonts and, with research, an ordered list of abstract section classes, which map onto the same 14 components. The proposed mechanism (a trusted shell plus a sandboxed generated presentation body, `campaign-10-handoff.md:84`) is unbuilt.

Fix lane: a **WB design ADR** (handoff decision 2) **before** any creative lane. Per section 0, deterministic obligations (A, F) must be enforced in the trusted shell regardless of what a generated body does.

## D. Fresh-spec readiness

### Spec schema and validation

**FACT: there is no JSON Schema for a DomainSpec.** The validator is `validateDomainSpec` (`src/pipeline/validateDomainSpec.ts:1250`). Its rules:
- **Required fields:** `client_id`, `business_name` and `vertical`, each a non-empty string (`:1273-1284`).
- **`geography`:** `{states[], primary_state}` (`:756-775`).
- **`routes`** must be non-empty, and every route must:
  - have a `slug` and a `title`;
  - list one or more components, each resolvable in `SectionRegistry` (`:784-890`);
  - keep its nav title to 5 words or fewer;
  - have a slug that is unique.
- **`design`:** `{status: resolved|pending}` (`:1000-1013`).
- **`market_research`:** if present, `requested` or `not_requested` (`:1285-1290`).
- **`site_url`:** required in every non-plan mode, from `seo_contract.site_url` or `SITE_URL` (`:985-998`). This rule runs only when a mode is passed. The preflight passes one; `run-pipeline.ts:151` does not.
- **REDESIGN:** `src/pipeline/BuildIntent.ts:24-67` makes `build_intent: REDESIGN_IMPROVE` explicit. The redesign stages are then mandatory (`FactoryExecutionPlan.ts:237-245`). Plan mode is refused (`SeoBuildIntelligencePreflightStage.ts:48-53`).

**Validation commands** (FACT; output in `receipts/d-*.txt`):

| Command | Result |
|---|---|
| `validateDomainSpec(parsed, path, {mode})` on the QAP spec and on `tests/golden/safehaven/domain_spec.normalized.yaml`, modes local-proof and end-to-end | PASS × 4 |
| `npm run website -- --spec=<spec> --mode=<mode> --preflight-only`, the front door (`RUNBOOK.md:11-20`, `Repo.mk:154-158`), with no credentials in this container | Both specs: `spec.load PASS`; `secret.DEEPSEEK_API_KEY FAIL`; `seo_bot.preflight FAIL (SEO_BOT_URL not set)`. In end-to-end also `publish.target FAIL — spec has neither a deploy block nor provision config` and `secret.github_publish_token FAIL`. Nothing started, nothing spent. |

### Native research path of a real build

The research path is:
- `SeoBuildIntelligencePreflightStage` calls SEO-Bot `GET /health` and `GET /api/build-intelligence/preflight`.
  - It requires capabilities `seo_content_blueprint` and `structured_content` (`competitive_landscape` too if research is requested).
  - It requires an equal `bot_interop_version` and contract digest (`src/intelligence/SeoBuildIntelligenceHttpClient.ts:659-749`).
- `DesignReferenceAcquisitionStage` makes no fetch when there are no URL references (QAP: `client_vision.liked_examples: []`).
- `CompetitiveIntelligenceStage`:
  - **research requested:** `POST /competitive-landscape` (10 donors). This is the only DataForSEO caller (`SEO-Bot:src/services/dataforseo.ts`, ≤3 billable calls per query).
  - **otherwise:** it seals the blueprint from the spec, with no SEO-Bot or DataForSEO call (`:331-342, 609-635`).
- `RedesignContentAuthority`: `POST /seo-content-blueprint`, then `POST /structured-content`.
- After every leg: `GET /run-evidence/provider-attempts`.
- QAP requests no research, so a QAP build makes **no DataForSEO call**. Live runs confirm this (`docs/evidence/campaign-9/20261201-live-7/outcome.md:8`, `live-8/outcome.md:8`).

### Known incompatibilities (main, #401, #210)

| # | Incompatibility | Evidence | Kind |
|---|---|---|---|
| D-1 | QAP and safehaven have no `deploy`/`provision` block, so **neither can run publish-proof or end-to-end**. | `receipts/d-preflight-only.txt` | FACT |
| D-2 | The discoverability gate runs only in publish-proof and end-to-end (#401). local-proof, the only mode QAP can run, is ungated. | `#401:src/pipeline/FactoryExecutionPlan.ts:104, 122, 343` | FACT |
| D-3 | On main, a factory build would fail the #401 contract: no `WebSite` node, an unfiltered sitemap (`SiteAssemblerStage.ts:1561`), a hard-coded robots.txt. #401 fixes all three. | `#401` diff | FACT |
| D-4 | No five-route QAP `dist/` has ever been gated. The QAP replay is local-proof and deletes its workspace. | `#401:docs/evidence/campaign-10/20261204-discoverability-remediation/outcome.md` | FACT |
| D-5 | Contract identity matches today. bot-interop 1.7.0 with digest `203fd657…` is the same in WB main, #401, SEO-Bot main and #210, and `WEBSITE_INTELLIGENCE_LOCK.json`/`BOT_INTEROP_PARITY.json` are byte-identical. But `fixtures/replay-qap/README.md:27-29` still cites 1.6.0/`e286d408…` and `c091d9f9…`, and the recorded QAP artifacts were sealed by older SEO-Bot `35cdf1f`. | `packages/bot-interop/src/contract-identity.ts:6-7` | FACT (README stale) |
| D-6 | #210 does not touch the build path (34 files, all post-deploy). Its vendored contract equals #401's (sha256 `71dffb81…50b8cd`). | `git diff --stat 3605abc fcb2c95` | FACT |
| D-7 | #401's handoff to SEO-Bot carries no discoverability site spec, so #210 monitoring needs `clientConfig.discoverability` filled in by hand. That violates section 0 ("an operator remembering to ask"). | `#401:src/stages/HandoffEmitterStage.ts` (no reference); `#210:discoverability-site-spec.ts:90-93` | FACT |
| D-8 | Any QAP spec change breaks the seo-bot/03 seal of the QAP replay. | PR #399 handoff `campaign-10-handoff.md:65` | FACT (recorded) |

### Exact supported entrypoint for a real build

```bash
make website SPEC=<spec.yaml> MODE=end-to-end ARGS="--budget-usd=<cap>"
# → npm run website -- --spec=<spec> --mode=end-to-end --budget-usd=<cap>
# → scripts/preflight-website.ts (any FAIL exits 1, nothing spent)
# → scripts/run-pipeline.ts --mode=end-to-end --spec=<spec> --budget-usd=<cap>
```

**Flags of `scripts/run-pipeline.ts`**

| Flag | Line(s) |
|---|---|
| `--mode` | `:71-80` |
| `--resume` | `:65-70` |
| `--evidence-dir` | `:67` |
| `--build-id` | `:83` |
| `--budget-usd` / `BUILD_BUDGET_USD` | `:86-89` |
| `--dataforseo-reserve-usd` | `:90-97` |
| `--auto-register-seo-bot` | `:98` |
| `--spec` | `:99` |
| `--skip` (mandatory stages refused) | `:101-107` |
| `--output-dir` | `:108` |
| `--provision`, `--no-persist-provision`, `--no-rollback-provision` | `:109-111` |
| `--redesign` | `:116-117` |
| golden export flags | `:122-148` |

**Gotcha.** The preflight's `--build-cap-usd` is **not** forwarded to the run (`src/preflight/run.ts:93, 105-110`). The run's cap comes only from `--budget-usd` or `BUILD_BUDGET_USD`.

**Credentials, names only**
- `DEEPSEEK_API_KEY`
- `SEO_BOT_URL`, `SEO_BOT_API_KEY`
- `GITHUB_SITE_TOKEN`
- `VERCEL_TOKEN` and `CLIENT_VERCEL_PROJECT_ID` or `CLIENT_VERCEL_DEPLOY_HOOK`
- `GEMINI_API_KEY`, only if an image is generated
- SEO-Bot side: `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD`

Fix lane: **spec lane** (D-1: a `deploy` or `provision` block for QAP; needs an operator decision because of D-8) and **WB pipeline** (D-2: add the gate to local-proof; it is offline and deterministic).

## E. Spend (no calls made)

### Configuration (FACT)

**Website-Bot**
- Cap: `DEFAULT_BUILD_CAP_USD = 10` (`src/pipeline/SpendLedger.ts:54`). It covers Website-Bot plus SEO-Bot measured spend (`:8-11`).
- SEO-Bot leg reserve (`config/seo-bot-spend-bounds.json:11-17`, `src/pipeline/SeoBotSpendBounds.ts:68-75`):
  - `(32,000×1.32 + 16,000×3.96)/10⁶ = $0.1056` per dispatch
  - `× (1+1 repair) × (1+3 retries)` = **$0.8448** per leg
- DataForSEO reserve: $2 per paid SEO-Bot stage, only when research is requested (`SpendLedger.ts:71-80`, `PaidStageAdmission.ts:72-86`).
- Prices:
  - `deepseek-v4-pro` $1.32/$3.96 per M tokens; `deepseek-flash` $0.30/$1.20 (`src/services/llm-profiles.json:5-21`).
  - Gemini image $0.03 (`src/services/images/image-providers.json:6-8`).

**SEO-Bot**
- Same DeepSeek prices (`SEO-Bot:src/build-intelligence/deepseek-provider-config.ts:69-75`).
- Output caps (`deepseek-llm.ts:344-348`, `seo-blueprint-output-budget.ts:52-73`):
  - blueprint 5,000;
  - structured content 12,000;
  - validation 6,000;
  - blueprint batch `500+3500×routes`.
- Caps:
  - `DEFAULT_CLIENT_MONTHLY_BUDGET` 200, `DEFAULT_CLIENT_WEEKLY_CEILING` 100, `GLOBAL_MONTHLY_HARD_CEILING` 2000;
  - `DAILY_SPEND_CAP` unset, which means off;
  - **no per-build cap** (`docs/BUILD_ECONOMICS.md:213-221`; `SEO-Bot:src/core/config.ts:249-257`).

**DataForSEO:** no price table exists in either repository. Calls are bounded at ≤10 queries × 3 = 30 SERP calls.

**QAP spec (`inputs/quantum_ai_partners/domain_spec.normalized.yaml`)**
- 5 routes, REDESIGN.
- No `market_research`, so no research and $0 DataForSEO.
- `assets.generation.enabled: false` (`:315-316`), so $0 images.

### Expected cost (measured runs)

| Line | USD | Source |
|---|---|---|
| SEO-Bot LLM, one clean pass | 0.2779 | `docs/evidence/campaign-9/20261201-live-8/outcome.md:11` (16 calls) |
| Website-Bot LLM, pre-deploy visual QA | 0.0282 | `live-7/outcome.md:34-39` |
| DataForSEO, images | 0 | spec |
| **Local-proof** | **≈ 0.31** | 0.2779 + 0.0282 |
| Blind judge + post-deploy VisualQA | +≈ 0.06 | INFERENCE: assumed similar to visual QA, never measured |
| **End-to-end** | **≈ 0.37** | |
| Failed pass + resume | 0.29–0.42 | live-7 measured 0.2938 |

The hand-written replay `05-provider-attempts.json` ($0.1106) understates measured spend by about 2.5×.

### Worst case (configuration, SEO-Bot, QAP)

**Assumptions**
- Every dispatch uses the 32k-token input assumption: $0.04224 input per dispatch.
- Outputs run at their caps.
- Every repair fires.
- The judge runs its bound of `2×(gen+repair)` = 6 calls per route.

**Blueprint leg**
- Global intent: (0.0198 + 0.04224) × 2 = 0.12408
- Batch of 4: (14,500×3.96/10⁶ + 0.04224) × 2 = 0.19932
- Batch of 1: (4,000×3.96/10⁶ + 0.04224) × 2 = 0.11616
- **Total: $0.43956**

**Structured content, per route**
- Generation: 2 × (0.04752 + 0.04224) = 0.17952
- Judge: 6 × (0.02376 + 0.04224) = 0.39600
- **Total: $0.57552**, × 5 routes = **$2.8776**

**SEO-Bot totals**
- Without transport retries: **$3.317**.
- With 3 billed transport retries per dispatch (the WB reserve's own assumption): ×4 = **$13.269**. Structured content alone is $11.510.

**Under the default $10 cap (INFERENCE from ordering)**
- Structured content is admitted after blueprint spend: 1.758 + 0.845 ≤ 10.
- A leg in flight cannot be interrupted (`docs/BUILD_ECONOMICS.md:207-221`).
- So the worst case is **$13.27**. Website-Bot is then refused with `BUDGET_EXCEEDED`.
- General bound: `cap + $11.51`.

### Proposed combined cap

**Settings**
- Website-Bot run: `--budget-usd=3` (or `BUILD_BUDGET_USD=3`).
- Preflight: `WEBSITE_BUILD_CAP_USD=3`. This is a separate setting and is not forwarded.
- `LLM_BUILD_BUDGET_USD=1`.
- SEO-Bot: `DAILY_SPEND_CAP=5` for the run's day. It is checked before **every** dispatch, retries included.

**Arithmetic**
- $3 is 8–10× the expected cost and covers a failed pass plus resume.
- Admission still works: the blueprint's worst case of $1.758 ≤ 3 − 0.8448.
- **Hard ceiling ≈ $6**: SEO-Bot ≤ $5 plus Website-Bot ≤ $1. Without the SEO-Bot daily cap, the ceiling is $3 + $11.51 = **$14.51**.
- Caveat: SEO-Bot's daily cap counts all of that client's SEO-Bot spend that day.

**Gaps**
- No per-build cap on the SEO-Bot side.
- No DataForSEO price table.

Fix lane: **SEO-Bot economics**, with a per-build ceiling taken from Website-Bot's admitted reserve.

## F. Ownership and enforcement matrix

**Production execution path**
- The path is `make website … MODE=end-to-end` (section D), not replay and not local-proof.
- **Mandatory stages:**
  - `MANDATORY["end-to-end"]` (`src/pipeline/FactoryExecutionPlan.ts:107-128`) makes these stages mandatory:
    - schema stages;
    - placeholder-scan;
    - site-assembler;
    - site-build;
    - rendered-site-validation;
    - site-quality-check;
    - vercel-deploy;
    - visual-qa.
  - `--skip` of a mandatory stage throws (`:264-269`). #401 adds `discoverability-gate` (`#401 :122`).
- **Not on the path:** `astro_template/scripts/verify-seo.mjs` is never called by the pipeline. Its only caller is a manual `npm run verify:seo` against the template, whose site is `https://example.invalid`.

| Fundamental | Owner | Generated | Enforced | Automatic on the production path? | Exercised by | Gap → fix at the owner |
|---|---|---|---|---|---|---|
| Crawler access | WB (SEO observes) | `SiteAssemblerStage.ts:1597-1600` (allow-all); #401 `src/discoverability/generate.ts:16-26` | main: robots presence only (`rendered-site.ts:466-471`); login wall advisory (`VisualQAStage.ts:881-889`). #401: RFC 9309 `robots.allows_crawlers`, 14 crawlers (`validate.ts:89-110`) | main: presence yes, wall **no** (advisory default). #401: yes (mandatory gate) | #401 `discoverability-validator.test.ts` "rejects a blocked crawler" | Make the login wall blocking regardless of judge mode (`VisualQAStage.ts:881-889`) |
| robots.txt | WB | `SiteAssemblerStage.ts:1597-1600`; #401 `generate.ts` | main: presence (`validate-generated-site.ts:24-34`, `rendered-site.ts:464-471`). #401: `robots.*` | presence yes; content **only after #401** | `rendered-site-browser.test.ts`; #401 "rejects a missing robots.txt…" | Merge #401 |
| XML sitemap | WB (SEO submits) | `@astrojs/sitemap` unfiltered (`SiteAssemblerStage.ts:1561`); #401 filter from `src/lib/sitemapPages.json` | main: presence (`SiteBuildStage.ts:189-191`). #401: exact indexable set | presence yes; correctness **only after #401**. #210 submission dry-run by default, job disabled | #401 "rejects an incomplete sitemap…"; a real astro build in the #401 remediation record | Merge #401; enable and auto-configure #210 submission (D-7) |
| HTTPS | WB (SEO surveils) | `normalizeSiteUrl` defaults to https but **accepts http** (`validate-generated-site.ts:103-105`) | **none** on `site_url`. #401 URL mode is https-only, but manual | **no** | none on main | Reject `http:` in `normalizeSiteUrl`; contract 1.2.0 `transport.*` (section A) |
| Certificate and hostname | WB at release, SEO ongoing | n/a (Vercel issues certificates) | **none named**; implicit fetch failure on the Vercel URL only (`VisualQAStage.ts:776, 870-880`) | **no** | none | Release-time URL-mode run against the `site_url` host; SEO-Bot monitor (section A) |
| Canonical URLs | WB | `astro_template/src/layouts/BaseLayout.astro:31-37, 169` | main: non-empty only (`rendered-site.ts:302`). #401: exactly one, absolute, on origin, self-referencing | presence yes; correctness **only after #401** | `wb-factory-07-golden.test.ts:215` (real astro build); #401 "rejects every invalid canonical" | Merge #401 |
| Structured data | WB serializes, SEO supplies inputs | `SchemaGeneratorStage.ts:64-121`, `RedesignSchemaSerializerStage.ts:62-161`; placement `SiteAssemblerStage.ts:867-881` | main: placeholder scan (`PlaceholderScanStage.ts:77-80`) + parses (`rendered-site.ts:334-346`). #401: types (Organization, WebSite) and facts | parse yes; types and facts **only after #401**; per-route correctness **no** | `rendered-site-validation.test.ts:225`; #401 jsonld tests | SCH-01..03 and FAQ-04..07 at `SiteAssemblerStage.buildSiteConfig` + serializer |
| Unique per-page content | SEO generates, WB verifies | SEO-Bot structured content; COPY `ContentGenerationStage` | WB `src/validation/site-quality/checks.ts` (within-page duplicates fail; cross-page exact repeat fails; cross-page near-duplicate **warns**); SEO-Bot `content-duplication.ts` (REDESIGN only) | yes (site-quality-check mandatory) | `tests/quality/site-quality-checks.test.ts` "the same paragraph on several pages fails…" | No check for duplicate `<title>` or meta description across pages → add a `checkSite` rule in `checks.ts` |
| Researched FAQs | SEO | SEO-Bot blueprint LLM (questions), structured content (answers); COPY: WB LLM | shape only (`sectionValidation.ts:83-94`); judge criterion "questions answered" | "researched" and "schema = visible FAQ" **not enforced** on any path | `wb2a-slot-assignment.test.ts:179` (FAQPage only for a rendered FAQ section) | FAQ-09 to -12 at SEO-Bot; FAQ-01..08 at WB (section B) |

**Surveillance (SEO-Bot, #210)**
- All four discoverability jobs ship `enabled: false` (`#210:src/core/scheduler.ts:178-216`).
- `DISCOVERABILITY_CONTRACT_SOURCE` is optional and fails closed when unset (`#210:src/core/config.ts:277-280`).
- The per-client site spec must be filled in by hand (D-7).
- So **no fundamental is under automatic continuing surveillance** today.

## G. Acceptance protocol (proposed; nothing executed, no paid build authorized)

### Dissimilar fixture: `tests/golden/safehaven/domain_spec.normalized.yaml`

| | QAP | Safe Haven (proposed) | Why it is dissimilar |
|---|---|---|---|
| Industry | AI RevOps and CRM consulting (B2B services) | Roofing and renovations (local trades, B2C) | Different vertical, audience and claims profile |
| Routes | 5, depth 1 | 29, depth 3 (`/services/...` trees) | Nested routes, nav limits, sitemap scale, breadcrumbs |
| Build intent | REDESIGN_IMPROVE | REDESIGN_IMPROVE | Same production path, so it tests the same factory |
| First-party authority | `value_proposition` present | absent | Exercises the blueprint without first-party copy |
| Existing harness | `e2e:replay:qap` | `golden:safehaven:*` scripts and `tests/golden/safehaven/` | Reuses existing oracles |
| Validation | `validateDomainSpec` PASS (local-proof, end-to-end) | PASS | `receipts/d-validate-domain-spec.txt` |

**Rejected alternatives**
- `fixtures/wb-factory-07-industrial.yaml` (6 routes, one noindex) and `fixtures/safehavenrr-spec.yaml` are COPY intent. They would test a different content path from QAP's.
- The industrial fixture is the better **secondary** case for `noindex.respected` (its `/quote/received` route is noindex).

### Preconditions: gaps that must close first

| # | Precondition | Owner and lane |
|---|---|---|
| 1 | #401 merged (gate, WebSite node, sitemap filter, robots generator) | WB, PR #401 |
| 2 | Gate added to local-proof (D-2), so a non-publishing run is gated | WB pipeline |
| 3 | `deploy` or `provision` block for both specs (D-1). QAP needs an operator decision because of D-8 | spec lane, operator |
| 4 | Safe Haven's `site_url` points at a host the operator controls, or a provisioned preview origin, so URL-mode checks do not touch the client's live domain | operator |
| 5 | Section B FAQ-04 to FAQ-07 and SCH-01 to SCH-03 fixed (otherwise the B checks below fail by design) | WB |
| 6 | Contract 1.2.0 transport checks and the D-7 site-spec handoff (otherwise the A and SEO-Bot checks below are NOT_RUN) | WB, then SEO-Bot |
| 7 | A preview profile for URL mode. Vercel serves previews with `X-Robots-Tag: noindex`, so today a preview fails `page.indexing_directives` by design. The contract needs an explicit preview profile that expects that header and runs every other check. | WB contract |

### The acceptance run (one per spec, identical)

```bash
WEBSITE_BUILD_CAP_USD=3 LLM_BUILD_BUDGET_USD=1 \
  make website SPEC=<spec> MODE=end-to-end ARGS="--budget-usd=3 --auto-register-seo-bot"
# SEO-Bot side for the run's day: DAILY_SPEND_CAP=5
```

**Budget per spec**
- QAP: $3 with a ≈$6 hard ceiling (section E).
- Safe Haven: 29 routes is about 6× QAP's 5 on the per-route terms, so the cap is `--budget-usd=12`, about 6× expected.
  - **Arithmetic:** blueprint ≈ 0.44×(29/5) and structured content ≈ 0.58×29 per worst-case pass without retries, which is ≈ $19.3.
  - **The cap therefore fits only expected cost, not the worst case.** An operator must decide whether to raise it.
  - **Expected cost:** ≈ 0.31×29/5 ≈ $1.8 (INFERENCE: linear in routes).

**Pass/fail checks**

Every check is automated and read from the run's own evidence. Any FAIL or NOT_RUN fails acceptance.

1. The pipeline exits 0, and `terminal-convergence` converges with every mandatory stage, `discoverability-gate` included.
2. `discoverability-report.json`, from the gate on the built `dist/`, has `status: PASS` under contract ≥1.1.0.
3. `rendered-site-validation.json` and `site-quality-report.json` show PASS, with no `fail` finding.
4. URL mode, preview-first (`AGENTS.md:26`):
   - **a.** Against the **receipt-bound preview deployment URL** (the default target), `npx tsx scripts/discoverability.ts verify --url https://<deployment host> --site-spec <derived spec> --report <path>` exits 0 under the preview profile (precondition 7).
   - **b.** Only after an explicit, authorized production promotion, and a deployment-identity check that the production alias serves the release receipt's deployment id, the same command against `https://<site_url host>` exits 0. This includes the 1.2.0 `transport.*` checks once they exist.
   - **c.** For QAP, the production origin today serves the preserved Concept D deployment, so step **b** is never run against it before that promotion. Otherwise its results would describe the old site.
5. JSON-LD fidelity (needs the section B fixes):
   - every FAQPage question appears on its own page's visible FAQ;
   - FAQPage is never on a page that renders no FAQ;
   - BreadcrumbList is per route.
6. Required questions: every `content_requirements.questions` item of a FAQ section appears in that route's `faqs[].question` (FAQ-09).
7. Spend: the `build-economics.json` total is ≤ the cap, and SEO-Bot provider attempts reconcile.
8. Handoff: SEO-Bot acknowledges registration. This requires `--auto-register-seo-bot` (`scripts/run-pipeline.ts:98`, `RUNBOOK.md:61-63`), which is included in the command above. Its `vitals:verify-discoverability` run for the client passes with the site spec it received from Website-Bot, with no hand-filled configuration (D-7).
9. Provenance: the release receipt binds the deployed commit, and no file in the deployed tree differs from the factory output. That proves "no post-build patch". It reuses the existing correlation in `VercelDeployStage.ts`.

**What is NOT RUN:** both runs. The paid build is not authorized (standing hold).
