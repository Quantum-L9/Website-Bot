// L9_META: layer=cli, role=presentation_spec_envelope_generator, status=active, version=1.0.0
//
// Campaign 11 (SCE-GDR-02) lane L2, witness W2: publish a presentation spec
// (website-bot.presentation-spec/v1) as an `l9.semantic-spec/v1` document, with
// the same shape and rules as GDR-E2's DomainSpec envelope
// (docs/sce-gdr-01/GDR-E2.spec.md): content-addressed revision, derived
// provenance, a --check byte-identical mode, and refusal of invalid specs.
//
//   npx tsx scripts/generate-presentation-envelope.ts --spec semantic/<…>.presentation.yaml
//   npx tsx scripts/generate-presentation-envelope.ts --spec semantic/<…>.presentation.yaml --check
//
// The envelope is written beside its source as `<…>.semantic-spec.yaml`. The
// spec must be an existing `*.presentation.yaml` file under semantic/; the
// path that is read is the matching directory entry, never the argument itself,
// and the path that is written is derived from it.
//
// validatePresentationSpec is the gate. It fails closed on three independent
// grounds, any one of which refuses the spec:
//   1. the closed JSON Schema (schemas/presentation-spec.schema.json), evaluated
//      by the minimal evaluator below, which throws on any keyword it does not
//      implement so the schema cannot gain a constraint that is silently skipped;
//   2. cross-field rules JSON Schema does not state (figure kinds, step counts,
//      section references inside a route);
//   3. an opaque-code scan of every key and string value, after decoding
//      percent, HTML-entity and escape encodings (COMPILER_NATIVE_INVARIANTS I02,
//      L7 E4): markup, script, style=, event handlers, javascript:/data:/vbscript:
//      URLs, url( and CSS expressions, template or interpolation syntax.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parse, stringify } from "yaml";

export const SEMANTIC_SPEC_SCHEMA = "l9.semantic-spec/v1";
export const PRESENTATION_SPEC_SCHEMA = "website-bot.presentation-spec/v1";
export const ENVELOPE_GENERATOR = "scripts/generate-presentation-envelope.ts";
export const BODY_SCHEMA_PATH = "schemas/presentation-spec.schema.json";
export const BODY_VALIDATOR = "scripts/generate-presentation-envelope.ts#validatePresentationSpec";

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SEMANTIC_DIR = "semantic";
const SOURCE_SUFFIX = ".presentation.yaml";
const ENVELOPE_SUFFIX = ".semantic-spec.yaml";

export class PresentationSpecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PresentationSpecError";
  }
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Schema = Record<string, unknown>;

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/* ------------------------------------------------------------------ schema */

const IMPLEMENTED = new Set([
  "$schema",
  "$id",
  "$defs",
  "$ref",
  "title",
  "description",
  "type",
  "properties",
  "required",
  "additionalProperties",
  "enum",
  "const",
  "pattern",
  "items",
  "minItems",
  "maxItems",
  "uniqueItems",
  "minimum",
  "maximum",
]);

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (Number.isInteger(value)) return "integer";
  return typeof value;
}

function typeMatches(expected: string, value: unknown): boolean {
  const actual = typeOf(value);
  return actual === expected || (expected === "number" && actual === "integer");
}

function assertImplemented(schema: Schema, at: string): void {
  for (const keyword of Object.keys(schema)) {
    if (!IMPLEMENTED.has(keyword))
      throw new PresentationSpecError(`schema keyword ${keyword} at ${at} is not implemented`);
  }
}

function resolveRef(ref: string, root: Schema): Schema {
  const match = /^#\/\$defs\/(\w+)$/.exec(ref);
  const target = match ? (root.$defs as Record<string, Schema> | undefined)?.[match[1]] : undefined;
  if (!target) throw new PresentationSpecError(`unresolvable $ref ${ref}`);
  return target;
}

