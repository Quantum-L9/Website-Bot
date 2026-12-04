// L9_META: layer=discoverability, role=static_html_extraction, status=active, version=1.0.0
//
// What a crawler sees with no script executed: the delivered HTML only.
// Script, style and template bodies are not content; noscript is.

export interface PageExtraction {
  canonicals: string[];
  metaRobots: string[];
  h1: string;
  bodyText: string;
  hrefs: string[];
  hasPasswordField: boolean;
  jsonLd: string[];
}

type Attributes = Record<string, string>;

const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function parseAttributes(source: string): Attributes {
  const attributes: Attributes = {};
  for (const match of source.matchAll(ATTRIBUTE)) {
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return attributes;
}

function tags(html: string, name: string): Attributes[] {
  const pattern = new RegExp(`<${name}\\b([^>]*)>`, "gi");
  return [...html.matchAll(pattern)].map((match) => parseAttributes(match[1]));
}

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

function decodeText(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_entity, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/g, (entity) => ENTITIES[entity] ?? entity);
}

function textOf(fragment: string): string {
  return decodeText(fragment.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function withoutElement(html: string, name: string): string {
  return html.replace(new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?</${name}\\s*>`, "gi"), " ");
}

function withoutNonContent(html: string): string {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, " ");
  return ["script", "style", "template"].reduce(withoutElement, noComments);
}

function jsonLdBlocks(html: string): string[] {
  const pattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  return [...html.matchAll(pattern)]
    .filter(
      (match) => (parseAttributes(match[1]).type ?? "").toLowerCase() === "application/ld+json",
    )
    .map((match) => match[2]);
}

function bodyOf(html: string): string {
  const open = /<body\b[^>]*>/i.exec(html);
  if (!open) return html;
  const start = open.index + open[0].length;
  const end = html.search(/<\/body\s*>/i);
  return html.slice(start, end > start ? end : undefined);
}

function relTokens(attributes: Attributes): string[] {
  return (attributes.rel ?? "").toLowerCase().split(/\s+/).filter(Boolean);
}

export function extractPage(html: string): PageExtraction {
  const content = withoutNonContent(html);
  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i.exec(content);
  return {
    canonicals: tags(content, "link")
      .filter((attributes) => relTokens(attributes).includes("canonical"))
      .map((attributes) => attributes.href ?? ""),
    metaRobots: tags(content, "meta")
      .filter((attributes) =>
        ["robots", "googlebot"].includes((attributes.name ?? "").toLowerCase()),
      )
      .map((attributes) => (attributes.content ?? "").toLowerCase()),
    h1: h1Match ? textOf(h1Match[1]) : "",
    bodyText: textOf(bodyOf(content)),
    hrefs: tags(content, "a")
      .map((attributes) => attributes.href)
      .filter((href): href is string => typeof href === "string" && href.length > 0),
    hasPasswordField: tags(content, "input").some(
      (attributes) => (attributes.type ?? "").toLowerCase() === "password",
    ),
    jsonLd: jsonLdBlocks(html),
  };
}

/** Whether a robots directive list (meta content or X-Robots-Tag value) forbids indexing. */
export function directiveNoindex(value: string): boolean {
  return value
    .toLowerCase()
    .split(/[,\s]+/)
    .some((token) => token === "noindex" || token === "none");
}
