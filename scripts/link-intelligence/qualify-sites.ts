// L9_META: layer=script, role=link_and_crawler_qualification, status=active, version=1.0.0
//
// Builds compiled sites and records, for each, what a crawler may read and how its pages link to each
// other: the discoverability contract's report on the built files, one row per crawler the contract
// names, and the site's link graph as a browser reads it. It judges with the pipeline's own functions
// and changes nothing: the compiled trees are copied to a scratch directory before they are built.
//
//   npx tsx scripts/link-intelligence/qualify-sites.ts --out <json> <compile request>...
//
// Exit 1 when a site fails to build, a contract check fails, or its links have a fault.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { LinkGraphReport } from "@quantum-l9/bot-interop";
import { parse } from "yaml";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import { siteExpectations } from "../../src/campaigns/site-expectations.js";
import {
  directorySource,
  loadCheckContract,
  siteSpecFromDomainSpec,
  validateDiscoverability,
} from "../../src/discoverability/index.js";
import { isAllowed, parseRobots } from "../../src/discoverability/robots.js";
import type { DomainSpec } from "../../src/pipeline/BuildContext.js";
import { siteLinkExpectation } from "../../src/stages/RenderedSiteValidationStage.js";
import { PlaywrightSiteRenderer, type RenderCheck } from "../../src/validation/rendered-site.js";
import { type SiteLinkPage, siteLinkReport } from "../../src/validation/site-links.js";
import { normalizeRouteSlug } from "../../src/validation/validate-generated-site.js";

const ROOT = resolve(import.meta.dirname, "../..");

interface SiteResult {
  compile_request: string;
  status: "PASS" | "FAIL";
  error?: string;
  discoverability?: {
    contract_version: string;
    status: string;
    summary: { pass: number; fail: number; not_run: number; not_run_out_of_mode: number };
    failed: string[];
  };
  /** Per crawler: the pages robots.txt lets it read, of the pages that may be indexed. */
  crawlers?: Array<{ token: string; allowed: number; pages: number; refused: string[] }>;
  links?: { check: RenderCheck; required: string[]; graph: LinkGraphReport; notes: string[] };
}

async function qualify(requestPath: string): Promise<SiteResult> {
  const request = parse(readFileSync(join(ROOT, requestPath), "utf-8")) as {
    semantic_spec: { path: string };
    output_root: string;
  };
  const { body: spec } = parse(readFileSync(join(ROOT, request.semantic_spec.path), "utf-8")) as {
    body: DomainSpec;
  };
  const work = mkdtempSync(join(tmpdir(), "wb-qualify-"));
  try {
    const built = await compilerPipeline({ root: ROOT, config: {} as never }).build(
      join(ROOT, request.output_root),
      join(work, "site"),
    );
    if (!("dist" in built))
      return { compile_request: requestPath, status: "FAIL", error: JSON.stringify(built) };
    const { dist } = built as { dist: string };
    const siteSpec = siteSpecFromDomainSpec(spec);
    const contract = loadCheckContract();
    const report = await validateDiscoverability(directorySource(dist), siteSpec, contract);
    const robots = parseRobots(readFileSync(join(dist, "robots.txt"), "utf-8"));
    const indexable = siteSpec.pages.filter((page) => page.indexable).map((page) => page.path);
    const crawlers = contract.contract.crawlers.map(({ token }) => {
      const refused = indexable.filter((path) => !isAllowed(robots, token, path));
      return {
        token,
        allowed: indexable.length - refused.length,
        pages: indexable.length,
        refused,
      };
    });

    const expected = siteExpectations(ROOT, requestPath);
    const links = siteLinkExpectation({}, dist);
    let pages: readonly SiteLinkPage[] = [];
    const rendered = await new PlaywrightSiteRenderer().render({
      buildId: "qualify",
      clientId: spec.client_id,
      distDir: dist,
      links,
      onLinks: (found) => {
        pages = found;
      },
      viewports: [{ name: "desktop", width: 1440, height: 900 }],
      routes: spec.routes.map((route) => ({
        slug: route.slug,
        title: route.title,
        noindex: route.noindex,
        expect: expected.render.get(normalizeRouteSlug(route.slug)),
      })),
      screenshotDir: join(work, "shots"),
    });
    const check = rendered.site_checks.find((row) => row.name === "site_links");
    if (!check) throw new Error("the site's links were not judged: a page did not render");
    const required = rendered.routes.flatMap((route) =>
      route.checks
        .filter(
          (row) => row.name.endsWith("internal_links") || row.name === "internal_links_resolve",
        )
        .filter((row) => row.status !== "PASS")
        .map((row) => `${route.route}: ${row.detail}`),
    );
    const { graph, notes } = siteLinkReport(pages, links);
    const failed = report.checks
      .filter((row) => row.status === "FAIL")
      .map((row) => `${row.check_id} ${row.subject}: ${row.detail}`);
    const pass =
      report.status === "PASS" &&
      check.status === "PASS" &&
      required.length === 0 &&
      crawlers.every((crawler) => crawler.refused.length === 0);
    return {
      compile_request: requestPath,
      status: pass ? "PASS" : "FAIL",
      discoverability: {
        contract_version: report.contract_version,
        status: report.status,
        summary: report.summary,
        failed,
      },
      crawlers,
      links: { check, required, graph, notes },
    };
  } catch (error) {
    return {
      compile_request: requestPath,
      status: "FAIL",
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const { values, positionals } = parseArgs({
  options: { out: { type: "string" } },
  allowPositionals: true,
});
if (!values.out || positionals.length === 0)
  throw new Error("usage: --out <json> <compile request>...");
const results = await Promise.all(positionals.map(qualify));
mkdirSync(dirname(resolve(values.out)), { recursive: true });
writeFileSync(values.out, `${JSON.stringify(results, null, 2)}\n`);
for (const result of results) {
  const { discoverability, crawlers, links } = result;
  console.log(
    `${basename(result.compile_request, ".compile-request.yaml")}: ${result.status}`,
    result.error ??
      `contract ${discoverability?.status} (${discoverability?.summary.pass} pass, ${discoverability?.summary.fail} fail), ` +
        `${crawlers?.filter((crawler) => crawler.refused.length === 0).length}/${crawlers?.length} crawlers read every page, ` +
        `links ${links?.check.status}: ${links?.check.detail}`,
  );
}
if (results.some((result) => result.status !== "PASS")) process.exitCode = 1;
