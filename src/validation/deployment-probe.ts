// L9_META: layer=validation, role=deployment_probe, status=active, version=1.1.0
//
// Campaign 15 L2: what a visitor actually receives from a deployment, compared with what was
// qualified. After a deployment reaches READY, the probe requests the deployed URL and checks:
//
// - headers: every rule in the project's own vercel.json is served. For each rule it requests a
//   built path the rule's `source` matches (the root page for "/(.*)", a hashed asset for
//   "/_astro/(.*)") and requires each declared header with exactly the declared value;
// - files: every file of the built dist/ is served at its URL with byte-identical content
//   (sha256), so the deployed artifact is the qualified one. A 404.html is also what an unknown
//   path answers, with status 404;
// - compression: every text file worth compressing arrives compressed. The page-weight and
//   JavaScript budgets (ADR-0025) count these files at their compressed size, so a host that sends
//   them plain delivers a heavier page than the one that was qualified. It is always recorded, and
//   is a finding only when the caller says those budgets block;
// - redirects: every rule in vercel.json `redirects` answers 308 with exactly its destination;
// - robots, when the caller names the target: a preview serves X-Robots-Tag noindex, and the
//   production domain does not. Vercel adds the header to every deployment requested at its unique
//   URL, a production one included (vercel.com/docs/headers/response-headers#x-robots-tag, read
//   2026-12-23), so production is judged on the domain visitors use, never on that URL;
// - site addresses, when the caller names them: whether each serves this build's home page. A domain
//   can be assigned in Vercel while its DNS still points at the old site. That is an answer, not a
//   mismatch: it never fails the probe.
//
// FAIL means the deployment served something other than the qualified build. NOT_RUN means the
// probe could not read it: a protected deployment (HTTP 401 or 403, or a redirect to the Vercel
// login) without a usable bypass secret, a request that still fails, times out or answers 429 or
// 5xx after its retries, or a missing local build. Neither is ever PASS. Validation is
// observational: the probe sends GET requests only and changes nothing (L9-VALIDATION-001).

import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { sanitizeEvidenceText } from "../pipeline/evidence/EvidenceCanonicalizer.js";
import { collectRegularFiles, sha256Bytes } from "../services/hashing.js";
import { redactHeldSecrets } from "../services/secret-redaction.js";
import { isCompressible } from "./performance-budgets.js";

export const DEPLOYMENT_PROBE_SCHEMA = "website-bot.deployment-probe/v1";
/** Vercel's Protection Bypass for Automation header. */
export const VERCEL_BYPASS_HEADER = "x-vercel-protection-bypass";

/**
 * The size from which a text file must arrive compressed. A smaller one fits in one network packet
 * either way, and Vercel sends some of those plain (observed 2026-12-24).
 */
const COMPRESSED_FROM_BYTES = 1_400;

const MAX_ATTEMPTS = 3;
/** The static build's not-found page; the host serves it, with status 404, for an unknown path. */
const NOT_FOUND_FILE = "404.html";
/** Upper bound on an honoured Retry-After, so a host cannot park the stage. */
const MAX_RETRY_DELAY_MS = 30_000;

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ProbedHeader {
  source: string;
  path: string;
  key: string;
  expected: string;
  actual: string | null;
  ok: boolean;
}

export interface ProbedFile {
  path: string;
  url: string;
  status: number;
  expected: string;
  actual: string | null;
}

export interface DeploymentProbeReport {
  schema: typeof DEPLOYMENT_PROBE_SCHEMA;
  status: "PASS" | "FAIL" | "NOT_RUN";
  deploymentUrl: string;
  /** Present when the probe stopped before it could read everything it compares. */
  notRunReason?: string;
  headers: ProbedHeader[];
  files: { expected: number; checked: number; mismatched: ProbedFile[] };
  /** Text files large enough to compress, and those that arrived plain. */
  compression?: { checked: number; plain: Array<{ path: string; bytes: number }> };
  /** Every vercel.json redirect, as answered. Present when the project declares any. */
  redirects?: ProbedRedirect[];
  /** Present when the caller named the deployment's target. */
  robots?: ProbedRobots;
  /** The site's own addresses, as read by a visitor. Present when the caller named any. */
  siteAddresses?: ProbedSiteAddress[];
  findings: string[];
}

export interface ProbedSiteAddress {
  url: string;
  /**
   * It answered `/` with the bytes of the built index.html, without a redirect, and Vercel does not
   * report the deployment as staged. `detail` names what was compared.
   */
  servesBuild: boolean;
  detail: string;
}

export interface ProbedRedirect {
  path: string;
  expected: string;
  status: number;
  actual: string | null;
  ok: boolean;
}

