// L9_META: layer=test_support, role=redesign_assembly_fixture, status=active, version=1.0.0
//
// WB-GLUE-01 shared fixture: a REDESIGN_IMPROVE build context whose sealed
// WebsiteBuildBlueprint, PageContentContract and StructuredContentPackage
// agree by section identity, with the package's section order deliberately
// shuffled. TEST input only; every business, route, copy and image is synthetic.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import {
  conversionActionKey,
  type PageContentContractArtifact,
  refForArtifact,
  type SEOContentBlueprintArtifact,
  type SEOContentBlueprintV1,
  type StructuredContentRoute,
  sealIntelligenceArtifact,
  type VisualRequirement,
  WEBSITE_INTELLIGENCE_SCHEMAS,
} from "@quantum-l9/bot-interop";
import { compilePageContentContract } from "../../src/intelligence/compile-page-content-contract.js";
import { deriveVisualRequirements } from "../../src/intelligence/WebsiteBuildBlueprintCompiler.js";
import type { BuildContext, DomainSpec } from "../../src/pipeline/BuildContext.js";
import { primaryNavigationFor } from "../../src/services/content/primaryNavigation.js";
import {
  ImageAssetPlanningStage,
  imagePlanningFor,
} from "../../src/stages/ImageAssetPlanningStage.js";
import { StructuredContentProjectionStage } from "../../src/stages/StructuredContentProjectionStage.js";
import { makeRedesignAuthorities, type RedesignRouteFixture } from "../unit/redesign-fixtures.js";
import { prepareCompilerPathFixture } from "./compilerPathFixture.js";
import { attachVerifiedLeadCapture, fixtureContext } from "./siteFactoryFixture.js";

export const LEAD_FORM = "https://forms.example.com/submit";
export const ROUTES: DomainSpec["routes"] = [
  // The spec's component list is NOT the redesign section authority.
  { slug: "/", title: "Home", components: ["hero", "services-overview"] },
  { slug: "/contact", title: "Contact", components: ["contact_form"] },
  { slug: "/services/drains", title: "Drain Services", components: ["prose"] },
];

/** Blueprint order deliberately differs from both the spec list and the package order. */
export const BLUEPRINT: RedesignRouteFixture[] = [
  {
    route_id: "/",
    sections: [
      { section_id: "hero", component_class: "hero", content_slots: ["primary_offer"] },
      { section_id: "how", component_class: "process-steps", content_slots: ["process"] },
      {
        section_id: "repairs",
        component_class: "services-overview",
        content_slots: ["service_overview"],
      },
      {
        section_id: "installs",
        component_class: "services-overview",
        content_slots: ["service_overview"],
      },
      { section_id: "story", component_class: "about-story", content_slots: ["differentiation"] },
      { section_id: "proof", component_class: "trust-signals", content_slots: ["trust"] },
      { section_id: "questions", component_class: "faq-accordion", content_slots: ["faq"] },
      { section_id: "closing", component_class: "cta-banner", content_slots: ["conversion"] },
    ],
  },
  {
    route_id: "/contact",
    sections: [
      { section_id: "form", component_class: "contact-form", content_slots: ["conversion"] },
    ],
  },
  {
    route_id: "/services/drains",
    sections: [{ section_id: "drains", component_class: "prose" }],
  },
];

