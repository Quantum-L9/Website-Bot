// L9_META: layer=validation, role=deployment_probe, status=active, version=1.0.0
//
// Campaign 15 L2: what a visitor actually receives from a deployment, compared with what was
// qualified. After a deployment reaches READY, the probe requests the deployed URL and checks:
//
// - headers: every rule in the project's own vercel.json is served. For each rule it requests a
//   built path the rule's `source` matches (the root page for "/(.*)", a hashed asset for
//   "/_astro/(.*)") and requires each declared header with exactly the declared value;
// - files: every file of the built dist/ is served at its URL with byte-identical content
//   (sha256), so the deployed artifact is the qualified one.
//
// A protected preview that answers 401/403 without a usable bypass secret, an unreachable host,
// or a missing local build is NOT_RUN, never PASS. Validation is observational: the probe sends
// GET requests only and changes nothing (L9-VALIDATION-001).

import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { collectRegularFiles, sha256Bytes } from "../services/hashing.js";

export const DEPLOYMENT_PROBE_SCHEMA = "website-bot.deployment-probe/v1";
/** Vercel's Protection Bypass for Automation header. */
export const VERCEL_BYPASS_HEADER = "x-vercel-protection-bypass";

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
  status: number | null;
  expected: string;
  actual: string | null;
}

export interface DeploymentProbeReport {
  schema: typeof DEPLOYMENT_PROBE_SCHEMA;
  status: "PASS" | "FAIL" | "NOT_RUN";
  deploymentUrl: string;
  /** Present when the probe could not be evaluated. */
  notRunReason?: string;
  headers: ProbedHeader[];
  files: { expected: number; checked: number; mismatched: ProbedFile[] };
  findings: string[];
}

export interface DeploymentProbeOptions {
  deploymentUrl: string;
  /** The built project: its vercel.json declares the headers; dist/ holds the qualified bytes. */
  projectDir: string;
  fetchImpl?: FetchLike;
  bypassSecret?: string;
  /** Upper bound on files compared; a larger build is NOT_RUN rather than partially passed. */
  maxFiles?: number;
}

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

function readRules(projectDir: string): HeaderRule[] | string {
  try {
    const config = JSON.parse(readFileSync(join(projectDir, "vercel.json"), "utf8")) as {
      headers?: HeaderRule[];
    };
    return Array.isArray(config.headers) ? config.headers : [];
  } catch (error) {
    return `vercel.json is unreadable: ${String(error).slice(0, 160)}`;
  }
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

  const headers: Record<string, string> = { "user-agent": "website-bot-deployment-probe/1" };
  if (options.bypassSecret) headers[VERCEL_BYPASS_HEADER] = options.bypassSecret;
  const get = async (path: string) => {
    const response = await fetchImpl(`${origin}${path}`, { headers, redirect: "manual" });
    return { response, bytes: new Uint8Array(await response.arrayBuffer()) };
  };

  // The root page first: it decides whether the deployment can be evaluated at all.
  let root: Awaited<ReturnType<typeof get>>;
  try {
    root = await get("/");
  } catch (error) {
    return notRun(deploymentUrl, `request failed: ${String(error).slice(0, 160)}`);
  }
  if (root.response.status === 401 || root.response.status === 403)
    return notRun(
      deploymentUrl,
      options.bypassSecret
        ? `the deployment refused the bypass secret (HTTP ${root.response.status})`
        : `the deployment is protected (HTTP ${root.response.status}); set VERCEL_AUTOMATION_BYPASS_SECRET`,
    );

  const findings: string[] = [];
  const probedHeaders: ProbedHeader[] = [];
  const responses = new Map<string, Response>([["/", root.response]]);
  for (const rule of rules) {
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
      try {
        response = (await get(path)).response;
        responses.set(path, response);
      } catch (error) {
        return notRun(deploymentUrl, `request for ${path} failed: ${String(error).slice(0, 160)}`);
      }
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

  const mismatched: ProbedFile[] = [];
  let checked = 0;
  for (const file of built) {
    const path = servedPath(file);
    const expected = sha256Bytes(readFileSync(join(projectDir, "dist", file)));
    let status: number | null = null;
    let actual: string | null = null;
    try {
      const { response, bytes } = path === "/" ? root : await get(path);
      status = response.status;
      if (response.status === 200) actual = sha256Bytes(bytes);
    } catch {
      // recorded below as an unreachable file
    }
    checked += 1;
    if (status !== 200 || actual !== expected) {
      mismatched.push({ path: file, url: `${origin}${path}`, status, expected, actual });
      findings.push(
        status === 200
          ? `${file}: served bytes differ from the qualified build`
          : `${file}: served with ${status === null ? "no response" : `HTTP ${status}`}`,
      );
    }
  }

  return {
    schema: DEPLOYMENT_PROBE_SCHEMA,
    status: findings.length === 0 ? "PASS" : "FAIL",
    deploymentUrl,
    headers: probedHeaders,
    files: { expected: built.length, checked, mismatched },
    findings,
  };
}
