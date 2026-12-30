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
  LEAD_FORM_ANCHOR,
  type LeadCaptureDocument,
} from "../realization/leadCapture.js";
import { withLeadForm } from "../realization/leadForm.js";
import { presentationSectionOrder } from "../stages/RenderedSiteValidationStage.js";
import {
  type ActionExpectation,
  ownPageFragment,
  type PageAcceptanceExpectation,
} from "../validation/page-acceptance.js";
import type { RouteVisualExpectation } from "../validation/rendered-site.js";
import { normalizeRouteSlug } from "../validation/validate-generated-site.js";

const CONTENT_REF_PREFIX = "seo-bot.structured-content-package/";
const PRESENTATION_REF_PREFIX = "website-bot.presentation-spec/";
const IMAGES_REF_PREFIX = "website-bot.delivered-images/";

export interface SiteExpectations {
  /** Every route of the site, normalized, in the spec's order. */
  routes: string[];
  /** Per route: section order and internal links, as rendered-site validation takes them. */
  render: Map<string, RouteVisualExpectation>;
  acceptance: PageAcceptanceExpectation;
}

interface PresentedFigure {
  skip_label?: string;
  states?: string[];
  annotations?: string;
  caption?: string;
  caption_detail?: string;
}
interface PresentedSection {
  content?: string[];
  label?: string;
  actions?: string;
  figure?: PresentedFigure;
}
interface PresentationBody {
  routes?: Array<{ route: string; sections: PresentedSection[] }>;
  navigation?: { narrow?: { label?: string } };
}

type PackageRoute = StructuredContentPackageV1["routes"][number];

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

const texts = (...values: Array<string | undefined>): string[] =>
  values.filter((text): text is string => typeof text === "string" && text.trim() !== "");

/** The texts of a package route that a page may give, wherever it gives them. */
function packageTexts(route: PackageRoute): string[] {
  return texts(
    route.metadata.title,
    route.metadata.description,
    ...route.sections.flatMap((section) => [
      section.eyebrow,
      section.heading,
      section.subheading,
      section.cta?.label,
      ...blockTexts(section),
      ...section.blocks.flatMap((block) =>
        "items" in block ? (block.items ?? []).flatMap(namedItemTexts) : [],
      ),
    ]),
    ...route.faqs.flatMap((faq) => [faq.question, faq.answer]),
    ...route.internal_links.map((link) => link.anchor_text),
  );
}

/**
 * An item written "Name: text" as the shell sets it: its name and its text apart. Only the two whole
 * halves are the item's own; no other part of it is. The same rule as itemParts in
 * templates/sce-gdr-02/src/lib/presentation.ts (tests/unit/vocabulary-realization.test.ts).
 */
export function namedItemTexts(item: string): string[] {
  const parts = /^([^:.!?]{2,48}):\s+(\S.*)$/s.exec(item);
  return parts?.[1] && parts[2] ? [parts[1], parts[2]] : [];
}

const blockTexts = (section: PackageRoute["sections"][number]): string[] =>
  section.blocks.flatMap((block) => {
    if ("items" in block) return block.items ?? [];
    return texts(block.text, block.kind === "quote" ? block.attribution : undefined);
  });

/**
 * The fields of a presentation spec the shell renders as text (Section, Figure and the navigation
 * summary in templates/sce-gdr-02). Every other field is a token, a colour or a reference: a page
 * that showed one as words would be a defect.
 */
function presentationTexts(presentation: PresentationBody): string[] {
  return texts(
    presentation.navigation?.narrow?.label,
    ...(presentation.routes ?? []).flatMap((route) =>
      route.sections.flatMap(({ label, figure }) => [
        label,
        figure?.skip_label,
        figure?.caption,
        figure?.caption_detail,
        // A state's name is an identifier; the shell shows its words, and a drawing sets them on lines.
        ...(figure?.states ?? []).flatMap((state) => [
          state.replaceAll("_", " "),
          ...state.split("_"),
        ]),
        // annotations: per_state numbers the states, one to the last, and nothing else.
        ...(figure?.annotations === "per_state" ? (figure.states ?? []) : []).map((_, index) =>
          String(index + 1),
        ),
      ]),
    ),
  );
}

