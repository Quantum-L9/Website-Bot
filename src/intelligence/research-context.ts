// L9_META: layer=intelligence, role=research_context, status=active, version=2.0.0
//
// Campaign 10 F-003 / F-006. SEO-Bot owns research-query derivation; Website-Bot
// forwards only client authority the operator already put in the DomainSpec,
// as the competitive-landscape request's `research_context`
// (`l9.research-context/v1`, bot-interop 1.8.0 CompetitiveLandscapeResearchContext,
// CTO interface decision 2026-12-04). Nothing here derives a search query,
// assigns search intent, infers a service-area model, or invents a domain alias.

import type { DomainSpec } from "../pipeline/BuildContext.js";
import { verifiedBusinessFactsFromSpec } from "./verified-business-facts.js";

export const RESEARCH_CONTEXT_SCHEMA = "l9.research-context/v1" as const;
export const SERVICE_AREA_MODELS = ["local", "regional", "national", "remote_first"] as const;
export type ServiceAreaModel = (typeof SERVICE_AREA_MODELS)[number];

/** Bounds of l9.research-context/v1. */
export const RESEARCH_CONTEXT_LIMITS = {
  offers: { min: 1, max: 20 },
  audience: { max: 10 },
  business_facts: { max: 50 },
} as const;

/**
 * Internal mirror of bot-interop 1.8.0 `CompetitiveLandscapeResearchContext`.
 * Replaced by the package type once the 1.8.0 source is copied in.
 */
export interface ResearchContext {
  schema: typeof RESEARCH_CONTEXT_SCHEMA;
  offers: string[];
  audience: string[];
  business_facts: Array<{ key: string; value: string }>;
  /** `label` is sent only so SEO-Bot can reject nav-label seeds; it is never a seed. */
  routes: Array<{ route_id: string; purpose: string; label?: string }>;
  service_area_model?: ServiceAreaModel;
}

function stringList(value: unknown): string[] {
  let items: unknown[] = [];
  if (Array.isArray(value)) items = value;
  else if (value !== undefined) items = [value];
  return items
    .filter((item): item is string | number | boolean =>
      ["string", "number", "boolean"].includes(typeof item),
    )
    .map((item) => String(item).trim())
    .filter((item) => item.length > 0);
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function factValue(value: unknown): string | undefined {
  const list = stringList(value);
  return list.length > 0 ? list.join("; ") : undefined;
}

/**
 * The research context, mapped from DomainSpec authority only:
 * - offers: `business_facts.service_lines`;
 * - audience: `business_facts.decision_makers` and `value_proposition.target_customer`;
 * - business_facts: the verified facts, as key/value strings;
 * - routes: each route that states a purpose (`route_id` is the slug, `label` the title);
 * - service_area_model: `business_facts.service_area_model` when it is a valid value,
 *   never inferred from the niche or vertical.
 *
 * Returns undefined when the spec declares no offer (l9.research-context/v1
 * requires at least one); nothing is invented to fill it.
 */
export function researchContextFromSpec(spec: DomainSpec): ResearchContext | undefined {
  const facts = spec.business_facts ?? {};
  const offers = unique(stringList(facts.service_lines)).slice(
    0,
    RESEARCH_CONTEXT_LIMITS.offers.max,
  );
  if (offers.length < RESEARCH_CONTEXT_LIMITS.offers.min) return undefined;
  const audience = unique([
    ...stringList(facts.decision_makers),
    ...stringList(spec.value_proposition?.target_customer),
  ]).slice(0, RESEARCH_CONTEXT_LIMITS.audience.max);
  const businessFacts = verifiedBusinessFactsFromSpec(spec)
    .filter((fact) => fact.verified)
    .flatMap((fact) => {
      const value = factValue(fact.value);
      return value === undefined ? [] : [{ key: fact.key, value }];
    })
    .slice(0, RESEARCH_CONTEXT_LIMITS.business_facts.max);
  const routes = spec.routes.flatMap((route) => {
    const purpose = route.purpose?.trim();
    if (!purpose) return [];
    const label = route.title.trim();
    return [{ route_id: route.slug, purpose, ...(label ? { label } : {}) }];
  });
  const declaredModel =
    typeof facts.service_area_model === "string" ? facts.service_area_model.trim() : "";
  const serviceAreaModel = (SERVICE_AREA_MODELS as readonly string[]).includes(declaredModel)
    ? (declaredModel as ServiceAreaModel)
    : undefined;
  return {
    schema: RESEARCH_CONTEXT_SCHEMA,
    offers,
    audience,
    business_facts: businessFacts,
    routes,
    ...(serviceAreaModel ? { service_area_model: serviceAreaModel } : {}),
  };
}

/** Operator-declared keywords only. An empty list is valid: SEO-Bot derives the rest. */
export function declaredSeedQueries(spec: DomainSpec): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const keyword of spec.seo_contract?.target_keywords ?? []) {
    const value = keyword.trim();
    if (!value || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    out.push(value);
  }
  return out;
}

/**
 * Lower-cased host of a URL or bare host, without scheme, credentials, port
 * or path. Returns undefined for anything that is not a plausible DNS host.
 */
export function normalizeHost(value: string | undefined): string | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let host: string;
  try {
    host = new URL(withScheme).hostname.toLowerCase();
  } catch {
    return undefined;
  }
  host = host.replace(/\.$/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return undefined;
  return host;
}

/** Same registrable host with a leading `www.` removed: a normalization, not an alias. */
export function withoutWww(host: string): string {
  return host.startsWith("www.") ? host.slice(4) : host;
}

/**
 * The client's own domains, from verified identity in the spec only:
 * `seo_contract.site_url` (the canonical origin) and `assets.sourceSite.url`
 * (the client's existing site). The spec has no alias field, so no alias is
 * produced. Each host is returned with and without a leading `www.`.
 */
export function operatorExclusionsFromSpec(spec: DomainSpec): string[] {
  const hosts = [spec.seo_contract?.site_url, spec.assets?.sourceSite?.url]
    .map(normalizeHost)
    .filter((host): host is string => host !== undefined);
  const out = new Set<string>();
  for (const host of hosts) {
    out.add(host);
    out.add(withoutWww(host));
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}

/** True when `domain` is one of `ownDomains` or a subdomain of one. */
export function isOwnDomain(domain: string, ownDomains: readonly string[]): boolean {
  const host = normalizeHost(domain);
  if (!host) return false;
  const bare = withoutWww(host);
  return ownDomains.some((own) => {
    const ownBare = withoutWww(own);
    return bare === ownBare || bare.endsWith(`.${ownBare}`);
  });
}
