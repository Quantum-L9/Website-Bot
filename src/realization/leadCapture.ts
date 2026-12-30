// L9_META: layer=realization, role=lead_capture_input, status=active, version=1.0.0
//
// Campaign 11 M4 (legacy responsibilities R-02 and R-25, witness M5-WIT-G04): the lead form and the
// primary call to action reach a compiler-realized site only as values this run verified. This
// module derives them from the run's verification evidence and publishes them as the
// `website-bot.lead-capture/<client>` semantic input the templates bind. The rules are the retired
// assembler's own (leadFormAction, primaryCta, phoneCta): a label alone never makes a link, a
// form action is rendered only when this build's test submission passed for that exact action,
// and with no verified form or contact action the primary action is the business's own phone.
import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { normalizeHttpsUrl } from "../pipeline/deployTarget.js";
import { firstSourcePhone } from "../services/content/sourceCopy.js";
import {
  contactEmailProblem,
  type VerifiedContactAction,
  verifiedContactAction,
  verifiedLeadFormAction,
} from "../stages/LeadEndpointVerificationStage.js";
import {
  normalizeComponentName,
  normalizeRouteSlug,
} from "../validation/validate-generated-site.js";

export const LEAD_CAPTURE_SCHEMA = "website-bot.lead-capture/v1";
export const LEAD_CAPTURE_REF_PREFIX = "website-bot.lead-capture/";
/** The fragment the primary action targets on the form's route; the form element carries it. */
export const LEAD_FORM_ANCHOR = "quote";

export interface LeadCaptureAction {
  label: string;
  href: string;
}

export interface LeadCaptureDocument {
  schema: typeof LEAD_CAPTURE_SCHEMA;
  client_id: string;
  /** The verified HTTPS form action, or null: then no live form is rendered anywhere. */
  form_action: string | null;
  /** The route whose page declares the lead form, when the spec has one. */
  form_route: string | null;
  /** The primary call to action, or null: then no primary action is rendered anywhere. */
  primary_action: LeadCaptureAction | null;
  /** The business's phone as a call action, when the spec or its source site carries one. */
  phone_action: LeadCaptureAction | null;
  /** The contact email as a link, only when this build's check of that address passed. */
  email_action: LeadCaptureAction | null;
  /**
   * The contact route's own action as this build checked it (operator decision D15): the
   * provider-hosted form, when its provider served it, else the contact email. Neither check tests
   * delivery. Null: the contact route offers no action of its own.
   */
  contact_action: VerifiedContactAction | null;
  /**
   * The inquiries a contact page offers while their provider is not connected: each with its own
   * panel, which says so and gives the verified email and the phone. Absent on every other site.
   */
  pending_inquiry?: PendingInquiry;
  /** The embedded forms take the site's style. Absent on every site that does not ask for it. */
  match_site_style?: true;
}

/** Whether a lead-capture document, as parsed, asks for the embedded forms to take the site's style. */
export const leadCaptureAsksForStyle = (document: unknown): boolean =>
  (document as Partial<LeadCaptureDocument> | null)?.match_site_style === true;

export interface PendingInquiry {
  note: string;
  paths: { id: string; label: string; heading?: string; intro?: string }[];
}

/** The decided paths of a contact form none of which has a form yet, on a verified contact route. */
function pendingInquiry(
  ctx: Evidence,
  contact: VerifiedContactAction | null,
): PendingInquiry | undefined {
  const form = ctx.domainSpec.seo_contract?.contact_form;
  if (contact?.kind !== "email" || !form?.unbound_note || !form.paths) return undefined;
  if (form.paths.some((path) => path.embed_url !== undefined)) return undefined;
  return {
    note: form.unbound_note,
    paths: form.paths.map(({ id, label, heading, intro }) => ({
      id,
      label,
      ...(heading ? { heading } : {}),
      ...(intro ? { intro } : {}),
    })),
  };
}

