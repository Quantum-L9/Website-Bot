// L9_META: layer=stage, role=lead_endpoint_verifier, status=active, version=1.2.0
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createModuleLogger } from "../core/logger.js";
import type {
  BuildContext,
  ContactActionCheck,
  ContactActionVerification,
  ContactFormSpec,
  LeadCaptureVerification,
  VerifiedFormPath,
} from "../pipeline/BuildContext.js";
import { canonicalJson, sha256Text } from "../pipeline/evidence/EvidenceCanonicalizer.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { normalizeRouteSlug } from "../validation/validate-generated-site.js";

const logger = createModuleLogger("stage:lead-endpoint-verification");

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type { LeadCaptureVerification };
export type LeadCaptureStatus = LeadCaptureVerification["status"];

export const LEAD_TEST_MARKER = "website-bot-lead-verification";
const EVIDENCE_FILE = "lead-capture-verification.json";
const CONTACT_EVIDENCE_FILE = "contact-action-verification.json";

/** Hosts that serve Cognito Forms embeds (Cognito Forms support: iframe embedding). */
const COGNITO_FORMS_HOSTS = new Set(["www.cognitoforms.com", "cognitoforms.com"]);
/** /f/<public key>/<form number>, the src of Cognito Forms' iframe embed code. */
const COGNITO_FORMS_EMBED_PATH = /^\/f\/[\w-]{8,64}\/[1-9]\d{0,8}\/?$/;

/**
 * Why `value` is not a Cognito Forms iframe embed address, or undefined when
 * it is one: absolute HTTPS on a Cognito Forms host, no credentials, port,
 * query or fragment, and the /f/<key>/<form-number> path the provider's embed
 * code uses. A shape check: the form is hosted by the provider, which owns
 * submission, so nothing is sent to it.
 */
export function cognitoFormsEmbedProblem(value: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    return "embed address is not a valid URL";
  }
  if (parsed.protocol !== "https:") return "embed address must use HTTPS";
  if (!COGNITO_FORMS_HOSTS.has(parsed.hostname))
    return `embed address host ${parsed.hostname} is not a Cognito Forms host`;
  if (parsed.username || parsed.password || parsed.port)
    return "embed address must not carry credentials or a port";
  if (parsed.search || parsed.hash) return "embed address must not carry a query or fragment";
  if (!COGNITO_FORMS_EMBED_PATH.test(parsed.pathname))
    return "embed address path is not /f/<key>/<form-number> from the Cognito Forms embed code";
  return undefined;
}

const EMAIL_LOCAL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const EMAIL_LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

/**
 * Why `value` is not an RFC 5321/5322-shaped mailbox (dot-atom local part,
 * dotted DNS domain with an alphabetic top-level label), or undefined when it
 * is one. Quoted local parts and address literals are refused: a public
 * contact address never needs them.
 */
export function contactEmailProblem(value: string): string | undefined {
  const address = value.trim();
  if (address !== value || /\s/.test(address)) return "address contains whitespace";
  if (address.length > 254) return "address is longer than 254 characters";
  const at = address.lastIndexOf("@");
  if (at <= 0 || at === address.length - 1) return "address is not local@domain";
  const local = address.slice(0, at);
  const domain = address.slice(at + 1);
  if (local.length > 64) return "local part is longer than 64 characters";
  if (!EMAIL_LOCAL.test(local)) return "local part is not a dot-atom";
  const labels = domain.split(".");
  if (labels.length < 2 || !labels.every((label) => EMAIL_LABEL.test(label)))
    return "domain is not a dotted DNS name";
  if (!/^[A-Za-z]{2,63}$/.test(labels.at(-1) ?? ""))
    return "domain has no alphabetic top-level label";
  return undefined;
}

export interface VerifiedContactAction {
  kind: "embedded_form" | "email";
  route: string;
  provider?: ContactFormSpec["provider"];
  embedUrl?: string;
  paths?: VerifiedFormPath[];
  email?: string;
}

/** The embed addresses a contact form configures: its paths' own, else its one. */
function configuredEmbeds(form: ContactFormSpec | undefined): string[] {
  const addresses = form?.paths ? form.paths.map((path) => path.embed_url) : [form?.embed_url];
  return addresses.map((address) => address?.trim() ?? "").filter((address) => address !== "");
}

