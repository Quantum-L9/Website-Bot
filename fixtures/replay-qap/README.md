# Five-route QAP replay fixtures

Recorded provider responses for `tests/e2e-replay/qap-replay.test.ts` (`npm run e2e:replay:qap`). The test runs the real CLI on the committed Quantum AI Partners spec, `inputs/quantum_ai_partners/domain_spec.normalized.yaml`: five routes, `REDESIGN_IMPROVE`, first-party authority, no market research, local-proof. No provider is reached and nothing is spent.

| Path | What it is | Served by |
|---|---|---|
| `seo-bot/01..04-*.json` (recorded; `05` is authored, below) | SEO-Bot's own responses to this run's requests: health, preflight, SEO content blueprint, structured content | `tests/e2e-replay/seo-bot-replay-server.ts` (unchanged) behind `qap-seo-bot-proxy.ts` |
| `seo-bot/05-provider-attempts.json` | **authored, not recorded** (Campaign 9 COST-1): the file says so itself in a top-level `provenance` field (`kind: authored`, `recorded: false`), which the replay server never serves. SEO-Bot's `l9.seo-bot-provider-attempts/v1` answer to `GET /api/build-intelligence/run-evidence/provider-attempts?client_id=quantumaipartners_com&build_id=qap-replay`, which Website-Bot reads after every SEO-Bot leg to cost the build. The recorder captures no such answer, so this body is written by hand to SEO-Bot's schema. Its 16 attempts mirror this run's 15 recorded model calls (`record/model/`: blueprint global intent and two batches, five route drafts plus the two content repairs for `/revops` and `/contact`, five judge calls), with one deviation: blueprint batch 2 is shown as a `SCHEMA_INVALID` initial attempt followed by one schema `repair`, so the replay exercises a repair attempt. SEO-Bot itself labels its content repairs `initial` (they are new generation calls), as here. `run_id` is SEO-Bot's derived id for this client and build. Token counts are illustrative and priced at SEO-Bot's configured `deepseek-v4-pro` peak table ($1.32 / $3.96 per million tokens), so `cost_usd` and `spend_usd` ($0.110616) are **illustrative, not a real invoice**. The same body answers both reads, so every attempt is first read after the blueprint leg and the second read adds none | `tests/e2e-replay/seo-bot-replay-server.ts` (unchanged), for every run |
| `faults/structured-content-502.json` | SEO-Bot's response when DeepSeek returns 503 for route 3 of 5 (`/revops`) | the proxy, in place of the recording, for case (e) |
| `faults/structured-content-422.json` | SEO-Bot's `CONTENT_REQUIREMENT_UNSATISFIED` when the `/revops` repair repeats its first draft | the proxy, for case (d) |
| `faults/visual-qa-unevidenced-veto.deepseek.json` | a visual-QA verdict of `fail` with one defect that names no location and quotes nothing | `replay-preload.mjs`, copied into `deepseek/` for case (f) only |
| `deepseek/visual-qa-zz-local-build-pass.json` | **authored, not recorded from a model**: a visual-QA verdict of `pass` with no defects and one `passes` entry per criterion. Since #359 pre-deploy visual QA judges the local build in local-proof (ADR-0021 section 4), so each run asks DeepSeek's vision model about every route and viewport. Replay makes no live vision call, so this verdict is written by hand, like the fault verdict above, and lets visual QA run its whole parse and report path. It is evidence that the judge path ran, never that the site looks right. The name sorts after the fault file, so in case (f) the copied veto is matched first | `replay-preload.mjs`, for every visual-QA request |
| `deepseek/` (other calls), `gemini/` | no other recording: this path makes no other Website-Bot DeepSeek call and no image call (the palette is resolved in the spec, and image generation is disabled) | `replay-preload.mjs`; any other call is unmatched and fails the replay |
| `web/donor-page.html` | unused stub; the preload requires the file, and a first-party run fetches no donor | |
| `record/model/*.json` | the model replies SEO-Bot's DeepSeek calls received while recording | `scripts/quality/record-replay-qap.ts` |
| `record/requests/*.json` | the request bodies Website-Bot sent to SEO-Bot, with token-shaped values replaced by `REDACTED` (see below) | written by the recorder; nothing serves them |
| `record/recording.json` | the recorder's outcome: SEO-Bot statuses, fault statuses, unused or refused model replies | written by the recorder |

## How the recordings were produced

`scripts/quality/record-replay-qap.ts` runs the real Website-Bot pipeline against SEO-Bot's real build-intelligence routes (`registerBuildIntelligenceRoutes` from an SEO-Bot checkout), in one process. SEO-Bot's DeepSeek calls are answered only from `record/model/*.json`. Every SEO-Bot response is captured and written to `seo-bot/`. The structured-content response is stored unsealed with its seal header (`bind: "page_content_contract"`): the replay server re-seals it over the PageContentContract the run actually sends, exactly as SEO-Bot does.

SEO-Bot's own code produced every response here. It validated each model reply against its zod schemas and its deterministic content rules, ran its one bounded repair where those rules failed, and sealed the artifacts with `@quantum-l9/bot-interop`. The test's first case checks the seals and schema ids against the bot-interop package in this repository.

The two SEO-Bot faults are recorded the same way, by replaying the captured structured-content request with one injected condition: DeepSeek answers 503 for `/revops`, or the `/revops` repair reply repeats its draft. The bodies are SEO-Bot's, not written by hand.

