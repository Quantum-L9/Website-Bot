// L9_META: layer=discoverability, role=static_html_extraction, status=active, version=1.1.0
//
// What a crawler sees with no script executed: the delivered HTML only.
// Script, style and template bodies are not content; noscript is.
// Scanning is linear (indexOf and single-character loops): no regular
// expression here can backtrack on hostile markup.

export interface PageExtraction {
  canonicals: string[];
  metaRobots: string[];
  h1: string;
  bodyText: string;
  hrefs: string[];
  hasPasswordField: boolean;
  jsonLd: string[];
  /** URLs the page loads or submits to (scripts, styles, images, frames, media, forms). */
  subresources: string[];
}

type Attributes = Record<string, string>;

const SPACE = new Set([" ", "\t", "\n", "\r", "\f"]);

function skipSpace(source: string, index: number): number {
  let cursor = index;
  while (cursor < source.length && SPACE.has(source[cursor])) cursor += 1;
  return cursor;
}

function readUntil(source: string, index: number, stop: (char: string) => boolean): number {
  let cursor = index;
  while (cursor < source.length && !stop(source[cursor])) cursor += 1;
  return cursor;
}

function readValue(source: string, index: number): [string, number] {
  const quote = source[index];
  if (quote === '"' || quote === "'") {
    const end = source.indexOf(quote, index + 1);
    const close = end < 0 ? source.length : end;
    return [source.slice(index + 1, close), close + 1];
  }
  const end = readUntil(source, index, (char) => SPACE.has(char) || char === ">");
  return [source.slice(index, end), end];
}

/** Attributes of one start tag's inner text (everything between the name and `>`). */
export function parseAttributes(source: string): Attributes {
  const attributes: Attributes = {};
  let cursor = skipSpace(source, 0);
  while (cursor < source.length) {
    const nameEnd = readUntil(
      source,
      cursor,
      (char) => SPACE.has(char) || char === "=" || char === "/" || char === ">",
    );
    const name = source.slice(cursor, nameEnd).toLowerCase();
    cursor = skipSpace(source, nameEnd);
    let value = "";
    if (source[cursor] === "=") {
      [value, cursor] = readValue(source, skipSpace(source, cursor + 1));
    }
    if (name) attributes[name] = value;
    cursor = skipSpace(source, Math.max(cursor, nameEnd + 1));
  }
  return attributes;
}

/**
 * The `>` that ends the start tag opened before `from`, skipping quoted
 * attribute values. As in HTML, a quote opens a value only right after `=`
 * (spaces allowed), so an apostrophe inside an unquoted value does not.
 */
function tagEnd(source: string, from: number): number {
  let quote = "";
  let afterEquals = false;
  for (let cursor = from; cursor < source.length; cursor += 1) {
    const char = source[cursor];
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === ">") return cursor;
    if (afterEquals && (char === '"' || char === "'")) quote = char;
    if (char === "=") afterEquals = true;
    else if (!SPACE.has(char)) afterEquals = false;
  }
  return -1;
}

interface Element {
  start: number;
  attributes: Attributes;
  contentStart: number;
  contentEnd: number;
  end: number;
}

/** Lower-cases ASCII only, so every index into the result is an index into the input. */
function asciiLower(value: string): string {
  return value.replace(/[A-Z]/g, (char) => char.toLowerCase());
}

function isNameBoundary(char: string | undefined): boolean {
  return char === undefined || SPACE.has(char) || char === ">" || char === "/";
}

function findOpen(lower: string, name: string, from: number): number {
  let index = lower.indexOf(`<${name}`, from);
  while (index >= 0 && !isNameBoundary(lower[index + name.length + 1]))
    index = lower.indexOf(`<${name}`, index + 1);
  return index;
}

/** Every `<name …>` start tag, with its content up to `</name>` when `paired`. */
function elements(html: string, lower: string, name: string, paired: boolean): Element[] {
  const found: Element[] = [];
  let index = findOpen(lower, name, 0);
  while (index >= 0) {
    const openEnd = tagEnd(html, index + name.length + 1);
    if (openEnd < 0) break;
    const attributes = parseAttributes(html.slice(index + name.length + 1, openEnd));
    let contentEnd = openEnd + 1;
    let end = openEnd + 1;
    if (paired) {
      const close = lower.indexOf(`</${name}`, openEnd + 1);
      contentEnd = close < 0 ? html.length : close;
      const closeEnd = close < 0 ? -1 : html.indexOf(">", close);
      end = closeEnd < 0 ? html.length : closeEnd + 1;
    }
    found.push({ start: index, attributes, contentStart: openEnd + 1, contentEnd, end });
    index = findOpen(lower, name, end);
  }
  return found;
}

