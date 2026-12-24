# Deployment

## Target

Deployment target is Vercel. Deployment must be preview-first. Production deployment requires explicit operator authorization.

## Prerequisites

1. Node.js 18+ installed.
2. npm 9+ installed.
3. Dependencies installed: `npm ci`.

## Required Environment Variables

See `.env.example` for the canonical variable list. See `config/launch-env.required.yaml`
for the fail-closed launch contract (Vercel: `VERCEL_TOKEN` + `VERCEL_TEAM_ID` globally;
per-client `CLIENT_VERCEL_PROJECT_ID` / deploy hook — not legacy `VERCEL_ORG_ID` /
`VERCEL_PROJECT_ID`).

### LLM Intelligence (required for generation and visual QA)

| Variable | Purpose |
|----------|---------|
| `DEEPSEEK_API_KEY` | DeepSeek API key — direct text, reasoning and vision calls (ADR-0020) |
| `CLIENT_ID` | Unique client identifier for usage attribution |
| `LLM_BUILD_BUDGET_USD` | Per-build LLM allowance in USD, reserved before every dispatch (default: 10) |
| `LLM_MAX_REQUESTS_PER_BUILD` | Maximum DeepSeek requests per build (default: 200) |
| `SITE_URL` | Live site URL for visual QA and SEO verification |

### Vercel Deployment (required for deploy)

Single per-client identity model. The deploy runtime
(`src/stages/VercelDeployStage.ts`, `CompilerRealizationStage.ts`) reads only the global
`VERCEL_TOKEN` + `VERCEL_TEAM_ID`; project identity is per-client. The legacy shared
`VERCEL_ORG_ID`/`VERCEL_PROJECT_ID` are not consumed and have been retired.