export function packageRoutes(): StructuredContentRoute[] {
  return [
    {
      route_id: "/",
      path: "/",
      metadata: { title: "Fixture Home", description: "Synthetic home description." },
      // Package order is shuffled relative to the blueprint.
      sections: [
        {
          section_id: "closing",
          heading: "Ready when you are",
          blocks: [{ kind: "paragraph", text: "Closing copy." }],
          cta: { label: "Request a quote", action: "request_quote" },
        },
        {
          section_id: "story",
          eyebrow: "Since 2001",
          heading: "Our story",
          blocks: [
            { kind: "paragraph", text: "We started with one van." },
            { kind: "quote", text: "They fixed it the same day.", attribution: "A. Customer" },
          ],
          cta: { label: "Call now", action: "call_now" },
        },
        {
          section_id: "hero",
          heading: "Fixture Plumbing That Shows Up",
          subheading: "Same-week repairs",
          blocks: [{ kind: "paragraph", text: "Licensed crews across the county." }],
          cta: { label: "See our services", action: "/contact" },
        },
        {
          section_id: "proof",
          heading: "Why neighbors trust us",
          blocks: [{ kind: "bullets", items: ["Licensed", "Insured"] }],
        },
        {
          section_id: "installs",
          heading: "Installations",
          blocks: [{ kind: "bullets", items: ["Water heaters", "Fixtures"] }],
        },
        {
          section_id: "how",
          heading: "How it works",
          blocks: [{ kind: "steps", items: ["Call us", "We inspect", "We fix it"] }],
        },
        {
          section_id: "questions",
          heading: "Questions",
          blocks: [{ kind: "paragraph", text: "Answers to common questions." }],
        },
        {
          section_id: "repairs",
          heading: "Repairs",
          blocks: [{ kind: "bullets", items: ["Leaks", "Clogs"] }],
          cta: { label: "Book a repair", action: "https://external.example.com/book" },
        },
      ],
      faqs: [{ question: "Do you work weekends?", answer: "Yes, by appointment." }],
      internal_links: [
        { target_route_id: "/contact", anchor_text: "Contact our team" },
        { target_route_id: "/nowhere", anchor_text: "Unpublished page" },
      ],
      schema_content_inputs: {},
    },
    {
      route_id: "/contact",
      path: "/contact",
      metadata: { title: "Fixture Contact", description: "Synthetic contact description." },
      sections: [
        {
          section_id: "form",
          heading: "Contact us",
          blocks: [{ kind: "paragraph", text: "Tell us what you need." }],
        },
      ],
      faqs: [],
      internal_links: [],
      schema_content_inputs: {},
    },
    {
      route_id: "/services/drains",
      path: "/services/drains",
      metadata: { title: "Fixture Drains", description: "Synthetic drains description." },
      sections: [
        {
          section_id: "drains",
          heading: "Drain cleaning",
          blocks: [{ kind: "paragraph", text: "Hydro-jetting for stubborn clogs." }],
        },
      ],
      faqs: [],
      internal_links: [],
      schema_content_inputs: {},
    },
  ];
}

/** Compile the fixture blueprint through the production contract compiler. */
function compileFixtureContract(
  ctx: BuildContext,
  websiteBlueprint: NonNullable<BuildContext["websiteBlueprint"]>,
): PageContentContractArtifact {
  const landscapeRef = websiteBlueprint.payload.provenance.competitive_landscape_ref;
  if (!landscapeRef) throw new Error("fixture blueprint has no market authority");
  const seoPayload: SEOContentBlueprintV1 = {
    schema: WEBSITE_INTELLIGENCE_SCHEMAS.seoContentBlueprint,
    competitive_landscape_ref: landscapeRef,
    batch_size: 4,
    batch_count: Math.ceil(websiteBlueprint.payload.routes.length / 4),
    routes: websiteBlueprint.payload.routes.map((route) => ({
      route_id: route.route_id,
      path: route.path,
      search_intent: { primary: route.purpose, secondary: [], journey_stage: "commercial" },
      targets: { primary_query: route.purpose, supporting_queries: [], topics: [], entities: [] },
      requirements: [],
      competitive_gaps: [],
      internal_links: [],
      aeo_geo: { answer_targets: [], schema_requirements: [] },
      metadata: { title_requirements: [], description_requirements: [] },
      forbidden_claims: [],
      acceptance_tests: [],
    })),
  };
  const seoBlueprint: SEOContentBlueprintArtifact = sealIntelligenceArtifact({
    artifact_type: "seo_content_blueprint",
    client_id: ctx.clientId,
    build_id: ctx.buildId,
    producer: { repo: "SEO-Bot", version: "1.0.0" },
    produced_at: "2026-11-06T00:00:00.000Z",
    payload: seoPayload,
  });
  const primaryAction = ctx.domainSpec.conversion_authority?.primary_action?.trim();
  const actionKeys = [
    ...new Set(
      [primaryAction, websiteBlueprint.payload.conversion.primary_action]
        .filter((value): value is string => Boolean(value))
        .map((value) => conversionActionKey(value))
        .filter(Boolean),
    ),
  ];
  const payload = compilePageContentContract({
    websiteBlueprint,
    seoBlueprint,
    businessFacts: [],
    compilerVersion: "fixture-parity",
    primaryNavigationLabels: primaryNavigationFor({ routes: ctx.domainSpec.routes }).map(
      (item) => item.label,
    ),
    ...(primaryAction && actionKeys.length > 0
      ? { primaryCta: { label: primaryAction, action_keys: actionKeys } }
      : {}),
  });
  return sealIntelligenceArtifact({
    artifact_type: "page_content_contract",
    client_id: ctx.clientId,
    build_id: ctx.buildId,
    producer: { repo: "Website-Bot", version: "fixture-parity" },
    produced_at: "2026-11-06T00:00:00.000Z",
    input_refs: [refForArtifact(websiteBlueprint), refForArtifact(seoBlueprint)],
    payload,
  });
}

