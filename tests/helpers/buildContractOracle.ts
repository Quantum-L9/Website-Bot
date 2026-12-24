// L9_META: layer=test_support, role=build_contract_oracle, status=active, version=1.0.0
//
// WB-BUILD-CONTRACT-TESTS-01, Wave 1: an executable statement of what an
// assembled REDESIGN_IMPROVE project owes its accepted inputs (T01–T10).
//
// Expectations are derived ONLY from the accepted artifacts — the sealed
// WebsiteBuildBlueprint, the StructuredContentPackage, and the operator's
// DomainSpec (routes, lead form, supplied client images). The assembled
// output (page sources, siteConfig registry, public/ files) and the image
// plan are the things under test. Comparing the output with itself would let
// the factory certify its own mistake, so nothing here reads an expectation
// from the generated project.
//
// What the output renders is read from what the realized project executes: its
// own src/lib/presentation.ts over its own src/data/site.ts binds sections,
// FAQs, pictures and actions, and `renderedSections` applies the choices
// Section.astro and Image.astro make on top. A value the site stores but never
// renders is not reported as rendered. The rendered-build suite
// (wb-build-contract-rendered) compares this reading with the built HTML, so
// the two cannot drift apart unnoticed.
//
// TEST support only: this is not a production gate (Wave 2 moves the browser
// facts into src/validation/rendered-site.ts).

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type {
  StructuredContentPackageArtifact,
  StructuredContentRoute,
  VisualRequirement,
  WebsiteBlueprintRoute,
  WebsiteBuildBlueprintArtifact,
} from "@quantum-l9/bot-interop";
import type { DomainSpec } from "../../src/pipeline/BuildContext.js";
import type { ImageAssetPlan } from "../../src/pipeline/evidence/ImageAssetPlan.js";
import { resolveSectionRenderer } from "../../src/pipeline/sectionClasses.js";
import { normalizeComponentName } from "../../src/validation/validate-generated-site.js";

/** Campaign test ids this oracle can report. */
export type ContractTestId =
  | "T01" // blueprint section ordering
  | "T02" // content identity (section receives its own approved copy)
  | "T03" // section kind and structured blocks keep their structure
  | "T04" // CTA rendered with an approved destination
  | "T05" // required hero image actually placed
  | "T06" // distinct same-role slots keep distinct, correctly bound images
  | "T07" // assigned client image wins its slot
  | "T08" // published client image bytes equal the input file
  | "T09" // generation only for unresolved illustrative slots
  | "T10"; // no synthetic identity or factual imagery

export interface ContractFinding {
  id: ContractTestId;
  route?: string;
  sectionId?: string;
  placement?: string;
  expected: string;
  actual: string;
}

/**
 * INV-09 roles that depict real identity or fact (logo, people, actual work,
 * credentials). Declared here from the campaign invariant, independently of
 * the production planner, so a production change cannot silently redefine
 * what the test accepts.
 */
export const INV09_FACTUAL_ROLES: readonly string[] = [
  "logo",
  "team",
  "project_proof",
  "gallery",
  "badge",
  "trust",
];

interface RenderedCopy {
  sectionId: string;
  heading?: string;
  subheading?: string;
  blocks: unknown[];
  /** The FAQ pairs shown in this section; absent when it shows none. */
  faqs?: Array<{ question: string; answer: string }>;
}

/** A link of a section's action group, exactly as rendered. */
export interface RenderedAction {
  label: string;
  href: string;
}

export interface EmittedPageSection {
  sectionId: string;
  /** What the section is rendered as: its presentation intent, in the oracle's vocabulary. */
  name: RenderedKind;
  structured: RenderedCopy;
  /** The action links rendered in the section, in order. */
  actions: RenderedAction[];
  /** Placement of the picture rendered in the section, or null when it shows none. */
  imagePlacement: string | null;
  imageSrc: string | null;
}

/**
 * The compiler shell has one section component; a section's presentation intent
 * (`data-intent`, `intent-*`) is what tells an opening, an FAQ, a call to action
 * and the lead form apart. Every other component class renders as content.
 */
const INTENT_KIND = {
  introduce: "hero",
  answer: "faq",
  invite: "cta",
  contact: "contact_form",
} as const;
export type RenderedKind = (typeof INTENT_KIND)[keyof typeof INTENT_KIND] | "content";

