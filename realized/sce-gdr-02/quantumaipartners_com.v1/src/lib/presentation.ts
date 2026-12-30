// L9_META: layer=generated_site, role=presentation_interpreter, status=generated (SCE-GDR-02 L3).
// biome-ignore-all format: compiler output (SCE-GDR-02); its bytes are pinned by digest
// Interprets website-bot.presentation-spec/v1 semantics against the pinned content. It holds no
// client data: every value it renders comes from the presentation spec, the content package or
// the DomainSpec, and each semantic token maps to a generic class or design-token value below.
import { content, images, leadCapture, presentation, spec } from "../data/site";
import { canonicalPath, siteConfig } from "./siteConfig";
import { pageColours, toneColours, usedTones } from "./tones";
import type {
  ContentRoute,
  ContentSection,
  DeliveredImage,
  Figure,
  Palette,
  PresentationRoute,
  PresentationSection,
} from "./types";

/** Generic scales: semantic token -> CSS value. No client value lives here. */
const SCALE = {
  base: { small: "1rem", medium: "1.0625rem", large: "1.125rem" },
  contrast: { restrained: "1.2", standard: "1.333", dramatic: "1.5", extreme: "1.618" },
  gutter: { compact: "1rem", normal: "1.5rem", generous: "clamp(1.25rem, 4vw, 3rem)" },
  width: { narrow: "48rem", normal: "64rem", wide: "76rem", full: "90rem" },
  radius: { square: "0", soft: "0.5rem", round: "1.25rem", graded: "1.125rem" },
  tracking: { tight: "-0.02em", normal: "0", wide: "0.14em" },
  weight: { light: "300", regular: "400", medium: "500", semibold: "600", bold: "700", black: "850" },
  aspect: { square: "1", portrait: "0.8", landscape: "1.5", wide: "1.7778", cinema: "2.3333" },
} as const;

const pick = <T extends Record<string, string>>(table: T, key: string | undefined, fallback: keyof T) =>
  table[(key ?? fallback) as keyof T] ?? table[fallback];

const fontStack = (name: string | undefined, generic: string) =>
  name ? `'${name.replace(/["'\\;]/g, "")}', ${generic}` : generic;

/**
 * A self-hosted face for a type role. The file name follows the factory's convention for vendored
 * variable fonts, the family in kebab case then "-latin-wght.woff2", under public/fonts. A compile
 * request ships a family by binding that file there; a family it does not ship keeps its fallback
 * stack and nothing is fetched from a third party.
 */
export interface TypeFace {
  family: string;
  file: string;
}

