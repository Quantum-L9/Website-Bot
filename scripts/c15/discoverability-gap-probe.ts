// L9_META: layer=script, role=c15_discoverability_gap_probe, status=active, version=1.0.0
//
// Campaign 15 L5: a discoverability check is added only where a gap is shown. This probe builds
// each committed compiled site and measures, on the real built pages, the properties the
// discoverability contract (contracts/discoverability_check_contract.json) does not check:
//
//   titles        present, and unique across the site's indexable pages
//   descriptions  present, and unique across the site's indexable pages
//   h1            exactly one per page
//   lang          an <html lang> on every page
//   image alt     every <img> carries alt; an empty alt only on a decorative picture
//                 (aria-hidden, or inside an aria-hidden container)
//   orphans       every indexable page except the home page is linked from another page
//
// It changes nothing and judges nothing as PASS by default: a property it could not read is
// reported as unread. The committed result is docs/evidence/campaign-15/l5-discoverability-gaps.
//
//   npx tsx scripts/c15/discoverability-gap-probe.ts --out <json> --realized <compiled tree>...
//
// The compiled trees are arguments, as for scripts/c15/performance-budgets.ts and
// scripts/c11/evidence.ts: nothing outside the compiler addresses the realized source by path
// (scripts/validate-l9-boundaries.mjs, enforcement E9).
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import { directiveNoindex, extractPage, parseAttributes } from "../../src/discoverability/html.js";

export interface PageProbe {
  file: string;
  path: string;
  indexable: boolean;
  title: string;
  description: string;
  h1_count: number;
  lang: string | null;
  images: number;
  images_without_alt: number;
  non_decorative_empty_alt: number;
  links_to: string[];
}

export interface SiteProbe {
  site: string;
  pages: PageProbe[];
  findings: string[];
}

const tagsOf = (html: string, name: string) =>
  [...html.matchAll(new RegExp(`<${name}\\b([^>]*)>`, "gi"))].map((match) =>
    parseAttributes(match[1] ?? ""),
  );

/** A built HTML file's URL path: a directory index is its directory. */
export function pagePath(file: string): string {
  if (file === "index.html") return "/";
  return `/${file.replace(/index\.html$/, "")}`;
}

