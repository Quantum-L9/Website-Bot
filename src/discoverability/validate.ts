// L9_META: layer=discoverability, role=validator, status=active, version=1.0.0
//
// Observational discoverability validation (L9-VALIDATION-001). It reads a
// site through an ArtifactSource, judges it against the check contract and the
// site spec, and returns a report. It never writes to the candidate, and a
// check it could not evaluate is NOT_RUN, never PASS (L9-UNKNOWN-001).

import {
  type DiscoverabilityContract,
  type LoadedCheckContract,
  loadCheckContract,
  type SourceMode,
} from "./contract.js";
import { directiveNoindex, extractPage, type PageExtraction } from "./html.js";
import { isAllowed, type ParsedRobots, parseRobots } from "./robots.js";
import {
  canonicalUrl,
  type DiscoverabilityPage,
  type DiscoverabilitySiteSpec,
  indexablePages,
  type SiteFacts,
} from "./site-spec.js";
import { parseSitemap } from "./sitemap.js";
import {
  type ArtifactResponse,
  type ArtifactSource,
  apexWwwTwin,
  type CertificateObservation,
  type RedirectHop,
  type TransportProbe,
} from "./source.js";

export const REPORT_SCHEMA = "l9.discoverability-report/v1";

export type RowStatus = "PASS" | "FAIL" | "NOT_RUN";

export interface CheckRow {
  check_id: string;
  subject: string;
  status: RowStatus;
  detail: string;
  /**
   * Set on a NOT_RUN row for a check this source's mode cannot prove (the
   * contract's `modes` exclude it, e.g. transport in directory mode). Such a
   * row is reported, never PASS, and does not decide the run's status.
   */
  out_of_mode?: true;
  /**
   * Why an out-of-mode row is NOT_RUN: `not_applicable_offline` for a URL-mode
   * check in a built-directory run, `surveillance_only` for a stateful check
   * only SEO-Bot's recurring monitor judges.
   */
  reason?: "not_applicable_offline" | "surveillance_only";
  /** A PASS row that records an observation without a pass/fail criterion (HSTS until 1.3.0). */
  informational?: true;
}

export interface DiscoverabilityReport {
  schema: typeof REPORT_SCHEMA;
  contract_version: string;
  contract_sha256: string;
  mode: SourceMode;
  target: string;
  origin: string;
  status: "PASS" | "FAIL";
  summary: { pass: number; fail: number; not_run: number; not_run_out_of_mode: number };
  checks: CheckRow[];
}

interface Run {
  source: ArtifactSource;
  spec: DiscoverabilitySiteSpec;
  contract: DiscoverabilityContract;
  rows: CheckRow[];
}

type Fetched = ArtifactResponse | Error;

function add(run: Run, checkId: string, subject: string, ok: boolean | RowStatus, detail: string) {
  let status: RowStatus;
  if (typeof ok === "boolean") status = ok ? "PASS" : "FAIL";
  else status = ok;
  run.rows.push({ check_id: checkId, subject, status, detail });
}