export function typeFaces(): TypeFace[] {
  const roles = presentation.visual_system.type.roles;
  const faces: TypeFace[] = [];
  for (const name of [roles.body, roles.display, roles.statement]) {
    if (!name) continue;
    const family = name.replace(/["'\\;]/g, "");
    if (faces.some((face) => face.family === family)) continue;
    const slug = family.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (slug) faces.push({ family, file: `/fonts/${slug}-latin-wght.woff2` });
  }
  return faces;
}

/** The design tokens of the presentation spec, as CSS custom properties on the document. */
export function themeVariables(): Record<string, string> {
  const vs = presentation.visual_system;
  const roles = vs.palette.roles;
  const vars: Record<string, string> = {};
  for (const [role, value] of Object.entries(roles)) vars[`color-${role.replaceAll("_", "-")}`] = value;
  vars["color-rule"] = roles[(vs.palette.rule_tone ?? "accent") as keyof Palette];
  if (vs.palette.rule_strength === "quiet") vars["color-rule"] = `color-mix(in srgb, ${vars["color-rule"]} 26%, ${roles.ground})`;
  vars["color-focus"] = roles[(vs.palette.focus_tone ?? "accent") as keyof Palette];
  vars["color-scheme"] = vs.palette.scheme;
  vars["font-display"] = fontStack(vs.type.roles.display, /\bserif\b/i.test(vs.type.roles.display ?? "") ? "Georgia, serif" : "system-ui, sans-serif");
  vars["font-body"] = fontStack(vs.type.roles.body, "system-ui, sans-serif");
  vars["font-statement"] = fontStack(vs.type.roles.statement ?? vs.type.roles.display, "Georgia, serif");
  vars["type-base"] = pick(SCALE.base, vs.type.scale?.base, "medium");
  vars["type-ratio"] = pick(SCALE.contrast, vs.type.scale?.contrast, "standard");
  vars["tracking-display"] = pick(SCALE.tracking, vs.type.tracking?.display, "normal");
  vars["tracking-eyebrow"] = pick(SCALE.tracking, vs.type.tracking?.eyebrow, "normal");
  vars["weight-display"] = pick(SCALE.weight, vs.type.weight?.display, "bold");
  vars["weight-statement"] = pick(SCALE.weight, vs.type.weight?.statement, "regular");
  vars["mark-ground"] = vs.palette.scheme === "light" ? roles.text : roles.ground;
  for (const [name, value] of Object.entries(pageColours(roles, vs.palette.scheme))) vars[name] = value;
  vars.gutter = pick(SCALE.gutter, vs.space?.gutter, "normal");
  vars["content-width"] = pick(SCALE.width, vs.space?.content_width, "normal");
  vars.radius = pick(SCALE.radius, vs.surfaces?.radius, "soft");
  return vars;
}

/** The stylesheet rules of the tones this presentation uses, for the theme stylesheet. */
export function toneRules(): string[] {
  const sections = presentation.routes.flatMap((route) => route.sections);
  return usedTones([...sections.map((section) => section.tone), presentation.footer.tone]).map(
    (tone) =>
      `.tone-${tone} { ${Object.entries(toneColours(presentation.visual_system.palette.roles, tone))
        .map(([name, value]) => `--${name}: ${value};`)
        .join(" ")} }`,
  );
}

/** The browser's own transition between two pages of the site; an at-rule, so it cannot be a class. */
export function transitionRules(): string[] {
  return presentation.visual_system.motion?.page_transition === "crossfade"
    ? ["@media (prefers-reduced-motion: no-preference) { @view-transition { navigation: auto; } }"]
    : [];
}

/** Document-level semantic classes (scheme, emphasis, motion, motifs, separators). */
export function documentClasses(): string[] {
  const vs = presentation.visual_system;
  return [
    `scheme-${vs.palette.scheme}`,
    `nav-placement-${presentation.navigation.placement.replaceAll("_", "-")}`,
    vs.palette.text_emphasis ? `emphasis-${vs.palette.text_emphasis}` : "",
    vs.type.eyebrow_case ? `eyebrow-${vs.type.eyebrow_case}` : "",
    vs.type.balanced_headings ? "balanced-headings" : "",
    vs.type.figures === "tabular" ? "figures-tabular" : "",
    presentation.actions.shape === "square" ? "actions-square" : "",
    vs.surfaces?.radius === "graded" ? "corners-graded" : "",
    vs.surfaces?.separator ? `separator-${vs.surfaces.separator}` : "",
    vs.motion?.policy ? `motion-${vs.motion.policy}` : "",
    ...Object.entries(vs.motifs ?? {}).map(([motif, value]) => `motif-${motif}-${value}`),
    vs.imagery ? `imagery-${vs.imagery.grade}` : "",
    `rhythm-${vs.space?.default_rhythm ?? "normal"}`,
  ].filter(Boolean);
}

export function routePresentation(path: string): PresentationRoute | undefined {
  return presentation.routes.find((route) => route.route === path);
}

/** Whether a page opens with a picture on a site that asks for it to load ahead of the typefaces. */
export function opensWithPicture(path: string): boolean {
  if (presentation.visual_system.type.loading !== "picture_first") return false;
  return routePresentation(path)?.sections[0]?.image !== undefined;
}

export function routeContent(path: string): ContentRoute | undefined {
  return content.find((route) => route.path === path);
}

export interface ResolvedSection {
  /** The route the section is on; a section picture is found by it. */
  route: string;
  semantics: PresentationSection;
  sections: ContentSection[];
  faqs: ContentRoute["faqs"];
}

/**
 * Binds each presentation section to the content it references, by section_id (and the
 * reserved `faqs` reference). A reference the content does not carry is an error, never a gap.
 */
export function resolveSections(path: string): ResolvedSection[] {
  const semantics = routePresentation(path);
  const page = routeContent(path);
  if (!semantics || !page) return [];
  if (path === leadFormRoute() && hasLiveForm() && !semantics.sections.some((section) => section.intent === "contact"))
    throw new Error(`${path}: a verified form has no contact-intent section to stand in`);
  return semantics.sections.map((section) => {
    const sections: ContentSection[] = [];
    let faqs: ContentRoute["faqs"] = [];
    for (const ref of section.content) {
      if (ref === "faqs") {
        faqs = page.faqs;
        continue;
      }
      const found = page.sections.find((candidate) => candidate.section_id === ref);
      if (!found) throw new Error(`presentation references ${ref}, absent from content route ${path}`);
      sections.push(found);
    }
    return { route: path, semantics: section, sections, faqs };
  });
}

/** Section ids the presentation places on a route; the content test requires all of them. */
export function placedSectionIds(path: string): string[] {
  return resolveSections(path).flatMap((resolved) => resolved.sections.map((s) => s.section_id));
}

/** Semantic classes for one presentation section. */
export function sectionClasses(declared: PresentationSection, pictureDelivered = true): string[] {
  // A picture the run did not deliver leaves the section as if none were declared.
  const section = pictureDelivered ? declared : { ...declared, image: undefined };
  const a = section.arrangement;
  const h = section.hierarchy;
  return [
    "section",
    section.tone && section.tone !== "ground" ? `toned tone-${section.tone}` : "",
    `intent-${section.intent}`,
    `layout-${a.layout}`,
    a.align ? `align-${a.align}` : "",
    a.ratio ? `ratio-${a.ratio.replaceAll("_", "-")}` : "",
    a.copy_side ? `copy-${a.copy_side}` : "",
    a.divider ? `divider-${a.divider}` : "",
    a.stagger ? "stagger" : "",
    h.focal ? `focal-${h.focal}` : "",
    h.measure ? `measure-${h.measure}` : "",
    h.lede === "large" ? "lede-large" : "",
    section.separator ? `rule-${section.separator}` : "",
    section.rhythm ? `rhythm-${section.rhythm}` : "",
    section.ground ? `ground-${section.ground.field}` : "",
    section.ground?.intensity ? `ground-${section.ground.intensity}` : "",
    section.ground?.horizon ? "ground-horizon" : "",
    `narrow-${section.responsive?.narrow ?? "stack"}`,
    section.responsive?.align ? `narrow-align-${section.responsive.align}` : "",
    section.image?.edge === "bleed" ? "picture-bleeds" : "",
    section.image?.overlap === "previous" ? "picture-overlaps" : "",
    section.image?.treatment === "backdrop" ? `backdrop-narrow-${section.image.narrow ?? "stack"}` : "",
    section.image ? `has-picture-${section.image.treatment.replaceAll("_", "-")}` : "",
    backdropOpens(section) ? "backdrop-opens" : "",
  ].filter(Boolean);
}

/** Whether a backdrop's section opens with its copy, which decides where a phone draws the picture. */
export const backdropOpens = (section: PresentationSection): boolean =>
  section.image?.treatment === "backdrop" && ["stack", "overlay"].includes(section.arrangement.layout) && !["numerals", "ruled"].includes(section.list_style ?? "");

/**
 * The delivered image for a section's declared role. Placements follow the image plan's keys:
 * "<route>:<role>", or "<route>:<role>#<section>" when several sections of a route share a role.
 * The section-qualified key wins, and the plain one belongs to the first section that has no key of
 * its own, so a section whose picture did not arrive shows none, never another section's.
 */
export function sectionImage(route: string, role: string, sectionIds: string[]): DeliveredImage | undefined {
  const own = (ids: string[]) => images.find((image) => ids.some((id) => image.placement === `${route}:${role}#${id}`));
  const qualified = own(sectionIds);
  if (qualified) return qualified;
  const owner = routePresentation(route)?.sections.find((section) => sectionRoles(section).includes(role) && !own(section.content));
  const plain = !owner || owner.content.some((id) => sectionIds.includes(id));
  return plain ? images.find((image) => image.placement === `${route}:${role}`) : undefined;
}

/** The picture roles a section shows: its own, and those of its scene's planes. */
function sectionRoles(section: PresentationSection): string[] {
  const planes = (section.scene?.layers ?? []).map((layer) => (layer.source === "image" ? layer.role : undefined));
  return [section.image?.role, section.image?.scenes_picture && "material", ...planes].filter((role): role is string => Boolean(role));
}

/**
 * Campaign 15 L3: `srcset` for a delivered image with narrower renditions, else undefined (a
 * plain src). Ported unchanged from the legacy shell (astro_template/src/lib/responsiveImage.ts
 * srcsetFor): every rendition narrower than the original, plus the original, ascending, so the
 * browser can always pick the full width.
 */
export function srcsetFor(image: {
  src: string;
  width: number;
  variants?: ReadonlyArray<{ src: string; width: number }>;
}): string | undefined {
  const variants = (image.variants ?? []).filter((variant) => variant.width < image.width);
  if (variants.length === 0) return undefined;
  return [...variants, { src: image.src, width: image.width }]
    .sort((left, right) => left.width - right.width)
    .map((entry) => `${entry.src} ${entry.width}w`)
    .join(", ");
}

/**
 * A length global.css states in rem, as the rem of a `sizes` attribute. The page sets its own root
 * font size (--type-base); `sizes`, like a media query, always reads rem at the browser's initial
 * one. So the stylesheet's 44rem is 46.75rem here when the base is 1.0625rem.
 */
const pageRem = (rem: number): string => {
  const base = Number.parseFloat(pick(SCALE.base, presentation.visual_system.type.scale?.base, "medium"));
  return `${Number((rem * base).toFixed(4))}rem`;
};

/** The layouts global.css sets in two columns above its 52rem breakpoint. */
const COLUMN_LAYOUTS = ["split", "pair", "sequence"];

/**
 * `sizes` for a section picture: never less than the width global.css draws it at, so the browser
 * never enlarges a rendition that is too narrow. An inset picture is at most 44rem wide. A picture
 * beside the copy sits in one column of the row, and the widest column any ratio gives is 2fr of
 * 3fr, of a row no wider than the content width. One bound covers every ratio: an even split is
 * advertised about a quarter wider than it is drawn, which can cost a desktop one rendition step and
 * costs a phone nothing. Everything else, and every picture below the breakpoint, is advertised at
 * the viewport width.
 *
 * A backdrop's `layout` is given only where its section opens with the copy (backdropOpens).
 */
export function pictureSizes(
  image: { treatment: string; aspect?: string; narrow_aspect?: string; narrow?: string; edge?: string; scenes?: number },
  file: { width: number; height: number },
  layout?: string,
): string {
  // A crop taller than the file enlarges it until its height is covered, so that much more is drawn.
  const enlarged = (aspect: string | undefined, length: string): string => {
    const shape = SCALE.aspect[aspect as keyof typeof SCALE.aspect];
    const factor = shape ? Number((file.width / file.height / Number(shape)).toFixed(3)) : 1;
    return factor > 1 ? `calc(${length} * ${factor})` : length;
  };
  const narrow = enlarged(image.narrow_aspect ?? image.aspect, "100vw");
  const { treatment } = image;
  // A strip is drawn whole at the content's width; a tablet sets its scenes in threes, and a phone
  // beside or above their names (global.css .journey-scene).
  if (treatment === "strip") {
    const scenes = image.scenes ?? 1;
    return `(min-width: 64rem) 100vw, (min-width: 40rem) ${Math.ceil((scenes * 100) / 3)}vw, (min-width: 23.4375rem) ${scenes * 7.75}rem, ${scenes * 14}rem`;
  }
  // A backdrop covers the section, whose height follows its copy: this allows for a screen of it.
  if (treatment === "backdrop") {
    const ratio = file.width / file.height;
    const screen = `max(100vw, ${Number((ratio * 100).toFixed(2))}vh)`;
    // Below 52rem global.css draws it in a box of its own: above the copy, 4:3 unless a narrow aspect
    // says otherwise, or as a band of clamp(14rem, 38svh, 22rem) under copy that opens the section.
    if (image.narrow === "cover") {
      if (!layout) return screen;
      const times = Number(ratio.toFixed(3));
      return `(max-width: 52rem) max(100vw, calc(${times} * clamp(${pageRem(14)}, 38vh, ${pageRem(22)}))), ${screen}`;
    }
    const factor = Number((ratio / (4 / 3)).toFixed(3));
    const box = image.narrow_aspect ? enlarged(image.narrow_aspect, "100vw") : factor > 1 ? `calc(100vw * ${factor})` : "100vw";
    return `(max-width: 52rem) ${box}, ${screen}`;
  }
  if (treatment === "inset") return `(min-width: ${pageRem(44)}) ${enlarged(image.aspect, pageRem(44))}, ${narrow}`;
  // A picture that bleeds is as tall as its section, so a landscape one is drawn wider than its half.
  if (image.edge === "bleed") return `(min-width: 52.0625rem) max(66vw, ${Number(((file.width / file.height) * 90).toFixed(2))}vh), ${narrow}`;
  if (treatment === "beside" && layout && COLUMN_LAYOUTS.includes(layout)) {
    const content = Number.parseFloat(pick(SCALE.width, presentation.visual_system.space?.content_width, "normal"));
    return `(min-width: 52.0625rem) ${enlarged(image.aspect, `min(66vw, ${pageRem(content * 0.67)})`)}, ${narrow}`;
  }
  const wide = enlarged(image.aspect, "100vw");
  return wide === narrow ? wide : `(min-width: 52.0625rem) ${wide}, ${narrow}`;
}

/**
 * `sizes` for a scene image plane. Its box is the section plus 6rem of overscan on each side, and
 * object-fit: cover scales the picture to whichever of the box's width and height needs more. The
 * height of a section follows its copy, which no viewport unit knows, so this allows for a section
 * two screens tall.
 *
 * The trade-off: on a phone the plane is as tall as the copy, so a landscape picture is drawn
 * several times wider than the screen and the phone is normally sent the original. That is how many
 * pixels the plane covers; advertising less would send a file the browser then enlarges. The
 * narrower renditions serve a plane only when the original is wider than it needs. Section pictures,
 * which a phone draws no wider than its screen, are where they save. In a section taller than two
 * screens the plane can still be drawn wider than advertised.
 */
export function sceneImageSizes(image: { width: number; height: number }): string {
  const overscan = pageRem(12);
  const ratio = Number((image.width / image.height).toFixed(4));
  return `max(100vw + ${overscan}, ${ratio} * (200vh + ${overscan}))`;
}

/**
 * `sizes` for the brand mark: never less than the width global.css draws it at in its context, so
 * the browser never enlarges a rendition that is too narrow (the rule F-509-1 set for section
 * pictures). `ratio` is the image's width over its height.
 *
 * - A compact mark (the navigation and the footer) is 2.25rem tall, so it is 2.25rem times the
 *   ratio wide.
 * - A mark that is a fold entry is as tall as min(clamp(5rem, 18svh, 14rem), 22vw), or that wide in
 *   an aperture ground. Here svh is advertised as vh, which is never smaller.
 * - Any other section mark is its prominence's --mark-size wide (seal 5rem, prominent
 *   clamp(6rem, 16vw, 12rem), monumental clamp(10rem, 30vw, 22rem)). An aperture ground draws its
 *   image at 71% of that, which this bound covers.
 * - A mark in a split heading takes --split-mark (at most clamp(12rem, 26vw, 24rem)) above the
 *   52rem breakpoint. Below it, a monumental one takes min(56vw, 30svh), and any other is sized as
 *   outside the split.
 * - A monumental fold entry that has the far side of the screen to itself is min(30vw, 52svh, 26rem)
 *   tall above that breakpoint.
 * - A mark that is lettering is at most 18rem wide, 30rem when it is monumental.
 */
export function markSizes(
  mark: { prominence: string; fold?: boolean; split?: boolean; ground?: string; farSide?: boolean; lettered?: boolean },
  image: { width: number; height: number },
): string {
  const ratio = Number((image.width / image.height).toFixed(4));
  const wide = (length: string): string => (ratio === 1 ? length : `calc(${length} * ${ratio})`);
  const aperture = mark.ground === "aperture";
  const foldEntry = `min(clamp(${pageRem(5)}, 18vh, ${pageRem(14)}), 22vw)`;
  const base: Record<string, string> = {
    seal: pageRem(5),
    prominent: `clamp(${pageRem(6)}, 16vw, ${pageRem(12)})`,
    monumental: `clamp(${pageRem(10)}, 30vw, ${pageRem(22)})`,
  };
  const outside = (): string => {
    if (mark.fold) return aperture ? foldEntry : wide(foldEntry);
    if (mark.prominence === "compact") return wide(pageRem(2.25));
    return base[mark.prominence] ?? base.prominent;
  };
  if (mark.lettered && !aperture && mark.prominence !== "compact") return `min(100vw, ${pageRem(mark.prominence === "monumental" ? 30 : 18)})`;
  if (mark.farSide && mark.fold && !aperture && mark.prominence === "monumental") return `(min-width: 52.0625rem) ${wide(`min(30vw, 52vh, ${pageRem(26)})`)}, ${outside()}`;
  if (!mark.split) return outside();
  const splitMark = `clamp(${pageRem(12)}, 26vw, ${pageRem(24)})`;
  // A compact mark is height-driven, so in a split heading it is --split-mark tall.
  const wideSplit = mark.prominence === "compact" ? wide(splitMark) : splitMark;
  const narrow = mark.prominence === "monumental" ? "min(56vw, 30vh)" : outside();
  return `(min-width: 52.0625rem) ${wideSplit}, ${narrow}`;
}

/** The capability's short name: "website-bot.capability/layered-parallax@1" -> "layered-parallax". */
export function capabilityName(ref: string): string {
  return ref.replace(/^website-bot\.capability\//, "").replace(/@\d+$/, "");
}

/**
 * Classes of a section's scene: the capability, its motion intensity and kind. The shell's stylesheet
 * keys every motion rule to them, inside prefers-reduced-motion: no-preference and
 * @supports (animation-timeline: view()), so without either the static composition renders.
 */
export function sceneClasses(section: PresentationSection): string[] {
  const scene = section.scene;
  if (!scene) return [];
  return [
    "scene",
    `capability-${capabilityName(scene.capability)}`,
    `scene-${scene.motion.kind}`,
    `scene-intensity-${scene.motion.intensity}`,
  ];
}

/** A heading longer than this is set one step below colossal, whose lines hold two or three words. */
const COLOSSAL_LETTERS = 34;
/** Nor does a colossal line hold a longer word than this on a phone. */
const COLOSSAL_WORD = 12;

/** Beside something, large type is no larger than its longest word allows in half a screen. */
function longWord(scale: string, text: string): string {
  if (scale !== "colossal" && scale !== "monumental") return "";
  const letters = Math.max(0, ...text.split(/[\s-]+/).map((word) => word.length));
  return `word-${[6, 8, 10, 12, 16].find((most) => letters <= most) ?? 16}`;
}

export function headingClasses(section: PresentationSection, text = ""): string[] {
  const h = section.hierarchy;
  const scale = h.heading_scale === "colossal" && (text.length > COLOSSAL_LETTERS || text.split(/\s+/).some((word) => word.length > COLOSSAL_WORD)) ? "monumental" : (h.heading_scale ?? "h2");
  return [
    "heading",
    `scale-${scale}`,
    longWord(scale, text),
    `role-${h.heading_role ?? "display"}`,
    h.heading_treatment ? `treatment-${h.heading_treatment}` : "",
  ].filter(Boolean);
}

/**
 * A list item written "Name: text", as its name and its text; otherwise the whole item is its text.
 * The words are the content's own: a style may only set the name apart.
 */
export function itemParts(item: string): { name?: string; text: string } {
  const parts = /^([^:.!?]{2,48}):\s+(\S.*)$/s.exec(item);
  return parts?.[1] && parts[2] ? { name: parts[1], text: parts[2] } : { text: item };
}

/** Text that begins like the middle of a sentence; a name written "iCloud" does not. */
export function opensLower(text: string): boolean {
  return /^\p{Ll}+(?=[\s,.;:!?]|$)/u.test(text);
}

/** The words of the content a figure's step names: a section's heading, or the name of one item. */
function stepName(figure: Figure, index: number, sections: ContentSection[]): string | undefined {
  const step = figure.steps?.[index];
  if (!step) return undefined;
  const section = sections.find((candidate) => candidate.section_id === step.section);
  if (!section) throw new Error(`figure step names ${step.section}, which is not a content section of its entry`);
  if (step.item === undefined) return section.heading;
  const items = section.blocks.find((block) => block.kind !== "paragraph" && block.items)?.items ?? [];
  const item = items[step.item];
  if (item === undefined) throw new Error(`figure step names item ${step.item} of ${step.section}, which has ${items.length}`);
  const parts = itemParts(item);
  return parts.name ?? parts.text;
}

/**
 * The list a diagram holds whole: one step for each item, in order. The diagram is then that list,
 * with every word of it, and stands in its place; the page does not say it twice. A drawn network, a
 * figure laid over its copy and one that scrolls with it keep their own column.
 */
export function drawnList(figure: Figure | undefined, sections: ContentSection[]): { section: string; block: number } | undefined {
  if (figure?.kind !== "diagram" || figure.form === "network" || figure.scroll_linked || figure.copy_relation === "overlay") return undefined;
  const steps = figure.steps ?? [];
  const section = sections.find((candidate) => candidate.section_id === steps[0]?.section);
  const block = section?.blocks.findIndex((candidate) => candidate.kind !== "paragraph" && candidate.items) ?? -1;
  const items = section?.blocks[block]?.items ?? [];
  if (!section || items.length === 0 || items.length !== figure.states.length) return undefined;
  return items.every((_, index) => steps[index]?.section === section.section_id && steps[index]?.item === index) ? { section: section.section_id, block } : undefined;
}

/**
 * The words a figure's states are shown by: a diagram's are those of the content its steps name, so a
 * diagram says nothing the page does not. An illustration, and a diagram without steps, shows the
 * declared states.
 */
export function stateLabels(figure: Figure, sections: ContentSection[]): string[] {
  return figure.states.map((state, index) => (figure.kind === "diagram" && stepName(figure, index, sections)) || state.replaceAll("_", " "));
}

export function blockRole(section: PresentationSection, sectionId: string, block: number) {
  return section.block_roles?.find((r) => r.section === sectionId && r.block === block)?.role;
}

/**
 * The level and classes of a section's headings after its first. The units of a pair, of columns, of
 * a lane and of an even sequence without a figure stand beside each other as equals, so they carry the same heading as the
 * first; any other unit is a part of what the first heading names. Under a page's h1 a part is an h2.
 */
export function headingLevel(
  section: PresentationSection,
  units: number,
  index: number,
  longest = "",
): { tag: "h2" | "h3"; classes: string[]; equals?: true } {
  const layout = section.arrangement.layout;
  const equals = index > 0 && (layout === "pair" || layout === "columns" || layout === "lane" || (layout === "sequence" && !section.figure && units % 2 === 0));
  if (equals) return { tag: "h2", classes: headingClasses(section, longest), equals };
  return { tag: index === 0 ? "h2" : "h3", classes: ["heading", "scale-h3", `role-${section.hierarchy.heading_role ?? "display"}`] };
}

/** The parts of a page a link can name: its content, and the lead form where a visitor can submit one. */
function pageAnchors(path: string): string[] {
  const form = leadFormRoute();
  const parts = ["main", ...pageIndex(path).map((entry) => entry.id)];
  const pending = leadCapture.pending_inquiry?.paths ?? [];
  return (hasLiveForm() || pending.length > 0) && form !== null && canonicalPath(form) === canonicalPath(path) ? [...parts, "quote", ...[...formPaths(), ...pending].map((entry) => entry.id)] : parts;
}

/**
 * The menu of a page's own parts: each entry the presentation names, under the heading that part
 * carries. An entry that names nothing the page shows is an error, so no dead link can ship.
 */
export function pageIndex(path: string): { id: string; label: string }[] {
  const route = routePresentation(path);
  return (route?.page_index ?? []).map((id) => {
    const section = route?.sections.find((candidate) => candidate.content.includes(id));
    const heading = routeContent(path)?.sections.find((candidate) => candidate.section_id === id)?.heading;
    const label = heading ?? (id === "faqs" ? section?.label : undefined);
    if (!section || !label) throw new Error(`${path}: page_index names ${id}, which the page does not show under a heading`);
    return { id, label };
  });
}

/** The columns of a matrix, from the names of its first row's items; every row names the same ones. */
export function matrixColumns(rows: ContentSection[]): string[] {
  const names = (row: ContentSection) => row.blocks.flatMap((block) => (block.items ?? []).map((item) => itemParts(item).name ?? ""));
  const columns = rows[0] ? names(rows[0]) : [];
  for (const row of rows)
    if (columns.length === 0 || columns.includes("") || names(row).join("|") !== columns.join("|"))
      throw new Error(`matrix row ${row.section_id} does not name the columns ${columns.join(", ")}`);
  return columns;
}

/**
 * Whether a link only leads to the page it stands on. The link is read as a browser reads it: "./",
 * "#", a query, a doubled slash, the page's own .html file and the site's own absolute address all name
 * this page, and a script leads to no other. A link to a part the page has leads somewhere; one to a
 * part it has not does not.
 */
export function leadsNowhere(href: string, path: string): boolean {
  const served = (at: string) => canonicalPath(at.replace(/\/{2,}/g, "/").replace(/(\/index)?\.html$/, ""));
  const page = new URL(`${siteConfig.siteUrl || "https://site.invalid"}${canonicalPath(path)}`);
  if (!URL.canParse(href, page.href)) return false;
  const target = new URL(href, page.href);
  if (["javascript:", "data:", "vbscript:"].includes(target.protocol)) return true;
  const host = (url: URL) => url.host.replace(/^www\./, "");
  if (!/^https?:$/.test(target.protocol) || host(target) !== host(page)) return false;
  const place = served(target.pathname);
  if (place !== served(path) && place !== served(page.pathname)) return false;
  return !pageAnchors(path).includes(target.hash.slice(1));
}

/**
 * The primary action, only as the run verified it (website-bot.lead-capture/v1): the operator's
 * label to a verified form or contact action, else the business's own phone, else none. A label
 * in the DomainSpec never makes a link by itself. On the page the action leads to it does what that
 * page is for instead of loading it again: it goes to the verified form, else it writes to the
 * verified email, else it calls the phone.
 */
export function primaryAction(path: string): { label: string; href: string } | null {
  const action = leadCapture.primary_action;
  if (!action || !leadsNowhere(action.href, path)) return action;
  if (pageAnchors(path).includes("quote")) return { label: action.label, href: `${path}#quote` };
  const contact = leadCapture.email_action ?? leadCapture.phone_action;
  return contact ? { label: action.label, href: contact.href } : null;
}

/**
 * The action that stays in the navigation: the primary action, or under a label of its own the contact
 * page as a whole, which serves every kind of visitor.
 */
export function persistentNavAction(path: string): { label: string; href: string } | null {
  if (presentation.actions.persistent !== "navigation") return null;
  const label = spec.conversion_authority?.contact_label;
  const route = leadFormRoute();
  if (!label || !route) return primaryAction(path);
  const href = hasLiveForm() || leadCapture.pending_inquiry ? `${route}#quote` : route;
  return leadsNowhere(href, path) ? null : { label, href };
}

/** The footer's groups with their routes; every route the footer lists stands in exactly one. */
export function footerGroups<Route extends { slug: string }>(routes: readonly Route[]): { label: string; routes: Route[] }[] {
  const groups = spec.footer_groups;
  if (!groups) return [];
  const named = groups.flatMap((group) => group.routes);
  const listed = routes.map((route) => route.slug);
  if ([...named].sort().join() !== [...listed].sort().join()) throw new Error(`the footer groups name ${named.join(", ")}, and the footer lists ${listed.join(", ")}`);
  return groups.map((group) => ({ label: group.label, routes: group.routes.flatMap((slug) => routes.filter((route) => route.slug === slug)) }));
}

/** The screens, in rem, from which the stylesheet can show the navigation's routes in one row. */
const NAVIGATION_SCREENS = [52, 64, 80, 85, 100] as const;

/**
 * The narrowest of them the routes fit on, from the length of what the row shows: the labels at 0.9rem,
 * the business name beside the mark, and the persistent action, each letter about 0.55em, with their
 * own padding and the gaps. The estimate is on the wide side; below that screen the navigation is its
 * disclosure, and where even the widest is too narrow it is that on every screen.
 */
export function navigationFit(labels: readonly string[], action: string | undefined): number | "none" {
  const letters = (text: string) => text.length * 0.55;
  // A floating bar sets its routes a size smaller and closer together.
  const floating = presentation.navigation.placement === "floating_bar";
  const routes = letters(labels.join("")) * (floating ? 0.82 : 0.9) + labels.length * (floating ? 1.15 : 1.45);
  // A matched name is drawn at up to 2.25rem (global.css .nav-name-matched).
  const name = letters(siteConfig.businessName) * (presentation.visual_system.brand_mark?.name === "matched" ? (floating ? 1.7 : 2) : 1);
  const rem = (floating ? 5 : 7) + routes + name + (action ? letters(action) + 4 : 0);
  const base = Number.parseFloat(pick(SCALE.base, presentation.visual_system.type.scale?.base, "medium"));
  return NAVIGATION_SCREENS.find((screen) => rem * base <= screen) ?? "none";
}

/**
 * The route the lead form stands on, as the run's lead-capture input names it; null for none. A
 * verified form action stands on the form route. Without one, the verified contact action stands on
 * its own route.
 */
export function leadFormRoute(): string | null {
  return leadCapture.form_action ? leadCapture.form_route : (leadCapture.contact_action?.route ?? leadCapture.form_route);
}

/** The provider-hosted form this run verified, when it is the one the lead form shows. */
export function embeddedForm(): string | null {
  const contact = leadCapture.contact_action;
  return !leadCapture.form_action && contact?.kind === "embedded_form" ? (contact.embedUrl ?? null) : null;
}

/** The forms of a contact page that offers one for each kind of inquiry; none where it has one form. */
export function formPaths(): { id: string; label: string; embedUrl: string }[] {
  return embeddedForm() ? (leadCapture.contact_action?.paths ?? []) : [];
}

/** Whether a visitor can submit a form here: this run verified a form action or an embedded form. */
export function hasLiveForm(): boolean {
  return leadCapture.form_action !== null || embeddedForm() !== null;
}

/**
 * Whether the lead form has something to add to a route. When the only verified contact action is the
 * email and the route's fold already offers it (the channel entry), a second copy adds nothing.
 */
export function leadFormAddsContact(path: string): boolean {
  if (hasLiveForm() || leadCapture.contact_action?.kind !== "email") return true;
  return !(routePresentation(path)?.fold.includes("channel") ?? false);
}

/**
 * The links of a list that this page can show, in order, each target once. A target is found by its
 * route_id, else by its path. A link to the page itself, to a noindex route, to a route this site does
 * not publish, or without anchor text is not rendered, so no dead link can ship; rendered-site
 * validation fails the build for a target the site does not publish.
 */
function shownLinks<Link extends { target_route_id: string; anchor_text: string }>(
  links: Link[],
  seen: Set<string>,
): { link: Link; label: string; href: string }[] {
  return links.flatMap((link) => {
    const target = content.find((route) => route.route_id === link.target_route_id)?.path ?? link.target_route_id;
    const route = spec.routes.find((candidate) => canonicalPath(candidate.slug) === canonicalPath(target));
    const label = link.anchor_text.trim();
    if (!route || route.noindex === true || label === "" || seen.has(canonicalPath(route.slug))) return [];
    seen.add(canonicalPath(route.slug));
    return [{ link, label, href: route.slug }];
  });
}

/** The links the content package places inside this page's body copy. */
const copyLinks = (path: string, seen = new Set([canonicalPath(path)])) =>
  shownLinks(routeContent(path)?.contextual_links ?? [], seen);

/**
 * The related pages of a route: the content package's own internal links, in its order and with its
 * anchor text. A page the copy already links to is not listed again.
 */
export function relatedLinks(path: string): { label: string; href: string }[] {
  const seen = new Set([canonicalPath(path)]);
  copyLinks(path, seen);
  return shownLinks(routeContent(path)?.internal_links ?? [], seen).map(({ label, href }) => ({ label, href }));
}

/** One piece of body copy: a paragraph block, or one item of a list block. */
export interface CopyPlace {
  route: string;
  section: string;
  block: number;
  item?: number;
}

/** Where `words` stand in `text` as whole words, or -1. Part of a hyphenated word is not a whole word. */
function wordsAt(text: string, words: string): number {
  const letter = "[\\p{L}\\p{M}\\p{N}_]";
  const hyphen = "[-\\u2010\\u2011]?";
  const isLetter = new RegExp(letter, "u");
  const before = isLetter.test(words.charAt(0)) ? `(?<!${letter}${hyphen})` : "";
  const after = isLetter.test(words.charAt(words.length - 1)) ? `(?!${hyphen}${letter})` : "";
  const literal = words.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return text.search(new RegExp(`${before}${literal}${after}`, "u"));
}

/** The words of one place the content package links to another page, in reading order. */
function placedLinks({ route, section, block, item }: CopyPlace, text: string): { label: string; href: string; at: number }[] {
  let end = 0;
  return copyLinks(route)
    .filter(({ link }) => link.section_id === section && link.block_index === block && link.item_index === item)
    .map(({ label, href }) => ({ label, href, at: wordsAt(text, label) }))
    .filter(({ at }) => at !== -1)
    .sort((a, b) => a.at - b.at)
    .filter(({ label, at }) => {
      if (at < end) return false;
      end = at + label.length;
      return true;
    });
}

/** The text of one place, or its part from `from` to `to`, split where its words link to another page. */
export function copyParts(place: CopyPlace, text: string, from = 0, to = text.length): { text: string; href?: string }[] {
  const parts: { text: string; href?: string }[] = [];
  let end = from;
  for (const { label, href, at } of placedLinks(place, text)) {
    if (at < from || at + label.length > to) continue;
    if (at > end) parts.push({ text: text.slice(end, at) });
    parts.push({ text: label, href });
    end = at + label.length;
  }
  if (end < to) parts.push({ text: text.slice(end, to) });
  return parts;
}

/**
 * Where the name of an item written "Name: text" ends and its text begins. None for an item without a
 * name, or with a link over the place where the two meet: that link stays one link, in a whole item.
 */
export function itemSplit(place: CopyPlace, item: string): { nameEnd: number; textStart: number } | null {
  const { name, text } = itemParts(item);
  if (!name) return null;
  const nameEnd = name.length;
  const textStart = item.length - text.length;
  const across = placedLinks(place, item).some(({ label, at }) => at < textStart && at + label.length > nameEnd);
  return across ? null : { nameEnd, textStart };
}

/** The delivered brand mark, when this run delivers one. */
function brandImage(): DeliveredImage | undefined {
  const asset = presentation.visual_system.brand_mark?.asset ?? "global:logo";
  return images.find((image) => image.placement === asset);
}

/** The tab icon: the delivered brand mark in its narrowest rendition; none when none is delivered. */
export function favicon(): { href: string; type: string } | undefined {
  const mark = brandImage();
  if (!mark) return undefined;
  const href = mark.variants?.[0]?.src ?? mark.src;
  const extension = href.slice(href.lastIndexOf(".") + 1).toLowerCase();
  const type = { jpg: "jpeg", svg: "svg+xml", ico: "x-icon" }[extension] ?? extension;
  return { href, type: `image/${type}` };
}

/**
 * The picture a shared link shows: the route's own delivered hero, else the home page's, else the
 * brand mark. Its URL is absolute, so a site with no declared URL has none, and neither has a site
 * that delivers none of these images.
 */
export function socialImage(path: string): { url: string; width: number; height: number; alt: string } | undefined {
  const image =
    images.find((candidate) => candidate.placement === `${path}:hero`) ??
    images.find((candidate) => candidate.placement === "/:hero") ??
    brandImage();
  if (!image || !siteConfig.siteUrl) return undefined;
  return { url: `${siteConfig.siteUrl}${image.src}`, width: image.width, height: image.height, alt: image.alt };
}

/** Whether this is the first section of its route whose intent is contact: the form stands once. */
export function isFirstContactSection(path: string, section: PresentationSection): boolean {
  return routePresentation(path)?.sections.find((candidate) => candidate.intent === "contact") === section;
}

/** Secondary action: the content's own call to action for the section, if it leads anywhere. */
export function secondaryAction(sections: ContentSection[], path: string): { label: string; href: string } | null {
  const cta = sections.find((s) => s.cta)?.cta;
  return cta && !leadsNowhere(cta.action, path) ? { label: cta.label, href: cta.action } : null;
}

/** The fold vocabulary of website-bot.presentation-spec/v1 (routes[].fold). */
export const FOLD_ENTRIES = ["heading", "lede", "primary_action", "mark", "channel"] as const;
export type FoldEntry = (typeof FOLD_ENTRIES)[number];

export interface FoldPlan {
  entries: FoldEntry[];
  /** Block index of the lede in the first content section, when the fold asks for one. */
  ledeBlock?: number;
  primary?: { label: string; href: string };
  channel?: { label: string; href: string };
  markAsset?: string;
}

type FoldContext = {
  primary: { label: string; href: string } | null;
  contactEmail?: string;
  markAsset?: string;
  hasMarkImage: boolean;
};

/** Index of the paragraph the presentation names as a section's lede, when it names one. */
export function declaredLede(section: PresentationSection, lead: ContentSection | undefined): number | undefined {
  const block = section.block_roles?.find((r) => r.role === "lede" && r.section === lead?.section_id)?.block;
  return block !== undefined && lead?.blocks[block]?.kind === "paragraph" ? block : undefined;
}

/** Index of the paragraph a fold lede shows: the declared lede block, else the first paragraph. */
function foldLedeBlock(
  route: Pick<PresentationRoute, "route" | "sections">,
  lead: ContentRoute["sections"][number] | undefined,
): number {
  const declared = route.sections[0]?.block_roles?.find((r) => r.role === "lede" && r.section === lead?.section_id);
  const index = declared?.block ?? lead?.blocks.findIndex((b) => b.kind === "paragraph");
  if (index === undefined || index < 0 || lead?.blocks[index]?.kind !== "paragraph")
    throw new Error(`${route.route}: fold lede has no paragraph to show`);
  return index;
}

/** Applies one fold entry to the plan, or throws when the inputs cannot satisfy it. */
function applyFoldEntry(
  plan: FoldPlan,
  entry: FoldEntry,
  route: Pick<PresentationRoute, "route" | "sections">,
  lead: ContentRoute["sections"][number] | undefined,
  context: FoldContext,
): void {
  const fail = (reason: string): never => {
    throw new Error(`${route.route}: fold ${entry} ${reason}`);
  };
  switch (entry) {
    case "heading":
      if (!lead?.heading) fail("has no content");
      return;
    case "lede":
      plan.ledeBlock = foldLedeBlock(route, lead);
      return;
    case "primary_action":
      plan.primary = context.primary ?? fail("has no primary action");
      return;
    case "channel": {
      const email = context.contactEmail || fail("has no contact address");
      plan.channel = { label: email, href: `mailto:${email}` };
      return;
    }
    case "mark":
      if (!context.hasMarkImage) fail("has no brand mark image");
      plan.markAsset = context.markAsset;
      return;
    default:
      throw new Error(`${route.route}: unknown fold entry ${entry}`);
  }
}

/**
 * What the first section must show in the first viewport, above any navigation. Each fold entry
 * resolves to something the spec or content actually carries; an entry it cannot honour is an
 * error, never a silent omission (fail closed).
 */
export function foldPlan(
  route: Pick<PresentationRoute, "route" | "fold" | "sections">,
  page: Pick<ContentRoute, "sections">,
  context: FoldContext,
): FoldPlan {
  const plan: FoldPlan = { entries: [] };
  const lead = page.sections.find((s) => s.section_id === route.sections[0]?.content[0]);
  for (const entry of route.fold as FoldEntry[]) {
    applyFoldEntry(plan, entry, route, lead, context);
    plan.entries.push(entry);
  }
  return plan;
}

/** The fold plan of a route in the pinned inputs. */
export function routeFold(path: string): FoldPlan | undefined {
  const semantics = routePresentation(path);
  const page = routeContent(path);
  if (!semantics || !page) return undefined;
  const markAsset = presentation.visual_system.brand_mark?.asset;
  // A page whose first section leads with its content's own action shows that one in the fold.
  const first = semantics.sections[0];
  const lead = page.sections.filter((section) => first?.content.includes(section.section_id));
  return foldPlan(semantics, page, {
    primary: first?.actions === "section_primary" ? secondaryAction(lead, path) : primaryAction(path),
    contactEmail: leadCapture.email_action?.label,
    markAsset,
    hasMarkImage: images.some((image) => image.placement === markAsset),
  });
}
