// L9_META: layer=test, role=redirect_map_contract, status=active, version=1.0.0
//
// A redesign keeps, redirects or explicitly retires every address the old site served, or it is
// refused before it compiles (src/realization/redirects.ts). A proposal is never a map.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { renderedMap } from "../../scripts/redirect-map.js";
import type { HttpPageFetcher } from "../../src/ingestion/PageFetcher.js";
import { SourceCrawler } from "../../src/ingestion/SourceCrawler.js";
import type { BuildContext, DomainSpec } from "../../src/pipeline/BuildContext.js";
import type { SourceSiteManifest } from "../../src/pipeline/evidence/SourceSiteManifest.js";
import { buildFactoryExecutionPlan } from "../../src/pipeline/FactoryExecutionPlan.js";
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
  buildRunRequest,
  type RunRequestTemplate,
} from "../../src/realization/runCompileRequest.js";
import { POSTHOG_BOOTSTRAP_PATH } from "../../src/stages/PostHogSnippetStage.js";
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

void test("a page is listed at its own address and at its canonical one; another host's page is reported apart", () => {
  const proposal = redirectObligation(
    run([
      { url: `${OLD}/services/index.html`, canonicalUrl: "/services" },
      { url: `${OLD}/print/services`, canonicalUrl: `${OLD}/services` },
      { url: "https://blog.old-plumber.example/post" },
    ]),
    undefined,
  )?.proposal;
  assert.deepEqual(
    proposal?.addresses.map((entry) => [entry.source, entry.status]),
    [
      ["/print/services", "unresolved"],
      ["/services/index.html", "preserved"],
    ],
  );
  assert.deepEqual(proposal?.other_hosts, ["https://blog.old-plumber.example/post"]);
});

void test("a canonical that names another page never makes the page disappear", () => {
  // A theme that writes the home page as every page's canonical address.
  const pages = [
    { url: `${OLD}/`, title: "Home", canonicalUrl: "/" },
    { url: `${OLD}/drains`, title: "Drains", canonicalUrl: "/" },
    { url: `${OLD}/careers`, title: "Join us", canonicalUrl: `${OLD}/jobs` },
  ];
  const obligation = redirectObligation(run(pages), undefined);
  assert.deepEqual(obligation?.proposal.unresolved, ["/careers", "/drains", "/jobs"]);
  assert.equal(obligation?.proposal.addresses.find((e) => e.source === "/")?.title, "Home");
  assert.match(obligation?.refusal ?? "", /3 address\(es\)/);
});

void test("an address the crawl got no page from is named and decided; one already gone is not", async () => {
  // The warnings are the crawler's own, from a crawl of a site that answers this way.
  const outputDir = mkdtempSync(join(tmpdir(), "redirect-crawl-"));
  const answers: Record<string, [number, string, string]> = {
    "/": [
      200,
      "text/html",
      ["/busy", "/brochure", "/gone", "/dropped", "/photo.jpg"]
        .map((p) => `<a href="${p}">x</a>`)
        .join(""),
    ],
    "/busy": [503, "text/html", "later"],
    "/brochure": [200, "application/pdf", "%PDF"],
    "/gone": [410, "text/html", "gone"],
    "/photo.jpg": [200, "image/jpeg", "x"],
  };
  const crawled = await new SourceCrawler({
    seedUrl: `${OLD}/`,
    outputDir,
    downloadImages: false,
    fetcher: {
      fetch: async (url: string) => {
        const answer = answers[new URL(url).pathname];
        if (!answer) throw new Error("socket hang up: retry later");
        const [status, contentType, body] = answer;
        return { status, contentType, body: Buffer.from(body), finalUrl: url };
      },
    } as unknown as HttpPageFetcher,
  })
    .crawl()
    .finally(() => rmSync(outputDir, { recursive: true, force: true }));
  const settle = (approved?: RedirectsDocument) =>
    redirectObligation(run([], { sourceSiteManifest: crawled }), approved);
  const first = settle();
  assert.deepEqual(first?.proposal.unresolved, ["/brochure", "/busy", "/dropped"]);
  assert.deepEqual(
    first?.proposal.addresses.map((entry) => entry.unread),
    [undefined, "answered HTTP 200 with no HTML page", "answered HTTP 503", "could not be fetched"],
  );
  assert.equal(first?.proposal.crawl.status, "incomplete");
  assert.match(
    first?.proposal.crawl.reasons.join() ?? "",
    /4 address\(es\) could not be read as pages: .*\/busy answered HTTP 503.*\/photo\.jpg/,
    "a linked image is named and holds nothing up",
  );
  assert.deepEqual(first?.proposal.crawl.already_gone, ["/gone"]);
  const settled = settle(
    map({
      redirects: [
        { source: "/busy", destination: "/services" },
        { source: "/dropped", destination: "/" },
      ],
      retired: [{ source: "/brochure", reason: "out of print" }],
    }),
  );
  assert.equal(settled?.refusal, undefined);
  assert.equal(settled?.proposal.crawl.status, "incomplete", "deciding them reads nothing more");
});

