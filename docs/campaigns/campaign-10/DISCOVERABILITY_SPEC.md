# Campaign 10: Mandatory Universal Discoverability

**Status:** lane 1 (Website-Bot) in build. Lane 2 (SEO-Bot) follows as a separate lane.

## Obligation

Discoverability is a mandatory product acceptance obligation for every public production website Website-Bot publishes. It is not specific to any client. QAP (Concept D) is only a test fixture.

- **Where it is enforced:** in the trusted publishing layer, outside generated creative code. No design, renderer or deployment path may bypass it.
- **What it inspects:** the actual built and deployed artifacts, not whether source files exist.
- **After deployment:** SEO-Bot keeps verifying discoverability, integrates supported search-engine submission, and monitors search rankings and AI citations (lane 2).
- **Reuse:** reuse existing capabilities and build no parallel SEO architecture.

## Acceptance criteria (lane 1, Website-Bot)

Copied verbatim from the campaign brief.

- The Website-Bot publishing layer deterministically generates a `robots.txt` that permits crawling by default (`Allow: /`, names the absolute sitemap URL) and blocks no major search or AI crawler unless the site spec explicitly declares it.
- The publishing layer generates an XML sitemap that lists exactly the declared indexable canonical pages, as absolute URLs on the configured production origin. It lists no private, noindex, redirecting or preview-host URL.
- Every declared indexable page carries exactly one self-referencing, absolute canonical on the configured production origin.
- Every declared indexable page's no-JavaScript HTML contains its h1, its substantive body text and its navigation links.
- Structured data (JSON-LD) parses, includes at least Organization and WebSite, and states only facts present in the site spec.
- Indexing directives agree between HTML `meta robots` and the HTTP `X-Robots-Tag`, and no indexable page carries noindex in either.
- Every declared public page answers an anonymous request with 200: no login, password, SSO or crawler block.
- Private routes, protected resources and declared non-indexable pages keep their protection. They stay out of the sitemap and are noindexed or protected, and a test proves it.
- One validator runs the same checks against a built output directory and against a deployed base URL, and the publish path fails closed on any violation.
- Every publish path calls that validator, and a test fails if a path is added that bypasses it.
- Regression tests reject each of the following:
  - a missing robots.txt or sitemap;
  - a wrong domain in a canonical or the sitemap;
  - a blocked crawler (`Disallow: /` or a blocked AI bot);
  - an accidental noindex in meta or header;
  - an invalid canonical: relative, cross-origin, not self-referencing, or more than one;
  - an incomplete sitemap;
  - JavaScript-only content;
  - invalid or inconsistent JSON-LD;
  - a login wall on a public page.
- The pre-patch Concept D tree from the PR #399 evidence archive (`docs/campaigns/campaign-10/evidence-source.tar.gz`, `concepts/D/site`) fails the validator. The same tree with the PR #400 patch (`docs/evidence/campaign-10/20261204-production-launch/receipts/launch-patch.diff`) passes the canonical, robots and sitemap checks.
- One Website-Bot ADR records discoverability as a mandatory product acceptance obligation. Extend `docs/adr/ADR-0002-seo-bot-build-time-boundary.md` if it fits.
- The validator's check contract is a machine-readable artifact that SEO-Bot can consume without copying the logic, and its format is documented in the spec.

## Lane 2 (SEO-Bot, not this PR)

