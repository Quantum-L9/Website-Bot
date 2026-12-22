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
 * The run's structured data. A FAQPage describes the questions one page shows, so it is placed only
 * on the route its key names (`FAQPage:<route>`): one that names a route the DomainSpec does not
 * declare, or a route that already has one, is refused, never guessed or dropped. One that names no
 * route is refused in a redesign build and replaced per route in a COPY build (copyFaqPages). Every
 * other document is site-wide.
 */
export function structuredDataDocument(ctx: Run): StructuredDataDocument {
  const slugs = new Map(
    ctx.domainSpec.routes.map((route) => [normalizeRouteSlug(route.slug), route.slug]),
  );
  const siteWide: object[] = [];
  const perRoute: Record<string, object[]> = {};
  if (ctx.generatedSchemas.has("FAQPage") && ctx.buildIntent === "REDESIGN_IMPROVE")
    fail("the run produced a FAQPage that names no route, so no page can be shown to match it");
  const documents = [...ctx.generatedSchemas].flatMap(([key, document]): [string, object][] =>
    key === "FAQPage" ? copyFaqPages(ctx) : [[key, document]],
  );
  for (const [key, document] of documents) {
    if (SHELL_OWNED.has(key)) continue;
    if (!key.startsWith(ROUTE_FAQ)) {
      siteWide.push(document);
      continue;
    }
    const route = normalizeRouteSlug(key.slice(ROUTE_FAQ.length));
    const slug = slugs.get(route) ?? fail(`FAQPage names unknown route ${route}`);
    if (Object.hasOwn(perRoute, slug)) fail(`route ${route} has more than one FAQPage`);
    perRoute[slug] = [document];
  }
  return {
    schema: STRUCTURED_DATA_SCHEMA,
    client_id: ctx.clientId,
    site_wide: siteWide,
    per_route: perRoute,
  };
}