/** Whether the paths this run verified are the ones the spec still carries, each to its address. */
function pathsMatch(
  form: ContactFormSpec | undefined,
  verified: VerifiedFormPath[] | undefined,
): boolean {
  const configured = form?.paths ?? [];
  const recorded = verified ?? [];
  return (
    configured.length === recorded.length &&
    configured.every((path, index) => {
      const other = recorded[index];
      return (
        path.id === other?.id &&
        path.label === other.label &&
        canonicalUrl(path.embed_url?.trim() ?? "") === other.embedUrl
      );
    })
  );
}

/**
 * The only door through which a contact action reaches rendered output: the
 * action is returned only when this build's contact-action evidence passed for
 * the exact values the spec still carries.
 */
export function verifiedContactAction(
  ctx: Pick<BuildContext, "contactActionVerification" | "domainSpec">,
): VerifiedContactAction | undefined {
  const verification = ctx.contactActionVerification;
  if (verification?.status !== "verified" || !verification.route) return undefined;
  const contract = ctx.domainSpec.seo_contract;
  const route = contract?.contact_route?.trim();
  if (!route || safeRouteSlug(route) !== verification.route) return undefined;
  if (verification.kind === "embedded_form" && verification.embedUrl) {
    const [configured] = configuredEmbeds(contract?.contact_form);
    if (!configured || canonicalUrl(configured) !== verification.embedUrl) return undefined;
    if (!pathsMatch(contract?.contact_form, verification.paths)) return undefined;
    return {
      kind: "embedded_form",
      route: verification.route,
      provider: verification.provider,
      embedUrl: verification.embedUrl,
      ...(verification.paths ? { paths: verification.paths } : {}),
      ...(verification.email ? { email: verification.email } : {}),
    };
  }
  if (verification.kind === "email" && verification.email) {
    if (contract?.contact_email?.trim() !== verification.email) return undefined;
    return { kind: "email", route: verification.route, email: verification.email };
  }
  return undefined;
}

function safeRouteSlug(value: string): string | undefined {
  try {
    return normalizeRouteSlug(value);
  } catch {
    return undefined;
  }
}

interface CheckedValue {
  value?: string;
  check: ContactActionCheck;
}

/** The contact route must be a published (indexed) spec route. */
function checkContactRoute(ctx: BuildContext, raw: string | undefined): CheckedValue {
  const configured = raw?.trim();
  if (!configured)
    return { check: { subject: "route", status: "not_configured", reason: "no contact route" } };
  const slug = safeRouteSlug(configured);
  const published = ctx.domainSpec.routes.some(
    (candidate) => !candidate.noindex && safeRouteSlug(candidate.slug) === slug,
  );
  if (!slug || !published)
    return {
      check: {
        subject: "route",
        status: "failed",
        reason: `contact route ${JSON.stringify(configured)} is not a published spec route`,
      },
    };
  return {
    value: slug,
    check: { subject: "route", status: "verified", reason: `${slug} is a published route` },
  };
}

/** What a verified embed is evidence of, and what it is not. */
export const EMBED_VERIFIED_REASON = "form loads at its provider; delivery not tested";
/** What a verified email is evidence of, and what it is not. */
export const EMAIL_VERIFIED_REASON = "address format checked only; the mailbox was not tested";

/** `url` without its query, which a login redirect fills with the address it came from. */
function withoutQuery(value: string | null, base: string): string {
  try {
    const url = new URL(value ?? "", base);
    return value ? `${url.origin}${url.pathname}` : "an unnamed address";
  } catch {
    return "an unreadable address";
  }
}

/** A provider-hosted form's configured embed address, when it is well formed for its provider. */
function checkEmbedAddress(form: ContactFormSpec | undefined): CheckedValue {
  if (!form)
    return {
      check: {
        subject: "embedded_form",
        status: "not_configured",
        reason: "no contact form provider",
      },
    };
  const embeds = configuredEmbeds(form);
  const [embed] = embeds;
  if (!embed)
    return {
      check: {
        subject: "embedded_form",
        status: "not_configured",
        reason: `${form.provider} is the provider but seo_contract.contact_form.embed_url is not supplied`,
      },
    };
  const problem =
    form.provider === "cognito_forms"
      ? embeds.map(cognitoFormsEmbedProblem).find((found) => found !== undefined)
      : `unknown contact form provider ${JSON.stringify(form.provider)}`;
  if (problem) return { check: { subject: "embedded_form", status: "failed", reason: problem } };
  return {
    value: canonicalUrl(embed),
    check: {
      subject: "embedded_form",
      status: "skipped",
      reason: "plan or dry-run: the form was not requested from its provider",
    },
  };
}