- (lane 2) SEO-Bot has a scheduled post-deploy discoverability verifier. It shares the Website-Bot check contract rather than copying it, and it detects a canonical origin that does not serve the page's content.
- (lane 2) SEO-Bot has a submission adapter interface, with an implementation for each mechanism that current official documentation confirms is supported (for example IndexNow and the Bing Webmaster and Google Search Console APIs). Each runs only when configured and credentialed. A deprecated mechanism (for example Google's sitemap ping) is documented as such and not implemented.
- (lane 2) SEO-Bot has rank and AI-citation monitoring that reuses its existing providers (`src/services/dataforseo.ts`) and spend bounds, tested against recorded fixtures.

## Design (lane 1)

| Part | Path | Role |
|---|---|---|
| Check contract | `contracts/discoverability_check_contract.json` | The governing criteria: every check id, what it requires, the crawler set and the thresholds. Independent of any site and of the validator's code. |
| Site spec | `src/discoverability/site-spec.ts` | What a site declares: production origin, pages (indexable, public non-indexable, private with an optional access mechanism), identity facts, explicitly blocked crawlers, host aliases. Derived from the DomainSpec for factory builds; a JSON file for any other site. |
| Generator | `src/discoverability/generate.ts` | Deterministic `robots.txt` and the sitemap page set from the site spec. `SiteAssemblerStage` writes the page set as data (`src/lib/sitemapPages.json`), which the constant `@astrojs/sitemap` filter in the generated Astro config reads; no site data is embedded in generated code. |
| Validator | `src/discoverability/validate.ts` | Observational. Runs every contract check against an artifact source and returns a report. It never writes to the candidate. |
| Sources | `src/discoverability/source.ts` | `directorySource(dist)` reads a built output directory; `urlSource(base)` makes anonymous HTTP requests with redirects not followed. The checks are identical for both. |
| Enforcement seam | `src/stages/DiscoverabilityGateStage.ts` | Mandatory in `publish-proof` and `end-to-end`. Runs on the built `dist/` after rendered validation and before the first stage that publishes or deploys. Any `FAIL` or `NOT_RUN` is `DISCOVERABILITY_FAILED`. |
| CLI | `scripts/discoverability.ts` | `verify --dist <dir>` or `verify --url <base>` with `--site-spec <json>`, for publish paths outside the pipeline (for example a static upload). Exit 1 on any violation. |

The checks inspect the built or served bytes: the HTML as delivered with no script executed, the HTTP status and headers, `robots.txt` and the sitemaps it names. The static parse is the no-JavaScript view. It needs no browser, so browser availability (blocker B2) cannot turn a check into a pass.

### Check contract format (`l9.discoverability-check-contract/v1`)

SEO-Bot consumes this file as data. It must not copy the logic or the thresholds.

```json
{
  "schema": "l9.discoverability-check-contract/v1",
  "version": "1.1.0",
  "owner": "Quantum-L9/Website-Bot",
  "crawlers": [{ "token": "Googlebot", "operator": "Google", "kind": "search" }],
  "jsonld": { "required_types": ["Organization", "WebSite"], "organization_types": ["Organization", "..."], "fact_properties": ["name", "url", "email", "telephone", "sameAs"] },
  "thresholds": { "min_body_text_chars": 200 },
  "checks": [
    {
      "id": "robots.present",
      "class": "robots",
      "scope": "site",
      "modes": ["directory", "url"],
      "requirement": "robots.txt answers 200 at the origin root.",
      "rejects": ["missing robots.txt"]
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `crawlers[].token` | RFC 9309 product token. Each one must be allowed `/` and every indexable page unless the site spec lists it in `blocked_crawlers`. |
| `checks[].id` | Stable identifier. A report row names it. A new check is a new id; a changed requirement is a contract version bump. |
| `checks[].scope` | `site` (evaluated once) or `page` (evaluated per declared page). |
| `checks[].modes` | Where the check is judged: `directory`, `url`, or `surveillance`. Up to 1.1.0 every check ran in both `directory` and `url`. Since 1.2.0, transport checks are `url` only, and two stateful transport checks are `surveillance` only (see "Contract 1.2.0" below). An empty or unknown mode is a contract error. |
| `checks[].requirement` | The criterion, in words. |
| `checks[].rejects` | The regression classes the check rejects. |

### Report format (`l9.discoverability-report/v1`)

`{ schema, contract_version, contract_sha256, mode, target, origin, status, summary, checks: [{ check_id, subject, status, detail }] }`. `status` is `PASS` only when every row is `PASS`, except out-of-mode `NOT_RUN` rows (contract 1.2.0, see "Out-of-mode report rule"). A row is `FAIL` (criterion violated) or `NOT_RUN` (could not be evaluated, for example an unreadable response). `NOT_RUN` never counts as success.

### Site spec format (`l9.discoverability-site-spec/v1`)

```json
{
  "schema": "l9.discoverability-site-spec/v1",
  "origin": "https://www.example.com",
  "pages": [
    { "path": "/", "indexable": true },
    { "path": "/thank-you/", "indexable": false },
    { "path": "/account/", "indexable": false, "protected": true, "access": "vercel-password" }
  ],
  "organization": { "name": "Example Co", "url": "https://www.example.com", "email": "hello@example.com" },
  "website": { "name": "Example Co", "url": "https://www.example.com" },
  "blocked_crawlers": [],
  "aliases": ["example.com"]
}
```

### Page classes (contract 1.1.0)

Indexing policy and access protection are separate. `noindex` controls indexing and never counts as access protection.

| Class | Site spec | Requirement | Checks |
|---|---|---|---|
| Indexable | `indexable: true` | 200, one self-referencing canonical, no noindex, crawlable content, JSON-LD, listed in the sitemap | `page.*`, `jsonld.*`, `sitemap.exact_indexable_set` |
| Public non-indexable | `indexable: false` | May answer 200. Carries noindex in meta robots or `X-Robots-Tag`, and is not in the sitemap | `page.public_200`, `page.no_login_wall`, `page.indexing_directives`, `noindex.respected` |
| Private | `protected: true`, optional `access` | Never 200 to an anonymous request, and not in the sitemap | `protected.access_denied`, `protected.not_listed` |

`protected.access_denied`:

- **URL mode:** the status is one of `protected_statuses` (401, 403, 404, 410), or a redirect whose target is not the page itself. A 200 fails, with or without noindex.
- **Built-directory mode:** the route must not be in the artifact. A route that is in the artifact fails, unless the site spec names the access mechanism that enforces it at serve time (`access`). For such a route the check is `NOT_RUN`, which fails the gate, and URL mode against the deployment is the proof.

Contract 1.1.0 replaces 1.0.0's `protected.kept` with `protected.access_denied` and `protected.not_listed`, and adds `noindex.respected`. It also moves the "non-indexable page carries noindex" rule out of `page.indexing_directives`.

### Robots directives in meta

`noindex` counts in `<meta name="robots">` and in a crawler-specific meta tag for any contract crawler (`googlebot`, `bingbot`, …). A crawler-specific noindex on an indexable page fails `page.indexing_directives`.

### URL mode network policy

URL mode takes an operator-supplied base URL, so every outbound request passes the ingestion SSRF policy, `src/ingestion/UrlPolicy.ts` (`assertUrlAllowed`, `isForbiddenAddress`). There is no second guard.

- **https only.** The one exception is loopback in tests, through the explicit `allowLoopbackForTests` flag.
- **Host:** the host must be the base URL's host, the site's origin host, or a declared `aliases` entry.
- **DNS:** the host's DNS answers are resolved, and any forbidden address (private, loopback, link-local or metadata) refuses the request. IPv6 literals and answers are parsed in full: all of `fe80::/10`, `fc00::/7`, loopback, and IPv4-mapped forbidden addresses in dotted or hex form are refused.
- **Redirects:** only `robots.txt` and sitemap requests follow redirects. They follow by hand, at most 5 hops, and the guard runs again on every hop. A page's own redirect is observed, never followed.
- **Refusal:** a refused request is `NOT_RUN`, so the report fails closed.

### Out-of-band deploys

The factory gate covers every pipeline publish path. A deploy outside the pipeline (for example a direct Vercel upload, the way Concept D reached production) bypasses that stage.

Any out-of-band deploy must therefore run the validator CLI in URL mode against the deployment, and pass, before a production alias or domain is assigned to it:

```bash
npx tsx scripts/discoverability.ts verify \
  --url https://<deployment-host> \
  --site-spec <path/to/site-spec.json> \
  --report <path/to/discoverability-report.json>
```

- `--site-spec` and `--report` must be inside the working directory.
- The command exits 0 only when every check passes. 1 means a violation or `NOT_RUN`, including a request the network policy refused; 2 means a usage error, such as a path outside the working directory.
- The deployment host differs from the production origin. Declare it in the site spec's `aliases` when a robots or sitemap redirect goes through it.
- A preview deployment that Vercel serves with `X-Robots-Tag: noindex` fails `page.indexing_directives`. That is correct: verify the deployment that will receive the production alias, with its production headers.

`origin` must be `https://`; an http origin is refused (a public production site is served over HTTPS). A page path is the page's canonical path. Factory builds use the Astro `directory` format, so a route `/contact` is the canonical path `/contact/`.

### Decisions

- **One seam, before publication.** The factory publishes source and Vercel builds it, so the seam judges the local build of the exact source that is published. It is placed before `pre-deploy-blind-judge`, the first stage that leaves the process. Production verification of the deployed URL is SEO-Bot's scheduled verifier (lane 2), which consumes this contract. The same validator runs against a URL through the CLI.
- **Bypass test.** `tests/unit/discoverability-seam.test.ts` fails when any stage with `externalMutation: true` after `site-build` is not preceded by the gate in any publishing mode, and when any source file under `src/` or `scripts/` contains a publication primitive (a Vercel deployment or deploy-hook call, or a GitHub git-data write) without being on the reviewed list in that test.
- **JSON-LD facts.** "States only facts present in the site spec" is checked for the identity and contact properties listed in `jsonld.fact_properties`, on every node of an Organization type or WebSite type. Other properties are not judged by this contract.
- **Generators emit WebSite.** Both schema authorities emit a `WebSite` node, because the obligation requires one.

## Contract 1.2.0: transport and the mode field (Campaign 10 P-1)

Contract 1.2.0 is additive. It adds a `transport` block (`redirect_statuses` [301, 308], `max_https_redirect_hops` 2, `certificate_expiry_warn_days` 21, `certificate_expiry_critical_days` 7) and seven `transport` checks. Their ids are SEO-Bot's (#213, `TRANSPORT_CHECK_IDS`), so both repositories use one name per check.

| Check | Modes | Judged by |
|---|---|---|
| `transport.certificate_valid` | `url` | The origin host and every declared alias present a trusted certificate, issued to that host, within its validity period |
| `transport.https_enforced` | `url` | `http://<host>/` for the origin and each alias reaches `https://<origin host>/` by 301/308 only, with no loop, in at most 2 hops |
| `transport.canonical_host_redirect` | `url` | The apex/www counterpart (SEO-Bot's `apexWwwTwin` rule) redirects by 301/308 to the canonical origin |
| `transport.no_mixed_content` | `url` | No public page loads an `http:` subresource: any `src`, stylesheet or icon links, `srcset` and `imagesrcset`, inline CSS `url()` |
| `transport.hsts` | `url` | Record-only: the Strict-Transport-Security value, or its absence, is recorded. Absence is informational in 1.2.0 |
| `transport.certificate_expiry` | `surveillance` | SEO-Bot's recurring monitor only: the warning window at 21 days, critical at 7 |
| `transport.certificate_changed` | `surveillance` | SEO-Bot's recurring monitor only: a certificate or issuer change since the last run, informational |

### Out-of-mode report rule

- A check whose `modes` exclude the run's source is reported `NOT_RUN` with `out_of_mode: true` and a `reason`, and it does not decide `status`:
  - `not_applicable_offline` for a `url` check in a built-directory run (the factory gate in local-proof, publish-proof and end-to-end);
  - `surveillance_only` for a `surveillance` check in any Website-Bot run.

  `summary.not_run_out_of_mode` counts them.
- Every other `NOT_RUN` still fails, as before.
- A URL-mode run (against the deployed preview in publish-proof and end-to-end) must PASS every non-surveillance transport check, or the gate fails. A URL-mode source without a transport probe reports them `NOT_RUN` and does not pass.
- Production acceptance always means a URL-mode run against the production host itself.

## Contract 1.3.0: HSTS is required (Campaign 15 L1)

Contract 1.3.0 changes one check. `transport.hsts` (URL mode only) now fails when the origin root's https response has no `Strict-Transport-Security` header, has one without `max-age`, or has a `max-age` below 31536000 seconds (one year). A compliant header passes. The row is no longer `informational`. Every other check is unchanged.

Every compiled site ships `Strict-Transport-Security: max-age=63072000` in its `vercel.json`. The value comes from `SECURITY_RESPONSE_HEADERS` in `src/build-sandbox/shell-policy.ts`, and `hostingHeaderFindings` in `src/build-sandbox/postvalidate.ts` refuses a build without it. SEO-Bot's surveillance still pins its 1.2.0 fixture (`tests/fixtures/discoverability/discoverability_check_contract.1.2.0.json`). Its adoption of 1.3.0 is a separate SEO-Bot change.
