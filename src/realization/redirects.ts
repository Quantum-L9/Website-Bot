// L9_META: layer=realization, role=redirects_input, status=active, version=1.0.0
//
// A redesign replaces a live site, so an address the old site served and a search engine may have
// indexed must keep leading somewhere. This module owns that obligation:
//
//   proposal   every old address of the crawled source site (SourceSiteManifest) set against the new
//              route set: preserved, redirected, retired or unresolved, with a suggested target;
//   map        the operator's decision, committed as `website-bot.redirects/<client>` and pinned by
//              the compile request. A proposal is never a map: it has another schema and carries no
//              approval, so nothing suggested here ships until a person approves it;
//   rules      the map rendered as vercel.json `redirects`, all permanent (308);
//   coverage   a REDESIGN_IMPROVE build whose old addresses are not all accounted for is refused
//              before it compiles, naming them.
//
// A COPY build, and a build with no source site, has no old address to account for.
//
// Vercel facts the rules rest on (vercel.com/docs/project-configuration/vercel-json#redirects and
// #trailingslash, vercel.com/docs/routing/redirects/configuration-redirects, read 2026-12-23):
// `source` matches the path alone and, with trailingSlash unset, only that exact path, so each entry
// is written with and without its trailing slash; a query is matched with `has`; the visitor's own
// query is passed on to the destination; at most 2,048 rules; `source` and `destination` hold at most
// 4,096 characters; /.well-known cannot be redirected.
import type { BuildContext, DomainSpec } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import type { SourceSiteManifest } from "../pipeline/evidence/SourceSiteManifest.js";
import { normalizeRouteSlug, normalizeSiteUrl } from "../validation/validate-generated-site.js";

export const REDIRECTS_SCHEMA = "website-bot.redirects/v1";
export const REDIRECT_PROPOSAL_SCHEMA = "website-bot.redirect-proposal/v1";
export const REDIRECTS_REF_PREFIX = "website-bot.redirects/";
/** The evidence-store file the proposal is written to. */
export const REDIRECT_PROPOSAL_FILE = "redirect-proposal.json";
export const MAX_REDIRECT_RULES = 2_048;
export const MAX_REDIRECT_LENGTH = 4_096;
/** SourceCrawler's own limits when the spec sets none (src/ingestion/SourceCrawler.ts DEFAULTS). */
export const CRAWL_LIMITS = { maxPages: 40, maxDepth: 2 } as const;

export interface VercelRedirect {
  source: string;
  has?: Array<{ type: "query"; key: string; value: { eq: string } }>;
  destination: string;
  permanent: true;
}

export interface RedirectsDocument {
  schema: typeof REDIRECTS_SCHEMA;
  client_id: string;
  /** Who approved this map and when. Null only while the map decides nothing. */
  approval: { approved_by: string; approved_at: string } | null;
  /** An old address (path, and query when the old page was told apart by it) and its new route. */
  redirects: Array<{ source: string; destination: string }>;
  /** An old address that deliberately leads nowhere any more, and why. */
  retired: Array<{ source: string; reason: string }>;
  /**
   * Set only when the old site is on another host than the new one. This project cannot serve that
   * host's addresses, so the operator states here where its redirects live.
   */
  old_host?: { host: string; handled_by: string };
  /** `redirects` as vercel.json rules: written by scripts/redirect-map.ts, never by hand. */
  vercel_redirects: VercelRedirect[];
}

type Routes = ReadonlyArray<Pick<DomainSpec["routes"][number], "slug" | "title" | "noindex">>;

/** A map that decides nothing: what a client with no old site carries. */
export function emptyRedirects(clientId: string): RedirectsDocument {
  return {
    schema: REDIRECTS_SCHEMA,
    client_id: clientId,
    approval: null,
    redirects: [],
    retired: [],
    vercel_redirects: [],
  };
}

/* ------------------------------------------------------------------ */
/* Addresses                                                           */
/* ------------------------------------------------------------------ */

/** Query parameters that measure a visit and never select a page. */
const TRACKING_PARAMETER = /^(utm_.*|gclid|gbraid|wbraid|fbclid|msclkid|mc_cid|mc_eid|_ga|_gl)$/i;

