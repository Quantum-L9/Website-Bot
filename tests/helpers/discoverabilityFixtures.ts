// L9_META: layer=test, role=discoverability_fixtures, status=active, version=1.0.0
//
// A small site that satisfies every discoverability check, built from the
// publishing layer's own generator, plus the tools the regression tests use to
// break it one way at a time: a local HTTP server for URL mode (no live DNS)
// and an applier for the Concept D launch patch.

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { renderRobotsTxt, renderSitemapXml } from "../../src/discoverability/generate.js";
import {
  type DiscoverabilitySiteSpec,
  parseSiteSpec,
  SITE_SPEC_SCHEMA,
} from "../../src/discoverability/site-spec.js";
import {
  directorySource,
  type RedirectHop,
  type TransportProbe,
} from "../../src/discoverability/source.js";

export const ORIGIN = "https://www.example-client.com";

export function goodSpec(
  overrides: Partial<DiscoverabilitySiteSpec> = {},
): DiscoverabilitySiteSpec {
  return parseSiteSpec({
    schema: SITE_SPEC_SCHEMA,
    origin: ORIGIN,
    pages: [
      { path: "/", indexable: true },
      { path: "/services/", indexable: true },
      { path: "/contact/", indexable: true },
      { path: "/thank-you/", indexable: false },
      { path: "/account/", indexable: false, protected: true },
    ],
    organization: { name: "Example Client", url: ORIGIN, email: "hello@example-client.com" },
    website: { name: "Example Client", url: ORIGIN },
    blocked_crawlers: [],
    ...overrides,
  });
}

const BODY =
  "Example Client helps regional teams plan, build and measure their service operations. " +
  "This page explains what we do, who we work with, and how an engagement is scoped, priced " +
  "and delivered, with every claim tied to work we have already completed for clients.";

export function jsonLd(org: Record<string, unknown> = {}): string {
  const graph = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        name: "Example Client",
        url: ORIGIN,
        email: "hello@example-client.com",
        ...org,
      },
      { "@type": "WebSite", name: "Example Client", url: ORIGIN },
    ],
  };
  return `<script type="application/ld+json">${JSON.stringify(graph)}</script>`;
}

export interface PageParts {
  head?: string;
  canonical?: string | null;
  robots?: string;
  jsonld?: string;
  body?: string;
}

export function page(path: string, parts: PageParts = {}): string {
  const href = parts.canonical ?? ORIGIN + path;
  const canonical = parts.canonical === null ? "" : `<link rel="canonical" href="${href}">`;
  const robots = parts.robots ? `<meta name="robots" content="${parts.robots}">` : "";
  const nav =
    '<nav><a href="/">Home</a> <a href="/services/">Services</a> <a href="/contact/">Contact</a></nav>';
  const body = parts.body ?? `${nav}<main><h1>Page ${path}</h1><p>${BODY}</p></main>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${path}</title>${canonical}${robots}${parts.head ?? ""}${parts.jsonld ?? jsonLd()}</head><body>${body}</body></html>`;
}

export type SiteFiles = Record<string, string>;

/** Every file of a site that passes the contract (`/account/` is not served at all). */
export function goodSiteFiles(spec = goodSpec()): SiteFiles {
  return {
    "robots.txt": renderRobotsTxt(spec, "/sitemap.xml"),
    "sitemap.xml": renderSitemapXml(spec),
    "index.html": page("/"),
    "services/index.html": page("/services/"),
    "contact/index.html": page("/contact/"),
    "thank-you/index.html": page("/thank-you/", { robots: "noindex" }),
  };
}

export function writeSite(files: SiteFiles): string {
  const dir = mkdtempSync(join(tmpdir(), "discoverability-site-"));
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf-8");
  }
  return dir;
}

export type Override = (
  path: string,
  request: IncomingMessage,
) => { status: number; headers?: Record<string, string>; body?: string } | undefined;

/** Serves a site directory as a static host would, with per-path overrides. */
export async function serveSite(
  dir: string,
  override?: Override,
): Promise<{ url: string; close: () => Promise<void> }> {
  const source = directorySource(dir);
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const path = request.url ?? "/";
    const replaced = override?.(path, request);
    const reply = replaced ? Promise.resolve(replaced) : source.get(path);
    reply.then(
      (result) => {
        response.writeHead(result.status, result.headers ?? {});
        response.end(result.body ?? "");
      },
      () => {
        response.writeHead(500);
        response.end();
      },
    );
  });
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolveClose) => server.close(() => resolveClose())),
  };
}

export const CONCEPT_D_DIR = join(
  import.meta.dirname,
  "..",
  "fixtures",
  "discoverability",
  "concept-d",
);

