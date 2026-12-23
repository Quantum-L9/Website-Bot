// L9_META: layer=test, role=compiler_path_fixture, status=active, version=1.0.0
//
// Campaign 11 M5-RET-ASM: SiteAssemblerStage is a tombstone. Tree-producer tests
// that used to call `new SiteAssemblerStage().run(ctx)` realize the same fixture
// through CompilerRealizationStage, on the committed ci-test-client compile
// request as the template. Run inputs (DomainSpec path, accepted content
// package) are filled from the fixture when the test did not already supply them.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ContentBlock, StructuredContentPackageArtifact } from "@quantum-l9/bot-interop";
import { parse, stringify } from "yaml";
import { renderPresentationEnvelope } from "../../scripts/generate-presentation-envelope.js";
import { renderSemanticSpecEnvelope } from "../../scripts/generate-semantic-spec.js";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import type { Stage } from "../../src/pipeline/PipelineRunner.js";
import { resolveSectionRenderer } from "../../src/pipeline/sectionClasses.js";
import { emptyRedirects, REDIRECTS_REF_PREFIX } from "../../src/realization/redirects.js";
import { COMPILER_ROOT_ENV } from "../../src/realization/semanticCompiler.js";
import { getSection } from "../../src/services/content/sectionContent.js";
import { CompilerRealizationStage } from "../../src/stages/CompilerRealizationStage.js";
import {
  normalizeComponentName,
  pagePathForRoute,
} from "../../src/validation/validate-generated-site.js";
import { attachVerifiedLeadCapture } from "./siteFactoryFixture.js";

const ROOT = process.cwd();
const TEMPLATE_CLIENT = "ci-test-client";
const TEMPLATE_REQUEST = "semantic/sce-gdr-02/ci-test-client.v1.compile-request.yaml";
const CONTENT_PACKAGE = "fixtures/ci-test-client/structured-content.json";
const PAGE_TEMPLATE_PATH = "templates/sce-gdr-02/src/pages/page.astro.template";
const PRESENTATION_TEMPLATE =
  "semantic/sce-gdr-02/presentation/ci-test-client.v1.presentation.yaml";
const PRESENTATION_SCHEMA = "schemas/presentation-spec.schema.json";
const DOMAIN_SCHEMA = "schemas/domain-spec.schema.json";
const SECTION_ID = /^[a-z0-9]+(-[a-z0-9]+){0,7}$/;
const CLIENT_ID = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const FONT_FAMILY = /^[A-Z][A-Za-z0-9]{0,30}( [A-Za-z0-9]{1,30}){0,3}$/;
const HEX = /^#([0-9a-fA-F]{6})$/;

interface CompileRequestTemplate {
  semantic_spec: { ref: string; [key: string]: unknown };
  semantic_inputs?: Array<{ ref: string; [key: string]: unknown }>;
  outputs: Array<{
    id: string;
    path: string;
    binding_chain?: string[];
    target_ir_contract?: string;
    template?: { path: string; digest: string };
    values?: Record<string, unknown>;
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
}

function fixtureDir(ctx: BuildContext): string {
  return join("build", "issue-502-fixtures", ctx.buildId);
}

function rewriteRef(value: string, from: string, to: string): string {
  return value.replaceAll(`/${from}.v1`, `/${to}.v1`).replace(new RegExp(`/${from}$`), `/${to}`);
}

function rewriteClientRefs(node: unknown, from: string, to: string): unknown {
  if (Array.isArray(node)) return node.map((item) => rewriteClientRefs(item, from, to));
  if (node && typeof node === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === "path") out[key] = value;
      else if (key === "ref" && typeof value === "string") out[key] = rewriteRef(value, from, to);
      else if (key === "source" && typeof value === "string")
        out[key] = rewriteRef(value, from, to);
      else out[key] = rewriteClientRefs(value, from, to);
    }
    return out;
  }
  return node;
}

