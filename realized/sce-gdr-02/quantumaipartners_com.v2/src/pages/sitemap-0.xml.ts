// L9_META: layer=generated_site, role=trusted_shell_sitemap, status=generated (SCE-GDR-02 L3).
// biome-ignore-all format: compiler output (SCE-GDR-02); its bytes are pinned by digest
// The route sitemap the trusted shell owns: exactly the DomainSpec's indexable routes, each at its
// served, trailing-slash canonical URL. Nothing here comes from the presentation spec.
import { canonicalUrl, indexableRoutes } from "../lib/siteConfig";

const escapeXml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function GET(): Response {
  const urls = indexableRoutes()
    .map((route) => canonicalUrl(route.slug))
    .filter((url): url is string => typeof url === "string");
  if (urls.length === 0) throw new Error("no indexable route has a canonical URL; no sitemap can be written");
  const body =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map((url) => `  <url><loc>${escapeXml(url)}</loc></url>\n`).join("") +
    "</urlset>\n";
  return new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