void test("what the crawl never opens and what the old site redirected is not lost in silence", async () => {
  const outputDir = mkdtempSync(join(tmpdir(), "redirect-crawl-"));
  const links = ["/files/Price-List.pdf", "/register", "/category/3", "/moved", "/font.woff2"];
  const home = links.map((href) => `<a href="${href}">x</a>`).join("");
  const crawled = await new SourceCrawler({
    seedUrl: `${OLD}/`,
    outputDir,
    downloadImages: false,
    fetcher: {
      fetch: async (url: string) => {
        const path = new URL(url).pathname;
        assert.ok(["/", "/moved"].includes(path), `${path} is never requested`);
        const finalUrl = path === "/moved" ? `${OLD}/services/` : url;
        const body = path === "/" ? home + home : "<title>What we do</title>";
        return { status: 200, contentType: "text/html", body: Buffer.from(body), finalUrl };
      },
    } as unknown as HttpPageFetcher,
  })
    .crawl()
    .finally(() => rmSync(outputDir, { recursive: true, force: true }));
  const obligation = redirectObligation(run([], { sourceSiteManifest: crawled }), undefined);
  const proposal = obligation?.proposal;
  assert.deepEqual(proposal?.unresolved, ["/files/Price-List.pdf", "/moved"]);
  assert.match(obligation?.refusal ?? "", /neither kept, redirected nor retired/);
  const moved = proposal?.addresses.find((entry) => entry.source === "/moved");
  assert.equal(moved?.moved_to, "/services");
  assert.equal(moved?.suggested_destination, "/services");
  // Pages of a kind that has no successor are named, once each, and hold nothing up.
  assert.equal(proposal?.crawl.status, "incomplete");
  assert.deepEqual(proposal?.crawl.seen_not_crawled, ["/category/3", "/font.woff2", "/register"]);
  assert.match(
    proposal?.crawl.reasons.join() ?? "",
    /3 linked page\(s\) of a kind the crawl never/,
  );
  const settled = redirectObligation(
    run([], { sourceSiteManifest: crawled }),
    map({
      redirects: [{ source: "/moved", destination: "/services" }],
      retired: [{ source: "/files/Price-List.pdf", reason: "prices are on the page now" }],
    }),
  );
  assert.equal(settled?.refusal, undefined);
});

void test("a repeated slash in an old address is no dead end", () => {
  const pages = [{ url: `${OLD}/`, canonicalUrl: `${OLD}//about/` }];
  assert.deepEqual(redirectObligation(run(pages), undefined)?.proposal.unresolved, ["/about"]);
  const kept = redirectObligation(
    run([{ url: `${OLD}/`, canonicalUrl: `${OLD}//services//` }]),
    undefined,
  );
  assert.equal(kept?.refusal, undefined);
  for (const decision of [
    { redirects: [{ source: "/about", destination: "/services" }] },
    { retired: [{ source: "/about", reason: "gone" }] },
  ])
    assert.equal(redirectObligation(run(pages), map(decision))?.refusal, undefined);
});

