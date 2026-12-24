// L9_META: layer=intelligence, role=creative_brief, status=active, version=1.0.0
//
// WB-CREATIVE-INTELLIGENCE-01: what the presentation author knows about the business before it
// decides how the site looks. Until now it received a name, a vertical and section ids, so every
// site was authored blind. The brief is compiled, deterministically, from what the run already
// holds: the DomainSpec, the accepted blueprint, the client's vision, the abstracted design
// references and the accepted content. It adds no call and no new authority:
//
//   - copy is a read-only outline (headings, lengths, a short excerpt). The author arranges the
//     content SEO-Bot wrote; its reply is still refused if it carries any copy of its own;
//   - an observed competitor or source palette is never passed as a palette to use (WBV2-007);
//   - what is missing is named in `unknown`, never filled in.
import type { ContentBlock, StructuredContentPackageArtifact } from "@quantum-l9/bot-interop";
import { FONT_CATALOG } from "../../astro_template/src/styles/fontCatalog.js";
import type { BuildContext } from "../pipeline/BuildContext.js";
import {
  FACTUAL_ROLES,
  isBrandMarkCandidate,
  isLogoSlot,
} from "../services/images/ImageAssetPlanner.js";
import type { MarkGround } from "../services/images/markGround.js";
import { resolveClientVision, resolvePaletteAuthority } from "./design-authority.js";

export const CREATIVE_BRIEF_SCHEMA = "website-bot.creative-brief/v1" as const;

export interface BriefTypeface {
  readonly family: string;
  readonly category: "sans-serif" | "serif";
  /** The weights the self-hosted variable file carries. */
  readonly weights: string;
}

export interface BriefBlock {
  readonly block: number;
  readonly kind: ContentBlock["kind"];
  readonly words: number;
  readonly items?: number;
  readonly excerpt: string;
}

export interface BriefSection {
  readonly section_id: string;
  readonly heading?: string;
  readonly heading_words: number;
  readonly has_subheading: boolean;
  readonly blocks: readonly BriefBlock[];
  readonly has_action: boolean;
}

export interface BriefRoute {
  readonly route: string;
  readonly purpose?: string;
  readonly sections: readonly BriefSection[];
  readonly faqs: number;
}

export interface BriefPicture {
  readonly id: string;
  readonly origin: "client" | "client_site";
  readonly placement?: string;
  readonly width?: number;
  readonly height?: number;
  readonly shows?: string;
}

export interface CreativeBrief {
  readonly schema: typeof CREATIVE_BRIEF_SCHEMA;
  readonly business: {
    readonly name: string;
    readonly vertical: string;
    readonly region?: string;
    readonly language: string;
  };
  readonly positioning: {
    readonly audience: readonly string[];
    readonly problem: readonly string[];
    readonly outcome: readonly string[];
    readonly mechanism: readonly string[];
    readonly differentiators: readonly string[];
    readonly reasons_to_believe: readonly string[];
  };
  readonly brand: {
    readonly personality: readonly string[];
    readonly visual_preferences: readonly string[];
    readonly liked: readonly string[];
    readonly disliked: readonly string[];
    readonly preserve: readonly string[];
    readonly change: readonly string[];
    readonly constraints: readonly string[];
    /** Only colours the client declared, or a resolved DomainSpec states. Never an observed one. */
    readonly palette: Readonly<Record<string, string>>;
    /** Whether the client's logo is at hand, so a mark can be shown. */
    readonly mark_supplied: boolean;
    /** What visual_system.brand_mark.asset must be to show it, and what the logo looks like. */
    readonly mark_asset?: string;
    readonly mark_shows?: string;
    /** What the logo's file is drawn on, measured: the value visual_system.brand_mark.ground takes. */
    readonly mark_ground?: MarkGround;
  };
  readonly direction: {
    readonly experience_attributes: readonly string[];
    readonly differentiation: readonly string[];
    readonly forbid: readonly string[];
    readonly principles: readonly string[];
    readonly desired_attributes: readonly string[];
    readonly rejected_attributes: readonly string[];
    readonly market_look: readonly string[];
  };
  readonly references: Readonly<Record<string, readonly string[]>>;
  readonly conversion: {
    readonly primary_action?: string;
    readonly secondary_actions: readonly string[];
  };
  readonly content: readonly BriefRoute[];
  readonly pictures: {
    readonly supplied: readonly BriefPicture[];
    /** Whether an illustrative role with no supplied picture may be generated. */
    readonly generation: boolean;
    /** Roles that show real people, work or credentials: placed only when the client supplied one. */
    readonly supplied_only_roles: readonly string[];
  };
  readonly typefaces: readonly BriefTypeface[];
  /** Inputs this run does not have. The author must not invent them. */
  readonly unknown: readonly string[];
}