function scalarErrors(schema: Schema, value: unknown, at: string): string[] {
  const errors: string[] = [];
  if ("const" in schema && value !== schema.const)
    errors.push(`${at}: must be ${JSON.stringify(schema.const)}`);
  if (Array.isArray(schema.enum) && !schema.enum.includes(value as never))
    errors.push(`${at}: ${JSON.stringify(value)} is not one of ${JSON.stringify(schema.enum)}`);
  if (typeof schema.pattern === "string") {
    if (typeof value !== "string") errors.push(`${at}: expected a string`);
    else if (!new RegExp(schema.pattern, "u").test(value))
      errors.push(`${at}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
  }
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum)
      errors.push(`${at}: below ${schema.minimum}`);
    if (typeof schema.maximum === "number" && value > schema.maximum)
      errors.push(`${at}: above ${schema.maximum}`);
  }
  return errors;
}

function arrayErrors(schema: Schema, value: unknown[], root: Schema, path: string): string[] {
  const at = path || "/";
  const errors: string[] = [];
  if (typeof schema.minItems === "number" && value.length < schema.minItems)
    errors.push(`${at}: fewer than ${schema.minItems} items`);
  if (typeof schema.maxItems === "number" && value.length > schema.maxItems)
    errors.push(`${at}: more than ${schema.maxItems} items`);
  if (
    schema.uniqueItems === true &&
    new Set(value.map((item) => JSON.stringify(item))).size !== value.length
  )
    errors.push(`${at}: items are not unique`);
  if (isObject(schema.items)) {
    for (const [index, item] of value.entries())
      errors.push(...schemaErrors(schema.items as Schema, item, root, `${path}/${index}`));
  }
  return errors;
}

function objectErrors(
  schema: Schema,
  value: Record<string, unknown>,
  root: Schema,
  path: string,
): string[] {
  const at = path || "/";
  const errors: string[] = [];
  const properties = (schema.properties ?? {}) as Record<string, Schema>;
  for (const key of (schema.required ?? []) as string[]) {
    if (!Object.hasOwn(value, key)) errors.push(`${at}: missing required ${key}`);
  }
  for (const [key, child] of Object.entries(value)) {
    // Own properties only: `key in properties` would also accept inherited
    // names such as __proto__, constructor or toString as declared keys.
    if (Object.hasOwn(properties, key))
      errors.push(...schemaErrors(properties[key], child, root, `${path}/${key}`));
    else if (schema.additionalProperties === false)
      errors.push(`${at}: unknown key ${JSON.stringify(key)}`);
  }
  return errors;
}

/**
 * Evaluates `value` against `schema` (the subset of JSON Schema 2020-12 the
 * presentation schema uses) and returns every violation as `<path>: <reason>`.
 * Throws on a keyword it does not implement.
 */
export function schemaErrors(
  schema: Schema,
  value: unknown,
  root: Schema = schema,
  path = "",
): string[] {
  const at = path || "/";
  assertImplemented(schema, at);
  if (typeof schema.$ref === "string")
    return schemaErrors(resolveRef(schema.$ref, root), value, root, path);
  if (typeof schema.type === "string" && !typeMatches(schema.type, value))
    return [`${at}: expected ${schema.type}, got ${typeOf(value)}`];
  const errors = scalarErrors(schema, value, at);
  if (Array.isArray(value)) errors.push(...arrayErrors(schema, value, root, path));
  if (isObject(value)) errors.push(...objectErrors(schema, value, root, path));
  return errors;
}

/* --------------------------------------------------------- opaque-code scan */

/** Removes control and zero-width characters, which are used to split keywords. */
function stripInvisible(text: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const invisible =
      code < 0x20 ||
      code === 0x7f ||
      (code >= 0x200b && code <= 0x200f) ||
      code === 0x2060 ||
      code === 0xfeff;
    if (!invisible) out += char;
  }
  return out;
}

const fromHex = (hex: string) => String.fromCodePoint(Number.parseInt(hex, 16));
const NAMED_ENTITIES: ReadonlyArray<readonly [RegExp, string]> = [
  [/&lt;?/gi, "<"],
  [/&gt;?/gi, ">"],
  [/&quot;?/gi, '"'],
  [/&apos;?/gi, "'"],
  [/&colon;?/gi, ":"],
  [/&lpar;?/gi, "("],
  [/&lcub;?|&lbrace;?/gi, "{"],
  [/&amp;?/gi, "&"],
];

function decodeOnce(text: string): string {
  let next = text.replace(/%([\da-f]{2})/gi, (_, hex: string) => fromHex(hex));
  next = next.replace(/&#x([\da-f]{1,6});?/gi, (_, hex: string) => fromHex(hex));
  next = next.replace(/&#(\d{1,7});?/g, (_, dec: string) =>
    String.fromCodePoint(Number.parseInt(dec, 10)),
  );
  for (const [entity, char] of NAMED_ENTITIES) next = next.replace(entity, char);
  next = next.replace(/\\u\{?([\da-f]{2,6})\}?/gi, (_, hex: string) => fromHex(hex));
  next = next.replace(/\\x([\da-f]{2})/gi, (_, hex: string) => fromHex(hex));
  return stripInvisible(next);
}

/** Repeatedly decodes percent, HTML-entity and backslash escapes until stable (bounded). */
export function decodeVariants(text: string): string {
  let current = text;
  for (let round = 0; round < 6; round++) {
    const next = decodeOnce(current);
    if (next === current) break;
    current = next;
  }
  return current;
}

// Each pattern is a fixed token or a bounded optional-space match: linear time.
const EXECUTABLE_FRAGMENTS: ReadonlyArray<readonly [string, RegExp]> = [
  ["markup or angle bracket", /[<>]/],
  ["script", /\bscript\b/i],
  ["style attribute", /\bstyle *=/i],
  ["event handler", /\bon[a-z]+ *=/i],
  ["javascript: URL", /\bjavascript *:/i],
  ["vbscript: URL", /\bvbscript *:/i],
  ["data: URL", /\bdata *:/i],
  ["CSS url()", /\burl *\(/i],
  ["CSS expression()", /\bexpression *\(/i],
  ["CSS import", /@import\b/i],
  ["template or interpolation syntax", /[{}`]|\$\(|<%|%>/],
  ["CSS declaration or statement separator", /;/],
  ["backslash escape", /\\/],
];

function fragmentIn(text: string): string | undefined {
  for (const candidate of new Set([text, decodeVariants(text)])) {
    for (const [name, pattern] of EXECUTABLE_FRAGMENTS) if (pattern.test(candidate)) return name;
  }
  return undefined;
}

/** Every executable fragment in any key or string value, after decoding encoded variants. */
export function executableFragments(value: unknown, path = ""): string[] {
  if (typeof value === "string") {
    const name = fragmentIn(value);
    return name ? [`${path || "/"}: ${name} in ${JSON.stringify(value)}`] : [];
  }
  const found: string[] = [];
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries())
      found.push(...executableFragments(item, `${path}/${index}`));
  } else if (isObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      const name = fragmentIn(key);
      if (name) found.push(`${path}/${key} (key): ${name} in ${JSON.stringify(key)}`);
      found.push(...executableFragments(child, `${path}/${key}`));
    }
  }
  return found;
}

