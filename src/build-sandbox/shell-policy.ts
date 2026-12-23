// L9_META: layer=build_sandbox, role=trusted_shell_policy, status=active, version=1.0.0
//
// The trusted shell's Content-Security-Policy and its one declared external
// service (ADR-0023 §1; operator decision OD-4, 2026-12-04: PostHog is the
// single declared origin until the first-party proxy ships). PostHog Cloud is
// two origins, not one: events go to the ingestion host, and array.js and the
// project's remote configuration come from the region's assets host
// (posthogOrigins). A self-hosted or proxied PostHog is one. The policy is
// static: no 'unsafe-inline', no nonce, no hash. It holds only because the
// shell ships no inline code (BaseLayout's design tokens and font faces are
// /l9-shell/design.css, the analytics bootstrap is /l9-shell/analytics.js) and the
// post-build validator refuses any inline script, <style> or style= in dist/.
// JSON-LD stays inline: a `type="application/ld+json"` data block is not
// executed and `script-src` does not govern it.
//
// A compiled site carries the policy as a response header (vercel.json) and as
// a meta tag; generated output cannot add an origin to either.
//
// Campaign 15 L1: this module is also the one owner of every other response
// header a compiled site's hosting configuration must carry (HSTS, nosniff,
// frame, referrer and permissions policy, and the immutable cache rule for
// Astro's hashed assets). The compiled vercel.json binds these values through
// the website-bot.shell-policy input, and CompilerRealizationStage refuses a
// realized tree whose vercel.json differs from vercelHeaderRules below
// (hostingHeaderFindings in postvalidate.ts).

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

/**
 * Each PostHog Cloud ingestion origin and the origin that serves the same region's array.js and
 * remote configuration. Both need script-src and connect-src
 * (https://posthog.com/docs/advanced/content-security-policy, "Domains used by PostHog clients").
 */
const POSTHOG_CLOUD_ASSETS: Readonly<Record<string, string>> = {
  "https://us.i.posthog.com": "https://us-assets.i.posthog.com",
  "https://eu.i.posthog.com": "https://eu-assets.i.posthog.com",
};

/** The exact origins a PostHog host needs: itself, and its assets origin when it is PostHog Cloud. */
function posthogOrigins(host: string): string[] {
  const assets = Object.hasOwn(POSTHOG_CLOUD_ASSETS, host) ? POSTHOG_CLOUD_ASSETS[host] : undefined;
  return assets ? [host, assets] : [host];
}

export interface PosthogConfiguration {
  key: string;
  /** Origin-only form of POSTHOG_HOST, e.g. https://us.i.posthog.com */
  host: string;
}

/** The PostHog project key and host, or undefined when analytics is off. Throws on a bad host. */
export function posthogConfiguration(
  env: NodeJS.ProcessEnv = process.env,
): PosthogConfiguration | undefined {
  const legacyKey = env.POSTHOG_KEY;
  const key = env.PUBLIC_POSTHOG_KEY ?? (legacyKey?.startsWith("phc_") ? legacyKey : undefined);
  if (!key) return undefined;
  const host = new URL(env.POSTHOG_HOST ?? DEFAULT_POSTHOG_HOST);
  if (host.protocol !== "https:") throw new Error("POSTHOG_HOST must use HTTPS");
  return { key, host: host.origin };
}

export interface ShellPolicyInput {
  /**
   * The configured PostHog host (OD-4), when analytics is configured. A PostHog Cloud host also
   * admits its region's assets origin; any other host admits itself only.
   */
  analyticsOrigin?: string;
  /** Where the lead form posts; its origin is the only allowed form action besides 'self'. */
  leadFormAction?: string;
  /** The verified embedded contact form (ContactAction); its origin is the only allowed frame. */
  embeddedFormUrl?: string;
}

function originOrUndefined(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The security response headers every page of a compiled site carries, besides the CSP.
 * HSTS omits includeSubDomains and preload: a client domain's other subdomains are not the
 * factory's to pin to HTTPS, and preload is an operator decision.
 */
export const SECURITY_RESPONSE_HEADERS = {
  strict_transport_security: { key: "Strict-Transport-Security", value: "max-age=63072000" },
  x_content_type_options: { key: "X-Content-Type-Options", value: "nosniff" },
  x_frame_options: { key: "X-Frame-Options", value: "DENY" },
  referrer_policy: { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  permissions_policy: {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
} as const;

/** Astro's content-hashed build output: a changed file has a new name, so it never goes stale. */
export const HASHED_ASSET_SOURCE = "/_astro/(.*)";
export const HASHED_ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";

export type SecurityHeaderName = keyof typeof SECURITY_RESPONSE_HEADERS;

export interface HeaderRule {
  source: string;
  headers: Array<{ key: string; value: string }>;
}

/** The vercel.json `headers` rules for a policy: every page's security headers, then the asset cache. */
export function vercelHeaderRules(policy: Pick<ShellPolicy, "header">): HeaderRule[] {
  return [
    {
      source: "/(.*)",
      headers: [
        { key: "Content-Security-Policy", value: policy.header },
        ...Object.values(SECURITY_RESPONSE_HEADERS).map(({ key, value }) => ({ key, value })),
      ],
    },
    {
      source: HASHED_ASSET_SOURCE,
      headers: [{ key: "Cache-Control", value: HASHED_ASSET_CACHE_CONTROL }],
    },
  ];
}

export interface ShellPolicy {
  /** The response-header policy (vercel.json). */
  header: string;
  /** The meta-tag policy: the header minus directives a meta tag cannot carry. */
  meta: string;
  /** Origins other than 'self' the shell declares. */
  declaredOrigins: string[];
}

export function shellPolicy(input: ShellPolicyInput = {}): ShellPolicy {
  const analytics = originOrUndefined(input.analyticsOrigin);
  const formAction = originOrUndefined(input.leadFormAction);
  const frame = originOrUndefined(input.embeddedFormUrl);
  const analyticsOrigins = analytics ? posthogOrigins(analytics) : [];
  const withAnalytics = (base: string) => [base, ...analyticsOrigins].join(" ");
  const shared = [
    "default-src 'self'",
    withAnalytics("script-src 'self'"),
    withAnalytics("connect-src 'self'"),
    "img-src 'self' data:",
    "font-src 'self'",
    "style-src 'self'",
    "style-src-attr 'none'",
    frame ? `frame-src ${frame}` : "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    formAction ? `form-action 'self' ${formAction}` : "form-action 'self'",
  ];
  // frame-ancestors is ignored in a meta element (CSP3 §6.4.2); header only.
  const header = [...shared, "frame-ancestors 'none'"].join("; ");
  return {
    header,
    meta: shared.join("; "),
    declaredOrigins: [...new Set([...analyticsOrigins, formAction, frame])].filter(
      (origin): origin is string => Boolean(origin),
    ),
  };
}
