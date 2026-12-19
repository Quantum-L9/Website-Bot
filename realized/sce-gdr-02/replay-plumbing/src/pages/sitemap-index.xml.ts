// L9_META: layer=generated_site, role=trusted_shell_sitemap_index, status=generated (SCE-GDR-02 L3).
// biome-ignore-all format: compiler output (SCE-GDR-02); its bytes are pinned by digest
// The sitemap index the trusted shell owns: it names the one route sitemap. The static build writes
// it to dist/sitemap-index.xml. Nothing here comes from the presentation spec.
import { siteConfig } from "../lib/siteConfig";

export function GET(): Response {
  const body = siteConfig.siteUrl
    ? '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      `  <sitemap><loc>${siteConfig.siteUrl}/sitemap-0.xml</loc></sitemap>\n` +
      "</sitemapindex>\n"
    : "";
  if (!body) throw new Error("the DomainSpec declares no seo_contract.site_url; no sitemap can be written");
  return new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
