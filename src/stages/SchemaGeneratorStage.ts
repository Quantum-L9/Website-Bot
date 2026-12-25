// L9_META: layer=stage, role=schema_generator, stage_index=5, status=active, version=2.1.0
import { createModuleLogger } from "../core/logger.js";
import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import {
  declaredSiteUrl,
  localBusinessDocuments,
  serviceDocument,
  siteIdentityDocuments,
} from "../realization/businessEntities.js";
import { routeBreadcrumbs } from "../realization/structuredDataInput.js";
import { getSection } from "../services/content/sectionContent.js";
import {
  normalizeComponentName,
  normalizeRouteSlug,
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
  version = "3.1.0";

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
    const { domainSpec, structuredContentPackage } = ctx;
    const documents: [string, object][] = [
      ...siteIdentityDocuments(domainSpec),
      ...localBusinessDocuments(domainSpec, structuredContentPackage?.payload.routes),
      ["ServiceArea", serviceDocument(domainSpec)],
      ...routeBreadcrumbs(domainSpec.routes, declaredSiteUrl(domainSpec)),
    ];
    for (const [key, document] of documents) ctx.generatedSchemas.set(key, document);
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
    logger.info({ schemas: [...ctx.generatedSchemas.keys()] }, "Schema generation complete");
  }
}
