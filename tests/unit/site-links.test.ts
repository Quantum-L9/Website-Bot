// L9_META: layer=test, role=site_links_unit, status=active, version=1.0.0
//
// The links of a site as a whole (src/validation/site-links.ts), the links a content package must carry
// (packageLinkFaults) and what the site is judged against (siteLinkExpectation). Every fault here is a
// negative control: the same input without the fault passes.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type {
  LinkPlacement,
  PageContentContractV1,
  StructuredContentPackageV1,
} from "@quantum-l9/bot-interop";
import { internalLinkExpectations } from "../../src/realization/internalLinks.js";
import {
  packageLinkFaults,
  seoContentBlueprintRequestRoutes,
} from "../../src/stages/RedesignContentAuthorityStage.js";
import { siteLinkExpectation } from "../../src/stages/RenderedSiteValidationStage.js";
import { evaluateRouteFacts, siteLinkCheck } from "../../src/validation/rendered-site.js";
import {
  type MainLink,
  type SiteLinkPage,
  siteLinkReport,
} from "../../src/validation/site-links.js";

const MENU = ["/", "/services", "/contact"];
const page = (
  route: string,
  main: Array<string | MainLink> = [],
  rest: Partial<SiteLinkPage> = {},
): SiteLinkPage => {
  const main_links = main.map((link) =>
    typeof link === "string" ? { href: link, text: link, region: "related" as const } : link,
  );
  return {
    route,
    indexable: true,
    internal_links: [...MENU, ...main_links.map((link) => link.href)],
    main_links,
    ...rest,
  };
};
const LINKED = [
  page("/", ["/services", "/contact"]),
  page("/services", ["/contact/"]),
  page("/contact", ["/"]),
];
const faultsOf = (
  pages: readonly SiteLinkPage[],
  expected = { planned: new Set(MENU), redirects: [] as string[] },
) => siteLinkReport(pages, expected).faults;

void test("a site whose pages link to each other passes, with or without a trailing slash", () => {
  assert.deepEqual(faultsOf(LINKED), []);
  const row = siteLinkCheck(LINKED, { planned: new Set(MENU), redirects: [] });
  assert.equal(row.status, "PASS");
  assert.match(row.detail, /3 page\(s\)/);
});

const UNPLANNED = { planned: new Set<string>(), redirects: [] };

void test("a page only the menu links to is a fault when the contract planned a link to it", () => {
  const pages = [page("/", ["/services"]), page("/services", ["/"]), page("/contact", ["/"])];
  assert.deepEqual(faultsOf(pages), [
    "only the header or footer links to /contact; no page's content does",
  ]);
  assert.deepEqual(siteLinkCheck(pages, { planned: new Set(["/contact"]), redirects: [] }).faults, [
    "only the header or footer links to /contact; no page's content does",
  ]);
  // SEO-Bot planned the site and found no page to link this one from: said, not refused.
  const before = siteLinkCheck(pages, { planned: new Set(["/services"]), redirects: [] });
  assert.equal(before.status, "PASS");
  assert.match(before.detail, /only the header or footer links to \/contact/);
});

void test("a page nothing links to is a fault whether or not the links were planned", () => {
  const lost = [...LINKED, page("/lost", ["/"])];
  assert.deepEqual(faultsOf(lost, UNPLANNED), ["no page links to /lost"]);
  // A page kept out of search is reached from a form or a mail, not from a link.
  assert.deepEqual(faultsOf([...LINKED, page("/lost", ["/"], { indexable: false })]), []);
});

void test("a self link and a repeated link are faults; an anchor on the page and a repeated action are not", () => {
  const action = (href: string): MainLink => ({
    href,
    text: "Talk to us",
    region: "related",
    action: true,
  });
  const home = (main: Array<string | MainLink>) => [
    page("/", ["/services", "/contact", ...main]),
    ...LINKED.slice(1),
  ];
  assert.deepEqual(faultsOf(home(["/"])), ["/ links to itself"]);
  assert.deepEqual(faultsOf(home(["/services/"])), ["/ links to /services 2 times"]);
  assert.deepEqual(faultsOf(home(["/#form", action("/contact"), action("/contact")])), []);
  // The action alone still leads somewhere: the page it opens is linked from this one.
  const byAction = [page("/", ["/services", action("/contact")]), ...LINKED.slice(1)];
  assert.deepEqual(faultsOf([byAction[0]!, page("/services", ["/"]), byAction[2]!]), []);
  // So does one that opens a section of another page, as the form actions do, and one that a
  // breadcrumb to the same page precedes.
  const toForm = page("/", ["/services", action("/contact#quote")]);
  assert.deepEqual(faultsOf([toForm, page("/services", ["/"]), page("/contact", ["/"])]), []);
  const crumb: MainLink = { href: "/contact", text: "Contact", region: "navigation" };
  const below = page("/services", ["/", crumb, action("/contact")]);
  assert.deepEqual(faultsOf([page("/", ["/services"]), below, page("/contact", ["/"])]), []);
  const crumbOnly = page("/services", ["/", crumb]);
  assert.deepEqual(faultsOf([page("/", ["/services"]), crumbOnly, page("/contact", ["/"])]), [
    "only the header or footer links to /contact; no page's content does",
  ]);
});

