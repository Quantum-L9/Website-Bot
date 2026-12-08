// L9_META: layer=script, role=c11_fundamentals_evidence_harness, status=active, version=1.0.0
//
// Campaign 11 lane L5 (witnesses W6, W7): one local, offline evidence harness.
//
//   npm run c11:evidence -- --site <name> --out <dir>
//       (--realized <astro tree> | --dist <built dir> | --dist-archive <tar.gz> [--archive-root <dir>])
//       [--site-spec <json> | --semantic-spec <yaml>] [--label <text>] [--viewports desktop,mobile]
//
// It builds a realized tree in a scratch copy (or takes an already-built
// site), then runs the repository's EXISTING validators over the result and
// writes committed evidence:
//
//   discoverability-report.json   src/discoverability/validate.ts, directory mode
//   rendered-site-validation.json src/validation/rendered-site.ts (PlaywrightSiteRenderer)
//   axe.json                      @axe-core/playwright, WCAG 2.0/2.1/2.2 A and AA tags
//   lab-vitals.json               lab LCP and CLS in headless Chromium ("kind": "lab")
//   screenshots/                  desktop and mobile per route, from the renderer
//   run.json                      commands, revision, input digests, tool versions
//
// Every evidence file carries the digests of its inputs. A FAIL is evidence:
// this harness never relaxes a check, never repairs the subject, and never
// coerces a missing result to success (L9-VALIDATION-001, L9-UNKNOWN-001).
// Browser pages it drives itself reach 127.0.0.1 only; any other request is
// aborted and recorded. It exits 1 when any gate is not PASS.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import AxeBuilder from "@axe-core/playwright";
import { type Browser, chromium, type Page } from "playwright";
import sharp from "sharp";
import { parse as parseYaml } from "yaml";
import { loadCheckContract } from "../../src/discoverability/contract.js";
import {
  type DiscoverabilitySiteSpec,
  parseSiteSpec,
  siteSpecFromDomainSpec,
} from "../../src/discoverability/site-spec.js";
import { directorySource } from "../../src/discoverability/source.js";
import { validateDiscoverability } from "../../src/discoverability/validate.js";
import type { DomainSpec } from "../../src/pipeline/BuildContext.js";
import {
  DEFAULT_RENDER_VIEWPORTS,
  PlaywrightSiteRenderer,
  type RenderRouteSpec,
  type RenderViewport,
  type SiteRenderer,
  StaticDistServer,
} from "../../src/validation/rendered-site.js";

export const EVIDENCE_SCHEMA = "website-bot.c11-evidence/v1" as const;
export const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The axe-core tags that select WCAG 2.2 Level A and AA rules (OD-7). */
export const AXE_WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] as const;

/** Directories never part of a realized tree's identity or its scratch copy. */
const TREE_EXCLUDES = new Set(["node_modules", "dist", ".astro"]);

export type GateStatus = "PASS" | "FAIL" | "NOT_RUN";

/* ------------------------------------------------------------------ */
/* Digests                                                             */
/* ------------------------------------------------------------------ */

export function sha256(data: string | Buffer): string {
  return `sha256:${createHash("sha256").update(data).digest("hex")}`;
}

export interface TreeDigest {
  sha256: string;
  files: number;
}

/** Sorted relative paths of every regular file under `dir` (excluded dirs skipped). */
export function listTree(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!TREE_EXCLUDES.has(entry.name)) walk(join(current, entry.name));
      } else if (entry.isFile()) {
        out.push(relative(dir, join(current, entry.name)).split(sep).join("/"));
      }
    }
  };
  walk(dir);
  return out.sort();
}

/**
 * Digest of a directory: sha256 over `path NUL sha256(file) LF` for every
 * file in sorted order, so a rename, an edit, an addition or a removal all
 * change it, and the result does not depend on the filesystem's listing order.
 */
export function treeDigest(dir: string): TreeDigest {
  const files = listTree(dir);
  const hash = createHash("sha256");
  for (const file of files) {
    const fileHash = createHash("sha256")
      .update(readFileSync(join(dir, file)))
      .digest("hex");
    hash.update(`${file}\0${fileHash}\n`);
  }
  return { sha256: `sha256:${hash.digest("hex")}`, files: files.length };
}

function fileDigest(path: string): string {
  return sha256(readFileSync(path));
}

/** A path as recorded in evidence: repository-relative when inside it. */
export function displayPath(path: string): string {
  const absolute = resolve(path);
  const rel = relative(REPOSITORY_ROOT, absolute);
  return rel && !rel.startsWith("..") && !rel.startsWith(sep) ? rel.split(sep).join("/") : absolute;
}

