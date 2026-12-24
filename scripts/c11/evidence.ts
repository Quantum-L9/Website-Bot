// L9_META: layer=script, role=c11_fundamentals_evidence_harness, status=active, version=1.0.0
//
// Campaign 11 lane L5 (witnesses W6, W7): one local, offline evidence harness.
//
//   npm run c11:evidence -- --site <name> --out <dir>
//       (--realized <astro tree> | --dist <built dir> | --dist-archive <tar.gz>... [--archive-root <dir>])
//       [--site-spec <json> | --semantic-spec <yaml>] [--compile-request <yaml>]
//       [--label <text>] [--viewports desktop,mobile]
//
// --compile-request also holds every route to that request's own inputs: the order of its sections
// and its required internal links.
//
// It builds a realized tree in a scratch copy (or takes an already-built
// site), then runs the repository's EXISTING validators over the result and
// writes committed evidence:
//
//   discoverability-report.json   src/discoverability/validate.ts, directory mode
//   rendered-site-validation.json src/validation/rendered-site.ts (PlaywrightSiteRenderer)
//   axe.json                      @axe-core/playwright, WCAG 2.0/2.1/2.2 A and AA tags
//   lab-vitals.json               lab LCP and CLS in headless Chromium ("kind": "lab")
//   motion.json                   src/validation/motion-probe.ts: scene motion, the static
//                                 fallback and the long-frame budget (Campaign 14)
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
import { type Browser, chromium, type Page } from "playwright";
import sharp from "sharp";
import { parse as parseYaml } from "yaml";
import { SANDBOX_LOCKFILE } from "../../src/build-sandbox/runner.js";
import { siteExpectations } from "../../src/campaigns/site-expectations.js";
import { loadCheckContract } from "../../src/discoverability/contract.js";
import {
  type DiscoverabilitySiteSpec,
  parseSiteSpec,
  siteSpecFromDomainSpec,
} from "../../src/discoverability/site-spec.js";
import { directorySource } from "../../src/discoverability/source.js";
import { validateDiscoverability } from "../../src/discoverability/validate.js";
import type { DomainSpec } from "../../src/pipeline/BuildContext.js";
import { assertImageCanInstall, sandboxLockfileFor } from "../../src/stages/SiteBuildStage.js";
import {
  AXE_WCAG_TAGS,
  type AxeRouteDetail,
  type AxeRouteResult,
  auditAxe,
} from "../../src/validation/axe.js";
import {
  clsFromShifts,
  type LayoutShift,
  type RawVitals,
  VITALS_INIT_SCRIPT,
  VITALS_READ_EXPRESSION,
} from "../../src/validation/lab-vitals.js";
import {
  MAX_BLOCKING_FRAMES,
  MAX_BLOCKING_MS,
  MOTION_POSITIONS,
  type MotionProbeReport,
  probeMotion,
} from "../../src/validation/motion-probe.js";
import {
  DEFAULT_RENDER_VIEWPORTS,
  PlaywrightSiteRenderer,
  type RenderRouteSpec,
  type RenderViewport,
  type RouteVisualExpectation,
  SETTLE_IMAGES_EXPRESSION,
  type SiteRenderer,
  StaticDistServer,
} from "../../src/validation/rendered-site.js";
import { normalizeRouteSlug } from "../../src/validation/validate-generated-site.js";
import { resolveNodeTool, resolveSystemCommand } from "../lib/exec-path.mjs";

export const EVIDENCE_SCHEMA = "website-bot.c11-evidence/v1" as const;
export const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

// The audit itself lives in src/validation/axe.ts, so every build runs exactly what W6 runs.
export { AXE_WCAG_TAGS, type AxeRouteResult } from "../../src/validation/axe.js";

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
  return out.sort(compareText);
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

/**
 * Code-point order. Digests and evidence must not depend on the machine's
 * locale, so `localeCompare` is deliberately not used.
 */
export function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** The longest existing prefix of `target`, symlinks resolved, plus the rest. */
function canonicalize(target: string): string {
  let existing = target;
  const trailing: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(existing), ...trailing);
    } catch {
      const parent = dirname(existing);
      if (parent === existing) return target;
      trailing.unshift(basename(existing));
      existing = parent;
    }
  }
}

/**
 * A caller-supplied path, canonicalized and confined to `root` (the same
 * containment scripts/discoverability.ts and scripts/lib/repo-path.mjs apply):
 * `../` and absolute arguments outside the root are refused.
 */
export function withinRoot(root: string, candidate: string, label: string): string {
  const base = realpathSync(root);
  const target = canonicalize(resolve(base, candidate));
  if (target !== base && !target.startsWith(`${base}${sep}`))
    throw new Error(`${label} must be inside ${base}: ${candidate}`);
  return target;
}

/* ------------------------------------------------------------------ */
/* Lab vitals                                                          */
/* ------------------------------------------------------------------ */

// The vitals observers, CLS math and the raw vitals shape live in src/validation/lab-vitals.ts so
// the performance-budget stage (Campaign 15 L6) measures with exactly what W6 measures; they are
// re-exported here unchanged for this harness's existing callers.
export {
  clsFromShifts,
  type LayoutShift,
  type RawVitals,
  VITALS_INIT_SCRIPT,
  VITALS_READ_EXPRESSION,
} from "../../src/validation/lab-vitals.js";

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
  /**
   * One or more archives extracted in order into one tree (later files win), e.g.
   * Concept D's vendored HTML pages plus L1's vendored styles and scripts.
   */
  distArchive?: string | readonly string[];
  /** Directory inside the archive(s) that is the site root (Concept D: `site`). */
  archiveRoot?: string;
  siteSpec?: string;
  semanticSpec?: string;
  /**
   * Per normalized route, what the accepted inputs require of it: section order and internal links
   * (src/campaigns/site-expectations.ts). Absent, those checks do not run and are not reported.
   */
  expectations?: ReadonlyMap<string, RouteVisualExpectation>;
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

export type MotionProbe = typeof probeMotion;

export interface EvidenceDeps {
  renderer?: SiteRenderer;
  browserPass?: BrowserPass;
  motionProbe?: MotionProbe;
}

interface InputRecord {
  kind: string;
  path: string;
  sha256: string;
  files?: number;
  version?: string;
  /** The individual archives of a layered source, in extraction order. */
  parts?: Array<{ path: string; sha256: string }>;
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
  if (options.siteSpec) return siteSpecExpectation(resolve(options.siteSpec));
  if (options.semanticSpec) return semanticExpectation(resolve(options.semanticSpec));
  if (options.realized) return expectationFromReceipt(options.realized);
  throw new Error("an expectation is required: --site-spec or --semantic-spec");
}

