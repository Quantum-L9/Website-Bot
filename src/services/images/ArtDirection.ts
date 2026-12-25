// L9_META: layer=service, role=image_art_direction, status=active, version=1.0.0
//
// What a presentation asks of its pictures (WB-CREATIVE-INTELLIGENCE-01). The accepted presentation
// declares one imagery direction for the whole site (medium, light, colour grade) and, for each
// picture, a motif and the place it takes in the layout. This turns those closed values into the
// words of a generation brief, so every picture of a site is asked for in the same hand and composed
// for the frame it will stand in. It is deterministic, and it holds no client value.
//
// It never decides what a picture may claim: the truth guard of ImagePromptCompiler applies to every
// brief, and the motifs name materials, objects and light, never a place, a person or finished work.
import type { ImageGenerationBrief } from "../../pipeline/evidence/ImageAssetPlan.js";
import { claimsFact } from "./ImagePromptCompiler.js";

const MEDIUM = {
  photograph:
    "Fine editorial photograph with the depth and tonal range of a medium-format camera, natural imperfection and one clear subject",
  line_drawing:
    "Ink line drawing on plain paper with few, confident lines of varying weight and a single flat tint",
  engraving: "Engraved illustration built from fine parallel hatching, in one ink on a plain sheet",
  paper_collage: "Cut-paper collage of layered sheets with crisp edges and soft real shadows",
  soft_render:
    "Sculptural still image of simple solid forms with matte surfaces and soft, even light",
} as const;

const LIGHT = {
  daylight: "soft daylight from one side",
  low_sun: "low raking sun with long shadows",
  studio: "a single studio light against a plain ground",
  night: "a dark scene with one small, warm source of light",
} as const;

const MOTIF = {
  material: "a close study of raw material: surface, grain, edge and weight",
  structure: "an abstract arrangement of repeated solid forms, ordered and connected",
  landscape: "open land and sky, wide and quiet",
  still_life: "a still life of two or three plain, unbranded objects on a bare surface",
  light: "light and shadow falling across a bare surface",
} as const;

export type ImageryMedium = keyof typeof MEDIUM;
export type ImageryLight = keyof typeof LIGHT;
export type PictureMotif = keyof typeof MOTIF;

/** What a role shows when the presentation names no motif. */
const ROLE_MOTIF: Readonly<Record<string, PictureMotif>> = {
  hero: "structure",
  service: "still_life",
  process: "structure",
  material: "material",
};

export const ASPECT_RATIO = {
  square: "1:1",
  portrait: "4:5",
  landscape: "3:2",
  wide: "16:9",
  cinema: "21:9",
} as const;
type Aspect = keyof typeof ASPECT_RATIO;

/** Whether the picture is drawn as wide as the screen, in this place or behind the section's scene. */
export function spansScreen(place: PicturePlace): boolean {
  return (
    place.behind_scene === true ||
    place.treatment === "full_bleed" ||
    place.treatment === "backdrop"
  );
}

/** The frame a treatment takes when the presentation names no aspect. */
function frameOf(place: PicturePlace): Aspect {
  if (place.aspect && place.aspect in ASPECT_RATIO) return place.aspect as Aspect;
  if (place.treatment === "beside") return "portrait";
  if (place.treatment === "inset") return "landscape";
  return "wide";
}

/** The site-wide direction, as the presentation's visual system declares it. */
export interface SiteImagery {
  readonly medium?: string;
  readonly light?: string;
  readonly grade?: string;
  readonly scheme?: string;
  /** Palette role to #RRGGBB. */
  readonly colours: Readonly<Record<string, string>>;
}

/** Where one picture stands, as its section declares it. */
export interface PicturePlace {
  readonly treatment: string;
  readonly motif?: string;
  readonly aspect?: string;
  readonly narrow_aspect?: string;
  readonly focus?: string;
  readonly edge?: string;
  /** The tone of the section the picture stands in. */
  readonly tone?: string;
  /** The side the section's copy stands on. */
  readonly align?: string;
  /** The section's scene shows the same picture as a plane of its own. */
  readonly behind_scene?: boolean;
}

export interface PictureDirection {
  readonly site: SiteImagery;
  readonly place: PicturePlace;
}

const FOCUS: Readonly<Record<string, string>> = {
  top: "in the upper part of the frame",
  bottom: "in the lower part of the frame",
  start: "in the left part of the frame",
  end: "in the right part of the frame",
  center: "at the centre of the frame",
};