export function pngBytes(seed: string): Buffer {
  const base = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const data = Buffer.concat([
    Buffer.from("tEXt", "ascii"),
    Buffer.from(`seed\0${seed}`, "latin1"),
  ]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length - 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(data));
  return Buffer.concat([
    base.subarray(0, base.length - 12),
    length,
    data,
    crc,
    base.subarray(base.length - 12),
  ]);
}

export const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

export interface RedesignFixtureOptions {
  routes?: (routes: StructuredContentRoute[]) => StructuredContentRoute[];
  blueprint?: RedesignRouteFixture[];
  provided?: Array<{ id: string; intendedPlacement?: string; altText?: string }>;
  /** Blueprint visual requirements; derived from the blueprint routes when absent. */
  visualRequirements?: VisualRequirement[];
  /** Whether the spec allows image generation (default false). */
  generation?: boolean;
  /**
   * Compile the page-content contract through the real compiler instead of the
   * hand-built fixture contract. Used by the producer-renderer parity test so
   * the rendered page sees the same quality rules production compiles.
   */
  realContract?: boolean;
}

export async function redesignContext(options: RedesignFixtureOptions = {}): Promise<BuildContext> {
  const ctx = fixtureContext({
    business_name: "Example Fixture Plumbing Co.",
    routes: ROUTES,
    seo_contract: { site_url: "glue.example.com", lead_form_action: LEAD_FORM },
    conversion_authority: {
      primary_action: "Request a quote",
      secondary_actions: [],
      cta_library: [],
    },
  } as Partial<DomainSpec>);
  // The fixture's CTA expectations assume a verified lead receiver.
  attachVerifiedLeadCapture(ctx);
  ctx.buildIntent = "REDESIGN_IMPROVE";
  ctx.generatedContent.clear();
  const blueprint = options.blueprint ?? BLUEPRINT;
  const authorities = makeRedesignAuthorities(blueprint, { primaryAction: "request_quote" });
  ctx.websiteBlueprint = authorities.websiteBlueprint;
  const pageContentContract = options.realContract
    ? compileFixtureContract(ctx, authorities.websiteBlueprint)
    : authorities.pageContentContract;
  ctx.pageContentContract = pageContentContract;
  if (options.provided) {
    const dir = mkdtempSync(join(tmpdir(), "glue-assets-"));
    const visualRequirements =
      options.visualRequirements ?? deriveVisualRequirements(ctx.websiteBlueprint.payload.routes);
    ctx.websiteBlueprint = makeRedesignAuthorities(blueprint, {
      primaryAction: "request_quote",
      visualRequirements,
    }).websiteBlueprint;
    ctx.domainSpec.assets = {
      generation: { enabled: options.generation === true },
      providedImages: options.provided.map((image) => {
        const path = join(dir, `${image.id}.png`);
        writeFileSync(path, pngBytes(image.id));
        return { ...image, path };
      }),
    };
  }
  const routes = (options.routes ?? ((value) => value))(packageRoutes());
  ctx.structuredContentPackage = sealIntelligenceArtifact({
    artifact_type: "structured_content_package",
    client_id: ctx.clientId,
    build_id: ctx.buildId,
    producer: { repo: "SEO-Bot", version: "1.0.0" },
    produced_at: "2026-11-06T00:00:00.000Z",
    payload: {
      schema: WEBSITE_INTELLIGENCE_SCHEMAS.structuredContentPackage,
      page_content_contract_ref: {
        artifact_type: "page_content_contract",
        artifact_id: pageContentContract.artifact_id,
        payload_digest: pageContentContract.integrity.payload_digest,
      },
      routes,
      validation: {
        seo_blueprint_passed: true,
        contract_passed: true,
        unsupported_claims: [],
        failed_requirements: [],
      },
      route_evidence: [],
    },
  });
  await new StructuredContentProjectionStage().run(ctx);
  if (options.provided) {
    const { requestPath } = prepareCompilerPathFixture(ctx);
    await new ImageAssetPlanningStage(imagePlanningFor({ requestPath })).run(ctx);
  }
  return ctx;
}

export function page(ctx: BuildContext, slug: string): string {
  const path = slug === "/" ? "src/pages/index.astro" : `src/pages${slug}/index.astro`;
  const source = readFileSync(join(ctx.outputDir, path), "utf-8");
  const sitePath = join(ctx.outputDir, "src/data/site.ts");
  // Compiler-path pages select copy from src/data/site.ts at render time.
  return existsSync(sitePath) ? `${source}\n${readFileSync(sitePath, "utf-8")}` : source;
}

