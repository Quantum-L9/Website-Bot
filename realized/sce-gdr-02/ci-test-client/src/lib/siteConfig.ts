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
  /** The document language: the DomainSpec's own, else English. */
  language: spec.language ?? "en",
  siteUrl: normalizeSiteUrl(spec.seo_contract?.site_url),
  contactRoute: spec.seo_contract?.contact_route ?? "",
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

/** Last path segments that name a legal page a visitor must be able to reach. */
const LEGAL_PAGE = /(^|-)(privacy|terms|cookies?|legal|accessibility|disclaimer)(-|$)/i;

/**
 * The routes the footer lists: every indexable route, and a noindex route that is a legal page. A
 * legal page can be kept out of search and still has to be reachable by a visitor. Any other noindex
 * route (a confirmation page, for example) is reached only by the step that leads to it, so no menu
 * lists it. The primary navigation lists indexableRoutes() alone.
 */
export function footerRoutes(): typeof spec.routes {
  return spec.routes.filter(
    (route) => route.noindex !== true || LEGAL_PAGE.test(route.slug.split("/").filter(Boolean).at(-1) ?? ""),
  );
}