function importPrefix(slug: string): string {
  if (slug === "/") return "../";
  const depth = slug.split("/").filter(Boolean).length;
  return "../".repeat(depth + 1);
}

function pageOutputs(
  template: CompileRequestTemplate,
  routes: BuildContext["domainSpec"]["routes"],
): CompileRequestTemplate["outputs"] {
  const pageDigest =
    template.outputs.find((output) => output.template?.path === PAGE_TEMPLATE_PATH)?.template
      ?.digest ?? "";
  const kept = template.outputs.filter(
    (output) =>
      !(output.path.startsWith("src/pages/") && output.path.endsWith("/index.astro")) &&
      output.path !== "src/pages/index.astro",
  );
  const pages = routes.map((route) => {
    const path = pagePathForRoute(route.slug);
    return {
      id: path,
      path,
      binding_chain: ["l9.binding/templated-text@1"],
      target_ir_contract: "l9.target-ir/templated-text@1",
      template: { path: PAGE_TEMPLATE_PATH, digest: pageDigest },
      values: {
        route_path: { $literal: route.slug },
        import_prefix: { $literal: importPrefix(route.slug) },
      },
    };
  });
  return [...kept, ...pages];
}

function sectionBlocks(section: {
  heading?: string;
  paragraphs: string[];
  steps: string[];
  badges: string[];
}): Array<{ kind: string; text?: string; items?: string[] }> {
  const blocks: Array<{ kind: string; text?: string; items?: string[] }> = [];
  for (const text of section.paragraphs) blocks.push({ kind: "paragraph", text });
  if (section.steps.length) blocks.push({ kind: "steps", items: section.steps });
  if (section.badges.length) blocks.push({ kind: "bullets", items: section.badges });
  // Presentation fold asks for a lede paragraph on the first section.
  if (!blocks.some((block) => block.kind === "paragraph") && section.heading)
    blocks.unshift({ kind: "paragraph", text: section.heading });
  return blocks;
}

function adaptContentPackage(ctx: BuildContext): StructuredContentPackageArtifact {
  const raw = JSON.parse(readFileSync(join(ROOT, CONTENT_PACKAGE), "utf8")) as {
    seal: { client_id: string };
    payload: {
      routes: Array<{
        route_id: string;
        path: string;
        metadata: Record<string, string>;
        sections: unknown[];
        faqs?: unknown[];
        internal_links?: Array<{ target_route_id: string; anchor_text: string }>;
      }>;
    };
  };
  raw.seal.client_id = ctx.clientId;
  const byPath = new Map(raw.payload.routes.map((route) => [route.path, route]));
  const fallback = raw.payload.routes[0];
  // The template client's links name its own routes; a fixture keeps only those that are also its own.
  const own = new Set(ctx.domainSpec.routes.map((route) => route.slug));
  for (const route of raw.payload.routes)
    route.internal_links = (route.internal_links ?? []).filter((link) =>
      own.has(link.target_route_id),
    );
  raw.payload.routes = ctx.domainSpec.routes.map((route) => {
    const generated = route.components
      .map((component) => {
        const typed = getSection(ctx.generatedContent, `${route.slug}:${component}`);
        if (typed) return typed;
        const text = ctx.generatedContent.get(`${route.slug}:${component}`)?.trim();
        if (!text) return undefined;
        // COPY fixtures store flattened generatedContent strings, not typed sections.
        return {
          component,
          heading: text,
          // Fold lede requires a paragraph on the first section.
          paragraphs: [text] as string[],
          steps: [] as string[],
          badges: [] as string[],
          faqs: [] as Array<{ question: string; answer: string }>,
        };
      })
      .filter((section): section is NonNullable<typeof section> => Boolean(section));
    if (generated.length) {
      return {
        route_id: route.slug,
        path: route.slug,
        metadata: {
          title: route.title,
          description: generated[0]?.heading ?? route.title,
        },
        sections: generated.map((section) => ({
          section_id: compilerSectionId(section.component),
          heading: section.heading,
          blocks: sectionBlocks(section),
        })),
        faqs: generated.flatMap((section) => section.faqs ?? []),
        internal_links: byPath.get(route.slug)?.internal_links ?? [],
      };
    }
    const existing = byPath.get(route.slug);
    if (existing) return existing;
    return {
      ...structuredClone(fallback),
      route_id: route.slug,
      path: route.slug,
      metadata: {
        ...fallback.metadata,
        title: route.title,
      },
    };
  });
  // Acceptance flattens seal fields onto the package the stage reads (`client_id`).
  return { ...raw.seal, payload: raw.payload } as unknown as StructuredContentPackageArtifact;
}

