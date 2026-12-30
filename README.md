# L9 Website Factory Bot

## Project Identity

This repository contains the L9 Website Factory Bot — a deterministic website generation pipeline whose text and reasoning calls go directly to DeepSeek (`src/services/llm.ts`, ADR-0020). It generates Astro-based lead-generation websites from domain specifications, with AI-powered content generation, design intelligence, competitor research, and visual QA. The factory is client-agnostic and prepared for Vercel preview-first deployment. A worked reference client lives under `examples/supplemental-insurance-pros/` (see `examples/README.md`).

## Verified Repo Facts

| Area | Value | Evidence |
|---|---|---|
| Runtime | Node.js 20+ | `REQUIREMENTS.md`, npm/Astro project |
| Package manager | npm | `package.json`, `package-lock.json` |
| Framework | Astro | `astro.config.mjs`, `package.json` |
| Build output | `dist/` | Astro static build convention and local validation bundle |
| Deployment target | Vercel | deployment scripts and docs |
| CRM direction | Configurable CRM provider (`CRM_PROVIDER`), phase 2 | env contract and verification scripts |
| LLM adapter | Direct DeepSeek (`deepseek-v4-pro`) | `src/services/llm.ts` |
| LLM provider contract | DeepSeek text/reasoning/vision; Gemini images only | `contracts/llm_router_integration.yaml` (v2.0.0) |

Unsupported values remain `Unknown` until the operator supplies them. Do not invent contact, license, disclaimer, analytics, CRM, or deployment values.

## Domain Spec — input contract (flat, canonical)

The pipeline consumes a **flat** `DomainSpec`, validated at stage 1 by
`src/pipeline/validateDomainSpec.ts`. This is the canonical build input — see
`fixtures/ci-test-spec.yaml` for a complete example and `src/pipeline/BuildContext.ts`
for the type. Required shape:

- `client_id: string`
- `business_name: string`
- `vertical: string`
- `geography: { states: string[]; primary_state: string }`
- `routes: Array<{ slug: string; title: string; components: string[] }>`
- `design: { status: 'resolved' | 'pending'; palette?: Record<string,string>; fonts?: Record<string,string> }`
- `seo_contract` — validated when present, and **required** when any route renders a
  `contact_form` component:
  - `site_url: string` — must normalize to an absolute `https://` URL (bare domains are
    normalized; `http://` and non-URL values are rejected at spec load)
  - `phone?: string` — dialable number with 7–15 digits (E.164 or national formats accepted);
    flows into `siteConfig.phone` and the `LocalBusiness.telephone` schema
  - `lead_form_action: string` — absolute `https://` form endpoint; **required whenever any
    route uses `contact_form`** so a missing endpoint fails at spec load (stage 1), never at
    site build. Test/demo endpoint IDs are additionally rejected by the placeholder scan gate.
  - `target_keywords?: string[]` — non-empty strings when present
- optional: `wom_flags`

Run with an explicit spec and compile request:
`npm run pipeline -- --spec=<path> --compile-request=<request>`, pointing at the client's normalized
spec and at its request under `semantic/sce-gdr-02/`. The site is realized only by the pinned semantic
compiler (ADR-0024): a build without a compile request is refused, and so is a COPY build
(`build_intent` absent) on a request that pins SEO-Bot content, which every request there does.
The rich, deeply-nested authoring format is **not** consumed directly — the loader detects it and
fails with an actionable message.

### Authoring flow (source → normalize → consume)
1. **Author** the rich spec (the client's `domain_spec.source.yaml`, e.g.
   `examples/supplemental-insurance-pros/domain_spec.source.yaml`) with business/market/compliance detail.
2. **Normalize**: `npm run normalize-spec` → generates the flat, pipeline-ready
   `domain_spec.normalized.yaml` (`scripts/normalize-spec.ts`). Never hand-edit the flat file.
3. **Consume**: the pipeline builds from the flat spec.

CI guards drift: `npm run normalize-spec:check` (run in `build-and-validate.yml`) fails if the
committed flat spec doesn't equal `normalize(<source spec>)` or isn't a valid `DomainSpec`.

### Generated-output quality gate (placeholder scan)

Every build runs a mandatory `placeholder-scan` stage between generation
(`content-generation`, `schema-generator`) and realization (`compiler-realization`). It scans all
LLM-generated copy and JSON-LD schemas against a typed pattern catalog
(`src/validation/placeholderPatterns.ts`): bracketed fill-ins like `[phone number]`,
unrendered template variables, lorem ipsum, TODO/TBD markers, RFC 2606 example domains,
test form endpoints, and empty structured-data values. Error-severity findings fail the
build with `PLACEHOLDER_CONTENT_DETECTED` and a full finding list (source, pattern,
excerpt); warning-severity findings (reserved 555-01xx numbers, "coming soon" stubs) are
logged without blocking.

## Quick Start

The factory itself is not an Astro app — it *generates* Astro sites into
`build/sites/<client>/` via the pipeline. There is no root `build`/`dev`/`preview`.

```bash
npm ci                                                # Install dependencies
npm run pipeline:plan                                 # Dry-run every stage — no keys, no files, no mutations
bash scripts/c11/install-semantic-compiler.sh         # Pinned compiler; export L9_SEMANTIC_COMPILER_ROOT
# Realize + Astro-build a site into build/sites/<client>
npm run pipeline:local-proof -- --spec=<domain-spec> --compile-request=<request>
```

Canonical operator commands are available through `make` (run `make help` for the full list):

```bash
make help                    # Show all available commands
make install                 # Install dependencies
make pipeline-plan           # Dry-run the factory pipeline
make pipeline-local-proof    # Materialize + build a site locally
make verify-all              # Run the full verification suite
make verify-visual-qa        # Run LLM vision-based layout QA
```

