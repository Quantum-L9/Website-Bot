// L9_META: layer=build_sandbox, role=post_build_validator, status=active, version=1.0.0
//
// The authority on what the sandbox produced (ADR-0023 §3-§4, enforcement
// point E4). Everything here reads the built bytes, never the generator's
// claims, and treats dist/ as untrusted:
//
// - envelope: regular files only, allowed extensions, size and count caps;
// - external references: only the site origin and the shell's declared
//   origins (the analytics host, OD-4) may appear;
// - inline code: no inline <script> except JSON-LD data blocks, no <style>
//   element, no style= attribute, no on*= handler (the static CSP allows none);
// - shell integrity: with the generated body slot removed, every page and
//   every shell file (robots.txt, sitemaps, the logo) is byte-identical to the
//   shell reference, so generated output cannot touch head metadata,
//   canonical, robots, sitemap, JSON-LD, navigation, logo, CSP or the
//   accessibility floor;
// - text authority: every visible string and alt/aria-label/title inside the
//   body slot is accepted content or an approved interface label.
//
// The generated-body boundary (presentationBoundary) and its CSS allowlist
// retired with direct generated presentation (ADR-0024; Campaign 11 M5-RET-GEN,
// plan entries M5-POSTV-2 and M5-GCSS). The shell-integrity, text-authority and
// slot checks below stay as independently tested functions.
//
// - hosting headers (Campaign 15 L1): the project's vercel.json carries the
//   CSP and every security header and asset-cache rule shell-policy.ts owns,
//   with exactly its values (hostingHeaderFindings).
//
// Scanning is linear over the markup; no regular expression here runs over
// unbounded attacker-controlled spans with nested quantifiers.

import {
  closeSync,
  constants,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
} from "node:fs";
import { extname, join, relative } from "node:path";
import { parseAttributes } from "../discoverability/html.js";
import { HASHED_ASSET_SOURCE, vercelHeaderRules } from "./shell-policy.js";

export interface PostvalidateFinding {
  file: string;
  rule: string;
  detail: string;
}

export interface PostvalidateReport {
  verdict: "PASS" | "BLOCK";
  files: number;
  bytes: number;
  findings: PostvalidateFinding[];
}

/** The element a generated body renders into (ADR-0023 §1). */
export const PRESENTATION_BODY_ATTRIBUTE = "data-presentation-body";

export const DIST_EXTENSIONS: ReadonlySet<string> = new Set([
  ".html",
  ".css",
  ".js",
  ".svg",
  ".xml",
  ".txt",
  ".json",
  ".woff2",
  ".woff",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".avif",
  ".gif",
  ".ico",
  ".webmanifest",
]);

const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([".html", ".css", ".js", ".svg", ".xml"]);
/** Namespace and vocabulary identifiers: never fetched. */
// XML namespace and vocabulary URIs name a host under either scheme
// (`xmlns="http://www.w3.org/2000/svg"`, sitemap and schema.org vocabularies);
// they are identifiers, compared as strings, and nothing ever requests them.
const IDENTIFIER_HOSTS = ["www.w3.org", "schema.org", "www.sitemaps.org", "www.google.com"];
const IDENTIFIER_ORIGINS: ReadonlySet<string> = new Set(
  IDENTIFIER_HOSTS.flatMap((host) => ["https", "http"].map((scheme) => `${scheme}://${host}`)),
);

export interface PostvalidateOptions {
  distDir: string;
  /** The site's canonical origin, e.g. https://www.example.com */
  siteOrigin: string;
  /** Extra origins the shell declares (the analytics host, OD-4). */
  declaredOrigins?: readonly string[];
  /** Routes that must exist as `<route>/index.html`. */
  routes?: readonly string[];
  maxTotalBytes?: number;
  maxFiles?: number;
}

function originOf(url: string): string | undefined {
  try {
    return new URL(url, "https://relative.invalid").origin;
  } catch {
    return undefined;
  }
}

