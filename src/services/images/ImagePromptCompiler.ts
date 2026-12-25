// L9_META: layer=service, role=image_prompt_compiler, status=active, version=1.0.0
//
// Compile a slot's generation brief into a provider-agnostic prompt string.
// Deterministic: the same brief + compiler + tokens always yields the same
// prompt, so the generation cache fingerprint is stable across runs.

import type { ImageGenerationBrief } from "../../pipeline/evidence/ImageAssetPlan.js";

export const PROMPT_COMPILER_VERSION = "3.1.0";

/**
 * Rendering style a brief is compiled to. A brief that would depict people,
 * the client's staff or customers, or the client's work (crews, installs,
 * finished jobs) or the client's premises (a plant, an office, a fleet) is never
 * a photoreal image: a photo-like picture of invented staff, invented completed
 * jobs or an invented facility is an invented claim (AGENTS.md). Those become
 * illustrations. Only neutral scenes (materials, tools, textures, open land) may
 * be photographic, and even they show no people and no premises.
 */
export type GeneratedImageStyle = "illustration" | "photographic-neutral";

/** Words that put people, staff, customers, the client's work or its premises in the picture. */
const CLAIMING_WORDS: ReadonlySet<string> = new Set([
  "people",
  "person",
  "persons",
  "man",
  "men",
  "woman",
  "women",
  "staff",
  "team",
  "crew",
  "crews",
  "worker",
  "workers",
  "employee",
  "employees",
  "technician",
  "technicians",
  "installer",
  "installers",
  "contractor",
  "contractors",
  "roofer",
  "roofers",
  "plumber",
  "plumbers",
  "electrician",
  "electricians",
  "owner",
  "owners",
  "homeowner",
  "homeowners",
  "customer",
  "customers",
  "client",
  "clients",
  "family",
  "families",
  "portrait",
  "smiling",
  "handshake",
  "founder",
  "founders",
  "engineer",
  "engineers",
  "driver",
  "drivers",
  "attorney",
  "attorneys",
  "doctor",
  "doctors",
  "nurse",
  "nurses",
  "agent",
  "agents",
  "completed",
  "finished",
  "installed",
  "installing",
  "installation",
  "project",
  "projects",
  "job",
  "jobs",
  "testimonial",
  "facility",
  "facilities",
  "plant",
  "plants",
  "factory",
  "factories",
  "warehouse",
  "warehouses",
  "office",
  "offices",
  "headquarters",
  "building",
  "buildings",
  "storefront",
  "showroom",
  "workshop",
  "yard",
  "yards",
  "fleet",
  "truck",
  "trucks",
  "vehicle",
  "vehicles",
  "machinery",
]);
const CLAIMING_PHRASES = ["our work", "before and after", "before-and-after"] as const;

/** A style that is drawn, built or printed, so it already keeps a picture from passing for a photo. */
const DRAWN_STYLE = /\b(illustrat|draw|engrav|collage|sculptural|woodcut|linocut|line art|vector)/i;
/** Words that ask for a camera's picture, whatever else the style says. */
const CAMERA_STYLE = /photo|realis|cinematic|camera|film|lens|depth of field|\d\s?mm\b/i;

/** Whether a photograph of this would claim something about the client. */
export function claimsFact(text: string): boolean {
  const lower = text.toLowerCase();
  if (CLAIMING_PHRASES.some((phrase) => lower.includes(phrase))) return true;
  return lower.split(/[^a-z]+/).some((word) => CLAIMING_WORDS.has(word));
}

/** The style a brief must be rendered in (see GeneratedImageStyle). */
export function briefStyle(brief: ImageGenerationBrief): GeneratedImageStyle {
  const text = [brief.intent, brief.subject, brief.composition, brief.style]
    .filter(Boolean)
    .join(" ");
  return claimsFact(text) ? "illustration" : "photographic-neutral";
}

export type PromptCompilerName = "default" | "igor-motif";

export interface CompiledPrompt {
  prompt: string;
  style: GeneratedImageStyle;
  compiler: PromptCompilerName;
  compilerVersion: string;
}

export interface CompileOptions {
  compiler?: PromptCompilerName;
  designTokens?: Record<string, string>;
}

function paletteHint(tokens: Record<string, string> | undefined): string | undefined {
  if (!tokens) return undefined;
  const parts = ["primary", "secondary", "accent"]
    .map((key) => tokens[key])
    .filter((value): value is string => Boolean(value));
  return parts.length ? `Brand palette: ${parts.join(", ")}.` : undefined;
}

export function compileImagePrompt(
  brief: ImageGenerationBrief,
  options: CompileOptions = {},
): CompiledPrompt {
  const compiler = options.compiler ?? "default";
  const style = briefStyle(brief);
  const sentences: string[] = [];

  // A brief's own style cannot reintroduce photorealism for people, work or premises.
  const ownStyle =
    brief.style && !(style === "illustration" && CAMERA_STYLE.test(brief.style))
      ? brief.style
      : undefined;
  if (style === "illustration") {
    sentences.push(
      ownStyle && DRAWN_STYLE.test(ownStyle)
        ? "Clearly drawn or made by hand, never a camera image."
        : "Flat editorial illustration with simple geometric shapes and generous negative space; clearly drawn, never a camera image.",
    );
  } else if (!ownStyle && compiler === "igor-motif") {
    sentences.push(
      "Editorial, cinematic photograph with confident negative space and natural light.",
    );
  }
  sentences.push(`${brief.intent.trim().replace(/\.$/, "")}.`);
  if (brief.subject) sentences.push(`Subject: ${brief.subject}.`);
  if (brief.composition) sentences.push(`Composition: ${brief.composition}.`);
  if (ownStyle) sentences.push(`Style: ${ownStyle}.`);
  const palette = brief.palette ?? paletteHint(options.designTokens);
  if (palette) sentences.push(palette);
  if (brief.aspectRatio) sentences.push(`Aspect ratio ${brief.aspectRatio}.`);
  if (brief.exclusions?.length) sentences.push(`Do not include: ${brief.exclusions.join(", ")}.`);
  if (style === "illustration") {
    sentences.push(
      "Stylised figures only, no realistic people and no identifiable person, no real staff, customers, vehicles or completed client projects; no text, logos or watermarks.",
    );
  } else {
    sentences.push(
      "Neutral scene only: no people, no staff or customers, no completed client projects; natural detail, no text, logos or watermarks.",
    );
  }
  sentences.push(
    "Nothing in it may pass for the company's own building, plant, office, yard, vehicle, machine, product, document, certificate or award.",
  );

  return {
    prompt: sentences.join(" "),
    style,
    compiler,
    compilerVersion: PROMPT_COMPILER_VERSION,
  };
}