/** Whether search engines are kept out of a preview and let into production. */
export interface ProbedRobots {
  target: "preview" | "production";
  /** Null when no address could answer for the target. */
  url: string | null;
  status: "PASS" | "FAIL" | "NOT_RUN";
  header: string | null;
  detail: string;
}

export interface DeploymentProbeOptions {
  deploymentUrl: string;
  /** The built project: its vercel.json declares the headers; dist/ holds the qualified bytes. */
  projectDir: string;
  fetchImpl?: FetchLike;
  bypassSecret?: string;
  /** Upper bound on files compared; a larger build is NOT_RUN rather than partially passed. */
  maxFiles?: number;
  /** Bound on one request, headers and body together. */
  requestTimeoutMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
  /** Whether the performance budgets refuse a release; then text that arrives plain is a finding. */
  budgetsBlock?: boolean;
  /** The deployment's target. When given, its robots header is judged. */
  target?: "preview" | "production";
  /**
   * The addresses on the site's own domain this deployment is assigned to, the declared one first.
   * Needed to judge a production target.
   */
  siteAddresses?: readonly string[];
  /**
   * Vercel's word on the deployment (`readySubstate`). While it is STAGED, production serves another
   * release, whatever that one's home page looks like.
   */
  readySubstate?: string;
}

type Served = { response: Response; bytes: Uint8Array };
type Read = Served | { unread: string };

interface HeaderRule {
  source: string;
  headers: Array<{ key: string; value: string }>;
}

/** The URL path a built file is served at: a directory index is its directory. */
export function servedPath(file: string): string {
  if (file === "index.html") return "/";
  if (file.endsWith("/index.html")) return `/${file.slice(0, -"index.html".length)}`;
  return `/${file}`;
}

/** A vercel.json `source` as an anchored matcher: only `(.*)` captures are interpreted. */
export function sourceMatcher(source: string): RegExp | undefined {
  if (!source.startsWith("/")) return undefined;
  const parts = source.split("(.*)").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (parts.some((part) => /[:(]/.test(part))) return undefined;
  return new RegExp(`^${parts.join(".*")}$`);
}

interface RedirectRule {
  source: string;
  has?: Array<{ type?: string; key?: string; value?: { eq?: string } }>;
  destination: string;
}

function readRules(
  projectDir: string,
): { headers: HeaderRule[]; redirects: RedirectRule[] } | string {
  try {
    const config = JSON.parse(readFileSync(join(projectDir, "vercel.json"), "utf8")) as {
      headers?: HeaderRule[];
      redirects?: RedirectRule[];
    };
    return {
      headers: Array.isArray(config.headers) ? config.headers : [],
      redirects: Array.isArray(config.redirects) ? config.redirects : [],
    };
  } catch (error) {
    return `vercel.json is unreadable: ${String(error).slice(0, 160)}`;
  }
}

/** The address that triggers a redirect rule: its path, and the query its `has` conditions name. */
function redirectRequest(rule: RedirectRule): string {
  const query = new URLSearchParams(
    (rule.has ?? []).map((condition): [string, string] => [
      condition.key ?? "",
      condition.value?.eq ?? "",
    ]),
  ).toString();
  return query ? `${rule.source}?${query}` : rule.source;
}

/** The path a Location header names on this origin, or the header itself when it leaves it. */
function locationPath(location: string | null, origin: string): string | null {
  if (location === null) return null;
  try {
    const url = new URL(location, origin);
    return url.origin === origin ? url.pathname : location;
  } catch {
    return location;
  }
}

/** Whether an X-Robots-Tag value keeps the page out of search results. */
export function robotsNoindex(value: string | null): boolean {
  return /(^|[\s,:])(noindex|none)([\s,]|$)/i.test(value ?? "");
}

/** A path no built site has: it must answer with the site's own not-found page. */
const UNKNOWN_PATH = "/website-bot-deployment-probe/no-such-page";

/** Where Vercel Authentication sends an anonymous visitor, when `response` is that redirect. */
function vercelLogin(response: Response, origin: string): string | undefined {
  if (response.status < 300 || response.status > 399) return undefined;
  try {
    const { hostname } = new URL(response.headers.get("location") ?? "", origin);
    return hostname === "vercel.com" || hostname.endsWith(".vercel.com") ? hostname : undefined;
  } catch {
    return undefined;
  }
}

/** Why a response is Vercel's deployment protection and not the site, or undefined. */
function protection(response: Response, origin: string, sentSecret: boolean): string | undefined {
  const login = vercelLogin(response, origin);
  if (!login && response.status !== 401 && response.status !== 403) return undefined;
  const answer = `HTTP ${response.status}${login ? `, redirected to the ${login} login` : ""}`;
  return sentSecret
    ? `the deployment is protected and refused the bypass secret (${answer})`
    : `the deployment is protected and no bypass secret was sent (${answer}); set VERCEL_AUTOMATION_BYPASS_SECRET`;
}

function notRun(deploymentUrl: string, reason: string): DeploymentProbeReport {
  return {
    schema: DEPLOYMENT_PROBE_SCHEMA,
    status: "NOT_RUN",
    deploymentUrl,
    notRunReason: reason,
    headers: [],
    files: { expected: 0, checked: 0, mismatched: [] },
    findings: [],
  };
}

const USER_AGENT = { "user-agent": "website-bot-deployment-probe/1" };

/** One GET, headers and body within `timeoutMs`. A redirect is an answer, and is not followed. */
async function getOnce(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<Served> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error(`no answer within ${timeoutMs} ms`)),
    timeoutMs,
  );
  try {
    const response = await fetchImpl(url, {
      headers,
      redirect: "manual",
      signal: controller.signal,
    });
    return { response, bytes: new Uint8Array(await response.arrayBuffer()) };
  } finally {
    clearTimeout(timer);
  }
}

