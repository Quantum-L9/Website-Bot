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

export const DEPLOYMENT_PROBE_SCHEMA = "website-bot.deployment-probe/v1";
/** Vercel's Protection Bypass for Automation header. */
export const VERCEL_BYPASS_HEADER = "x-vercel-protection-bypass";

const MAX_ATTEMPTS = 3;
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
  /** Bound on one request, headers and body together. */
  requestTimeoutMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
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
  const headers: Record<string, string> = { "user-agent": "website-bot-deployment-probe/1" };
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
  const read = async (path: string): Promise<Read> => {
    let reason = "";
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(new Error(`no answer within ${requestTimeoutMs} ms`)),
        requestTimeoutMs,
      );
      let delay = attempt * 500;
      try {
        const response = await fetchImpl(`${origin}${path}`, {
          headers,
          redirect: "manual",
          signal: controller.signal,
        });
        const bytes = new Uint8Array(await response.arrayBuffer());
        const refused = protection(response, origin, Boolean(secret));
        if (refused) return { unread: refused };
        if (response.status !== 429 && response.status < 500) return { response, bytes };
        reason = `HTTP ${response.status}`;
        const retryAfter = Number(response.headers.get("retry-after") ?? 0);
        if (retryAfter > 0) delay = Math.min(retryAfter * 1_000, MAX_RETRY_DELAY_MS);
      } catch (error) {
        reason = errorText(error);
      } finally {
        clearTimeout(timer);
      }
      if (attempt < MAX_ATTEMPTS) await sleep(delay);
    }
    return { unread: `${path} could not be read after ${MAX_ATTEMPTS} attempts: ${reason}` };
  };

  const findings: string[] = [];
  const probedHeaders: ProbedHeader[] = [];
  const mismatched: ProbedFile[] = [];
  let checked = 0;
  /** A mismatch already observed stays a FAIL; without one, stopping early is NOT_RUN. */
  const report = (unread?: string): DeploymentProbeReport => ({
    schema: DEPLOYMENT_PROBE_SCHEMA,
    status: findings.length > 0 ? "FAIL" : unread ? "NOT_RUN" : "PASS",
    deploymentUrl,
    ...(unread ? { notRunReason: unread } : {}),
    headers: probedHeaders,
    files: { expected: built.length, checked, mismatched },
    findings,
  });

  // The root page first: it decides whether the deployment can be evaluated at all.
  const root = await read("/");
  if ("unread" in root) return report(root.unread);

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
    const actual = status === 200 ? sha256Bytes(served.bytes) : null;
    checked += 1;
    if (actual !== expected) {
      mismatched.push({ path: file, url: `${origin}${path}`, status, expected, actual });
      findings.push(
        status === 200
          ? `${file}: served bytes differ from the qualified build`
          : `${file}: served with HTTP ${status}`,
      );
    }
  }
  return report();
}
