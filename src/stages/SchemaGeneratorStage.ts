// L9_META: layer=stage, role=schema_generator, stage_index=5, status=active, version=2.1.0
import { createModuleLogger } from "../core/logger.js";
import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { getSection } from "../services/content/sectionContent.js";
import {
  normalizeComponentName,
  normalizeRouteSlug,
  normalizeSiteUrl,
} from "../validation/validate-generated-site.js";

const logger = createModuleLogger("stage:schema-generator");

/**
 * Campaign 10 P-6: the complete FAQ pairs of the accepted typed FAQ sections
 * (ContentGenerationStage output: ported source copy or generated copy the
 * content authority accepted), in route and component order, first occurrence
 * of a question kept. Only complete pairs render (Faq.astro), so only those are
 * described. No other source feeds FAQPage.
 */
export function acceptedFaqPairs(ctx: BuildContext): Array<{ question: string; answer: string }> {
  const pairs: Array<{ question: string; answer: string }> = [];
  const seen = new Set<string>();
  for (const route of ctx.domainSpec.routes) {
    for (const component of route.components) {
      if (normalizeComponentName(component) !== "faq") continue;
      const section =
        getSection(ctx.generatedContent, `${route.slug}:${component}`) ??
        getSection(ctx.generatedContent, `${normalizeRouteSlug(route.slug)}:${component}`);
      for (const faq of section?.faqs ?? []) {
        const key = faq.question.trim().toLowerCase();
        if (!key || !faq.answer.trim() || seen.has(key)) continue;
        seen.add(key);
        pairs.push({ question: faq.question, answer: faq.answer });
      }
    }
  }
  return pairs;
}

export class SchemaGeneratorStage implements Stage {
  name = "schema-generator";
  version = "3.0.0";

  async run(ctx: BuildContext): Promise<void> {
    // Campaign 7 R10 tripwire: the LLM-backed schema generator must never
    // govern final schema under REDESIGN_IMPROVE (deterministic serializer
    // owns that path).
    if (ctx.buildIntent === "REDESIGN_IMPROVE") {
      throw new BuildError(
        "FORBIDDEN_LLM_OPERATION",
        "legacy SchemaGeneratorStage must not run under REDESIGN_IMPROVE (RedesignSchemaSerializerStage is the deterministic schema authority)",
      );
    }
    if (ctx.dryRun) {
      logger.info("[dry-run] Would generate JSON-LD schemas");
      return;
    }
    const { business_name, vertical, geography } = ctx.domainSpec;
    const seo = ctx.domainSpec.seo_contract ?? {};
    const siteUrl =
      typeof seo.site_url === "string" && seo.site_url.trim().length > 0
        ? normalizeSiteUrl(seo.site_url)
        : "";
    const phone = typeof seo.phone === "string" ? seo.phone : "";
    ctx.generatedSchemas.set("Organization", {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: business_name,
      url: siteUrl,
      contactPoint: {
        "@type": "ContactPoint",
        telephone: phone,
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
    ctx.generatedSchemas.set("LocalBusiness", {
      "@context": "https://schema.org",
      "@type": "LocalBusiness",
      name: business_name,
      description: `${vertical} services in ${geography.states.join(", ")}`,
      url: siteUrl,
      telephone: phone,
      address: {
        "@type": "PostalAddress",
        addressRegion: geography.primary_state,
        addressCountry: "US",
      },
      areaServed: geography.states.map((state) => ({ "@type": "State", name: state })),
    });
    ctx.generatedSchemas.set("ServiceArea", {
      "@context": "https://schema.org",
      "@type": "Service",
      name: `${business_name} — ${vertical}`,
      provider: { "@type": "Organization", name: business_name },
      serviceType: vertical,
      areaServed: geography.states.map((state) => ({ "@type": "AdministrativeArea", name: state })),
    });
    // P-6: FAQ content comes from the content authority only, never from a
    // separate LLM call or crawled pairs the accepted content does not render.
    const faqs = acceptedFaqPairs(ctx);
    if (faqs.length > 0) {
      ctx.generatedSchemas.set("FAQPage", {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: faqs.map((faq) => ({
          "@type": "Question",
          name: faq.question,
          acceptedAnswer: { "@type": "Answer", text: faq.answer },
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
    logger.info({ schemas: [...ctx.generatedSchemas.keys()] }, "Schema generation complete");
  }
}