void test("an address the host cannot match can still be retired, and only retired", () => {
  const odd = ["/wiki/Foo_(bar)", "/a+b", "/.well-known/old"];
  const reason = "no successor";
  assert.deepEqual(problemsOf({ retired: odd.map((source) => ({ source, reason })) }), []);
  for (const source of odd)
    assert.match(
      problemsOf({ redirects: [{ source, destination: "/" }] }).join(),
      /reads as a pattern|reserved/,
    );
  const approved = map({ retired: odd.map((source) => ({ source, reason })) });
  const pages = odd.map((source) => ({ url: `${OLD}${source}` }));
  assert.equal(redirectObligation(run(pages), approved)?.refusal, undefined);
});

void test("the exact address the old site used always has a rule", () => {
  const sources = (source: string) =>
    renderVercelRedirects([{ source, destination: "/services" }], ROUTES).map(
      (rule) => rule.source,
    );
  assert.deepEqual(sources("/old/index.html"), ["/old", "/old/", "/old/index.html"]);
  assert.deepEqual(sources("/v1.5/"), ["/v1.5", "/v1.5/"]);
  assert.deepEqual(sources("/v1.5"), ["/v1.5", "/v1.5/"]);
  assert.deepEqual(sources("/page.html/"), ["/page.html", "/page.html/"]);
  assert.deepEqual(sources("/page.html"), ["/page.html"]);
  // The proposal names the address as a map must write it, and a map that misses it does not cover it.
  const pages = [{ url: `${OLD}/old/index.html` }];
  assert.deepEqual(redirectObligation(run(pages), undefined)?.proposal.unresolved, [
    "/old/index.html",
  ]);
  const decided = (source: string) =>
    redirectObligation(run(pages), map({ redirects: [{ source, destination: "/services" }] }));
  assert.ok(decided("/old")?.refusal);
  assert.equal(decided("/old/index.html")?.refusal, undefined);
});

void test("a rule with a query stands before the plain rule for the same path", () => {
  const rules = renderVercelRedirects(
    [
      { source: "/shop", destination: "/services" },
      { source: "/shop?item=9", destination: "/contact" },
    ],
    ROUTES,
  );
  assert.deepEqual(
    rules.map((rule) => [rule.source, rule.destination, rule.has?.length ?? 0]),
    [
      ["/shop", "/contact/", 1],
      ["/shop/", "/contact/", 1],
      ["/shop", "/services/", 0],
      ["/shop/", "/services/", 0],
    ],
  );
});

void test("a redirect never hides a file of the site: everything the generator writes is refused", () => {
  const emitted = new Set([
    POSTHOG_BOOTSTRAP_PATH,
    "/l9-shell/design.css",
    "/_astro/index.abc123.css",
    "/images/hero.webp",
    "/favicon.ico",
    "/site.webmanifest",
    "/llms.txt",
    "/sitemap.xml",
  ]);
  const dir = "semantic/sce-gdr-02";
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".compile-request.yaml")))
    for (const { path } of parse(readFileSync(join(dir, name), "utf8")).outputs as {
      path: string;
    }[]) {
      if (path.startsWith("public/")) emitted.add(path.slice("public".length));
      const page = /^src\/pages\/(.+)\.ts$/.exec(path)?.[1];
      if (page) emitted.add(`/${page}`);
      if (path === "src/pages/404.astro") emitted.add("/404.html");
    }
  for (const expected of ["/robots.txt", "/sitemap-0.xml", "/404.html", "/theme.css"])
    assert.ok(emitted.has(expected), `the requests emit ${expected}`);
  for (const source of emitted)
    assert.match(
      problemsOf({ redirects: [{ source, destination: "/" }] }).join(),
      /a file or asset path of the new site/,
      source,
    );
  // An old page that merely resembles one keeps its redirect.
  for (const source of ["/sitemap", "/images-of-our-work", "/fontset"])
    assert.deepEqual(problemsOf({ redirects: [{ source, destination: "/services" }] }), [], source);
});

