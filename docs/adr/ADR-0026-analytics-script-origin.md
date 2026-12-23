<!-- L9_META: layer=architecture, role=analytics_origin_adr, status=accepted, version=1.0.0 -->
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