function lowerAscii(value: string): string {
  return value.replace(/[A-Z]/g, (char) => char.toLowerCase());
}

interface Tag {
  name: string;
  start: number;
  end: number;
  attributes: Record<string, string>;
  closing: boolean;
}

/** Every start and end tag of `html`, in order (comments skipped). */
export function scanTags(html: string): Tag[] {
  const tags: Tag[] = [];
  let index = 0;
  while (index < html.length) {
    const open = html.indexOf("<", index);
    if (open < 0) break;
    if (html.startsWith("<!--", open)) {
      const close = html.indexOf("-->", open + 4);
      index = close < 0 ? html.length : close + 3;
      continue;
    }
    const end = html.indexOf(">", open + 1);
    if (end < 0) break;
    const closing = html[open + 1] === "/";
    let cursor = open + (closing ? 2 : 1);
    let name = "";
    while (cursor < end && /[A-Za-z0-9-]/.test(html[cursor] ?? "")) {
      name += html[cursor];
      cursor += 1;
    }
    if (name) {
      const lower = lowerAscii(name);
      tags.push({
        name: lower,
        start: open,
        end: end + 1,
        attributes: closing ? {} : parseAttributes(html.slice(cursor, end)),
        closing,
      });
      // Raw-text elements: skip to their end tag.
      if (!closing && (lower === "script" || lower === "style")) {
        const close = lowerAscii(html).indexOf(`</${lower}`, end + 1);
        if (close >= 0) {
          tags[tags.length - 1] = { ...tags[tags.length - 1], end: end + 1 };
          index = close;
          continue;
        }
      }
    }
    index = end + 1;
  }
  return tags;
}

/** [contentStart, contentEnd) of the presentation body slot, if present. */
export function bodySlotRange(html: string): [number, number] | undefined {
  const tags = scanTags(html);
  const startIndex = tags.findIndex(
    (tag) => !tag.closing && PRESENTATION_BODY_ATTRIBUTE in tag.attributes,
  );
  if (startIndex < 0) return undefined;
  const opener = tags[startIndex];
  if (!opener) return undefined;
  let depth = 0;
  for (let index = startIndex; index < tags.length; index++) {
    const tag = tags[index];
    if (!tag || tag.name !== opener.name) continue;
    depth += tag.closing ? -1 : 1;
    if (depth === 0) return [opener.end, tag.start];
  }
  return [opener.end, html.length];
}

/** The page with the generated body slot's content removed. */
export function shellProjection(html: string): string {
  const range = bodySlotRange(html);
  return range ? html.slice(0, range[0]) + html.slice(range[1]) : html;
}

/** Names that make a PDF do something when it is opened, rather than be read. */
const ACTIVE_PDF = /\/(?:JavaScript|JS|Launch|SubmitForm|ImportData|RichMedia)\b/;

/**
 * A client's download (DomainSpec assets.downloads): a PDF standing directly in downloads/, that is a
 * PDF by its first bytes, declares no active content and carries no attachment other than its content
 * credentials (C2PA, a signed note of how the file was made). Its bytes are pinned by the compile request.
 * A PDF anywhere else is refused, as any other file type is.
 */
export function downloadFindings(file: string, bytes: Buffer): PostvalidateFinding[] {
  if (!/^downloads[\\/][a-z0-9]+(?:-[a-z0-9]+)*\.pdf$/.test(file))
    return [{ file, rule: "extension", detail: ".pdf outside downloads/" }];
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-")
    return [{ file, rule: "download-type", detail: "not a PDF" }];
  const text = bytes.toString("latin1");
  const active = ACTIVE_PDF.exec(text);
  if (active) return [{ file, rule: "download-active-content", detail: active[0] }];
  const count = (pattern: RegExp) => [...text.matchAll(pattern)].length;
  return count(/\/Type\s*\/EmbeddedFile\b/g) > count(/\/AFRelationship\s*\/C2PA_Manifest\b/g)
    ? [{ file, rule: "download-attachment", detail: "a file is attached to the PDF" }]
    : [];
}