/* ------------------------------------------------------- cross-field rules */

interface Figure {
  kind?: string;
  capability?: string;
  form?: string;
  states?: string[];
  steps?: { section: string; item?: number }[];
  annotations?: string;
  copy_relation?: string;
  edges?: { from: string; to: string }[];
  current?: string;
  fictional?: boolean;
  caption?: string;
}
interface Scene {
  capability: string;
  layers?: { source: string; role?: string; depth: string }[];
  motion: { kind: string; intensity: string };
  fallback: string;
}
interface Picture {
  role: string;
  treatment: string;
  narrow?: string;
  edge?: string;
  aspect?: string;
  overlap?: string;
}
interface Section {
  content: string[];
  arrangement: { layout: string };
  figure?: Figure;
  image?: Picture;
  scene?: Scene;
  block_roles?: { section: string }[];
}

/** The capability registry (Campaign 14): the only capabilities a spec may name, and what each accepts. */
export const CAPABILITY_REGISTRY_PATH = "capabilities/registry.json";

interface RegistryEntry {
  slot: string;
  kind?: string;
  accepts: string[];
  /** Scene capabilities: the motion kinds the capability realizes. */
  motion_kinds?: string[];
  /** Scene capabilities: how many layers it draws (absent: it draws none). */
  layers?: { min: number; max: number };
}

function capabilityRegistry(): Record<string, RegistryEntry> {
  const registry = JSON.parse(
    readFileSync(join(REPOSITORY_ROOT, CAPABILITY_REGISTRY_PATH), "utf8"),
  ) as { capabilities?: Record<string, RegistryEntry> };
  return registry.capabilities ?? {};
}

