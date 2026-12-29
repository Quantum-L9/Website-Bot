// L9_META: layer=realization, role=business_entities, status=active, version=1.0.0
//
// Who the business is, as JSON-LD: the one owner both schema stages use. Every value is a fact the
// operator declared, and the geography is read through clientGeographyFromSpec, never from the raw
// fields. The rules:
//
// - The business is an Organization, one node with one @id. The shell renders it on every page.
// - A LocalBusiness is "a particular physical business or branch" (schema.org), so there is one per
//   declared office and none without one. The state a client works from, the city it calls its market
//   and the areas it serves are not offices.
// - An office is described only on a page whose own copy names its city and state. One that no page
//   shows is not published: the operator declared it, not that it is public. No street, postal code,
//   coordinates or opening hours: no field declares them.
// - An office is what its page is `about`. The site's identity stays the Organization's alone, the
//   same on every page, as the discoverability contract requires (checkConsistency).
// - A remote-first or national business has no local listing, wherever its desk is.
// - Where a business works is the Service's `areaServed`: a state, a place or the country.

import { type ClientGeographyV1, type DeclaredCity, US_STATE_NAMES } from "@quantum-l9/bot-interop";
import { clientGeographyFromSpec } from "../intelligence/client-geography.js";
import type { BuildContext } from "../pipeline/BuildContext.js";
import { normalizeRouteSlug, normalizeSiteUrl } from "../validation/validate-generated-site.js";

type DomainSpec = BuildContext["domainSpec"];
type ContentRoute = NonNullable<
  BuildContext["structuredContentPackage"]
>["payload"]["routes"][number];

const CONTEXT = { "@context": "https://schema.org" } as const;

/** The one Organization node of a site, declared by the shell layout; other documents point at it. */
export const organizationId = (siteUrl: string): string => `${siteUrl}/#organization`;

/** The site's address as every document writes it, or "" when the spec declares none. */
export function declaredSiteUrl(spec: DomainSpec): string {
  const declared = spec.seo_contract?.site_url;
  return typeof declared === "string" && declared.trim() ? normalizeSiteUrl(declared) : "";
}

/**
 * The trades whose schema.org type says exactly what the declared vertical or type does. Anything
 * else is a plain LocalBusiness: a near match would claim a trade nobody declared.
 */
const TRADES: Readonly<Record<string, string>> = {
  plumbing: "Plumber",
  plumber: "Plumber",
  roofing: "RoofingContractor",
  roofing_contractor: "RoofingContractor",
  residential_roofing: "RoofingContractor",
  electrical: "Electrician",
  electrician: "Electrician",
  hvac: "HVACBusiness",
};
const LOCAL_TYPES = new Set(["LocalBusiness", ...Object.values(TRADES)]);

/** The types the operator allows this site to claim (`seo_contract.schema_rules`), if listed. */
function allowedTypes(spec: DomainSpec): string[] | undefined {
  const { schema_rules: rules } = (spec.seo_contract ?? {}) as { schema_rules?: unknown };
  return Array.isArray(rules)
    ? rules.filter((rule): rule is string => typeof rule === "string")
    : undefined;
}

/** `LocalBusiness`, with its trade beside it when declared; undefined when the operator rules it out. */
function localTypes(spec: DomainSpec): string | string[] | undefined {
  const allowed = allowedTypes(spec);
  if (allowed && !allowed.some((type) => LOCAL_TYPES.has(type))) return undefined;
  const vertical = spec.vertical
    .trim()
    .toLowerCase()
    .replaceAll(/[\s-]+/g, "_");
  const trade =
    allowed?.find((type) => type !== "LocalBusiness" && LOCAL_TYPES.has(type)) ??
    (Object.hasOwn(TRADES, vertical) ? TRADES[vertical] : undefined);
  return trade ? ["LocalBusiness", trade] : "LocalBusiness";
}

const phoneOf = (spec: DomainSpec): string => {
  const phone = spec.seo_contract?.phone;
  return typeof phone === "string" ? phone.trim() : "";
};

/**
 * The words a page shows from its content. Eyebrows and quotes are left out: the shell does not
 * render them (M5-MIG-G04), so a place named only there is on no page.
 */
function shownText(route: ContentRoute): string {
  const sections = route.sections.flatMap((section) => [
    section.heading,
    section.subheading,
    ...section.blocks.flatMap((block) => {
      if (block.kind === "quote") return [];
      return "items" in block ? block.items : [block.text];
    }),
  ]);
  const faqs = route.faqs.flatMap((faq) => [faq.question, faq.answer]);
  return [...sections, ...faqs].filter(Boolean).join("\n");
}

const escaped = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether the text names this city in this state: "Nashville, TN" or "Nashville, Tennessee". */
function names(text: string, { city, state }: DeclaredCity): boolean {
  const place = `${escaped(city)},?\\s+(?:${state}|${escaped(US_STATE_NAMES[state] ?? state)})`;
  return new RegExp(`(?<![\\p{L}\\p{N}])${place}(?![\\p{L}\\p{N}])`, "u").test(text);
}

