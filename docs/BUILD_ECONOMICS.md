# Build economics — one cost report for both bots

`build-economics.json` (schema `website-bot.build-economics/v1`,
[`schemas/build-economics.schema.json`](../schemas/build-economics.schema.json))
is the build's single spend record, persisted beside its evidence and carried
across resumes. Since Campaign 9 COST-1 it records the whole build: Website-Bot's
own spend and SEO-Bot's provider spend for the same build, in one place.

## Sources

| Source | Where it comes from | Basis |
| --- | --- | --- |
| `charges[]` / `totals` (Website-Bot) | `SpendLedger.charge` — LLM calls (`provider_reported`), images (`cache_metadata`), DataForSEO stage reserve (`upper_bound`) | Website-Bot's own ledger, unchanged |
| `seo_bot` (SEO-Bot) | SEO-Bot's existing `l9.seo-bot-provider-attempts/v1` run evidence, read after every SEO-Bot leg | One receipt per provider attempt, copied as SEO-Bot published it |
| `combined` | Derived from both on every write; a hand-edited figure fails validation | — |

SEO-Bot's spend is never folded into Website-Bot's `llm` class. `totals` remain
Website-Bot's own ledger.

### How SEO-Bot's spend is read

SEO-Bot already publishes per-run provider evidence
([SEO-Bot `docs/RUN_LLM_AUDIT_V1.md`](https://github.com/Quantum-L9/SEO-Bot/blob/main/docs/RUN_LLM_AUDIT_V1.md),
`src/build-intelligence/provider-attempts.ts`): one receipt per provider attempt —
provider, model, operation, `initial`/`repair`, transport retry, tokens,
`cost_usd` (null when SEO-Bot could not price it), outcome — **including attempts
of legs that failed** (`leg_failures`), keyed by the run of `(client_id, build_id)`.

`SeoBuildIntelligenceHttpClient` reads it from
`GET /api/build-intelligence/run-evidence/provider-attempts?client_id=…&build_id=…`
(same machine credential, no LLM or paid call):

- **after every SEO-Bot leg**, success or typed failure (competitive-landscape,
  seo-content-blueprint, structured-content);
- **before the first leg of a resumed pass**, so spend an earlier pass did not
  get to read is picked up before the cap is checked;
- **before any leg while an earlier read of the build is unresolved** (once).

**Run identity is stable across legs and resumes.** SEO-Bot derives the run id
itself, `seo-run:` + sha256(`client_id` + "\n" + `build_id`)
(SEO-Bot `src/build-intelligence/run-llm-audit.ts` `runIdFor`), and keys the
attempt ledger by it (`run-evidence-store.ts` `ledgerFor`). An optional
`run_ref` changes only the exported audit `run_id`, never this key. Website-Bot
sends the build's own id as `build_id` on every leg and every resume (the
stages pass `ctx.buildId`), so all three legs and every pass of one build land
in one SEO-Bot run. SEO-Bot de-duplicates by `attempt_id` when recording
(`recordProviderAttempts`), and so does Website-Bot when merging. The ledger is
held in SEO-Bot's memory only (most recent 256 runs; only SERP refusals are
persisted), so an SEO-Bot restart or eviction loses it — see below.

SEO-Bot's list is cumulative for that run; Website-Bot merges by
`attempt_id`, so a resumed pass **adds** attempts and never replaces or
double-counts them. Each attempt records the pass in which it was first read
(`pass`) and the leg after which it was read (`observed_after`).