type Evidence = Pick<
  BuildContext,
  | "clientId"
  | "domainSpec"
  | "leadCaptureVerification"
  | "contactActionVerification"
  | "sourceSiteManifest"
>;

function phoneAction(ctx: Evidence): LeadCaptureAction | null {
  const phone =
    ctx.domainSpec.seo_contract?.phone?.trim() || firstSourcePhone(ctx.sourceSiteManifest);
  const digits = phone?.replace(/[^\d+]/g, "") ?? "";
  if (!phone || digits.replace(/\D/g, "").length < 7) return null;
  return { label: `Call ${phone}`, href: `tel:${digits}` };
}

/**
 * The contact email, only when this build's own check of the address passed and the spec still
 * carries an address that passes it. The check stands apart from the contact route's: a footer
 * can offer a verified address on a site that has no contact route.
 */
function emailAction(ctx: Evidence): LeadCaptureAction | null {
  const address = ctx.domainSpec.seo_contract?.contact_email?.trim();
  const checked = ctx.contactActionVerification?.checks?.find((check) => check.subject === "email");
  const recorded = ctx.contactActionVerification?.email;
  if (!address || checked?.status !== "verified" || contactEmailProblem(address)) return null;
  if (recorded !== undefined && recorded !== address) return null;
  return { label: address, href: `mailto:${address}` };
}

/** The spec's lead form action, only when this build's own test submission to it passed. */
function verifiedFormAction(ctx: Evidence): string | null {
  return (
    verifiedLeadFormAction(
      ctx,
      normalizeHttpsUrl(
        ctx.domainSpec.seo_contract?.lead_form_action,
        "seo_contract.lead_form_action",
      ),
    ) ?? null
  );
}

/**
 * A confirmation section announces a received inquiry; without a verified lead form action
 * nothing can have been received, so the build is refused (WB-QAP-03, moved here from the
 * retired assembler).
 */
export function assertNoPretendInquiry(ctx: Evidence): void {
  if (verifiedFormAction(ctx)) return;
  for (const [index, route] of ctx.domainSpec.routes.entries())
    if (route.components.some((component) => normalizeComponentName(component) === "confirmation"))
      throw new BuildError(
        "VALIDATION_FAILED",
        `pretend-inquiry: domainSpec.routes[${index}] (${normalizeRouteSlug(route.slug)}) renders a confirmation section but this build verified no seo_contract.lead_form_action`,
      );
}

export function leadCaptureDocument(ctx: Evidence): LeadCaptureDocument {
  const formAction = verifiedFormAction(ctx);
  const formRoute = ctx.domainSpec.routes.find((route) =>
    route.components.some((component) => normalizeComponentName(component) === "contact_form"),
  );
  const formSlug = formRoute ? normalizeRouteSlug(formRoute.slug) : null;
  const label = ctx.domainSpec.conversion_authority?.primary_action?.trim();
  const contact = verifiedContactAction(ctx) ?? null;
  const phone = phoneAction(ctx);
  const pending = pendingInquiry(ctx, contact);
  let primary: LeadCaptureAction | null = phone;
  if (label && formAction && formSlug) primary = { label, href: `${formSlug}#${LEAD_FORM_ANCHOR}` };
  else if (label && contact)
    primary = {
      label,
      href:
        contact.kind === "embedded_form"
          ? `${contact.route}#${contact.paths?.[0]?.id ?? LEAD_FORM_ANCHOR}`
          : `${contact.route}${pending ? `#${pending.paths[0]?.id}` : ""}`,
    };
  return {
    schema: LEAD_CAPTURE_SCHEMA,
    client_id: ctx.clientId,
    form_action: formAction,
    form_route: formSlug,
    primary_action: primary,
    phone_action: phone,
    email_action: emailAction(ctx),
    contact_action: contact,
    ...(pending ? { pending_inquiry: pending } : {}),
    ...(contact?.kind === "embedded_form" &&
    ctx.domainSpec.seo_contract?.contact_form?.match_site_style === true
      ? { match_site_style: true as const }
      : {}),
  };
}
