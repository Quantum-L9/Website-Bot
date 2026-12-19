// L9_META: layer=generated_site, role=trusted_shell_robots, status=generated (SCE-GDR-02 L3).
// biome-ignore-all format: compiler output (SCE-GDR-02); its bytes are pinned by digest
// robots.txt, owned by the trusted shell: allow crawling and name the sitemap index at the
// normalized site URL (a bare-host site_url becomes https://<host>).
import { siteConfig } from "../lib/siteConfig";

export function GET(): Response {
  const lines = ["User-agent: *", "Allow: /"];
  if (siteConfig.siteUrl) lines.push("", `Sitemap: ${siteConfig.siteUrl}/sitemap-index.xml`);
  return new Response(`${lines.join("\n")}\n`, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