| Variable | Scope | Purpose |
|----------|-------|---------|
| `VERCEL_TOKEN` | global (secret) | Vercel deployment token |
| `VERCEL_TEAM_ID` | global (identifier) | team-scoped deploys |
| `CLIENT_VERCEL_PROJECT_ID` | per-client | project identity (or embed `deploy.vercel_project_id` in the DomainSpec) |
| `CLIENT_VERCEL_DEPLOY_HOOK` | per-client (secret) | deploy-hook trigger (not recommended: see [No deployment on push](#no-deployment-on-push)); needs the token and the project id too |

### Site Runtime (required for launch)

Names match the fail-closed launch contract in `config/launch-env.required.yaml`
(validated by `scripts/verify-launch-env.mjs`). Values marked **secret** are
server-side only and must never be exposed to browser code.

| Variable | Purpose |
|----------|---------|
| `FORM_PROVIDER` | Lead-form provider (e.g. webhook, formspree, custom, crm_proxy) |
| `FORM_ENDPOINT_URL` | Server-side/trusted endpoint that receives lead submissions |
| `FORM_WEBHOOK_SECRET` | **secret** — form webhook validation |
| `LEAD_NOTIFICATION_EMAIL` | Lead notification recipient (if email routing is used) |
| `ANALYTICS_PROVIDER` | Approved analytics provider |
| `ANALYTICS_MEASUREMENT_ID` | Provider measurement/site id |
| `CRM_PROVIDER` | CRM provider selector (e.g. `acculynx`, `hubspot`, `salesforce`, `none`) |
| `CRM_API_TOKEN` | **secret** — CRM API token for the configured provider (phase 2) |
| `CRM_CLIENT_SECRET` | **secret** — CRM client secret for the configured provider (phase 2) |

## Deployment Preconditions

Before any preview deployment (the pinned semantic compiler realizes every site; `<request>` is the
client's compile request under `semantic/sce-gdr-02/`):

```bash
npm ci
bash scripts/c11/install-semantic-compiler.sh   # then export L9_SEMANTIC_COMPILER_ROOT
npm run pipeline:local-proof -- --spec=<domain-spec> --compile-request=<request>
npm run verify:all
```

If external checks are blocked because credentials are missing, the report must state the exact missing values.

## Preview Deployment Flow

A preview deploy is the Vercel stage of a full end-to-end run (`VERCEL_TARGET=preview`, the default):

```bash
npm ci
npm run verify:all
VERCEL_TARGET=preview npm run pipeline:end-to-end -- --spec=<domain-spec> --compile-request=<request>
```

After Vercel returns a preview URL:

```bash
VERIFY_BASE_URL=https://preview-url.example npm run verify:all
```

Save deployment logs and verification evidence before production promotion.

## Visual QA (Optional Pre-Production)

After preview deployment, run visual QA to validate layout across viewports:

```bash
SITE_URL=https://preview-url.example npm run verify:visual-qa
```

This captures screenshots at desktop, tablet, and mobile viewports and validates layout via LLM vision. Results are written to `validation/visual_qa_report.json`.

## Judge Enforcement

`WEBSITE_BOT_JUDGE_ENFORCEMENT` decides what an LLM judge's verdict (the
pre-deploy blind judge and visual QA) does to a run (ADR-0021):

| Value | Effect |
|---|---|
| `advisory` (default) | each judge runs and records its verdict and report; no verdict stops local-proof, publish-proof or a preview deployment |
| `blocking` | a non-passing verdict stops the run before publication; required for production |

`WEBSITE_BOT_BLIND_JUDGE_WAIVER=<reason>` is a deprecated alias that maps to
`advisory` and records the reason; setting it together with
`WEBSITE_BOT_JUDGE_ENFORCEMENT` is a configuration error. Deterministic checks
(rendered-site validation, the site-quality checker) are not judges and always
gate the build.

## Production Deployment Flow

Only after preview verification passes and the operator explicitly authorizes production:

```bash
npm run verify:launch-env
WEBSITE_BOT_ALLOW_PRODUCTION=true WEBSITE_BOT_JUDGE_ENFORCEMENT=blocking VERCEL_TARGET=production npm run pipeline:end-to-end -- --spec=<domain-spec> --compile-request=<request>
```

`VercelDeployStage` refuses a production deployment unless enforcement is
`blocking` and the build has a passing blind-judge verdict and a passing
visual-QA verdict.

After production deploy:

```bash
VERIFY_BASE_URL=https://production-domain.example npm run verify:all
```

## Fail-Closed Launch Environment Gate

Production deployment must not proceed until:

```bash
npm run verify:launch-env
```

The command hydrates via `scripts/lib/hydrate-secrets.mjs` when Infisical bootstrap
(`INFISICAL_*`) is present (same contract as `scripts/run-pipeline.ts`), then applies the
existing fail-closed launch/legal checks. It writes `validation/launch_env_report.json`
(including `source_mode` / `bootstrap_present` only — never secret values) and exits
nonzero while required vars are missing or approval gates remain unresolved. Secrets must
be set in Vercel, Infisical, or a secure local secret store. Do not commit `.env.local`.

## Triggered-Deploy Credential Preflight

`verify:launch-env` covers the launch/legal contract. The build+deploy pipeline additionally
reads execution credentials at runtime; a triggered deploy must have these present or it fails.
The deploy workflows (`build-site.yml`, `deploy-to-vercel.yml`) take a spec path and, when the client
has more than one, a compile request; a client without a compile request is refused. They run this preflight before the
pipeline so a missing credential fails fast with a readable message:

```bash
npm run verify:deploy-secrets       # production: FAIL_CLOSED on missing required creds
npm run verify:deploy-secrets --ci  # CI: warnings only, exit 0
```

It hydrates through the same shared helper when Infisical bootstrap is present, then applies
existing presence checks. It writes `validation/deploy_secrets_report.json` (with the same
minimal `source_mode` / `bootstrap_present` fields). Infisical connectivity alone is not a PASS.

SEO-Bot registration is the `handoff-emitter` stage of the same end-to-end run
(`--auto-register-seo-bot`, with `SEO_BOT_URL` / `SEO_BOT_API_KEY`). There is no
separate handoff workflow: the former `emit-handoff.yml` re-ran the pipeline on
a fresh runner with no build evidence and skipped stages that end-to-end mode
makes mandatory, so it could not build a plan, and it is retired.

### Required in GitHub for a triggered deploy

Repo (or org, scoped to this repo) → **Settings → Secrets and variables → Actions**.

**Secrets**

| Secret | Consumed by | Purpose |
|---|---|---|
| `DEEPSEEK_API_KEY` | `src/services/llm.ts` | content/design/schema/vision generation via direct DeepSeek (required; ADR-0020) |
| `VERCEL_TOKEN` | `VercelDeployStage` | Vercel deploy + correlation (required) |
| `GITHUB_SITE_TOKEN` | `ClientSourcePublishStage` (`env://GITHUB_SITE_TOKEN`) | push generated source to the client repo (required) |
| `CLIENT_VERCEL_DEPLOY_HOOK` | `CompilerRealizationStage` | deploy-hook trigger (or use API mode via project id) |
| `POSTHOG_KEY` / `PUBLIC_POSTHOG_KEY` | `PostHogSnippetStage` | analytics snippet (`PUBLIC_POSTHOG_KEY` preferred); required when `VERCEL_TARGET=production`, a warning otherwise (`scripts/check-analytics.ts`) |
| `DATAFORSEO_LOGIN` / `DATAFORSEO_PASSWORD` | SEO baseline | keyword data (optional) |
| `SEO_BOT_URL` / `SEO_BOT_API_KEY` | SEO-Bot build intelligence and SEO handoff | required for `REDESIGN_IMPROVE` builds (SEO-Bot research runs before any paid stage; preflight fails without them); also used by `--auto-register-seo-bot` |

**Variables** (identifiers, not secrets)

| Variable | Purpose |
|---|---|
| `VERCEL_TEAM_ID` | team-scoped Vercel deploys (required) |
| `CLIENT_VERCEL_PROJECT_ID` | per-client project identity (or embed `deploy.vercel_project_id` in the DomainSpec) |
| `PUBLIC_POSTHOG_PROJECT_ID` | the number of the PostHog project the site's key belongs to (Project settings). The handoff names it, so SEO-Bot reads visits from the right project. Optional; digits only, anything else is refused before the build starts. It is sent only when a PostHog key is configured too |

`GITHUB_REPO_ID` is supplied automatically by the workflow (`github.event.repository.id`).

> Org secrets are only visible to a triggered run when the org secret's **Repository access**
> policy includes this repository. Confirm under Org → Settings → Secrets and variables → Actions.

## What analytics collects and stores

With a PostHog key configured, every page loads posthog-js. `PostHogSnippetStage` fixes the options in
the emitted `/l9-shell/analytics.js`; the PostHog project settings cannot switch more on.

- **Sent:** one `$pageview` per page load, and the events `cta_clicked` (links and buttons marked as
  calls to action, `tel:` and `mailto:` links; the visible label), `lead_form_submitted` (the form's id)
  and `scroll_depth` (a percentage), each with the page path. The first two are also sent under their
  legacy names, `cta_click` and `form_submit`.
- **Sent with every event by posthog-js itself:** the page URL and the referrer without query string or
  fragment, except `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` and `utm_id`
  (a value holding `@` is dropped);
  browser, operating system and screen size; and a random device and session id. PostHog also sees the
  visitor's IP address, as any host does.
- **Not collected:** other query parameters, advertising click ids, search keywords, form field values, autocaptured clicks, pageleave, session recordings, surveys.
- **Stored on the visitor's device** (posthog-js defaults, no consent asked):
  - cookie `ph_<project key>_posthog`, 365 days, on the registrable domain: device, visitor and session
    ids, and the first referrer and landing URL (with its query string, which stays on the device); current releases may add `ph_<project key>_posthog_cpm`;
  - `localStorage` entry `ph_<project key>_posthog`: the same and the library's other state;
  - `sessionStorage` entries `ph_<project key>_window_id` and `ph_<project key>_primary_window_exists`.

Options posthog-js offers, none of which is set (an operator decision, made in `PostHogSnippetStage`):

- `respect_dnt: true` sends nothing for a visitor whose browser sends Do Not Track or Global Privacy
  Control.
- `cookieless_mode: 'always'` stores nothing in cookies, `localStorage` or `sessionStorage`; PostHog
  derives a visitor hash on its servers. It must also be enabled in the PostHog project settings, or
  PostHog discards every event.
- `persistence: 'memory'` keeps the ids for one page view, so each page counts as a new visitor.

## Improvement loop

SEO-Bot proposes changes and measures them. Website-Bot changes the site. Between them stand your
decisions: a proposal is text to read, and nothing applies it. The site changes only through its
specification.

1. **Accept** a proposal on SEO-Bot's approvals page ("Accept for the next release").
2. **Import** what waits, then the ones this release will answer (needs `SEO_BOT_URL` and `SEO_BOT_API_KEY`):

   ```bash
   npm run improvements:import -- --client=<client_id> --list
   npm run improvements:import -- --client=<client_id> --ids=<id>,<id>
   ```

   The second command writes `semantic/improvements/<client>/<digest>.json`. It refuses an id that is
   not waiting, an altered proposal, another client's, proposals for more than one site, and an SEO-Bot
   on another contract version. When anything is wrong, or SEO-Bot is offline, it exits non-zero and
   writes nothing.
3. **Edit the site specification** so that it does what you accepted, and recompile as usual.
4. **Open one pull request** with that change and the imported file, so the reviewer sees the proposal
   next to the change.
5. **Build** with the file, to production. Without `VERCEL_TARGET=production` the same command deploys a
   preview, and a preview measures nothing:

   ```bash
   VERCEL_TARGET=production WEBSITE_BOT_ALLOW_PRODUCTION=true WEBSITE_BOT_JUDGE_ENFORCEMENT=blocking \
     npm run pipeline:end-to-end -- --spec=<domain-spec> --compile-request=<request> \
     --improvements=semantic/improvements/<client>/<digest>.json --auto-register-seo-bot
   ```

   The deploy stage refuses production unless all three are set as above and this build has a passing
   blind-judge verdict (a client with no old site to compare with is excused) and a passing visual-QA
   verdict (ADR-0021). A PostHog key is required too. The release is accepted only when the
   site's own domain is assigned to the deployment and answers without `noindex`
   ([Deployment probe](#deployment-probe-campaign-15-l2)). The build workflows do not set these three
   variables: put them in Infisical for the build.

   The build workflows take the file's path in their optional `improvements` input. The file is checked
   before anything is paid for: its digests, the client, the contract version, that it was listed at
   most 30 days ago (import it again if not; there is no override), and that its site is the
   specification's `seo_contract.site_url`. The build keeps its own copy, and a resume uses that one.
6. **Read the outcomes** at the end of the run, or in `seo-bot-improvements.json` in the evidence
   directory. `stamped` means SEO-Bot measures the proposal from this release.

| Outcome | What to do |
|---|---|
| `stamped`, `already_stamped` | Nothing. `no_baseline`: this was the first production release SEO-Bot saw, so it could not check that the page changed. `operator_declared`: the change is not one it can see in the page, so it takes your word |
| `page_unchanged` | The page is the same as in the last production release. Check that the specification change reached it |
| `changed_since_import`, `not_approved` | Look at the proposal in SEO-Bot, then import it again |
| `released_elsewhere` | An earlier release already claimed it |
| `accepted_after_release` | You accepted it after this release went live. Release again |
| `unknown` | SEO-Bot has no such proposal for this site. A warning above the outcomes says so when the site was released under another address than the proposals name |
| `not_production` | Not sent by this version: see below |

A refused proposal never fails the release. The site is live either way.

- **Only a production release is measured.** The handoff names proposals only when Vercel itself reports
  the deployment's target as `production`. For a preview, or when the evidence for the release is
  incomplete, it names none, and the run says why.
- **What was not sent is said so.** The closing lines name the reason when SEO-Bot has no outcome for a
  proposal: registration not asked for, SEO-Bot not reachable, refused, or no usable answer. The resume
  command a failed run prints repeats the flags the build's own record does not hold.
- **No answer is not success.** If SEO-Bot answers without a word about the proposals, it is an older
  version, or two handoffs were sealed in the same instant. Registration is recorded as pending
  (`improvements_unanswered`). Resume the build once SEO-Bot is current: it sends the same handoff.
- **How SEO-Bot sees that a page changed:**
  [`docs/architecture/route-content-digest.v1.md`](docs/architecture/route-content-digest.v1.md).

**Deploying the two bots.** Both must run the same contract version, so start no redesign build until
both are deployed.

1. Merge both pull requests, and let running redesign builds finish.
2. Deploy SEO-Bot, then Website-Bot straight after. SEO-Bot goes first: an older one would ignore the
   proposals a handoff names. In between, redesign builds are refused; other builds work.
3. Run `npm run website:preflight -- --spec=<domain-spec>` for a `REDESIGN_IMPROVE` site: it fails while
   the versions differ.
4. Accept one small proposal, release it, and check that it says `stamped`.

**A site SEO-Bot knows under another address.** SEO-Bot files a site under the address the handoff
names. That is the site's own address (`seo_contract.site_url`, or its `www.` twin) only when Vercel
assigned the deployment to it and it was seen serving this build's home page. A domain whose DNS still
points at the old site does not count. Otherwise the handoff names the first other address Vercel lists,
or the deployment's own URL. The reason is in the log and in the deployment evidence
(`deployment_url_reason`).

A production deployment is READY before visitors get it, so the deploy stage waits for its domain: until the
domain serves this build, or until Vercel reports it promoted (`readySubstate: PROMOTED`) and one more
interval has passed. While Vercel reports it as `STAGED`, the domain never counts as serving it, even with
the same home page. The wait has one limit, `VERCEL_MAX_POLLS` x `VERCEL_POLL_INTERVAL_MS` (60 x 10 s, 10
minutes, by default), on top of the wait for READY. What was compared is in the deployment evidence
(`probe.siteAddress`). A preview, or a domain Vercel does not list, is
not waited for. After the limit the release stays unqualified and the reason says what was waited for:
promote the deployment in Vercel, then resume. Until the build's handoff is sealed, a resume records the
address that serves the site then. A sealed handoff keeps the address it names and is sent again unchanged.

A site may therefore start under a provisional `*.vercel.app` address. On its first production release
under the real domain, SEO-Bot moves the client to that domain itself, when the client and the repository
are the same. There is nothing to do. Only where an earlier version already registered the site twice
must you set the row of the `*.vercel.app` address to inactive in SEO-Bot's database (`clients.active`).
Otherwise both are monitored, and both use the paid providers.

To roll back, take back Website-Bot first, then SEO-Bot. Releases already recorded stay, and do no harm.

## Files a client keeps in its repository

Publication refuses, by name, any file Website-Bot did not generate that would be built or served. Site
ownership files are kept, and listed in the publication log:

- `public/google<16 hex>.html`, holding exactly `google-site-verification: <its own file name>`;
- `public/<key>.txt` for IndexNow, holding exactly the key;
- one level of extensionless, `.txt` and `.json` files under `public/.well-known/`.

`BingSiteAuth.xml` is refused: Microsoft publishes no format to check it against. Verify Bing by DNS
record, or by importing the site from Google Search Console.

## Changing the analytics key of a build in progress

The key and host are part of the built site. Changing them after the site was built and resuming that
build stops at publication with `BUILD_PROOF_STALE`, because the source is no longer the one that was
built and judged. Start a new build (run the pipeline without `--resume`), or restore the earlier values
and resume.

## Rollback

Rollback depends on Vercel deployment history. At minimum, record:

- previous deployment URL or Vercel deployment ID
- rollback method used
- operator approval if production
- post-rollback smoke-test result

## Do Not

- Do not deploy production before preview passes.
- Do not commit `.env.local`.
- Do not hardcode API keys or Vercel tokens.
- Do not call deployment successful without URL and verification evidence.
- Do not treat local build success as deployment proof.
- LLM calls go directly to DeepSeek (`src/services/llm.ts`, ADR-0020); there is no router build or runtime step.

## No deployment on push

Every compiled site's `vercel.json` sets `"git": { "deploymentEnabled": false }`, which turns off [automatic deployments for all branches](https://vercel.com/docs/project-configuration/git-configuration#turning-off-all-automatic-deployments). Publishing the client repository therefore deploys nothing: a deployment exists only when `VercelDeployStage` asks for one after the gates, with `POST /v13/deployments`. That setting governs deployments triggered by commits; a deployment created through the API is not one.

Vercel does not say whether deploy hooks keep working under this setting. It says they do not under the older `github.enabled: false`, which this setting replaces ([deploy hooks](https://vercel.com/docs/deploy-hooks#triggering-a-deploy-hook)). Use API mode (`VERCEL_TOKEN`, the project id and `deploy.github_repo_id`) until a hook has been seen to deploy such a site. `VercelDeployStage` uses a configured hook even when a project id is set, so remove the hook to use the API.

What a build with a hook does (`src/pipeline/deployHook.ts`, checked by the preflight and again when the pipeline starts, before anything is paid for):

- a hook without a project id is refused, because the deployment it triggers could never be identified;
- a hook with a project id gets a warning and goes on. When no deployment of the published commit appears, the stage fails with `DEPLOYMENT_CORRELATION_FAILED`.

SEO-Bot's own maintenance hook (`deploy.seo_bot_vercel_deploy_hook_ref`, passed on in the handoff) carries the same doubt: a hook that Vercel ignores leaves a maintenance commit undeployed. Website-Bot does not call it and cannot check it.

## Redirects for a redesign

A redesign replaces a live site, so every address the old site served must be kept, redirected or retired. `CompilerRealizationStage` compares the crawled old site (`SourceSiteManifest`) with the new routes and stops a `REDESIGN_IMPROVE` build, before it compiles or publishes anything, when an address is unaccounted for. The error names the addresses. The whole list is in `redirect-proposal.json` in the run's evidence directory. A COPY build, and a build with no source site, has no such obligation.

1. Read the proposal. Each unresolved address may carry a `suggested_destination`; it is a guess from shared words, never applied.
2. Edit the client's map, `semantic/sce-gdr-02/<client>.redirects.json`: add each address to `redirects` (with its new route) or to `retired` (with a reason), and fill in `approval` (`approved_by`, `approved_at`). A map that decides anything without an approval is refused.
3. Render and pin it:

```bash
npx tsx scripts/redirect-map.ts --render semantic/sce-gdr-02/<client>.redirects.json \
  --spec semantic/<client>.semantic-spec.yaml
L9_SEMANTIC_COMPILER_ROOT=<checkout> npx tsx scripts/c11/recompile.ts semantic/sce-gdr-02/<client>.<version>.compile-request.yaml
```

To prepare the map before a build, run `scripts/redirect-map.ts --propose <source-site-manifest.json> --spec <envelope> --out <file>`.

Rules the map must follow:

- One entry is one address. A trailing slash is not a different address: both forms are written, because Vercel matches `source` exactly when `trailingSlash` is unset. Tracking parameters (`utm_*`, `gclid` and similar) are ignored.
- A page told apart only by its query (`/?p=12`) needs its own entry, written as a `has` condition. A query variant that showed the same title as its plain page follows that page.
- Refused: a destination off the site, a destination that is not an indexable route, a chain, a loop, an address the new site has a page at, a pattern character, `/.well-known`, and more than 2,048 rules.
- When the old site is on another host than the new one, this project cannot serve its addresses. State what does in `old_host`.

**An incomplete crawl is reported, never hidden.** `crawl.status` is `incomplete` when the crawl reached its page cap or time budget, met pages at its depth limit, failed to fetch a page, or saw navigation links it never fetched (`seen_not_crawled`). The build then goes on with a warning, because only the addresses it knows can be checked. Raise `assets.sourceSite.maxPages` and `maxDepth`, or add the missing addresses by hand. The crawl does not record a page's robots directive, so a page the old site kept out of search is listed too; retire it.

## Deployment probe (Campaign 15 L2)

A qualification or preview deployment goes through `VercelDeployStage`, which deploys only by Git commit, through the API's `gitSource` or a deploy hook. A static upload of `dist/` is not a qualification route. It serves the right bytes but not the `vercel.json` headers, which is what happened to the Campaign 14 previews.

After the deployment reaches READY, `src/validation/deployment-probe.ts` sends GET requests to the deployment's own URL, not to an alias, because an alias can redirect. It requires every header the project's `vercel.json` declares, with its exact value, on a path each rule's `source` matches. It also requires every file of the built `dist/` to be served with byte-identical content.

- A mismatch fails the stage with `DEPLOYMENT_PROBE_FAILED`, and no deployment evidence is written.
- A deployment the probe cannot read is recorded as `NOT_RUN`, with its reason, in `probe` of the deployment evidence, and is not a qualification. That covers a protected deployment (HTTP 401 or 403, or a redirect to the Vercel login) and a request that still fails, times out or answers 429 or 5xx after three attempts.
- To probe a protected deployment, set `VERCEL_AUTOMATION_BYPASS_SECRET` (Vercel Protection Bypass for Automation) and resume the build. The secret is sent as `x-vercel-protection-bypass`. A resume probes the existing deployment again whenever its recorded probe is absent or `NOT_RUN`, and creates no new deployment. When the result changes, the release receipt and the stages after it run again.

The probe also checks three things a visitor or a search engine meets:

- **Search visibility.** A preview must serve `X-Robots-Tag: noindex`, and production must not. Vercel adds that header to every deployment requested at its unique URL, a production one included ([response headers](https://vercel.com/docs/headers/response-headers#x-robots-tag)), so production is read on the site's own domain (`seo_contract.site_url`), without the bypass secret. When the deployment is not assigned to that domain, or the domain does not answer 200, the check is `NOT_RUN` and so is the probe. A domain that does not serve this build, for example because its DNS still names the old site, is recorded as `NOT_RUN`: the old site's headers say nothing about the new one. Resume the build once the domain serves it.
- **Redirects.** Every `vercel.json` redirect must answer 308 with its exact destination.
- **Unknown paths.** When the build has a `404.html`, a path the site does not have must answer 404 with that page.

The full report is written to `.l9/deployment-probe.json` beside `.l9/deployment-evidence.json`.
