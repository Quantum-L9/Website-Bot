// L9_META: layer=cli, role=presentation_spec_envelope_generator, status=active, version=1.0.0
//
// Campaign 11 (SCE-GDR-02) lane L2, witness W2: publish a presentation spec
// (website-bot.presentation-spec/v1) as an `l9.semantic-spec/v1` document, with
// the same shape and rules as GDR-E2's DomainSpec envelope
// (docs/sce-gdr-01/GDR-E2.spec.md): content-addressed revision, derived
// provenance, a --check byte-identical mode, and refusal of invalid specs.
//
//   npx tsx scripts/generate-presentation-envelope.ts --spec <presentation.yaml> --out <envelope.yaml>
//   npx tsx scripts/generate-presentation-envelope.ts --spec <presentation.yaml> --out <envelope.yaml> --check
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
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parse, stringify } from "yaml";

export const SEMANTIC_SPEC_SCHEMA = "l9.semantic-spec/v1";
export const PRESENTATION_SPEC_SCHEMA = "website-bot.presentation-spec/v1";
export const ENVELOPE_GENERATOR = "scripts/generate-presentation-envelope.ts";
export const BODY_SCHEMA_PATH = "schemas/presentation-spec.schema.json";
export const BODY_VALIDATOR = "scripts/generate-presentation-envelope.ts#validatePresentationSpec";

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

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
  for (const keyword of Object.keys(schema)) {
    if (!IMPLEMENTED.has(keyword))
      throw new PresentationSpecError(
        `schema keyword ${keyword} at ${path || "/"} is not implemented`,
      );
  }
  const at = path || "/";
  if (typeof schema.$ref === "string") {
    const match = /^#\/\$defs\/([A-Za-z0-9_]+)$/.exec(schema.$ref);
    const target = match
      ? (root.$defs as Record<string, Schema> | undefined)?.[match[1]]
      : undefined;
    if (!target) throw new PresentationSpecError(`unresolvable $ref ${schema.$ref}`);
    return schemaErrors(target, value, root, path);
  }
  const errors: string[] = [];
  if (typeof schema.type === "string" && !typeMatches(schema.type, value)) {
    return [`${at}: expected ${schema.type}, got ${typeOf(value)}`];
  }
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
  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems)
      errors.push(`${at}: fewer than ${schema.minItems} items`);
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems)
      errors.push(`${at}: more than ${schema.maxItems} items`);
    if (schema.uniqueItems === true) {
      const seen = new Set(value.map((item) => JSON.stringify(item)));
      if (seen.size !== value.length) errors.push(`${at}: items are not unique`);
    }
    if (isObject(schema.items))
      value.forEach((item, index) => {
        errors.push(...schemaErrors(schema.items as Schema, item, root, `${path}/${index}`));
      });
  }
  if (isObject(value)) {
    const properties = (schema.properties ?? {}) as Record<string, Schema>;
    for (const key of (schema.required ?? []) as string[]) {
      if (!(key in value)) errors.push(`${at}: missing required ${key}`);
    }
    for (const [key, child] of Object.entries(value)) {
      if (key in properties)
        errors.push(...schemaErrors(properties[key], child, root, `${path}/${key}`));
      else if (schema.additionalProperties === false)
        errors.push(`${at}: unknown key ${JSON.stringify(key)}`);
    }
  }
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

