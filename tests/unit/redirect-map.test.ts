// L9_META: layer=test, role=redirect_map_contract, status=active, version=1.0.0
//
// A redesign keeps, redirects or explicitly retires every address the old site served, or it is
// refused before it compiles (src/realization/redirects.ts). A proposal is never a map.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { renderedMap } from "../../scripts/redirect-map.js";
import type { BuildContext, DomainSpec } from "../../src/pipeline/BuildContext.js";
import type { SourceSiteManifest } from "../../src/pipeline/evidence/SourceSiteManifest.js";
import {
  CRAWL_LIMITS,
  emptyRedirects,
  MAX_REDIRECT_RULES,
  proposeRedirects,
  REDIRECT_PROPOSAL_FILE,
  type RedirectsDocument,
  redirectObligation,
  renderVercelRedirects,
  validateRedirects,
} from "../../src/realization/redirects.js";
import {
  compilerRealizationStage,
  prepareCompilerPathFixture,
} from "../helpers/compilerPathFixture.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

const ROUTES: DomainSpec["routes"] = [
  { slug: "/", title: "Home", components: ["hero"] },
  { slug: "/services", title: "Services", components: ["hero"] },
  { slug: "/services/drain-cleaning", title: "Drain Cleaning", components: ["hero"] },
  { slug: "/contact", title: "Contact", components: ["contact_form"] },
  { slug: "/thank-you", title: "Thank you", components: ["confirmation"], noindex: true },
];
const APPROVAL = { approved_by: "operator", approved_at: "2026-12-23T00:00:00.000Z" };

type Page = { url: string; title?: string; canonicalUrl?: string; depth?: number; nav?: string[] };

function manifest(pages: Page[], warnings: string[] = []): SourceSiteManifest {
  return {
    schema: "website-bot.source-site-manifest/v1",
    sourceUrl: "https://www.old-plumber.example/",
    crawledAt: "2026-12-01T00:00:00.000Z",
    crawlerVersion: "1.2.0",
    pages: pages.map(({ depth = 0, nav, ...page }) => ({
      ...page,
      headings: [],
      depth,
      nav: (nav ?? []).map((href) => ({ href, label: href })),
    })),
    images: [],
    rejected: [],
    warnings,
  };
}
const OLD = "https://www.old-plumber.example";

function run(
  pages: Page[],
  overrides: Partial<BuildContext> & { siteUrl?: string } = {},
): Parameters<typeof redirectObligation>[0] {
  const { siteUrl = "https://old-plumber.example", ...rest } = overrides;
  return {
    buildIntent: "REDESIGN_IMPROVE",
    clientId: "old-plumber",
    domainSpec: {
      client_id: "old-plumber",
      routes: ROUTES,
      seo_contract: { site_url: siteUrl },
      assets: { sourceSite: { url: OLD, enabled: true } },
    } as unknown as DomainSpec,
    sourceSiteManifest: manifest(pages),
    ...rest,
  } as Parameters<typeof redirectObligation>[0];
}

function map(overrides: Partial<RedirectsDocument>): RedirectsDocument {
  const base = { ...emptyRedirects("old-plumber"), approval: APPROVAL, ...overrides };
  return { ...base, vercel_redirects: renderVercelRedirects(base.redirects, ROUTES) };
}
const problemsOf = (overrides: Partial<RedirectsDocument>) =>
  validateRedirects(map(overrides), "old-plumber", ROUTES);

