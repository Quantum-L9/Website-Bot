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
//   coverage   a REDESIGN_IMPROVE build whose old addresses are not all accounted for is refused,
//              naming them: right after the old site is crawled, before content or images are bought,
//              and again before it compiles (requireOldAddresses).
//
// A COPY build, and a build with no source site, has no old address to account for.
//
// Vercel facts the rules rest on (vercel.com/docs/project-configuration/vercel-json#redirects and
// #trailingslash, vercel.com/docs/routing/redirects/configuration-redirects, read 2026-12-23):
// `source` matches the path alone and, with trailingSlash unset, only that exact path, so each entry
// is written with and without its trailing slash; a query is matched with `has`; the visitor's own
// query is passed on to the destination; at most 2,048 rules; `source` and `destination` hold at most
// 4,096 characters; /.well-known cannot be redirected.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createModuleLogger } from "../core/logger.js";
import type { BuildContext, DomainSpec } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import {
  movedPages,
  type SourceSiteManifest,
  type UnreadPage,
  unopenedPages,
  unreadPages,
} from "../pipeline/evidence/SourceSiteManifest.js";
import { sha256Bytes } from "../services/hashing.js";
import { normalizeRouteSlug, normalizeSiteUrl } from "../validation/validate-generated-site.js";

const logger = createModuleLogger("realization:redirects");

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
  /** The path exactly as the address names it. */
  exact: string;
  /** Page-selecting query parameters, sorted. */
  query: Array<[string, string]>;
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function addressOf(url: URL): Address {
  // Repeated slashes are one, as in the crawl: "//about" is no path a map could name.
  const exact = url.pathname.replace(/\/{2,}/g, "/");
  let path = exact.replace(/\/index\.html$/i, "/");
  while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  const query = [...url.searchParams]
    .filter(([key]) => !TRACKING_PARAMETER.test(key))
    .sort(([a, x], [b, y]) => compareText(a, b) || compareText(x, y));
  return { path, exact, query };
}

const withQuery = (path: string, query: Address["query"]) =>
  query.length > 0 ? `${path}?${new URLSearchParams(query)}` : path;

const addressKey = ({ path, query }: Address) => withQuery(path, query);

/**
 * Every path one map entry is served for: the address with and without its trailing slash (a file
 * has none), and exactly as it was written, which a directory's index.html is not otherwise.
 */