/** The contact email passes when it is RFC-shaped: a format check, never proof of a mailbox. */
function checkContactEmail(raw: string | undefined): CheckedValue {
  const address = raw?.trim();
  if (!address)
    return { check: { subject: "email", status: "not_configured", reason: "no contact email" } };
  const problem = contactEmailProblem(address);
  if (problem) return { check: { subject: "email", status: "failed", reason: problem } };
  return {
    value: address,
    check: { subject: "email", status: "verified", reason: EMAIL_VERIFIED_REASON },
  };
}

/** The verified embedded form wins; the email is the fallback; both need the route. */
function contactActionKind(
  route: string | undefined,
  embedUrl: string | undefined,
  email: string | undefined,
): ContactActionVerification["kind"] {
  if (!route) return "none";
  if (embedUrl) return "embedded_form";
  if (email) return "email";
  return "none";
}

function contactActionStatus(
  kind: ContactActionVerification["kind"],
  checks: ContactActionCheck[],
): ContactActionVerification["status"] {
  if (kind !== "none") return "verified";
  // A skipped form check verified nothing either: only the check itself says it did not run.
  if (checks.some((check) => check.status !== "not_configured")) return "failed";
  return "not_configured";
}

/** Why the configured embedded form is not proven to load, or undefined when it is or none is set. */
export function unprovenEmbed(checks: readonly ContactActionCheck[] = []): string | undefined {
  const check = checks.find((candidate) => candidate.subject === "embedded_form");
  return check?.status === "failed" || check?.status === "skipped" ? check.reason : undefined;
}

function contactActionReason(
  kind: ContactActionVerification["kind"],
  route: string | undefined,
  form: ContactFormSpec | undefined,
  checks: ContactActionCheck[],
): string {
  if (kind === "embedded_form")
    return `the ${form?.provider} form embeds on ${route}: ${EMBED_VERIFIED_REASON}`;
  const unproven = unprovenEmbed(checks);
  if (kind === "email")
    return `the contact email is offered on ${route}: ${EMAIL_VERIFIED_REASON}${unproven ? `. The configured form is not embedded: ${unproven}` : ""}`;
  const failed = checks.find((check) => check.status === "failed" || check.status === "skipped");
  return failed?.reason ?? "no contact route, form or email configured";
}

export function contactActionDigest(value: Omit<ContactActionVerification, "digest">): string {
  return sha256Text(canonicalJson(value));
}

/**
 * The only door through which a lead form action reaches rendered output:
 * the action is returned only when verification evidence for that exact
 * action passed in this build. Anything else renders the non-submitting
 * contact-availability section.
 */
export function verifiedLeadFormAction(
  ctx: Pick<BuildContext, "leadCaptureVerification">,
  action: string | undefined,
): string | undefined {
  if (!action) return undefined;
  const verification = ctx.leadCaptureVerification;
  if (verification?.status !== "verified" || !verification.endpoint) return undefined;
  // The assembler renders the WHATWG-serialized URL; compare in that form so a
  // verified "https://host" still matches the rendered "https://host/".
  if (canonicalUrl(verification.endpoint) !== canonicalUrl(action)) return undefined;
  return action;
}

function canonicalUrl(value: string): string | undefined {
  try {
    return new URL(value.trim()).toString();
  } catch {
    return undefined;
  }
}

export function leadCaptureDigest(value: Omit<LeadCaptureVerification, "digest">): string {
  return sha256Text(canonicalJson(value));
}

function isAccepted(status: number): boolean {
  // A form receiver either answers 2xx or redirects to its thank-you page.
  return (status >= 200 && status < 300) || status === 301 || status === 302 || status === 303;
}

export class LeadEndpointVerificationStage implements Stage {
  name = "lead-endpoint-verification";
  version = "1.3.0";
  evidence = {
    inputs: (_ctx: BuildContext) => [],
    outputs: (_ctx: BuildContext) => [],
    // Verification is re-proven on every run: a resumed build must never
    // render a live form on the strength of an earlier, possibly stale, check.
    resumable: false,
    externalMutation: true,
  };

  constructor(
    private readonly fetchImpl: FetchLike = fetch,
    private readonly now: () => Date = () => new Date(),
    private readonly timeoutMs = Number(process.env.WEBSITE_BOT_LEAD_VERIFY_TIMEOUT_MS ?? 10_000),
  ) {}