export interface RegistryEntry {
  src: string;
  alt: string;
  width: number;
  height: number;
  source: "provided" | "source-site" | "generated";
  /** Narrower renditions; for a client file, each names the file it was made from. */
  variants?: Array<{
    src: string;
    width: number;
    height: number;
    sha256: string;
    derivedFrom?: string;
  }>;
}

/** The realized project, read from disk exactly as Astro would consume it. */
export interface AssembledSite {
  outputDir: string;
  pages: Map<string, EmittedPageSection[]>;
  images: Record<string, RegistryEntry>;
  gallery: RegistryEntry[];
}

export interface AcceptedInputs {
  blueprint: WebsiteBuildBlueprintArtifact;
  contentPackage: StructuredContentPackageArtifact;
  domainSpec: DomainSpec;
}

interface PresentedSection {
  content: string[];
  intent: string;
  actions?: string;
  image?: { role: string };
}
interface RealizedSection {
  semantics: PresentedSection;
  sections: Array<{
    section_id: string;
    heading?: string;
    subheading?: string;
    blocks: Array<{ kind: string; text?: string; items?: string[] }>;
  }>;
  faqs: Array<{ question: string; answer: string }>;
}
interface DeliveredImage extends RegistryEntry {
  placement: string;
}
/** The functions of src/lib/presentation.ts the shell's components call. */
interface PresentationModule {
  resolveSections(path: string): RealizedSection[];
  routeFold(path: string): { primary?: RenderedAction; channel?: RenderedAction } | undefined;
  primaryAction(path: string): RenderedAction | null;
  secondaryAction(sections: RealizedSection["sections"], path: string): RenderedAction | null;
  sectionImage(route: string, role: string, sectionIds: string[]): DeliveredImage | undefined;
}

/**
 * The realized project's own presentation and data modules, evaluated. They are
 * copied to a fresh directory first, so a project mutated between two reads is
 * never answered from the module cache.
 */
