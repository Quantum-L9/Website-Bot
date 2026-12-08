// L9_META: layer=generated_site, role=site_configuration, status=generated (SCE-GDR-02 L3).
// biome-ignore-all format: compiler output (SCE-GDR-02); its bytes are pinned by digest
// The shell's verified configuration, read only from the pinned DomainSpec.
import { spec } from "../data/site";

/**
 * The DomainSpec accepts an HTTPS URL or a bare host name (validateDomainSpec). The shell needs an
 * absolute origin for canonicals, structured data, robots and the sitemap: a bare host becomes
 * https://<host>, and any trailing slash is dropped. An unparseable value is an error, not a default.
 */
export function normalizeSiteUrl(value: string | undefined): string {
  const raw = (value ?? "").trim();
  if (raw === "") return "";
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  const url = new URL(candidate);
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new Error(`site_url ${raw} is not an http(s) URL`);
  url.hash = "";
  url.search = "";
  return url.href.endsWith("/") ? url.href.slice(0, -1) : url.href;
}

/** The served path of a route: the static build writes /<slug>/index.html, so it ends in a slash. */
export function canonicalPath(slug: string): string {
  const trimmed = slug.trim();
  if (trimmed === "" || trimmed === "/") return "/";
  const lead = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return lead.endsWith("/") ? lead : `${lead}/`;
}

export const siteConfig = {
  businessName: spec.business_name,
  siteUrl: normalizeSiteUrl(spec.seo_contract?.site_url),
  contactRoute: spec.seo_contract?.contact_route ?? "",
  contactEmail: spec.seo_contract?.contact_email ?? "",
  phone: spec.seo_contract?.phone ?? "",
  primaryAction: spec.conversion_authority?.primary_action ?? "",
} as const;

/** The absolute canonical URL of a route, or undefined when the DomainSpec declares no site URL. */
export function canonicalUrl(slug: string): string | undefined {
  return siteConfig.siteUrl ? `${siteConfig.siteUrl}${canonicalPath(slug)}` : undefined;
}

/** The routes the DomainSpec declares indexable (every route not marked noindex). */
export function indexableRoutes(): typeof spec.routes {
  return spec.routes.filter((route) => route.noindex !== true);
}