Developer shortcuts are available through `just` when installed:

```bash
just pipeline-plan
just verify
```

## Environment Setup

Copy the template and fill operator-specific values locally:

```bash
cp .env.example .env.local
```

Never commit `.env.local`. Required live-launch values include Vercel credentials, form endpoint, analytics provider/id, CRM credentials (for the configured `CRM_PROVIDER`), business contact values, professional license (if the client's vertical requires one), and approved disclaimer text.

## Validation

Run the full local verification suite:

```bash
npm run verify:all
```

Individual checks:

```bash
npm run verify:preflight
npm run verify:source
npm run verify:build
npm run verify:smoke
npm run verify:form
npm run verify:analytics
npm run verify:crm
npm run verify:seo
npm run verify:rollback
```

Validation must produce evidence. A script existing is not proof. A successful launch claim requires logs, URLs, receipts, or blocked checks labeled with exact missing values.

## Improvement Campaigns (learning plane)

A campaign — not a build — is the unit of work. Four everyday commands:

```bash
# Start a new campaign (or resume by id) and run until REVIEWABLE
npm run campaign -- --source=https://www.safehavenrr.com --until=reviewable
npm run campaign -- --campaign=<id> --until=reviewable

# Inspect a campaign's persisted state
npm run campaign:status -- --campaign=<id>

# Capture the operator decision once a campaign is REVIEWABLE
npm run campaign:review -- --campaign=<id> --decision=APPROVED
```

Optional flags: `--max-candidates=<n>`, `--max-no-progress=<n>`, `--watch` (progress
events only; never changes runtime semantics), `--campaign-root=<dir>` (defaults to
`.l9/campaigns`, gitignored). The runner maintains an immutable baseline, champion,
and challenger per campaign. It improves the site until no useful change or no budget is
left; the best version reaches the operator only when it passes the deterministic REVIEWABLE
gate, with `review-package.md` listing what a person has to decide. Terminal states: `REVIEWABLE`, `EXHAUSTED`, `BLOCKED`,
`NO_PROGRESS`, `FATAL`. Design contract: `docs/architecture/learning-plane.v1.design.md`.

## Deployment

Deployment runs through the pipeline and is Vercel preview-first. A preview deploy is the
Vercel stage of a full end-to-end run (`VERCEL_TARGET=preview`, the default):

```bash
npm run pipeline:end-to-end -- --spec=<domain-spec> --compile-request=<request>
```

Production deployment requires explicit operator authorization
(`WEBSITE_BOT_ALLOW_PRODUCTION=true`, `VERCEL_TARGET=production`).

See `DEPLOYMENT.md` for gates and `RUNBOOK.md` for the full pipeline-mode procedures.

## Launch Gate

Do not call the site launch-ready until all are true:

1. `npm ci` passes.
2. `npm run pipeline:local-proof` produces a passing build proof for the client site.
3. `npm run verify:all` passes or labels external checks as blocked with evidence.
4. Vercel preview URL is created and verified.
5. Form endpoint receives a synthetic lead.
6. The configured CRM provider receives a synthetic lead or CRM is formally deferred.
7. Analytics receives page-view and conversion events or analytics is formally deferred.
8. Rollback procedure is verified.
9. No unresolved blocker remains.

## File Map

- `src/`: factory pipeline (stages, evidence store, intelligence ports). Not the
  generated Astro site.
- `templates/sce-gdr-02/`: the Astro shell every site is compiled from.
- `astro_template/`: the retired assembler's scaffold. No build copies it; its font catalog and
  structural checks are still used.
- `build/sites/<client>/`: materialized per-client Astro source (gitignored).
- `scripts/`: verification and deployment automation.
- `validation/`: generated launch-env reports (per-run artifacts, gitignored). Historical
  per-client validation reports live with their client under
  `examples/<client>/validation/`.
- `docs/adr/`: numbered Architecture Decision Records — the canonical ADR directory.
- `docs/architecture/`: architecture and design notes that are not numbered ADRs.
- `docs/archive/`: historical source docs those ADRs were extracted from.
- `Makefile`: canonical CI/operator command surface.
- `justfile`: developer ergonomic wrappers.
- `.env.example`: environment variable contract without secrets.

## AI Agent Use

Read `AGENTS.md` before modifying the repository. Agents must preserve Astro/Vercel locks, avoid fake claims, avoid invented values, and validate before reporting readiness.

## Per-Client Launch Values

Each client supplies these before launch (they remain `Unknown` in the factory until provided). See `examples/supplemental-insurance-pros/` for a worked example.

- business phone
- business email
- business address
- professional license number/state/type (if the client's vertical requires displaying one)
- approved disclaimer text
- support/security contact
- license choice
- form endpoint
- Vercel org/project/token
- analytics provider/id
- CRM provider selection and credentials (endpoint/keys/account)

## Launch Configuration Closure

The remaining launch Unknowns are controlled through `.env.example`, `config/launch-env.required.yaml`, and `scripts/verify-launch-env.mjs`. No real-world values are invented in this repository.

Before public launch, provide required support, security, domain, form, Vercel, legal approval, licensing, analytics, and CRM values through `.env.local` or Vercel Project Settings.

Factory MVP (contacts + license + global Vercel team; form/CRM/domain/legal deferred):

```bash
npm run validate
```

Public / client production launch (fails closed until form delivery, domain, and legal gates are satisfied):

```bash
npm run verify:launch-env
```

`verify:launch-env` passes `--client-launch`. `DRAFT_LEGAL_DISCLAIMER.md` is draft only until `LEGAL_DISCLAIMER_APPROVED=true` and `LEGAL_DISCLAIMER_VERSION` are set.
