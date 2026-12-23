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
 * and not from innerText, which follows style (text-transform) and line breaks.
 */
const ROUTE_CONTENT_FUNCTION = `() => {
  const attribute = (selector, name) => {
    const element = document.querySelector(selector);
    return element ? element.getAttribute(name) || "" : "";
  };
  const skipped = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);
  const content = { headings: [], text: [], links: [], image_alts: [] };
  const read = (element) => {
    if (skipped.has(element.tagName) || getComputedStyle(element).display === "none") return;
    if (/^H[1-6]$/.test(element.tagName))
      content.headings.push({
        level: Number(element.tagName[1]),
        text: element.textContent || "",
      });
    if (element.tagName === "A" && element.hasAttribute("href"))
      content.links.push(element.getAttribute("href") || "");
    if (element.tagName === "IMG")
      content.image_alts.push(element.hasAttribute("alt") ? element.getAttribute("alt") : null);
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === 3) content.text.push(child.data);
      else if (child.nodeType === 1) read(child);
    }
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

const YEAR = String.raw`(?:19|20)\d\d`;
/**
 * The last year of a copyright line is the year of the build: "© 2026", "© 2019-2026",
 * "© Acme, Inc. 2026", "Copyright 2026 Acme", "(c) 2026 Acme". Only that year is left out. A name
 * may stand between the sign and the year, but no sentence may end there. "(c)" and "copyright" are
 * also ordinary text, so there the year follows at once and a name, or nothing, follows the year.
 */
const COPYRIGHT_SIGN = new RegExp(
  `(©(?:[^\\d.!?©]|\\.(?! \\D)){0,60}(?:${YEAR} ?[-–—] ?)?)${YEAR}(?!\\d)`,
  "g",
);
const COPYRIGHT_WORD = new RegExp(
  `((?:\\b[Cc]opyright |\\([Cc]\\) ?)(?:${YEAR} ?[-–—] ?)?)${YEAR}(?!\\d)(?=\\W*(?:$|\\p{Lu}|all rights))`,
  "gu",
);
const withoutCopyrightYear = (text: string): string =>
  collapsed(text.replace(COPYRIGHT_SIGN, "$1").replace(COPYRIGHT_WORD, "$1"));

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

/** The digest of a page as one viewport shows it. */
export function contentDigest(content: RouteContent): string {
  return digestOf({
    schema: ROUTE_CONTENT_DIGEST_SCHEMA,
    title: collapsed(content.title),
    description: collapsed(content.description),
    robots: collapsed(content.robots).toLowerCase(),
    headings: content.headings.map(({ level, text }) => ({
      level,
      text: withoutCopyrightYear(collapsed(text)),
    })),
    text: withoutCopyrightYear(collapsed(content.text)),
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