/** The digest of the built home page, or undefined when there is no build to compare with. */
function homePageDigest(projectDir: string): string | undefined {
  try {
    return sha256Bytes(readFileSync(join(projectDir, "dist", "index.html")));
  } catch {
    return undefined;
  }
}

/**
 * Whether one of the site's own addresses serves this build's home page right now: one request
 * each, as a visitor, without the bypass secret. For waiting only; probeDeployment judges.
 */
export async function siteServesBuild(options: {
  projectDir: string;
  siteAddresses: readonly string[];
  fetchImpl: FetchLike;
  /** Asked before each request; at 0 no further one is made. */
  timeoutMs: () => number;
}): Promise<boolean> {
  const home = homePageDigest(options.projectDir);
  for (const address of options.siteAddresses) {
    const timeoutMs = options.timeoutMs();
    if (timeoutMs <= 0) return false;
    try {
      const { response, bytes } = await getOnce(
        options.fetchImpl,
        `${new URL(address).origin}/`,
        USER_AGENT,
        timeoutMs,
      );
      if (response.status === 200 && sha256Bytes(bytes) === home) return true;
    } catch {
      // Not serving it yet; the caller asks again.
    }
  }
  return false;
}

export async function probeDeployment(
  options: DeploymentProbeOptions,
): Promise<DeploymentProbeReport> {
  const { deploymentUrl, projectDir } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxFiles = options.maxFiles ?? 2_000;
  let origin: string;
  try {
    const url = new URL(deploymentUrl);
    if (url.protocol !== "https:") return notRun(deploymentUrl, "deployment URL is not https");
    origin = url.origin;
  } catch {
    return notRun(deploymentUrl, "deployment URL is not a URL");
  }
  const rules = readRules(projectDir);
  if (typeof rules === "string") return notRun(deploymentUrl, rules);
  let built: string[];
  try {
    const dist = join(projectDir, "dist");
    built = collectRegularFiles(dist)
      .map((path) => relative(dist, path).replaceAll("\\", "/"))
      .sort();
  } catch {
    return notRun(deploymentUrl, "no local dist/ to compare the deployment against");
  }
  if (built.length === 0) return notRun(deploymentUrl, "the local dist/ is empty");
  if (built.length > maxFiles)
    return notRun(deploymentUrl, `dist/ holds ${built.length} files, above the ${maxFiles} cap`);

  const secret = options.bypassSecret?.trim();
  const headers: Record<string, string> = { ...USER_AGENT };
  if (secret) headers[VERCEL_BYPASS_HEADER] = secret;
  try {
    new Headers(headers);
  } catch {
    // The error quotes the value, so it is not repeated.
    return notRun(
      deploymentUrl,
      "VERCEL_AUTOMATION_BYPASS_SECRET is not a valid header value (it must be one line)",
    );
  }
  const errorText = (error: unknown) =>
    sanitizeEvidenceText(redactHeldSecrets(String(error), secret ? [secret] : [])).slice(0, 160);
  const requestTimeoutMs = options.requestTimeoutMs ?? 20_000;
  const sleep =
    options.sleep ?? ((milliseconds) => new Promise((done) => setTimeout(done, milliseconds)));

  /** One GET with its retries. `unread` says why the deployment's answer could not be judged. */
  const read = async (path: string, base = origin, sent = headers): Promise<Read> => {
    let reason = "";
    // The bypass secret goes along, so a path must never turn into another host.
    const target = `${base}${path}`;
    if (!URL.canParse(target) || new URL(target).origin !== new URL(base).origin)
      return { unread: `${path} is not a path of ${base}` };
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      let delay = attempt * 500;
      try {
        const served = await getOnce(fetchImpl, `${base}${path}`, sent, requestTimeoutMs);
        const { response } = served;
        const refused = protection(response, base, sent[VERCEL_BYPASS_HEADER] !== undefined);
        if (refused) return { unread: refused };
        if (response.status !== 429 && response.status < 500) return served;
        reason = `HTTP ${response.status}`;
        const retryAfter = Number(response.headers.get("retry-after") ?? 0);
        if (retryAfter > 0) delay = Math.min(retryAfter * 1_000, MAX_RETRY_DELAY_MS);
      } catch (error) {
        reason = errorText(error);
      }
      if (attempt < MAX_ATTEMPTS) await sleep(delay);
    }
    return { unread: `${path} could not be read after ${MAX_ATTEMPTS} attempts: ${reason}` };
  };

  const findings: string[] = [];
  const probedHeaders: ProbedHeader[] = [];
  const mismatched: ProbedFile[] = [];
  const redirects: ProbedRedirect[] = [];
  let robots: ProbedRobots | undefined;
  const siteAddresses: ProbedSiteAddress[] = [];
  const compression = { checked: 0, plain: [] as Array<{ path: string; bytes: number }> };
  let checked = 0;
  /** A mismatch already observed stays a FAIL; without one, stopping early is NOT_RUN. */
  const report = (unread?: string): DeploymentProbeReport => ({
    schema: DEPLOYMENT_PROBE_SCHEMA,
    status: findings.length > 0 ? "FAIL" : unread ? "NOT_RUN" : "PASS",
    deploymentUrl,
    ...(unread ? { notRunReason: unread } : {}),
    headers: probedHeaders,
    files: { expected: built.length, checked, mismatched },
    compression,
    ...(rules.redirects.length > 0 ? { redirects } : {}),
    ...(robots ? { robots } : {}),
    ...(siteAddresses.length > 0 ? { siteAddresses } : {}),
    findings,
  });

  /**
   * The site's own addresses, in order, until one serves this build: read without the bypass
   * secret, as a visitor reads them. Returns the answer production is judged on, which is the
   * serving address's, or else the first one's.
   */
  const readSiteAddresses = async (): Promise<{ url: string; served: Read } | undefined> => {
    const home = homePageDigest(projectDir);
    let first: { url: string; served: Read } | undefined;
    for (const address of options.siteAddresses ?? []) {
      const url = new URL(address).origin;
      const served = await read("/", url, USER_AGENT);
      first ??= { url, served };
      let detail: string;
      if ("unread" in served) detail = served.unread;
      else if (served.response.status !== 200) {
        const location = served.response.headers.get("location");
        detail = `it answers HTTP ${served.response.status}${location ? `, a redirect to ${errorText(location)}` : ""}`;
      } else if (sha256Bytes(served.bytes) !== home)
        detail =
          "it serves another home page than this build's; its DNS may still name the old site";
      else if (options.readySubstate === "STAGED")
        detail =
          "it serves this build's home page, but Vercel reports the deployment as STAGED, so production serves another release with the same home page";
      else {
        siteAddresses.push({
          url,
          servesBuild: true,
          detail: options.readySubstate
            ? `it serves this build's home page, and Vercel reports the deployment as ${options.readySubstate}`
            : "it serves this build's home page; only that page was compared, because Vercel reported no readySubstate",
        });
        return { url, served };
      }
      siteAddresses.push({ url, servesBuild: false, detail });
    }
    return first;
  };

  /** Whether production, on the domain visitors use, keeps search engines out. */
  const production = (site: { url: string; served: Read } | undefined): ProbedRobots => {
    const notRunRobots = (detail: string): ProbedRobots => ({
      target: "production",
      url: site?.url ?? null,
      status: "NOT_RUN",
      header: null,
      detail,
    });
    if (!site)
      return notRunRobots(
        "the deployment is not assigned to the site's production domain, and Vercel marks every other address of it noindex",
      );
    const { url, served } = site;
    if ("unread" in served) return notRunRobots(served.unread);
    if (served.response.status !== 200)
      return notRunRobots(`the production domain answered HTTP ${served.response.status}`);
    // The headers of another site say nothing about this one.
    const address = siteAddresses.find((judged) => judged.url === url);
    if (!address?.servesBuild)
      return notRunRobots(
        `the production domain is not serving this build: ${address?.detail ?? "not read"}`,
      );
    const header = served.response.headers.get("x-robots-tag");
    const blocked = robotsNoindex(header);
    return {
      target: "production",
      url,
      status: blocked ? "FAIL" : "PASS",
      header,
      detail: blocked
        ? "the production domain asks search engines not to index the site"
        : "the production domain serves no noindex",
    };
  };

  // The root page first: it decides whether the deployment can be evaluated at all.
  const root = await read("/");
  // A visitor can read the site's own domain even where the deployment's own URL is protected.
  const site = await readSiteAddresses();
  if ("unread" in root) return report(root.unread);

  if (options.target === "production") robots = production(site);
  else if (options.target === "preview") {
    const header = root.response.headers.get("x-robots-tag");
    const kept = robotsNoindex(header);
    robots = {
      target: "preview",
      url: origin,
      status: kept ? "PASS" : "FAIL",
      header,
      detail: kept
        ? "the preview asks search engines not to index it"
        : "the preview serves no X-Robots-Tag noindex, so a search engine may index it",
    };
  }
  if (robots?.status === "FAIL") findings.push(`robots: ${robots.detail}`);

  const responses = new Map<string, Response>([["/", root.response]]);
  for (const rule of rules.headers) {
    const matcher = sourceMatcher(rule.source);
    if (!matcher) {
      findings.push(`unsupported vercel.json source pattern: ${rule.source}`);
      continue;
    }
    const paths = built.map(servedPath);
    const path =
      paths.includes("/") && matcher.test("/") ? "/" : paths.find((p) => matcher.test(p));
    if (!path) {
      findings.push(`no built path matches vercel.json source ${rule.source}`);
      continue;
    }
    let response = responses.get(path);
    if (!response) {
      const served = await read(path);
      if ("unread" in served) return report(served.unread);
      response = served.response;
      responses.set(path, response);
    }
    for (const { key, value } of rule.headers) {
      const actual = response.headers.get(key);
      const ok = actual !== null && actual.trim() === value.trim();
      probedHeaders.push({ source: rule.source, path, key, expected: value, actual, ok });
      if (!ok)
        findings.push(
          `${path}: ${key} ${actual === null ? "is not served" : `is served as ${actual}`}`,
        );
    }
  }

  for (const file of built) {
    const path = servedPath(file);
    const expected = sha256Bytes(readFileSync(join(projectDir, "dist", file)));
    const served = path === "/" ? root : await read(path);
    if ("unread" in served) return report(served.unread);
    const { status } = served.response;
    // The not-found page may answer its own address with either status; its bytes decide.
    const answered = status === 200 || (file === NOT_FOUND_FILE && status === 404);
    const actual = answered ? sha256Bytes(served.bytes) : null;
    checked += 1;
    if (answered && isCompressible(file) && served.bytes.length >= COMPRESSED_FROM_BYTES) {
      compression.checked += 1;
      const encoding = served.response.headers.get("content-encoding")?.trim() ?? "";
      if (encoding === "" || encoding === "identity") {
        const { length } = served.bytes;
        compression.plain.push({ path: file, bytes: length });
        if (options.budgetsBlock)
          findings.push(`${file}: ${length} bytes of text arrive uncompressed`);
      }
    }
    if (actual !== expected) {
      mismatched.push({ path: file, url: `${origin}${path}`, status, expected, actual });
      findings.push(
        answered
          ? `${file}: served bytes differ from the qualified build`
          : `${file}: served with HTTP ${status}`,
      );
    }
  }
  if (built.includes(NOT_FOUND_FILE)) {
    const served = await read(UNKNOWN_PATH);
    if ("unread" in served) return report(served.unread);
    const page = sha256Bytes(readFileSync(join(projectDir, "dist", NOT_FOUND_FILE)));
    if (served.response.status !== 404)
      findings.push(`an unknown path answers HTTP ${served.response.status}, not 404`);
    else if (sha256Bytes(served.bytes) !== page)
      findings.push("an unknown path does not answer with the site's own 404.html");
  }
  for (const rule of rules.redirects) {
    const path = redirectRequest(rule);
    const served = await read(path);
    if ("unread" in served) return report(served.unread);
    const { status } = served.response;
    const actual = locationPath(served.response.headers.get("location"), origin);
    const ok = status === 308 && actual === rule.destination;
    redirects.push({ path, expected: rule.destination, status, actual, ok });
    if (!ok)
      findings.push(
        `${path}: answers HTTP ${status}${actual ? ` to ${actual}` : ""}, not a permanent redirect to ${rule.destination}`,
      );
  }
  return report(robots?.status === "NOT_RUN" ? `robots: ${robots.detail}` : undefined);
}