/** Whether the shell leaves a call to action out, because it only leads to its own page. */
function leadsNowhere(
  href: string,
  path: string,
  lead: LeadCaptureDocument,
  siteUrl: string | undefined,
): boolean {
  const part = ownPageFragment(href, path, siteUrl);
  if (part === null || part === "main") return false;
  const contact = lead.contact_action;
  const embedded =
    contact?.kind === "embedded_form" || lead.pending_inquiry ? (contact?.route ?? null) : null;
  const formRoute = lead.form_action ? lead.form_route : embedded;
  const paths = lead.pending_inquiry?.paths ?? contact?.paths ?? [];
  const forms = [LEAD_FORM_ANCHOR, ...paths.map((form) => form.id)];
  return !forms.includes(part) || formRoute !== path;
}

/**
 * What the accepted content gives a page to show: every heading, subheading and block of the
 * sections the presentation places, its questions and answers where it places them, and a
 * section's own call to action where the presentation asks for one.
 */
function pageContent(
  route: PackageRoute,
  presented: PresentedSection[],
  isNowhere: (href: string, path: string) => boolean,
): string[] {
  const byId = new Map(route.sections.map((section) => [section.section_id, section]));
  return presented.flatMap((unit) => {
    const placed = (unit.content ?? []).flatMap((id) => byId.get(id) ?? []);
    const cta = placed.find((section) => section.cta)?.cta;
    const secondary = ["secondary", "primary_and_secondary", "section_primary"].includes(
      unit.actions ?? "",
    );
    return texts(
      ...placed.flatMap((section) => [section.heading, section.subheading, ...blockTexts(section)]),
      // The shell shows no call to action that only leads to the page it would stand on.
      secondary && cta && !isNowhere(cta.action, route.path) ? cta.label : undefined,
      ...(unit.content?.includes("faqs")
        ? route.faqs.flatMap((faq) => [faq.question, faq.answer])
        : []),
    );
  });
}

/**
 * The spec's facts a page may state. Named one by one: the spec also holds forbidden claims, open
 * questions and briefing notes, and a page that showed one of those would be a defect.
 */
function specTexts(spec: DomainSpec): string[] {
  return texts(
    spec.business_name,
    `${spec.business_name} contact form`,
    ...spec.routes.map((route) => route.title),
    spec.seo_contract?.phone,
    spec.seo_contract?.contact_email,
    spec.conversion_authority?.primary_action,
    spec.conversion_authority?.contact_label,
    ...(spec.footer_groups ?? []).map((group) => group.label),
    spec.seo_contract?.contact_form?.unbound_note,
    ...(spec.seo_contract?.contact_form?.paths ?? []).flatMap((path) => [
      path.label,
      path.heading,
      path.intro,
    ]),
  );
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
  const spec = withLeadForm((read(request.semantic_spec.path) as { body: DomainSpec }).body, root);
  const content = (input(CONTENT_REF_PREFIX) as { payload: StructuredContentPackageV1 }).payload;
  const presentation = (input(PRESENTATION_REF_PREFIX) as { body: PresentationBody }).body;
  const images = (input(IMAGES_REF_PREFIX) as { images?: Array<{ alt?: string }> }).images ?? [];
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
        content: pageContent(
          written.get(normalizeRouteSlug(route.slug)) as PackageRoute,
          presented.get(normalizeRouteSlug(route.slug))?.sections ?? [],
          (href, path) =>
            leadsNowhere(href, normalizeRouteSlug(path), lead, spec.seo_contract?.site_url),
        ),
      })),
      action: actionExpectation(spec, lead),
      site_url: spec.seo_contract?.site_url ?? null,
      copy: {
        texts: [
          ...content.routes.flatMap(packageTexts),
          ...presentationTexts(presentation),
          ...specTexts(spec),
          ...texts(...images.map((image) => image.alt)),
          ...[lead.primary_action, lead.phone_action, lead.email_action].flatMap((action) =>
            action ? [action.label] : [],
          ),
        ],
        package_validation: packageValidation(content),
      },
    },
  };
}