void test("a redesign that loses an old address is refused, naming it, with a suggestion", () => {
  const obligation = redirectObligation(
    run([
      { url: `${OLD}/`, title: "Home" },
      { url: `${OLD}/services/`, title: "Services" },
      { url: `${OLD}/drain-cleaning-raleigh.html`, title: "Drain cleaning" },
      { url: `${OLD}/careers`, title: "Join us" },
    ]),
    emptyRedirects("old-plumber"),
  );
  assert.deepEqual(obligation?.proposal.unresolved, ["/careers", "/drain-cleaning-raleigh.html"]);
  assert.match(obligation?.refusal ?? "", /\/careers, \/drain-cleaning-raleigh\.html/);
  const statuses = new Map(
    obligation?.proposal.addresses.map((entry) => [entry.source, entry.status]),
  );
  assert.equal(statuses.get("/"), "preserved");
  assert.equal(statuses.get("/services"), "preserved", "a trailing slash is not another address");
  const drain = obligation?.proposal.addresses.find((entry) => entry.source.includes("drain"));
  assert.equal(drain?.suggested_destination, "/services/drain-cleaning");
});

void test("an approved map that redirects or retires every lost address satisfies the build", () => {
  const pages = [{ url: `${OLD}/` }, { url: `${OLD}/drains` }, { url: `${OLD}/careers` }];
  const approved = map({
    redirects: [{ source: "/drains", destination: "/services/drain-cleaning" }],
    retired: [{ source: "/careers/", reason: "the business no longer hires through the site" }],
  });
  assert.deepEqual(validateRedirects(approved, "old-plumber", ROUTES), []);
  const obligation = redirectObligation(run(pages), approved);
  assert.equal(obligation?.refusal, undefined);
  assert.deepEqual(obligation?.proposal.unresolved, []);
  assert.deepEqual(approved.vercel_redirects, [
    { source: "/drains", destination: "/services/drain-cleaning/", permanent: true },
    { source: "/drains/", destination: "/services/drain-cleaning/", permanent: true },
  ]);
});

void test("COPY builds and builds with no source site have no obligation", () => {
  const lost = [{ url: `${OLD}/lost` }];
  assert.equal(redirectObligation(run(lost, { buildIntent: "COPY" }), undefined), undefined);
  assert.equal(
    redirectObligation(run(lost, { sourceSiteManifest: undefined }), undefined),
    undefined,
  );
  assert.ok(redirectObligation(run(lost), undefined)?.refusal, "with no map at all, it is refused");
});

void test("a map that decides anything needs a named approval; a proposal is never accepted", () => {
  const redirects = [{ source: "/drains", destination: "/services" }];
  assert.match(problemsOf({ redirects, approval: null }).join(), /names no approval/);
  assert.match(
    problemsOf({ redirects, approval: { approved_by: " ", approved_at: "soon" } }).join(),
    /names no approval/,
  );
  assert.deepEqual(problemsOf({ approval: null }), [], "a map that decides nothing needs none");
  const proposal = proposeRedirects({
    clientId: "old-plumber",
    manifest: manifest([{ url: `${OLD}/drains` }]),
    routes: ROUTES,
    siteUrl: OLD,
  });
  assert.match(
    validateRedirects(proposal as unknown as RedirectsDocument, "old-plumber", ROUTES).join(),
    /schema is website-bot\.redirect-proposal\/v1/,
  );
});

void test("loops, chains, off-site and missing targets, live pages and patterns are refused", () => {
  const cases: [Partial<RedirectsDocument>, RegExp][] = [
    [
      {
        redirects: [
          { source: "/a", destination: "/b" },
          { source: "/b", destination: "/services" },
        ],
      },
      /\/a: \/b is itself redirected \(\/b\)/,
    ],
    [{ redirects: [{ source: "/a", destination: "/a/" }] }, /redirects to itself/],
    [{ redirects: [{ source: "/?p=9", destination: "/" }] }, /redirects to itself/],
    [{ redirects: [{ source: "/a", destination: "https://evil.example/" }] }, /off this site/],
    [{ redirects: [{ source: "/a", destination: "//evil.example/" }] }, /off this site/],
    [{ redirects: [{ source: "/a", destination: "/nowhere" }] }, /no page at the destination/],
    [{ redirects: [{ source: "/a", destination: "/thank-you" }] }, /is a noindex page/],
    [{ redirects: [{ source: "/services/", destination: "/contact" }] }, /has a page at this/],
    [
      {
        redirects: [
          { source: "/a", destination: "/contact" },
          { source: "/a/", destination: "/services" },
        ],
      },
      /decided more than once/,
    ],
    [{ redirects: [{ source: "/blog/:slug", destination: "/" }] }, /reads as a pattern/],
    [{ redirects: [{ source: "/.well-known/x", destination: "/" }] }, /reserved/],
    [{ redirects: [{ source: "old", destination: "/" }] }, /not a site path/],
    [{ retired: [{ source: "/gone", reason: "" }] }, /no reason is given/],
    [
      {
        redirects: Array.from({ length: MAX_REDIRECT_RULES / 2 + 1 }, (_, index) => ({
          source: `/old-${index}`,
          destination: "/services",
        })),
      },
      /the host allows 2048/,
    ],
  ];
  for (const [overrides, expected] of cases)
    assert.match(problemsOf(overrides).join("\n"), expected);
});