/**
 * What an author may select from the registry: each capability's id, slot and the parameters it
 * accepts. Component paths, runtime and qualification stay out: an author chooses capabilities, it
 * never names their implementation. Sorted by id, so the authoring request is byte-stable.
 */
export interface AuthoringCapability {
  readonly id: string;
  readonly slot: string;
  readonly kind?: string;
  readonly accepts: readonly string[];
  readonly motion_kinds?: readonly string[];
  readonly layers?: { readonly min: number; readonly max: number };
}

export function authoringCapabilities(): AuthoringCapability[] {
  return Object.entries(capabilityRegistry())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, entry]) => ({
      id,
      slot: entry.slot,
      ...(entry.kind ? { kind: entry.kind } : {}),
      accepts: [...entry.accepts],
      ...(entry.motion_kinds ? { motion_kinds: [...entry.motion_kinds] } : {}),
      ...(entry.layers ? { layers: { min: entry.layers.min, max: entry.layers.max } } : {}),
    }));
}

/** A named capability must be registered for this slot, and the figure may set only what it accepts. */
function capabilityErrors(figure: Figure, at: string): string[] {
  const entry = capabilityRegistry()[figure.capability ?? ""];
  if (!entry || entry.slot !== "figure" || (entry.kind && entry.kind !== figure.kind))
    return [
      `${at}: capability ${String(figure.capability)} is not a registered ${figure.kind} capability`,
    ];
  const accepted = new Set(["kind", "capability", ...entry.accepts]);
  return Object.keys(figure)
    .filter((key) => !accepted.has(key))
    .map((key) => `${at}: ${figure.capability} does not accept ${key}`);
}

/** A scene names a registered scene capability, and keeps to its motion kinds, layers and policy. */
function sceneErrors(scene: Scene, motionPolicy: string | undefined, at: string): string[] {
  const entry = capabilityRegistry()[scene.capability];
  if (!entry || entry.slot !== "scene")
    return [`${at}: capability ${scene.capability} is not a registered scene capability`];
  const errors: string[] = [];
  const accepted = new Set(["capability", ...entry.accepts]);
  for (const key of Object.keys(scene))
    if (!accepted.has(key)) errors.push(`${at}: ${scene.capability} does not accept ${key}`);
  if (!entry.motion_kinds?.includes(scene.motion.kind))
    errors.push(`${at}: ${scene.capability} does not realize ${scene.motion.kind} motion`);
  const count = scene.layers?.length ?? 0;
  const bounds = entry.layers ?? { min: 0, max: 0 };
  if (count < bounds.min || count > bounds.max)
    errors.push(
      `${at}: ${scene.capability} draws ${bounds.min} to ${bounds.max} layers, not ${count}`,
    );
  for (const [index, layer] of (scene.layers ?? []).entries()) {
    if (layer.source === "image" && !layer.role)
      errors.push(`${at}/layers/${index}: an image layer names its role`);
    if (layer.source === "field" && layer.role)
      errors.push(`${at}/layers/${index}: a field layer has no image role`);
  }
  const depths = (scene.layers ?? []).map((layer) => layer.depth);
  if (new Set(depths).size !== depths.length) errors.push(`${at}: two layers share a depth`);
  if (motionPolicy === "none" || motionPolicy === undefined)
    errors.push(`${at}: the visual system's motion policy ${String(motionPolicy)} admits no scene`);
  if (motionPolicy === "subtle" && scene.motion.intensity !== "low")
    errors.push(`${at}: a subtle motion policy admits only low intensity`);
  return errors;
}

function illustrationErrors(figure: Figure, section: Section, at: string): string[] {
  const errors: string[] = [];
  if (!figure.capability) errors.push(`${at}: an illustration names its qualified capability`);
  else errors.push(...capabilityErrors(figure, at));
  if (figure.form)
    errors.push(
      `${at}: form belongs to diagrams; leave form out, or make the kind diagram and leave capability out`,
    );
  if (!figure.steps) errors.push(`${at}: an illustration has one step per state`);
  return [...errors, ...stepErrors(figure, section, at)];
}

