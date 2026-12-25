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
  declaredSiteUrl,
  localBusinessDocuments,
  serviceDocument,
  siteIdentityDocuments,
} from "../realization/businessEntities.js";
import { routeBreadcrumbs } from "../realization/structuredDataInput.js";
import {
  normalizeComponentName,
  normalizeRouteSlug,
} from "../validation/validate-generated-site.js";

const logger = createModuleLogger("stage:redesign-schema-serializer");

type ContentPackage = NonNullable<BuildContext["structuredContentPackage"]>;

export class RedesignSchemaSerializerStage implements Stage {
  name = "redesign-schema-serializer";
  version = "1.5.0";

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
    // SEO-Bot owns what the site may claim: a Service every route opts out of is not produced, as a
    // route's `faq: false` omits its FAQPage and `local_business: false` its offices. An input the
    // package leaves out opts out of nothing.
    const offersService = contentPackage.payload.routes.some(
      (route) => route.schema_content_inputs.service !== false,
    );
    const { domainSpec } = ctx;
    // What an earlier run of this stage placed on a page is rebuilt from this package.
    for (const key of ctx.generatedSchemas.keys())
      if (/^(WebPage|BreadcrumbList):/.test(key)) ctx.generatedSchemas.delete(key);
    const documents = [
      ...siteIdentityDocuments(domainSpec),
      ...localBusinessDocuments(domainSpec, contentPackage.payload.routes),
      ...routeBreadcrumbs(domainSpec.routes, declaredSiteUrl(domainSpec)),
    ];
    for (const [key, document] of documents) ctx.generatedSchemas.set(key, document);
    if (offersService) ctx.generatedSchemas.set("ServiceArea", serviceDocument(domainSpec));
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