function realizedModules(outputDir: string): {
  presentation: PresentationModule;
  images: DeliveredImage[];
} {
  const dir = mkdtempSync(join(tmpdir(), "wb-oracle-"));
  try {
    for (const path of [
      "src/data/site.ts",
      "src/lib/siteConfig.ts",
      "src/lib/tones.ts",
      "src/lib/presentation.ts",
    ]) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      copyFileSync(join(outputDir, path), join(dir, path));
    }
    const load = createRequire(join(dir, "oracle.cjs"));
    const presentation = load("./src/lib/presentation.ts") as PresentationModule;
    const { images } = load("./src/data/site.ts") as { images: DeliveredImage[] };
    return { presentation, images };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * A content block as Section.astro shows it: a paragraph shows its text, every other kind is a
 * list of its items, so the text of a kind the shell does not know (a quote) is not shown.
 */
function renderedBlock(block: { kind: string; text?: string; items?: string[] }): unknown {
  if (block.kind === "paragraph") return { kind: block.kind, text: block.text };
  return { kind: block.kind === "steps" ? "steps" : "bullets", items: block.items ?? [] };
}

/** One route as Section.astro renders it: one entry per content unit, in page order. */
function renderedSections(realized: PresentationModule, slug: string): EmittedPageSection[] {
  return realized.resolveSections(slug).flatMap((resolved, index) => {
    const { semantics, sections, faqs } = resolved;
    // The route's fold belongs to its first section (page.astro).
    const fold = index === 0 ? realized.routeFold(slug) : undefined;
    const secondary =
      semantics.actions === "primary_and_secondary" || semantics.actions === "secondary"
        ? realized.secondaryAction(sections, slug)
        : null;
    // One action group per section: the fold's when it holds an action or a channel, else its own.
    const group =
      fold?.primary || fold?.channel
        ? [fold.primary, secondary, fold.channel]
        : [
            semantics.actions?.startsWith("primary") ? realized.primaryAction(slug) : null,
            secondary,
          ];
    const actions = group.filter((action): action is RenderedAction => Boolean(action));
    const ids = sections.map((section) => section.section_id);
    const picture = semantics.image
      ? realized.sectionImage(slug, semantics.image.role, ids)
      : undefined;
    // Image.astro: the picture belongs to the content section its placement names, else the first.
    const owner = ids.find((id) => picture?.placement.endsWith(`#${id}`)) ?? ids[0];
    const name: RenderedKind =
      INTENT_KIND[semantics.intent as keyof typeof INTENT_KIND] ?? "content";
    return sections.map((section, position) => ({
      sectionId: section.section_id,
      name,
      structured: {
        sectionId: section.section_id,
        heading: section.heading,
        subheading: section.subheading,
        blocks: section.blocks.map(renderedBlock),
        ...(position === 0 && faqs.length > 0 ? { faqs } : {}),
      },
      actions: position === 0 ? actions : [],
      imagePlacement: picture && section.section_id === owner ? picture.placement : null,
      imageSrc: picture && section.section_id === owner ? picture.src : null,
    }));
  });
}

export function readAssembledSite(outputDir: string, routes: readonly string[]): AssembledSite {
  const { presentation, images: delivered } = realizedModules(outputDir);
  const images: Record<string, RegistryEntry> = {};
  const gallery: RegistryEntry[] = [];
  for (const { placement, ...entry } of delivered) {
    if (placement.includes("gallery") || entry.src.includes("/gallery/")) gallery.push(entry);
    else images[placement] = entry;
  }
  return {
    outputDir,
    pages: new Map(routes.map((slug) => [slug, renderedSections(presentation, slug)])),
    images,
    gallery,
  };
}

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

function blockText(blocks: readonly unknown[]): string {
  return blocks
    .map((block) => {
      const row = block as { text?: string; items?: string[]; attribution?: string };
      return [row.text, ...(row.items ?? []), row.attribution].filter(Boolean).join(" ");
    })
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function placementRole(placement: string): string {
  const base = placement.split("#")[0];
  return base.slice(base.lastIndexOf(":") + 1);
}

function requirementPlacements(
  requirements: readonly VisualRequirement[],
): Map<string, VisualRequirement> {
  // The accepted placement key of each requirement: <route>:<role>, qualified
  // by section when several requirements on a route share that role.
  const base = (r: VisualRequirement) =>
    r.route_id === "global" ? `global:${r.role}` : `${r.route_id}:${r.role}`;
  const sections = new Map<string, Set<string>>();
  for (const r of requirements) {
    const key = base(r);
    sections.set(key, (sections.get(key) ?? new Set()).add(r.section_id));
  }
  const byPlacement = new Map<string, VisualRequirement>();
  for (const r of requirements) {
    const key = base(r);
    byPlacement.set((sections.get(key)?.size ?? 0) > 1 ? `${key}#${r.section_id}` : key, r);
  }
  return byPlacement;
}

function inputPath(path: string): string {
  return isAbsolute(path) ? path : resolve(process.cwd(), path);
}

/**
 * The lead form's anchor (templates/sce-gdr-02/src/components/LeadForm.astro.template,
 * `id="quote"`): the only fragment a verified lead-form CTA may carry.
 */
export const LEAD_FORM_ANCHOR = "quote";

const actionKey = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

/**
 * The destination an approved CTA action is entitled to, from accepted inputs
 * only: a canonical route path; or the operator's primary action, when a
 * verified lead form exists on a canonical route; otherwise none — and a CTA
 * with no derivable destination must not render as a link at all.
 */
function expectedCtaHref(accepted: AcceptedInputs, action: string): string | undefined {
  const routes = new Set(accepted.domainSpec.routes.map((route) => route.slug));
  const path = action.trim().split("#")[0];
  if (path.startsWith("/") && routes.has(path)) return path;
  const primaries = [
    accepted.domainSpec.conversion_authority?.primary_action,
    accepted.blueprint.payload.conversion.primary_action,
  ]
    .filter((value): value is string => typeof value === "string" && value.trim() !== "")
    .map(actionKey);
  const formRoute = accepted.domainSpec.routes.find((route) =>
    route.components.some((component) => actionKey(component) === "contact_form"),
  );
  if (
    primaries.includes(actionKey(action)) &&
    accepted.domainSpec.seo_contract?.lead_form_action &&
    formRoute
  ) {
    return `${formRoute.slug}#${LEAD_FORM_ANCHOR}`;
  }
  return undefined;
}

/** The blueprint section a component class realizes as the given registered renderer. */
function blueprintSectionRendering(
  route: WebsiteBlueprintRoute,
  renderer: string,
): string | undefined {
  return route.sections.find((section) => plannedRenderer(section.component_class) === renderer)
    ?.section_id;
}

/**
 * The registered section a blueprint component class names, else its normalized class.
 */
function plannedRenderer(componentClass: string): string {
  const normalized = normalizeComponentName(componentClass);
  const resolution = resolveSectionRenderer(normalized);
  return resolution.kind === "registered" ? resolution.name : normalized;
}

/** How the compiler shell has to render a blueprint component class. */
export function plannedKind(componentClass: string): RenderedKind {
  const planned = plannedRenderer(componentClass);
  if (planned === "final_cta") return "cta";
  return Object.values(INTENT_KIND).find((kind) => kind === planned) ?? "content";
}

/** Where a finding sits, for findings on an emitted section. */
interface SectionWhere {
  route: string;
  sectionId: string;
}

const actionText = (actions: readonly RenderedAction[]): string =>
  actions.length === 0
    ? "no link"
    : actions.map((action) => `"${action.label}" → ${JSON.stringify(action.href)}`).join(", ");

/** T03 (kind): a section renders as what its blueprint component class names. */
function rendererFindings(
  where: SectionWhere,
  section: EmittedPageSection,
  componentClass: string | undefined,
): ContractFinding[] {
  if (!componentClass) return [];
  const want = plannedKind(componentClass);
  if (section.name === want) return [];
  return [
    { id: "T03", ...where, expected: `rendered as ${want}`, actual: `rendered as ${section.name}` },
  ];
}

/** T02 / T03 (blocks): the approved copy, verbatim, in its approved structure. */
function copyFindings(
  where: SectionWhere,
  got: RenderedCopy,
  approved: StructuredContentRoute["sections"][number],
): ContractFinding[] {
  // The shell renders no eyebrow of the content package (open gap M5-MIG-G04), so approved eyebrow
  // text that is not carried as the subheading is reported, not ignored.
  const sameHeads =
    got.heading === approved.heading &&
    got.subheading === approved.subheading &&
    approved.eyebrow === undefined;
  if (!sameHeads || blockText(got.blocks) !== blockText(approved.blocks)) {
    return [
      {
        id: "T02",
        ...where,
        expected: `${approved.heading ?? ""} | ${blockText(approved.blocks)}`,
        actual: `${got.heading ?? ""} | ${blockText(got.blocks)}`,
      },
    ];
  }
  const canonical = (value: unknown): string =>
    JSON.stringify(value, (_key, entry) =>
      entry && typeof entry === "object" && !Array.isArray(entry)
        ? Object.fromEntries(Object.entries(entry as Record<string, unknown>).sort())
        : entry,
    );
  if (canonical(got.blocks) === canonical(approved.blocks)) return [];
  return [
    {
      id: "T03",
      ...where,
      expected: approved.blocks.map((block) => block.kind).join(","),
      actual: got.blocks.map((block) => (block as { kind?: string }).kind ?? "?").join(","),
    },
  ];
}

/** T02 (FAQs): the route's approved FAQs reach the planned FAQ section, verbatim. */
function faqFindings(
  where: SectionWhere,
  got: RenderedCopy,
  approvedFaqs: StructuredContentRoute["faqs"],
): ContractFinding[] {
  if (approvedFaqs.length === 0) return [];
  const canonical = (value: unknown): string =>
    JSON.stringify(value, (_key, entry) =>
      entry && typeof entry === "object" && !Array.isArray(entry)
        ? Object.fromEntries(Object.entries(entry as Record<string, unknown>).sort())
        : entry,
    );
  if (canonical(got.faqs ?? []) === canonical(approvedFaqs)) return [];
  const state = got.faqs ? "differs" : "missing";
  return [
    {
      id: "T02",
      ...where,
      expected: `${approvedFaqs.length} approved FAQ(s)`,
      actual: `${got.faqs?.length ?? 0} rendered FAQ(s), content ${state}`,
    },
  ];
}

/**
 * T04: every link a section renders has a verified destination, and an approved
 * CTA whose action has a derivable destination is one of them. A CTA with no
 * derivable destination renders no link at all.
 */
function ctaFindings(
  accepted: AcceptedInputs,
  where: SectionWhere,
  actions: readonly RenderedAction[],
  approved: StructuredContentRoute["sections"][number],
): ContractFinding[] {
  const want = approved.cta
    ? { label: approved.cta.label, href: expectedCtaHref(accepted, approved.cta.action) }
    : undefined;
  // The operator's own primary action may accompany any section's copy.
  const label = accepted.domainSpec.conversion_authority?.primary_action;
  const operator = label ? { label, href: expectedCtaHref(accepted, label) } : undefined;
  const same = (action: RenderedAction, entitled: { label: string; href?: string } | undefined) =>
    entitled?.href !== undefined &&
    action.href === entitled.href &&
    action.label === entitled.label;
  const unverified = actions.filter((action) => !same(action, want) && !same(action, operator));
  if (unverified.length > 0) {
    const expected = "only links with a verified destination";
    return [{ id: "T04", ...where, expected, actual: actionText(unverified) }];
  }
  if (want?.href === undefined || actions.some((action) => same(action, want))) return [];
  const expected = `"${want.label}" → ${want.href}`;
  return [{ id: "T04", ...where, expected, actual: actionText(actions) }];
}

/** T01–T04 for one blueprint route. */
function checkRoute(
  accepted: AcceptedInputs,
  route: WebsiteBlueprintRoute,
  emitted: readonly EmittedPageSection[],
  approvedRoute: StructuredContentRoute | undefined,
): ContractFinding[] {
  const findings: ContractFinding[] = [];
  const expectedOrder = route.sections.map((section) => section.section_id);
  const actualOrder = emitted.map((section) => section.sectionId);
  if (JSON.stringify(expectedOrder) !== JSON.stringify(actualOrder)) {
    findings.push({
      id: "T01",
      route: route.route_id,
      expected: expectedOrder.join(" > "),
      actual: actualOrder.join(" > "),
    });
  }
  const content = new Map((approvedRoute?.sections ?? []).map((s) => [s.section_id, s]));
  const faqSection = blueprintSectionRendering(route, "faq");
  const planned = new Map(route.sections.map((s) => [s.section_id, s.component_class]));
  for (const section of emitted) {
    const where = { route: route.route_id, sectionId: section.sectionId };
    const got = section.structured;
    const componentClass = planned.get(section.sectionId);
    findings.push(...rendererFindings(where, section, componentClass));
    const approved = content.get(section.sectionId);
    if (!approved) {
      const actual = got.heading ?? "(copy)";
      findings.push({ id: "T02", ...where, expected: "no unapproved copy", actual });
      continue;
    }
    findings.push(...copyFindings(where, got, approved));
    if (section.sectionId === faqSection) {
      findings.push(...faqFindings(where, got, approvedRoute?.faqs ?? []));
    }
    findings.push(...ctaFindings(accepted, where, section.actions, approved));
  }
  return findings;
}

/** T01–T04: the pages execute the blueprint and carry the approved copy. */
function checkPages(accepted: AcceptedInputs, site: AssembledSite): ContractFinding[] {
  const approved = new Map<string, StructuredContentRoute>(
    accepted.contentPackage.payload.routes.map((route) => [route.route_id, route]),
  );
  return accepted.blueprint.payload.routes.flatMap((route) =>
    checkRoute(accepted, route, site.pages.get(route.route_id) ?? [], approved.get(route.route_id)),
  );
}

/** Everything the image checks derive from the accepted inputs, computed once. */
interface ImageScope {
  site: AssembledSite;
  provided: ProvidedImage[];
  assignedTo: Map<string, ProvidedImage>;
  planned: Map<string, ImageAssetPlan["assets"][number]>;
  inputDigests: Map<string, string>;
  knownInput: Set<string>;
  blueprintRoutes: Map<string, WebsiteBlueprintRoute>;
}

type ProvidedImage = NonNullable<NonNullable<DomainSpec["assets"]>["providedImages"]>[number];
type Requirement = VisualRequirement;
type Resolution = ImageAssetPlan["assets"][number]["resolution"] | undefined;

function imageScope(
  accepted: AcceptedInputs,
  site: AssembledSite,
  plan: ImageAssetPlan | undefined,
): ImageScope {
  const provided = accepted.domainSpec.assets?.providedImages ?? [];
  const inputDigests = new Map(
    provided
      .filter((image) => existsSync(inputPath(image.path)))
      .map((image) => [image.id, sha256(readFileSync(inputPath(image.path)))]),
  );
  return {
    site,
    provided,
    assignedTo: new Map(
      provided
        .filter((image) => image.intendedPlacement)
        .map((image) => [image.intendedPlacement as string, image]),
    ),
    planned: new Map((plan?.assets ?? []).map((asset) => [asset.placement, asset])),
    inputDigests,
    knownInput: new Set(inputDigests.values()),
    blueprintRoutes: new Map(accepted.blueprint.payload.routes.map((r) => [r.route_id, r])),
  };
}

/** The bytes actually published for a registry entry ("missing" when absent). */
function publishedDigest(site: AssembledSite, entry: RegistryEntry): string {
  const file = join(site.outputDir, "public", entry.src);
  return existsSync(file) ? sha256(readFileSync(file)) : "missing";
}

/**
 * Every emitted section (`<route>#<section>`) a placement is bound to; with `qualified`, also those
 * bound to the same slot under a section of their own (`<placement>#<section>`).
 */
function boundTo(site: AssembledSite, placement: string, qualified = false): string[] {
  return [...site.pages.entries()].flatMap(([slug, sections]) =>
    sections
      .filter(
        ({ imagePlacement }) =>
          imagePlacement === placement ||
          (qualified && imagePlacement?.startsWith(`${placement}#`) === true),
      )
      .map((section) => `${slug}#${section.sectionId}`),
  );
}

function describeResolution(resolution: Resolution): string {
  if (!resolution) return "none";
  const candidate = "candidateId" in resolution ? ` ${resolution.candidateId}` : "";
  return `${resolution.source}${candidate}`;
}

/** T07, then T06/T08: an assigned client image is selected, published, and byte-identical. */
function assignmentFindings(
  scope: ImageScope,
  placement: string,
  requirement: Requirement,
  assigned: ProvidedImage,
): ContractFinding[] {
  const findings: ContractFinding[] = [];
  const resolution = scope.planned.get(placement)?.resolution;
  const published = scope.site.images[placement];
  const selected =
    resolution?.source === "provided" &&
    "candidateId" in resolution &&
    resolution.candidateId === assigned.id;
  if (!selected || (published && published.source !== "provided")) {
    findings.push({
      id: "T07",
      placement,
      expected: `provided ${assigned.id}`,
      actual: `plan ${describeResolution(resolution)}, published ${published?.source ?? "none"}`,
    });
  } else if (!published && requirement.route_id === "global") {
    const expected = `published ${assigned.id}`;
    findings.push({ id: "T07", placement, expected, actual: "not published" });
  }
  // The published bytes are that client file — not another supplied file (a
  // swap, T06) and not altered bytes (a modification, T08) — whatever source
  // label the registry carries.
  if (!published) return findings;
  const got = publishedDigest(scope.site, published);
  const input = scope.inputDigests.get(assigned.id);
  if (got === input)
    return [
      ...findings,
      ...renditionFindings(scope.site, placement, published, input, requirement.route_id),
    ];
  findings.push({
    id: scope.knownInput.has(got) ? "T06" : "T08",
    route: requirement.route_id,
    placement,
    expected: `the bytes of ${assigned.id}`,
    actual: got === "missing" ? `missing ${published.src}` : `sha256 ${got.slice(0, 12)}`,
  });
  return findings;
}

/**
 * T08 for a client file's renditions (Campaign 15 wave 3, ADR-0015 amendment 2026-12-23): the file
 * itself is published unchanged, and each rendition beside it is derived from it. A rendition names
 * the client file it was made from, is narrower, keeps its proportions to the pixel, and is the bytes
 * its record pins. Anything else would be a modified client image published under its name.
 */
export function renditionFindings(
  site: AssembledSite,
  placement: string,
  published: RegistryEntry,
  inputDigest: string | undefined,
  route?: string,
): ContractFinding[] {
  const findings: ContractFinding[] = [];
  for (const variant of published.variants ?? []) {
    const file = join(site.outputDir, "public", variant.src);
    const proportional =
      Math.abs(variant.height - Math.round((variant.width * published.height) / published.width)) <=
      1;
    const problem = !existsSync(file)
      ? `missing ${variant.src}`
      : variant.derivedFrom === undefined || variant.derivedFrom !== inputDigest
        ? `${variant.src} is derived from ${variant.derivedFrom?.slice(0, 12) ?? "no recorded file"}`
        : variant.width >= published.width
          ? `${variant.src} is not narrower than the file`
          : !proportional
            ? `${variant.src} changes the proportions`
            : sha256(readFileSync(file)) !== variant.sha256
              ? `${variant.src} is not the bytes its record pins`
              : undefined;
    if (problem)
      findings.push({
        id: "T08",
        ...(route ? { route } : {}),
        placement,
        expected: `renditions derived from ${inputDigest?.slice(0, 12) ?? "the client file"}`,
        actual: problem,
      });
  }
  return findings;
}

/** T10 / T09: generated (by plan or registry) only where neither factual nor supplied. */
function generationFindings(
  scope: ImageScope,
  placement: string,
  assigned: ProvidedImage | undefined,
): ContractFinding[] {
  const generated =
    scope.planned.get(placement)?.resolution.source === "generated" ||
    scope.site.images[placement]?.source === "generated";
  if (!generated) return [];
  if (INV09_FACTUAL_ROLES.includes(placementRole(placement))) {
    const expected = "a real client asset or unresolved";
    return [{ id: "T10", placement, expected, actual: "generated" }];
  }
  if (!assigned) return [];
  const expected = `no generation (client image ${assigned.id} was supplied)`;
  return [{ id: "T09", placement, expected, actual: "generated" }];
}

/** T05: a fulfilled hero is published and shown only in the route's hero section. */
function heroFindings(
  scope: ImageScope,
  placement: string,
  requirement: Requirement,
): ContractFinding[] {
  const resolution = scope.planned.get(placement)?.resolution;
  const published = scope.site.images[placement];
  // A generated hero not yet published is the generation stage's to produce.
  if (resolution?.source === "generated" && !published) return [];
  const route = scope.blueprintRoutes.get(requirement.route_id);
  const heroSection = (route && blueprintSectionRendering(route, "hero")) ?? requirement.section_id;
  const heroEmitted = (scope.site.pages.get(requirement.route_id) ?? []).find(
    (section) => section.sectionId === heroSection,
  );
  const bound = boundTo(scope.site, placement, true);
  const elsewhere = bound.filter((key) => key !== `${requirement.route_id}#${heroSection}`);
  const shown = heroEmitted?.imagePlacement === placement;
  if (published && shown && elsewhere.length === 0) return [];
  return [
    {
      id: "T05",
      route: requirement.route_id,
      sectionId: heroSection,
      placement,
      expected: `published and shown only in section ${heroSection}`,
      actual: published ? `shown in [${bound.join(", ")}]` : "not in the published image registry",
    },
  ];
}

/** T06: a published slot image is bound once, to its own accepted section. */
function slotBindingFindings(
  scope: ImageScope,
  placement: string,
  requirement: Requirement,
): ContractFinding[] {
  const where = {
    route: requirement.route_id,
    sectionId: requirement.section_id,
    placement,
  };
  if (!scope.site.images[placement]) {
    // A selected client or source-site image that never reached the registry.
    const generated = scope.planned.get(placement)?.resolution.source === "generated";
    return generated
      ? []
      : [{ id: "T06", ...where, expected: "published", actual: "not published" }];
  }
  const want = `${requirement.route_id}#${requirement.section_id}`;
  const bound = boundTo(scope.site, placement);
  if (bound.length === 1 && bound[0] === want) return [];
  return [
    {
      id: "T06",
      ...where,
      expected: `bound once, to ${want}`,
      actual: `bound to [${bound.join(", ")}]`,
    },
  ];
}

/** T05–T10 for one requirement placement. */
function placementFindings(
  scope: ImageScope,
  placement: string,
  requirement: Requirement,
): ContractFinding[] {
  const assigned = scope.assignedTo.get(placement);
  const findings = [
    ...(assigned ? assignmentFindings(scope, placement, requirement, assigned) : []),
    ...generationFindings(scope, placement, assigned),
  ];
  if (requirement.route_id === "global") return findings;
  const resolution = scope.planned.get(placement)?.resolution;
  const fulfilled = resolution !== undefined && resolution.source !== "unresolved";
  if (!fulfilled && !scope.site.images[placement]) return findings;
  if (placementRole(placement) === "hero") {
    findings.push(...heroFindings(scope, placement, requirement));
  } else {
    findings.push(...slotBindingFindings(scope, placement, requirement));
  }
  return findings;
}

/**
 * T10 everywhere: no published identity or factual imagery is synthetic,
 * including registry keys and gallery entries no requirement names.
 */
function unnamedSyntheticFindings(
  site: AssembledSite,
  requirements: ReadonlyMap<string, Requirement>,
): ContractFinding[] {
  const registry = Object.entries(site.images)
    .filter(
      ([key, entry]) =>
        entry.source === "generated" &&
        INV09_FACTUAL_ROLES.includes(placementRole(key)) &&
        !requirements.has(key),
    )
    .map(
      ([key, entry]): ContractFinding => ({
        id: "T10",
        placement: key,
        expected: "no synthetic asset published",
        actual: entry.src,
      }),
    );
  const gallery = site.gallery
    .filter((entry) => entry.source === "generated")
    .map(
      (entry): ContractFinding => ({
        id: "T10",
        placement: "gallery",
        expected: "no synthetic gallery photo",
        actual: entry.src,
      }),
    );
  return [...registry, ...gallery];
}

/**
 * T08 for the gallery inventory: every unplaced, non-logo client photo is
 * published once with its own bytes, and nothing else claims to be one.
 */
function galleryFindings(scope: ImageScope): ContractFinding[] {
  const findings: ContractFinding[] = [];
  const unplaced = scope.provided.filter(
    (image) =>
      !image.intendedPlacement &&
      !/(^|[^a-z0-9])logo($|[^a-z0-9])/i.test(`${image.id} ${image.path}`),
  );
  const digests = scope.site.gallery
    .filter((entry) => entry.source === "provided")
    .map((entry) => publishedDigest(scope.site, entry));
  for (const image of unplaced) {
    const want = scope.inputDigests.get(image.id);
    const matches = digests.filter((digest) => digest === want).length;
    if (want && matches !== 1) {
      findings.push({
        id: "T08",
        placement: `gallery:${image.id}`,
        expected: `${image.id} published once with its own bytes`,
        actual: `${matches} matching gallery file(s)`,
      });
    }
  }
  const expected = new Set(unplaced.map((image) => scope.inputDigests.get(image.id)));
  for (const digest of digests.filter((value) => !expected.has(value))) {
    findings.push({
      id: "T08",
      placement: "gallery",
      expected: "only unplaced client photos, unchanged",
      actual: digest === "missing" ? "missing file" : `sha256 ${digest.slice(0, 12)}`,
    });
  }
  return findings;
}

/** T05–T10: images are chosen, placed and published as the inputs require. */
function checkImages(
  accepted: AcceptedInputs,
  site: AssembledSite,
  plan: ImageAssetPlan | undefined,
): ContractFinding[] {
  const requirements = requirementPlacements(accepted.blueprint.payload.visual_requirements);
  const scope = imageScope(accepted, site, plan);
  return [
    ...[...requirements].flatMap(([placement, requirement]) =>
      placementFindings(scope, placement, requirement),
    ),
    ...unnamedSyntheticFindings(site, requirements),
    ...galleryFindings(scope),
  ];
}

/** Every T01–T10 violation of the accepted inputs by the assembled output and plan. */
export function checkBuildContract(
  accepted: AcceptedInputs,
  site: AssembledSite,
  plan: ImageAssetPlan | undefined,
): ContractFinding[] {
  return [...checkPages(accepted, site), ...checkImages(accepted, site, plan)];
}

/** Sorted unique ids, for asserting a fixture fails for exactly its intended reasons. */
export function findingIds(findings: readonly ContractFinding[]): ContractTestId[] {
  return [...new Set(findings.map((finding) => finding.id))].sort((a, b) => a.localeCompare(b));
}