/* ------------------------------------------------------------------ */
/* Lab vitals                                                          */
/* ------------------------------------------------------------------ */

export interface LayoutShift {
  value: number;
  time: number;
}

/**
 * Cumulative Layout Shift as Chromium defines it: the largest session window,
 * where a window closes after a 1 s gap between shifts or at 5 s total.
 * Shifts after recent input are excluded before this function is called.
 */
export function clsFromShifts(shifts: readonly LayoutShift[]): number {
  let best = 0;
  let current = 0;
  let windowStart = Number.NEGATIVE_INFINITY;
  let previous = Number.NEGATIVE_INFINITY;
  for (const shift of [...shifts].sort((a, b) => a.time - b.time)) {
    if (shift.time - previous > 1000 || shift.time - windowStart > 5000) {
      current = 0;
      windowStart = shift.time;
    }
    current += shift.value;
    previous = shift.time;
    best = Math.max(best, current);
  }
  return Number(best.toFixed(6));
}

/** Installed before the page's own code; buffered observers also see earlier entries. */
const VITALS_INIT_SCRIPT = `(() => {
  if (window.__c11Vitals) return;
  const state = { lcp: null, lcp_element: null, lcp_size: null, shifts: [], errors: [] };
  Object.defineProperty(window, "__c11Vitals", { value: state });
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        state.lcp = entry.renderTime || entry.loadTime || entry.startTime;
        state.lcp_size = entry.size;
        const el = entry.element;
        state.lcp_element = el ? el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") : null;
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch (error) { state.errors.push("lcp: " + String(error)); }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) state.shifts.push({ value: entry.value, time: entry.startTime });
      }
    }).observe({ type: "layout-shift", buffered: true });
  } catch (error) { state.errors.push("cls: " + String(error)); }
})();`;

const VITALS_READ_EXPRESSION = `(() => {
  const state = window.__c11Vitals;
  const nav = performance.getEntriesByType("navigation")[0];
  return {
    lcp: state ? state.lcp : null,
    lcp_element: state ? state.lcp_element : null,
    lcp_size: state ? state.lcp_size : null,
    shifts: state ? state.shifts : [],
    errors: state ? state.errors : ["vitals observer not installed"],
    dom_content_loaded_ms: nav ? nav.domContentLoadedEventEnd : null,
    load_ms: nav ? nav.loadEventEnd : null,
    transfer_bytes: performance.getEntriesByType("resource").reduce((sum, r) => sum + (r.transferSize || 0), nav ? nav.transferSize || 0 : 0),
  };
})()`;

interface RawVitals {
  lcp: number | null;
  lcp_element: string | null;
  lcp_size: number | null;
  shifts: LayoutShift[];
  errors: string[];
  dom_content_loaded_ms: number | null;
  load_ms: number | null;
  transfer_bytes: number;
}

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

export type SourceKind = "realized-tree" | "dist-dir" | "dist-archive";

export interface EvidenceOptions {
  site: string;
  outDir: string;
  /** Exactly one of realized / dist / distArchive. */
  realized?: string;
  dist?: string;
  distArchive?: string;
  /** Directory inside the archive that is the site root (Concept D: `site`). */
  archiveRoot?: string;
  siteSpec?: string;
  semanticSpec?: string;
  label?: string;
  viewports?: readonly RenderViewport[];
  /** Milliseconds to let the page settle after `load` before vitals are read. */
  settleMs?: number;
  /**
   * Seams for the two browser-driven passes. Production uses the repository's
   * PlaywrightSiteRenderer and this module's loopback-only browser pass; unit
   * tests inject fakes, as tests/unit does for every real-browser path.
   */
  deps?: EvidenceDeps;
}

export type BrowserPass = (
  distDir: string,
  routes: readonly RenderRouteSpec[],
  viewports: readonly RenderViewport[],
  settleMs: number,
) => Promise<BrowserPassResult>;

export interface EvidenceDeps {
  renderer?: SiteRenderer;
  browserPass?: BrowserPass;
}

interface InputRecord {
  kind: string;
  path: string;
  sha256: string;
  files?: number;
  version?: string;
}

interface ResolvedSpec {
  spec: DiscoverabilitySiteSpec;
  routes: RenderRouteSpec[];
  input: InputRecord;
  compileResult?: InputRecord;
}

function readYaml(path: string): unknown {
  return parseYaml(readFileSync(path, "utf-8"));
}