function stepErrors(figure: Figure, section: Section, at: string): string[] {
  const errors: string[] = [];
  if (figure.steps && figure.steps.length !== figure.states?.length)
    errors.push(`${at}: a figure with steps has one step per state`);
  for (const step of figure.steps ?? [])
    if (step.section === "faqs" || !section.content.includes(step.section))
      errors.push(`${at}: step names ${step.section}, which this entry does not arrange`);
  return errors;
}

function diagramErrors(figure: Figure, section: Section, at: string): string[] {
  const errors: string[] = [];
  if (!figure.form) errors.push(`${at}: a diagram names its form`);
  if (figure.capability)
    errors.push(`${at}: capability belongs to illustrations; leave capability out of a diagram`);
  if (!figure.states) errors.push(`${at}: a diagram names its states`);
  if (["flow", "network", "layers"].includes(figure.form ?? "") && !figure.steps)
    errors.push(`${at}: a ${figure.form} takes its words from the content its steps name`);
  if ((figure.form === "network") !== Boolean(figure.edges))
    errors.push(`${at}: a network, and only a network, declares its edges`);
  const states = new Set(figure.states);
  const joined = new Set<string>();
  for (const { from, to } of figure.edges ?? []) {
    for (const end of [from, to])
      if (!states.has(end)) errors.push(`${at}: edge names ${end}, which is not one of its states`);
    if (from === to) errors.push(`${at}: edge joins ${from} to itself`);
    joined.add(from).add(to);
  }
  if (figure.edges)
    for (const state of states)
      if (!joined.has(state)) errors.push(`${at}: no edge joins ${state}`);
  return [...errors, ...stepErrors(figure, section, at)];
}

function pictureErrors(image: Picture, section: Section, at: string): string[] {
  const errors: string[] = [];
  if (image.treatment === "beside" && section.arrangement.layout !== "split")
    errors.push(
      `${at}: beside needs a split arrangement; set arrangement.layout to split or choose another treatment`,
    );
  if (image.edge === "bleed" && image.treatment !== "beside")
    errors.push(
      `${at}: edge belongs to a picture beside the copy; leave edge out, or make the treatment beside in a split arrangement`,
    );
  if (image.narrow === "cover" && image.treatment !== "backdrop")
    errors.push(
      `${at}: narrow cover belongs to a backdrop; use another narrow value or leave narrow out`,
    );
  if (image.treatment === "backdrop" && image.aspect)
    errors.push(`${at}: a backdrop takes the section's shape, not an aspect`);
  if (image.overlap === "previous" && !["beside", "full_bleed"].includes(image.treatment))
    errors.push(`${at}: only a picture beside the copy or a full_bleed one overlaps`);
  if (image.overlap === "previous" && image.edge === "bleed")
    errors.push(`${at}: a picture that bleeds fills its own section and overlaps no other`);
  if (image.overlap === "previous" && at.endsWith("/sections/0/image"))
    errors.push(`${at}: the first section of a route has none before it to overlap`);
  if (image.treatment === "backdrop" && section.scene)
    errors.push(`${at}: a section has a backdrop or a scene, not both`);
  return errors;
}

/**
 * The rules above that no schema keyword can state, in words an author can work from. A rule added
 * to a check here is added to this list too.
 */
