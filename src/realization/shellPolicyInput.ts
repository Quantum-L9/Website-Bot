// L9_META: layer=realization, role=shell_policy_input, status=active, version=1.0.0
//
// Campaign 14 PR 2 (legacy responsibility R-03, witness M5-WIT-G05): the trusted shell's
// Content-Security-Policy reaches a compiler-realized site only as values Website-Bot computed from
// verified configuration (shellPolicy, ADR-0023). This module derives them from the run and
// publishes them as the `website-bot.shell-policy/<client>` semantic input the templates bind: the
// header for vercel.json and the meta policy for the shell layout. The presentation spec cannot
// add an origin.

import {
  HASHED_ASSET_CACHE_CONTROL,
  posthogConfiguration,
  SECURITY_RESPONSE_HEADERS,
  type SecurityHeaderName,
  shellPolicy,
} from "../build-sandbox/shell-policy.js";
import { verifiedContactAction } from "../stages/LeadEndpointVerificationStage.js";
import { leadCaptureDocument } from "./leadCapture.js";

export const SHELL_POLICY_SCHEMA = "website-bot.shell-policy/v1";
export const SHELL_POLICY_REF_PREFIX = "website-bot.shell-policy/";

export interface ShellPolicyDocument {
  schema: typeof SHELL_POLICY_SCHEMA;
  client_id: string;
  /** The response-header policy (vercel.json). */
  header: string;
  /** The meta-tag policy: the header minus directives a meta element cannot carry. */
  meta: string;
  /** Origins other than 'self' the policy admits, each from verified configuration. */
  declared_origins: string[];
  /** Every other response header value vercel.json binds (Campaign 15 L1), from shell-policy.ts. */
  response_headers: Record<SecurityHeaderName, string> & { asset_cache_control: string };
}

/** The response-header values the compiled vercel.json binds, by document field. */
export function responseHeaderValues(): ShellPolicyDocument["response_headers"] {
  const entries = Object.entries(SECURITY_RESPONSE_HEADERS).map(([name, header]) => [
    name,
    header.value,
  ]);
  return {
    ...(Object.fromEntries(entries) as Record<SecurityHeaderName, string>),
    asset_cache_control: HASHED_ASSET_CACHE_CONTROL,
  };
}

type Evidence = Parameters<typeof leadCaptureDocument>[0];

/**
 * The run's policy: the analytics origin when analytics is configured, the lead form's origin
 * only when this build verified that form action, and a provider-hosted contact form's origin only
 * when this build verified it.
 */
export function shellPolicyDocument(
  ctx: Evidence,
  env: NodeJS.ProcessEnv = process.env,
): ShellPolicyDocument {
  const analytics = posthogConfiguration(env);
  const lead = leadCaptureDocument(ctx);
  const contact = verifiedContactAction(ctx);
  const policy = shellPolicy({
    analyticsOrigin: analytics?.host,
    leadFormAction: lead.form_action ?? undefined,
    embeddedFormUrl: contact?.kind === "embedded_form" ? contact.embedUrl : undefined,
  });
  return {
    schema: SHELL_POLICY_SCHEMA,
    client_id: ctx.clientId,
    header: policy.header,
    meta: policy.meta,
    declared_origins: policy.declaredOrigins,
    response_headers: responseHeaderValues(),
  };
}