const officeId = (siteUrl: string, { city, state }: DeclaredCity): string =>
  `${siteUrl}/#location-${`${city}-${state}`
    .normalize("NFKD")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "")}`;

function officeNode(
  spec: DomainSpec,
  siteUrl: string,
  type: string | string[],
  office: DeclaredCity,
): object {
  const phone = phoneOf(spec);
  return {
    "@type": type,
    "@id": officeId(siteUrl, office),
    name: spec.business_name,
    url: siteUrl,
    ...(phone ? { telephone: phone } : {}),
    address: {
      "@type": "PostalAddress",
      addressLocality: office.city,
      addressRegion: office.state,
      // A declared city's state is a US state code (DeclaredCity): the country is known, not assumed.
      addressCountry: "US",
    },
    parentOrganization: { "@id": organizationId(siteUrl) },
  };
}

/**
 * The offices each page names, as what the page is about, keyed `WebPage:<route>`. A page the content opts out of
 * (`local_business: false`) gets none, and so does a build whose accepted copy is not at hand: what
 * a page shows is then unknown.
 */
export function localBusinessDocuments(
  spec: DomainSpec,
  content: readonly ContentRoute[] | undefined,
): [string, object][] {
  const siteUrl = declaredSiteUrl(spec);
  const { geography } = clientGeographyFromSpec(spec);
  const { service_area_model: model, physical_locations: offices } = geography;
  // Nothing to look for: most clients declare no office.
  if (offices.length === 0) return [];
  const type = localTypes(spec);
  if (!siteUrl || !type || model === "national" || model === "remote_first") return [];
  const declared = new Set(spec.routes.map((route) => normalizeRouteSlug(route.slug)));
  return (content ?? []).flatMap((route): [string, object][] => {
    if (route.schema_content_inputs?.local_business === false) return [];
    if (!declared.has(normalizeRouteSlug(route.path))) return [];
    const text = shownText(route);
    const shown = offices.filter((office) => names(text, office));
    if (shown.length === 0) return [];
    const path = normalizeRouteSlug(route.path);
    const url = `${siteUrl}${path === "/" ? "/" : `${path}/`}`;
    const about = shown.map((office) => officeNode(spec, siteUrl, type, office));
    const document = { ...CONTEXT, "@type": "WebPage", "@id": `${url}#webpage`, url, about };
    return [[`WebPage:${path}`, document]];
  });
}

/** Where the business works: its declared areas, else its states, else its country. */
function areaServed(geography: ClientGeographyV1): object[] {
  const states = geography.states_served.map((code) => ({
    "@type": "State",
    name: US_STATE_NAMES[code] ?? code,
  }));
  const places = geography.service_areas.map(({ name, state }) => ({
    "@type": "Place",
    name: state ? `${name}, ${state}` : name,
  }));
  if (places.length + states.length > 0) return [...places, ...states];
  return geography.countries.map((code) => ({ "@type": "Country", name: code }));
}

/** The Organization and WebSite the shell also renders. The placeholder scan reads these. */
export function siteIdentityDocuments(spec: DomainSpec): [string, object][] {
  const siteUrl = declaredSiteUrl(spec);
  const phone = phoneOf(spec);
  const site = { name: spec.business_name, url: siteUrl };
  return [
    [
      "Organization",
      {
        ...CONTEXT,
        "@type": "Organization",
        ...(siteUrl ? { "@id": organizationId(siteUrl) } : {}),
        ...site,
        ...(phone ? { telephone: phone } : {}),
      },
    ],
    ["WebSite", { ...CONTEXT, "@type": "WebSite", ...site }],
  ];
}

/** What the business sells, in the operator's words: its service lines, else its vertical. */
function offered(spec: DomainSpec): string[] {
  const lines: unknown = spec.business_facts?.service_lines;
  const declared = (Array.isArray(lines) ? lines : []).filter(
    (line): line is string => typeof line === "string" && line.trim() !== "",
  );
  return declared.length > 0 ? declared : [spec.vertical.replaceAll("_", " ")];
}

/** What the business offers and where, provided by the site's own Organization. */
export function serviceDocument(spec: DomainSpec): object {
  const services = offered(spec);
  const siteUrl = declaredSiteUrl(spec);
  const areas =
    spec.geography.publish_service_area === false
      ? []
      : areaServed(clientGeographyFromSpec(spec).geography);
  return {
    ...CONTEXT,
    "@type": "Service",
    name: `${spec.business_name} — ${services.join(", ")}`,
    provider: {
      "@type": "Organization",
      ...(siteUrl ? { "@id": organizationId(siteUrl) } : {}),
      name: spec.business_name,
    },
    serviceType: services.length === 1 ? services[0] : services,
    ...(areas.length > 0 ? { areaServed: areas } : {}),
  };
}
