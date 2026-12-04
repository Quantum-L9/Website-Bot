// L9_META: layer=intelligence, role=research_authority, status=active, version=1.0.0
//
// Campaign 10 F-003 / F-006. SEO-Bot owns research-query derivation; Website-Bot
// forwards only client authority the operator already put in the DomainSpec.
// Nothing here derives a search query, assigns search intent, reads a route
// title or navigation label, or invents a domain alias.

import type { VerifiedBusinessFact } from "@quantum-l9/bot-interop";
import type { DomainSpec, ValuePropositionContract } from "../pipeline/BuildContext.js";
import { verifiedBusinessFactsFromSpec } from "./verified-business-facts.js";

/** Client authority SEO-Bot needs to derive research queries itself. */
export interface ResearchAuthority {
  business_name: string;
  vertical: string;
  geography: { states: string[]; primary_state: string };
  business_facts: VerifiedBusinessFact[];
  /** target_customer is the audience; problem/outcome/mechanism/differentiators are the offers. */
  value_proposition?: ValuePropositionContract;
  /** Route purposes only. Titles and navigation labels are never research input. */
  routes: Array<{ slug: string; purpose: string }>;
}

export function researchAuthorityFromSpec(spec: DomainSpec): ResearchAuthority {
  const routes = spec.routes.flatMap((route) => {
    const purpose = route.purpose?.trim();
    return purpose ? [{ slug: route.slug, purpose }] : [];
  });
  return {
    business_name: spec.business_name,
    vertical: spec.vertical,
    geography: {
      states: [...spec.geography.states],
      primary_state: spec.geography.primary_state,
    },
    business_facts: verifiedBusinessFactsFromSpec(spec),
    ...(spec.value_proposition ? { value_proposition: spec.value_proposition } : {}),
    routes,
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