  async run(ctx: BuildContext): Promise<void> {
    const contact = await this.verifyContactAction(ctx);
    ctx.contactActionVerification = contact;
    this.persistFile(ctx, CONTACT_EVIDENCE_FILE, contact);
    logger.info(
      { status: contact.status, kind: contact.kind, route: contact.route },
      contact.status === "verified"
        ? "Contact action verified"
        : "Contact action not verified; the contact route renders no contact action",
    );
    const unproven = unprovenEmbed(contact.checks);
    if (unproven)
      logger.warn(
        { reason: unproven },
        "The configured contact form is not proven to load; it is not embedded and the lead_capture gate stays missing",
      );
    const raw = ctx.domainSpec.seo_contract?.lead_form_action;
    const action = typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
    const verification = await this.verify(ctx, action);
    ctx.leadCaptureVerification = verification;
    this.persist(ctx, verification);
    const log = { status: verification.status, origin: verification.endpointOrigin };
    if (verification.status === "verified") logger.info(log, "Lead endpoint verified");
    else
      logger.warn(
        { ...log, reason: verification.reason },
        "Lead endpoint not verified; primary CTA and form stay hidden",
      );
  }

  private async verify(
    ctx: BuildContext,
    action: string | undefined,
  ): Promise<LeadCaptureVerification> {
    if (!action)
      return this.record(ctx, { status: "not_configured", reason: "no lead form action" });
    let parsed: URL;
    try {
      parsed = new URL(action);
    } catch {
      return this.record(ctx, {
        status: "failed",
        endpoint: action,
        reason: "lead form action is not a valid URL",
      });
    }
    const endpointOrigin = parsed.origin;
    if (parsed.protocol !== "https:")
      return this.record(ctx, {
        status: "failed",
        endpoint: action,
        endpointOrigin,
        reason: "lead form action must use HTTPS",
      });
    if (ctx.mode === "plan" || ctx.dryRun)
      return this.record(ctx, {
        status: "skipped",
        endpoint: action,
        endpointOrigin,
        reason: "plan or dry-run: no test submission sent",
      });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(parsed, {
        method: "POST",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json, text/html;q=0.9",
          "X-Website-Bot-Test": "true",
        },
        body: new URLSearchParams({
          name: "Website-Bot Verification",
          email: "lead-verification@example.com",
          phone: "+10000000000",
          message: `Automated ${LEAD_TEST_MARKER} for build ${ctx.buildId}. Test submission, please discard.`,
          website_bot_test: "true",
          _test: "true",
        }).toString(),
      });
      const accepted = isAccepted(response.status);
      return this.record(ctx, {
        status: accepted ? "verified" : "failed",
        method: "test_submission",
        endpoint: action,
        endpointOrigin,
        httpStatus: response.status,
        reason: accepted
          ? "endpoint accepted a test submission"
          : `endpoint rejected the test submission with HTTP ${response.status}`,
      });
    } catch (error) {
      return this.record(ctx, {
        status: "failed",
        method: "test_submission",
        endpoint: action,
        endpointOrigin,
        reason: controller.signal.aborted
          ? `endpoint did not answer within ${this.timeoutMs}ms`
          : `endpoint unreachable: ${error instanceof Error ? error.message : String(error)}`,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private record(
    ctx: BuildContext,
    fields: {
      status: LeadCaptureStatus;
      reason: string;
      method?: LeadCaptureVerification["method"];
      endpoint?: string;
      endpointOrigin?: string;
      httpStatus?: number;
    },
  ): LeadCaptureVerification {
    const body: Omit<LeadCaptureVerification, "digest"> = {
      schema: "website-bot.lead-capture-verification/v1",
      buildId: ctx.buildId,
      clientId: ctx.clientId,
      status: fields.status,
      method: fields.method ?? "none",
      ...(fields.endpoint ? { endpoint: fields.endpoint } : {}),
      ...(fields.endpointOrigin ? { endpointOrigin: fields.endpointOrigin } : {}),
      ...(fields.httpStatus !== undefined ? { httpStatus: fields.httpStatus } : {}),
      reason: fields.reason,
      testMarker: LEAD_TEST_MARKER,
      checkedAt: this.now().toISOString(),
    };
    return { ...body, digest: leadCaptureDigest(body) };
  }

  /**
   * Whether the provider serves the form: one GET of its embed address, following nothing and
   * submitting nothing. Cognito Forms answers a wrong key or form number with a redirect to its
   * login page, which itself answers 200 (measured 2026-12-23), so only a 200 HTML answer at the
   * embed address itself counts.
   */
  private async loadEmbed(address: string): Promise<ContactActionCheck> {
    const subject = "embedded_form";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(address, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { Accept: "text/html" },
      });
      const { status: httpStatus, headers } = response;
      await response.body?.cancel().catch(() => undefined);
      const failed = (reason: string): ContactActionCheck => ({
        subject,
        status: "failed",
        reason,
        httpStatus,
      });
      if (httpStatus >= 300 && httpStatus < 400)
        return failed(
          `the provider redirects the embed address to ${withoutQuery(headers.get("location"), address)} (HTTP ${httpStatus}) instead of serving the form`,
        );
      if (httpStatus !== 200)
        return failed(`the provider answers the embed address with HTTP ${httpStatus}`);
      const type = headers.get("content-type") ?? "";
      if (!/^text\/html\s*(;|$)/i.test(type))
        return failed(`the provider answers the embed address with ${type || "no type"}, not HTML`);
      return { subject, status: "verified", reason: EMBED_VERIFIED_REASON, httpStatus };
    } catch (error) {
      return {
        subject,
        status: "failed",
        reason: controller.signal.aborted
          ? `the provider did not answer the embed address within ${this.timeoutMs}ms`
          : `the embed address is unreachable: ${error instanceof Error ? error.message : String(error)}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The configured embed: a well-formed address, and the form behind it unless this is a plan. Where
   * the page offers several forms, each one must answer: a visitor is never sent to a missing one.
   */
  private async checkEmbeddedForm(ctx: BuildContext): Promise<CheckedValue> {
    const form = ctx.domainSpec.seo_contract?.contact_form;
    const address = checkEmbedAddress(form);
    if (!address.value || ctx.mode === "plan" || ctx.dryRun) return { check: address.check };
    const checks = await Promise.all(
      configuredEmbeds(form).map((embed) => this.loadEmbed(canonicalUrl(embed) ?? embed)),
    );
    const failed = checks.find((check) => check.status !== "verified");
    return failed || !checks[0]
      ? { check: failed ?? address.check }
      : { value: address.value, check: checks[0] };
  }

  /**
   * The contact route's action (operator decision D15): a provider-hosted
   * embedded form when its provider serves it, else the contact email when it
   * is RFC-shaped. Both need a contact route that the spec publishes. Nothing
   * is submitted to the provider or sent to the mailbox.
   */
  private async verifyContactAction(ctx: BuildContext): Promise<ContactActionVerification> {
    const contract = ctx.domainSpec.seo_contract;
    const route = checkContactRoute(ctx, contract?.contact_route);
    const form = await this.checkEmbeddedForm(ctx);
    const email = checkContactEmail(contract?.contact_email);
    const checks = [route.check, form.check, email.check];
    const kind = contactActionKind(route.value, form.value, email.value);
    const body: Omit<ContactActionVerification, "digest"> = {
      schema: "website-bot.contact-action-verification/v1",
      buildId: ctx.buildId,
      clientId: ctx.clientId,
      status: contactActionStatus(kind, checks),
      kind,
      ...(route.value ? { route: route.value } : {}),
      ...(kind === "embedded_form" && contract?.contact_form
        ? {
            provider: contract.contact_form.provider,
            embedUrl: form.value,
            ...(contract.contact_form.paths
              ? {
                  paths: contract.contact_form.paths.map(({ id, label, embed_url }) => ({
                    id,
                    label,
                    embedUrl: canonicalUrl(embed_url ?? "") ?? "",
                  })),
                }
              : {}),
          }
        : {}),
      ...(kind !== "none" && email.value ? { email: email.value } : {}),
      checks,
      reason: contactActionReason(kind, route.value, contract?.contact_form, checks),
      checkedAt: this.now().toISOString(),
    };
    return { ...body, digest: contactActionDigest(body) };
  }

  private persist(ctx: BuildContext, verification: LeadCaptureVerification): void {
    this.persistFile(ctx, EVIDENCE_FILE, verification);
  }

  private persistFile(ctx: BuildContext, file: string, value: unknown): void {
    // Evidence lives beside the evidence store, never in the published site source.
    const root = ctx.evidenceStore.rootDir;
    if (root.includes("://")) return;
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, file), `${JSON.stringify(value, null, 2)}\n`, "utf-8");
  }
}
