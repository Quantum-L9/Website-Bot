// L9_META: layer=discoverability, role=sitemap_parser, status=active, version=1.1.0
//
// sitemaps.org protocol: a document is a <urlset> of <url><loc> entries or a
// <sitemapindex> of <sitemap><loc> entries, in the sitemaps.org namespace.
// The document must be well formed (every element closed, in order), and every
// entry must hold exactly one <loc>. Anything else is not a sitemap a crawler
// can consume. The scan is linear; there is no XML dependency.

export type ParsedSitemap =
  | { kind: "urlset"; locs: string[] }
  | { kind: "sitemapindex"; locs: string[] }
  | { kind: "invalid"; locs: []; reason: string };

const NAMESPACE = "http://www.sitemaps.org/schemas/sitemap/0.9"; // NOSONAR typescript:S5332 -- the sitemaps.org XML namespace identifier is fixed by the protocol; it is compared, never fetched
const ENTRY: Record<string, string> = { urlset: "url", sitemapindex: "sitemap" };

const XML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeXml(value: string): string {
  let result = "";
  let cursor = 0;
  let amp = value.indexOf("&");
  while (amp >= 0) {
    const semi = value.indexOf(";", amp);
    const decoded = semi > amp ? XML_ENTITIES[value.slice(amp + 1, semi)] : undefined;
    if (decoded !== undefined) {
      result += value.slice(cursor, amp) + decoded;
      cursor = semi + 1;
    }
    amp = value.indexOf("&", amp + 1);
  }
  return result + value.slice(cursor);
}

interface Walk {
  stack: string[];
  root?: string;
  rootNamespace?: string;
  locs: string[];
  entryLocs: number;
  text: string;
}

class Malformed extends Error {}

function tagName(inner: string): string {
  let end = 0;
  while (end < inner.length && !" \t\r\n/>".includes(inner[end])) end += 1;
  return inner.slice(0, end);
}

function namespaceOf(inner: string): string | undefined {
  const index = inner.indexOf("xmlns=");
  if (index < 0) return undefined;
  const quote = inner[index + 6];
  const end = inner.indexOf(quote, index + 7);
  return end < 0 ? undefined : inner.slice(index + 7, end);
}

function openElement(walk: Walk, inner: string): void {
  const name = tagName(inner);
  if (walk.stack.length === 0) {
    if (walk.root) throw new Malformed("more than one root element");
    walk.root = name;
    walk.rootNamespace = namespaceOf(inner);
  }
  const parent = walk.stack.at(-1);
  if (walk.root && parent === walk.root && name === ENTRY[walk.root]) walk.entryLocs = 0;
  if (name === "loc") walk.text = "";
  if (!inner.endsWith("/")) walk.stack.push(name);
  else if (walk.root && parent === walk.root && name === ENTRY[walk.root])
    throw new Malformed(`empty <${name}/> entry`);
}

function closeElement(walk: Walk, inner: string): void {
  const name = tagName(inner.slice(1));
  const open = walk.stack.pop();
  if (open !== name) throw new Malformed(`</${name}> closes <${open ?? "nothing"}>`);
  const entry = walk.root ? ENTRY[walk.root] : undefined;
  if (name === "loc" && walk.stack.at(-1) === entry && walk.stack.length === 2) {
    walk.locs.push(decodeXml(walk.text.trim()));
    walk.entryLocs += 1;
  }
  if (name === entry && walk.stack.length === 1 && walk.entryLocs !== 1)
    throw new Malformed(`<${entry}> holds ${walk.entryLocs} <loc> elements`);
}

function skipSpecial(xml: string, index: number): number | undefined {
  const markers: Array<[string, string]> = [
    ["<?", "?>"],
    ["<!--", "-->"],
    ["<![CDATA[", "]]>"],
  ];
  for (const [open, close] of markers) {
    if (!xml.startsWith(open, index)) continue;
    const end = xml.indexOf(close, index + open.length);
    if (end < 0) throw new Malformed(`unterminated ${open}`);
    return end + close.length;
  }
  return undefined;
}

function walkDocument(xml: string): Walk {
  const walk: Walk = { stack: [], locs: [], entryLocs: 0, text: "" };
  let cursor = 0;
  let open = xml.indexOf("<");
  while (open >= 0) {
    if (walk.stack.at(-1) === "loc") walk.text += xml.slice(cursor, open);
    const skipped = skipSpecial(xml, open);
    if (skipped === undefined) {
      const close = xml.indexOf(">", open);
      if (close < 0) throw new Malformed("unterminated tag");
      const inner = xml.slice(open + 1, close);
      if (inner.startsWith("/")) closeElement(walk, inner);
      else openElement(walk, inner);
      cursor = close + 1;
    } else cursor = skipped;
    open = xml.indexOf("<", cursor);
  }
  if (walk.stack.length) throw new Malformed(`<${walk.stack.at(-1)}> is never closed`);
  return walk;
}

export function parseSitemap(xml: string): ParsedSitemap {
  let walk: Walk;
  try {
    walk = walkDocument(xml);
  } catch (error) {
    return { kind: "invalid", locs: [], reason: (error as Error).message };
  }
  if (walk.root !== "urlset" && walk.root !== "sitemapindex")
    return { kind: "invalid", locs: [], reason: `root element is <${walk.root ?? "none"}>` };
  if (walk.rootNamespace !== NAMESPACE)
    return { kind: "invalid", locs: [], reason: `namespace is not ${NAMESPACE}` };
  return { kind: walk.root, locs: walk.locs };
}
