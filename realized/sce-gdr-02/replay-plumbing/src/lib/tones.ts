// L9_META: layer=generated_site, role=tone_interpreter, status=generated (SCE-GDR-02 L3).
// biome-ignore-all format: compiler output (SCE-GDR-02); its bytes are pinned by digest
// The colours of a section's tone, derived from the palette the presentation spec declares. A tone
// names a ground; every colour that carries text on it is chosen from the palette by its contrast on
// that ground, so no tone can be declared that is hard to read. It holds no colour of its own.
import type { Palette } from "./types";

type Rgb = [number, number, number];

const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as Rgb;
const hex = (colour: Rgb): string => `#${colour.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("").toUpperCase()}`;

/** `share` of `a` laid over `b`, as the browser composites it. */
const mix = (a: string, b: string, share: number): string => {
  const [over, under] = [rgb(a), rgb(b)];
  return hex(over.map((part, at) => part * share + (under[at] ?? 0) * (1 - share)) as Rgb);
};

const luminance = (colour: string): number => {
  const [r, g, b] = rgb(colour).map((part) => {
    const value = part / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG 2 contrast ratio. */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** The first of these colours that reaches `least` on the ground, else the one that reads best. */
const readable = (on: string, candidates: string[], least: number): string =>
  candidates.find((colour) => contrast(colour, on) >= least) ??
  [...candidates].sort((a, b) => contrast(b, on) - contrast(a, on))[0] ??
  on;

const TEXT = 4.5;
const SHAPE = 3;

/** The darkest and the lightest pixel a picture can hold. */
const [BLACK, WHITE] = [0, 255].map((level) => hex([level, level, level])) as [string, string];

/**
 * How much of the ground must lie over a picture for the text to keep its contrast on any pixel the
 * picture could hold, in whole percent: the worst one is pure black or pure white.
 */
export function scrimStrength(ground: string, text: string): number {
  for (let share = 40; share < 100; share += 1)
    if ([BLACK, WHITE].every((pixel) => contrast(text, mix(ground, pixel, share / 100)) >= TEXT)) return share;
  return 100;
}

const GROUNDS = ["ground", "surface", "inverse", "accent"] as const;

function groundAndText(palette: Palette, tone: string): { ground: string; text: string } {
  const { ground: page, text: ink } = palette;
  if (tone === "surface") return { ground: palette.surface, text: ink };
  if (tone === "inverse") return { ground: ink, text: page };
  if (tone === "accent") {
    const on = (colour: string) => Math.max(contrast(colour, page), contrast(colour, ink));
    const ground = [palette.accent_strong, palette.accent].find((colour) => on(colour) >= TEXT) ?? ink;
    return { ground, text: readable(ground, [page, ink], 21) };
  }
  return { ground: page, text: ink };
}

/** A paper-like or ink-like ground: near enough to white or black that no colour of a logo is lost on it. */
const NEAR = 1.7;

/**
 * Whether a logo drawn on white (paper) or on black (ink) may give up its own ground on this tone.
 * On any other colour a letter of the logo's own colour would vanish, so there it keeps a plate.
 */
export function standsOn(palette: Palette, tone: string, drawnOn: string): boolean {
  return contrast(groundAndText(palette, tone).ground, drawnOn === "paper" ? WHITE : BLACK) <= NEAR;
}

/** The custom properties of one tone, by the name each has inside a section of that tone. */
export function toneColours(palette: Palette, tone: string): Record<string, string> {
  const { ground, text } = groundAndText(palette, tone);
  const { accent, accent_strong: strong, accent_soft: soft } = palette;
  // A button stands out from the ground, and its own label reads on it.
  const labelled = (colour: string) => contrast(colour, ground) >= SHAPE && Math.max(contrast(colour, palette.ground), contrast(colour, palette.text)) >= TEXT;
  const action = [strong, accent, soft].find(labelled) ?? text;
  return {
    "color-ground": ground,
    "color-text": text,
    "color-surface": mix(text, ground, tone === "ground" ? 0 : 0.08),
    "color-accent": readable(ground, [accent, strong, soft, text], SHAPE),
    "color-accent-strong": action,
    "color-accent-soft": readable(ground, [soft, accent, strong, text], SHAPE),
    "color-label": readable(ground, [soft, accent, strong, text], TEXT),
    "color-rule": mix(text, ground, 0.26),
    "color-focus": readable(ground, [accent, soft, strong, text], SHAPE),
    "color-on-action": readable(action, [palette.ground, palette.text], 21),
    scrim: `${scrimStrength(ground, text)}%`,
  };
}

/** The page's own action: its label keeps the scheme's colour as long as that reads on the accent. */
export function pageColours(palette: Palette, scheme: string): Record<string, string> {
  const page = toneColours(palette, "ground");
  const { ground, text, accent_strong: action } = palette;
  return {
    "color-label": page["color-label"] ?? text,
    "color-on-action": readable(action, scheme === "light" ? [ground, text] : [text, ground], TEXT),
    scrim: page.scrim ?? "100%",
  };
}

/** The tones a presentation uses, in a fixed order. The page's own needs no rule of its own. */
export function usedTones(tones: Iterable<string | undefined>): string[] {
  const used = new Set(tones);
  return GROUNDS.filter((tone) => tone !== "ground" && used.has(tone));
}
