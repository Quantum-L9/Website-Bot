// L9_META: layer=service, role=primary_navigation, status=active, version=1.0.0
//
// The primary navigation is a presentation decision owned by Website-Bot. The
// contract compiler and SiteAssemblerStage must see exactly the same labels, so
// both call this resolver rather than rebuilding the rule.

import type { SourceSiteManifest } from "../../pipeline/evidence/SourceSiteManifest.js";
import { normalizeRouteSlug } from "../../validation/validate-generated-site.js";
import { isTopNavHref, topNavFromSource } from "./sourceCopy.js";

export interface PrimaryNavigationItem {
  href: string;
  label: string;
}

export interface PrimaryNavigationRoute {
  slug: string;
  title: string;
  noindex?: boolean;
}

/**
 * The labels the header navigation will render: a crawled source's primary
 * navigation when it has one, otherwise every non-noindex top-level spec
 * route, in spec order. Both paths preserve the resolver's existing limits.
 */
export function primaryNavigationFor(input: {
  routes: readonly PrimaryNavigationRoute[];
  sourceSiteManifest?: SourceSiteManifest;
}): PrimaryNavigationItem[] {
  const fromSource = topNavFromSource(input.sourceSiteManifest);
  if (fromSource.length > 0) return fromSource;
  return input.routes
    .filter((route) => !route.noindex && isTopNavHref(route.slug))
    .map((route) => ({ href: normalizeRouteSlug(route.slug), label: route.title }));
}
