// L9_META: layer=discoverability, role=artifact_source, status=active, version=1.0.0
//
// The two places the validator reads a site from. Both answer the same
// question (what does an anonymous GET of this path return?) so every check
// runs unchanged against a built directory and a deployed base URL.

import { lookup } from "node:dns/promises";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { assertUrlAllowed, isForbiddenAddress, UrlPolicyError } from "../ingestion/UrlPolicy.js";
import type { SourceMode } from "./contract.js";

export interface ArtifactResponse {
  status: number;
  /** Lower-cased header names. */
  headers: Record<string, string>;
  body: string;
}

export interface GetOptions {
  /** Follow redirects (robots.txt and sitemaps). Pages are never followed: a redirect is observed. */
  follow?: boolean;
}

export interface ArtifactSource {
  mode: SourceMode;
  target: string;
  get(path: string, options?: GetOptions): Promise<ArtifactResponse>;
}

interface StaticHeaderRule {
  source: string;
  headers: Array<{ key: string; value: string }>;
}

function readHeaderRules(dir: string): StaticHeaderRule[] {
  const configPath = join(dir, "vercel.json");
  if (!existsSync(configPath)) return [];
  const config = JSON.parse(readFileSync(configPath, "utf-8")) as { headers?: StaticHeaderRule[] };
  return Array.isArray(config.headers) ? config.headers : [];
}

function headersFor(rules: StaticHeaderRule[], path: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const rule of rules) {
    if (rule.source !== path && rule.source !== "/(.*)") continue;
    for (const header of rule.headers) headers[header.key.toLowerCase()] = header.value;
  }
  return headers;
}

function fileFor(dir: string, path: string): string | undefined {
  const clean = decodeURIComponent(path.split(/[?#]/)[0]);
  const candidates = clean.endsWith("/")
    ? [`${clean}index.html`]
    : [clean, `${clean}.html`, `${clean}/index.html`];
  for (const candidate of candidates) {
    // Confine every request to the served directory: `..` cannot escape it.
    const file = resolve(dir, `.${candidate}`);
    if (!file.startsWith(`${dir}${sep}`)) return undefined;
    if (existsSync(file) && statSync(file).isFile()) return file;
  }
  return undefined;
}

/**
 * A built output directory as a static host serves it. Response headers come
 * from a `vercel.json` `headers` block in the directory, when there is one.
 */
export function directorySource(dir: string): ArtifactSource {
  const root = resolve(dir);
  const rules = readHeaderRules(root);
  return {
    mode: "directory",
    target: root,
    get(path) {
      const file = fileFor(root, path);
      if (!file) return Promise.resolve({ status: 404, headers: {}, body: "" });
      return Promise.resolve({
        status: 200,
        headers: headersFor(rules, path),
        body: readFileSync(file, "utf-8"),
      });
    },
  };
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
type ResolveHost = (hostname: string) => Promise<string[]>;

export interface UrlSourceOptions {
  fetchImpl?: FetchLike;
  /** Hosts besides the base URL's host that a redirect may reach: the origin and declared aliases. */
  allowedHosts?: readonly string[];
  /** Tests only: permit loopback hosts over http (local servers). Never set in production paths. */
  allowLoopbackForTests?: boolean;
  resolveHost?: ResolveHost;
  maxRedirects?: number;
}

export const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

async function resolveWithDns(hostname: string): Promise<string[]> {
  const records = await lookup(hostname, { all: true });
  return records.map((record) => record.address);
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "localhost" || host === "[::1]" || host === "::1" || host.startsWith("127.");
}

/**
 * Every outbound request in URL mode passes the ingestion SSRF policy
 * (src/ingestion/UrlPolicy.ts): no forbidden host or address literal, https
 * only, the host must be the base host or a declared one, and every resolved
 * address is checked. The only exception is loopback in tests, by explicit flag.
 */
async function guard(
  url: URL,
  hosts: ReadonlySet<string>,
  options: UrlSourceOptions,
): Promise<void> {
  const loopback = options.allowLoopbackForTests === true && isLoopbackHost(url.hostname);
  if (!loopback) {
    assertUrlAllowed(url.href);
    if (url.protocol !== "https:")
      throw new UrlPolicyError(`https only: ${url.href}`, "forbidden-protocol");
  }
  if (!hosts.has(url.host.toLowerCase()))
    throw new UrlPolicyError(`Host is not the origin or a declared alias: ${url.host}`, "off-site");
  if (loopback) return;
  const addresses = await (options.resolveHost ?? resolveWithDns)(url.hostname);
  const forbidden = addresses.filter((address) => isForbiddenAddress(address));
  if (addresses.length === 0 || forbidden.length > 0)
    throw new UrlPolicyError(
      `${url.hostname} resolves to a forbidden or no address: ${forbidden.join(", ") || "none"}`,
      "forbidden-address",
    );
}

async function toArtifactResponse(response: Response): Promise<ArtifactResponse> {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  return { status: response.status, headers, body: await response.text() };
}

/**
 * A deployed site, requested anonymously: no cookies and no credentials.
 * Redirects are followed by hand, only when asked (robots.txt, sitemaps), at
 * most MAX_REDIRECTS hops, and the guard runs again on every hop. A page's own
 * redirect is observed, not followed.
 */
export function urlSource(baseUrl: string, options: UrlSourceOptions = {}): ArtifactSource {
  const baseUrlParsed = new URL(baseUrl);
  const base = baseUrlParsed.origin;
  const hosts = new Set(
    [baseUrlParsed.host, ...(options.allowedHosts ?? [])].map((host) => host.toLowerCase()),
  );
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  return {
    mode: "url",
    target: base,
    async get(path, getOptions = {}) {
      let url = new URL(path, base);
      for (let hop = 0; ; hop += 1) {
        await guard(url, hosts, options);
        const response = await fetchImpl(url.href, {
          method: "GET",
          redirect: "manual",
          credentials: "omit",
          headers: { "user-agent": "L9-Discoverability-Verifier/1.0" },
        });
        const location = response.headers.get("location");
        if (!getOptions.follow || !REDIRECT_STATUSES.has(response.status) || !location)
          return toArtifactResponse(response);
        if (hop >= maxRedirects)
          throw new UrlPolicyError(
            `more than ${maxRedirects} redirects from ${path}`,
            "redirect-limit",
          );
        url = new URL(location, url);
      }
    },
  };
}