function removeRanges(html: string, ranges: Array<[number, number]>): string {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  let result = "";
  let cursor = 0;
  for (const [start, end] of sorted) {
    if (start < cursor) continue;
    result += `${html.slice(cursor, start)} `;
    cursor = end;
  }
  return result + html.slice(cursor);
}

function commentRanges(html: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let index = html.indexOf("<!--");
  while (index >= 0) {
    const close = html.indexOf("-->", index + 4);
    const end = close < 0 ? html.length : close + 3;
    ranges.push([index, end]);
    index = html.indexOf("<!--", end);
  }
  return ranges;
}

function withoutComments(html: string): string {
  return removeRanges(html, commentRanges(html));
}

function withoutElements(noComments: string, names: string[]): string {
  const lower = asciiLower(noComments);
  const ranges = names.flatMap((name) =>
    elements(noComments, lower, name, true).map((element): [number, number] => [
      element.start,
      element.end,
    ]),
  );
  return removeRanges(noComments, ranges);
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  apos: "'",
  nbsp: " ",
};

function decodeEntity(entity: string): string | undefined {
  if (entity in ENTITIES) return ENTITIES[entity];
  if (!entity.startsWith("#")) return undefined;
  const code = Number(entity.slice(1));
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff
    ? String.fromCodePoint(code)
    : undefined;
}

function decodeText(value: string): string {
  let result = "";
  let cursor = 0;
  let amp = value.indexOf("&");
  while (amp >= 0) {
    const semi = value.indexOf(";", amp);
    const decoded =
      semi > amp && semi - amp <= 8 ? decodeEntity(value.slice(amp + 1, semi)) : undefined;
    if (decoded !== undefined) {
      result += value.slice(cursor, amp) + decoded;
      cursor = semi + 1;
    }
    amp = value.indexOf("&", amp + 1);
  }
  return result + value.slice(cursor);
}

function stripTags(fragment: string): string {
  let result = "";
  let cursor = 0;
  let open = fragment.indexOf("<");
  while (open >= 0) {
    const close = fragment.indexOf(">", open);
    if (close < 0) break;
    result += `${fragment.slice(cursor, open)} `;
    cursor = close + 1;
    open = fragment.indexOf("<", cursor);
  }
  return result + fragment.slice(cursor);
}

function collapseSpace(value: string): string {
  return value.split(/\s+/).filter(Boolean).join(" ");
}

function textOf(fragment: string): string {
  return collapseSpace(decodeText(stripTags(fragment)));
}

function bodyOf(html: string, lower: string): string {
  const [body] = elements(html, lower, "body", true);
  return body ? html.slice(body.contentStart, body.contentEnd) : html;
}

function relTokens(attributes: Attributes): string[] {
  return (attributes.rel ?? "").toLowerCase().split(/\s+/).filter(Boolean);
}

function jsonLdBlocks(html: string): string[] {
  return elements(html, asciiLower(html), "script", true)
    .filter((element) => (element.attributes.type ?? "").toLowerCase() === "application/ld+json")
    .map((element) => html.slice(element.contentStart, element.contentEnd));
}

/** Every start tag of `markup`: its lower-cased name and attributes. Linear scan. */
function startTags(markup: string): Array<{ name: string; attributes: Attributes }> {
  const tags: Array<{ name: string; attributes: Attributes }> = [];
  let open = markup.indexOf("<");
  while (open >= 0) {
    const first = markup[open + 1] ?? "";
    if (/[A-Za-z]/.test(first)) {
      const nameEnd = readUntil(
        markup,
        open + 1,
        (char) => SPACE.has(char) || char === ">" || char === "/",
      );
      const close = tagEnd(markup, nameEnd);
      if (close < 0) break;
      tags.push({
        name: markup.slice(open + 1, nameEnd).toLowerCase(),
        attributes: parseAttributes(markup.slice(nameEnd, close)),
      });
      open = markup.indexOf("<", close + 1);
    } else open = markup.indexOf("<", open + 1);
  }
  return tags;
}

/** URLs of a srcset value: the first token of each comma-separated candidate. */
function srcsetUrls(value: string): string[] {
  return value
    .split(",")
    .map((candidate) => candidate.trim().split(/\s+/)[0] ?? "")
    .filter(Boolean);
}

function unquote(value: string): string {
  const quote = value[0];
  const quoted = (quote === "'" || quote === '"') && value.length > 1 && value.endsWith(quote);
  return (quoted ? value.slice(1, -1) : value).trim();
}