/** Presentation section ids admit hyphens only; COPY component names use underscores. */
function compilerSectionId(id: string): string {
  return id.replaceAll("_", "-");
}

function compilerHex(value: string | undefined, fallback: string): string {
  const match = HEX.exec((value ?? "").trim());
  return match ? `#${match[1]?.toUpperCase()}` : fallback;
}

function compilerFont(value: string | undefined, fallback: string): string {
  const family = (value ?? "").trim();
  return FONT_FAMILY.test(family) ? family : fallback;
}

function fontSlug(family: string): string {
  return family
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function compilerLegalBlocks(
  blocks: Array<{ kind?: string; text?: string; items?: string[]; attribution?: string }>,
): ContentBlock[] {
  return blocks.map((block) => {
    if (block.kind === "quote") {
      const quoted = block.attribution
        ? `"${block.text ?? ""}" — ${block.attribution}`
        : (block.text ?? "");
      return { kind: "paragraph", text: quoted };
    }
    if (block.kind === "steps" || block.kind === "bullets")
      return { kind: block.kind, items: block.items ?? [] };
    return { kind: "paragraph", text: block.text ?? "" };
  });
}

/**
 * Project an accepted package onto the shapes the compiler shell renders: a quote block becomes a
 * paragraph and an eyebrow a subheading. The product does no such projection; it realizes the
 * package as accepted and the shell then shows neither (open gap M5-MIG-G04, witnessed on an
 * unprojected package in tests/unit/wb-build-contract-tests.test.ts).
 */
function compilerLegalContentPackage(
  pkg: StructuredContentPackageArtifact,
): StructuredContentPackageArtifact {
  const clone = structuredClone(pkg) as StructuredContentPackageArtifact & {
    payload: {
      routes: Array<{
        sections: Array<{
          section_id: string;
          heading?: string;
          subheading?: string;
          blocks?: Array<{ kind?: string; text?: string; items?: string[]; attribution?: string }>;
          cta?: { label: string; action: string };
          eyebrow?: string;
          faqs?: unknown;
        }>;
        faqs?: unknown;
      }>;
    };
  };
  for (const route of clone.payload.routes) {
    route.sections = route.sections.map((section) => {
      const subheading = section.subheading ?? section.eyebrow;
      return {
        section_id: compilerSectionId(section.section_id),
        heading: section.heading ?? "",
        ...(subheading ? { subheading } : {}),
        blocks: compilerLegalBlocks(section.blocks ?? []),
        ...(section.cta ? { cta: section.cta } : {}),
      };
    });
    if (Array.isArray(route.faqs))
      route.faqs = (route.faqs as Array<{ question?: string; answer?: string }>).flatMap((faq) => {
        const question = faq.question?.trim() ?? "";
        const answer = faq.answer?.trim() ?? "";
        return question && answer ? [{ question, answer }] : [];
      });
  }
  return clone;
}

const FIXTURE_SEO = {
  phone: "+15555550100",
  lead_form_action: "https://forms.example.com/ci-test-lead",
} as const;

function usesContactForm(ctx: BuildContext): boolean {
  return ctx.domainSpec.routes.some((route) =>
    route.components.some((name) => name === "contact-form" || name === "contact_form"),
  );
}

/** Fill the run inputs CompilerRealizationStage requires, then return the request path. */
export function prepareCompilerPathFixture(ctx: BuildContext): {
  requestPath: string;
  specPath: string;
} {
  const dir = fixtureDir(ctx);
  mkdirSync(join(ROOT, dir), { recursive: true });
  const originalAction = ctx.domainSpec.seo_contract?.lead_form_action?.trim();
  // Default fixtureSpec omits the envelope fields the compiler path requires.
  // Fill them only in the written spec file so ctx stays as the test left it:
  // mutating ctx made resume treat the fixture fill as a configured action and
  // attach verified lead capture, which changed the compile-request digest.
  const specForFile = structuredClone(ctx.domainSpec);
  if (usesContactForm(ctx) && !originalAction) {
    specForFile.seo_contract = {
      ...(specForFile.seo_contract ?? {}),
      phone: specForFile.seo_contract?.phone ?? FIXTURE_SEO.phone,
      lead_form_action: FIXTURE_SEO.lead_form_action,
    };
  }
  const specPath = join(dir, "domain-spec.yaml");
  writeFileSync(join(ROOT, specPath), stringify(specForFile), "utf8");
  ctx.domainSpecPath = specPath;
  // COPY fixtures keep approved copy on generatedContent; refresh the package
  // so a resume after a copy change compiles the new strings. REDESIGN keeps
  // the accepted structured content package the test already sealed.
  if (ctx.buildIntent !== "REDESIGN_IMPROVE" || !ctx.structuredContentPackage)
    ctx.structuredContentPackage = adaptContentPackage(ctx);
  // The shell renders paragraph, steps and bullets blocks, headings and subheadings only.
  if (ctx.structuredContentPackage)
    ctx.structuredContentPackage = compilerLegalContentPackage(ctx.structuredContentPackage);
  if (originalAction) attachVerifiedLeadCapture(ctx);

  const template = parse(
    readFileSync(join(ROOT, TEMPLATE_REQUEST), "utf8"),
  ) as CompileRequestTemplate;
  const adapted = rewriteClientRefs(
    template,
    TEMPLATE_CLIENT,
    ctx.clientId,
  ) as CompileRequestTemplate;
  adapted.outputs = pageOutputs(adapted, ctx.domainSpec.routes);
  // A redirect map belongs to one client. The template client's is not this fixture's, so the fixture
  // pins its own map, which decides nothing.
  const redirectsPath = join(dir, "redirects.json");
  const redirects = `${JSON.stringify(emptyRedirects(ctx.clientId), null, 2)}\n`;
  writeFileSync(join(ROOT, redirectsPath), redirects, "utf8");
  const redirectsDigest = `sha256:${sha256Hex(redirects)}`;
  adapted.semantic_inputs = (adapted.semantic_inputs ?? []).map((input) =>
    input.ref.startsWith(REDIRECTS_REF_PREFIX)
      ? { ...input, path: redirectsPath, revision: redirectsDigest, digest: redirectsDigest }
      : input,
  );
  pinFixturePresentation(ctx, adapted, dir, specPath);
  const requestPath = join(dir, "compile-request.yaml");
  writeFileSync(join(ROOT, requestPath), stringify(adapted), "utf8");
  return { requestPath, specPath };
}

function sha256Hex(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function sectionIdsFor(ctx: BuildContext, slug: string): string[] {
  const blueprint = ctx.websiteBlueprint?.payload.routes.find((route) => route.route_id === slug);
  if (blueprint) return blueprint.sections.map((section) => compilerSectionId(section.section_id));
  const packaged = ctx.structuredContentPackage?.payload.routes.find(
    (route) => route.path === slug || route.route_id === slug,
  );
  if (packaged) return packaged.sections.map((section) => compilerSectionId(section.section_id));
  return (ctx.domainSpec.routes.find((route) => route.slug === slug)?.components ?? []).map(
    compilerSectionId,
  );
}

function leadSection(
  ctx: BuildContext,
  slug: string,
): { heading?: string; blocks?: Array<{ kind?: string }> } | undefined {
  const packaged = ctx.structuredContentPackage?.payload.routes.find(
    (route) => route.path === slug || route.route_id === slug,
  );
  return packaged?.sections[0];
}

function pinDesignTokens(ctx: BuildContext, body: Record<string, unknown>): void {
  const tokens = ctx.designTokens ?? {};
  const visual = body.visual_system as {
    palette: { roles: Record<string, string> };
    type: { roles: { display: string; body: string } };
  };
  visual.palette.roles.accent = compilerHex(
    tokens.primary,
    visual.palette.roles.accent ?? "#2B6CB0",
  );
  visual.palette.roles.accent_strong = compilerHex(
    tokens.secondary,
    visual.palette.roles.accent_strong ?? "#1A365D",
  );
  visual.palette.roles.ground = compilerHex(
    tokens.background,
    visual.palette.roles.ground ?? "#FFFFFF",
  );
  visual.palette.roles.text = compilerHex(tokens.text, visual.palette.roles.text ?? "#1A202C");
  visual.type.roles.display = compilerFont(
    tokens.font_heading ?? tokens.heading,
    visual.type.roles.display,
  );
  visual.type.roles.body = compilerFont(tokens.font_body ?? tokens.body, visual.type.roles.body);
}

function pinFontOutputs(ctx: BuildContext, request: CompileRequestTemplate): void {
  const families = [
    compilerFont(ctx.designTokens?.font_heading ?? ctx.designTokens?.heading, "Inter"),
    compilerFont(ctx.designTokens?.font_body ?? ctx.designTokens?.body, "Inter"),
  ];
  for (const family of families) {
    const slug = fontSlug(family);
    if (!slug || slug === "inter") continue;
    const fontPath = [
      `astro_template/public/fonts/${slug}-latin-wght.woff2`,
      `astro_template/public/fonts/${slug}-4-latin-wght.woff2`,
    ].find((candidate) => existsSync(join(ROOT, candidate)));
    const licensePath = [
      `astro_template/public/fonts/OFL-${slug}.txt`,
      `astro_template/public/fonts/OFL-${slug}-4.txt`,
    ].find((candidate) => existsSync(join(ROOT, candidate)));
    if (!fontPath || !licensePath) continue;
    try {
      const fontBytes = readFileSync(join(ROOT, fontPath));
      const licenseBytes = readFileSync(join(ROOT, licensePath));
      const fontOut = `public/fonts/${slug}-latin-wght.woff2`;
      const licenseOut = `public/fonts/OFL-${slug}.txt`;
      if (!request.outputs.some((output) => output.path === fontOut))
        request.outputs.push({
          id: fontOut,
          path: fontOut,
          binding_chain: ["l9.binding/opaque-asset@1"],
          target_ir_contract: "l9.target-ir/opaque-asset@1",
          asset: { path: fontPath, digest: `sha256:${sha256Hex(fontBytes)}` },
        });
      if (!request.outputs.some((output) => output.path === licenseOut))
        request.outputs.push({
          id: licenseOut,
          path: licenseOut,
          binding_chain: ["l9.binding/opaque-asset@1"],
          target_ir_contract: "l9.target-ir/opaque-asset@1",
          asset: { path: licensePath, digest: `sha256:${sha256Hex(licenseBytes)}` },
        });
    } catch {
      // A family the factory does not ship stays on the fallback stack.
    }
  }
}

/** The component class the accepted plan names for a section: blueprint first, then the DomainSpec. */
function componentClassOf(ctx: BuildContext, slug: string, sectionId: string): string {
  const planned = ctx.websiteBlueprint?.payload.routes
    .find((route) => route.route_id === slug)
    ?.sections.find((section) => compilerSectionId(section.section_id) === sectionId);
  if (planned) return planned.component_class;
  const component = ctx.domainSpec.routes
    .find((route) => route.slug === slug)
    ?.components.find((name) => compilerSectionId(name) === sectionId);
  return component ?? sectionId;
}

/** The intent an authored presentation gives a section of this component class. */
function presentationIntent(componentClass: string): string {
  const resolution = resolveSectionRenderer(normalizeComponentName(componentClass));
  switch (resolution.kind === "registered" ? resolution.name : undefined) {
    case "hero":
      return "introduce";
    case "faq":
      return "answer";
    case "contact_form":
      return "contact";
    case "cta":
    case "final_cta":
      return "invite";
    default:
      return "explain";
  }
}

/**
 * The actions an authored presentation gives a section: the operator's primary action on a route's
 * first and last section, and the section's own approved CTA where its destination is a published
 * route the primary action does not already lead to. A CTA with any other action is not placed.
 */
function presentationActions(
  ctx: BuildContext,
  cta: { action: string } | undefined,
  bookend: boolean,
): string | undefined {
  const action = cta?.action.trim() ?? "";
  const verifiedForm = ctx.leadCaptureVerification?.status === "verified";
  const primaryRoute = verifiedForm ? undefined : ctx.domainSpec.seo_contract?.contact_route;
  const own =
    ctx.domainSpec.routes.some((route) => route.slug === action) && action !== primaryRoute;
  if (bookend) return own ? "primary_and_secondary" : "primary";
  return own ? "secondary" : undefined;
}

function routeFaqs(ctx: BuildContext, slug: string): Array<{ question: string; answer: string }> {
  const packaged = ctx.structuredContentPackage?.payload.routes.find(
    (route) => route.path === slug || route.route_id === slug,
  );
  return packaged?.faqs ?? [];
}

/** Pin a presentation whose routes and section order match this fixture (D-23 Q1). */
function pinFixturePresentation(
  ctx: BuildContext,
  request: CompileRequestTemplate,
  dir: string,
  specPath: string,
): void {
  if (!CLIENT_ID.test(ctx.clientId)) return;
  const routes = ctx.domainSpec.routes.map((route) => {
    const ids = sectionIdsFor(ctx, route.slug).filter((id) => SECTION_ID.test(id));
    return { slug: route.slug, ids };
  });
  if (routes.some((route) => route.ids.length === 0)) return;

  const body = parse(readFileSync(join(ROOT, PRESENTATION_TEMPLATE), "utf8")) as Record<
    string,
    unknown
  >;
  pinDesignTokens(ctx, body);
  pinFontOutputs(ctx, request);
  const envelope = parse(
    renderSemanticSpecEnvelope({
      sourceBytes: readFileSync(join(ROOT, specPath)),
      sourcePath: specPath,
      schemaBytes: readFileSync(join(ROOT, DOMAIN_SCHEMA)),
    }),
  ) as { revision: string };
  body.client_id = ctx.clientId;
  body.spec_id = `${ctx.clientId}.v1`;
  body.domain_spec = {
    ref: `website-bot.domain-spec/${ctx.clientId}`,
    revision: envelope.revision,
  };
  const requirements = ctx.websiteBlueprint?.payload.visual_requirements ?? [];
  body.routes = routes.map((route) => {
    const lead = leadSection(ctx, route.slug);
    const hasHeading = Boolean(lead?.heading?.trim());
    const hasParagraph = Boolean(lead?.blocks?.some((block) => block.kind === "paragraph"));
    const fold = [
      ...(hasHeading ? ["heading"] : []),
      ...(hasParagraph ? ["lede"] : []),
      ...(route.slug === "/" &&
      ctx.leadCaptureVerification?.status === "verified" &&
      hasHeading &&
      hasParagraph
        ? ["primary_action"]
        : []),
    ];
    return {
      route: route.slug,
      fold: fold.length > 0 ? fold : ["lede"],
      sections: route.ids.map((id, index) => {
        const requirement = requirements.find(
          (entry) =>
            compilerSectionId(entry.route_id) === route.slug &&
            compilerSectionId(entry.section_id) === id,
        );
        const providedRole = (ctx.domainSpec.assets?.providedImages ?? [])
          .map((image) => image.intendedPlacement?.trim() ?? "")
          .map((placement) => {
            const [base, section] = placement.split("#");
            const [slug, role] = (base ?? "").split(":");
            return { slug, role, section };
          })
          .find((entry) => entry.slug === route.slug && entry.section === id)?.role;
        const imageRole =
          requirement && requirement.role !== "logo" ? requirement.role : providedRole;
        const faqs = routeFaqs(ctx, route.slug);
        const intent = presentationIntent(componentClassOf(ctx, route.slug, id));
        const wantsFaqs = faqs.length > 0 && intent === "answer";
        const packaged = ctx.structuredContentPackage?.payload.routes
          .find((entry) => entry.path === route.slug || entry.route_id === route.slug)
          ?.sections.find((section) => compilerSectionId(section.section_id) === id);
        const eyebrow = Boolean(
          (packaged as { subheading?: string; eyebrow?: string } | undefined)?.subheading ??
            (packaged as { eyebrow?: string } | undefined)?.eyebrow,
        );
        const actions = presentationActions(
          ctx,
          packaged?.cta,
          index === 0 || index === route.ids.length - 1,
        );
        return {
          content: wantsFaqs ? [id, "faqs"] : [id],
          intent,
          arrangement: { layout: "stack", align: "start" },
          hierarchy: {
            focal: "heading",
            heading_scale: "h2",
            heading_role: "display",
            ...(eyebrow ? { eyebrow: true } : {}),
          },
          ...(actions ? { actions } : {}),
          ...(imageRole && imageRole !== "logo"
            ? { image: { role: imageRole, treatment: "inset" } }
            : {}),
        };
      }),
    };
  });
  const sourceBytes = new TextEncoder().encode(stringify(body, { lineWidth: 0 }));
  const presentationEnvelope = renderPresentationEnvelope({
    sourceBytes,
    sourcePath: join(dir, "presentation.yaml"),
    schemaBytes: readFileSync(join(ROOT, PRESENTATION_SCHEMA)),
  });
  const envelopePath = join(dir, "presentation.semantic-spec.yaml");
  writeFileSync(join(ROOT, envelopePath), presentationEnvelope, "utf8");
  const digest = `sha256:${sha256Hex(presentationEnvelope)}`;
  const revision = `sha256:${sha256Hex(sourceBytes)}`;
  const ref = `website-bot.presentation-spec/${ctx.clientId}.v1`;
  request.semantic_inputs = (request.semantic_inputs ?? []).map((input) =>
    input.ref.startsWith("website-bot.presentation-spec/")
      ? {
          ...input,
          ref,
          path: envelopePath,
          revision,
          digest,
        }
      : input,
  );
  const rewrite = (node: unknown): unknown => {
    if (node === `website-bot.presentation-spec/${TEMPLATE_CLIENT}.v1`) return ref;
    if (Array.isArray(node)) return node.map(rewrite);
    if (node && typeof node === "object") {
      return Object.fromEntries(
        Object.entries(node as Record<string, unknown>).map(([key, value]) => [
          key,
          rewrite(value),
        ]),
      );
    }
    return node;
  };
  Object.assign(request, rewrite(request) as CompileRequestTemplate);
}

export function compilerRealizationStage(ctx: BuildContext): CompilerRealizationStage {
  const { requestPath, specPath } = prepareCompilerPathFixture(ctx);
  return new CompilerRealizationStage({
    requestPath,
    specPath,
    compilerRoot: process.env[COMPILER_ROOT_ENV],
  });
}

/**
 * Realize `ctx` through the pinned compiler, the M5 replacement for SiteAssemblerStage.run. The
 * realized tree is the stage's own output: nothing here may edit it, or a test would judge markup
 * the product never emits.
 */
export async function realizeCompilerPathFixture(ctx: BuildContext): Promise<void> {
  const original = ctx.structuredContentPackage;
  try {
    await compilerRealizationStage(ctx).run(ctx);
  } finally {
    if (original) ctx.structuredContentPackage = original;
  }
}

/** The realized data module's values a test reads or mutates (src/data/site.ts). */
export interface RealizedSiteData {
  presentation: {
    routes: Array<{
      route: string;
      fold: string[];
      sections: Array<{
        content: string[];
        intent: string;
        actions?: string;
        image?: { role: string; treatment: string };
        [key: string]: unknown;
      }>;
    }>;
  };
  content: Array<{
    path: string;
    sections: Array<{
      section_id: string;
      heading?: string;
      subheading?: string;
      blocks: Array<{ kind: string; text?: string; items?: string[] }>;
      cta?: { label: string; action: string };
    }>;
    faqs: Array<{ question: string; answer: string }>;
  }>;
  images: Array<{
    placement: string;
    src: string;
    alt: string;
    width: number;
    height: number;
    source: string;
  }>;
  leadCapture: {
    form_action: string | null;
    form_route: string | null;
    primary_action: { label: string; href: string } | null;
    phone_action: { label: string; href: string } | null;
  };
}

/** Each value is one line of canonical JSON (templates/sce-gdr-02/src/data/site.ts.template). */
const SITE_DATA_LINE: Record<keyof RealizedSiteData, RegExp> = {
  presentation: /^(const presentationData = )(.*)(;)$/m,
  content: /^(export const content: ContentRoute\[\] = )(.*)(;)$/m,
  images: /^(export const images: DeliveredImage\[\] = )(.*)(;)$/m,
  leadCapture: /^(export const leadCapture: LeadCapture = )(.*)(;)$/m,
};

/** Read the realized site's data module; a missing value is an error, never an empty default. */
export function realizedSiteData(outputDir: string): RealizedSiteData {
  const source = readFileSync(join(outputDir, "src/data/site.ts"), "utf8");
  return Object.fromEntries(
    Object.entries(SITE_DATA_LINE).map(([name, line]) => {
      const value = line.exec(source)?.[2];
      if (value === undefined) throw new Error(`the realized site.ts declares no ${name}`);
      return [name, JSON.parse(value)];
    }),
  ) as unknown as RealizedSiteData;
}

/** Mutate the realized site's data in place, for a test that proves a violation is caught. */
export function editRealizedSiteData(
  outputDir: string,
  edit: (site: RealizedSiteData) => void,
): void {
  const site = realizedSiteData(outputDir);
  edit(site);
  const file = join(outputDir, "src/data/site.ts");
  let source = readFileSync(file, "utf8");
  for (const [name, line] of Object.entries(SITE_DATA_LINE))
    source = source.replace(
      line,
      (_match, head: string, _value: string, tail: string) =>
        `${head}${JSON.stringify(site[name as keyof RealizedSiteData])}${tail}`,
    );
  writeFileSync(file, source, "utf8");
}

/**
 * Stage-list stand-in for `new SiteAssemblerStage()`. Prepares run inputs on
 * `run`/`canResume` so resume tests keep constructing stages before the context
 * is fully populated.
 */
export class CompilerPathFixtureStage implements Stage {
  name = "compiler-realization";
  version = "2.8.0";
  evidence = new CompilerRealizationStage({ requestPath: TEMPLATE_REQUEST }).evidence;

  async canResume(ctx: BuildContext): Promise<boolean> {
    return compilerRealizationStage(ctx).canResume(ctx);
  }

  async run(ctx: BuildContext): Promise<void> {
    await realizeCompilerPathFixture(ctx);
  }
}