The document is checked before any figure is used (schema, identity, and
`spend_usd` / `attempt_count` / `unpriced_attempt_count` recomputed from the
receipts, as SEO-Bot's own validator does).

### Unknown is never zero

Every read is logged in `seo_bot.reads[]`. A read that fails — a non-2xx (for
example `404 RUN_EVIDENCE_NOT_FOUND` after SEO-Bot restarted or evicted the run;
it keeps the most recent 256 runs in memory), a `422`, a transport failure, or a
document that contradicts itself — is recorded as `unresolved` **with its
reason**. A pass whose last read is unresolved reports
`seo_bot_status: "unresolved"` in `combined.passes`, `combined.complete` is
`false`, and `combined.unresolved` names it. A pass reads `recovered` instead
when a later measured read of the same run still held every attempt recorded
before it (`covers_prior: true`: SEO-Bot's ledger was not reset), because that
read's cumulative document then contains the pass's attempts; they are in the
measured figure, attributed to the pass that read them. An attempt SEO-Bot could not price
(`cost_usd: null`) is counted in `unpriced_attempts`, excluded from
`measured_usd`, and also makes the report incomplete. Passes recorded before this
change read `not_recorded`.

A failed evidence read never replaces the leg's own outcome: the caller still
sees SEO-Bot's typed failure (or the artifact).

## The combined view

```jsonc
"combined": {
  "cap_usd": 10,
  "cap_applies_to": "combined_measured",
  "website_bot": { "spend_usd": 0.05, "by_class": { "dataforseo": 0, "llm": 0.05, "images": 0 } },
  "seo_bot": {
    "measured_usd": 0.037, "calls": 3, "repairs": 1, "schema_repairs": 1, "content_regenerations": 0, "attempts": 3, "unpriced_attempts": 0,
    "by_provider":  { "deepseek": { "measured_usd": 0.037, "calls": 3, "unpriced": 0 } },
    "by_operation": { "SEO_CONTENT_BLUEPRINT": { "measured_usd": 0.037, "calls": 3, "unpriced": 0 } }
  },
  "total_measured_usd": 0.087,
  "passes": [
    { "pass": 1, "resumed": false, "status": "failed",  "website_bot_usd": 0.02, "seo_bot_status": "measured", "seo_bot_measured_usd": 0.022 },
    { "pass": 2, "resumed": true,  "status": "success", "website_bot_usd": 0.03, "seo_bot_status": "measured", "seo_bot_measured_usd": 0.015 }
  ],
  "complete": true,
  "unresolved": [],
  "cap_enforcement": "full",
  "cap_warnings": []
}
```

The end-of-run line prints the combined figure:

```
Build economics: $0.0870 total ($0.0500 Website-Bot, $0.0370 SEO-Bot, 3 calls, 1 repairs) of cap $10.00 [cap applies to combined measured spend; …]
```

`calls` counts dispatched SEO-Bot provider attempts. `repairs` is
`schema_repairs + content_regenerations`: `schema_repairs` counts attempts SEO-Bot
labels `repair` (its one bounded schema repair per call); `content_regenerations`
counts the second and later structured-content generations of the same route in
the run (same purpose, transport retries and refused dispatches excluded),
because SEO-Bot labels its bounded content repair `initial` with the draft's
purpose. A route generated again on a resume is counted there too. Until
Campaign 9 VQA-2 content repairs were not counted, so live runs printed
`0 repairs` after a repair (c9-live-7).

With anything unmeasured it reads `measured total (incomplete)` and
`SEO-Bot UNRESOLVED for pass N` instead of printing a figure for the unknown part.

## Costing a past run

```bash
npx tsx scripts/build-economics-report.ts <evidence-dir | build-economics.json>
npx tsx scripts/build-economics-report.ts <evidence-dir> --json   # the combined view only
```

Read-only and offline: it prints the combined total, Website-Bot by class, SEO-Bot
by provider and operation, SEO-Bot leg failures, every pass, and what is not
measured. It costs what the record holds; it does not query SEO-Bot.

## The cap

The per-build cap — `--budget-usd` / `BUILD_BUDGET_USD` on `run-pipeline`,
persisted as `cap_usd`, default $10 (preflight's `--build-cap-usd` /
`WEBSITE_BUILD_CAP_USD` is the figure the operator expects it to be) — is checked
against the **combined measured** spend — Website-Bot's own charges
plus SEO-Bot's measured spend — at every point Website-Bot can act:

- before each Website-Bot LLM dispatch (`BudgetedLLM`, reserve $0.05), each
  paid stage (`PaidStageAdmission`), and each image generation;
- **before each SEO-Bot leg is requested**, including between the blueprint and
  structured-content legs of one stage, with the SEO-Bot reservation below;
- **before a resume pass spends anything**: the resumed ledger already carries
  every earlier pass's measured SEO-Bot spend, and the first SEO-Bot leg of the
  pass re-reads SEO-Bot's evidence before it is admitted. `LLM_BUILD_BUDGET_USD`
  for the pass is sized to what remains of the combined cap.

A refusal is the typed `BUDGET_EXCEEDED` failure; for an SEO-Bot leg it names
class `seo_bot` and the request is never sent. `budget_failure.spent_total_usd`
is the combined figure and `spent_seo_bot_usd` its SEO-Bot part.

### The SEO-Bot reservation (per leg, P-7)

An SEO-Bot leg is admitted only when the combined spend plus **that leg's
worst case** stays within the cap. The worst case is SEO-Bot's own published
bound (SEO-Bot #214 `docs/campaign-10/BUILD_ECONOMICS_SPEC.md` and
`BUILD_ECONOMICS_EVIDENCE.md`, head `4d68b47`), mirrored in
[`config/seo-bot-spend-bounds.json`](../config/seo-bot-spend-bounds.json) and
computed by `seoBotLegUpperBoundUsd` (`src/pipeline/SeoBotSpendBounds.ts`):

```
DeepSeek profile      = dispatches × ((prompt_kb × 1000 + 64) × $1.32 + output_tokens × $3.96) / 1e6
competitive_landscape = 72 SERPs × $0.004                                         = $0.2880
seo_content_blueprint = global intent + one batch per 4 routes + 12 donor pages   (5 routes: $1.0239)
structured_content    = routes × (generation 8 + validation 24 dispatches)        (5 routes: $7.3897)
preflight             = 0 (no provider call; never admitted, no ceiling sent)
```

For five routes the legs sum to $8.7016, SEO-Bot's published worst case
($8.4136 without a landscape). A remainder blueprint batch of two or three
routes is reserved at the full four-route batch, the larger published bound.
The route count comes from the request (the blueprint's routes, the
PageContentContract's routes); a structured-content or blueprint request with
no route list is refused before it is sent.

SEO-Bot's part of the combined spend is the larger of the spend measured from
its run evidence and the `counted_usd` of the last `x-l9-build-spend` summary
SEO-Bot returned (`SpendLedger.seoBotKnownSpendUsd`), so the next leg's
admission uses actual spend where it is known. Every summary is recorded per
leg in `seo_bot.build_spend[]` (`reported`, or `absent` / `invalid` and never
counted).

### The build ceiling sent to SEO-Bot

SEO-Bot keeps the latest `x-l9-build-ceiling-usd` of a build and enforces it on
all spend recorded for that build id. Each admitted leg therefore carries the
build's **cumulative** admitted SEO-Bot allowance: the sum of every per-leg
reserve admitted so far, the current leg included, persisted across resumes in
`seo_bot.leg_admissions[]`. It is truncated (never rounded up) to 4 decimal
places and never decreases; a retried leg is admitted again and raises it. A
five-route build sends 0.288, 1.3119 and 8.7016. A leg refused for the cap is
not admitted, so no ceiling is raised for it and nothing is sent.

At the default $10 cap a build can therefore admit a structured-content leg of
at most six routes (6 × $1.4779 = $8.87) after its blueprint; a larger build
needs a higher cap (`--budget-usd` or `BUILD_BUDGET_USD`) or is refused before the leg is sent.

### When SEO-Bot spend is unknown at admission

An evidence outage does not stop a build. Before admitting a leg while any
earlier read of the build is unresolved, Website-Bot re-reads SEO-Bot's
evidence once. If the build's SEO-Bot spend is still not fully known —
unresolved or `not_recorded` passes, or unpriced attempts — the leg is admitted
against the measured figure plus the reservation, and the admission is
recorded in `seo_bot.admission_warnings[]`, naming the pass, the leg, the
unresolved passes, the reservation and the measured spend at that moment.
`combined.cap_enforcement` is then `partial`, `combined.cap_warnings` lists
each one, and the end-of-run line says
`CAP NOT FULLY ENFORCED: N SEO-Bot leg(s) admitted while SEO-Bot spend was unknown`.

### A resume after SEO-Bot restarted (AUD2-D4)

SEO-Bot keeps run evidence in memory, so after a restart the resume's first
"before" read answers 404. When nothing sent to SEO-Bot is unread — no
`unresolved` or `not_recorded` pass, and no leg left in `seo_bot.pending_leg`
(set when a leg is admitted, `null` once its after-read is recorded) — that
read is kept as `unresolved` with its reason and marked `evicted: true`. It no
longer makes its pass unknown, so the leg is admitted without a warning and the
cap stays fully enforced. A 404 with a pending leg (a run cut off before its
after-read), an earlier unknown pass, any other status, or a record written
before `pending_leg` existed still warns as above.

### What the cap cannot stop

- **An SEO-Bot request already in flight.** One leg is one HTTP request inside
  which SEO-Bot makes many provider calls (per-batch blueprint calls, per-route
  generation, the semantic judge, at most one schema repair per call, up to 3
  transport retries per dispatch). Website-Bot cannot interrupt it; the spend is
  seen only when the leg answers. It is bounded by SEO-Bot's own controls
  (`src/build-intelligence/deepseek-llm.ts`, `spend-ledger.ts`, `src/core/config.ts`),
  which reserve an upper bound before **every** dispatch, retries included:
  `DEFAULT_CLIENT_MONTHLY_BUDGET` (default $200 per client per month),
  `DEFAULT_CLIENT_WEEKLY_CEILING` ($100 per client per ISO week),
  `GLOBAL_MONTHLY_HARD_CEILING` ($2000 across clients per month), and
  `DAILY_SPEND_CAP` (per client per day; unset by default, which disables it).
  A refusal there surfaces as SEO-Bot's `402` (`SEO_BOT_BUDGET_EXHAUSTED`).
  Per call, output is capped at 16,000 tokens. None of these is per build.
- **Spend that cannot be read.** Unresolved or unpriced SEO-Bot spend is not in
  the measured figure, so the cap cannot count it; the report says so instead of
  showing it as zero, and every leg admitted while it was unknown is recorded as
  an admission warning (`cap_enforcement: partial`).
- **DataForSEO billed inside SEO-Bot.** It is still charged in Website-Bot's own
  ledger at the configured per-stage reserve (`dataforseo`, `upper_bound`), as
  before; SEO-Bot's provider-attempts evidence covers its LLM calls.