/** Every url(...) argument in a CSS string, unquoted. Linear scan. */
function cssUrls(css: string): string[] {
  const urls: string[] = [];
  const lower = asciiLower(css);
  let from = 0;
  for (;;) {
    const open = lower.indexOf("url(", from);
    if (open < 0) return urls;
    const close = css.indexOf(")", open + 4);
    if (close < 0) return urls;
    const value = unquote(css.slice(open + 4, close).trim());
    if (value) urls.push(value);
    from = close + 1;
  }
}

/**
 * Every subresource URL the delivered page loads, with the same reach as
 * SEO-Bot's transport surveillance (contract 1.2.0 transport.no_mixed_content):
 * any `src`, a stylesheet or icon `<link href>`, `srcset`/`imagesrcset`
 * candidates, and `url()` in inline style attributes and `<style>` elements.
 * `content` has script, style and template bodies removed, so markup quoted
 * inside a script is never read as an element; `delivered` keeps script start
 * tags and style bodies (only comments and inert templates removed).
 */
function subresourceUrls(content: string, delivered: string): string[] {
  const urls = [
    ...deliveredSubresources(delivered),
    ...startTags(content).flatMap(({ name, attributes }) => tagSubresources(name, attributes)),
  ];
  return [...new Set(urls.map((url) => url.trim()).filter(Boolean))];
}

/** Script `src` and `<style>` url()s, read from the markup that keeps them. */
function deliveredSubresources(delivered: string): string[] {
  const lower = asciiLower(delivered);
  const scripts = elements(delivered, lower, "script", true)
    .map(({ attributes }) => attributes.src)
    .filter((src): src is string => Boolean(src));
  const styles = elements(delivered, lower, "style", true).flatMap((style) =>
    cssUrls(delivered.slice(style.contentStart, style.contentEnd)),
  );
  return [...scripts, ...styles];
}

/** The URLs one start tag makes the browser load. */
function tagSubresources(name: string, attributes: Attributes): string[] {
  const urls: string[] = [];
  if (attributes.src) urls.push(attributes.src);
  const loadsLink = relTokens(attributes).some(
    (rel) => rel === "stylesheet" || rel.includes("icon"),
  );
  if (name === "link" && attributes.href && loadsLink) urls.push(attributes.href);
  for (const key of ["srcset", "imagesrcset"])
    if (attributes[key]) urls.push(...srcsetUrls(attributes[key]));
  if (attributes.style) urls.push(...cssUrls(attributes.style));
  return urls;
}

/** Meta names that carry robots directives when no crawler set is given. */
export const DEFAULT_ROBOTS_META_NAMES: ReadonlySet<string> = new Set(["robots", "googlebot"]);

/**
 * `robotsMetaNames` are the meta names whose content is a robots directive:
 * `robots` plus every crawler-specific name the caller judges (for example
 * `bingbot`), lower-cased.
 */
export function extractPage(
  html: string,
  robotsMetaNames: ReadonlySet<string> = DEFAULT_ROBOTS_META_NAMES,
): PageExtraction {
  const noComments = withoutComments(html);
  const content = withoutElements(noComments, ["script", "style", "template"]);
  const lower = asciiLower(content);
  const attributesOf = (name: string) =>
    elements(content, lower, name, false).map((element) => element.attributes);
  const [h1] = elements(content, lower, "h1", true);
  return {
    canonicals: attributesOf("link")
      .filter((attributes) => relTokens(attributes).includes("canonical"))
      .map((attributes) => attributes.href ?? ""),
    metaRobots: attributesOf("meta")
      .filter((attributes) => robotsMetaNames.has((attributes.name ?? "").toLowerCase()))
      .map((attributes) => (attributes.content ?? "").toLowerCase()),
    h1: h1 ? textOf(content.slice(h1.contentStart, h1.contentEnd)) : "",
    bodyText: textOf(bodyOf(content, lower)),
    hrefs: attributesOf("a")
      .map((attributes) => attributes.href)
      .filter((href): href is string => typeof href === "string" && href.length > 0),
    hasPasswordField: attributesOf("input").some(
      (attributes) => (attributes.type ?? "").toLowerCase() === "password",
    ),
    // A block inside a comment or an inert <template> is not delivered data.
    jsonLd: jsonLdBlocks(withoutElements(noComments, ["template"])),
    subresources: subresourceUrls(content, withoutElements(noComments, ["template"])),
  };
}

/** Whether a robots directive list (meta content or X-Robots-Tag value) forbids indexing. */
export function directiveNoindex(value: string): boolean {
  return value
    .toLowerCase()
    .split(/[,\s]+/)
    .some((token) => token === "noindex" || token === "none");
}