export const COMPOSITION_RULES: readonly string[] = [
  "A section entry shows an image or a figure, never both, and a backdrop or a scene, never both.",
  "On one route each content section is arranged once, and none is left out, faqs included. A pair arranges exactly two content sections.",
  "No more than two neighbouring entries of a route share both layout and tone, unless one shows an image, a figure or a scene.",
  "A figure of kind diagram names form and states and never capability. Forms flow, network and layers also need steps; only a network has edges, every edge joins two different states and every state is joined.",
  "A diagram shows each state under the words its step names, so every step names a different content section or list item: draw one only where the content holds a list of as many items as it has states. With one step for each item, in order, it stands in the list's place with every word of it, across the whole column; it never needs stage_indicator.",
  "The first section of a route fills a wide screen: a stack aligned to start needs a picture, a figure, a scene or a mark at beside_end; otherwise arrange it split or centred.",
  "The navigation carries the logo on every page. Show a mark and the fold entry mark on / only, in its first section, unless the opening of another route is composed around it: centred, or at beside_end.",
  "A label never repeats the words of a heading of its route, and faqs stand in the entry of the content section that introduces them.",
  "Where the copy of a section speaks of a graph, a diagram or an illustration it shows, an entry with that section shows a figure: an illustration for a relationship graph, else a diagram of the section's own list.",
  "A figure of kind illustration names one capability of slot figure, states and one step per state, only the other keys that capability accepts, and never form.",
  "Every step and block role names a content section of its own entry, never faqs. current is one of the figure's states. A fictional figure carries a caption. copy_relation overlay needs layout split or overlay.",
  "An image with treatment beside needs layout split. edge bleed is only for treatment beside. narrow cover is only for treatment backdrop, and a backdrop takes no aspect.",
  "image.picture is the id of one entry of creative_brief.pictures.supplied, and each picture is placed once on the whole site. visual_system.brand_mark.asset is creative_brief.brand.mark_asset and its ground is creative_brief.brand.mark_ground; without a supplied logo there is no brand_mark, no mark and no fold entry mark.",
  "overlap previous is only for treatments beside and full_bleed, never with edge bleed and never in the first section of a route.",
  "A scene names a capability of slot scene, only the keys, motion kinds and number of layers that capability allows, and layers at different depths. Motion policy none admits no scene or page transition; subtle admits only low intensity.",
];

/** The arrangements that set a figure in a column of its own beside the copy. */
const OVERLAY_LAYOUTS: ReadonlySet<string> = new Set(["split", "overlay"]);

function figureErrors(figure: Figure, section: Section, at: string): string[] {
  const errors =
    figure.kind === "illustration"
      ? illustrationErrors(figure, section, at)
      : diagramErrors(figure, section, at);
  if (figure.current && !figure.states?.includes(figure.current))
    errors.push(`${at}: current ${figure.current} is not one of its states`);
  if (figure.copy_relation === "overlay" && !OVERLAY_LAYOUTS.has(section.arrangement.layout))
    errors.push(`${at}: copy_relation overlay needs a split or an overlay arrangement`);
  if (figure.fictional === true && !figure.caption)
    errors.push(`${at}: fictional data must carry a caption`);
  return errors;
}

function sectionErrors(
  section: Section,
  used: Set<string>,
  route: string,
  at: string,
  motionPolicy?: string,
): string[] {
  const errors: string[] = [];
  for (const id of section.content) {
    if (used.has(id)) errors.push(`${at}: content ${id} is arranged twice on ${route}`);
    used.add(id);
  }
  if (section.arrangement.layout === "pair" && section.content.length !== 2)
    errors.push(`${at}: a pair arranges exactly two content sections`);
  for (const role of section.block_roles ?? [])
    if (!section.content.includes(role.section))
      errors.push(`${at}: block_roles names ${role.section}, which this entry does not arrange`);
  if (section.figure) errors.push(...figureErrors(section.figure, section, `${at}/figure`));
  if (section.image && section.figure)
    errors.push(`${at}: an entry shows an image or a figure, not both`);
  if (section.scene) errors.push(...sceneErrors(section.scene, motionPolicy, `${at}/scene`));
  if (section.image) errors.push(...pictureErrors(section.image, section, `${at}/image`));
  return errors;
}