function siteSpecExpectation(path: string): ResolvedSpec {
  const spec = parseSiteSpec(JSON.parse(readFileSync(path, "utf-8")));
  return {
    spec,
    routes: routesFromSiteSpec(spec),
    input: { kind: "discoverability-site-spec", path: displayPath(path), sha256: fileDigest(path) },
  };
}

function semanticExpectation(path: string, compileResult?: InputRecord): ResolvedSpec {
  const document = readYaml(path) as { body?: DomainSpec; revision?: string };
  if (!document?.body) throw new Error(`${path} has no body`);
  return {
    spec: siteSpecFromDomainSpec(document.body),
    routes: routesFromDomainSpec(document.body),
    input: {
      kind: "semantic-spec",
      path: displayPath(path),
      sha256: fileDigest(path),
      ...(document.revision ? { version: document.revision } : {}),
    },
    ...(compileResult ? { compileResult } : {}),
  };
}

/** The semantic spec a realized tree's compile-result names, checked against its digest. */
function expectationFromReceipt(realized: string): ResolvedSpec {
  const receiptPath = compileResultFor(realized);
  if (!receiptPath)
    throw new Error(`no --site-spec or --semantic-spec, and no compile-result beside ${realized}`);
  type SpecRef = { path?: string; digest?: string };
  const receipt = readYaml(receiptPath) as {
    semantic_spec?: SpecRef;
    provenance?: { semantic_spec?: SpecRef };
  };
  const ref = receipt.provenance?.semantic_spec ?? receipt.semantic_spec;
  if (!ref?.path) throw new Error(`${receiptPath} names no semantic_spec.path`);
  const semanticPath = withinRoot(REPOSITORY_ROOT, ref.path, "compile-result semantic_spec.path");
  const actual = fileDigest(semanticPath);
  if (ref.digest && ref.digest !== actual)
    throw new Error(
      `semantic spec ${ref.path} is ${actual}, but ${basename(receiptPath)} records ${ref.digest}`,
    );
  return semanticExpectation(semanticPath, {
    kind: "compile-result",
    path: displayPath(receiptPath),
    sha256: fileDigest(receiptPath),
  });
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
    command: [basename(command), ...args].join(" "),
    cwd: "<scratch>",
    exit_code: result.status,
    duration_ms: Date.now() - started,
  };
  if (result.status !== 0) record.output_tail = output.slice(-4000);
  commands.push(record);
  return result.status === 0;
}

/** Puts beside a tree's package.json the lockfile SiteBuildStage publishes with it, or refuses. */
export function installPublishedLockfile(work: string): void {
  const read = (path: string) => JSON.parse(readFileSync(path, "utf-8"));
  const packageJson = read(join(work, "package.json"));
  assertImageCanInstall(packageJson, read(join(dirname(SANDBOX_LOCKFILE), "package.json")));
  writeFileSync(join(work, "package-lock.json"), sandboxLockfileFor(packageJson));
}

/**
 * The dependency set npm actually resolved for a realized tree (I04). A realized
 * tree holds no lockfile (compiler output is never edited), so its scratch copy
 * gets the one a published site ships with; what npm installed from it is
 * recorded from the installed tree, with digests.
 */
export interface ResolvedDependencies {
  command: string;
  exit_code: number | null;
  /** sha256 over the sorted `name@version` list: stable across npm output formatting. */
  sha256: string;
  /** sha256 of the raw `npm ls --all --json` output. */
  raw_sha256: string;
  /** sha256 of the package-lock.json in the scratch copy, when present. */
  lockfile_sha256: string | null;
  packages: string[];
  problems: string[];
}

/** Every `name@version` in an `npm ls --all --json` tree, sorted and unique. */
export function flattenNpmTree(tree: unknown): string[] {
  const found = new Set<string>();
  const visit = (node: unknown): void => {
    const dependencies = (node as { dependencies?: Record<string, unknown> } | null)?.dependencies;
    if (!dependencies) return;
    for (const [name, child] of Object.entries(dependencies)) {
      const version = (child as { version?: unknown } | null)?.version;
      found.add(`${name}@${typeof version === "string" ? version : "UNRESOLVED"}`);
      visit(child);
    }
  };
  visit(tree);
  return [...found].sort(compareText);
}

/** Placeholder for the build's working directory inside digested tool output. */
export const WORK_PLACEHOLDER = "<work>";

/**
 * The text with every occurrence of the working directory (as given and as
 * resolved through symlinks, JSON-escaped forms included) written as <work>.
 */
export function withWorkPlaceholder(text: string, work: string): string {
  const forms = new Set<string>([work]);
  try {
    forms.add(realpathSync(work));
  } catch {
    // A removed working directory has no resolved form to replace.
  }
  for (const form of [...forms]) forms.add(JSON.stringify(form).slice(1, -1));
  let out = text;
  for (const form of [...forms].sort((a, b) => b.length - a.length))
    out = out.split(form).join(WORK_PLACEHOLDER);
  return out;
}

function resolvedDependencies(work: string, npm: string): ResolvedDependencies {
  const args = ["ls", "--all", "--json"];
  const result = spawnSync(npm, args, {
    cwd: work,
    encoding: "utf-8",
    maxBuffer: 256 * 1024 * 1024,
  });
  const raw = result.stdout ?? "";
  let tree: unknown = {};
  try {
    tree = JSON.parse(raw);
  } catch {
    tree = {};
  }
  const packages = flattenNpmTree(tree);
  const lockfile = join(work, "package-lock.json");
  return {
    command: `npm ${args.join(" ")}`,
    exit_code: result.status,
    sha256: sha256(packages.join("\n")),
    // npm's JSON names the working directory, which is under this run's scratch
    // directory; it is digested with that location written as <work>, so the
    // digest names the dependency tree and not where the run happened.
    raw_sha256: sha256(withWorkPlaceholder(raw, work)),
    lockfile_sha256: existsSync(lockfile) ? fileDigest(lockfile) : null,
    packages,
    problems: ((tree as { problems?: unknown }).problems as string[] | undefined) ?? [],
  };
}

interface PreparedSite {
  distDir: string;
  source: InputRecord;
  built: boolean;
  buildError?: string;
  astroVersion?: string;
  dependencies?: ResolvedDependencies;
}

