// L9_META: layer=build_sandbox, role=trusted_shell_policy, status=active, version=1.0.0
//
// The trusted shell's Content-Security-Policy and its one declared external
// origin (ADR-0023 §1; operator decision OD-4, 2026-12-04: PostHog is the
// single declared origin until the first-party proxy ships). The policy is
// static: no 'unsafe-inline', no nonce, no hash. It holds only because the
// shell ships no inline code (BaseLayout's design tokens and font faces are
// /l9-shell/design.css, the analytics bootstrap is /l9-shell/analytics.js) and the
// post-build validator refuses any inline script, <style> or style= in dist/.
// JSON-LD stays inline: a `type="application/ld+json"` data block is not
// executed and `script-src` does not govern it.
//
// SiteAssemblerStage writes the policy as a response header (vercel.json) and
// as a meta tag; generated output cannot add an origin to either.
//
// Campaign 15 L1: this module is also the one owner of every other response
// header a compiled site's hosting configuration must carry (HSTS, nosniff,
// frame, referrer and permissions policy, and the immutable cache rule for
// Astro's hashed assets). The compiled vercel.json binds these values through
// the website-bot.shell-policy input, the legacy assembler writes them through
// vercelHeaderRules, and the post-build validator refuses a project whose
// vercel.json lacks any of them (hostingHeaderFindings in postvalidate.ts).

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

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
  /** The declared analytics origin (OD-4), when analytics is configured. */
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
  const withAnalytics = (base: string) => (analytics ? `${base} ${analytics}` : base);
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
    declaredOrigins: [...new Set([analytics, formAction, frame])].filter(
      (origin): origin is string => Boolean(origin),
    ),
  };
}