interface Address {
  /** The path without its trailing slash or a directory's index.html ("/" for the root). */
  path: string;
  /** Page-selecting query parameters, sorted. */
  query: Array<[string, string]>;
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function addressOf(url: URL): Address {
  let path = url.pathname.replace(/\/index\.html$/i, "/");
  while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  const query = [...url.searchParams]
    .filter(([key]) => !TRACKING_PARAMETER.test(key))
    .sort(([a, x], [b, y]) => compareText(a, b) || compareText(x, y));
  return { path, query };
}

const addressKey = ({ path, query }: Address) =>
  query.length > 0 ? `${path}?${new URLSearchParams(query)}` : path;

/** A map's own address: site-relative. Undefined when it is not one. */
function parseSource(source: string): Address | undefined {
  if (!source.startsWith("/") || source.startsWith("//") || /[\\#\s]/.test(source))
    return undefined;
  try {
    return addressOf(new URL(source, "https://old-site.invalid"));
  } catch {
    return undefined;
  }
}

const hostOf = (value: string): string | undefined => {
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return undefined;
  }
};

const routePaths = (routes: Routes) =>
  new Map(routes.map((route) => [normalizeRouteSlug(route.slug), route]));

/** A route's served, canonical path: the static build writes a directory index. */
const servedPath = (path: string) => (path === "/" ? "/" : `${path}/`);

/* ------------------------------------------------------------------ */
/* Rules                                                               */
/* ------------------------------------------------------------------ */

/** The map's entries as vercel.json rules: a rule with a query first, so a plain one cannot hide it. */
export function renderVercelRedirects(
  redirects: RedirectsDocument["redirects"],
  routes: Routes,
): VercelRedirect[] {
  const known = routePaths(routes);
  const rules = redirects.flatMap(({ source, destination }) => {
    const address = parseSource(source);
    if (!address) return [];
    let target = destination;
    try {
      const path = normalizeRouteSlug(destination);
      if (known.has(path)) target = servedPath(path);
    } catch {
      // validateRedirects reports the destination.
    }
    const has = address.query.map(([key, value]) => ({
      type: "query" as const,
      key,
      value: { eq: value },
    }));
    const isFile = /\.[A-Za-z0-9]+$/.test(address.path);
    const paths =
      address.path === "/" || isFile ? [address.path] : [address.path, `${address.path}/`];
    return paths.map((path) => ({
      source: path,
      ...(has.length > 0 ? { has } : {}),
      destination: target,
      permanent: true as const,
    }));
  });
  return [...rules.filter((rule) => rule.has), ...rules.filter((rule) => !rule.has)];
}

/** Characters Vercel reads as a pattern in `source`; an entry is one address, never a pattern. */
const PATTERN_CHARACTER = /[():*+?{}[\]|^$]/;

function sourceProblem(source: string, address: Address | undefined): string | undefined {
  if (!address) return "is not a site path (it must start with one / and hold no space, \\ or #)";
  if (source.length > MAX_REDIRECT_LENGTH)
    return `is longer than ${MAX_REDIRECT_LENGTH} characters`;
  if (PATTERN_CHARACTER.test(address.path))
    return "holds a character the host reads as a pattern; retire it here and redirect it in the host's own configuration";
  if (/^\/\.well-known(\/|$)/.test(address.path)) return "is under /.well-known, which is reserved";
  return undefined;
}

/** Every reason the map cannot ship; empty when it can. */
export function validateRedirects(
  document: RedirectsDocument,
  clientId: string,
  routes: Routes,
): string[] {
  if (document?.schema !== REDIRECTS_SCHEMA)
    return [`schema is ${String(document?.schema)}, not ${REDIRECTS_SCHEMA}`];
  if (!Array.isArray(document.redirects) || !Array.isArray(document.retired))
    return ["redirects and retired must be lists"];
  const problems: string[] = [];
  if (document.client_id !== clientId)
    problems.push(`the map is for ${document.client_id}, not ${clientId}`);
  const decides =
    document.redirects.length > 0 || document.retired.length > 0 || document.old_host !== undefined;
  const approval = document.approval;
  if (
    decides &&
    (!approval?.approved_by?.trim() || Number.isNaN(Date.parse(approval.approved_at ?? "")))
  )
    problems.push("the map decides old addresses but names no approval (approved_by, approved_at)");
  if (
    document.old_host !== undefined &&
    (!document.old_host.host?.trim() || !document.old_host.handled_by?.trim())
  )
    problems.push("old_host must name the host and what handles its redirects");

  const known = routePaths(routes);
  const seen = new Map<string, Address>();
  const claim = (source: string, kind: string): Address | undefined => {
    const address = parseSource(source);
    const problem = sourceProblem(source, address);
    if (problem || !address) {
      problems.push(`${kind} ${source}: ${problem}`);
      return undefined;
    }
    const key = addressKey(address);
    if (seen.has(key)) problems.push(`${kind} ${source}: the address is decided more than once`);
    if (address.query.length === 0 && known.has(address.path))
      problems.push(`${kind} ${source}: the new site has a page at this address`);
    seen.set(key, address);
    return address;
  };
  const claimed = document.redirects.map((entry) => ({
    entry,
    address: claim(entry.source, "redirect"),
  }));
  for (const entry of document.retired) {
    claim(entry.source, "retired");
    if (!entry.reason?.trim()) problems.push(`retired ${entry.source}: no reason is given`);
  }

  for (const { entry, address } of claimed) {
    const at = `redirect ${entry.source}`;
    const { destination } = entry;
    if (
      !destination?.startsWith("/") ||
      destination.startsWith("//") ||
      destination.includes("\\")
    ) {
      problems.push(`${at}: the destination ${destination} is off this site`);
      continue;
    }
    let path: string;
    try {
      path = normalizeRouteSlug(destination);
    } catch {
      problems.push(`${at}: the destination ${destination} is not a route path`);
      continue;
    }
    const again = claimed.find(
      ({ address: other }) =>
        other?.path === path &&
        other.query.every(([key, value]) =>
          address?.query.some(([k, v]) => k === key && v === value),
        ),
    );
    if (again)
      problems.push(
        again.entry === entry
          ? `${at}: redirects to itself (the host passes the visitor's query on)`
          : `${at}: ${destination} is itself redirected (${again.entry.source}); name the final page`,
      );
    else if (!known.has(path))
      problems.push(`${at}: the new site has no page at the destination ${destination}`);
    else if (known.get(path)?.noindex === true)
      problems.push(`${at}: the destination ${destination} is a noindex page`);
  }

  const rules = renderVercelRedirects(document.redirects, routes);
  if (rules.length > MAX_REDIRECT_RULES)
    problems.push(`the map needs ${rules.length} rules; the host allows ${MAX_REDIRECT_RULES}`);
  if (problems.length === 0 && JSON.stringify(rules) !== JSON.stringify(document.vercel_redirects))
    problems.push(
      "vercel_redirects is not what the map renders; run scripts/redirect-map.ts --render",
    );
  return problems;
}

/* ------------------------------------------------------------------ */
/* Proposal and coverage                                               */
/* ------------------------------------------------------------------ */

export type OldAddressStatus = "preserved" | "redirected" | "retired" | "unresolved";

export interface RedirectProposal {
  schema: typeof REDIRECT_PROPOSAL_SCHEMA;
  client_id: string;
  source_url: string;
  source_host: string;
  site_host: string;
  /**
   * What the crawl can vouch for. `incomplete` means the old site has, or may have, addresses this
   * proposal does not list: it is never reported as full coverage.
   */
  crawl: {
    status: "complete" | "incomplete";
    pages: number;
    max_pages: number;
    max_depth: number;
    reasons: string[];
    /** Same-site navigation links the crawl saw and never fetched. */
    seen_not_crawled: string[];
  };
  addresses: Array<{
    source: string;
    url: string;
    title?: string;
    status: OldAddressStatus;
    destination?: string;
    reason?: string;
    /** For an unresolved address only: the closest new route, for the operator to judge. */
    suggested_destination?: string;
  }>;
  /** Old addresses on another host of the same site (a subdomain): this project never serves them. */
  other_hosts: string[];
  unresolved: string[];
}

const words = (value: string) =>
  new Set(
    value
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 2),
  );

/** The indexable route whose path and title share the most words with the old page, if any does. */
function suggest(path: string, title: string | undefined, routes: Routes): string | undefined {
  const old = words(`${path} ${title ?? ""}`);
  let best: { slug: string; score: number } | undefined;
  for (const route of routes) {
    if (route.noindex === true) continue;
    const own = words(`${route.slug} ${route.title}`);
    const shared = [...own].filter((word) => old.has(word)).length;
    const score = own.size === 0 ? 0 : shared / own.size;
    if (score > 0 && score > (best?.score ?? 0)) best = { slug: route.slug, score };
  }
  return best?.slug;
}

interface OldPage {
  url: string;
  title?: string;
  address: Address;
}

/**
 * The addresses the old site asked search engines to index: each crawled page under its own canonical
 * address when it declares one on the same host. The crawl does not record a page's robots directive,
 * so a page the old site kept out of search is listed too, and is settled by retiring it.
 */
function oldPages(manifest: SourceSiteManifest, host: string) {
  const pages = new Map<string, OldPage>();
  const otherHosts = new Set<string>();
  for (const page of manifest.pages) {
    let url = new URL(page.url);
    if (page.canonicalUrl) {
      try {
        const canonical = new URL(page.canonicalUrl, page.url);
        if (hostOf(canonical.href) === hostOf(page.url)) url = canonical;
      } catch {
        // An unreadable canonical declares nothing: the page keeps its own address.
      }
    }
    if (hostOf(url.href) !== host) {
      otherHosts.add(url.href);
      continue;
    }
    const address = addressOf(url);
    const key = addressKey(address);
    if (!pages.has(key))
      pages.set(key, { url: url.href, ...(page.title ? { title: page.title } : {}), address });
  }
  return { pages, otherHosts: [...otherHosts].sort(compareText) };
}

function crawlCoverage(
  manifest: SourceSiteManifest,
  host: string,
  known: Map<string, OldPage>,
  limits: { maxPages: number; maxDepth: number },
): RedirectProposal["crawl"] {
  const reasons: string[] = [];
  if (manifest.pages.length >= limits.maxPages)
    reasons.push(`the crawl reached its cap of ${limits.maxPages} pages`);
  if (manifest.pages.some((page) => page.depth >= limits.maxDepth))
    reasons.push(`links on pages at the depth limit (${limits.maxDepth}) were not followed`);
  reasons.push(...manifest.warnings.filter((warning) => warning.startsWith("crawl stopped")));
  const failed = manifest.warnings.filter((warning) => warning.startsWith("page fetch failed"));
  if (failed.length > 0) reasons.push(`${failed.length} page(s) could not be fetched`);
  const crawled = new Set([
    ...known.keys(),
    ...manifest.pages.map((page) => addressKey(addressOf(new URL(page.url)))),
  ]);
  const unseen = new Set<string>();
  for (const page of manifest.pages)
    for (const link of page.nav ?? []) {
      let url: URL;
      try {
        url = new URL(link.href, page.url);
      } catch {
        continue;
      }
      if (/^https?:$/.test(url.protocol) && hostOf(url.href) === host) {
        const key = addressKey(addressOf(url));
        if (!crawled.has(key)) unseen.add(key);
      }
    }
  if (unseen.size > 0) reasons.push(`${unseen.size} navigation link(s) were seen and not crawled`);
  return {
    status: reasons.length > 0 ? "incomplete" : "complete",
    pages: manifest.pages.length,
    max_pages: limits.maxPages,
    max_depth: limits.maxDepth,
    reasons,
    seen_not_crawled: [...unseen].sort(compareText),
  };
}

export function proposeRedirects(input: {
  clientId: string;
  manifest: SourceSiteManifest;
  routes: Routes;
  siteUrl: string;
  map?: RedirectsDocument;
  limits?: { maxPages?: number; maxDepth?: number };
}): RedirectProposal {
  const { manifest, routes, map } = input;
  const sourceHost = hostOf(manifest.sourceUrl) ?? "";
  const { pages, otherHosts } = oldPages(manifest, sourceHost);
  const known = routePaths(routes);
  const redirected = new Map<string, string>();
  for (const entry of map?.redirects ?? []) {
    const address = parseSource(entry.source);
    if (address) redirected.set(addressKey(address), entry.destination);
  }
  const retired = new Map<string, string>();
  for (const entry of map?.retired ?? []) {
    const address = parseSource(entry.source);
    if (address) retired.set(addressKey(address), entry.reason);
  }

  /** A page told apart by its query is covered by its path only when both showed the same title. */
  const pathCovers = (page: OldPage): boolean =>
    page.address.query.length === 0 ||
    (page.title !== undefined && pages.get(page.address.path)?.title === page.title);

  const addresses = [...pages.entries()]
    .sort(([a], [b]) => compareText(a, b))
    .map(([source, page]): RedirectProposal["addresses"][number] => {
      const base = { source, url: page.url, ...(page.title ? { title: page.title } : {}) };
      const covered = pathCovers(page);
      const destination =
        redirected.get(source) ?? (covered ? redirected.get(page.address.path) : undefined);
      if (destination !== undefined) return { ...base, status: "redirected", destination };
      const reason = retired.get(source) ?? (covered ? retired.get(page.address.path) : undefined);
      if (reason !== undefined) return { ...base, status: "retired", reason };
      if (covered && known.has(page.address.path)) return { ...base, status: "preserved" };
      const suggestion = suggest(page.address.path, page.title, routes);
      return {
        ...base,
        status: "unresolved",
        ...(suggestion ? { suggested_destination: suggestion } : {}),
      };
    });
  return {
    schema: REDIRECT_PROPOSAL_SCHEMA,
    client_id: input.clientId,
    source_url: manifest.sourceUrl,
    source_host: sourceHost,
    site_host: hostOf(normalizeSiteUrl(input.siteUrl)) ?? "",
    crawl: crawlCoverage(manifest, sourceHost, pages, {
      maxPages: input.limits?.maxPages ?? CRAWL_LIMITS.maxPages,
      maxDepth: input.limits?.maxDepth ?? CRAWL_LIMITS.maxDepth,
    }),
    addresses,
    other_hosts: otherHosts,
    unresolved: addresses
      .filter((entry) => entry.status === "unresolved")
      .map((entry) => entry.source),
  };
}

type Run = Pick<BuildContext, "buildIntent" | "clientId" | "domainSpec" | "sourceSiteManifest">;

/** How many addresses the refusal quotes; the proposal file holds all of them. */
const QUOTED = 20;

/**
 * The run's redirect obligation: undefined when it has none, else the proposal and, when the build
 * must stop, the reason. The caller writes the proposal before it refuses, so the operator has the
 * whole list to decide from.
 */
export function redirectObligation(
  ctx: Run,
  map: RedirectsDocument | undefined,
  siteUrl: string | undefined = ctx.domainSpec.seo_contract?.site_url ?? process.env.SITE_URL,
): { proposal: RedirectProposal; refusal?: string } | undefined {
  if (ctx.buildIntent !== "REDESIGN_IMPROVE" || !ctx.sourceSiteManifest || !siteUrl?.trim())
    return undefined;
  const sourceSite = ctx.domainSpec.assets?.sourceSite;
  const proposal = proposeRedirects({
    clientId: ctx.clientId,
    manifest: ctx.sourceSiteManifest,
    routes: ctx.domainSpec.routes,
    siteUrl,
    ...(map ? { map } : {}),
    limits: { maxPages: sourceSite?.maxPages, maxDepth: sourceSite?.maxDepth },
  });
  if (proposal.source_host !== proposal.site_host) {
    if (hostOf(`https://${map?.old_host?.host ?? ""}`) === proposal.source_host)
      return { proposal };
    return {
      proposal,
      refusal: `the old site is on ${proposal.source_host} and the new one on ${proposal.site_host}, so this project cannot redirect the old addresses; state in the redirect map's old_host what does`,
    };
  }
  if (proposal.unresolved.length === 0) return { proposal };
  const quoted = proposal.unresolved.slice(0, QUOTED).join(", ");
  const more =
    proposal.unresolved.length > QUOTED ? `, +${proposal.unresolved.length - QUOTED} more` : "";
  return {
    proposal,
    refusal: `${proposal.unresolved.length} address(es) of the old site are neither kept, redirected nor retired: ${quoted}${more}`,
  };
}

/** The map's problems as one typed failure. */
export function assertRedirects(document: RedirectsDocument, ctx: Run): void {
  const problems = validateRedirects(document, ctx.clientId, ctx.domainSpec.routes);
  if (problems.length > 0)
    throw new BuildError(
      "VALIDATION_FAILED",
      `redirect map refused: ${problems.join("; ")}`,
      false,
      { problems },
    );
}
