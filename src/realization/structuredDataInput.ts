// L9_META: layer=realization, role=structured_data_input, status=active, version=1.0.0
//
// Legacy responsibility R-05 (witness M5-WIT-G06): the JSON-LD a run's schema stage produced
// (ctx.generatedSchemas, from SchemaGeneratorStage or RedesignSchemaSerializerStage) reaches a
// compiler-realized site only through this input. It publishes them as the
// `website-bot.structured-data/<client>` semantic input the templates bind: the documents every
// page carries, and the ones that belong to a single route. The placement rules are the retired
// assembler's (placeSchema and placeCopyFaqPage, Campaign 10 F-008).

import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { rendersRouteFaqs } from "../pipeline/sectionClasses.js";
import {
  normalizeComponentName,
  normalizeRouteSlug,
} from "../validation/validate-generated-site.js";

export const STRUCTURED_DATA_SCHEMA = "website-bot.structured-data/v1";
export const STRUCTURED_DATA_REF_PREFIX = "website-bot.structured-data/";

/** The site identity the shell layout renders itself, from the DomainSpec, on every page. */
const SHELL_OWNED = new Set(["Organization", "WebSite"]);
const ROUTE_FAQ = "FAQPage:";
const ROUTE_BREADCRUMB = "BreadcrumbList:";
/** Types that describe one page, so their key names its route: `<type>:<route>`. */
const ROUTE_SCOPED = ["FAQPage", "BreadcrumbList", "WebPage"];

export interface StructuredDataDocument {
  schema: typeof STRUCTURED_DATA_SCHEMA;
  client_id: string;
  /** Every page carries these. */
  site_wide: object[];
  /** One route's own documents, by the slug the DomainSpec declares. A route with none is absent. */
  per_route: Record<string, object[]>;
}

const fail = (message: string): never => {
  throw new BuildError("COMPILER_REALIZATION_FAILED", message);
};

type Run = Pick<
  BuildContext,
  "buildIntent" | "clientId" | "domainSpec" | "generatedSchemas" | "structuredContentPackage"
>;

/**
 * Each indexable page's own trail, keyed `BreadcrumbList:<route>`: the home page, the declared
 * indexable pages above it in its path, then the page. An ancestor the site does not have is left
 * out, never invented. The home page has no trail, and a site without a URL has none at all: an item
 * needs the absolute address the page is canonical at.
 */
export function routeBreadcrumbs(
  routes: BuildContext["domainSpec"]["routes"],
  siteUrl: string,
): [string, object][] {
  if (!siteUrl) return [];
  const titles = new Map(
    routes
      .filter((route) => route.noindex !== true)
      .map((route) => [normalizeRouteSlug(route.slug), route.title]),
  );
  return [...titles.keys()].flatMap((path): [string, object][] => {
    const segments = path.split("/").filter(Boolean);
    const trail = [
      "/",
      ...segments.map((_, index) => `/${segments.slice(0, index + 1).join("/")}`),
    ].filter((step) => titles.has(step));
    if (trail.length < 2) return [];
    const document = {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: trail.map((step, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: titles.get(step),
        item: `${siteUrl}${step === "/" ? "/" : `${step}/`}`,
      })),
    };
    return [[`${ROUTE_BREADCRUMB}${path}`, document]];
  });
}

/**
 * A COPY build's FAQPage documents, by route. SchemaGeneratorStage produces one FAQPage for the whole
 * site, from a separate call, and it can describe questions no page shows, so it is never placed as
 * produced. Each route with a FAQ section gets one that describes exactly the complete pairs of the
 * content package its page renders; a route that shows none gets none.
 */
function copyFaqPages(ctx: Run): [string, object][] {
  const content = new Map(
    ctx.structuredContentPackage?.payload.routes.map((route) => [
      normalizeRouteSlug(route.path),
      route,
    ]),
  );
  return ctx.domainSpec.routes.flatMap((route): [string, object][] => {
    const page = content.get(normalizeRouteSlug(route.slug));
    if (page?.schema_content_inputs?.faq === false) return [];
    if (!route.components.some((name) => rendersRouteFaqs(normalizeComponentName(name)))) return [];
    const pairs = (page?.faqs ?? []).filter((faq) => faq.question.trim() && faq.answer.trim());
    if (pairs.length === 0) return [];
    const document = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: pairs.map((faq) => ({
        "@type": "Question",
        name: faq.question,
        acceptedAnswer: { "@type": "Answer", text: faq.answer },
      })),
    };
    return [[`${ROUTE_FAQ}${route.slug}`, document]];
  });
}

/**
 * The run's structured data. A FAQPage describes the questions one page shows, a BreadcrumbList one
 * page's place and a WebPage the offices one page names, so each is placed only on the route
 * its key names (`FAQPage:<route>`): one that names a route the DomainSpec does not declare, or a route that already has one of its type, is
 * refused, never guessed or dropped. One that names no route is refused, except a COPY build's
 * FAQPage, which is replaced per route (copyFaqPages). Every other document is site-wide.
 */
export function structuredDataDocument(ctx: Run): StructuredDataDocument {
  const slugs = new Map(
    ctx.domainSpec.routes.map((route) => [normalizeRouteSlug(route.slug), route.slug]),
  );
  const siteWide: object[] = [];
  const perRoute: Record<string, object[]> = {};
  for (const type of ROUTE_SCOPED) {
    if (type === "FAQPage" && ctx.buildIntent !== "REDESIGN_IMPROVE") continue;
    if (ctx.generatedSchemas.has(type))
      fail(`the run produced a ${type} that names no route, so no page can be shown to match it`);
  }
  const placed = new Set<string>();
  const documents = [...ctx.generatedSchemas].flatMap(([key, document]): [string, object][] =>
    key === "FAQPage" ? copyFaqPages(ctx) : [[key, document]],
  );
  for (const [key, document] of documents) {
    if (SHELL_OWNED.has(key)) continue;
    const type = ROUTE_SCOPED.find((name) => key.startsWith(`${name}:`));
    if (!type) {
      siteWide.push(document);
      continue;
    }
    const route = normalizeRouteSlug(key.slice(type.length + 1));
    const slug = slugs.get(route) ?? fail(`${type} names unknown route ${route}`);
    if (placed.has(`${type}:${route}`)) fail(`route ${route} has more than one ${type}`);
    placed.add(`${type}:${route}`);
    perRoute[slug] = [...(perRoute[slug] ?? []), document];
  }
  return {
    schema: STRUCTURED_DATA_SCHEMA,
    client_id: ctx.clientId,
    site_wide: siteWide,
    per_route: perRoute,
  };
}
