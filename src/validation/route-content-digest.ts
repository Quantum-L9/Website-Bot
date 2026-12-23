// L9_META: layer=validation, role=route_content_digest, status=active, version=1.0.0
//
// `l9.route-content-digest/v1`: what one page says, as a digest. SEO-Bot compares the digests of
// two releases to tell whether the page a proposal names changed at all.
//
// The recipe is docs/architecture/route-content-digest.v1.md. Changing what is covered, or how it
// is normalised, changes every digest, and SEO-Bot would then see every page as changed: such a
// change needs a new schema id, not an edit here.
import { createHash } from "node:crypto";
import { canonicalJson, ROUTE_CONTENT_DIGEST_SCHEMA } from "@quantum-l9/bot-interop";

/** What a page shows at one viewport, as the browser reports it. */
export interface RouteContent {
  title: string;
  description: string;
  robots: string;
  headings: Array<{ level: number; text: string }>;
  /** Text nodes in order. A line break stands only where a block starts or ends. */
  text: string;
  /** `href` attributes as written, in document order. */
  links: string[];
  /** Alternative texts in document order; null for an image without the attribute. */
  image_alts: Array<string | null>;
  json_ld: string[];
}

/**
 * Browser-side collector, in source text like the ones in rendered-site.ts. It covers what the
 * page lays out at this width: an element with `display: none` is left out with all it holds. The
 * body of a closed <details> counts, because a reader can open it. Text comes from the text nodes
 * and not from innerText, which follows style (text-transform). The line breaks only tell which text
 * stands on one line with a copyright mark; they are not part of the digest.
 */
const ROUTE_CONTENT_FUNCTION = `() => {
  const attribute = (selector, name) => {
    const element = document.querySelector(selector);
    return element ? element.getAttribute(name) || "" : "";
  };
  const skipped = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);
  const content = { headings: [], text: [], links: [], image_alts: [] };
  const read = (element) => {
    if (skipped.has(element.tagName)) return;
    const { display } = getComputedStyle(element);
    if (display === "none") return;
    const block = !/^(inline|contents)/.test(display);
    if (block) content.text.push("\\n");
    if (/^H[1-6]$/.test(element.tagName))
      content.headings.push({
        level: Number(element.tagName[1]),
        text: (element.textContent || "").replace(/\\s+/g, " "),
      });
    if (element.tagName === "A" && element.hasAttribute("href"))
      content.links.push(element.getAttribute("href") || "");
    if (element.tagName === "IMG")
      content.image_alts.push(element.hasAttribute("alt") ? element.getAttribute("alt") : null);
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === 3) content.text.push(child.data.replace(/\\s+/g, " "));
      else if (child.nodeType === 1) read(child);
    }
    if (block) content.text.push("\\n");
  };
  if (document.body) read(document.body);
  return {
    title: document.title || "",
    description: attribute("meta[name='description']", "content"),
    robots: attribute("meta[name='robots']", "content"),
    ...content,
    text: content.text.join(" "),
    json_ld: Array.from(document.querySelectorAll("script[type='application/ld+json']")).map(
      (script) => script.textContent || "",
    ),
  };
}`;

export const ROUTE_CONTENT_EXPRESSION = `(${ROUTE_CONTENT_FUNCTION})()`;

const collapsed = (text: string): string => text.replace(/\s+/g, " ").trim();

const COPYRIGHT_MARK = /©|\(c\)|\bcopyright\b/i;

/**
 * `text` on one line, without the year of the build where a line with a copyright mark shows it:
 * "© 2026 Acme", "© 2019-2026", "COPYRIGHT ACME 2026". Every other year is the site's own words.
 */
const withoutBuildYear = (text: string, buildYear: number): string =>
  collapsed(
    text
      .split("\n")
      .map((line) =>
        COPYRIGHT_MARK.test(line)
          ? line.replace(new RegExp(`(?<!\\d)${buildYear}(?!\\d)`, "g"), "")
          : line,
      )
      .join(" "),
  );

/** `/_astro/name.<hash>.ext` without the hash the build puts in it. */
const withoutBuildHash = (text: string): string =>
  text.replace(/(\/_astro\/[^\s"'?#]+?)\.[\w-]+(?=\.[a-z0-9]+(?:["'?#\s]|$))/gi, "$1");

/** Key order and white space do not matter; `dateModified` says when, not what. */
function structuredData(block: string): string {
  try {
    const value: unknown = JSON.parse(block, (key, child) =>
      key === "dateModified" ? undefined : child,
    );
    return withoutBuildHash(canonicalJson(value));
  } catch {
    // structured_data_parses fails the route; the text still tells two pages apart.
    return collapsed(block);
  }
}

const digestOf = (value: unknown): string =>
  createHash("sha256").update(canonicalJson(value)).digest("hex");

/**
 * The digest of a page as one viewport shows it. `buildYear` is the year the site was built in, as
 * the build itself writes it.
 */
export function contentDigest(content: RouteContent, buildYear: number): string {
  return digestOf({
    schema: ROUTE_CONTENT_DIGEST_SCHEMA,
    title: collapsed(content.title),
    description: collapsed(content.description),
    robots: collapsed(content.robots).toLowerCase(),
    headings: content.headings.map(({ level, text }) => ({
      level,
      text: withoutBuildYear(text, buildYear),
    })),
    text: withoutBuildYear(content.text, buildYear),
    links: content.links.map((href) => withoutBuildHash(href.trim())),
    image_alts: content.image_alts.map((alt) => (alt === null ? null : collapsed(alt))),
    json_ld: content.json_ld.map(structuredData),
  });
}

/** The parts of a rendered-site report the digests come from. */
interface RenderedDigests {
  viewports: ReadonlyArray<{ name: string }>;
  routes: ReadonlyArray<{ route: string; viewport: string; content_digest?: string }>;
}

/**
 * One digest per page over what it shows at every viewport, so a change only a phone shows counts.
 * Throws, naming the page, when a render has no digest: a part is never passed off as the whole.
 */
export function routeContentDigests(
  report: RenderedDigests,
): Array<{ path: string; content_digest: string }> {
  const pages = new Map<string, Record<string, string>>();
  for (const render of report.routes) {
    if (!render.content_digest)
      throw new Error(`${render.route} has no content digest at ${render.viewport}`);
    const page = pages.get(render.route) ?? {};
    page[render.viewport] = render.content_digest;
    pages.set(render.route, page);
  }
  return [...pages].map(([path, renders]) => {
    for (const { name } of report.viewports)
      if (!renders[name]) throw new Error(`${path} was not rendered at ${name}`);
    return { path, content_digest: digestOf({ schema: ROUTE_CONTENT_DIGEST_SCHEMA, renders }) };
  });
}