const EXCERPT = 140;
const LIST_CAP = 12;
const PICTURE_CAP = 24;

const words = (text: string | undefined): number =>
  (text ?? "").trim().split(/\s+/).filter(Boolean).length;

const excerpt = (text: string): string => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= EXCERPT ? flat : `${flat.slice(0, EXCERPT - 1).trimEnd()}…`;
};

/** Trimmed, non-empty, unique, in declared order, and bounded. */
const list = (values: readonly string[] | undefined): string[] =>
  [...new Set((values ?? []).map((value) => String(value).trim()).filter(Boolean))].slice(
    0,
    LIST_CAP,
  );

/**
 * The families a compiled site can load: the shell reads one variable file per family, named after
 * it. A catalogue family shipped only as separate weights is left out, so the author cannot choose
 * a face the visitor would never see.
 */
export function loadableTypefaces(): BriefTypeface[] {
  return FONT_CATALOG.filter((font) =>
    font.faces.some((face) => face.file === variableFontFile(font.family)),
  ).map((font) => ({
    family: font.family,
    category: font.category,
    weights: font.faces[0]?.weight ?? "400",
  }));
}

/** The site-root path of a family's variable file (the shell's naming rule, lib/presentation.ts). */
export function variableFontFile(family: string): string {
  return `/fonts/${family.trim().toLowerCase().replace(/\s+/g, "-")}-latin-wght.woff2`;
}

function outlineBlock(block: ContentBlock, index: number): BriefBlock {
  if ("items" in block) {
    const text = block.items.join("; ");
    return {
      block: index,
      kind: block.kind,
      words: words(text),
      items: block.items.length,
      excerpt: excerpt(text),
    };
  }
  return { block: index, kind: block.kind, words: words(block.text), excerpt: excerpt(block.text) };
}

/** The accepted content as a read-only outline the author can lay out against. */
export function contentOutline(
  contentPackage: StructuredContentPackageArtifact | undefined,
  purposes: ReadonlyMap<string, string> = new Map(),
): BriefRoute[] {
  return (contentPackage?.payload.routes ?? []).map((route) => ({
    route: route.route_id,
    ...(purposes.get(route.route_id) ? { purpose: purposes.get(route.route_id) } : {}),
    sections: route.sections.map((section) => ({
      section_id: section.section_id,
      ...(section.heading ? { heading: excerpt(section.heading) } : {}),
      heading_words: words(section.heading),
      has_subheading: Boolean(section.subheading?.trim()),
      blocks: section.blocks.map(outlineBlock),
      has_action: Boolean(section.cta),
    })),
    faqs: route.faqs?.length ?? 0,
  }));
}

const isLogo = (image: { id: string; intendedPlacement?: string }): boolean =>
  isLogoSlot({ id: image.id, placement: image.intendedPlacement ?? "" });

/** The one placement a run delivers the client's logo at. */
export const MARK_ASSET = "global:logo";

function markWords(ctx: BuildContext): string | undefined {
  const words = (ctx.domainSpec.assets?.providedImages ?? []).find(isLogo)?.altText;
  return words ? excerpt(words) : undefined;
}

export function markSupplied(ctx: BuildContext): boolean {
  return (
    (ctx.domainSpec.assets?.providedImages ?? []).some(isLogo) ||
    (ctx.sourceSiteManifest?.images ?? []).some(isBrandMarkCandidate)
  );
}

/** The file of the logo this run would show; undefined when there is none to read. */
export function markFile(ctx: BuildContext): string | undefined {
  return (
    (ctx.domainSpec.assets?.providedImages ?? []).find(isLogo)?.path ??
    (ctx.sourceSiteManifest?.images ?? []).find((image) => isBrandMarkCandidate(image))?.localPath
  );
}

/** Pictures a section can show. The logo is not one: it is the brand mark. */
function suppliedPictures(ctx: BuildContext): BriefPicture[] {
  const pictures = (ctx.domainSpec.assets?.providedImages ?? []).filter(
    (image) => !isLogo(image) && !image.intendedPlacement?.startsWith("global:"),
  );
  const provided = pictures.map((image) => ({
    id: image.id,
    origin: "client" as const,
    ...(image.intendedPlacement ? { placement: image.intendedPlacement } : {}),
    ...(image.altText ? { shows: excerpt(image.altText) } : {}),
  }));
  const photographs = (ctx.sourceSiteManifest?.images ?? []).filter(
    (image) => !isBrandMarkCandidate(image),
  );
  const harvested = photographs.map((image) => ({
    id: image.id,
    origin: "client_site" as const,
    width: image.width,
    height: image.height,
    ...(image.altText || image.title
      ? { shows: excerpt(String(image.altText || image.title)) }
      : {}),
  }));
  return [...provided, ...harvested].slice(0, PICTURE_CAP);
}

