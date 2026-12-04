// L9_META: layer=discoverability, role=artifact_source, status=active, version=1.0.0
//
// The two places the validator reads a site from. Both answer the same
// question (what does an anonymous GET of this path return?) so every check
// runs unchanged against a built directory and a deployed base URL.

import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { SourceMode } from "./contract.js";

export interface ArtifactResponse {
  status: number;
  /** Lower-cased header names. */
  headers: Record<string, string>;
  body: string;
}

export interface ArtifactSource {
  mode: SourceMode;
  target: string;
  get(path: string): Promise<ArtifactResponse>;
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

/**
 * A deployed site, requested anonymously: no cookies, no credentials, and no
 * redirect followed, so a login redirect or a canonical redirect is observed.
 */
export function urlSource(baseUrl: string, fetchImpl: FetchLike = fetch): ArtifactSource {
  const base = new URL(baseUrl).origin;
  return {
    mode: "url",
    target: base,
    async get(path) {
      const response = await fetchImpl(`${base}${path}`, {
        method: "GET",
        redirect: "manual",
        credentials: "omit",
        headers: { "user-agent": "L9-Discoverability-Verifier/1.0" },
      });
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      return { status: response.status, headers, body: await response.text() };
    },
  };
}
