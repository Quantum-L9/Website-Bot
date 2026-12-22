// L9_META: layer=stage, role=redesign_schema_serializer, status=active, version=1.0.0
//
// Campaign 7 R10: under REDESIGN_IMPROVE final JSON-LD serialization is
// deterministic. Inputs are VerifiedBusinessFacts (spec-derived), the
// StructuredContentPackage (FAQ content authority), and route structure.
// Zero LLM calls — the legacy LLM-backed SchemaGeneratorStage is NOT in the
// redesign execution plan.

import { createModuleLogger } from "../core/logger.js";
import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { rendersRouteFaqs } from "../pipeline/sectionClasses.js";
import {
  normalizeComponentName,
  normalizeRouteSlug,
  normalizeSiteUrl,
} from "../validation/validate-generated-site.js";

const logger = createModuleLogger("stage:redesign-schema-serializer");

type ContentPackage = NonNullable<BuildContext["structuredContentPackage"]>;

export class RedesignSchemaSerializerStage implements Stage {
  name = "redesign-schema-serializer";
  version = "1.4.0";

  async run(ctx: BuildContext): Promise<void> {
    if (ctx.buildIntent !== "REDESIGN_IMPROVE") {
      logger.info({ intent: ctx.buildIntent }, "not a redesign build; serializer skipped");
      return;
    }
    if (ctx.dryRun) {
      logger.info("[dry-run] Would serialize deterministic JSON-LD schemas");
      return;
    }
    const contentPackage = ctx.structuredContentPackage;
    if (!contentPackage) {
      throw new BuildError(
        "REDESIGN_PIPELINE_INCOMPLETE",
        "redesign-schema-serializer requires the accepted StructuredContentPackage",
      );
    }
    ctx.redesignCounters ??= {
      pageContentContractLlmCalls: 0,
      legacyContentGenerationCalls: 0,
      redesignSchemaLlmCalls: 0,
    };

    this.buildCoreSchemas(ctx, contentPackage);
    this.buildFaqSchema(ctx, contentPackage);
    // Runtime proof for the receipt: this path performed zero LLM calls.
    if (ctx.redesignCounters.redesignSchemaLlmCalls !== 0) {
      throw new BuildError(
        "FORBIDDEN_LLM_OPERATION",
        `redesign schema serialization performed ${ctx.redesignCounters.redesignSchemaLlmCalls} LLM call(s); required count is 0`,
      );
    }
    logger.info(
      {
        schemas: [...ctx.generatedSchemas.keys()],
        llmCalls: ctx.redesignCounters.redesignSchemaLlmCalls,
      },
      "Deterministic schema serialization complete (0 LLM calls)",
    );
  }

  private buildCoreSchemas(ctx: BuildContext, contentPackage: ContentPackage): void {
    // SEO-Bot owns what the site may claim: a type every route opts out of is not produced, as a
    // route's `faq: false` already omits its FAQPage. An input the package leaves out opts out of
    // nothing.
    const admits = (input: "service" | "local_business") =>
      contentPackage.payload.routes.some((route) => route.schema_content_inputs[input] !== false);
    const { business_name, vertical, geography } = ctx.domainSpec;
    const seo = ctx.domainSpec.seo_contract ?? {};
    const siteUrl =
      typeof seo.site_url === "string" && seo.site_url.trim().length > 0
        ? normalizeSiteUrl(seo.site_url)
        : "";
    // An absent phone is an honest absence, not an empty value: the
    // placeholder scan rejects empty schema values ("telephone":""), and a
    // client without a verified phone (live run: quantumaipartners_com)
    // must serialize schemas that omit the field entirely.
    const phone =
      typeof seo.phone === "string" && seo.phone.trim().length > 0 ? seo.phone : undefined;

    ctx.generatedSchemas.set("Organization", {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: business_name,
      url: siteUrl,
      contactPoint: {
        "@type": "ContactPoint",
        ...(phone ? { telephone: phone } : {}),
        contactType: "customer service",
        areaServed: geography.states,
      },
    });
    // Campaign 10: the discoverability contract requires a WebSite node, and
    // it may state only facts the site spec declares (name and URL).
    ctx.generatedSchemas.set("WebSite", {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: business_name,
      url: siteUrl,
    });
    if (admits("local_business")) {
      ctx.generatedSchemas.set("LocalBusiness", {
        "@context": "https://schema.org",
        "@type": "LocalBusiness",
        name: business_name,
        description: `${vertical} services in ${geography.states.join(", ")}`,
        url: siteUrl,
        ...(phone ? { telephone: phone } : {}),
        address: {
          "@type": "PostalAddress",
          addressRegion: geography.primary_state,
          addressCountry: "US",
        },
        areaServed: geography.states.map((state) => ({ "@type": "State", name: state })),
      });
    }
    if (admits("service")) {
      ctx.generatedSchemas.set("ServiceArea", {
        "@context": "https://schema.org",
        "@type": "Service",
        name: `${business_name} — ${vertical}`,
        provider: { "@type": "Organization", name: business_name },
        serviceType: vertical,
        areaServed: geography.states.map((state) => ({
          "@type": "AdministrativeArea",
          name: state,
        })),
      });
    }
    ctx.generatedSchemas.set("BreadcrumbList", {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: ctx.domainSpec.routes.map((route, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: route.title,
        item: `${siteUrl}${route.slug}`,
      })),
    });
  }

  private buildFaqSchema(ctx: BuildContext, contentPackage: ContentPackage): void {
    // Only the complete pairs actually rendered by each route belong in its JSON-LD.
    // Remove stale entries before rebuilding from the current accepted package.
    for (const key of ctx.generatedSchemas.keys()) {
      if (key === "FAQPage" || key.startsWith("FAQPage:")) ctx.generatedSchemas.delete(key);
    }
    const visible = faqRenderingRoutes(ctx);
    for (const route of contentPackage.payload.routes) {
      if (route.schema_content_inputs.faq === false) continue;
      if (!visible.has(route.route_id)) {
        if (route.faqs.length > 0)
          logger.warn(
            { route_id: route.route_id, faqs: route.faqs.length },
            "route FAQs are not rendered (no FAQ section); omitted from FAQPage",
          );
        continue;
      }
      const faqs = route.faqs.filter((faq) => faq.question.trim() && faq.answer.trim());
      if (faqs.length === 0) continue;
      ctx.generatedSchemas.set(`FAQPage:${normalizeRouteSlug(route.route_id)}`, {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: faqs.map((faq) => ({
          "@type": "Question",
          name: faq.question,
          acceptedAnswer: { "@type": "Answer", text: faq.answer },
        })),
      });
    }
  }
}

/** Route ids whose blueprint plans a section rendered by the FAQ component. */
export function faqRenderingRoutes(
  ctx: Partial<Pick<BuildContext, "websiteBlueprint">>,
): Set<string> {
  const routes = ctx.websiteBlueprint?.payload.routes ?? [];
  return new Set(
    routes
      .filter((route) =>
        route.sections.some((section) => {
          try {
            return rendersRouteFaqs(normalizeComponentName(section.component_class));
          } catch {
            return false;
          }
        }),
      )
      .map((route) => route.route_id),
  );
}
