// L9_META: layer=campaign, role=site_expectations, status=active, version=1.0.0
/**
 * What the accepted inputs of one compile request require of the built site, for the evaluators of
 * a campaign candidate: its routes, the order of each route's sections, the internal links, the
 * call to action, and every text the site may show. Read from the request's own pinned inputs, never
 * from the build. A build reads the same expectations from its run (RenderedSiteValidationStage).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { StructuredContentPackageV1 } from "@quantum-l9/bot-interop";
import { parse } from "yaml";
import type { DomainSpec } from "../pipeline/BuildContext.js";
import { internalLinkExpectations } from "../realization/internalLinks.js";
import {
  LEAD_CAPTURE_REF_PREFIX,
  LEAD_CAPTURE_SCHEMA,
  type LeadCaptureDocument,
} from "../realization/leadCapture.js";
import { presentationSectionOrder } from "../stages/RenderedSiteValidationStage.js";
import type {
  ActionExpectation,
  PageAcceptanceExpectation,
} from "../validation/page-acceptance.js";
import type { RouteVisualExpectation } from "../validation/rendered-site.js";
import { normalizeRouteSlug } from "../validation/validate-generated-site.js";

const CONTENT_REF_PREFIX = "seo-bot.structured-content-package/";
const PRESENTATION_REF_PREFIX = "website-bot.presentation-spec/";

export interface SiteExpectations {
  /** Every route of the site, normalized, in the spec's order. */
  routes: string[];
  /** Per route: section order and internal links, as rendered-site validation takes them. */
  render: Map<string, RouteVisualExpectation>;
  acceptance: PageAcceptanceExpectation;
}

interface PresentationBody {
  routes?: Array<{ route: string; sections: Array<{ content?: string[] }> }>;
}

/** The content package's own validation verdict, or null when it carries none. */
export function packageValidation(
  payload: Pick<StructuredContentPackageV1, "routes"> & Partial<StructuredContentPackageV1>,
): { passed: boolean; detail: string } | null {
  const validation = payload.validation;
  if (!validation) return null;
  const problems = [
    ...(validation.contract_passed === true ? [] : ["its contract did not pass"]),
    ...(validation.seo_blueprint_passed === true ? [] : ["its search blueprint did not pass"]),
    ...(validation.unsupported_claims ?? ["its unsupported claims are not listed"]),
    ...(validation.failed_requirements ?? ["its failed requirements are not listed"]),
  ];
  return { passed: problems.length === 0, detail: problems.join("; ") || "passed" };
}

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

/**
 * The spec's facts a page may state. Named one by one: the spec also holds forbidden claims, open
 * questions and briefing notes, and a page that showed one of those would be a defect.
 */
function specTexts(spec: DomainSpec): string[] {
  return [
    spec.business_name,
    ...spec.routes.map((route) => route.title),
    spec.seo_contract?.phone,
    spec.seo_contract?.contact_email,
    spec.conversion_authority?.primary_action,
  ].filter((text): text is string => typeof text === "string" && text.trim() !== "");
}

function actionExpectation(spec: DomainSpec, lead: LeadCaptureDocument): ActionExpectation {
  const contact = lead.contact_action;
  return {
    asked: spec.conversion_authority?.primary_action?.trim() || null,
    primary: lead.primary_action,
    contact: {
      hrefs: [
        lead.phone_action?.href,
        lead.email_action?.href,
        contact?.email ? `mailto:${contact.email}` : undefined,
      ].filter((href): href is string => href !== undefined),
      form_action: lead.form_action,
      embed_url: contact?.embedUrl ?? null,
    },
  };
}

/** The expectations of a repository-relative compile request. A missing input is an error. */
export function siteExpectations(root: string, requestPath: string): SiteExpectations {
  const request = parse(readFileSync(join(root, requestPath), "utf8")) as {
    semantic_spec: { path: string };
    semantic_inputs: Array<{ ref: string; path: string }>;
  };
  // YAML reads JSON too, so one reader serves both kinds of input.
  const read = (path: string): unknown => parse(readFileSync(join(root, path), "utf8"));
  const input = (prefix: string): unknown => {
    const found = request.semantic_inputs.filter((entry) => entry.ref.startsWith(prefix));
    if (found.length !== 1)
      throw new Error(
        `${requestPath} must pin exactly one ${prefix} input; it pins ${found.length}`,
      );
    return read(found[0]?.path ?? "");
  };
  const spec = (read(request.semantic_spec.path) as { body: DomainSpec }).body;
  const content = (input(CONTENT_REF_PREFIX) as { payload: StructuredContentPackageV1 }).payload;
  const presentation = (input(PRESENTATION_REF_PREFIX) as { body: PresentationBody }).body;
  const lead = input(LEAD_CAPTURE_REF_PREFIX) as LeadCaptureDocument;
  if (lead.schema !== LEAD_CAPTURE_SCHEMA)
    throw new Error(`${requestPath}: lead capture schema must be ${LEAD_CAPTURE_SCHEMA}`);

  const routes = spec.routes.map((route) => normalizeRouteSlug(route.slug));
  const presented = new Map(
    (presentation.routes ?? []).map((route) => [normalizeRouteSlug(route.route), route]),
  );
  const written = new Map(content.routes.map((route) => [normalizeRouteSlug(route.path), route]));
  const links = internalLinkExpectations({
    domainSpec: spec,
    structuredContentPackage: { payload: content } as Parameters<
      typeof internalLinkExpectations
    >[0]["structuredContentPackage"],
  });
  const render = new Map(
    routes.map((slug): [string, RouteVisualExpectation] => {
      const page = written.get(slug);
      if (!page) throw new Error(`the content package of ${requestPath} has no route ${slug}`);
      const internalLinks = links.get(slug);
      return [
        slug,
        {
          images: [],
          section_order: presentationSectionOrder(
            slug,
            presented.get(slug),
            page.sections.map((section) => section.section_id),
          ),
          // A package that asks for no link on a page is satisfied by any page: the check still
          // runs there, so "nothing was asked" is recorded and never mistaken for "not checked".
          internal_links: internalLinks ?? { links: [], problems: [] },
        },
      ];
    }),
  );
  return {
    routes,
    render,
    acceptance: {
      routes: spec.routes.map((route) => ({
        slug: normalizeRouteSlug(route.slug),
        noindex: route.noindex === true,
      })),
      action: actionExpectation(spec, lead),
      copy: {
        texts: [
          ...strings(content.routes),
          ...strings(presentation),
          ...specTexts(spec),
          ...[lead.primary_action, lead.phone_action, lead.email_action].flatMap((action) =>
            action ? [action.label] : [],
          ),
        ],
        package_validation: packageValidation(content),
      },
    },
  };
}