/** Repeatedly decodes percent, HTML-entity and backslash escapes until stable (bounded). */
export function decodeVariants(text: string): string {
  let current = text;
  for (let round = 0; round < 6; round++) {
    let next = current;
    next = next.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
    next = next.replace(/&#x([0-9a-fA-F]{1,6});?/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    );
    next = next.replace(/&#([0-9]{1,7});?/g, (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    );
    next = next
      .replace(/&lt;?/gi, "<")
      .replace(/&gt;?/gi, ">")
      .replace(/&quot;?/gi, '"')
      .replace(/&apos;?/gi, "'")
      .replace(/&colon;?/gi, ":")
      .replace(/&lpar;?/gi, "(")
      .replace(/&lcub;?|&lbrace;?/gi, "{")
      .replace(/&amp;?/gi, "&");
    next = next.replace(/\\u\{?([0-9a-fA-F]{2,6})\}?/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    );
    next = next.replace(/\\x([0-9a-fA-F]{2})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
    next = stripInvisible(next);
    if (next === current) break;
    current = next;
  }
  return current;
}

const EXECUTABLE_FRAGMENTS: ReadonlyArray<readonly [string, RegExp]> = [
  ["markup", /<\s*\/?\s*[a-z!?]/i],
  ["angle bracket", /[<>]/],
  ["script", /\bscript\b/i],
  ["style attribute", /\bstyle\s*=/i],
  ["event handler", /\bon[a-z]{2,}\s*=/i],
  ["javascript: URL", /\bjavascript\s*:/i],
  ["vbscript: URL", /\bvbscript\s*:/i],
  ["data: URL", /\bdata\s*:/i],
  ["CSS url()", /\burl\s*\(/i],
  ["CSS expression()", /\bexpression\s*\(/i],
  ["CSS import", /@import\b/i],
  ["template or interpolation syntax", /\{|\}|\$\(|<%|%>|\{\{|`/],
  ["CSS declaration", /[a-z-]+\s*:\s*[^:]*;/i],
  ["backslash escape", /\\/],
];

/** Every executable fragment in any key or string value, after decoding encoded variants. */
export function executableFragments(value: unknown, path = ""): string[] {
  const found: string[] = [];
  const inspect = (text: string, where: string) => {
    for (const candidate of new Set([text, decodeVariants(text)])) {
      for (const [name, pattern] of EXECUTABLE_FRAGMENTS) {
        if (pattern.test(candidate)) {
          found.push(`${where}: ${name} in ${JSON.stringify(text)}`);
          return;
        }
      }
    }
  };
  if (typeof value === "string") inspect(value, path || "/");
  else if (Array.isArray(value)) {
    for (const [index, item] of value.entries())
      found.push(...executableFragments(item, `${path}/${index}`));
  } else if (isObject(value))
    for (const [key, child] of Object.entries(value)) {
      inspect(key, `${path}/${key} (key)`);
      found.push(...executableFragments(child, `${path}/${key}`));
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
  current?: string;
  fictional?: boolean;
  caption?: string;
}
interface Section {
  content: string[];
  arrangement: { layout: string };
  figure?: Figure;
  block_roles?: { section: string }[];
  label?: string;
}

/** Rules the schema cannot state. Assumes the spec already passed the schema. */
export function crossFieldErrors(spec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const routes = spec.routes as { route: string; sections: Section[] }[];
  const seenRoutes = new Set<string>();
  for (const [r, route] of routes.entries()) {
    const at = `/routes/${r}`;
    if (seenRoutes.has(route.route)) errors.push(`${at}: duplicate route ${route.route}`);
    seenRoutes.add(route.route);
    const used = new Set<string>();
    for (const [s, section] of route.sections.entries()) {
      const where = `${at}/sections/${s}`;
      for (const id of section.content) {
        if (used.has(id))
          errors.push(`${where}: content ${id} is arranged twice on ${route.route}`);
        used.add(id);
      }
      if (section.arrangement.layout === "pair" && section.content.length !== 2)
        errors.push(`${where}: a pair arranges exactly two content sections`);
      for (const role of section.block_roles ?? [])
        if (!section.content.includes(role.section))
          errors.push(
            `${where}: block_roles names ${role.section}, which this entry does not arrange`,
          );
      const figure = section.figure;
      if (!figure) continue;
      if (figure.kind === "illustration") {
        if (!figure.capability)
          errors.push(`${where}/figure: an illustration names its qualified capability`);
        if (figure.form) errors.push(`${where}/figure: form belongs to diagrams`);
        if (!figure.states || !figure.steps || figure.steps.length !== figure.states.length)
          errors.push(`${where}/figure: an illustration has one step per state`);
        for (const step of figure.steps ?? [])
          if (!section.content.includes(step.section))
            errors.push(
              `${where}/figure: step names ${step.section}, which this entry does not arrange`,
            );
      } else if (figure.kind === "diagram") {
        if (!figure.form) errors.push(`${where}/figure: a diagram names its form`);
        if (figure.capability || figure.steps)
          errors.push(`${where}/figure: capability and steps belong to illustrations`);
        if (!figure.states) errors.push(`${where}/figure: a diagram names its states`);
      }
      if (figure.current && !figure.states?.includes(figure.current))
        errors.push(`${where}/figure: current ${figure.current} is not one of its states`);
      if (figure.fictional === true && !figure.caption)
        errors.push(`${where}/figure: fictional data must carry a caption`);
    }
  }
  return errors;
}

/** The gate. Returns every violation; an empty list means the spec is valid. */
export function validatePresentationSpec(spec: unknown, schema: Schema): string[] {
  const fragments = executableFragments(spec);
  const errors = [...fragments, ...schemaErrors(schema, spec)];
  if (errors.length === 0 && isObject(spec)) errors.push(...crossFieldErrors(spec));
  return errors;
}

/* ---------------------------------------------------------------- envelope */

/** A repository-relative POSIX path; the envelope never records a machine path. */
function repositoryPath(path: string): string {
  const absolute = isAbsolute(path) ? path : resolve(REPOSITORY_ROOT, path);
  const relativePath = relative(REPOSITORY_ROOT, absolute).split("\\").join("/");
  if (relativePath.startsWith("../") || relativePath === ".." || isAbsolute(relativePath))
    throw new PresentationSpecError(`${path} is outside the repository`);
  return relativePath;
}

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
    `# regenerate with npx tsx ${ENVELOPE_GENERATOR} --spec ${inputs.sourcePath} --out <this file>.\n`;
  return header + stringify(envelope, { lineWidth: 0 });
}

/** Read the inputs from the repository and render the envelope. */
export function generatePresentationEnvelope(specPath: string): string {
  const sourcePath = repositoryPath(specPath);
  return renderPresentationEnvelope({
    sourceBytes: readFileSync(resolve(REPOSITORY_ROOT, sourcePath)),
    sourcePath,
    schemaBytes: readFileSync(resolve(REPOSITORY_ROOT, BODY_SCHEMA_PATH)),
  });
}

const USAGE =
  "usage: generate-presentation-envelope.ts --spec <presentation.yaml> --out <envelope.yaml> [--check]";

/**
 * Writes the envelope, or with `check` compares it byte for byte with the
 * committed file. Returns the status line; throws on a stale or missing file.
 */
export function writeOrCheckEnvelope(specPath: string, outPath: string, check: boolean): string {
  const rendered = generatePresentationEnvelope(specPath);
  const target = resolve(REPOSITORY_ROOT, repositoryPath(outPath));
  if (!check) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, rendered);
    return `${outPath}: written`;
  }
  const committed = (() => {
    try {
      return readFileSync(target, "utf8");
    } catch {
      throw new PresentationSpecError(`${outPath} does not exist; generate it first`);
    }
  })();
  if (committed === rendered) return `${outPath}: up to date`;
  throw new PresentationSpecError(`${outPath} is stale: regenerate it from ${specPath}`);
}

function runCli(argv: readonly string[]): number {
  try {
    const { values } = parseArgs({
      args: [...argv],
      options: {
        spec: { type: "string" },
        out: { type: "string" },
        check: { type: "boolean", default: false },
      },
      strict: true,
    });
    if (!values.spec || !values.out) throw new PresentationSpecError(USAGE);
    console.log(writeOrCheckEnvelope(values.spec, values.out, values.check === true));
    return 0;
  } catch (error) {
    if (error instanceof PresentationSpecError) console.error(error.message);
    else if (error instanceof TypeError && "code" in error)
      console.error(`${error.message}\n${USAGE}`);
    else throw error;
    return 1;
  }
}

// Entry point only when run directly (`npx tsx scripts/generate-presentation-envelope.ts …`), never on import.
const entryUrl = process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : "";
if (entryUrl === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href) {
  process.exitCode = runCli(process.argv.slice(2));
}