/** The compile-result receipt the compiler writes beside a realized tree. */
function compileResultFor(realized: string): string | undefined {
  const candidate = `${resolve(realized)}.compile-result.yaml`;
  return existsSync(candidate) ? candidate : undefined;
}

function routesFromDomainSpec(domain: DomainSpec): RenderRouteSpec[] {
  return domain.routes.map((route) => ({
    slug: route.slug,
    title: route.title ?? route.slug,
    noindex: route.noindex === true,
  }));
}

function routesFromSiteSpec(spec: DiscoverabilitySiteSpec): RenderRouteSpec[] {
  return spec.pages
    .filter((page) => !page.protected)
    .map((page) => ({
      slug: page.path === "/" ? "/" : page.path.replace(/\/$/, ""),
      title: page.path,
      noindex: !page.indexable,
    }));
}

/**
 * The accepted artifact that says what the site must be. Expectations come
 * from an input the site did not produce (L9-CORRECTNESS-001): an explicit
 * site spec, an explicit semantic spec, or the semantic spec the realized
 * tree's compile-result names (digest-checked against that receipt).
 */
export function resolveSpec(options: EvidenceOptions): ResolvedSpec {
  if (options.siteSpec && options.semanticSpec)
    throw new Error("give at most one of --site-spec and --semantic-spec");
  if (options.siteSpec) {
    const path = resolve(options.siteSpec);
    const spec = parseSiteSpec(JSON.parse(readFileSync(path, "utf-8")));
    return {
      spec,
      routes: routesFromSiteSpec(spec),
      input: {
        kind: "discoverability-site-spec",
        path: displayPath(path),
        sha256: fileDigest(path),
      },
    };
  }
  let semanticPath = options.semanticSpec ? resolve(options.semanticSpec) : undefined;
  let compileResult: InputRecord | undefined;
  if (!semanticPath && options.realized) {
    const receiptPath = compileResultFor(options.realized);
    if (!receiptPath)
      throw new Error(
        `no --site-spec or --semantic-spec, and no compile-result beside ${options.realized}`,
      );
    type SpecRef = { path?: string; digest?: string };
    const receipt = readYaml(receiptPath) as {
      semantic_spec?: SpecRef;
      provenance?: { semantic_spec?: SpecRef };
    };
    const ref = receipt.provenance?.semantic_spec ?? receipt.semantic_spec;
    const named = ref?.path;
    if (!named) throw new Error(`${receiptPath} names no semantic_spec.path`);
    semanticPath = resolve(REPOSITORY_ROOT, named);
    const actual = fileDigest(semanticPath);
    if (ref?.digest && ref.digest !== actual)
      throw new Error(
        `semantic spec ${named} is ${actual}, but ${basename(receiptPath)} records ${ref.digest}`,
      );
    compileResult = {
      kind: "compile-result",
      path: displayPath(receiptPath),
      sha256: fileDigest(receiptPath),
    };
  }
  if (!semanticPath) throw new Error("an expectation is required: --site-spec or --semantic-spec");
  const document = readYaml(semanticPath) as { body?: DomainSpec; revision?: string };
  if (!document?.body) throw new Error(`${semanticPath} has no body`);
  return {
    spec: siteSpecFromDomainSpec(document.body),
    routes: routesFromDomainSpec(document.body),
    input: {
      kind: "semantic-spec",
      path: displayPath(semanticPath),
      sha256: fileDigest(semanticPath),
      ...(document.revision ? { version: document.revision } : {}),
    },
    ...(compileResult ? { compileResult } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Build                                                               */
/* ------------------------------------------------------------------ */

interface CommandRecord {
  command: string;
  cwd: string;
  exit_code: number | null;
  duration_ms: number;
  output_tail?: string;
}

function run(command: string, args: string[], cwd: string, commands: CommandRecord[]): boolean {
  const started = Date.now();
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf-8",
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1", npm_config_update_notifier: "false" },
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}${result.error ? String(result.error) : ""}`;
  const record: CommandRecord = {
    command: [command, ...args].join(" "),
    cwd: "<scratch>",
    exit_code: result.status,
    duration_ms: Date.now() - started,
  };
  if (result.status !== 0) record.output_tail = output.slice(-4000);
  commands.push(record);
  return result.status === 0;
}

interface PreparedSite {
  distDir: string;
  source: InputRecord;
  built: boolean;
  buildError?: string;
  astroVersion?: string;
}

function prepareSite(
  options: EvidenceOptions,
  scratch: string,
  commands: CommandRecord[],
): PreparedSite {
  const given = [options.realized, options.dist, options.distArchive].filter(Boolean).length;
  if (given !== 1) throw new Error("give exactly one of --realized, --dist and --dist-archive");
  if (options.dist) {
    const path = resolve(options.dist);
    const digest = treeDigest(path);
    return {
      distDir: path,
      built: false,
      source: { kind: "dist-dir", path: displayPath(path), ...digest },
    };
  }
  if (options.distArchive) {
    const path = resolve(options.distArchive);
    const extracted = join(scratch, "archive");
    mkdirSync(extracted, { recursive: true });
    if (!run("tar", ["-xzf", path, "-C", extracted], scratch, commands))
      throw new Error(`could not extract ${path}`);
    const root = join(extracted, options.archiveRoot ?? "");
    if (!existsSync(root) || !statSync(root).isDirectory())
      throw new Error(`archive root ${options.archiveRoot ?? "."} is not a directory in ${path}`);
    const tree = treeDigest(root);
    return {
      distDir: root,
      built: false,
      source: {
        kind: "dist-archive",
        path: displayPath(path),
        sha256: fileDigest(path),
        files: tree.files,
        version: `extracted tree ${tree.sha256}`,
      },
    };
  }
  const realized = resolve(options.realized as string);
  const digest = treeDigest(realized);
  const source: InputRecord = { kind: "realized-tree", path: displayPath(realized), ...digest };
  const work = join(scratch, "site");
  cpSync(realized, work, {
    recursive: true,
    filter: (from) => !TREE_EXCLUDES.has(basename(from)) || from === realized,
  });
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const npx = process.platform === "win32" ? "npx.cmd" : "npx";
  if (!run(npm, ["install", "--no-audit", "--no-fund", "--ignore-scripts"], work, commands))
    return { distDir: join(work, "dist"), built: false, source, buildError: "npm install failed" };
  let astroVersion: string | undefined;
  try {
    astroVersion = JSON.parse(readFileSync(join(work, "node_modules/astro/package.json"), "utf-8"))
      .version as string;
  } catch {
    astroVersion = undefined;
  }
  if (!run(npx, ["--no-install", "astro", "build"], work, commands))
    return {
      distDir: join(work, "dist"),
      built: false,
      source,
      buildError: "astro build failed",
      astroVersion,
    };
  return { distDir: join(work, "dist"), built: true, source, astroVersion };
}

/* ------------------------------------------------------------------ */
/* Browser passes                                                      */
/* ------------------------------------------------------------------ */

const LOOPBACK = /^(https?|wss?):\/\/127\.0\.0\.1(:\d+)?\//i;

function routeUrl(baseUrl: string, slug: string): string {
  const trimmed = slug.replace(/^\/+|\/+$/g, "");
  return trimmed ? `${baseUrl}/${trimmed}/` : `${baseUrl}/`;
}

export interface AxeRouteResult {
  route: string;
  viewport: string;
  status: GateStatus;
  error?: string;
  violations: Array<{
    id: string;
    impact: string | null;
    tags: string[];
    help: string;
    help_url: string;
    nodes: Array<{ target: string; html: string; failure_summary: string }>;
  }>;
  passes: number;
  incomplete: Array<{ id: string; nodes: number }>;
  inapplicable: number;
}

export interface VitalsRouteResult {
  route: string;
  viewport: string;
  lcp_ms: number | null;
  lcp_element: string | null;
  lcp_size: number | null;
  cls: number | null;
  layout_shifts: number;
  dom_content_loaded_ms: number | null;
  load_ms: number | null;
  transfer_bytes: number | null;
  status: "RECORDED" | "UNKNOWN";
  detail?: string;
}

export interface BrowserPassResult {
  axe: AxeRouteResult[];
  vitals: VitalsRouteResult[];
  blockedRequests: string[];
  chromiumVersion: string;
  axeEngineVersion?: string;
}

async function browserPass(
  distDir: string,
  routes: readonly RenderRouteSpec[],
  viewports: readonly RenderViewport[],
  settleMs: number,
): Promise<BrowserPassResult> {
  const served = await new StaticDistServer().start(distDir);
  let browser: Browser;
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    await served.close();
    throw error;
  }
  const axe: AxeRouteResult[] = [];
  const vitals: VitalsRouteResult[] = [];
  const blocked = new Set<string>();
  let axeEngineVersion: string | undefined;
  try {
    for (const viewport of viewports) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
      });
      await context.route("**/*", (route) => {
        const url = route.request().url();
        if (LOOPBACK.test(url) || url.startsWith("data:") || url.startsWith("blob:"))
          return route.continue();
        blocked.add(url);
        return route.abort("blockedbyclient");
      });
      await context.addInitScript(VITALS_INIT_SCRIPT);
      try {
        for (const route of routes) {
          const url = routeUrl(served.baseUrl, route.slug);
          const page: Page = await context.newPage();
          try {
            vitals.push(await measureVitals(page, url, route.slug, viewport.name, settleMs));
            const result = await auditAxe(page, route.slug, viewport.name);
            axeEngineVersion ??= result.engine;
            axe.push(result.result);
          } finally {
            await page.close();
          }
        }
      } finally {
        await context.close();
      }
    }
    return {
      axe,
      vitals,
      blockedRequests: [...blocked].sort(),
      chromiumVersion: browser.version(),
      ...(axeEngineVersion ? { axeEngineVersion } : {}),
    };
  } finally {
    await browser.close();
    await served.close();
  }
}

async function measureVitals(
  page: Page,
  url: string,
  route: string,
  viewport: string,
  settleMs: number,
): Promise<VitalsRouteResult> {
  const unknown = (detail: string): VitalsRouteResult => ({
    route,
    viewport,
    lcp_ms: null,
    lcp_element: null,
    lcp_size: null,
    cls: null,
    layout_shifts: 0,
    dom_content_loaded_ms: null,
    load_ms: null,
    transfer_bytes: null,
    status: "UNKNOWN",
    detail,
  });
  try {
    const response = await page.goto(url, { waitUntil: "load", timeout: 30_000 });
    if (response?.status() !== 200) return unknown(`HTTP ${response?.status() ?? "no response"}`);
    await page.waitForTimeout(settleMs);
    const raw = await page.evaluate<RawVitals>(VITALS_READ_EXPRESSION);
    const lcp = typeof raw.lcp === "number" ? Number(raw.lcp.toFixed(1)) : null;
    return {
      route,
      viewport,
      lcp_ms: lcp,
      lcp_element: raw.lcp_element,
      lcp_size: raw.lcp_size,
      cls: raw.errors.some((e) => e.startsWith("cls")) ? null : clsFromShifts(raw.shifts),
      layout_shifts: raw.shifts.length,
      dom_content_loaded_ms: raw.dom_content_loaded_ms,
      load_ms: raw.load_ms,
      transfer_bytes: raw.transfer_bytes,
      status: lcp === null || raw.errors.length > 0 ? "UNKNOWN" : "RECORDED",
      ...(lcp === null || raw.errors.length > 0
        ? {
            detail: [lcp === null ? "no largest-contentful-paint entry" : "", ...raw.errors]
              .filter(Boolean)
              .join("; "),
          }
        : {}),
    };
  } catch (error) {
    return unknown(error instanceof Error ? error.message : String(error));
  }
}

async function auditAxe(
  page: Page,
  route: string,
  viewport: string,
): Promise<{ result: AxeRouteResult; engine?: string }> {
  try {
    const results = await new AxeBuilder({ page }).withTags([...AXE_WCAG_TAGS]).analyze();
    const violations = results.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact ?? null,
      tags: violation.tags,
      help: violation.help,
      help_url: violation.helpUrl,
      nodes: violation.nodes.map((node) => ({
        target: node.target.map(String).join(" "),
        html: node.html.slice(0, 300),
        failure_summary: (node.failureSummary ?? "").slice(0, 600),
      })),
    }));
    return {
      engine: results.testEngine.version,
      result: {
        route,
        viewport,
        status: violations.length === 0 ? "PASS" : "FAIL",
        violations,
        passes: results.passes.length,
        incomplete: results.incomplete.map((item) => ({ id: item.id, nodes: item.nodes.length })),
        inapplicable: results.inapplicable.length,
      },
    };
  } catch (error) {
    return {
      result: {
        route,
        viewport,
        status: "NOT_RUN",
        error: error instanceof Error ? error.message : String(error),
        violations: [],
        passes: 0,
        incomplete: [],
        inapplicable: 0,
      },
    };
  }
}

/** Any FAIL wins; otherwise any NOT_RUN; an empty set is NOT_RUN, never PASS. */
export function combine(statuses: readonly GateStatus[]): GateStatus {
  if (statuses.length === 0) return "NOT_RUN";
  if (statuses.includes("FAIL")) return "FAIL";
  if (statuses.includes("NOT_RUN")) return "NOT_RUN";
  return "PASS";
}

/* ------------------------------------------------------------------ */
/* Screenshots                                                         */
/* ------------------------------------------------------------------ */

/** Committed screenshots are evidence for judgment, not pixels for a diff gate (D-08). */
export const SCREENSHOT_MAX_WIDTH = 960;
export const SCREENSHOT_TRANSFORM = `full-page capture from the renderer, resized to at most ${SCREENSHOT_MAX_WIDTH}px wide, 128-colour palette PNG`;

async function compressScreenshots(
  from: string,
  to: string,
): Promise<Array<{ file: string; sha256: string; bytes: number }>> {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const out: Array<{ file: string; sha256: string; bytes: number }> = [];
  for (const name of readdirSync(from)
    .filter((file) => file.endsWith(".png"))
    .sort()) {
    const data = await sharp(join(from, name))
      .resize({ width: SCREENSHOT_MAX_WIDTH, withoutEnlargement: true })
      .png({ palette: true, colours: 128, quality: 70, compressionLevel: 9, effort: 10 })
      .toBuffer();
    writeFileSync(join(to, name), data);
    out.push({ file: `screenshots/${name}`, sha256: sha256(data), bytes: data.length });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Run                                                                 */
/* ------------------------------------------------------------------ */

function packageVersion(name: string): string | undefined {
  // Read the installed manifest directly: an `exports` map may hide
  // `<name>/package.json` from require.resolve (@axe-core/playwright, sharp).
  try {
    return JSON.parse(
      readFileSync(join(REPOSITORY_ROOT, "node_modules", name, "package.json"), "utf-8"),
    ).version as string;
  } catch {
    return undefined;
  }
}

function gitRevision(): { commit: string | null; dirty_inputs: string[] } {
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPOSITORY_ROOT, encoding: "utf-8" });
  return { commit: head.status === 0 ? head.stdout.trim() : null, dirty_inputs: [] };
}

function dirtyPaths(paths: readonly string[]): string[] {
  const inside = paths.filter((path) => !path.startsWith("/"));
  if (inside.length === 0) return [];
  const status = spawnSync("git", ["status", "--porcelain", "--", ...inside], {
    cwd: REPOSITORY_ROOT,
    encoding: "utf-8",
  });
  return status.status === 0 ? status.stdout.split("\n").filter(Boolean) : ["git status failed"];
}

/** Canonical layout for committed JSON: the repository's own formatter (biome.json). */
export const FORMAT_STEP =
  "biome format --write <evidence json> (after every file, run.json included, is written)";

function formatEvidence(outDir: string): void {
  const biome = join(REPOSITORY_ROOT, "node_modules", ".bin", "biome");
  if (!existsSync(biome)) return;
  const targets = EVIDENCE_FILES.map((file) => join(outDir, file)).filter((path) =>
    existsSync(path),
  );
  const result = spawnSync(biome, ["format", "--write", ...targets], {
    cwd: REPOSITORY_ROOT,
    encoding: "utf-8",
  });
  if (result.status !== 0)
    console.error(
      `c11:evidence: formatting evidence JSON failed (left unformatted): ${result.stderr}`,
    );
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf-8");
}

export interface EvidenceSummary {
  site: string;
  outDir: string;
  status: GateStatus;
  gates: { discoverability: GateStatus; rendered_site: GateStatus; axe: GateStatus };
  lab_vitals: "RECORDED" | "INCOMPLETE" | "NOT_RUN";
  files: string[];
}

export const EVIDENCE_FILES = [
  "discoverability-report.json",
  "rendered-site-validation.json",
  "axe.json",
  "lab-vitals.json",
  "run.json",
] as const;

export async function runEvidence(options: EvidenceOptions): Promise<EvidenceSummary> {
  const startedAt = new Date().toISOString();
  const outDir = resolve(options.outDir);
  const viewports = [...(options.viewports ?? DEFAULT_RENDER_VIEWPORTS)];
  const settleMs = options.settleMs ?? 1000;
  const commands: CommandRecord[] = [];
  const resolved = resolveSpec(options);
  const contract = loadCheckContract();
  const scratch = mkdtempSync(join(tmpdir(), `c11-evidence-${options.site}-`));
  try {
    const prepared = prepareSite(options, scratch, commands);
    const inputs: Record<string, InputRecord> = {
      source: prepared.source,
      expectation: resolved.input,
      ...(resolved.compileResult ? { compile_result: resolved.compileResult } : {}),
    };
    const distAvailable = existsSync(prepared.distDir) && statSync(prepared.distDir).isDirectory();
    const ready = distAvailable && (prepared.built || prepared.source.kind !== "realized-tree");
    const dist = ready ? treeDigest(prepared.distDir) : undefined;
    const envelope = (evidence: string, status: string, extra: Record<string, unknown>) => ({
      schema: EVIDENCE_SCHEMA,
      evidence,
      site: options.site,
      ...(options.label ? { label: options.label } : {}),
      status,
      inputs,
      ...(dist ? { built_site: { sha256: dist.sha256, files: dist.files } } : {}),
      ...extra,
    });
    const notRun = prepared.buildError ?? "built site unavailable";

    // Prepare the output directory: only files this harness owns are replaced.
    mkdirSync(outDir, { recursive: true });
    for (const file of EVIDENCE_FILES) rmSync(join(outDir, file), { force: true });
    rmSync(join(outDir, "screenshots"), { recursive: true, force: true });

    // 1. Discoverability (existing validator, directory mode).
    let discoverability: GateStatus = "NOT_RUN";
    if (ready) {
      const report = await validateDiscoverability(
        directorySource(prepared.distDir),
        resolved.spec,
        contract,
      );
      discoverability = report.status;
      writeJson(
        join(outDir, "discoverability-report.json"),
        envelope("discoverability", report.status, {
          inputs: {
            ...inputs,
            check_contract: {
              kind: "discoverability-check-contract",
              path: displayPath(contract.path),
              sha256: `sha256:${contract.sha256}`,
              version: contract.contract.version,
            },
          },
          validator: "src/discoverability/validate.ts (scripts/discoverability.ts verify --dist)",
          report,
        }),
      );
    } else {
      writeJson(
        join(outDir, "discoverability-report.json"),
        envelope("discoverability", "NOT_RUN", { detail: notRun }),
      );
    }

    // 2. Rendered-site validation (existing renderer) + screenshots.
    let renderedSite: GateStatus = "NOT_RUN";
    let screenshots: Array<{ file: string; sha256: string; bytes: number }> = [];
    if (ready) {
      const shotDir = join(scratch, "screenshots");
      try {
        const renderer = options.deps?.renderer ?? new PlaywrightSiteRenderer();
        const report = await renderer.render({
          buildId: `c11-${options.site}`,
          clientId: options.site,
          distDir: prepared.distDir,
          routes: resolved.routes,
          viewports,
          screenshotDir: shotDir,
        });
        renderedSite = report.status;
        screenshots = await compressScreenshots(shotDir, join(outDir, "screenshots"));
        writeJson(
          join(outDir, "rendered-site-validation.json"),
          envelope("rendered-site", report.status, {
            validator: "src/validation/rendered-site.ts (PlaywrightSiteRenderer)",
            report,
          }),
        );
      } catch (error) {
        writeJson(
          join(outDir, "rendered-site-validation.json"),
          envelope("rendered-site", "NOT_RUN", {
            detail: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    } else {
      writeJson(
        join(outDir, "rendered-site-validation.json"),
        envelope("rendered-site", "NOT_RUN", { detail: notRun }),
      );
    }

    // 3 and 4. axe WCAG 2.2 A/AA and lab vitals, in one loopback-only browser pass.
    let axeStatus: GateStatus = "NOT_RUN";
    let vitalsStatus: EvidenceSummary["lab_vitals"] = "NOT_RUN";
    let pass: BrowserPassResult | undefined;
    let passError: string | undefined;
    if (ready) {
      try {
        pass = await (options.deps?.browserPass ?? browserPass)(
          prepared.distDir,
          resolved.routes,
          viewports,
          settleMs,
        );
      } catch (error) {
        passError = error instanceof Error ? error.message : String(error);
      }
    }
    if (pass) {
      axeStatus = combine(pass.axe.map((entry) => entry.status));
      const violationCount = pass.axe.reduce((sum, entry) => sum + entry.violations.length, 0);
      writeJson(
        join(outDir, "axe.json"),
        envelope("axe", axeStatus, {
          standard: "WCAG 2.2 Level A and AA (axe-core tags)",
          tags: [...AXE_WCAG_TAGS],
          engine: {
            "axe-core": pass.axeEngineVersion ?? null,
            "@axe-core/playwright": packageVersion("@axe-core/playwright") ?? null,
          },
          summary: {
            renders: pass.axe.length,
            violations: violationCount,
            routes_with_violations: pass.axe.filter((entry) => entry.status === "FAIL").length,
            not_run: pass.axe.filter((entry) => entry.status === "NOT_RUN").length,
          },
          blocked_requests: pass.blockedRequests,
          results: pass.axe,
        }),
      );
      const complete = pass.vitals.every((entry) => entry.status === "RECORDED");
      vitalsStatus = pass.vitals.length > 0 && complete ? "RECORDED" : "INCOMPLETE";
      writeJson(join(outDir, "lab-vitals.json"), {
        ...envelope("lab-vitals", vitalsStatus, {}),
        kind: "lab",
        note: "Lab measurement in headless Chromium against a loopback server. Not field data; no threshold decides pass.",
        conditions: {
          browser: `chromium ${pass.chromiumVersion}`,
          network: "loopback only, no throttling",
          cpu_throttling: "none",
          settle_ms_after_load: settleMs,
          viewports,
        },
        blocked_requests: pass.blockedRequests,
        results: pass.vitals,
      });
    } else {
      const detail = passError ?? notRun;
      writeJson(join(outDir, "axe.json"), envelope("axe", "NOT_RUN", { detail }));
      writeJson(join(outDir, "lab-vitals.json"), {
        ...envelope("lab-vitals", "NOT_RUN", { detail }),
        kind: "lab",
      });
    }

    const gates = { discoverability, rendered_site: renderedSite, axe: axeStatus };
    const status = combine(Object.values(gates));
    const recordedPaths = Object.values(inputs).map((input) => input.path);
    writeJson(join(outDir, "run.json"), {
      ...envelope("run", status, {}),
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      revision: { ...gitRevision(), dirty_inputs: dirtyPaths(recordedPaths) },
      invocation: `npm run c11:evidence -- ${process.argv.slice(2).join(" ")}`.trim(),
      commands,
      gates,
      lab_vitals: vitalsStatus,
      build: {
        performed: prepared.source.kind === "realized-tree",
        succeeded: prepared.built,
        ...(prepared.buildError ? { error: prepared.buildError } : {}),
      },
      network: {
        checks:
          "browser passes driven by this harness reach 127.0.0.1 only; other requests are aborted",
        blocked_requests: pass?.blockedRequests ?? [],
        rendered_site_validator:
          "the existing renderer is not altered; its report lists external_requests per route",
        install:
          prepared.source.kind === "realized-tree"
            ? "npm install --ignore-scripts resolves the realized tree's declared dependencies from the npm registry"
            : "none",
      },
      tools: {
        node: process.version,
        playwright: packageVersion("playwright") ?? null,
        chromium: pass?.chromiumVersion ?? null,
        "axe-core": pass?.axeEngineVersion ?? packageVersion("axe-core") ?? null,
        "@axe-core/playwright": packageVersion("@axe-core/playwright") ?? null,
        astro: prepared.astroVersion ?? null,
        sharp: packageVersion("sharp") ?? null,
        discoverability_contract: contract.contract.version,
      },
      screenshots: { transform: SCREENSHOT_TRANSFORM, files: screenshots },
      files: [...EVIDENCE_FILES],
      formatting: FORMAT_STEP,
    });
    formatEvidence(outDir);
    return {
      site: options.site,
      outDir,
      status,
      gates,
      lab_vitals: vitalsStatus,
      files: [...EVIDENCE_FILES, ...screenshots.map((shot) => shot.file)],
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

function parseViewports(value: string | undefined): RenderViewport[] | undefined {
  if (!value) return undefined;
  return value.split(",").map((name) => {
    const viewport = DEFAULT_RENDER_VIEWPORTS.find((candidate) => candidate.name === name.trim());
    if (!viewport) throw new Error(`unknown viewport ${name}; known: desktop, mobile`);
    return viewport;
  });
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      site: { type: "string" },
      out: { type: "string" },
      realized: { type: "string" },
      dist: { type: "string" },
      "dist-archive": { type: "string" },
      "archive-root": { type: "string" },
      "site-spec": { type: "string" },
      "semantic-spec": { type: "string" },
      label: { type: "string" },
      viewports: { type: "string" },
    },
  });
  if (!values.site || !values.out) {
    console.error("c11:evidence: --site <name> and --out <dir> are required");
    return 2;
  }
  const summary = await runEvidence({
    site: values.site,
    outDir: values.out,
    realized: values.realized,
    dist: values.dist,
    distArchive: values["dist-archive"],
    archiveRoot: values["archive-root"],
    siteSpec: values["site-spec"],
    semanticSpec: values["semantic-spec"],
    label: values.label,
    viewports: parseViewports(values.viewports),
  });
  console.log(JSON.stringify(summary, null, 2));
  return summary.status === "PASS" ? 0 : 1;
}

function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(`c11:evidence: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 2;
    },
  );
}
