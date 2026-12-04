// L9_META: layer=discoverability, role=sitemap_parser, status=active, version=1.0.0
//
// sitemaps.org protocol: a document is a <urlset> of <url><loc> entries or a
// <sitemapindex> of <sitemap><loc> entries. Anything else is not a sitemap.

export type ParsedSitemap =
  | { kind: "urlset"; locs: string[] }
  | { kind: "sitemapindex"; locs: string[] }
  | { kind: "invalid"; locs: [] };

const XML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
};

function decodeXml(value: string): string {
  return value.replace(/&(?:amp|lt|gt|quot|apos);/g, (entity) => XML_ENTITIES[entity] ?? entity);
}

function locs(xml: string): string[] {
  return [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => decodeXml(match[1].trim()));
}

export function parseSitemap(xml: string): ParsedSitemap {
  if (/<urlset[\s>]/.test(xml) && /<\/urlset>/.test(xml))
    return { kind: "urlset", locs: locs(xml) };
  if (/<sitemapindex[\s>]/.test(xml) && /<\/sitemapindex>/.test(xml))
    return { kind: "sitemapindex", locs: locs(xml) };
  return { kind: "invalid", locs: [] };
}
