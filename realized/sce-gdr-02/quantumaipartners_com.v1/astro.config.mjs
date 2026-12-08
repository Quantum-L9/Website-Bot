// L9_META: layer=generated_site, role=astro_configuration, status=generated (SCE-GDR-02 L3)
import sitemap from "@astrojs/sitemap";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://www.quantumaipartners.com",
  output: "static",
  integrations: [sitemap()],
});