Current recording: 2026-12-01, Campaign 9 lane DES-1 (Website-Bot #378), SEO-Bot `35cdf1f` (bot-interop 1.6.0, contract digest `e286d408f81d71b023956bf01be248cd14faedcd79e482dc9a797c616a6aa925`), with the QAP spec amended under operator decision D15 (primary action "Get AI Here", contact email `ib@quantumaipartners.com` as the verified fact `fact-contact-email`, `/contact` purpose "the contact details on this page"). The amended spec changes the first-party authority digest the recordings seal, so every file here was re-recorded. Evidence: `docs/evidence/campaign-9/20261201-qap-rerecord-1/outcome.md`.

Preflight re-recorded 2026-12-01 (Campaign 9 lane LIVE-F-14, precedent #367): only `seo-bot/02-preflight.json` changed, to SEO-Bot's own reply at bot-interop 1.7.0, contract digest `c091d9f9f01ba01416e5ebc504ab9d757483e49047905652a1d555d373b78555`; `fixtures/replay/seo-bot/02-preflight.json` takes the same two values. A full re-record against that SEO-Bot left `04-structured-content.json` unchanged apart from `produced_at` (pipeline exit 0, both faults, every authored reply used), so its new rendered-content rules accept the recorded QAP copy; the other files were kept as recorded.

Authored model replies changed for this recording, each because SEO-Bot's prompt or rules changed, never to pass a Website-Bot gate:

- `blueprint-2-batch-1.json`: five requirements retargeted to a slot their route lists in `available_slots`, which Website-Bot now sends and SEO-Bot enforces (`/` home-trust: trust to differentiation; `/crm-transformation` crm-visual: differentiation to service_overview; `/revops` rev-progress: process to service_overview; `/revops` rev-measure: objection_handling to faq; `/how-it-works` how-example: project_proof to service_overview). Topics, questions and proof needs are unchanged.
- `blueprint-3-batch-2.json`: `/contact` contact-honesty targets conversion (the route lists only primary_offer and conversion); its topic and proof need follow the new purpose (how to get in touch, only the verified contact email, no form, booking or reply-time promise); the secondary intent "book a strategy call" becomes "talk to someone about CRM data", since nothing can be booked.
- `content-1` to `content-4` (and the `/revops` repair): the section CTAs were "Book a Strategy Call" with action `book_strategy_call`, a booking the client does not offer and an action nothing resolves. They are now "Start the Conversation" (the `/contact` route's own title) with action `/contact`. Website-Bot renders a CTA to the primary action's destination with the operator's label, "Get AI Here".
- `content-5-contact.json` and its repair: the "Contact availability" section said contact details were not yet published. It now gives the verified email address and invites a first conversation, with no form, booking or reply-time promise. As before, the first draft omits "strategy" and the repair adds it in that one sentence.

## No token-shaped values

A secret scanner reads a string as a credential when its property name looks like a credential name and its value looks like a token. The request records carry spec fact names (for example the fact named stage 3, activate RevOps, in a `key` property) of that shape. `tests/e2e-replay/qap-fixture-hygiene.ts` holds one predicate for this, and three things use it:

- the recorder writes the request records with every such value replaced by `REDACTED`;
- the recorder refuses to write a served recording (`seo-bot/`, `faults/`) or `recording.json` that contains one, because redacting would change SEO-Bot's own output;
- the replay test fails if any committed fixture contains one.

If the recorder refuses a served recording, change the recording, for example a model reply. Never add a scanner suppression.

## Re-recording after a contract change

```bash
# an SEO-Bot checkout with dependencies installed
SEO_BOT_DIR=/path/to/SEO-Bot npx tsx scripts/quality/record-replay-qap.ts
npx @biomejs/biome format --write fixtures/replay-qap
npm run e2e:replay:qap
```

The recorder overwrites `seo-bot/`, `faults/` and `record/{requests,recording.json}`. It never edits `record/model/`. Read `record/recording.json`: `unused_model_replies` and `refused_model_requests` must both be empty, and every SEO-Bot status must be 2xx. A refused request means SEO-Bot now asks for something no reply answers, such as a new prompt shape or a repair. Write the reply a model would give to that prompt, under the rules below, then record again.

Record a new evidence entry under `docs/evidence/campaign-8/` for every recording and every suite run.

## What "realistic" means here

The model replies are what a capable model would write when given SEO-Bot's prompts and only the facts in the QAP spec. They are thin-facts content on purpose: the spec has no customers, no metrics, no credentials and no testimonials, and the copy has none.

- Every statement comes from the spec's `business_facts`, `value_proposition`, `conversion_authority` and `content_guardrails`. No invented credential, number, testimonial, guarantee, client name, integration, email address or booking form. The one email address the copy states is the verified fact `fact-contact-email`.
- Lengths are what a model writes when SEO-Bot's prompt says "at least 10 words" per section: roughly 25 to 70 words per section, about 100 to 310 body words per route.
- The replies follow the prompt as a model does, and miss what a model misses. Two first drafts left out a required topic word (`/revops`: "advancement", `/contact`: "strategy"), and each was fixed in its one repair reply, which changes only the sentence the repair instruction named.
- Call-to-action labels repeat across routes ("Start the Conversation", "See How It Works"): SEO-Bot's prompt carries no CTA label, so a model reuses route titles. Website-Bot gives a CTA to the primary destination the operator's label.
- SEO-Bot's semantic judge replies (`record/model/judge-*.json`) are recorded as passes. The content makes no claim the judge prompt forbids. A judge objection is exercised separately, for Website-Bot's visual QA, by case (f).

Never edit a reply to make a Website-Bot gate pass: no extra words to clear a word floor, no rewording to dodge a duplicate rule, no copy borrowed from `tests/quality/replay-overlay`. If honest content from these facts fails a gate, that failure is what this replay exists to show. Record it as evidence and leave the reply as it is. A change to a reply is justified only when SEO-Bot's prompt changes, and the new reply must still follow these rules.