/** WCAG 2 contrast of two #RRGGBB colours (the schema admits no other form). */
function contrast(a: string, b: string): number {
  const luminance = (hex: string): number =>
    [0.2126, 0.7152, 0.0722].reduce((sum, weight, at) => {
      const part = Number.parseInt(hex.slice(1 + at * 2, 3 + at * 2), 16) / 255;
      return sum + weight * (part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
    }, 0);
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

const READABLE = 4.5;

/** The pairs every page is read in. Every other colour of a tone is chosen from them (lib/tones.ts). */
function paletteErrors(roles: Record<string, string>): string[] {
  const { ground = "", surface = "", text = "", accent_strong: action = "" } = roles;
  const errors: string[] = [];
  const at = "/visual_system/palette/roles";
  for (const [name, on] of [
    ["ground", ground],
    ["surface", surface],
  ] as const)
    if (contrast(text, on) < READABLE)
      errors.push(
        `${at}: text on ${name} has a contrast of ${contrast(text, on).toFixed(2)}, below ${READABLE}`,
      );
  const label = Math.max(contrast(ground, action), contrast(text, action));
  if (label < READABLE)
    errors.push(
      `${at}: neither ground nor text reads on accent_strong (${label.toFixed(2)}, below ${READABLE})`,
    );
  return errors;
}

/** Rules the schema cannot state. Assumes the spec already passed the schema. */
export function crossFieldErrors(spec: Record<string, unknown>): string[] {
  const system = spec.visual_system as {
    palette: { roles: Record<string, string> };
    motion?: { policy?: string; page_transition?: string };
  };
  const errors = paletteErrors(system.palette.roles);
  if (system.motion?.policy === "none" && system.motion.page_transition === "crossfade")
    errors.push("/visual_system/motion: a policy of none admits no page transition");
  const seenRoutes = new Set<string>();
  const routes = spec.routes as { route: string; sections: Section[] }[];
  for (const [r, route] of routes.entries()) {
    if (seenRoutes.has(route.route)) errors.push(`/routes/${r}: duplicate route ${route.route}`);
    seenRoutes.add(route.route);
    const used = new Set<string>();
    const motionPolicy = (spec.visual_system as { motion?: { policy?: string } } | undefined)
      ?.motion?.policy;
    for (const [s, section] of route.sections.entries())
      errors.push(
        ...sectionErrors(section, used, route.route, `/routes/${r}/sections/${s}`, motionPolicy),
      );
  }
  return errors;
}

/** The gate. Returns every violation; an empty list means the spec is valid. */
/** Keys that reach or rebind an object's prototype; never valid in a spec (audit L8-P1). */
const PROTOTYPE_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/** Every own prototype-reaching key, at any depth, as `<path>: reason`. */
export function prototypeKeyErrors(value: unknown, path = ""): string[] {
  if (Array.isArray(value))
    return value.flatMap((item, index) => prototypeKeyErrors(item, `${path}/${index}`));
  if (!isObject(value)) return [];
  const errors: string[] = [];
  for (const key of Object.keys(value)) {
    if (PROTOTYPE_KEYS.has(key))
      errors.push(`${path || "/"}: forbidden prototype key ${JSON.stringify(key)}`);
    errors.push(...prototypeKeyErrors(value[key], `${path}/${key}`));
  }
  return errors;
}

export function validatePresentationSpec(spec: unknown, schema: Schema): string[] {
  const errors = [
    ...prototypeKeyErrors(spec),
    ...executableFragments(spec),
    ...schemaErrors(schema, spec),
  ];
  if (errors.length === 0 && isObject(spec)) errors.push(...crossFieldErrors(spec));
  return errors;
}

/* ---------------------------------------------------------------- envelope */

export interface EnvelopeInputs {
  /** Exact bytes of the presentation spec. */
  readonly sourceBytes: Uint8Array;
  /** Repository-relative path of the presentation spec. */
  readonly sourcePath: string;
  /** Exact bytes of the presentation-spec schema. */
  readonly schemaBytes: Uint8Array;
}

/**
 * The envelope bytes for one presentation spec. Pure: the same inputs always
 * give the same bytes; nothing is read from the clock, the environment or git.
 * Fails closed: a spec validatePresentationSpec rejects is never enveloped.
 */
export function renderPresentationEnvelope(inputs: EnvelopeInputs): string {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(inputs.sourceBytes);
  let body: unknown;
  try {
    body = parse(text);
  } catch (error) {
    throw new PresentationSpecError(
      `${inputs.sourcePath} is not parseable YAML: ${(error as Error).message}`,
    );
  }
  const schema = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(inputs.schemaBytes),
  ) as Schema;
  const errors = validatePresentationSpec(body, schema);
  if (errors.length > 0)
    throw new PresentationSpecError(
      `${inputs.sourcePath} is not a valid ${PRESENTATION_SPEC_SCHEMA}; it is not enveloped:\n  ${errors.join("\n  ")}`,
    );
  const spec = body as { spec_id: string };
  const sourceDigest = sha256(inputs.sourceBytes);
  const envelope = {
    schema: SEMANTIC_SPEC_SCHEMA,
    id: `website-bot.presentation-spec/${spec.spec_id}`,
    // Content-addressed: names the exact source bytes on every checkout.
    revision: `sha256:${sourceDigest}`,
    body: body as Json,
    dimensions: {},
    semantic_inputs: [],
    provenance: {
      authority: "derived",
      generator: ENVELOPE_GENERATOR,
      source: { path: inputs.sourcePath, sha256: sourceDigest },
      body_schema: { path: BODY_SCHEMA_PATH, sha256: sha256(inputs.schemaBytes) },
      body_validator: BODY_VALIDATOR,
    },
  };
  const header =
    `# Generated by ${ENVELOPE_GENERATOR} from ${inputs.sourcePath}. Do not edit:\n` +
    `# regenerate with npx tsx ${ENVELOPE_GENERATOR} --spec ${inputs.sourcePath}\n`;
  return header + stringify(envelope, { lineWidth: 0 });
}

/** Every `*.presentation.yaml` under semantic/, as repository-relative POSIX paths. */
export function presentationSources(): string[] {
  const entries = readdirSync(join(REPOSITORY_ROOT, SEMANTIC_DIR), {
    recursive: true,
    encoding: "utf8",
  });
  return entries
    .map((entry) => `${SEMANTIC_DIR}/${entry.replaceAll("\\", "/")}`)
    .filter((entry) => entry.endsWith(SOURCE_SUFFIX))
    .sort();
}

/**
 * The known presentation source matching `requested`. The returned path comes
 * from the directory listing, never from the argument, so a request can only
 * select an existing source under semantic/.
 */
export function knownSource(requested: string): string {
  const wanted = requested.replaceAll("\\", "/").replace(/^\.\//, "");
  const match = presentationSources().find((source) => source === wanted);
  if (!match)
    throw new PresentationSpecError(
      `${requested} is not a ${SOURCE_SUFFIX} file under ${SEMANTIC_DIR}/`,
    );
  return match;
}

/** The envelope path for a known source: the same directory, `.semantic-spec.yaml`. */
export function envelopePathFor(source: string): string {
  return `${source.slice(0, -SOURCE_SUFFIX.length)}${ENVELOPE_SUFFIX}`;
}

/** Read the inputs from the repository and render the envelope of a known source. */
export function generatePresentationEnvelope(requested: string): string {
  const sourcePath = knownSource(requested);
  return renderPresentationEnvelope({
    sourceBytes: readFileSync(join(REPOSITORY_ROOT, sourcePath)),
    sourcePath,
    schemaBytes: readFileSync(join(REPOSITORY_ROOT, BODY_SCHEMA_PATH)),
  });
}

/**
 * Writes the envelope beside its source, or with `check` compares it byte for
 * byte with the committed file. Returns the status line; throws on a stale or
 * missing file.
 */
export function writeOrCheckEnvelope(requested: string, check: boolean): string {
  const source = knownSource(requested);
  const rendered = generatePresentationEnvelope(source);
  const envelopePath = envelopePathFor(source);
  const target = join(REPOSITORY_ROOT, envelopePath);
  if (!check) {
    writeFileSync(target, rendered);
    return `${envelopePath}: written`;
  }
  let committed: string;
  try {
    committed = readFileSync(target, "utf8");
  } catch {
    throw new PresentationSpecError(`${envelopePath} does not exist; generate it first`);
  }
  if (committed === rendered) return `${envelopePath}: up to date`;
  throw new PresentationSpecError(`${envelopePath} is stale: regenerate it from ${source}`);
}

const USAGE = `usage: generate-presentation-envelope.ts --spec ${SEMANTIC_DIR}/<…>${SOURCE_SUFFIX} [--check]`;

function runCli(argv: readonly string[]): number {
  try {
    const { values } = parseArgs({
      args: [...argv],
      options: { spec: { type: "string" }, check: { type: "boolean", default: false } },
      strict: true,
    });
    if (!values.spec) throw new PresentationSpecError(USAGE);
    console.log(writeOrCheckEnvelope(values.spec, values.check === true));
    return 0;
  } catch (error) {
    if (error instanceof PresentationSpecError) console.error(error.message);
    else if (error instanceof TypeError && "code" in error)
      console.error(`${error.message}\n${USAGE}`);
    else throw error;
    return 1;
  }
}

// Entry point only when run directly, never on import.
const entryUrl = process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : "";
if (entryUrl === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href) {
  process.exitCode = runCli(process.argv.slice(2));
}
