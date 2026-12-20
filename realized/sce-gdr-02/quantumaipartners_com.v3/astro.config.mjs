// L9_META: layer=generated_site, role=astro_configuration, status=generated (SCE-GDR-02 L3)
import { defineConfig } from "astro/config";

// The DomainSpec accepts a bare host name; Astro's `site` must be an absolute URL.
const siteUrl = "https://www.quantumaipartners.com";
const site = siteUrl && !/^[a-z][a-z0-9+.-]*:/i.test(siteUrl) ? `https://${siteUrl}` : siteUrl;

// The trusted shell's Content-Security-Policy admits no inline script or style (ADR-0023), so no
// processed script or stylesheet is ever inlined, whatever its size: each is a file under /_astro/.
export default defineConfig({
  site: site || undefined,
  output: "static",
  build: { inlineStylesheets: "never" },
  vite: { build: { assetsInlineLimit: 0 } },
});