void test("a link that arrives only through the site's own redirect is a fault, wherever it stands", () => {
  const expected = { planned: new Set(MENU), redirects: ["/old", "/old/"] };
  assert.deepEqual(faultsOf(LINKED, expected), []);
  const [home, ...others] = LINKED;
  const pages = [
    { ...home!, internal_links: [...home!.internal_links, "/old/?from=menu"] },
    ...others,
  ];
  assert.deepEqual(faultsOf(pages, expected), ["/ links to /old/?from=menu, which only redirects"]);
});

void test("the expectation reads the plan from the contract and the redirects from the built site's vercel.json", () => {
  const project = mkdtempSync(join(tmpdir(), "wb-site-links-"));
  try {
    const dist = join(project, "dist");
    mkdirSync(dist);
    const contract = (placement?: LinkPlacement) =>
      ({
        pageContentContract: {
          payload: {
            routes: [
              {
                route_id: "home",
                path: "/",
                internal_link_requirements: [{ target_route_id: "x", purpose: "p", placement }],
              },
              { route_id: "x", path: "/x/", internal_link_requirements: [] },
            ],
          },
        },
      }) as unknown as Parameters<typeof siteLinkExpectation>[0];
    assert.deepEqual(siteLinkExpectation({}, dist), UNPLANNED);
    writeFileSync(
      join(project, "vercel.json"),
      JSON.stringify({
        redirects: [
          { source: "/old", destination: "/", permanent: true },
          {
            source: "/page",
            has: [{ type: "query", key: "id", value: { eq: "1" } }],
            destination: "/",
            permanent: true,
          },
        ],
      }),
    );
    assert.deepEqual(siteLinkExpectation(contract("related"), dist), {
      planned: new Set(["/x"]),
      redirects: ["/old"],
    });
    assert.equal(siteLinkExpectation(contract(), dist).planned.size, 0);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* The package against its contract                                     */
/* ------------------------------------------------------------------ */

type ContentRoute = StructuredContentPackageV1["routes"][number];
const COPY = "Most teams start with a pier repair before they plan a new dock.";

function contractFor(placement?: LinkPlacement): PageContentContractV1 {
  return {
    routes: [
      {
        route_id: "home",
        path: "/",
        internal_link_requirements: [{ target_route_id: "piers", purpose: "p", placement }],
      },
      { route_id: "piers", path: "/pier-repair", internal_link_requirements: [] },
    ],
  } as unknown as PageContentContractV1;
}

function content(home: Partial<ContentRoute>): StructuredContentPackageV1 {
  const route = (route_id: string, path: string): Partial<ContentRoute> => ({
    route_id,
    path,
    sections: [
      { section_id: "hero", blocks: [{ kind: "paragraph", text: "A dock that lasts." }] },
      { section_id: "body", blocks: [{ kind: "paragraph", text: COPY }] },
    ],
    internal_links: [],
  });
  return {
    routes: [{ ...route("home", "/"), ...home }, route("piers", "/pier-repair")],
  } as unknown as StructuredContentPackageV1;
}

const LISTED = [{ target_route_id: "piers", anchor_text: "Pier repair" }];
const IN_COPY = {
  section_id: "body",
  block_index: 0,
  target_route_id: "piers",
  anchor_text: "pier repair",
};
const codes = (contract: PageContentContractV1, home: Partial<ContentRoute>) =>
  packageLinkFaults(contract, content(home)).map((fault) => fault.split(" ")[0]);

void test("a package carries the links its contract asks for, each where it belongs", () => {
  assert.deepEqual(codes(contractFor(), { internal_links: LISTED }), []);
  assert.deepEqual(codes(contractFor("related"), { internal_links: LISTED }), []);
  assert.deepEqual(codes(contractFor("contextual"), { contextual_links: [IN_COPY] }), []);

  assert.deepEqual(codes(contractFor("related"), {}), ["MISSING_REQUIRED_LINK"]);
  assert.deepEqual(codes(contractFor("contextual"), { internal_links: LISTED }), [
    "MISSING_CONTEXTUAL_LINK",
  ]);
  // Copy changed after its links were found: the words are no longer there.
  const moved = { ...IN_COPY, section_id: "hero" };
  assert.deepEqual(codes(contractFor("contextual"), { contextual_links: [moved] }), [
    "ANCHOR_NOT_IN_PLACE",
  ]);
  assert.deepEqual(
    codes(contractFor("related"), { internal_links: LISTED, contextual_links: [IN_COPY] }),
    ["UNREQUESTED_LINK"],
  );
  for (const [target, code] of [
    ["home", "SELF_LINK"],
    ["gone", "UNKNOWN_TARGET"],
    ["piers", "DUPLICATE_LINK"],
  ] as const)
    assert.deepEqual(
      codes(contractFor("related"), {
        internal_links: [...LISTED, { target_route_id: target, anchor_text: "Another page" }],
      }),
      [code],
    );
});

void test("a package written before links were planned stays usable on a resume", () => {
  const listed = [
    ...LISTED,
    { target_route_id: "piers", anchor_text: "Piers again" },
    { target_route_id: "home", anchor_text: "Home page" },
  ];
  assert.deepEqual(codes(contractFor(), { internal_links: listed }), []);
  assert.deepEqual(codes(contractFor("related"), { internal_links: listed }).sort(), [
    "DUPLICATE_LINK",
    "SELF_LINK",
  ]);
  // Neither can be shown at all, so neither is let through.
  assert.deepEqual(codes(contractFor(), {}), ["MISSING_REQUIRED_LINK"]);
  const gone = [...LISTED, { target_route_id: "gone", anchor_text: "Gone" }];
  assert.deepEqual(codes(contractFor(), { internal_links: gone }), ["UNKNOWN_TARGET"]);
});

void test("every recorded content package keeps its links under the new admission", () => {
  for (const file of [
    "fixtures/replay/seo-bot/05-structured-content.json",
    "fixtures/replay-qap/seo-bot/04-structured-content.json",
    "tests/quality/replay-overlay/seo-bot/05-structured-content.json",
  ]) {
    const reply = JSON.parse(readFileSync(file, "utf-8")) as {
      payload: StructuredContentPackageV1;
    };
    const { routes } = reply.payload;
    assert.ok(routes.length > 0, file);
    const contract = {
      routes: routes.map(({ route_id, path }) => ({
        route_id,
        path,
        internal_link_requirements: [],
      })),
    } as unknown as PageContentContractV1;
    assert.deepEqual(packageLinkFaults(contract, reply.payload), [], file);
  }
});

void test("the request says which pages are kept out of search", () => {
  const spec = {
    routes: [
      { slug: "/", title: "Home", components: [] },
      { slug: "/thanks", title: "Thanks", components: [], noindex: true },
    ],
  } as unknown as Parameters<typeof seoContentBlueprintRequestRoutes>[0];
  const [home, thanks] = seoContentBlueprintRequestRoutes(spec, {});
  assert.equal(home && "indexable" in home, false);
  assert.equal(thanks?.indexable, false);
});

/* ------------------------------------------------------------------ */
/* The rendered page against the package                                */
/* ------------------------------------------------------------------ */

void test("a link in the copy must be rendered in its own section's text; the related list does not stand in", () => {
  const expectations = internalLinkExpectations({
    domainSpec: {
      routes: [
        { slug: "/", title: "Home", components: [] },
        { slug: "/pier-repair", title: "Piers", components: [] },
      ],
    },
    structuredContentPackage: {
      payload: content({ internal_links: LISTED, contextual_links: [IN_COPY] }),
    },
  } as unknown as Parameters<typeof internalLinkExpectations>[0]);
  const expected = expectations.get("/");
  // A page linked in a sentence is not asked for again in the list.
  assert.deepEqual(expected, {
    links: [],
    contextual: [{ href: "/pier-repair", text: "pier repair", section_id: "body" }],
    problems: [],
  });

  const dist = mkdtempSync(join(tmpdir(), "wb-contextual-"));
  try {
    mkdirSync(join(dist, "pier-repair"));
    writeFileSync(join(dist, "pier-repair", "index.html"), "<!doctype html>");
    const check = (link: Partial<MainLink>) =>
      evaluateRouteFacts(
        {
          title: "Home",
          h1_count: 1,
          h1_text: "Home",
          has_main: true,
          nav_link_count: 1,
          meta_description: "d",
          canonical: "/",
          body_text_length: 500,
          scroll_width: 100,
          inner_width: 100,
          images: [],
          internal_links: [],
          json_ld_blocks: [],
          main_links: [
            {
              href: "/pier-repair",
              text: "pier repair",
              section_id: "body",
              region: "contextual",
              in_copy: true,
              ...link,
            },
          ],
        },
        200,
        [],
        [],
        dist,
        { slug: "/", title: "Home", expect: { images: [], internal_links: expected } },
      ).find((row) => row.name === "required_internal_links")?.status;
    assert.equal(check({}), "PASS");
    assert.equal(check({ section_id: "hero" }), "FAIL", "wrong section");
    assert.equal(check({ region: "related" }), "PASS", "a bullet that is only the link");
    assert.equal(check({ in_copy: false, section_id: null }), "FAIL", "related list only");
    assert.equal(check({ in_copy: false }), "FAIL", "a button in the section");
    assert.equal(check({ text: "Pier repair" }), "FAIL", "other words");
    assert.equal(check({ href: "/" }), "FAIL", "other page");
    rmSync(join(dist, "pier-repair", "index.html"));
    assert.equal(check({}), "FAIL", "the page was not built");
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});