/** A file's bytes through one descriptor, refused where its name has become a symbolic link. */
function regularBytes(path: string): Buffer {
  const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return readFileSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

function walkDist(
  distDir: string,
  findings: PostvalidateFinding[],
): { files: string[]; bytes: number } {
  const files: string[] = [];
  let bytes = 0;
  const walk = (directory: string) => {
    for (const name of readdirSync(directory)) {
      const absolute = join(directory, name);
      const file = relative(distDir, absolute);
      const stat = lstatSync(absolute);
      if (stat.isSymbolicLink()) {
        findings.push({ file, rule: "symlink", detail: "symbolic link in dist" });
        continue;
      }
      if (stat.isDirectory()) {
        walk(absolute);
        continue;
      }
      if (!stat.isFile()) {
        findings.push({ file, rule: "file-type", detail: "special file in dist" });
        continue;
      }
      const extension = extname(name).toLowerCase();
      // A PDF is judged by its bytes, where the walked files are read.
      if (extension !== ".pdf" && !DIST_EXTENSIONS.has(extension))
        findings.push({ file, rule: "extension", detail: extname(name) || "(none)" });
      files.push(file);
      bytes += stat.size;
    }
  };
  walk(distDir);
  // Code-unit order: deterministic and independent of the host locale.
  files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { files, bytes };
}

/** Inline-code findings for one HTML document (the static CSP allows none). */
export function inlineCodeFindings(file: string, html: string): PostvalidateFinding[] {
  const findings: PostvalidateFinding[] = [];
  for (const tag of scanTags(html)) {
    if (tag.closing) continue;
    if (tag.name === "script") {
      const type = lowerAscii(tag.attributes.type ?? "");
      if (!("src" in tag.attributes) && type !== "application/ld+json")
        findings.push({
          file,
          rule: "inline-script",
          detail: `inline <script${type ? ` type=${type}` : ""}>`,
        });
    }
    if (tag.name === "style")
      findings.push({ file, rule: "inline-style", detail: "<style> element" });
    if ("style" in tag.attributes)
      findings.push({ file, rule: "style-attribute", detail: `style= on <${tag.name}>` });
    for (const attribute of Object.keys(tag.attributes))
      if (/^on[a-z]+$/.test(attribute))
        findings.push({ file, rule: "event-handler", detail: `${attribute}= on <${tag.name}>` });
  }
  return findings;
}

/** External references in a text file, outside the allowed origins. */
export function externalReferenceFindings(
  file: string,
  text: string,
  allowed: ReadonlySet<string>,
): PostvalidateFinding[] {
  const findings: PostvalidateFinding[] = [];
  const stripped = text.replace(/\sxmlns(:[a-z]+)?\s*=\s*"[^"]*"/gi, "");
  // The origin is built from the captured scheme, host and port only, so a
  // delimiter after the host (a CSP `;`, a srcset `,`) cannot make a declared
  // origin unparseable.
  for (const match of stripped.matchAll(
    /(https?:)?\/\/([a-z0-9.-]+\.[a-z]{2,})(:\d{1,5})?[^\s"'<>)]*/gi,
  )) {
    const origin = originOf(`${match[1] ?? "https:"}//${match[2]}${match[3] ?? ""}`);
    if (!origin || allowed.has(origin) || IDENTIFIER_ORIGINS.has(origin)) continue;
    findings.push({ file, rule: "external-url", detail: match[0].slice(0, 120) });
  }
  return findings;
}

type HostingRule = {
  source?: unknown;
  has?: unknown;
  missing?: unknown;
  headers?: Array<{ key?: unknown; value?: unknown }>;
};

/**
 * The hosting configuration a compiled site must ship (Campaign 15 L1): `vercel.json` in the
 * project root, one unconditional `/(.*)` rule carrying the run's own Content-Security-Policy and
 * every header in SECURITY_RESPONSE_HEADERS with exactly its value, and one unconditional immutable
 * cache rule for Astro's hashed assets. No other rule may set one of those headers: Vercel applies
 * every rule that matches a path, so an extra one could weaken the page rule for some requests. A
 * header is matched case-insensitively by name, as HTTP does.
 */
export function hostingHeaderFindings(projectDir: string, csp: string): PostvalidateFinding[] {
  const file = "vercel.json";
  const path = join(projectDir, file);
  if (!existsSync(path))
    return [{ file, rule: "hosting-config-missing", detail: "no vercel.json" }];
  let rules: HostingRule[];
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { headers?: unknown };
    rules = Array.isArray(parsed.headers) ? (parsed.headers as HostingRule[]) : [];
  } catch (error) {
    return [{ file, rule: "hosting-config-invalid", detail: String(error).slice(0, 120) }];
  }
  const findings: PostvalidateFinding[] = [];
  const settings = rules.flatMap((rule, index) =>
    (rule.headers ?? []).map((header) => ({
      rule: index,
      source: String(rule.source),
      name: String(header.key).toLowerCase(),
      value: String(header.value),
    })),
  );
  const expected = vercelHeaderRules({ header: csp });
  for (const { source, headers } of expected) {
    const own = rules.findIndex((rule) => rule.source === source);
    const rule = rules[own];
    if (rule && (rule.has !== undefined || rule.missing !== undefined))
      findings.push({ file, rule: "hosting-rule-conditional", detail: source });
    for (const { key, value } of headers) {
      const subject = source === HASHED_ASSET_SOURCE ? `${key} for ${source}` : key;
      const set = settings.filter((setting) => setting.name === key.toLowerCase());
      const [actual, ...repeated] = set.filter((setting) => setting.rule === own);
      if (!actual) findings.push({ file, rule: "hosting-header-missing", detail: subject });
      else if (actual.value !== value)
        findings.push({
          file,
          rule: "hosting-header-value",
          detail: `${subject}: ${actual.value}`.slice(0, 200),
        });
      for (const other of [...repeated, ...set.filter((setting) => setting.rule !== own)])
        findings.push({
          file,
          rule: "hosting-header-override",
          detail: `${key} set again for ${other.source}`,
        });
    }
  }
  return findings;
}

/** Validates a built dist/ directory. */
export function postvalidateDist(options: PostvalidateOptions): PostvalidateReport {
  const findings: PostvalidateFinding[] = [];
  const { distDir } = options;
  if (!existsSync(distDir)) {
    return {
      verdict: "BLOCK",
      files: 0,
      bytes: 0,
      findings: [{ file: ".", rule: "missing", detail: "no dist/" }],
    };
  }
  const allowed = new Set<string>([
    new URL(options.siteOrigin).origin,
    ...(options.declaredOrigins ?? []).map((origin) => new URL(origin).origin),
  ]);
  const { files, bytes } = walkDist(distDir, findings);
  for (const file of files) {
    const extension = extname(file).toLowerCase();
    if (extension === ".pdf")
      findings.push(...downloadFindings(file, regularBytes(join(distDir, file))));
    if (!TEXT_EXTENSIONS.has(extension)) continue;
    const text = readFileSync(join(distDir, file), "utf8");
    findings.push(...externalReferenceFindings(file, text, allowed));
    if (extension === ".html") findings.push(...inlineCodeFindings(file, text));
  }
  for (const route of options.routes ?? []) {
    const path = join(distDir, route.replace(/^\/+/, ""), "index.html");
    if (!existsSync(path))
      findings.push({ file: route, rule: "route-missing", detail: relative(distDir, path) });
  }
  if (bytes > (options.maxTotalBytes ?? 32 * 1024 * 1024))
    findings.push({ file: ".", rule: "total-size", detail: `${bytes} bytes` });
  if (files.length > (options.maxFiles ?? 5_000))
    findings.push({ file: ".", rule: "file-count", detail: `${files.length} files` });
  return { verdict: findings.length > 0 ? "BLOCK" : "PASS", files: files.length, bytes, findings };
}

/**
 * Shell integrity (ADR-0023 §1, §4 E4): compares a candidate dist against the
 * shell reference dist. Every HTML page must be identical once the generated
 * body slot's content is removed from both, and every other file listed in
 * `shellFiles` (robots.txt, sitemaps, the logo, the shell's own CSS and
 * scripts) must be byte-identical.
 */
export function shellIntegrityFindings(options: {
  candidateDir: string;
  referenceDir: string;
  shellFiles?: readonly string[];
}): PostvalidateFinding[] {
  const findings: PostvalidateFinding[] = [];
  const referenceFiles = walkDist(options.referenceDir, []).files;
  const candidateFiles = new Set(walkDist(options.candidateDir, []).files);
  for (const file of referenceFiles) {
    if (!file.endsWith(".html")) continue;
    if (!candidateFiles.has(file)) {
      findings.push({ file, rule: "shell-page-missing", detail: "a shell page is missing" });
      continue;
    }
    const reference = shellProjection(readFileSync(join(options.referenceDir, file), "utf8"));
    const candidate = shellProjection(readFileSync(join(options.candidateDir, file), "utf8"));
    if (reference !== candidate) {
      let at = 0;
      while (at < reference.length && reference[at] === candidate[at]) at += 1;
      findings.push({
        file,
        rule: "shell-integrity",
        detail: `the trusted shell differs from the reference at offset ${at}: ${JSON.stringify(candidate.slice(Math.max(0, at - 20), at + 60))}`,
      });
    }
  }
  for (const file of options.shellFiles ?? []) {
    const referencePath = join(options.referenceDir, file);
    const candidatePath = join(options.candidateDir, file);
    if (!existsSync(referencePath)) continue;
    if (!existsSync(candidatePath)) {
      findings.push({ file, rule: "shell-file-missing", detail: "a shell file is missing" });
      continue;
    }
    if (!readFileSync(referencePath).equals(readFileSync(candidatePath)))
      findings.push({
        file,
        rule: "shell-file",
        detail: "a shell file differs from the reference",
      });
  }
  return findings;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  "#39": "'",
};

export function normalizeText(value: string): string {
  return value
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (entity, code: string) => {
      const lower = code.toLowerCase();
      if (ENTITIES[lower]) return ENTITIES[lower];
      if (lower.startsWith("#x")) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
      if (lower.startsWith("#")) return String.fromCodePoint(Number.parseInt(lower.slice(1), 10));
      return entity;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** Visible strings and alt/aria-label/title values inside the body slot. */
export function bodySlotStrings(html: string): string[] {
  const range = bodySlotRange(html);
  if (!range) return [];
  const slot = html.slice(range[0], range[1]);
  const strings: string[] = [];
  let cursor = 0;
  for (const tag of scanTags(slot)) {
    const text = normalizeText(slot.slice(cursor, tag.start));
    if (text) strings.push(text);
    cursor = tag.end;
    if (!tag.closing && (tag.name === "script" || tag.name === "style")) {
      const close = lowerAscii(slot).indexOf(`</${tag.name}`, tag.end);
      cursor = close < 0 ? slot.length : close;
    }
    for (const attribute of ["alt", "aria-label", "title", "placeholder"]) {
      const value = tag.attributes[attribute];
      if (value !== undefined && normalizeText(value)) strings.push(normalizeText(value));
    }
  }
  const tail = normalizeText(slot.slice(cursor));
  if (tail) strings.push(tail);
  return strings.filter((value) => /[\p{L}\p{N}]/u.test(value));
}

/** Elements that start a new line of text: inline text never joins across them. */
const BLOCK_TAGS: ReadonlySet<string> = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "br",
  "button",
  "caption",
  "dd",
  "details",
  "dialog",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "img",
  "input",
  "label",
  "legend",
  "li",
  "main",
  "nav",
  "ol",
  "option",
  "p",
  "picture",
  "pre",
  "section",
  "select",
  "summary",
  "svg",
  "table",
  "tbody",
  "td",
  "textarea",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
]);
/**
 * The only elements a generated body may render (AUDIT-406-2/4): content,
 * structure and images. No code, structured data, metadata, form controls,
 * disclosure widgets (details, dialog) or inline SVG text, all of which can
 * carry or hide text the content-authority check would not see as a reader does.
 */
const SLOT_ALLOWED: ReadonlySet<string> = new Set([
  "a",
  "abbr",
  "article",
  "aside",
  "b",
  "blockquote",
  "br",
  "cite",
  "dd",
  "div",
  "dl",
  "dt",
  "em",
  "figcaption",
  "figure",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "i",
  "img",
  "li",
  "ol",
  "p",
  "picture",
  "q",
  "section",
  "small",
  "source",
  "span",
  "strong",
  "sub",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "time",
  "tr",
  "ul",
  "svg",
  "g",
  "path",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "rect",
  "defs",
  "lineargradient",
  "radialgradient",
  "stop",
  "clippath",
  "use",
  "symbol",
]);
/** Elements with no content: they never add a nesting level. */
const SLOT_VOID: ReadonlySet<string> = new Set(["img", "br", "hr", "source", "wbr"]);
/**
 * Deepest element nesting a body slot may render (see slotElementFindings). Moved here unchanged
 * from the retired generated-css.ts (Campaign 11 M5-RET-GEN, plan entry M5-GCSS).
 */
export const SLOT_MAX_DEPTH = 6;
const TEXT_ATTRIBUTES = ["alt", "aria-label", "title", "placeholder"];

/**
 * The text a reader sees in a fragment, as units: inline text is joined across
 * elements exactly as it renders (`<span>We are</span> <span>…</span>` is one
 * unit), a block boundary starts a new unit, and each text attribute is a unit.
 */
export function visibleTextUnits(fragment: string): string[] {
  const units: string[] = [];
  let buffer = "";
  const flush = () => {
    const text = normalizeText(buffer);
    if (text) units.push(text);
    buffer = "";
  };
  let cursor = 0;
  for (const tag of scanTags(fragment)) {
    buffer += fragment.slice(cursor, tag.start);
    cursor = tag.end;
    if (BLOCK_TAGS.has(tag.name)) flush();
    if (!tag.closing && (tag.name === "script" || tag.name === "style")) {
      const close = lowerAscii(fragment).indexOf(`</${tag.name}`, tag.end);
      cursor = close < 0 ? fragment.length : close;
    }
    if (!tag.closing)
      for (const attribute of TEXT_ATTRIBUTES) {
        const value = tag.attributes[attribute];
        if (value !== undefined && normalizeText(value)) units.push(normalizeText(value));
      }
  }
  buffer += fragment.slice(cursor);
  flush();
  return units.filter((value) => /[\p{L}\p{N}]/u.test(value));
}

/** Accepted content as whole sentences: a unit may quote whole sentences, never fragments. */
function acceptedSentenceRuns(accepted: readonly string[]): Set<string> {
  const runs = new Set<string>();
  for (const entry of accepted) {
    const text = normalizeText(entry);
    if (!text) continue;
    runs.add(text);
    const sentences = text.split(/(?<=[.!?])\s+/);
    for (let first = 0; first < sentences.length; first++)
      for (let last = first; last < sentences.length; last++)
        runs.add(sentences.slice(first, last + 1).join(" "));
  }
  return runs;
}

/**
 * Text authority (ADR-0023 §2; AUDIT-406-1): every unit of visible text the body
 * slot renders must be an approved interface label (OD-3), a whole accepted
 * entry, or a run of whole consecutive sentences of one. A fragment, a
 * recombination of fragments, or text spelled across elements is refused.
 */
export function textAuthorityFindings(
  file: string,
  html: string,
  accepted: readonly string[],
  labels: ReadonlySet<string>,
): PostvalidateFinding[] {
  const range = bodySlotRange(html);
  if (!range) return [];
  return textUnitFindings(file, visibleTextUnits(html.slice(range[0], range[1])), accepted, labels);
}

function textUnitFindings(
  file: string,
  units: readonly string[],
  accepted: readonly string[],
  labels: ReadonlySet<string>,
): PostvalidateFinding[] {
  const runs = acceptedSentenceRuns(accepted);
  const labelSet = new Set([...labels].map(normalizeText));
  return units
    .filter((value) => !labelSet.has(value) && !runs.has(value))
    .map((value) => ({
      file,
      rule: "text-authority",
      detail: `generated body renders text that is not accepted content or an approved label: ${JSON.stringify(value.slice(0, 120))}`,
    }));
}

/**
 * AUDIT-406-2/4: the body slot renders only allowlisted elements, never the
 * `hidden` attribute, and never a class the trusted shell defines or uses (its
 * utility classes, such as a visually-hidden one, would hide words).
 */
export function slotElementFindings(
  file: string,
  html: string,
  shellClasses: ReadonlySet<string> = new Set(),
): PostvalidateFinding[] {
  const range = bodySlotRange(html);
  if (!range) return [];
  const findings: PostvalidateFinding[] = [];
  const slot = html.slice(range[0], range[1]);
  // Nesting depth (AUDIT-406-9): horizontal spacing is bounded per level, so the
  // depth bounds the total offset a word can be moved by. An inline SVG is one leaf.
  let depth = 0;
  let deepest = 0;
  let insideSvg = 0;
  for (const tag of scanTags(slot)) {
    const selfClosing = slot.slice(tag.start, tag.end).endsWith("/>");
    if (tag.name === "svg") insideSvg += tag.closing ? -1 : selfClosing ? 0 : 1;
    if (!SLOT_VOID.has(tag.name) && !selfClosing && (tag.name === "svg" || insideSvg === 0)) {
      depth += tag.closing ? -1 : 1;
      deepest = Math.max(deepest, depth);
    }
  }
  if (deepest > SLOT_MAX_DEPTH)
    findings.push({
      file,
      rule: "slot-depth",
      detail: `generated body nests ${deepest} levels deep; at most ${SLOT_MAX_DEPTH}`,
    });
  for (const tag of scanTags(slot)) {
    if (tag.closing) continue;
    if (!SLOT_ALLOWED.has(tag.name))
      findings.push({
        file,
        rule: "slot-element",
        detail: `generated body renders <${tag.name}${tag.attributes.type ? ` type=${tag.attributes.type}` : ""}>`,
      });
    if ("hidden" in tag.attributes)
      findings.push({ file, rule: "slot-hidden", detail: `hidden attribute on <${tag.name}>` });
    // No generated JavaScript in any form (CTO decision on #406): event
    // handlers, and script-bearing URLs in any attribute.
    for (const [attribute, value] of Object.entries(tag.attributes)) {
      if (/^on/i.test(attribute))
        findings.push({ file, rule: "slot-script", detail: `${attribute}= on <${tag.name}>` });
      // Browsers ignore whitespace and control characters inside a scheme.
      const url = [...normalizeText(value)]
        .filter((character) => (character.codePointAt(0) ?? 0) > 0x20)
        .join("");
      if (/^(?:javascript|vbscript):|^data:text\/html/i.test(url))
        findings.push({
          file,
          rule: "slot-script",
          detail: `script URL in ${attribute}= on <${tag.name}>`,
        });
    }
    for (const name of (tag.attributes.class ?? "").split(/\s+/))
      if (name && shellClasses.has(name))
        findings.push({
          file,
          rule: "slot-shell-class",
          detail: `uses the shell class ${name} on <${tag.name}>`,
        });
  }
  return findings;
}