function prepareSite(
  options: EvidenceOptions,
  scratch: string,
  commands: CommandRecord[],
): PreparedSite {
  const archives =
    options.distArchive === undefined
      ? []
      : typeof options.distArchive === "string"
        ? [options.distArchive]
        : [...options.distArchive];
  const given = [options.realized, options.dist, archives.length ? archives : undefined].filter(
    Boolean,
  ).length;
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
  if (archives.length) {
    const extracted = join(scratch, "archive");
    mkdirSync(extracted, { recursive: true });
    const parts = archives.map((archive) => {
      const path = resolve(archive);
      if (!run(resolveSystemCommand("tar"), ["-xzf", path, "-C", extracted], scratch, commands))
        throw new Error(`could not extract ${path}`);
      return { path: displayPath(path), sha256: fileDigest(path) };
    });
    const root = withinRoot(extracted, options.archiveRoot ?? ".", "--archive-root");
    if (!existsSync(root) || !statSync(root).isDirectory())
      throw new Error(
        `archive root ${options.archiveRoot ?? "."} is not a directory in the archives`,
      );
    const tree = treeDigest(root);
    return {
      distDir: root,
      built: false,
      source: {
        kind: "dist-archive",
        path: parts.map((part) => part.path).join(" + "),
        sha256:
          parts.length === 1
            ? parts[0].sha256
            : sha256(parts.map((part) => part.sha256).join("\n")),
        files: tree.files,
        version: `extracted tree ${tree.sha256}`,
        ...(parts.length > 1 ? { parts } : {}),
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
  const npm = resolveNodeTool("npm");
  const npx = resolveNodeTool("npx");
  // The published lockfile, never the registry's newest versions: a transitive release of the day
  // would change the evidence of an unchanged tree (run 51586751158).
  const failed = (buildError: string) => ({
    distDir: join(work, "dist"),
    built: false,
    source,
    buildError,
  });
  try {
    installPublishedLockfile(work);
  } catch (error) {
    return failed(message(error));
  }
  if (!run(npm, ["ci", "--no-audit", "--no-fund", "--ignore-scripts"], work, commands))
    return failed("npm ci failed");
  const dependencies = resolvedDependencies(work, npm);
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
      dependencies,
    };
  return { distDir: join(work, "dist"), built: true, source, astroVersion, dependencies };
}

/* ------------------------------------------------------------------ */
/* Browser passes                                                      */
/* ------------------------------------------------------------------ */

const LOOPBACK = /^(https?|wss?):\/\/127\.0\.0\.1(:\d+)?\//i;

function routeUrl(baseUrl: string, slug: string): string {
  const trimmed = slug.split("/").filter(Boolean).join("/");
  return trimmed ? `${baseUrl}/${trimmed}/` : `${baseUrl}/`;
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
  /** What axe decided per rule, and what it could not; returned to the caller, never in axe.json. */
  axeDetail?: AxeRouteDetail[];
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
  const axeDetail: AxeRouteDetail[] = [];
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
            axeDetail.push(result.detail);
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
      axeDetail,
      vitals,
      blockedRequests: [...blocked].sort(compareText),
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

/**
 * libvips threads used for the screenshot transform. The palette quantizer's
 * output depends on the thread count (the same capture gives different bytes at
 * 1 and at 4 threads), so the transform runs single-threaded: the committed
 * bytes then do not depend on how many cores the machine has.
 */
export const SCREENSHOT_TRANSFORM_THREADS = 1;

/**
 * When set, the uncompressed captures are copied into this directory before
 * the transform, so a run's raw pixels can be compared with another run's.
 * Diagnostic only: nothing in the evidence depends on it.
 */
export const RAW_SCREENSHOT_DIR_ENV = "C11_EVIDENCE_RAW_SCREENSHOT_DIR";

/** The screenshot transform, single-threaded; resolves to the PNG bytes. */
export async function transformScreenshot(input: string | Buffer): Promise<Buffer> {
  const previous = sharp.concurrency();
  sharp.concurrency(SCREENSHOT_TRANSFORM_THREADS);
  try {
    return await sharp(input)
      .resize({ width: SCREENSHOT_MAX_WIDTH, withoutEnlargement: true })
      .png({ palette: true, colours: 128, quality: 70, compressionLevel: 9, effort: 10 })
      .toBuffer();
  } finally {
    sharp.concurrency(previous);
  }
}

async function compressScreenshots(
  from: string,
  to: string,
): Promise<Array<{ file: string; sha256: string; bytes: number }>> {
  if (!existsSync(from)) return [];
  const rawDir = process.env[RAW_SCREENSHOT_DIR_ENV]?.trim();
  if (rawDir) {
    mkdirSync(rawDir, { recursive: true });
    cpSync(from, rawDir, { recursive: true });
  }
  mkdirSync(to, { recursive: true });
  const out: Array<{ file: string; sha256: string; bytes: number }> = [];
  for (const name of readdirSync(from)
    .filter((file) => file.endsWith(".png"))
    .sort(compareText)) {
    const data = await transformScreenshot(join(from, name));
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
  const head = spawnSync(resolveSystemCommand("git"), ["rev-parse", "HEAD"], {
    cwd: REPOSITORY_ROOT,
    encoding: "utf-8",
  });
  return { commit: head.status === 0 ? head.stdout.trim() : null, dirty_inputs: [] };
}

function dirtyPaths(paths: readonly string[]): string[] {
  const inside = paths.filter((path) => !path.startsWith("/"));
  if (inside.length === 0) return [];
  const status = spawnSync(
    resolveSystemCommand("git"),
    ["status", "--porcelain", "--", ...inside],
    {
      cwd: REPOSITORY_ROOT,
      encoding: "utf-8",
    },
  );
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

/* ------------------------------------------------------------------ */
/* Reproducible evidence                                               */
/* ------------------------------------------------------------------ */

/** Placeholder for this run's temporary scratch directory in committed evidence. */
export const SCRATCH_PLACEHOLDER = "<scratch>";
/** A loopback origin with its ephemeral port replaced, so the evidence names no port. */
export const STABLE_LOOPBACK_ORIGIN = "http://127.0.0.1:<port>";
const LOOPBACK_ORIGIN_WITH_PORT = /http:\/\/127\.0\.0\.1:\d+/g;

/**
 * The value with every run-specific location removed: the scratch directory
 * (as given and as resolved through symlinks) becomes `<scratch>`, and every
 * loopback origin's ephemeral port becomes `<port>`. Two runs over the same
 * inputs then write the same bytes wherever the scratch directory was and
 * whichever port the loopback server took.
 */
export function stabilizeEvidence(value: unknown, scratch: string): unknown {
  const prefixes = [scratch];
  try {
    const real = realpathSync(scratch);
    if (real !== scratch) prefixes.push(real);
  } catch {
    // An already-removed scratch directory has no resolved form to replace.
  }
  prefixes.sort((a, b) => b.length - a.length);
  const stabilizeText = (text: string): string => {
    let out = text;
    for (const prefix of prefixes) out = out.split(prefix).join(SCRATCH_PLACEHOLDER);
    return out.replace(LOOPBACK_ORIGIN_WITH_PORT, STABLE_LOOPBACK_ORIGIN);
  };
  const walk = (item: unknown): unknown => {
    if (typeof item === "string") return stabilizeText(item);
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === "object")
      return Object.fromEntries(Object.entries(item).map(([key, nested]) => [key, walk(nested)]));
    return item;
  };
  return walk(value);
}

/** Writes one evidence file with its run-specific locations removed. */
function writeEvidence(ctx: RunContext, file: string, value: unknown): void {
  writeJson(join(ctx.outDir, file), stabilizeEvidence(value, ctx.scratch));
}

/** The lab timings a browser measures, which differ on every run. */
export const VOLATILE_VITALS_FIELDS = ["lcp_ms", "dom_content_loaded_ms", "load_ms"] as const;

/**
 * Values that are true of one run and differ on the next: wall-clock times,
 * durations, the measured lab timings and the revision the run was made at.
 * They are recorded in volatile.json, never in the files a reproducibility
 * proof compares.
 */
export interface VolatileRecord {
  started_at?: string;
  finished_at?: string;
  rendered_at?: string;
  revision?: unknown;
  command_durations_ms: Array<{ command: string; duration_ms: number }>;
  lab_vitals_timings: Array<{
    route: string;
    viewport: string;
    lcp_ms: number | null;
    dom_content_loaded_ms: number | null;
    load_ms: number | null;
  }>;
  /** The motion probe's per-scene samples and long-frame counts, which vary by machine. */
  motion_measurements?: Array<{
    route: string;
    viewport: string;
    scenes: unknown[];
    long_frames: { count: number; blocking: number; max_blocking_ms: number };
  }>;
}

/** The vitals with their measured timings moved out; the rest of each row is kept. */
export function splitVitalsTimings(vitals: readonly VitalsRouteResult[]): {
  stable: Array<Omit<VitalsRouteResult, (typeof VOLATILE_VITALS_FIELDS)[number]>>;
  timings: VolatileRecord["lab_vitals_timings"];
} {
  const stable = vitals.map(({ lcp_ms, dom_content_loaded_ms, load_ms, ...rest }) => {
    void lcp_ms;
    void dom_content_loaded_ms;
    void load_ms;
    return rest;
  });
  const timings = vitals.map((entry) => ({
    route: entry.route,
    viewport: entry.viewport,
    lcp_ms: entry.lcp_ms,
    dom_content_loaded_ms: entry.dom_content_loaded_ms,
    load_ms: entry.load_ms,
  }));
  return { stable, timings };
}

export interface EvidenceSummary {
  site: string;
  outDir: string;
  status: GateStatus;
  gates: { discoverability: GateStatus; rendered_site: GateStatus; axe: GateStatus };
  lab_vitals: "RECORDED" | "INCOMPLETE" | "NOT_RUN";
  /** What axe decided per rule and page, and the nodes it could not decide. In no evidence file. */
  axe_detail: AxeRouteDetail[];
  /** Campaign 14: the motion probe's verdict; recorded beside the gates, not one of them. */
  motion: "PASS" | "FAIL" | "NO_SCENES" | "NOT_RUN";
  files: string[];
}

export const EVIDENCE_FILES = [
  "discoverability-report.json",
  "rendered-site-validation.json",
  "axe.json",
  "lab-vitals.json",
  "motion.json",
  "run.json",
  "volatile.json",
] as const;

/**
 * The evidence files a run reproduces byte for byte over the same inputs and
 * toolchain. volatile.json is the one file that is never reproducible by
 * design; screenshots are outside this list until a workflow proves them.
 */
export const REPRODUCIBLE_EVIDENCE_FILES = EVIDENCE_FILES.filter(
  (file) => file !== "volatile.json",
);

type Screenshot = { file: string; sha256: string; bytes: number };

/** What every stage of one run shares. */
interface RunContext {
  options: EvidenceOptions;
  outDir: string;
  scratch: string;
  viewports: RenderViewport[];
  settleMs: number;
  resolved: ResolvedSpec;
  prepared: PreparedSite;
  inputs: Record<string, InputRecord>;
  dist?: TreeDigest;
  /** Why the gates cannot run, or undefined when the built site is ready. */
  notReady?: string;
  /** Run-specific values the stages collect for volatile.json. */
  volatile: VolatileRecord;
}

function envelope(ctx: RunContext, evidence: string, status: string, extra: object = {}) {
  return {
    schema: EVIDENCE_SCHEMA,
    evidence,
    site: ctx.options.site,
    ...(ctx.options.label ? { label: ctx.options.label } : {}),
    status,
    inputs: ctx.inputs,
    ...(ctx.dist ? { built_site: { sha256: ctx.dist.sha256, files: ctx.dist.files } } : {}),
    ...extra,
  };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 1. Discoverability: the existing validator, directory mode. */
async function discoverabilityStage(
  ctx: RunContext,
  contract: ReturnType<typeof loadCheckContract>,
): Promise<GateStatus> {
  if (ctx.notReady) {
    writeEvidence(
      ctx,
      "discoverability-report.json",
      envelope(ctx, "discoverability", "NOT_RUN", { detail: ctx.notReady }),
    );
    return "NOT_RUN";
  }
  const source = directorySource(ctx.prepared.distDir);
  const report = await validateDiscoverability(source, ctx.resolved.spec, contract);
  writeEvidence(
    ctx,
    "discoverability-report.json",
    envelope(ctx, "discoverability", report.status, {
      inputs: {
        ...ctx.inputs,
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
  return report.status;
}

/** The launch surface the existing renderer uses (`(await import("playwright")).chromium`). */
export interface LaunchableBrowserType {
  launch(options?: unknown): Promise<unknown>;
}

type RoutableContext = {
  route(pattern: string, handler: (route: RouteLike) => unknown): Promise<void>;
};
type RouteLike = {
  request(): { url(): string };
  continue(): Promise<void>;
  abort(errorCode?: string): Promise<void>;
};

/** Whether a request may leave the browser: loopback, data: and blob: only. */
export function loopbackAllowed(url: string): boolean {
  return LOOPBACK.test(url) || url.startsWith("data:") || url.startsWith("blob:");
}

/**
 * Confine every browser context the existing renderer opens to 127.0.0.1,
 * without altering src/validation/rendered-site.ts: the renderer loads the same
 * `playwright` module instance, so wrapping its `chromium.launch` makes each
 * new context abort any non-loopback request and record it in `blocked`.
 * Returns the function that restores the original launcher.
 */
export function confineToLoopback(
  browserType: LaunchableBrowserType,
  blocked: Set<string>,
): () => void {
  const original = browserType.launch;
  browserType.launch = async function confinedLaunch(this: unknown, ...args: unknown[]) {
    const browser = (await original.apply(browserType, args as [unknown])) as {
      newContext: (...options: unknown[]) => Promise<RoutableContext>;
    };
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...options: unknown[]) => {
      const context = await newContext(...options);
      await context.route("**/*", (route) => {
        const url = route.request().url();
        if (loopbackAllowed(url)) return route.continue();
        blocked.add(url);
        return route.abort("blockedbyclient");
      });
      return context;
    };
    return browser;
  };
  return () => {
    browserType.launch = original;
  };
}

/**
 * Browser-context options that remove run-to-run variation from a render:
 * no motion, and one device pixel per CSS pixel whatever the host display.
 */
export const STABLE_CAPTURE_CONTEXT_OPTIONS = {
  reducedMotion: "reduce",
  deviceScaleFactor: 1,
} as const;

/**
 * Screenshot options that remove run-to-run variation from a capture: CSS
 * animations and transitions are finished or frozen, and the text caret is
 * hidden. Playwright already waits for web fonts before it captures.
 */
export const STABLE_SCREENSHOT_OPTIONS = { animations: "disabled", caret: "hide" } as const;

/**
 * Chromium switches that remove run-to-run variation from rasterization: one
 * raster thread and no partial raster (tile scheduling otherwise varies the
 * antialiasing of a few pixels), a fixed sRGB colour profile, grayscale text
 * antialiasing without hinting, no Skia runtime optimisations, and no checker
 * imaging. Checker imaging lets the compositor raster a large image
 * asynchronously and paint a first pass before the final decode; a large image
 * drawn small (the brand mark at about 24 px) was then resampled differently
 * between runs (run 49751149579). With it disabled every image is decoded
 * before the tile that holds it is rastered.
 */
export const STABLE_CAPTURE_LAUNCH_ARGS = [
  "--num-raster-threads=1",
  "--disable-partial-raster",
  "--force-color-profile=srgb",
  "--disable-lcd-text",
  "--font-render-hinting=none",
  "--disable-skia-runtime-opts",
  "--disable-checker-imaging",
] as const;

/**
 * Evaluated before every capture: waits until every image has loaded (or
 * failed) and has been decoded, then for two animation frames, so an image
 * with decoding="async" is painted before the screenshot rather than
 * sometimes still blank. Resolves to the number of images it waited for.
 */
export const DECODE_IMAGES_EXPRESSION = `(async () => {
  const images = Array.from(document.images);
  await Promise.all(images.map((image) => {
    const loaded = image.complete
      ? Promise.resolve()
      : new Promise((resolve) => {
          image.addEventListener("load", resolve, { once: true });
          image.addEventListener("error", resolve, { once: true });
        });
    return loaded.then(() => (image.naturalWidth > 0 ? image.decode().catch(() => undefined) : undefined));
  }));
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return images.length;
})()`;

/**
 * Chromium shrinks an image from the nearest larger size it has already decoded, so where one file is
 * drawn at several sizes (the brand mark, large in the page and small in the bar and the footer) the
 * small one's pixels depended on which was painted first: 13 of 120 phone captures differed under load,
 * and one to three of thirty in runs 51387267890 and 51387301386. So no image is painted before all are
 * decoded, and then they are painted one at a time, the largest first.
 */
export const HOLD_IMAGES_SCRIPT = `(() => {
  const held = new CSSStyleSheet();
  held.replaceSync("img:not([data-capture-shown]) { visibility: hidden !important; }");
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, held];
  window.__releaseImages = () => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== held);
  };
})()`;

/** Shows the images HOLD_IMAGES_SCRIPT holds, and leaves the page as it would have been without it. */
export const SHOW_IMAGES_EXPRESSION = `(async () => {
  const painted = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const area = (image) => { const box = image.getBoundingClientRect(); return box.width * box.height; };
  const images = Array.from(document.images).sort((a, b) => area(b) - area(a));
  try {
    for (const image of images) {
      image.setAttribute("data-capture-shown", "");
      await painted();
    }
  } finally {
    window.__releaseImages();
    for (const image of images) image.removeAttribute("data-capture-shown");
  }
  await painted();
  return images.length;
})()`;

type CapturableContext = {
  newPage: (...args: unknown[]) => Promise<CapturablePage>;
};
type CapturablePage = {
  addInitScript: (script: string) => Promise<unknown>;
  goto: (...args: unknown[]) => Promise<unknown>;
  screenshot: (options?: unknown) => Promise<unknown>;
  evaluate: (expression: string) => Promise<unknown>;
};

/**
 * Make every capture the existing renderer takes reproducible, without
 * altering src/validation/rendered-site.ts: like confineToLoopback, it wraps
 * `chromium.launch`. The browser launches with STABLE_CAPTURE_LAUNCH_ARGS
 * added to the caller's args, each new context gets
 * STABLE_CAPTURE_CONTEXT_OPTIONS, each page holds its images back until it has
 * loaded and then shows them in one fixed order (HOLD_IMAGES_SCRIPT), before
 * anything reads the page, and each page's screenshot first waits for
 * DECODE_IMAGES_EXPRESSION and then gets STABLE_SCREENSHOT_OPTIONS (the
 * options override the caller's values for those keys only). Returns the
 * function that restores the launcher it wrapped.
 */
export function stabilizeCapture(browserType: LaunchableBrowserType): () => void {
  const original = browserType.launch;
  browserType.launch = async function stableLaunch(this: unknown, ...args: unknown[]) {
    const [launchOptions, ...launchRest] = args;
    const given =
      launchOptions && typeof launchOptions === "object"
        ? (launchOptions as { args?: unknown })
        : {};
    const givenArgs = Array.isArray(given.args) ? (given.args as string[]) : [];
    const stableLaunchOptions = {
      ...given,
      args: [...givenArgs, ...STABLE_CAPTURE_LAUNCH_ARGS.filter((arg) => !givenArgs.includes(arg))],
    };
    const browser = (await original.apply(browserType, [
      stableLaunchOptions,
      ...launchRest,
    ] as unknown as [unknown])) as {
      newContext: (...options: unknown[]) => Promise<CapturableContext>;
    };
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (options?: unknown, ...rest: unknown[]) => {
      const merged = {
        ...(options && typeof options === "object" ? options : {}),
        ...STABLE_CAPTURE_CONTEXT_OPTIONS,
      };
      const context = await newContext(merged, ...rest);
      const newPage = context.newPage.bind(context);
      context.newPage = async (...pageArgs: unknown[]) => {
        const page = await newPage(...pageArgs);
        const screenshot = page.screenshot.bind(page);
        const evaluate = page.evaluate.bind(page);
        const goto = page.goto.bind(page);
        await page.addInitScript(HOLD_IMAGES_SCRIPT);
        page.goto = async (...gotoArgs: unknown[]) => {
          const response = await goto(...gotoArgs);
          await evaluate(SETTLE_IMAGES_EXPRESSION);
          await evaluate(DECODE_IMAGES_EXPRESSION);
          await evaluate(SHOW_IMAGES_EXPRESSION);
          return response;
        };
        page.screenshot = async (shotOptions?: unknown) => {
          await evaluate(DECODE_IMAGES_EXPRESSION);
          return screenshot({
            ...(shotOptions && typeof shotOptions === "object" ? shotOptions : {}),
            ...STABLE_SCREENSHOT_OPTIONS,
          });
        };
        return page;
      };
      return context;
    };
    return browser;
  };
  return () => {
    browserType.launch = original;
  };
}

/** Every external request the rendered-site report lists, sorted and unique. */
export function externalRequestsIn(report: {
  routes: Array<{ external_requests?: string[] }>;
}): string[] {
  return [...new Set(report.routes.flatMap((route) => route.external_requests ?? []))].sort(
    compareText,
  );
}

/** The routes with what the accepted inputs require of each, when the caller gave it. */
function expectedRoutes(ctx: RunContext): RenderRouteSpec[] {
  const { expectations } = ctx.options;
  if (!expectations) return ctx.resolved.routes;
  return ctx.resolved.routes.map((route) => {
    const expect = expectations.get(normalizeRouteSlug(route.slug));
    if (!expect) throw new Error(`no expectation for route ${route.slug}`);
    return { ...route, expect };
  });
}

/** 2. Rendered-site validation: the existing renderer, plus its screenshots. */
async function renderedSiteStage(ctx: RunContext): Promise<RenderedStageResult> {
  const none = { screenshots: [], externalRequests: [], blockedRequests: [] };
  if (ctx.notReady) {
    writeEvidence(
      ctx,
      "rendered-site-validation.json",
      envelope(ctx, "rendered-site", "NOT_RUN", { detail: ctx.notReady }),
    );
    return { status: "NOT_RUN", ...none };
  }
  const shotDir = join(ctx.scratch, "screenshots");
  const blocked = new Set<string>();
  // The production renderer runs confined to loopback and with stable capture
  // settings; an injected renderer is a test seam. Confinement wraps first, so
  // the capture wrapper's contexts are confined ones.
  const restore = (() => {
    if (ctx.options.deps?.renderer) return () => {};
    const browserType = chromium as unknown as LaunchableBrowserType;
    const unconfine = confineToLoopback(browserType, blocked);
    const unstabilize = stabilizeCapture(browserType);
    return () => {
      unstabilize();
      unconfine();
    };
  })();
  try {
    const renderer = ctx.options.deps?.renderer ?? new PlaywrightSiteRenderer();
    const report = await renderer.render({
      buildId: `c11-${ctx.options.site}`,
      clientId: ctx.options.site,
      distDir: ctx.prepared.distDir,
      routes: expectedRoutes(ctx),
      viewports: ctx.viewports,
      screenshotDir: shotDir,
    });
    const screenshots = await compressScreenshots(shotDir, join(ctx.outDir, "screenshots"));
    const externalRequests = externalRequestsIn(report);
    // A page that asks for anything beyond loopback is not a PASS, whatever the
    // renderer's own checks say: the evidence must not depend on the network.
    const status: GateStatus =
      report.status === "PASS" && externalRequests.length > 0 ? "FAIL" : report.status;
    const blockedRequests = [...blocked].sort(compareText);
    // The render time is true of this run only; it is kept in volatile.json.
    const { rendered_at: renderedAt, ...stableReport } = report;
    ctx.volatile.rendered_at = renderedAt;
    writeEvidence(
      ctx,
      "rendered-site-validation.json",
      envelope(ctx, "rendered-site", status, {
        validator:
          "src/validation/rendered-site.ts (PlaywrightSiteRenderer), confined to 127.0.0.1 by this harness",
        external_requests: externalRequests,
        blocked_requests: blockedRequests,
        ...(status !== report.status
          ? {
              detail:
                "the renderer passed, but the pages requested origins beyond loopback (external_requests)",
            }
          : {}),
        report: stableReport,
      }),
    );
    return { status, screenshots, externalRequests, blockedRequests };
  } catch (error) {
    writeEvidence(
      ctx,
      "rendered-site-validation.json",
      envelope(ctx, "rendered-site", "NOT_RUN", { detail: message(error) }),
    );
    return { status: "NOT_RUN", ...none };
  } finally {
    restore();
  }
}

interface RenderedStageResult {
  status: GateStatus;
  screenshots: Screenshot[];
  externalRequests: string[];
  blockedRequests: string[];
}

/** 3 and 4. axe WCAG 2.2 A/AA and lab vitals, in one loopback-only browser pass. */
async function browserStage(ctx: RunContext): Promise<{
  axe: GateStatus;
  vitals: EvidenceSummary["lab_vitals"];
  pass?: BrowserPassResult;
}> {
  let pass: BrowserPassResult | undefined;
  let detail = ctx.notReady;
  if (!detail) {
    try {
      pass = await (ctx.options.deps?.browserPass ?? browserPass)(
        ctx.prepared.distDir,
        ctx.resolved.routes,
        ctx.viewports,
        ctx.settleMs,
      );
    } catch (error) {
      detail = message(error);
    }
  }
  if (!pass) {
    writeEvidence(ctx, "axe.json", envelope(ctx, "axe", "NOT_RUN", { detail }));
    writeEvidence(ctx, "lab-vitals.json", {
      ...envelope(ctx, "lab-vitals", "NOT_RUN", { detail }),
      kind: "lab",
    });
    return { axe: "NOT_RUN", vitals: "NOT_RUN" };
  }
  const axe = combine(pass.axe.map((entry) => entry.status));
  writeEvidence(
    ctx,
    "axe.json",
    envelope(ctx, "axe", axe, {
      standard: "WCAG 2.2 Level A and AA (axe-core tags)",
      tags: [...AXE_WCAG_TAGS],
      engine: {
        "axe-core": pass.axeEngineVersion ?? null,
        "@axe-core/playwright": packageVersion("@axe-core/playwright") ?? null,
      },
      summary: {
        renders: pass.axe.length,
        violations: pass.axe.reduce((sum, entry) => sum + entry.violations.length, 0),
        routes_with_violations: pass.axe.filter((entry) => entry.status === "FAIL").length,
        not_run: pass.axe.filter((entry) => entry.status === "NOT_RUN").length,
      },
      blocked_requests: pass.blockedRequests,
      results: pass.axe,
    }),
  );
  const complete = pass.vitals.every((entry) => entry.status === "RECORDED");
  const vitals = pass.vitals.length > 0 && complete ? "RECORDED" : "INCOMPLETE";
  // The measured timings differ on every run; they are kept in volatile.json.
  const { stable, timings } = splitVitalsTimings(pass.vitals);
  ctx.volatile.lab_vitals_timings = timings;
  writeEvidence(ctx, "lab-vitals.json", {
    ...envelope(ctx, "lab-vitals", vitals),
    kind: "lab",
    note: "Lab measurement in headless Chromium against a loopback server. Not field data; no threshold decides pass.",
    timings: `${VOLATILE_VITALS_FIELDS.join(", ")} are measured per run and recorded in volatile.json, not here`,
    conditions: {
      browser: `chromium ${pass.chromiumVersion}`,
      network: "loopback only, no throttling",
      cpu_throttling: "none",
      settle_ms_after_load: ctx.settleMs,
      viewports: ctx.viewports,
    },
    blocked_requests: pass.blockedRequests,
    results: stable,
  });
  return { axe, vitals, pass };
}

/** 5. Scene motion (Campaign 14): every route with motion allowed, reduced, and unsupported. */
async function motionStage(
  ctx: RunContext,
): Promise<{ status: "PASS" | "FAIL" | "NO_SCENES" | "NOT_RUN"; screenshots: Screenshot[] }> {
  const notRun = (detail: string) => {
    writeEvidence(ctx, "motion.json", envelope(ctx, "motion", "NOT_RUN", { detail }));
    return { status: "NOT_RUN" as const, screenshots: [] };
  };
  if (ctx.notReady) return notRun(ctx.notReady);
  const shots = join(ctx.scratch, "motion-screenshots");
  let report: MotionProbeReport;
  try {
    report = await (ctx.options.deps?.motionProbe ?? probeMotion)({
      dist: ctx.prepared.distDir,
      routes: ctx.resolved.routes.map((route) => route.slug),
      viewports: ctx.viewports,
      screenshotDir: shots,
    });
  } catch (error) {
    return notRun(message(error));
  }
  if (report.status === "ERROR") return notRun(report.errors.join("; "));
  const screenshots = await compressScreenshots(shots, join(ctx.outDir, "screenshots"));
  // Plane offsets and long-frame counts depend on the machine's frame timing: volatile.json.
  ctx.volatile.motion_measurements = report.routes.map((route) => ({
    route: route.route,
    viewport: route.viewport.name,
    scenes: route.scenes,
    long_frames: route.long_frames,
  }));
  writeEvidence(
    ctx,
    "motion.json",
    envelope(ctx, "motion", report.status, {
      probe: report.schema,
      note: "Motion allowed, reduced, and with CSS scroll timelines unsupported, in headless Chromium against a loopback server. Plane offsets and long-frame counts vary by machine and are recorded in volatile.json, not here.",
      conditions: {
        positions: [...MOTION_POSITIONS],
        viewports: ctx.viewports,
        long_frame_budget: {
          max_blocking_ms: MAX_BLOCKING_MS,
          max_blocking_frames: MAX_BLOCKING_FRAMES,
        },
      },
      findings: report.findings,
      routes: report.routes.map((route) => ({
        route: route.route,
        viewport: route.viewport.name,
        scenes: route.scenes.map((scene) => ({
          capability: scene.capability,
          section_index: scene.section_index,
        })),
        layout_shift_px: route.layout_shift_px,
        reduced_motion_animations: route.reduced_motion_animations,
        fallback: route.fallback,
        screenshots: route.screenshots.map((file) => `screenshots/${file}`),
      })),
      screenshots,
    }),
  );
  return { status: report.status, screenshots };
}

interface RunRecord {
  rendered: RenderedStageResult;
  startedAt: string;
  commands: CommandRecord[];
  gates: EvidenceSummary["gates"];
  status: GateStatus;
  vitals: EvidenceSummary["lab_vitals"];
  pass?: BrowserPassResult;
  screenshots: Screenshot[];
  contractVersion: string;
}

function writeRun(ctx: RunContext, record: RunRecord): void {
  const { prepared } = ctx;
  const realizedTree = prepared.source.kind === "realized-tree";
  // Times, durations and the revision are true of this run only: volatile.json.
  ctx.volatile.started_at = record.startedAt;
  ctx.volatile.finished_at = new Date().toISOString();
  ctx.volatile.revision = {
    ...gitRevision(),
    dirty_inputs: dirtyPaths(Object.values(ctx.inputs).map((input) => input.path)),
  };
  ctx.volatile.command_durations_ms = record.commands.map((entry) => ({
    command: entry.command,
    duration_ms: entry.duration_ms,
  }));
  const commands = record.commands.map(({ duration_ms, ...rest }) => {
    void duration_ms;
    return rest;
  });
  writeEvidence(ctx, "run.json", {
    ...envelope(ctx, "run", record.status),
    reproducible: {
      files: [...REPRODUCIBLE_EVIDENCE_FILES],
      volatile:
        "volatile.json holds what differs on every run: wall-clock times, command durations, the measured lab timings and the revision; the scratch directory and loopback port are written as <scratch> and <port>",
    },
    invocation: `npm run c11:evidence -- ${process.argv.slice(2).join(" ")}`.trim(),
    commands,
    gates: record.gates,
    lab_vitals: record.vitals,
    build: {
      performed: realizedTree,
      succeeded: prepared.built,
      ...(prepared.buildError ? { error: prepared.buildError } : {}),
    },
    resolved_dependencies: prepared.dependencies ?? null,
    network: {
      checks:
        "every browser pass, the existing rendered-site renderer included, reaches 127.0.0.1 only; other requests are aborted and recorded",
      blocked_requests: record.pass?.blockedRequests ?? [],
      rendered_site_validator:
        "src/validation/rendered-site.ts is not altered; the harness confines its browser contexts to loopback, and any external request makes the gate non-PASS",
      rendered_site_external_requests: record.rendered.externalRequests,
      rendered_site_blocked_requests: record.rendered.blockedRequests,
      install: realizedTree
        ? "npm ci --ignore-scripts installs the lockfile a published site ships with (build-sandbox/image) from the npm registry"
        : "none",
    },
    tools: {
      node: process.version,
      playwright: packageVersion("playwright") ?? null,
      chromium: record.pass?.chromiumVersion ?? null,
      "axe-core": record.pass?.axeEngineVersion ?? packageVersion("axe-core") ?? null,
      "@axe-core/playwright": packageVersion("@axe-core/playwright") ?? null,
      astro: prepared.astroVersion ?? null,
      sharp: packageVersion("sharp") ?? null,
      discoverability_contract: record.contractVersion,
    },
    screenshots: {
      transform: SCREENSHOT_TRANSFORM,
      transform_threads: SCREENSHOT_TRANSFORM_THREADS,
      capture: {
        launch_args: STABLE_CAPTURE_LAUNCH_ARGS,
        context: STABLE_CAPTURE_CONTEXT_OPTIONS,
        screenshot: STABLE_SCREENSHOT_OPTIONS,
        after_load: "images painted one at a time, the largest first, once all are decoded",
        before_screenshot: "every image loaded and decoded, then two animation frames",
      },
      files: record.screenshots,
    },
    files: [...EVIDENCE_FILES],
    formatting: FORMAT_STEP,
  });
  writeEvidence(ctx, "volatile.json", {
    ...envelope(ctx, "volatile", record.status),
    note: "Values true of this run only. No reproducibility proof compares this file.",
    ...ctx.volatile,
  });
}

/** Replace only the files this harness owns in the output directory. */
function resetOutput(outDir: string): void {
  mkdirSync(outDir, { recursive: true });
  for (const file of EVIDENCE_FILES) rmSync(join(outDir, file), { force: true });
  rmSync(join(outDir, "screenshots"), { recursive: true, force: true });
}

function contextFor(
  options: EvidenceOptions,
  scratch: string,
  commands: CommandRecord[],
): RunContext {
  const resolved = resolveSpec(options);
  const prepared = prepareSite(options, scratch, commands);
  const distAvailable = existsSync(prepared.distDir) && statSync(prepared.distDir).isDirectory();
  const ready = distAvailable && (prepared.built || prepared.source.kind !== "realized-tree");
  return {
    options,
    outDir: resolve(options.outDir),
    scratch,
    viewports: [...(options.viewports ?? DEFAULT_RENDER_VIEWPORTS)],
    settleMs: options.settleMs ?? 1000,
    resolved,
    prepared,
    inputs: {
      source: prepared.source,
      expectation: resolved.input,
      ...(resolved.compileResult ? { compile_result: resolved.compileResult } : {}),
      ...(prepared.dependencies
        ? {
            dependencies: {
              kind: "resolved-dependencies",
              path: prepared.dependencies.command,
              sha256: prepared.dependencies.sha256,
              files: prepared.dependencies.packages.length,
            },
          }
        : {}),
    },
    ...(ready ? { dist: treeDigest(prepared.distDir) } : {}),
    ...(ready ? {} : { notReady: prepared.buildError ?? "built site unavailable" }),
    volatile: { command_durations_ms: [], lab_vitals_timings: [] },
  };
}

/** A site name is a label in evidence and in build ids, never a path. */
export const SITE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export async function runEvidence(options: EvidenceOptions): Promise<EvidenceSummary> {
  if (!SITE_NAME.test(options.site) || options.site.includes(".."))
    throw new Error(`--site must be a plain name (letters, digits, . _ -): ${options.site}`);
  const startedAt = new Date().toISOString();
  const commands: CommandRecord[] = [];
  const contract = loadCheckContract();
  const scratch = mkdtempSync(join(tmpdir(), "c11-evidence-"));
  try {
    const ctx = contextFor(options, scratch, commands);
    resetOutput(ctx.outDir);
    const discoverability = await discoverabilityStage(ctx, contract);
    const rendered = await renderedSiteStage(ctx);
    const browser = await browserStage(ctx);
    const motion = await motionStage(ctx);
    const gates = { discoverability, rendered_site: rendered.status, axe: browser.axe };
    const status = combine(Object.values(gates));
    writeRun(ctx, {
      rendered,
      startedAt,
      commands,
      gates,
      status,
      vitals: browser.vitals,
      pass: browser.pass,
      screenshots: rendered.screenshots,
      contractVersion: contract.contract.version,
    });
    formatEvidence(ctx.outDir);
    return {
      site: options.site,
      outDir: ctx.outDir,
      status,
      gates,
      lab_vitals: browser.vitals,
      axe_detail: browser.pass?.axeDetail ?? [],
      motion: motion.status,
      files: [
        ...EVIDENCE_FILES,
        ...rendered.screenshots.map((shot) => shot.file),
        ...motion.screenshots.map((shot) => shot.file),
      ],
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
      "dist-archive": { type: "string", multiple: true },
      "archive-root": { type: "string" },
      "site-spec": { type: "string" },
      "semantic-spec": { type: "string" },
      "compile-request": { type: "string" },
      label: { type: "string" },
      viewports: { type: "string" },
    },
  });
  if (!values.site || !values.out) {
    console.error("c11:evidence: --site <name> and --out <dir> are required");
    return 2;
  }
  // Every path argument is confined to the repository: evidence is committed
  // there, and its inputs are repository artifacts.
  const inside = (value: string | undefined, flag: string) =>
    value === undefined ? undefined : withinRoot(REPOSITORY_ROOT, value, flag);
  const request = inside(values["compile-request"], "--compile-request");
  const { axe_detail, ...summary } = await runEvidence({
    site: values.site,
    outDir: withinRoot(REPOSITORY_ROOT, values.out, "--out"),
    realized: inside(values.realized, "--realized"),
    dist: inside(values.dist, "--dist"),
    distArchive: values["dist-archive"]?.map((archive) =>
      withinRoot(REPOSITORY_ROOT, archive, "--dist-archive"),
    ),
    archiveRoot: values["archive-root"],
    siteSpec: inside(values["site-spec"], "--site-spec"),
    semanticSpec: inside(values["semantic-spec"], "--semantic-spec"),
    ...(request
      ? { expectations: siteExpectations(REPOSITORY_ROOT, displayPath(request)).render }
      : {}),
    label: values.label,
    viewports: parseViewports(values.viewports),
  });
  const undecided = axe_detail.reduce((sum, page) => sum + page.undecided.length, 0);
  console.log(JSON.stringify({ ...summary, axe_undecided_nodes: undecided }, null, 2));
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
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(`c11:evidence: ${message(error)}`);
    process.exitCode = 2;
  }
}
