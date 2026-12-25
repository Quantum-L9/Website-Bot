// L9_META: layer=discoverability, role=site_spec, status=active, version=1.0.0
//
// What a site declares about its own discoverability: the production origin,
// its pages and their indexability, its identity facts. Factory builds derive
// it from the DomainSpec; any other publish path supplies it as JSON.

import type { DomainSpec } from "../pipeline/BuildContext.js";
import { normalizeSiteUrl } from "../validation/validate-generated-site.js";

export const SITE_SPEC_SCHEMA = "l9.discoverability-site-spec/v1";

export interface DiscoverabilityPage {
  /** Canonical path of the page, as served (for example `/contact/`). */
  path: string;
  indexable: boolean;
  /**
   * Private route or protected resource. Access protection, not indexing
   * policy: an anonymous request must never get 200, and noindex never
   * stands in for it. Public non-indexable pages are `indexable: false`
   * without `protected`.
   */
  protected?: boolean;
  /**
   * For a private page that ships in the built artifact: the mechanism that
   * enforces access at serve time (for example `vercel-password`). The built
   * directory cannot prove it, so its access check is NOT_RUN there and URL
   * mode is the proof.
   */
  access?: string;
}

export interface SiteFacts {
  name?: string;
  url?: string;
  email?: string;
  telephone?: string;
  sameAs?: string[];
}

export interface DiscoverabilitySiteSpec {
  schema: typeof SITE_SPEC_SCHEMA;
  origin: string;
  pages: DiscoverabilityPage[];
  organization: SiteFacts;
  website: SiteFacts;
  /** Crawler tokens the site explicitly declares blocked. Empty by default. */
  blocked_crawlers?: string[];
  /** Other hosts the site legitimately serves or redirects through (URL mode). */
  aliases?: string[];
}

function fail(message: string): never {
  throw new Error(`discoverability site spec: ${message}`);
}

function parseOrigin(value: unknown): string {
  if (typeof value !== "string") fail("origin must be a string");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    fail(`origin is not an absolute URL: ${value}`);
  }
  // A public production origin is served over HTTPS; http is never a valid origin.
  if (url.protocol !== "https:") fail(`origin must be https: ${value}`);
  if (url.origin !== value.replace(/\/$/, "")) fail(`origin must have no path: ${value}`);
  return url.origin;
}

function parsePage(value: unknown): DiscoverabilityPage {
  const page = value as Partial<DiscoverabilityPage> | null;
  if (typeof page?.path !== "string" || !page.path.startsWith("/"))
    fail("every page needs a path starting with /");
  if (typeof page.indexable !== "boolean") fail(`page ${page.path} needs indexable: boolean`);
  if (page.protected && page.indexable) fail(`protected page ${page.path} cannot be indexable`);
  if (
    page.access !== undefined &&
    (!page.protected || typeof page.access !== "string" || !page.access)
  )
    fail(`page ${page.path}: access names the mechanism of a protected page`);
  return {
    path: page.path,
    indexable: page.indexable,
    protected: page.protected === true,
    ...(page.access ? { access: page.access } : {}),
  };
}

/** Validates a parsed JSON site spec. Throws on any missing or malformed field. */
export function parseSiteSpec(value: unknown): DiscoverabilitySiteSpec {
  const spec = value as Partial<DiscoverabilitySiteSpec> | null;
  if (spec?.schema !== SITE_SPEC_SCHEMA) fail(`schema must be ${SITE_SPEC_SCHEMA}`);
  if (!Array.isArray(spec.pages) || spec.pages.length === 0) fail("pages must be non-empty");
  const pages = spec.pages.map(parsePage);
  const paths = new Set(pages.map((page) => page.path));
  if (paths.size !== pages.length) fail("page paths must be unique");
  return {
    schema: SITE_SPEC_SCHEMA,
    origin: parseOrigin(spec.origin),
    pages,
    organization: { ...spec.organization },
    website: { ...spec.website },
    blocked_crawlers: [...(spec.blocked_crawlers ?? [])],
    aliases: (spec.aliases ?? []).map(parseAlias),
  };
}

function parseAlias(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z0-9.-]+(:\d+)?$/i.test(value))
    fail(`alias must be a host name: ${String(value)}`);
  return value.toLowerCase();
}

/** Astro `directory` build format: a route `/contact` is served and canonical at `/contact/`. */
export function canonicalPathForRoute(slug: string): string {
  const trimmed = slug.trim();
  if (trimmed === "" || trimmed === "/") return "/";
  const withLead = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLead.endsWith("/") ? withLead : `${withLead}/`;
}

export function canonicalUrl(spec: Pick<DiscoverabilitySiteSpec, "origin">, path: string): string {
  return `${spec.origin}${path}`;
}

export function indexablePages(spec: DiscoverabilitySiteSpec): DiscoverabilityPage[] {
  return spec.pages.filter((page) => page.indexable);
}

/** The factory's site spec, from the same DomainSpec fields the schema authorities read. */
export function siteSpecFromDomainSpec(domainSpec: DomainSpec): DiscoverabilitySiteSpec {
  const seo = domainSpec.seo_contract ?? {};
  // The same source SiteAssemblerStage reads: the spec, then SITE_URL.
  const configured = seo.site_url ?? process.env.SITE_URL;
  const rawSiteUrl = typeof configured === "string" ? configured : "";
  if (!rawSiteUrl.trim()) fail("seo_contract.site_url or SITE_URL is required");
  const siteUrl = normalizeSiteUrl(rawSiteUrl);
  const origin = parseOrigin(new URL(siteUrl).origin);
  const phone = typeof seo.phone === "string" && seo.phone.trim() ? seo.phone : undefined;
  const email =
    typeof seo.contact_email === "string" && seo.contact_email.trim()
      ? seo.contact_email.trim()
      : undefined;
  const pages = domainSpec.routes.map((route) => ({
    path: canonicalPathForRoute(route.slug),
    indexable: route.noindex !== true,
    protected: false,
  }));
  return parseSiteSpec({
    schema: SITE_SPEC_SCHEMA,
    origin,
    pages,
    organization: {
      name: domainSpec.business_name,
      url: siteUrl,
      ...(phone ? { telephone: phone } : {}),
      ...(email ? { email } : {}),
    },
    website: { name: domainSpec.business_name, url: siteUrl },
    blocked_crawlers: [],
  });
}
