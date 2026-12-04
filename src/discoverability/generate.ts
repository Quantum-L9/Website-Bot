// L9_META: layer=discoverability, role=generator, status=active, version=1.0.0
//
// The publishing layer's own discoverability artifacts, derived only from the
// site spec, byte-for-byte deterministic: robots.txt and the sitemap's page set.
// Generated creative code never writes these.

import { canonicalUrl, type DiscoverabilitySiteSpec, indexablePages } from "./site-spec.js";

/** The sitemap file the factory's Astro build emits (`@astrojs/sitemap`). */
export const FACTORY_SITEMAP_PATH = "/sitemap-index.xml";

/**
 * robots.txt: every crawler may fetch everything, a crawler is blocked only
 * when the site spec declares it, and the absolute sitemap URL is named.
 */
export function renderRobotsTxt(
  spec: DiscoverabilitySiteSpec,
  sitemapPath: string = FACTORY_SITEMAP_PATH,
): string {
  const lines = ["User-agent: *", "Allow: /", ""];
  for (const token of [...(spec.blocked_crawlers ?? [])].sort((a, b) => a.localeCompare(b))) {
    lines.push(`User-agent: ${token}`, "Disallow: /", "");
  }
  lines.push(`Sitemap: ${canonicalUrl(spec, sitemapPath)}`);
  return `${lines.join("\n")}\n`;
}

/** The absolute URLs the sitemap must list: exactly the declared indexable pages. */
export function sitemapUrls(spec: DiscoverabilitySiteSpec): string[] {
  return indexablePages(spec).map((page) => canonicalUrl(spec, page.path));
}

/** A sitemaps.org urlset listing exactly the declared indexable pages. */
export function renderSitemapXml(spec: DiscoverabilitySiteSpec): string {
  const entries = sitemapUrls(spec).map(
    (url) => `  <url><loc>${url.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</loc></url>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</urlset>\n`;
}

/**
 * The `@astrojs/sitemap` integration call for a factory site: its `filter`
 * keeps exactly the declared indexable canonical URLs, so a noindex or
 * undeclared page never reaches the sitemap.
 */
export function astroSitemapIntegrationSource(spec: DiscoverabilitySiteSpec): string {
  return `sitemap({ filter: (page) => ${jsLiteral(sitemapUrls(spec))}.includes(page) })`;
}

const UNSAFE_IN_SOURCE: Record<string, string> = {
  "<": String.raw`\u003c`,
  ">": String.raw`\u003e`,
  "\u2028": String.raw`\u2028`,
  "\u2029": String.raw`\u2029`,
};

/** A JSON value as a JavaScript literal that cannot close a tag or a line in generated source. */
function jsLiteral(value: unknown): string {
  return [...JSON.stringify(value)].map((char) => UNSAFE_IN_SOURCE[char] ?? char).join("");
}
