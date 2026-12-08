// L9_META: layer=generated_site, role=astro_configuration, status=generated (SCE-GDR-02 L3)
import { defineConfig } from "astro/config";

// The DomainSpec accepts a bare host name; Astro's `site` must be an absolute URL.
const siteUrl = "https://www.quantumaipartners.com";
const site = siteUrl && !/^[a-z][a-z0-9+.-]*:/i.test(siteUrl) ? `https://${siteUrl}` : siteUrl;

export default defineConfig({
  site: site || undefined,
  output: "static",
});