async function fetchSafely(source: ArtifactSource, path: string, follow = false): Promise<Fetched> {
  try {
    return await source.get(path, { follow });
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

function onOrigin(run: Run, value: string): URL | undefined {
  try {
    const url = new URL(value);
    return url.origin === run.spec.origin ? url : undefined;
  } catch {
    return undefined;
  }
}

function listed(values: string[], limit = 8): string {
  const shown = values.slice(0, limit).join(", ");
  return values.length > limit ? `${shown}, +${values.length - limit} more` : shown;
}

// ---------------------------------------------------------------- robots.txt

function checkCrawlers(run: Run, robots: ParsedRobots): void {
  const blocked = new Set((run.spec.blocked_crawlers ?? []).map((token) => token.toLowerCase()));
  const tokens = [
    "*",
    ...run.contract.crawlers
      .map((crawler) => crawler.token)
      .filter((token) => !blocked.has(token.toLowerCase())),
  ];
  const paths = ["/", ...indexablePages(run.spec).map((page) => page.path)];
  const denied = tokens.flatMap((token) =>
    paths.filter((path) => !isAllowed(robots, token, path)).map((path) => `${token} ${path}`),
  );
  add(
    run,
    "robots.allows_crawlers",
    "/robots.txt",
    denied.length === 0,
    denied.length === 0
      ? `${tokens.length} crawler groups may fetch ${paths.length} paths`
      : `blocked: ${listed(denied)}`,
  );
}

async function checkRobots(run: Run): Promise<ParsedRobots | undefined> {
  const response = await fetchSafely(run.source, "/robots.txt", true);
  if (response instanceof Error) {
    for (const id of ["robots.present", "robots.allows_crawlers", "robots.names_sitemap"])
      add(run, id, "/robots.txt", "NOT_RUN", `request failed: ${response.message}`);
    return undefined;
  }
  if (response.status !== 200) {
    add(run, "robots.present", "/robots.txt", false, `HTTP ${response.status}`);
    add(run, "robots.allows_crawlers", "/robots.txt", "NOT_RUN", "robots.txt is not served");
    add(run, "robots.names_sitemap", "/robots.txt", false, "robots.txt is not served");
    return undefined;
  }
  add(run, "robots.present", "/robots.txt", true, "HTTP 200");
  const robots = parseRobots(response.body);
  checkCrawlers(run, robots);
  const offOrigin = robots.sitemaps.filter((sitemap) => !onOrigin(run, sitemap));
  let detail = `names ${listed(robots.sitemaps)}`;
  if (robots.sitemaps.length === 0) detail = "no Sitemap line";
  else if (offOrigin.length) detail = `not absolute on ${run.spec.origin}: ${listed(offOrigin)}`;
  add(
    run,
    "robots.names_sitemap",
    "/robots.txt",
    robots.sitemaps.length > 0 && offOrigin.length === 0,
    detail,
  );
  return robots;
}

// ------------------------------------------------------------------ sitemaps

interface SitemapScan {
  locs: string[];
  problems: string[];
  offOrigin: string[];
}

async function readSitemap(run: Run, url: URL, scan: SitemapScan, depth: number): Promise<void> {
  const response = await fetchSafely(run.source, `${url.pathname}${url.search}`, true);
  if (response instanceof Error || response.status !== 200) {
    const reason = response instanceof Error ? response.message : `HTTP ${response.status}`;
    scan.problems.push(`${url.href}: ${reason}`);
    return;
  }
  const parsed = parseSitemap(response.body);
  if (parsed.kind === "invalid") {
    scan.problems.push(`${url.href}: not a valid sitemap (${parsed.reason})`);
    return;
  }
  if (parsed.kind === "urlset") {
    scan.locs.push(...parsed.locs);
    return;
  }
  if (depth > 0) {
    scan.problems.push(`${url.href}: nested sitemap index`);
    return;
  }
  const children: URL[] = [];
  for (const loc of parsed.locs) {
    const child = onOrigin(run, loc);
    if (child) children.push(child);
    else scan.offOrigin.push(loc);
  }
  await Promise.all(children.map((child) => readSitemap(run, child, scan, depth + 1)));
}

function checkSitemapSet(run: Run, locs: string[]): void {
  const expected = new Set(
    indexablePages(run.spec).map((page) => canonicalUrl(run.spec, page.path)),
  );
  const actual = new Set(locs);
  const missing = [...expected].filter((url) => !actual.has(url));
  const extra = [...actual].filter((url) => !expected.has(url));
  const problems = [
    ...(missing.length ? [`missing ${listed(missing)}`] : []),
    ...(extra.length ? [`not declared indexable: ${listed(extra)}`] : []),
  ];
  add(
    run,
    "sitemap.exact_indexable_set",
    "sitemap",
    problems.length === 0,
    problems.length === 0 ? `${expected.size} indexable URLs, exactly` : problems.join("; "),
  );
}

async function checkSitemaps(run: Run, robots: ParsedRobots | undefined): Promise<string[]> {
  const named = (robots?.sitemaps ?? [])
    .map((value) => onOrigin(run, value))
    .filter((url): url is URL => !!url);
  if (named.length === 0) {
    add(run, "sitemap.present", "sitemap", false, "robots.txt names no sitemap on the origin");
    add(run, "sitemap.urls_on_origin", "sitemap", "NOT_RUN", "no sitemap to read");
    add(run, "sitemap.exact_indexable_set", "sitemap", "NOT_RUN", "no sitemap to read");
    return [];
  }
  const scan: SitemapScan = { locs: [], problems: [], offOrigin: [] };
  await Promise.all(named.map((url) => readSitemap(run, url, scan, 0)));
  scan.problems.sort((a, b) => a.localeCompare(b));
  add(
    run,
    "sitemap.present",
    "sitemap",
    scan.problems.length === 0,
    scan.problems.length === 0 ? `${named.length} sitemap(s) read` : listed(scan.problems),
  );
  const offOrigin = [...scan.offOrigin, ...scan.locs.filter((loc) => !onOrigin(run, loc))];
  add(
    run,
    "sitemap.urls_on_origin",
    "sitemap",
    offOrigin.length === 0,
    offOrigin.length === 0
      ? `${scan.locs.length} URLs on ${run.spec.origin}`
      : `off origin: ${listed(offOrigin)}`,
  );
  checkSitemapSet(run, scan.locs);
  return scan.locs;
}

// --------------------------------------------------------------------- pages

const REDIRECT = new Set([301, 302, 303, 307, 308]);

/** `robots` plus every crawler the contract judges: a crawler-specific meta noindex counts. */
function robotsMetaNames(run: Run): ReadonlySet<string> {
  return new Set([
    "robots",
    "googlebot",
    ...run.contract.crawlers.map((crawler) => crawler.token.toLowerCase()),
  ]);
}

function noindexState(response: ArtifactResponse, page: PageExtraction) {
  const header = response.headers["x-robots-tag"];
  return {
    meta: page.metaRobots.some(directiveNoindex),
    hasMeta: page.metaRobots.length > 0,
    header: header !== undefined && directiveNoindex(header),
    hasHeader: header !== undefined,
  };
}

function checkAccess(
  run: Run,
  page: DiscoverabilityPage,
  response: ArtifactResponse,
  html: PageExtraction,
) {
  const location = response.headers.location;
  let detail = `HTTP ${response.status}`;
  if (REDIRECT.has(response.status))
    detail = `HTTP ${response.status} redirect to ${location ?? "?"}`;
  add(run, "page.public_200", page.path, response.status === 200, detail);
  const challenge = response.headers["www-authenticate"];
  const walled =
    challenge !== undefined || html.hasPasswordField || [401, 403].includes(response.status);
  let wallDetail = "no login challenge";
  if (challenge !== undefined) wallDetail = `WWW-Authenticate: ${challenge}`;
  else if (html.hasPasswordField) wallDetail = "password field in the page";
  else if (walled) wallDetail = `HTTP ${response.status}`;
  add(run, "page.no_login_wall", page.path, !walled, wallDetail);
}

function checkDirectives(
  run: Run,
  page: DiscoverabilityPage,
  response: ArtifactResponse,
  html: PageExtraction,
) {
  const state = noindexState(response, html);
  const problems: string[] = [];
  if (state.hasMeta && state.hasHeader && state.meta !== state.header)
    problems.push(
      `meta robots noindex=${state.meta} disagrees with X-Robots-Tag noindex=${state.header}`,
    );
  if (page.indexable && state.meta) problems.push("indexable page has noindex in meta robots");
  if (page.indexable && state.header) problems.push("indexable page has noindex in X-Robots-Tag");
  add(
    run,
    "page.indexing_directives",
    page.path,
    problems.length === 0,
    problems.length === 0
      ? `meta noindex=${state.meta}, header noindex=${state.header}`
      : problems.join("; "),
  );
}

function checkCanonical(run: Run, page: DiscoverabilityPage, html: PageExtraction) {
  const expected = canonicalUrl(run.spec, page.path);
  const problems: string[] = [];
  if (html.canonicals.length === 0) problems.push("no canonical");
  if (html.canonicals.length > 1) problems.push(`${html.canonicals.length} canonicals`);
  for (const href of html.canonicals) {
    if (!/^https?:\/\//i.test(href)) problems.push(`relative canonical ${href || "(empty)"}`);
    else if (!onOrigin(run, href)) problems.push(`cross-origin canonical ${href}`);
    else if (href !== expected)
      problems.push(`canonical ${href} is not self-referencing (${expected})`);
  }
  add(
    run,
    "page.canonical",
    page.path,
    problems.length === 0,
    problems.length === 0 ? expected : problems.join("; "),
  );
}

function normalizedPath(pathname: string): string {
  let end = pathname.length;
  while (end > 1 && pathname[end - 1] === "/") end -= 1;
  return pathname.slice(0, end);
}

function linksToOtherPage(run: Run, page: DiscoverabilityPage, hrefs: string[]): boolean {
  const others = new Set(
    indexablePages(run.spec)
      .filter((other) => other.path !== page.path)
      .map((other) => normalizedPath(other.path)),
  );
  if (others.size === 0) return true;
  const base = canonicalUrl(run.spec, page.path);
  return hrefs.some((href) => {
    try {
      const url = new URL(href, base);
      return url.origin === run.spec.origin && others.has(normalizedPath(url.pathname));
    } catch {
      return false;
    }
  });
}

function checkContent(run: Run, page: DiscoverabilityPage, html: PageExtraction) {
  const min = run.contract.thresholds.min_body_text_chars;
  const problems: string[] = [];
  if (!html.h1) problems.push("no h1 text without JavaScript");
  if (html.bodyText.length < min)
    problems.push(`body text ${html.bodyText.length} chars without JavaScript (< ${min})`);
  if (!linksToOtherPage(run, page, html.hrefs))
    problems.push("no link to another declared indexable page");
  add(
    run,
    "page.no_js_content",
    page.path,
    problems.length === 0,
    problems.length === 0
      ? `h1 "${html.h1.slice(0, 60)}", ${html.bodyText.length} chars`
      : problems.join("; "),
  );
}

// ------------------------------------------------------------------- JSON-LD

type JsonNode = Record<string, unknown>;

function nodesOf(value: unknown): JsonNode[] {
  if (Array.isArray(value)) return value.flatMap(nodesOf);
  if (!value || typeof value !== "object") return [];
  const node = value as JsonNode;
  const graph = Array.isArray(node["@graph"]) ? nodesOf(node["@graph"]) : [];
  return "@type" in node ? [node, ...graph] : graph;
}

function typesOf(node: JsonNode): string[] {
  const type = node["@type"];
  if (Array.isArray(type))
    return type.filter((entry): entry is string => typeof entry === "string");
  return typeof type === "string" ? [type] : [];
}

function normalizedFact(property: string, value: unknown): string {
  if (Array.isArray(value))
    return value
      .map((entry) => normalizedFact(property, entry))
      .sort((a, b) => a.localeCompare(b))
      .join("|");
  const text = typeof value === "string" ? value.trim() : JSON.stringify(value);
  if (property !== "url" && property !== "sameAs") return text;
  try {
    const url = new URL(text);
    return `${url.origin}${normalizedPath(url.pathname) === "/" ? "" : normalizedPath(url.pathname)}${url.search}`;
  } catch {
    return text;
  }
}

function factProblems(run: Run, node: JsonNode, declared: SiteFacts, label: string): string[] {
  const problems: string[] = [];
  for (const property of run.contract.jsonld.fact_properties) {
    if (!(property in node)) continue;
    const expected = declared[property as keyof SiteFacts];
    if (expected === undefined) problems.push(`${label}.${property} is not in the site spec`);
    else if (normalizedFact(property, node[property]) !== normalizedFact(property, expected))
      problems.push(
        `${label}.${property} ${JSON.stringify(node[property])} differs from the site spec`,
      );
  }
  return problems;
}

interface JsonLdResult {
  fingerprint: string;
}

function checkJsonLd(run: Run, page: DiscoverabilityPage, html: PageExtraction): JsonLdResult {
  const parsed: unknown[] = [];
  const invalid: number[] = [];
  html.jsonLd.forEach((block, index) => {
    try {
      parsed.push(JSON.parse(block));
    } catch {
      invalid.push(index + 1);
    }
  });
  add(
    run,
    "jsonld.valid",
    page.path,
    invalid.length === 0,
    invalid.length === 0
      ? `${html.jsonLd.length} block(s) parse`
      : `block(s) ${invalid.join(", ")} do not parse`,
  );
  const nodes = nodesOf(parsed);
  const orgTypes = new Set(run.contract.jsonld.organization_types);
  const orgs = nodes.filter((node) => typesOf(node).some((type) => orgTypes.has(type)));
  const sites = nodes.filter((node) => typesOf(node).includes("WebSite"));
  const missing = [...(orgs.length ? [] : ["Organization"]), ...(sites.length ? [] : ["WebSite"])];
  add(
    run,
    "jsonld.required_types",
    page.path,
    missing.length === 0,
    missing.length === 0 ? "Organization and WebSite present" : `missing ${missing.join(", ")}`,
  );
  const problems = [
    ...orgs.flatMap((node) => factProblems(run, node, run.spec.organization, typesOf(node)[0])),
    ...sites.flatMap((node) => factProblems(run, node, run.spec.website, "WebSite")),
  ];
  add(
    run,
    "jsonld.facts",
    page.path,
    problems.length === 0,
    problems.length === 0 ? "facts match the site spec" : listed(problems),
  );
  const fingerprint = JSON.stringify(
    [...orgs, ...sites].map((node) =>
      run.contract.jsonld.fact_properties.map((property) =>
        normalizedFact(property, node[property] ?? null),
      ),
    ),
  );
  return { fingerprint };
}

// ------------------------------------------------------------ protected pages

function checkNotListed(run: Run, page: DiscoverabilityPage, sitemapLocs: string[]) {
  const listed = sitemapLocs.includes(canonicalUrl(run.spec, page.path));
  add(
    run,
    "protected.not_listed",
    page.path,
    !listed,
    listed ? "listed in the sitemap" : "not in the sitemap",
  );
}

/** Whether a redirect leaves the page: a login or gate elsewhere, not a hop back to itself. */
function redirectsAway(run: Run, page: DiscoverabilityPage, response: ArtifactResponse): boolean {
  const location = response.headers.location;
  if (!REDIRECT.has(response.status) || !location) return false;
  try {
    const target = new URL(location, canonicalUrl(run.spec, page.path));
    const self = new URL(canonicalUrl(run.spec, page.path));
    // The same page on any host of this site (origin, the served base, a declared
    // alias) is the page itself, not a gate in front of it.
    const siteHosts = new Set(
      [self.host, ...(run.spec.aliases ?? [])].map((host) => host.toLowerCase()),
    );
    if (run.source.mode === "url") siteHosts.add(new URL(run.source.target).host.toLowerCase());
    const sameSite = siteHosts.has(target.host.toLowerCase());
    return !(sameSite && normalizedPath(target.pathname) === normalizedPath(self.pathname));
  } catch {
    return false;
  }
}

function accessInDirectory(run: Run, page: DiscoverabilityPage, response: ArtifactResponse) {
  if (response.status !== 200) {
    add(run, "protected.access_denied", page.path, true, "route is not in the built artifact");
    return;
  }
  if (page.access) {
    add(
      run,
      "protected.access_denied",
      page.path,
      "NOT_RUN",
      `route ships in the artifact; access is enforced by ${page.access} at serve time, so URL mode is the proof`,
    );
    return;
  }
  add(
    run,
    "protected.access_denied",
    page.path,
    false,
    "private route ships in the artifact and the site spec names no access mechanism",
  );
}

function accessOverUrl(run: Run, page: DiscoverabilityPage, response: ArtifactResponse) {
  const denied = run.contract.protected_statuses.includes(response.status);
  const away = redirectsAway(run, page, response);
  let detail = `HTTP ${response.status}`;
  if (away) detail = `HTTP ${response.status} redirect to ${response.headers.location}`;
  else if (response.status === 200)
    detail = "HTTP 200 to an anonymous request (noindex is not access protection)";
  add(run, "protected.access_denied", page.path, denied || away, detail);
}

function checkProtected(
  run: Run,
  page: DiscoverabilityPage,
  response: Fetched,
  sitemapLocs: string[],
) {
  checkNotListed(run, page, sitemapLocs);
  if (response instanceof Error) {
    add(
      run,
      "protected.access_denied",
      page.path,
      "NOT_RUN",
      `request failed: ${response.message}`,
    );
    return;
  }
  if (run.source.mode === "directory") accessInDirectory(run, page, response);
  else accessOverUrl(run, page, response);
}

function checkNoindexRespected(
  run: Run,
  page: DiscoverabilityPage,
  response: ArtifactResponse,
  html: PageExtraction,
  sitemapLocs: string[],
) {
  const state = noindexState(response, html);
  const problems: string[] = [];
  if (!state.meta && !state.header) problems.push("declared non-indexable page carries no noindex");
  if (sitemapLocs.includes(canonicalUrl(run.spec, page.path)))
    problems.push("listed in the sitemap");
  add(
    run,
    "noindex.respected",
    page.path,
    problems.length === 0,
    problems.length === 0 ? "noindex, not in the sitemap" : problems.join("; "),
  );
}

const PAGE_CHECKS = [
  "page.public_200",
  "page.no_login_wall",
  "page.indexing_directives",
  "page.canonical",
  "page.no_js_content",
  "jsonld.valid",
  "jsonld.required_types",
  "jsonld.facts",
];

function checkPublicPage(
  run: Run,
  page: DiscoverabilityPage,
  response: Fetched,
  sitemapLocs: string[],
): JsonLdResult | undefined {
  const applicable = page.indexable
    ? PAGE_CHECKS
    : [...PAGE_CHECKS.slice(0, 3), "noindex.respected"];
  if (response instanceof Error) {
    for (const id of applicable)
      add(run, id, page.path, "NOT_RUN", `request failed: ${response.message}`);
    return undefined;
  }
  const html = extractPage(response.body, robotsMetaNames(run));
  checkAccess(run, page, response, html);
  checkDirectives(run, page, response, html);
  if (!page.indexable) {
    checkNoindexRespected(run, page, response, html, sitemapLocs);
    return undefined;
  }
  checkCanonical(run, page, html);
  checkContent(run, page, html);
  return checkJsonLd(run, page, html);
}

function checkConsistency(run: Run, fingerprints: string[]) {
  const distinct = new Set(fingerprints);
  add(
    run,
    "jsonld.facts",
    "site",
    distinct.size <= 1,
    distinct.size <= 1
      ? "identity facts identical on every indexable page"
      : `${distinct.size} different identity fact sets across pages`,
  );
}

function coverEmptyScopes(run: Run) {
  const seen = new Set(run.rows.map((row) => row.check_id));
  for (const check of run.contract.checks) {
    if (seen.has(check.id)) continue;
    if (!check.modes.includes(run.source.mode)) {
      const surveillance = check.modes.includes("surveillance");
      run.rows.push({
        check_id: check.id,
        subject: "site",
        status: "NOT_RUN",
        detail: surveillance
          ? "stateful surveillance check: judged only by SEO-Bot's recurring monitor"
          : `runs in ${check.modes.join(" and ")} mode only; a ${run.source.mode} run cannot prove it`,
        out_of_mode: true,
        reason: surveillance ? "surveillance_only" : "not_applicable_offline",
      });
      continue;
    }
    if (check.id.startsWith("protected."))
      add(run, check.id, "site", true, "the site spec declares no private pages");
    else if (check.id === "noindex.respected")
      add(run, check.id, "site", true, "the site spec declares no public non-indexable pages");
    else add(run, check.id, "site", "NOT_RUN", "no declared page this check applies to");
  }
}

// ----------------------------------------------------------------- transport

/** Contract 1.2.0 transport check ids, the same names as SEO-Bot's surveillance (#213). */
const TRANSPORT_IDS = [
  "transport.certificate_valid",
  "transport.https_enforced",
  "transport.canonical_host_redirect",
  "transport.no_mixed_content",
  "transport.hsts",
] as const;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function certificateProblems(observation: CertificateObservation, now: number): string[] {
  const problems: string[] = [];
  if (!observation.authorized)
    problems.push(`untrusted chain (${observation.error ?? "unverified"})`);
  if (!observation.hostnameMatches)
    problems.push(`not issued to the host (${observation.error ?? "name mismatch"})`);
  // A refused certificate already failed; its validity period is not read.
  if (problems.length > 0) return problems;
  const from = Date.parse(observation.validFrom ?? "");
  const to = Date.parse(observation.validTo ?? "");
  if (Number.isNaN(from) || Number.isNaN(to)) problems.push("unreadable validity period");
  else if (now < from) problems.push(`not valid before ${observation.validFrom}`);
  else if (now > to) problems.push(`expired ${observation.validTo}`);
  return problems;
}

/**
 * Problems with a chain that must reach `target` through permanent redirects
 * only (contract transport.redirect_statuses), with no loop, in at most
 * `maxHops` hops. Same rule as SEO-Bot's followTo.
 */
function chainProblems(run: Run, chain: RedirectHop[], target: string, maxHops: number): string[] {
  const allowed = new Set(run.contract.transport?.redirect_statuses ?? []);
  const seen = new Set<string>();
  for (const [index, hop] of chain.entries()) {
    if (hop.url === target) return [];
    if (seen.has(hop.url)) return [`redirect loop at ${hop.url}`];
    seen.add(hop.url);
    if (index >= maxHops) return [`more than ${maxHops} hops before ${target}`];
    if (!hop.location) return [`${hop.url} answered ${hop.status}, not a redirect`];
    if (!allowed.has(hop.status)) return [`${hop.url} answered ${hop.status}, not 301 or 308`];
  }
  return [`does not reach ${target}`];
}

function chainText(chain: RedirectHop[]): string {
  return chain.map((hop) => `${hop.status} ${hop.url}`).join(" -> ");
}

async function checkCertificates(run: Run, probe: TransportProbe, hosts: string[]) {
  const id = "transport.certificate_valid";
  const observed = await Promise.all(
    hosts.map((host) =>
      probe.certificate(host).then(
        (observation) => ({ host, observation }),
        (error: unknown) => ({ host, error }),
      ),
    ),
  );
  for (const result of observed) {
    if ("error" in result) {
      add(run, id, result.host, "NOT_RUN", `TLS handshake failed: ${message(result.error)}`);
      continue;
    }
    const { host, observation } = result;
    const problems = certificateProblems(observation, Date.now());
    add(
      run,
      id,
      host,
      problems.length === 0,
      problems.length === 0
        ? `trusted, issued to ${host}, valid ${observation.validFrom} to ${observation.validTo}`
        : problems.join("; "),
    );
  }
}

/** A redirect requirement's verdict: a failed request is a failure (SEO-Bot: an unreachable start fails). */
async function redirectVerdict(
  run: Run,
  probe: TransportProbe,
  start: string,
  target: string,
  maxHops: number,
): Promise<{ ok: boolean; detail: string }> {
  try {
    const chain = await probe.redirects(start, maxHops + 1);
    const problems = chainProblems(run, chain, target, maxHops);
    return { ok: problems.length === 0, detail: problems.join("; ") || chainText(chain) };
  } catch (error) {
    return { ok: false, detail: `request failed: ${message(error)}` };
  }
}

/** Every start's redirect requirement, probed together and reported in order. */
async function checkRedirects(
  run: Run,
  probe: TransportProbe,
  id: string,
  starts: string[],
  target: string,
  maxHops: number,
) {
  const verdicts = await Promise.all(
    starts.map((start) => redirectVerdict(run, probe, start, target, maxHops)),
  );
  for (const [index, verdict] of verdicts.entries())
    add(run, id, starts[index], verdict.ok, verdict.detail);
}

function checkMixedContent(run: Run, responses: Fetched[]) {
  const id = "transport.no_mixed_content";
  const insecure: string[] = [];
  let judged = 0;
  for (const [index, page] of run.spec.pages.entries()) {
    const response = responses[index];
    if (page.protected || response instanceof Error || response.status !== 200) continue;
    judged += 1;
    for (const url of extractPage(response.body).subresources)
      if (/^http:/i.test(url)) insecure.push(`${page.path} ${url}`);
  }
  if (judged === 0) {
    add(run, id, "site", "NOT_RUN", "no public page was served to inspect");
    return;
  }
  add(
    run,
    id,
    "site",
    insecure.length === 0,
    insecure.length === 0
      ? `${judged} public pages load nothing over http`
      : `http: subresources: ${listed(insecure)}`,
  );
}

/** The shortest HSTS max-age contract 1.3.0 accepts: one year, in seconds. */
export const HSTS_MIN_MAX_AGE = 31_536_000;

/**
 * The max-age of a Strict-Transport-Security value, or undefined when the value breaks the RFC 6797
 * §6.1 grammar, which a browser answers by ignoring the header: directives separated by semicolons,
 * each `name` or `name=value` with a token or quoted-string value, none repeated, max-age all digits.
 */
function hstsMaxAge(value: string): number | undefined {
  const directives = new Map<string, string | undefined>();
  for (const part of value.split(";").map((item) => item.trim())) {
    if (!part) continue;
    const match = /^([\w!#$%&'*+.^`|~-]+)(?:\s*=\s*(?:"([^"]*)"|([\w!#$%&'*+.^`|~-]+)))?$/.exec(
      part,
    );
    const name = match?.[1]?.toLowerCase();
    if (!match || !name || directives.has(name)) return undefined;
    directives.set(name, match[2] ?? match[3]);
  }
  const maxAge = directives.get("max-age");
  return maxAge !== undefined && /^\d+$/.test(maxAge) ? Number(maxAge) : undefined;
}

/**
 * HSTS on the origin root, probed on its own whatever pages the spec declares. Contract 1.3.0
 * (Campaign 15 L1): the header is required, with a max-age of at least one year; an absent or
 * shorter header fails. 1.2.0 recorded it only (aligned with SEO-Bot #213).
 */
async function checkHsts(run: Run) {
  const id = "transport.hsts";
  const root = await fetchSafely(run.source, "/");
  if (root instanceof Error) {
    add(run, id, "/", "NOT_RUN", `request failed: ${root.message}`);
    return;
  }
  const value = root.headers["strict-transport-security"];
  if (!value) {
    add(
      run,
      id,
      "/",
      false,
      "HSTS absent: no Strict-Transport-Security header on the origin's https response",
    );
    return;
  }
  const seconds = hstsMaxAge(value);
  add(
    run,
    id,
    "/",
    seconds !== undefined && seconds >= HSTS_MIN_MAX_AGE,
    seconds === undefined
      ? `Strict-Transport-Security has no single valid max-age; a browser ignores it: ${value}`
      : seconds >= HSTS_MIN_MAX_AGE
        ? `Strict-Transport-Security: ${value}`
        : `Strict-Transport-Security max-age ${seconds} is below ${HSTS_MIN_MAX_AGE}: ${value}`,
  );
}

/**
 * Contract 1.2.0 transport checks, URL mode only. Without a probe the source
 * cannot prove transport: every transport check is NOT_RUN (in mode), so the
 * run does not pass.
 */
async function checkTransport(run: Run, responses: Fetched[]) {
  const ids = new Set(run.contract.checks.map((check) => check.id));
  if (!TRANSPORT_IDS.some((id) => ids.has(id))) return;
  const probe = run.source.transport;
  if (!probe) {
    for (const id of TRANSPORT_IDS)
      if (ids.has(id)) add(run, id, "site", "NOT_RUN", "this source has no transport probe");
    return;
  }
  const canonical = new URL(run.spec.origin).hostname.toLowerCase();
  const aliases = [...new Set((run.spec.aliases ?? []).map((alias) => alias.toLowerCase()))].filter(
    (alias) => alias !== canonical,
  );
  const target = `https://${canonical}/`;
  const maxHops = run.contract.transport?.max_https_redirect_hops ?? 0;
  const hosts = [canonical, ...aliases];
  await checkCertificates(run, probe, hosts);
  await checkRedirects(
    run,
    probe,
    "transport.https_enforced",
    hosts.map((host) => `http://${host}/`),
    target,
    maxHops,
  );
  const twin = apexWwwTwin(canonical, aliases);
  if (twin)
    await checkRedirects(
      run,
      probe,
      "transport.canonical_host_redirect",
      [`https://${twin}/`],
      target,
      maxHops,
    );
  else
    add(
      run,
      "transport.canonical_host_redirect",
      canonical,
      true,
      "no apex/www counterpart: a multi-label host declares none as an alias",
    );
  checkMixedContent(run, responses);
  await checkHsts(run);
}

export async function validateDiscoverability(
  source: ArtifactSource,
  spec: DiscoverabilitySiteSpec,
  loaded: LoadedCheckContract = loadCheckContract(),
): Promise<DiscoverabilityReport> {
  const run: Run = { source, spec, contract: loaded.contract, rows: [] };
  const robots = await checkRobots(run);
  const sitemapLocs = await checkSitemaps(run, robots);
  const fingerprints: string[] = [];
  const responses = await Promise.all(spec.pages.map((page) => fetchSafely(source, page.path)));
  for (const [index, page] of spec.pages.entries()) {
    const response = responses[index];
    if (page.protected) {
      checkProtected(run, page, response, sitemapLocs);
      continue;
    }
    const jsonLd = checkPublicPage(run, page, response, sitemapLocs);
    if (jsonLd) fingerprints.push(jsonLd.fingerprint);
  }
  checkConsistency(run, fingerprints);
  if (source.mode === "url") await checkTransport(run, responses);
  coverEmptyScopes(run);
  const known = new Set(loaded.contract.checks.map((check) => check.id));
  const unknown = run.rows.filter((row) => !known.has(row.check_id));
  if (unknown.length)
    throw new Error(`validator emitted checks outside the contract: ${unknown[0].check_id}`);
  const summary = {
    pass: run.rows.filter((row) => row.status === "PASS").length,
    fail: run.rows.filter((row) => row.status === "FAIL").length,
    not_run: run.rows.filter((row) => row.status === "NOT_RUN").length,
    not_run_out_of_mode: run.rows.filter((row) => row.out_of_mode === true).length,
  };
  return {
    schema: REPORT_SCHEMA,
    contract_version: loaded.contract.version,
    contract_sha256: loaded.sha256,
    mode: source.mode,
    target: source.target,
    origin: spec.origin,
    // A check the source can prove must PASS; one it cannot (out of mode) is
    // reported NOT_RUN and does not decide the status.
    status: summary.fail === 0 && summary.not_run === summary.not_run_out_of_mode ? "PASS" : "FAIL",
    summary,
    checks: run.rows,
  };
}

/** The checks in `ids` that did not pass, as `check_id subject: detail` lines. */
export function failedRows(report: DiscoverabilityReport, ids?: readonly string[]): string[] {
  return report.checks
    .filter((row) => row.status !== "PASS" && (!ids || ids.includes(row.check_id)))
    .map((row) => `${row.check_id} ${row.subject} [${row.status}]: ${row.detail}`);
}