export interface EmittedSection {
  sectionId: string;
  name: string;
  layout: string | null;
  content: string;
  structured: {
    sectionId: string;
    eyebrow?: string;
    heading?: string;
    blocks: unknown[];
    cta: { label: string; href: string } | null;
    serviceCards?: boolean;
    faqs?: Array<{ question: string; answer: string }>;
  };
  imagePlacement: string | null;
}

function parseSiteExport<T>(siteSource: string, name: string): T | undefined {
  const dataMarker = new RegExp(`const ${name}Data = `).exec(siteSource);
  const exportMarker = new RegExp(`export const ${name}(?:: [^=]+)? = `).exec(siteSource);
  const marker = dataMarker ?? exportMarker;
  if (!marker) return undefined;
  const start = marker.index + marker[0].length;
  const opener = siteSource[start];
  if (opener !== "[" && opener !== "{") return undefined;
  const closer = opener === "[" ? "]" : "}";
  let depth = 0;
  for (let i = start; i < siteSource.length; i++) {
    const char = siteSource[i];
    if (char === opener) depth += 1;
    else if (char === closer) {
      depth -= 1;
      if (depth === 0) return JSON.parse(siteSource.slice(start, i + 1)) as T;
    }
  }
  return undefined;
}

export function sections(source: string): EmittedSection[] {
  const match = /const sections = ([\s\S]*?) as const;\n/.exec(source);
  if (match) return JSON.parse(match[1]) as EmittedSection[];
  // Compiler-path pages select sections at render time from src/data/site.ts.
  const route = /const routePath = "([^"]+)";/.exec(source)?.[1];
  assert.ok(route, "generated page declares its sections");
  const content = parseSiteExport<
    Array<{
      path: string;
      sections: Array<{
        section_id: string;
        heading?: string;
        blocks?: unknown[];
        faqs?: Array<{ question: string; answer: string }>;
        cta?: { label: string; action: string };
      }>;
      faqs?: Array<{ question: string; answer: string }>;
    }>
  >(source, "content");
  const presentation = parseSiteExport<{
    routes?: Array<{ route: string; sections?: Array<{ content?: string[] }> }>;
  }>(source, "presentation");
  const page = content?.find((entry) => entry.path === route);
  const byId = new Map((page?.sections ?? []).map((section) => [section.section_id, section]));
  const presented =
    presentation?.routes
      ?.find((entry) => entry.route === route)
      ?.sections?.flatMap((section) => section.content ?? [])
      .filter((id) => id !== "faqs") ?? [];
  const ordered = (presented.length ? presented : [...byId.keys()])
    .map((id) => byId.get(id))
    .filter((section): section is NonNullable<typeof section> => Boolean(section));
  return ordered.map((section) => ({
    sectionId: section.section_id,
    name: section.section_id,
    layout: null,
    content: section.heading ?? "",
    structured: {
      sectionId: section.section_id,
      heading: section.heading,
      blocks: section.blocks ?? [],
      cta: section.cta ? { label: section.cta.label, href: section.cta.action } : null,
      faqs:
        section.faqs ??
        (page?.faqs &&
        (section.section_id.includes("question") || section.section_id.includes("faq"))
          ? page.faqs
          : undefined),
    },
    imagePlacement: null,
  }));
}

/**
 * Campaign 10 F-008: the fixture with a second FAQ section, on
 * /services/drains, carrying `faqs`, so two routes render an FAQ (the home
 * route's FAQ section already does).
 */
export function drainFaqContext(
  faqs: StructuredContentRoute["faqs"],
  options: Omit<RedesignFixtureOptions, "blueprint" | "routes"> = {},
): Promise<BuildContext> {
  const blueprint: RedesignRouteFixture[] = BLUEPRINT.map((route) =>
    route.route_id === "/services/drains"
      ? {
          ...route,
          sections: [
            ...route.sections,
            { section_id: "drain-questions", component_class: "faq", content_slots: ["faq"] },
          ],
        }
      : route,
  );
  return redesignContext({
    ...options,
    blueprint,
    routes: (routes) =>
      routes.map((route) =>
        route.route_id === "/services/drains"
          ? {
              ...route,
              sections: [
                ...route.sections,
                { section_id: "drain-questions", heading: "Drain questions", blocks: [] },
              ],
              faqs,
              schema_content_inputs: { ...route.schema_content_inputs, faq: true },
            }
          : route,
      ),
  });
}
