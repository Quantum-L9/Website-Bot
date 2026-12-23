// L9_META: layer=realization, role=compiler_site_config, status=active, version=1.0.0
//
// Gap G-02 (seam-design.md section 2.1): downstream stages read ctx.siteConfig, which only the
// assembler used to set. For a compiler-realized site it describes what the compiler realized
// from this run: the delivered images (the same registry the compile request pinned), no static
// illustration (D-23 Q2), the lead form action the shell renders (leadCaptureDocument: only one
// this build verified, and only when a route carries the form), and the routes and identity the
// DomainSpec declares. JSON-LD is rendered by the templates themselves, so the
// assembler-only `schemas` placement list is empty here.
import type { BuildContext, SiteConfig } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { normalizeSiteUrl } from "../validation/validate-generated-site.js";
import { type DeliveredImage, siteImageRegistry } from "./deliveredImages.js";
import { leadCaptureDocument } from "./leadCapture.js";

export function compilerSiteConfig(ctx: BuildContext, images: DeliveredImage[]): SiteConfig {
  const spec = ctx.domainSpec;
  const rawSiteUrl = spec.seo_contract?.site_url ?? process.env.SITE_URL;
  if (typeof rawSiteUrl !== "string" || !rawSiteUrl.trim())
    throw new BuildError(
      "MISSING_INPUT",
      "seo_contract.site_url or SITE_URL is required for a compiler-realized site",
    );
  const lead = leadCaptureDocument(ctx);
  const routes = spec.routes
    .filter((route) => !route.noindex)
    .map((route) => ({ href: route.slug, title: route.title }));
  return {
    businessName: spec.business_name,
    siteUrl: normalizeSiteUrl(rawSiteUrl),
    vertical: spec.vertical,
    clientId: ctx.clientId,
    namespace: ctx.clientId,
    geography: {
      primaryState: spec.geography?.primary_state ?? "",
      states: [...(spec.geography?.states ?? [])],
    },
    nav: routes.map((route) => ({ href: route.href, label: route.title })),
    routes,
    schemas: { siteWide: [], perRoute: {} },
    designTokens: {},
    // The release receipt reads this as "the site renders a live form" (cta_rendered). It is the
    // same value the compile request carried, so an unverified action can never appear here.
    leadFormAction: lead.form_route ? (lead.form_action ?? "") : "",
    images: siteImageRegistry(images),
    illustrations: {},
  };
}
