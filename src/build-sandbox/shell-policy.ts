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