void test("a page told apart by its query needs its own decision; a tracking parameter never does", () => {
  const pages = [
    { url: `${OLD}/`, title: "Home" },
    { url: `${OLD}/?p=12`, title: "Water heaters" },
    { url: `${OLD}/services?utm_source=ad`, title: "Services" },
    { url: `${OLD}/services?tab=2`, title: "Services" },
  ];
  assert.deepEqual(redirectObligation(run(pages), undefined)?.proposal.unresolved, ["/?p=12"]);
  const approved = map({ redirects: [{ source: "/?p=12", destination: "/services" }] });
  assert.deepEqual(validateRedirects(approved, "old-plumber", ROUTES), []);
  assert.equal(redirectObligation(run(pages), approved)?.refusal, undefined);
  assert.deepEqual(approved.vercel_redirects, [
    {
      source: "/",
      has: [{ type: "query", key: "p", value: { eq: "12" } }],
      destination: "/services/",
      permanent: true,
    },
  ]);
});

void test("a page counts under its own canonical address, and another host's page is reported apart", () => {
  const proposal = redirectObligation(
    run([
      { url: `${OLD}/services/index.html`, canonicalUrl: "/services" },
      { url: `${OLD}/print/services`, canonicalUrl: `${OLD}/services` },
      { url: "https://blog.old-plumber.example/post" },
    ]),
    undefined,
  )?.proposal;
  assert.deepEqual(
    proposal?.addresses.map((entry) => entry.source),
    ["/services"],
  );
  assert.deepEqual(proposal?.other_hosts, ["https://blog.old-plumber.example/post"]);
});

void test("a new host cannot redirect the old host's addresses, and the map must say what does", () => {
  const moved = run([{ url: `${OLD}/` }], { siteUrl: "https://new-name.example" });
  assert.match(redirectObligation(moved, undefined)?.refusal ?? "", /state in the redirect map/);
  const stated = map({
    old_host: { host: "www.old-plumber.example", handled_by: "a redirect at the old registrar" },
  });
  assert.deepEqual(validateRedirects(stated, "old-plumber", ROUTES), []);
  assert.equal(redirectObligation(moved, stated)?.refusal, undefined);
});

void test("a capped, depth-limited or failing crawl is reported incomplete, with what it saw", () => {
  const crawl = (pages: Page[], warnings: string[] = [], maxPages?: number) =>
    proposeRedirects({
      clientId: "old-plumber",
      manifest: manifest(pages, warnings),
      routes: ROUTES,
      siteUrl: OLD,
      limits: { maxPages },
    }).crawl;
  const full = crawl([{ url: `${OLD}/`, nav: ["/", "/services"] }, { url: `${OLD}/services` }]);
  assert.equal(full.status, "complete", full.reasons.join());
  const capped = crawl([{ url: `${OLD}/`, nav: ["/careers", "https://other.example/x"] }], [], 1);
  assert.equal(capped.status, "incomplete");
  assert.match(capped.reasons.join(), /cap of 1 pages/);
  assert.deepEqual(capped.seen_not_crawled, ["/careers"]);
  assert.match(crawl([{ url: `${OLD}/a`, depth: 2 }]).reasons.join(), /depth limit \(2\)/);
  assert.match(
    crawl([{ url: `${OLD}/` }], ["page fetch failed https://x: timeout"]).reasons.join(),
    /1 page\(s\) could not be fetched/,
  );
});

