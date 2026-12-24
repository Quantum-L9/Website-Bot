<!-- L9_META: layer=architecture, role=analytics_origin_adr, status=accepted, version=1.1.0 -->
# ADR-0026: A PostHog Cloud Site May Load From the Region's Assets Origin

## Status
**Accepted** (2026-12-23, operator). Amends the CSP bullet of
[ADR-0023](ADR-0023-generated-presentation-in-trusted-shell.md) §1 and operator decision OD-4 on
one point: how many analytics origins a site declares. Everything else in ADR-0023 stands.

## Date
2026-12-23

## Context
ADR-0023 §1 allows "`script-src 'self'` plus the shell-declared analytics origin (OD-4),
`connect-src 'self'` plus that origin", and OD-4 names PostHog as the single declared origin.

PostHog Cloud uses two origins per region. Events go to the ingestion host
(`https://us.i.posthog.com`). PostHog's Content-Security-Policy guidance lists a second one,
`https://us-assets.i.posthog.com`, for its script and configuration. With one origin admitted, the
script PostHog documents for that second host is refused by the site's own policy.
Source: PostHog documentation, `contents/docs/advanced/content-security-policy.md`, "Domains used by
PostHog clients", read 2026-12-23: the assets host "requires both `script-src` and `connect-src`".

## Decision
1. When the configured PostHog host is exactly a PostHog Cloud ingestion origin, the shell also
   admits that region's assets origin in `script-src` and `connect-src`:

   | Configured host | Also admitted |
   |---|---|
   | `https://us.i.posthog.com` | `https://us-assets.i.posthog.com` |
   | `https://eu.i.posthog.com` | `https://eu-assets.i.posthog.com` |

2. Any other host, self-hosted or proxied, admits itself only.
3. The pairs are a fixed table in `src/build-sandbox/shell-policy.ts`. No wildcard is used, and
   nothing in a site spec, in content or in a generated body can add an origin.
4. A site without analytics declares no analytics origin.

## Consequences
- Analytics can load on PostHog Cloud without `'unsafe-inline'`, a nonce, a hash or a wildcard.
- The response header, the meta tag and the post-build external-reference check read the same table.
- A new PostHog Cloud region needs an entry in that table, and until then admits one origin.
- PostHog recommends `https://*.posthog.com` and warns that its exact subdomains may change. This
  decision keeps exact origins, as ADR-0023 requires, and accepts the cost: if PostHog moves them,
  analytics stops, silently for visitors, until the table is updated. SEO-Bot's lead report then
  shows no page views for the host, which it reports as unproven tracking and not as zero.
- When a first-party analytics proxy ships (OD-4), both origins leave the policy.

## Amendment 1 (2026-12-24, operator): the site ships its own analytics client
This changes what a site loads, not which origins it admits.

**Why.** A production release requires analytics, and
[ADR-0025](ADR-0025-performance-budgets-advisory-then-blocking.md) allows a page 51,200 bytes of
JavaScript. Measured with this repository's budget engine, a page whose only script is posthog-js's
`array.js` transfers 120,432 bytes: once the budgets block, no production site could be released.
The smallest build posthog-js 1.467 publishes is 61,279 bytes, so none of them fits. The calibrated
sites passed because none had analytics. SEO-Bot also reads `web_vitals` events, and no compiled site
sent one.

1. The site ships two static files of its own, the same for every client, written by
   `PostHogSnippetStage` from `src/stages/analytics-client.ts`:
   - `/l9-shell/analytics.js` sends the site's events to PostHog's public `/batch/` endpoint. PostHog
     stays the only analytics platform.
   - `/l9-shell/vitals.js` is Google's `web-vitals` attribution build, pinned by version and digest. It
     is a separate file so that a browser too old to parse it still tracks leads.
2. Together they stay under 10 KB gzipped, which a test holds. The performance budgets count both
   files, although an automated browser sends no events.
3. The visitor and session ids keep posthog-js's storage name, shape and limits, so a returning
   visitor stays the same visitor. The client reads posthog-js's cookie once and writes none.
4. What may leave the page does not widen: no query strings except the utm parameters, no form values,
   no person profiles. A `web_vitals` event adds the measurement, a CSS selector and a resource
   address without its query.

**Consequences.**
- posthog-js features (autocapture, recordings, surveys, flags) are not available. They were off.
- This repository owns the visitor and session logic, and follows PostHog's capture API itself.
- `web-vitals` reads an interaction when the browser is next idle, up to a second later, so an
  interaction immediately before leaving is not reported. That is the reference behaviour, kept.
- A browser that does not expose a metric reports nothing for it. That means not measured, not good.
- The policy still admits the origins of the Decision above, but no script comes from them any more.
  They can leave `script-src` altogether. That changes the realized hosting policy, so it is a change
  of its own.