void test("the old sitemap address may lead to the site's own sitemap index, and nowhere else", () => {
  const move = (source: string, destination: string) =>
    problemsOf({ redirects: [{ source, destination }] }).join();
  assert.equal(move("/sitemap.xml", "/sitemap-index.xml"), "");
  for (const destination of ["/", "/services", "/sitemap-0.xml", "/sitemap.xml", "/robots.txt"])
    assert.match(move("/sitemap.xml", destination), /a file or asset path/, destination);
  for (const source of ["/sitemap-index.xml", "/sitemap-0.xml", "/sitemap.xml?a=1", "/robots.txt"])
    assert.match(move(source, "/sitemap-index.xml"), /a file or asset path/, source);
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
    /1 address\(es\) could not be read as pages: https:\/\/x could not be fetched/,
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

void test("the plan refuses a lost address right after the crawl, before design, content or images", async () => {
  const ctx = fixtureContext();
  try {
    ctx.domainSpec.seo_contract = { ...ctx.domainSpec.seo_contract, site_url: OLD };
    ctx.domainSpec.assets = {
      sourceSite: { url: OLD, enabled: true },
    } as unknown as DomainSpec["assets"];
    ctx.buildIntent = "REDESIGN_IMPROVE";
    const { requestPath, specPath } = prepareCompilerPathFixture(ctx);
    const plan = buildFactoryExecutionPlan({
      mode: "local-proof",
      buildIntent: "REDESIGN_IMPROVE",
      specPath,
      realization: { mode: "semantic-compiler", requestPath },
    });
    const names = plan.stages.map((stage) => stage.name);
    const at = names.indexOf("source-site-ingestion");
    for (const paid of ["design-intelligence", "redesign-content-authority", "image-generation"])
      assert.ok(at < names.indexOf(paid), paid);
    // A crawl already recorded: the stage reuses it and requests nothing.
    const crawled = manifest([{ url: `${OLD}/`, nav: ["/"] }, { url: `${OLD}/gallery` }]);
    Object.assign(crawled.pages[0] ?? {}, { bodyText: "Home", phones: ["919-555-0100"] });
    await ctx.evidenceStore.writeSourceSite(crawled);
    const ingest = () => Promise.resolve(plan.stages[at]?.run(ctx));
    await assert.rejects(ingest(), /neither kept, redirected nor retired: \/gallery/);
    assert.ok(await ctx.evidenceStore.readSourceSite(), "the crawl is kept for the resume");
    assert.ok(existsSync(join(ctx.evidenceStore.rootDir, REDIRECT_PROPOSAL_FILE)));

    // The operator's map settles it, but only once the request pins it.
    const file = join(requestPath, "..", "redirects.json");
    const retired = [{ source: "/gallery", reason: "photos moved to the pages" }];
    const text = JSON.stringify({ ...emptyRedirects(ctx.clientId), approval: APPROVAL, retired });
    const request = readFileSync(requestPath, "utf8");
    const pinned = (
      parse(request) as { semantic_inputs: { ref: string; digest: string }[] }
    ).semantic_inputs.find((input) => input.ref.startsWith("website-bot.redirects/"))?.digest;
    writeFileSync(file, text);
    await assert.rejects(ingest(), /changed after the compile request pinned it/);
    const digest = `sha256:${createHash("sha256").update(text).digest("hex")}`;
    writeFileSync(requestPath, request.replaceAll(String(pinned), digest));
    await ingest();
  } finally {
    cleanupContext(ctx);
  }
});

void test("a run's compile request is never built from a redirect map that cannot ship", () => {
  const ctx = fixtureContext();
  try {
    const { requestPath, specPath } = prepareCompilerPathFixture(ctx);
    const template = parse(readFileSync(requestPath, "utf8")) as RunRequestTemplate;
    const input = template.semantic_inputs?.find((entry) => entry.ref.includes(".redirects/"));
    assert.ok(input?.path);
    const build = () => buildRunRequest(template, ctx, { workspaceRoot: process.cwd(), specPath });
    build();
    // Undecided by anyone, and pinned: only the map's own check can refuse it.
    const text = JSON.stringify({
      ...emptyRedirects(ctx.clientId),
      redirects: [{ source: "/drains", destination: "https://elsewhere.example/" }],
    });
    writeFileSync(input.path, text);
    input.digest = `sha256:${createHash("sha256").update(text).digest("hex")}`;
    assert.throws(build, /redirect map refused: .*names no approval.*off this site/);
  } finally {
    cleanupContext(ctx);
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