void test("the crawl limits assumed for a spec that sets none are the crawler's own", () => {
  const source = readFileSync("src/ingestion/SourceCrawler.ts", "utf8");
  assert.match(source, new RegExp(`maxPages: ${CRAWL_LIMITS.maxPages},`));
  assert.match(source, new RegExp(`maxDepth: ${CRAWL_LIMITS.maxDepth},`));
});

void test("a map edited without rendering its rules is refused", () => {
  const edited = { ...map({}), redirects: [{ source: "/drains", destination: "/services" }] };
  assert.match(
    validateRedirects(edited, "old-plumber", ROUTES).join(),
    /is not what the map renders/,
  );
  const spec = { client_id: "old-plumber", routes: ROUTES } as DomainSpec;
  assert.deepEqual(validateRedirects(renderedMap(edited, spec), "old-plumber", ROUTES), []);
});

void test("every committed request binds its client's redirect map, and its vercel.json ships it", () => {
  const dir = "semantic/sce-gdr-02";
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".compile-request.yaml"))) {
    const request = parse(readFileSync(join(dir, name), "utf8")) as {
      output_root: string;
      semantic_spec: { path: string };
      semantic_inputs: { ref: string; path: string }[];
    };
    const input = request.semantic_inputs.find((entry) =>
      entry.ref.startsWith("website-bot.redirects/"),
    );
    assert.ok(input, name);
    const document = JSON.parse(readFileSync(input.path, "utf8")) as RedirectsDocument;
    const spec = parse(readFileSync(request.semantic_spec.path, "utf8")).body as DomainSpec;
    assert.deepEqual(validateRedirects(document, spec.client_id, spec.routes), [], name);
    const vercel = JSON.parse(readFileSync(join(request.output_root, "vercel.json"), "utf8"));
    assert.deepEqual(vercel.redirects, document.vercel_redirects, name);
    // A push to the client repository must not deploy before the gates (vercel.com/docs/
    // project-configuration/git-configuration#turning-off-all-automatic-deployments).
    assert.deepEqual(vercel.git, { deploymentEnabled: false }, name);
  }
});

void test("the realization stage writes the proposal and stops before it compiles anything", async () => {
  const ctx = fixtureContext();
  try {
    ctx.domainSpec.seo_contract = {
      ...ctx.domainSpec.seo_contract,
      site_url: "https://old-plumber.example",
    };
    prepareCompilerPathFixture(ctx);
    ctx.buildIntent = "REDESIGN_IMPROVE";
    ctx.sourceSiteManifest = manifest([{ url: `${OLD}/` }, { url: `${OLD}/lost-page` }]);
    await assert.rejects(compilerRealizationStage(ctx).run(ctx), (error: unknown) => {
      assert.match(String(error), /neither kept, redirected nor retired: \/lost-page/);
      return (error as { code?: string }).code === "VALIDATION_FAILED";
    });
    assert.equal(existsSync(join(ctx.outputDir, "package.json")), false, "no site was realized");
    const path = join(ctx.evidenceStore.rootDir, REDIRECT_PROPOSAL_FILE);
    const proposal = JSON.parse(readFileSync(path, "utf8")) as { unresolved: string[] };
    assert.deepEqual(proposal.unresolved, ["/lost-page"]);

    // The same run as a COPY build has no old address to account for.
    ctx.buildIntent = "COPY";
    await compilerRealizationStage(ctx).run(ctx);
    assert.ok(existsSync(join(ctx.outputDir, "vercel.json")));
  } finally {
    cleanupContext(ctx);
  }
});