/** Relative luminance of #RRGGBB (WCAG 2); undefined for anything else. */
function luminance(colour: string | undefined): number | undefined {
  const hex = /^#([0-9a-f]{6})$/i.exec(colour ?? "")?.[1];
  if (!hex) return undefined;
  const [r, g, b] = [0, 2, 4].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Whether the ground a backdrop's copy is set on is dark. */
function darkGround(place: PicturePlace, site: SiteImagery): boolean {
  if (place.tone === "accent")
    return (luminance(site.colours.accent_strong ?? site.colours.accent) ?? 0) < 0.18;
  return (site.scheme === "dark") !== (place.tone === "inverse");
}

/**
 * Where a backdrop leaves room for its copy, and where its subject goes: always away from the copy,
 * whatever part of the picture a crop is asked to keep.
 */
function backdropComposition(place: PicturePlace, site: SiteImagery): string {
  const tone = darkGround(place, site) ? "dark" : "pale";
  if (place.align === "center")
    return `the whole middle calm, nearly empty and ${tone}, detail only towards the edges`;
  const atEnd = place.align === "end";
  return `the ${atEnd ? "right" : "left"} half calm, nearly empty and ${tone}, the subject ${FOCUS[atEnd ? "start" : "end"]}`;
}

function composition(place: PicturePlace, site: SiteImagery): string {
  const parts: string[] = [];
  if (place.treatment === "backdrop") {
    // Copy stands over a backdrop, on a scrim of the section's own ground.
    parts.push(backdropComposition(place, site));
  } else if (place.treatment === "full_bleed") {
    parts.push(`a wide frame with quiet edges, the subject ${FOCUS[place.focus ?? "end"]}`);
  } else if (place.edge === "bleed") {
    parts.push("the subject fills the frame to every edge, with no border");
  } else {
    parts.push(
      `one subject with generous empty space around it${place.focus ? `, ${FOCUS[place.focus]}` : ""}`,
    );
  }
  // "natural" crops nothing, so it asks nothing of the picture.
  const narrow = ASPECT_RATIO[place.narrow_aspect as Aspect] as string | undefined;
  if (narrow && place.narrow_aspect !== frameOf(place))
    parts.push(`the subject stays whole when the frame is cropped to ${narrow} around it`);
  return parts.join("; ");
}

function palette(site: SiteImagery): string {
  if (site.grade === "mono" || site.grade === "duotone")
    return "Black and white: judge it by tone alone, with full blacks and clean highlights.";
  const { ground, text, accent } = site.colours;
  return `Colours close to ${[ground, text].filter(Boolean).join(" and ")}${accent ? `, with ${accent} once, as a small accent` : ""}; nothing else saturated.`;
}

/** Words in which a heading speaks of the company itself. */
const SPEAKS_OF_THE_COMPANY = /\b(we|our|ours|us|i|my|meet|visit|inside|tour|certified|award)\b/i;

/** Ways to see the same thing again, for a second picture that would otherwise be the first. */
const VARIATIONS = [
  "seen from directly above",
  "seen very close, filling the frame",
  "seen from a low angle, against empty space",
  "seen from a distance, small in a wide frame",
] as const;

/** The brief of a picture whose words repeat an earlier one's `nth` time, made a picture of its own. */
export function variedBrief<T extends { composition?: string }>(brief: T, nth: number): T {
  const variation = VARIATIONS[(nth - 1) % VARIATIONS.length];
  return {
    ...brief,
    composition: [brief.composition, variation].filter(Boolean).join("; "),
  };
}

/**
 * The brief of one generated picture. `trade` is a business fact; it says what the materials and
 * objects are of, and claims nothing. `idea` is the accepted heading of the section the picture
 * stands in, so two pictures of one motif are not the same picture; a heading that names people,
 * premises or work, or speaks of the company, is left out, because a picture cannot vouch for it.
 * `described` is an operator's own description of the picture: it is then what the picture shows and
 * what it is called, so the two never disagree.
 */
export function directedBrief(
  direction: PictureDirection,
  role: string,
  trade: string | undefined,
  idea?: string,
  described?: string,
): Pick<
  ImageGenerationBrief,
  "intent" | "subject" | "composition" | "style" | "palette" | "aspectRatio" | "altText"
> {
  const { site, place } = direction;
  const medium = MEDIUM[(site.medium ?? "photograph") as ImageryMedium] ?? MEDIUM.photograph;
  const light = LIGHT[(site.light ?? "daylight") as ImageryLight] ?? LIGHT.daylight;
  const motif = (place.motif ?? ROLE_MOTIF[role] ?? "structure") as PictureMotif;
  const shows = MOTIF[motif] ?? MOTIF.structure;
  const subject = [
    ...(trade ? [`materials and objects of ${trade}`] : []),
    ...(idea && !described && !claimsFact(idea) && !SPEAKS_OF_THE_COMPANY.test(idea)
      ? [`it should quietly suggest the idea "${idea}", without any lettering`]
      : []),
  ];
  return {
    intent: described ?? `${shows.charAt(0).toUpperCase()}${shows.slice(1)}`,
    ...(subject.length ? { subject: subject.join("; ") } : {}),
    composition: composition(place, site),
    style: `${medium}; ${light}`,
    palette: palette(site),
    aspectRatio: ASPECT_RATIO[frameOf(place)],
    // Names the picture for what it is: an illustration, not evidence of the business.
    altText: described ?? `Illustrative picture: ${shows}`,
  };
}