/**
 * The palette with authority (resolvePaletteAuthority: a resolved design spec outranks the client's
 * vision). A run without a blueprint resolves it here, the same way. Observed palettes never count.
 */
function declaredPalette(ctx: BuildContext): Record<string, string> {
  const authority =
    ctx.websiteBlueprint?.payload.design_direction.palette_authority ??
    resolvePaletteAuthority({
      spec: ctx.domainSpec,
      clientVision: ctx.clientVision ?? resolveClientVision(ctx.domainSpec),
    });
  return authority.source === "none" ? {} : { ...authority.tokens };
}

function references(ctx: BuildContext): Record<string, string[]> {
  const intelligence = ctx.designReferenceIntelligence;
  if (!intelligence?.declared) return {};
  const groups: Record<string, string[]> = {
    wanted: list(intelligence.positive_patterns),
    unwanted: list(intelligence.negative_patterns),
    layout: list(intelligence.layout_principles),
    hierarchy: list(intelligence.hierarchy_principles),
    interaction: list(intelligence.interaction_principles),
    density: list(intelligence.density_principles),
    typography: list(intelligence.typography_characteristics),
    imagery: list(intelligence.imagery_characteristics),
  };
  return Object.fromEntries(Object.entries(groups).filter(([, values]) => values.length > 0));
}

/** The creative brief of this run. Pure over the context: the same run gives the same brief. */
export function compileCreativeBrief(ctx: BuildContext, markGround?: MarkGround): CreativeBrief {
  const spec = ctx.domainSpec;
  const value = spec.value_proposition;
  const vision = ctx.clientVision ?? spec.client_vision;
  const blueprint = ctx.websiteBlueprint?.payload;
  const direction = blueprint?.design_direction;
  const palette = declaredPalette(ctx);
  const content = contentOutline(
    ctx.structuredContentPackage,
    new Map((blueprint?.routes ?? []).map((route) => [route.route_id, excerpt(route.purpose)])),
  );
  const pictures = suppliedPictures(ctx);
  const brief = {
    schema: CREATIVE_BRIEF_SCHEMA,
    business: {
      name: spec.business_name,
      vertical: spec.vertical,
      ...(spec.geography?.primary_state ? { region: spec.geography.primary_state } : {}),
      language: spec.language ?? "en",
    },
    positioning: {
      audience: list(value?.target_customer),
      problem: list(value?.problem),
      outcome: list(value?.outcome),
      mechanism: list(value?.mechanism),
      differentiators: list(value?.differentiators),
      reasons_to_believe: list(value?.reasons_to_believe),
    },
    brand: {
      personality: list(vision?.brand_attributes),
      visual_preferences: list(vision?.visual_preferences),
      liked: list(vision?.liked_examples),
      disliked: list(vision?.disliked_examples),
      preserve: list(vision?.preserve),
      change: list(vision?.change),
      constraints: list(vision?.explicit_constraints),
      palette,
      mark_supplied: markSupplied(ctx),
      ...(markSupplied(ctx) ? { mark_asset: MARK_ASSET } : {}),
      ...(markWords(ctx) ? { mark_shows: markWords(ctx) } : {}),
      ...(markGround ? { mark_ground: markGround } : {}),
    },
    direction: {
      experience_attributes: list(blueprint?.strategy.experience_attributes),
      differentiation: list(blueprint?.strategy.differentiation),
      forbid: list(blueprint?.strategy.forbid),
      principles: list(direction?.principles),
      desired_attributes: list(direction?.desired_attributes),
      rejected_attributes: list(direction?.rejected_attributes),
      market_look: list(direction?.palette_authority.observed_characteristics),
    },
    references: references(ctx),
    conversion: {
      ...((blueprint?.conversion.primary_action ?? spec.conversion_authority?.primary_action)
        ? {
            primary_action:
              blueprint?.conversion.primary_action ?? spec.conversion_authority?.primary_action,
          }
        : {}),
      secondary_actions: list(
        blueprint?.conversion.secondary_actions ?? spec.conversion_authority?.secondary_actions,
      ),
    },
    content,
    pictures: {
      supplied: pictures,
      generation: spec.assets?.generation?.enabled !== false,
      supplied_only_roles: [...FACTUAL_ROLES].sort(),
    },
    typefaces: loadableTypefaces(),
  };
  const unknown = [
    brief.positioning.audience.length === 0 ? "audience" : undefined,
    brief.brand.personality.length + brief.direction.experience_attributes.length === 0
      ? "brand personality"
      : undefined,
    Object.keys(palette).length === 0 ? "brand colours" : undefined,
    pictures.length === 0 ? "client photography" : undefined,
    Object.keys(brief.references).length === 0 ? "design references" : undefined,
  ].filter((item): item is string => item !== undefined);
  return { ...brief, unknown };
}