function rulePaths({ path, exact }: Pick<Address, "path" | "exact">): string[] {
  const isFile = /\.[A-Za-z][A-Za-z0-9]*$/.test(path);
  return [...new Set([path, ...(path === "/" || isFile ? [] : [`${path}/`]), exact])];
}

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
    return rulePaths(address).map((path) => ({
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

/** The templates every compiled site is generated from; what they write at the root is the site's. */
const PAGE_TEMPLATES = fileURLToPath(
  new URL("../../templates/sce-gdr-02/src/pages", import.meta.url),
);

/**
 * The addresses of the files the generator writes beside its routes: an endpoint `x.ts` is served at
 * /x and the not-found page at /404.html. The route template (page.astro) is each route's own page.
 */
const generatedFiles = new Set(
  readdirSync(PAGE_TEMPLATES).flatMap((name) => {
    const file = name.replace(/\.template$/, "");
    if (file.endsWith(".ts")) return [`/${file.slice(0, -".ts".length)}`];
    return file === "404.astro" ? ["/404.html"] : [];
  }),
);

/** Directories the build or the host serves the site's own scripts, styles, fonts and images from. */
const ASSET_DIRECTORY = /^\/(_astro|_vercel|l9-shell|fonts|images)(\/|$)/i;

/** Root files a browser or a crawler reads by name, whether or not this build writes one. */
const WELL_KNOWN_FILE =
  /^\/(robots\.txt|sitemap[\w.-]*\.xml|llms(-full)?\.txt|favicon\.\w+|apple-touch-icon[\w-]*\.png|manifest\.json|[\w-]+\.webmanifest)$/i;

/**
 * The one file a map may redirect: the sitemap name an old site was registered under, to the index this
 * site writes. A search engine asks for the address it knows. Nothing is hidden: the generator writes no
 * /sitemap.xml, and the rule ends the moment it does.
 */
const movesSitemap = (source: string, destination: string | undefined): boolean =>
  source === "/sitemap.xml" &&
  destination === "/sitemap-index.xml" &&
  generatedFiles.has(destination) &&
  !generatedFiles.has(source);

/**
 * Whether `path` is one of the site's own files. The host applies a redirect before it looks for a
 * file, so a redirect there would hide it.
 */
const isSiteFile = (path: string) =>
  generatedFiles.has(path) || ASSET_DIRECTORY.test(path) || WELL_KNOWN_FILE.test(path);

function sourceProblem(
  source: string,
  address: Address | undefined,
  kind: "redirect" | "retired",
  destination?: string,
): string | undefined {
  if (!address) return "is not a site path (it must start with one / and hold no space, \\ or #)";
  if (source.length > MAX_REDIRECT_LENGTH)
    return `is longer than ${MAX_REDIRECT_LENGTH} characters`;
  // A retired address renders no rule, so nothing the host reads into a rule's source concerns it.
  if (kind === "retired") return undefined;
  if (isSiteFile(address.path) && !movesSitemap(source, destination))
    return "is a file or asset path of the new site, which the redirect would hide";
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
  const claim = (
    source: string,
    kind: "redirect" | "retired",
    destination?: string,
  ): Address | undefined => {
    const address = parseSource(source);
    const problem = sourceProblem(source, address, kind, destination);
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
    address: claim(entry.source, "redirect", entry.destination),
  }));
  for (const entry of document.retired) {
    claim(entry.source, "retired");
    if (!entry.reason?.trim()) problems.push(`retired ${entry.source}: no reason is given`);
  }

  for (const { entry, address } of claimed) {
    const at = `redirect ${entry.source}`;
    const { destination } = entry;
    if (movesSitemap(entry.source, destination)) continue;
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

/** How many addresses one message quotes; the proposal file holds all of them. */
const QUOTED = 20;

const quoted = (names: string[]) =>
  names.slice(0, QUOTED).join(", ") +
  (names.length > QUOTED ? `, +${names.length - QUOTED} more` : "");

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
    /** Addresses that already answered 404 or 410: dead before the redesign, so nothing is lost. */
    already_gone: string[];
  };
  addresses: Array<{
    source: string;
    url: string;
    title?: string;
    /** Set when the crawl holds no page for the address, and why. */
    unread?: string;
    /** Set when the old site itself redirected the address: where to. */
    moved_to?: string;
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
  unread?: string;
  movedTo?: string;
  address: Address;
  /** Every spelling of the address the old site used: with a trailing slash, with index.html. */
  exact: Set<string>;
}

/**
 * An image a page links to (a gallery's full-size file). It is named among what the crawl could not
 * read, but it is no page the redesign replaces, so it does not hold the build up address by address.
 */
const isImageFile = ({ url, status = 0 }: UnreadPage) =>
  status >= 200 &&
  status < 300 &&
  /\.(avif|gif|ico|jpe?g|png|svg|webp)$/i.test(new URL(url).pathname);

/** A dead address: the old site itself said there is nothing there. */
const isGone = (status: number | undefined) => status === 404 || status === 410;

/** A document or film the old site offered: people and other sites link to it by its address. */
const isDocument = (url: string) => /\.(pdf|zip|dmg|exe|mp4|mov|avi)$/i.test(new URL(url).pathname);

const unreadReason = (status: number | undefined) =>
  status === undefined
    ? "could not be fetched"
    : status >= 400
      ? `answered HTTP ${status}`
      : `answered HTTP ${status} with no HTML page`;

/**
 * The addresses the old site served: each crawled page at its own address and, when it declares one,
 * at its canonical address too. A visitor or a link uses the first and a search engine may list the
 * second, and a canonical that names another page (a theme that writes "/" on every page) must not
 * make the page disappear. An address the crawl requested and could not take in (a server error, a
 * PDF, a timeout), a linked document it never opens and an address the old site redirected are listed
 * as well, unless it was already gone or is an image. The crawl does not record a page's robots directive, so a page the old
 * site kept out of search is listed too, and is settled by retiring it.
 */
function oldPages(manifest: SourceSiteManifest, host: string) {
  const pages = new Map<string, OldPage>();
  const otherHosts = new Set<string>();
  const add = (url: URL, facts: Pick<OldPage, "title" | "unread" | "movedTo">) => {
    if (hostOf(url.href) !== host) {
      otherHosts.add(url.href);
      return;
    }
    const address = addressOf(url);
    const key = addressKey(address);
    const listed = pages.get(key);
    if (listed) listed.exact.add(address.exact);
    else pages.set(key, { url: url.href, ...facts, address, exact: new Set([address.exact]) });
  };
  const titleOf = (page: { title?: string }) => (page.title ? { title: page.title } : {});
  // Every page's own address first, so that a page keeps its own title when another names it.
  for (const page of manifest.pages) add(new URL(page.url), titleOf(page));
  for (const page of manifest.pages) {
    if (!page.canonicalUrl) continue;
    let canonical: URL;
    try {
      canonical = new URL(page.canonicalUrl, page.url);
    } catch {
      continue; // An unreadable canonical declares nothing.
    }
    if ([host, hostOf(page.url)].includes(hostOf(canonical.href))) add(canonical, titleOf(page));
  }
  for (const page of unreadPages(manifest))
    if (!isGone(page.status) && !isImageFile(page))
      add(new URL(page.url), { unread: unreadReason(page.status) });
  for (const url of unopenedPages(manifest))
    if (isDocument(url)) add(new URL(url), { unread: "is a file the crawl does not open" });
  // The old site's own redirects end with it, so their addresses need a decision too.
  for (const { from, to } of movedPages(manifest)) {
    const target = pages.get(addressKey(addressOf(new URL(to))));
    add(new URL(from), { ...titleOf(target ?? {}), movedTo: nameOf(to, host) });
  }
  return { pages, otherHosts: [...otherHosts].sort(compareText) };
}

/** Same-site addresses, or the whole URL when it is on another host. */
const nameOf = (url: string, host: string) =>
  hostOf(url) === host ? addressKey(addressOf(new URL(url))) : url;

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
  const requested = unreadPages(manifest);
  const unread = requested.filter(({ status }) => !isGone(status));
  if (unread.length > 0)
    reasons.push(
      `${unread.length} address(es) could not be read as pages: ${quoted(
        unread.map(({ url, status }) => `${nameOf(url, host)} ${unreadReason(status)}`),
      )}`,
    );
  const gone = requested.filter(({ status }) => isGone(status)).map(({ url }) => nameOf(url, host));
  const crawled = new Set([
    ...known.keys(),
    ...manifest.pages.map((page) => addressKey(addressOf(new URL(page.url)))),
    ...requested.map(({ url }) => nameOf(url, host)),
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
  const unopened = unopenedPages(manifest).filter((url) => !isDocument(url));
  if (unopened.length > 0) {
    const names = unopened.map((url) => nameOf(url, host));
    for (const name of names) unseen.add(name);
    reasons.push(
      `${names.length} linked page(s) of a kind the crawl never opens (sign-in, cart, search, numbered lists): ${quoted(names)}`,
    );
  }
  return {
    status: reasons.length > 0 ? "incomplete" : "complete",
    pages: manifest.pages.length,
    max_pages: limits.maxPages,
    max_depth: limits.maxDepth,
    reasons,
    seen_not_crawled: [...unseen].sort(compareText),
    already_gone: [...new Set(gone)].sort(compareText),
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
  const redirected = new Map<string, { destination: string; paths: string[] }>();
  for (const entry of map?.redirects ?? []) {
    const address = parseSource(entry.source);
    if (address)
      redirected.set(addressKey(address), {
        destination: entry.destination,
        paths: rulePaths(address),
      });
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
    .map(([key, page]): RedirectProposal["addresses"][number] => {
      const { path, query } = page.address;
      // Named the way a map entry must write it to have a rule for the address the old site used.
      const spelled = [...page.exact].find(
        (exact) => !rulePaths({ path, exact: path }).includes(exact),
      );
      const base = {
        source: spelled === undefined ? key : withQuery(spelled, query),
        url: page.url,
        ...(page.title ? { title: page.title } : {}),
        ...(page.unread ? { unread: page.unread } : {}),
        ...(page.movedTo ? { moved_to: page.movedTo } : {}),
      };
      const covered = pathCovers(page);
      const rule = redirected.get(key) ?? (covered ? redirected.get(path) : undefined);
      if (rule && [...page.exact].every((exact) => rule.paths.includes(exact)))
        return { ...base, status: "redirected", destination: rule.destination };
      const reason = retired.get(key) ?? (covered ? retired.get(path) : undefined);
      if (reason !== undefined) return { ...base, status: "retired", reason };
      if (covered && (known.has(path) || generatedFiles.has(path)))
        return { ...base, status: "preserved" };
      const suggestion =
        page.movedTo && known.has(page.movedTo)
          ? page.movedTo
          : suggest(page.address.path, page.title, routes);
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
  return {
    proposal,
    refusal: `${proposal.unresolved.length} address(es) of the old site are neither kept, redirected nor retired: ${quoted(proposal.unresolved)}`,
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

/** The redirect map a compile request pins, or undefined when it pins none. A stale pin is refused. */
export function pinnedRedirects(
  request: { semantic_inputs?: Array<{ ref: string; path?: string; digest?: string }> },
  workspaceRoot: string,
): RedirectsDocument | undefined {
  const input = request.semantic_inputs?.find((entry) =>
    entry.ref.startsWith(REDIRECTS_REF_PREFIX),
  );
  if (!input?.path) return undefined;
  const bytes = readFileSync(resolve(workspaceRoot, input.path));
  if (input.digest !== undefined && input.digest !== `sha256:${sha256Bytes(bytes)}`)
    throw new BuildError(
      "VALIDATION_FAILED",
      `the redirect map ${input.path} changed after the compile request pinned it; run scripts/c11/recompile.ts`,
    );
  return JSON.parse(bytes.toString("utf-8")) as RedirectsDocument;
}

/**
 * The redirect gate of a run. The map the compile request pins must be one that can ship, and a
 * redesign must keep, redirect or retire every address of the crawled old site, or the build stops.
 * The proposal is written either way, and the log says when the crawl was incomplete.
 *
 * It depends on the spec, the crawl and the committed map alone, so it runs as soon as the crawl is
 * done, before content and images are bought (the plan wires it into source-site-ingestion), and
 * again before the compile, where a resumed run may carry a map changed since.
 */
export function requireOldAddresses(
  ctx: Run & Pick<BuildContext, "evidenceStore">,
  request: Parameters<typeof pinnedRedirects>[0],
  workspaceRoot: string = process.cwd(),
): void {
  const map = pinnedRedirects(request, workspaceRoot);
  if (map) assertRedirects(map, ctx);
  const obligation = redirectObligation(ctx, map);
  if (!obligation) return;
  const { proposal, refusal } = obligation;
  const root = ctx.evidenceStore.rootDir;
  if (!root.includes("://")) {
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, REDIRECT_PROPOSAL_FILE),
      `${JSON.stringify(proposal, null, 2)}\n`,
      "utf-8",
    );
  }
  if (proposal.crawl.status === "incomplete")
    logger.warn(
      { reasons: proposal.crawl.reasons, pages: proposal.crawl.pages },
      "The old site's crawl is incomplete: addresses it did not reach are not covered",
    );
  if (refusal)
    throw new BuildError(
      "VALIDATION_FAILED",
      `redesign redirects: ${refusal} (proposal: ${REDIRECT_PROPOSAL_FILE}; decide them in the redirect map the compile request pins)`,
      false,
      { unresolved: proposal.unresolved, crawl: proposal.crawl },
    );
}