/** Reads a ustar archive's regular files (enough for the vendored fixture). */
function untar(archive: Buffer, dir: string): void {
  let offset = 0;
  while (offset + 512 <= archive.length) {
    const header = archive.subarray(offset, offset + 512);
    const rawName = header.subarray(0, 100).toString("utf-8");
    const nul = rawName.indexOf("\0");
    const name = nul < 0 ? rawName : rawName.slice(0, nul);
    if (!name) break;
    const size = Number.parseInt(header.subarray(124, 136).toString("utf-8").trim(), 8);
    const type = String.fromCodePoint(header[156]);
    const body = archive.subarray(offset + 512, offset + 512 + size);
    if (type === "0" || type === "\0") {
      const target = join(dir, name);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, body);
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
}

/** Extracts the vendored pre-patch Concept D pages; returns the site root. */
export function extractConceptD(): string {
  const dir = mkdtempSync(join(tmpdir(), "concept-d-"));
  untar(gunzipSync(readFileSync(join(CONCEPT_D_DIR, "site-pre-patch.tar.gz"))), dir);
  return join(dir, "site");
}

interface FilePatch {
  path: string;
  hunks: Array<{ oldStart: number; lines: string[] }>;
}

function parseDiff(diff: string): FilePatch[] {
  const patches: FilePatch[] = [];
  let current: FilePatch | undefined;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      const target = line.slice(4).split("\t")[0];
      current = { path: target.split("/").slice(1).join("/"), hunks: [] };
      patches.push(current);
    } else if (line.startsWith("@@ ") && current) {
      const match = /^@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@/.exec(line);
      if (!match) throw new Error(`bad hunk header: ${line}`);
      current.hunks.push({ oldStart: Number(match[1]), lines: [] });
    } else if (current?.hunks.length && /^[ +-]/.test(line) && !line.startsWith("--- ")) {
      current.hunks.at(-1)?.lines.push(line);
    }
  }
  return patches;
}

/** Applies one diff line at `index`; returns the next index and the line-count change. */
function applyDiffLine(
  result: string[],
  line: string,
  index: number,
  path: string,
): [number, number] {
  const text = line.slice(1);
  if (line.startsWith("+")) {
    result.splice(index, 0, text);
    return [index + 1, 1];
  }
  if (result[index] !== text) throw new Error(`${path}: context mismatch at line ${index + 1}`);
  if (line.startsWith("-")) {
    result.splice(index, 1);
    return [index, -1];
  }
  return [index + 1, 0];
}

function applyHunks(original: string[], patch: FilePatch): string[] {
  const result = [...original];
  let offset = 0;
  for (const hunk of patch.hunks) {
    let index = Math.max(hunk.oldStart - 1, 0) + offset;
    for (const line of hunk.lines) {
      const [next, delta] = applyDiffLine(result, line, index, patch.path);
      index = next;
      offset += delta;
    }
  }
  return result;
}

/** Applies a `diff -ruN` unified diff to `root`, verifying every context line. */
export function applyUnifiedDiff(root: string, diff: string): void {
  for (const patch of parseDiff(diff)) {
    const target = join(root, patch.path);
    let original: string[] = [];
    try {
      original = readFileSync(target, "utf-8").split("\n");
    } catch {
      original = [];
    }
    const created = original.length === 0;
    const lines = applyHunks(created ? [] : original, patch);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, created ? `${lines.join("\n")}\n` : lines.join("\n"), "utf-8");
  }
}

/** One day in milliseconds. */
export const DAY = 86_400_000;
/** Host and www/apex twin of ORIGIN, for transport probes. */
export const TRANSPORT_HOST = "www.example-client.com";
export const TRANSPORT_TWIN = "example-client.com";

export interface TransportProbeShape {
  certificate?: Partial<Awaited<ReturnType<TransportProbe["certificate"]>>>;
  redirects?: Record<string, RedirectHop[]>;
}

/** A transport probe that answers from fixed observations: sound unless `shape` says otherwise. */
export function transportProbe(shape: TransportProbeShape = {}): TransportProbe {
  const now = Date.now();
  const redirects: Record<string, RedirectHop[]> = {
    [`http://${TRANSPORT_HOST}/`]: [
      { url: `http://${TRANSPORT_HOST}/`, status: 301, location: `https://${TRANSPORT_HOST}/` },
      { url: `https://${TRANSPORT_HOST}/`, status: 200 },
    ],
    [`http://${TRANSPORT_TWIN}/`]: [
      { url: `http://${TRANSPORT_TWIN}/`, status: 308, location: `https://${TRANSPORT_HOST}/` },
      { url: `https://${TRANSPORT_HOST}/`, status: 200 },
    ],
    [`https://${TRANSPORT_TWIN}/`]: [
      { url: `https://${TRANSPORT_TWIN}/`, status: 308, location: `https://${TRANSPORT_HOST}/` },
      { url: `https://${TRANSPORT_HOST}/`, status: 200 },
    ],
    ...shape.redirects,
  };
  return {
    certificate: () =>
      Promise.resolve({
        authorized: true,
        hostnameMatches: true,
        validFrom: new Date(now - 30 * DAY).toUTCString(),
        validTo: new Date(now + 60 * DAY).toUTCString(),
        ...shape.certificate,
      }),
    redirects: (url) => {
      const chain = redirects[url];
      return chain ? Promise.resolve(chain) : Promise.reject(new Error(`no route to ${url}`));
    },
  };
}
