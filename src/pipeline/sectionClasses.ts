// L9_META: layer=pipeline, role=section_class_vocabulary, status=active, version=1.0.0
//
// Campaign 11 M5-RET-ASM: the DomainSpec / blueprint component-class vocabulary, moved unchanged
// out of the retired astro_template SectionRegistry (integration/legacy-responsibilities.yaml
// R-14). It is a content-shape vocabulary that upstream stages read (spec validation, the page
// content contract, the blueprint FAQ rule, schema placement, rendered validation). It imports no
// template and renders nothing: composition on the realization path is presentation-spec
// semantics (website-bot.presentation-spec/v1 through templates/sce-gdr-02), never a fixed
// section registry or page preset (ADR-0024, D-02).
export const SECTION_COMPONENTS = [
  "hero",
  "trust_bar",
  "process",
  "audience_paths",
  "service_area",
  "cta",
  "final_cta",
  "compliance_note",
  "disclaimer",
  "faq",
  "confirmation",
  "contact_form",
  "gallery",
  "services_overview",
] as const;
export type SectionComponentName = (typeof SECTION_COMPONENTS)[number];
export function isRegisteredSection(value: string): value is SectionComponentName {
  return (SECTION_COMPONENTS as readonly string[]).includes(value);
}

/**
 * Opt-in static layout variants (WB-QAP-01). A route selects one through the
 * existing DomainSpec `route.template` field with the `layout:` prefix, e.g.
 * `layout:editorial`. The variant replaces only the generic prose fallback of
 * that route's unregistered sections; registered sections keep their own
 * component. Templates without the prefix (`homepage`, `service_page`, …) are
 * page-type names and never select a variant.
 */
export const LAYOUT_TEMPLATE_PREFIX = "layout:";
export const SECTION_LAYOUT_VARIANTS = ["editorial", "diagram"] as const;
export type SectionLayoutVariant = (typeof SECTION_LAYOUT_VARIANTS)[number];
export function isSectionLayoutVariant(value: string): value is SectionLayoutVariant {
  return (SECTION_LAYOUT_VARIANTS as readonly string[]).includes(value);
}

/** A generic section: rendered by the structured prose renderer or a layout variant. */
export const GENERIC_SECTION = "prose";

/**
 * Explicit abstract component-class correspondence (WB-GLUE-01). A blueprint
 * section names an abstract class; these whole tokens of its normalized class
 * select exactly one registered renderer. More than one candidate is
 * ambiguous and fails; none falls back to the generic structured renderer.
 */
const RENDERER_TOKENS: Readonly<Record<string, readonly string[]>> = {
  hero: ["hero", "masthead"],
  faq: ["faq", "faqs"],
  cta: ["cta", "conversion"],
  process: ["process", "steps", "workflow", "timeline"],
  trust_bar: ["trust", "credentials", "certifications"],
  gallery: ["gallery", "portfolio", "showcase"],
  contact_form: ["form"],
  services_overview: ["services", "offerings"],
  service_area: ["area", "coverage", "map"],
  audience_paths: ["audience", "audiences", "personas"],
  compliance_note: ["compliance", "disclaimer"],
};

/** Classes whose generic tokens name the structured prose renderer outright. */
const GENERIC_TOKENS: readonly string[] = ["prose", "text", "content", "rich_text", "body"];

/**
 * Visual or interactive compositions this template has no component for. A
 * section requesting one cannot be honored by prose and fails the build.
 */
const UNSUPPORTED_TOKENS: readonly string[] = [
  "video",
  "carousel",
  "slider",
  "calculator",
  "estimator",
  "configurator",
  "booking",
  "scheduler",
  "chat",
  "quiz",
];

export type RendererResolution =
  | { readonly kind: "registered"; readonly name: SectionComponentName }
  | { readonly kind: "layout"; readonly layout: SectionLayoutVariant }
  | { readonly kind: "generic" }
  | { readonly kind: "unsupported"; readonly token: string }
  | { readonly kind: "ambiguous"; readonly candidates: readonly string[] };

/**
 * Deterministically resolve a normalized blueprint component class to an
 * existing renderer: exact registered component, then explicit layout
 * variant, then the explicit token correspondence above.
 */
export function resolveSectionRenderer(normalizedClass: string): RendererResolution {
  if (isRegisteredSection(normalizedClass)) return { kind: "registered", name: normalizedClass };
  if (isSectionLayoutVariant(normalizedClass)) return { kind: "layout", layout: normalizedClass };
  const tokens = normalizedClass.split("_").filter(Boolean);
  const unsupported = tokens.find((token) => UNSUPPORTED_TOKENS.includes(token));
  if (unsupported) return { kind: "unsupported", token: unsupported };
  if (GENERIC_TOKENS.includes(normalizedClass)) return { kind: "generic" };
  const candidates = Object.entries(RENDERER_TOKENS)
    .filter(([, words]) => tokens.some((token) => words.includes(token)))
    .map(([name]) => name);
  if (candidates.length > 1) return { kind: "ambiguous", candidates };
  const [only] = candidates;
  if (only && isRegisteredSection(only)) return { kind: "registered", name: only };
  return { kind: "generic" };
}

/**
 * True when a section of this normalized component class is rendered by the
 * FAQ component, the only renderer that shows a route's `faqs` (Campaign 8
 * WB-2a, RC3). Structured data for FAQs is emitted only for routes with such a
 * section, so FAQPage JSON-LD never describes answers a visitor cannot see.
 */
export function rendersRouteFaqs(normalizedClass: string): boolean {
  const resolution = resolveSectionRenderer(normalizedClass);
  return resolution.kind === "registered" && resolution.name === "faq";
}

/**
 * Sections that never take a bound content image: the hero renders its own
 * image, forms/confirmations/CTAs/notices/FAQs are not visual regions, and the
 * gallery takes only gallery or project-proof imagery.
 */
const IMAGE_INELIGIBLE_SECTIONS = new Set([
  "hero",
  "contact_form",
  "confirmation",
  "cta",
  "final_cta",
  "compliance_note",
  "disclaimer",
  "faq",
  "gallery",
]);

/**
 * Whether a section rendered by `name` can show an identity-bound image of
 * `role`: the hero only its hero image, the gallery only gallery or
 * project-proof imagery, and no non-visual section any image.
 */
export function sectionShowsBoundImage(name: string, role: string): boolean {
  if (name === "hero") return role === "hero";
  if (name === "gallery") return role === "gallery" || role === "project_proof";
  return !IMAGE_INELIGIBLE_SECTIONS.has(name);
}