function normalizeHref(href: string): string | undefined {
  if (!href.startsWith("/") || href.startsWith("//")) return undefined;
  const path = href.split(/[?#]/)[0] ?? "/";
  return path.endsWith("/") ? path : `${path}/`;
}

/** HTML elements that never have content or a closing tag. */
const VOID_ELEMENTS: ReadonlySet<string> = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

/**
 * Whether `at` lies inside an element that carries aria-hidden="true". A void element (img, hr)
 * or a self-closed one (an SVG <path/>) contains nothing, so it never hides what follows it.
 */
export function insideHidden(html: string, at: number): boolean {
  const before = html.slice(0, at);
  for (const match of before.matchAll(/<([a-z][a-z0-9-]*)\b[^>]*\saria-hidden="true"[^>]*>/gi)) {
    const name = (match[1] ?? "").toLowerCase();
    if (VOID_ELEMENTS.has(name) || match[0].endsWith("/>")) continue;
    const inner = before.slice((match.index ?? 0) + match[0].length);
    const opens = (inner.match(new RegExp(`<${name}\\b`, "gi")) ?? []).length;
    const closes = (inner.match(new RegExp(`</${name}>`, "gi")) ?? []).length;
    if (closes <= opens) return true;
  }
  return false;
}

export function probePage(file: string, html: string): PageProbe {
  const page = extractPage(html);
  const meta = tagsOf(html, "meta");
  const description =
    meta.find((attributes) => (attributes.name ?? "").toLowerCase() === "description")?.content ??
    "";
  const images = [...html.matchAll(/<img\b([^>]*)>/gi)].map((match) => ({
    attributes: parseAttributes(match[1] ?? ""),
    openHidden: insideHidden(html, match.index ?? 0),
  }));
  return {
    file,
    path: pagePath(file),
    indexable: file !== "404.html" && !page.metaRobots.some(directiveNoindex),
    title: (/<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? "").trim(),
    description: description.trim(),
    h1_count: (html.match(/<h1[\s>]/gi) ?? []).length,
    lang: parseAttributes(/<html\b([^>]*)>/i.exec(html)?.[1] ?? "").lang ?? null,
    images: images.length,
    images_without_alt: images.filter((image) => image.attributes.alt === undefined).length,
    non_decorative_empty_alt: images.filter(
      (image) =>
        image.attributes.alt === "" &&
        image.attributes["aria-hidden"] !== "true" &&
        image.attributes.role !== "presentation" &&
        !image.openHidden,
    ).length,
    links_to: [
      ...new Set(
        page.hrefs.map(normalizeHref).filter((href): href is string => href !== undefined),
      ),
    ].sort(),
  };
}

export function siteFindings(pages: PageProbe[]): string[] {
  const findings: string[] = [];
  const indexable = pages.filter((page) => page.indexable);
  const duplicates = (key: "title" | "description") => {
    const seen = new Map<string, string[]>();
    for (const page of indexable) seen.set(page[key], [...(seen.get(page[key]) ?? []), page.path]);
    for (const [value, paths] of seen)
      if (value && paths.length > 1) findings.push(`duplicate ${key} on ${paths.join(", ")}`);
  };
  for (const page of indexable) {
    if (!page.title) findings.push(`${page.path}: no title`);
    if (!page.description) findings.push(`${page.path}: no meta description`);
    if (page.h1_count !== 1) findings.push(`${page.path}: ${page.h1_count} h1 elements`);
    if (!page.lang) findings.push(`${page.path}: no html lang`);
    if (page.images_without_alt)
      findings.push(`${page.path}: ${page.images_without_alt} img without alt`);
    if (page.non_decorative_empty_alt)
      findings.push(
        `${page.path}: ${page.non_decorative_empty_alt} non-decorative img with empty alt`,
      );
  }
  duplicates("title");
  duplicates("description");
  const linked = new Set(
    pages.flatMap((page) => page.links_to.filter((target) => target !== page.path)),
  );
  for (const page of indexable)
    if (page.path !== "/" && !linked.has(page.path)) findings.push(`${page.path}: orphan`);
  return findings;
}

function builtPages(dist: string): PageProbe[] {
  const out: PageProbe[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".html"))
        out.push(probePage(relative(dist, path).replaceAll("\\", "/"), readFileSync(path, "utf8")));
    }
  };
  walk(dist);
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

/** Build one compiled tree (read only: the pipeline copies it to a scratch directory) and probe it. */
export async function probeSite(root: string, realizedTree: string): Promise<SiteProbe> {
  const site = basename(resolve(realizedTree));
  const work = mkdtempSync(join(tmpdir(), "c15-gap-"));
  try {
    const built = await compilerPipeline({ root, config: {} as never }).build(
      resolve(realizedTree),
      join(work, "site"),
    );
    if (!("dist" in built))
      return {
        site,
        pages: [],
        findings: [`build failed: ${JSON.stringify(built).slice(0, 200)}`],
      };
    const pages = builtPages((built as { dist: string }).dist);
    return { site, pages, findings: siteFindings(pages) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { out: { type: "string" }, realized: { type: "string", multiple: true } },
  });
  if (!values.out || !values.realized?.length)
    throw new Error("usage: --out <json> --realized <compiled tree> [--realized <tree>]...");
  const results: SiteProbe[] = [];
  for (const tree of values.realized) results.push(await probeSite(process.cwd(), tree));
  mkdirSync(dirname(resolve(values.out)), { recursive: true });
  writeFileSync(
    resolve(values.out),
    `${JSON.stringify({ schema: "website-bot.c15-discoverability-gap-probe/v1", sites: results }, null, 2)}\n`,
  );
  const total = results.reduce((sum, site) => sum + site.findings.length, 0);
  console.log(`${values.out}: ${results.length} sites, ${total} findings`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
