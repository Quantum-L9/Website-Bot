// L9_META: layer=test, role=contextual_links_build, status=active, version=1.0.0
//
// Links inside the body copy, from the content package to the page a visitor reads: a built sce-gdr-02
// site shows each planned link in its own sentence, changes no word of the copy, drops the page from
// the related list, and passes the rendered link checks. The build needs npm and Chromium but no
// compiler: the links are placed in the realized site data exactly where the compiler binds them.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  anchorSpans,
  type ContextualLink,
  type StructuredContentRoute,
} from "@quantum-l9/bot-interop";
import { chromium } from "playwright";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import { siteExpectations } from "../../src/campaigns/site-expectations.js";
import { linkPlacementsByRoute } from "../../src/intelligence/compile-page-content-contract.js";
import { internalLinkExpectations } from "../../src/realization/internalLinks.js";
import { measurePageAcceptance } from "../../src/validation/page-acceptance.js";
import { PlaywrightSiteRenderer, StaticDistServer } from "../../src/validation/rendered-site.js";
import type { SiteLinkPage } from "../../src/validation/site-links.js";

const ROOT = process.cwd();
const TREE = "realized/sce-gdr-02/ci-test-client";
const CONTENT = /^(export const content: ContentRoute\[\] = )(.*);$/m;

/** A copy of a realized tree with its content edited. */
function editedTree(edit: (routes: StructuredContentRoute[]) => void, realized = TREE) {
  const work = mkdtempSync(join(tmpdir(), "contextual-links-"));
  const tree = join(work, "tree");
  cpSync(join(ROOT, realized), tree, { recursive: true });
  const path = join(tree, "src/data/site.ts");
  const text = readFileSync(path, "utf8");
  const routes = JSON.parse(CONTENT.exec(text)?.[2] ?? "null") as StructuredContentRoute[];
  edit(routes);
  writeFileSync(
    path,
    text.replace(CONTENT, (_line, head: string) => `${head}${JSON.stringify(routes)};`),
  );
  return { work, tree, routes, done: () => rmSync(work, { recursive: true, force: true }) };
}

interface Presentation {
  copyParts(
    place: { route: string; section: string; block: number; item?: number },
    text: string,
  ): { text: string; href?: string }[];
  relatedLinks(path: string): { label: string; href: string }[];
}
const presentationOf = (tree: string) =>
  import(pathToFileURL(join(tree, "src/lib/presentation.ts")).href) as Promise<Presentation>;

const link = (
  section_id: string,
  block_index: number,
  target_route_id: string,
  anchor_text: string,
  item_index?: number,
): ContextualLink => ({
  section_id,
  block_index,
  target_route_id,
  anchor_text,
  ...(item_index === undefined ? {} : { item_index }),
});

const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&#39;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

test("a planned link stands in its own sentence, and the page is not listed again under it", {
  timeout: 600_000,
}, async () => {
  const RAW = "Ask <b>us</b> & read the example steps before you decide.";
  const site = editedTree((routes) => {
    const [home, services, contact] = routes;
    assert.ok(home && services && contact);
    const trust = home.sections[2]?.blocks[0];
    assert.equal(trust?.kind, "paragraph");
    if (trust?.kind === "paragraph") trust.text = RAW;
    home.contextual_links = [
      // The opening paragraph, which the template prints as the lede, and a text with markup in it.
      link("hero", 0, "/contact", "complete, compilable client"),
      link("trust", 0, "/services", "the example steps"),
    ];
    // A step that is nothing but its link.
    services.contextual_links = [link("list", 1, "/contact", "Receive an example reply", 1)];
    contact.contextual_links = [link("form", 0, "/", "This page")];
  });
  try {
    const built = await compilerPipeline({ root: ROOT, config: {} as never }).build(
      site.tree,
      join(site.work, "site"),
    );
    assert.ok("dist" in built, JSON.stringify(built));
    const dist = (built as { dist: string }).dist;
    const home = readFileSync(join(dist, "index.html"), "utf8");
    const services = readFileSync(join(dist, "services/index.html"), "utf8");
    assert.match(home, / a <a href="\/contact">complete, compilable client<\/a>\.<\/span><\/p>/);
    assert.match(home, /&lt;b&gt;us&lt;\/b&gt; &amp; read <a href="\/services">the example steps/);
    assert.match(
      services,
      /<li><span><a href="\/contact">Receive an example reply<\/a><\/span><\/li>/,
    );
    assert.doesNotMatch(home, /aria-label="Related pages"/, "both targets are linked in the copy");

    // No word of the copy changed, and what carries no link is printed as it was.
    for (const [html, route] of [
      [home, site.routes[0]],
      [services, site.routes[1]],
    ] as const)
      for (const block of route?.sections.flatMap((section) => section.blocks) ?? [])
        for (const text of "items" in block ? block.items : [block.text])
          assert.ok(textOf(html).includes(text), text);

    const pages = site.routes.map((route) => ({
      slug: route.path,
      title: route.path,
      components: [],
    }));
    const render = async (routes: StructuredContentRoute[]) => {
      const expected = internalLinkExpectations({
        domainSpec: { routes: pages },
        structuredContentPackage: { payload: { routes } },
      } as unknown as Parameters<typeof internalLinkExpectations>[0]);
      let read: readonly SiteLinkPage[] = [];
      const report = await new PlaywrightSiteRenderer().render({
        buildId: "contextual-links",
        clientId: "ci-test-client",
        distDir: dist,
        links: { planned: new Set(["/", "/services", "/contact"]), redirects: [] },
        onLinks: (found) => {
          read = found;
        },
        viewports: [{ name: "mobile", width: 390, height: 844 }],
        routes: pages.map(({ slug, title }) => {
          const internal_links = expected.get(slug);
          return {
            slug,
            title,
            ...(internal_links ? { expect: { images: [], internal_links } } : {}),
          };
        }),
        screenshotDir: join(site.work, "shots"),
      });
      const rows = [...report.site_checks, ...report.routes.flatMap((route) => route.checks)];
      return {
        rows: rows.filter((row) => /links/.test(row.name)),
        faults: rows.flatMap((row) => (row.status === "FAIL" ? (row.faults ?? [row.detail]) : [])),
        read,
      };
    };
    const good = await render(site.routes);
    assert.deepEqual(good.faults, []);
    assert.ok(good.rows.some((row) => row.name === "site_links"));
    assert.deepEqual(
      good.read.flatMap((page) =>
        page.main_links
          .filter((entry) => entry.in_copy)
          .map((entry) => `${page.route} ${entry.section_id} ${entry.href}`),
      ),
      ["/ hero /contact", "/ trust /services", "/services list /contact", "/contact form /"],
    );

    // The same site against a package that places one of the links in another section.
    const moved = structuredClone(site.routes);
    const target = moved[0]?.contextual_links?.[1];
    assert.ok(target);
    target.section_id = "services";
    assert.deepEqual((await render(moved)).faults, [
      '"the example steps" to /services is not a link in the text of section services',
    ]);
  } finally {
    site.done();
  }
});

test("a link in a pull quote or in a row of a ruled list leaves the sentence whole, and the copy gate reads it whole", {
  timeout: 600_000,
}, async () => {
  const SECTION = "spec-component-2";
  const site = editedTree((routes) => {
    const home = routes.find((route) => route.path === "/");
    assert.ok(home);
    // Two links of one paragraph, named last first.
    home.contextual_links = [
      link(SECTION, 0, "/revops", "sales effort"),
      link(SECTION, 0, "/how-it-works", "commercial knowledge"),
      link(SECTION, 1, "/crm-transformation", "records across", 0),
    ];
    // Items written "Name: text": a link in the name, one in the text, and one over both.
    const how = routes.find((route) => route.path === "/how-it-works");
    assert.ok(how);
    how.contextual_links = [
      link(SECTION, 0, "/crm-transformation", "Transform", 1),
      link(SECTION, 0, "/revops", "prioritize opportunities", 2),
      link(SECTION, 0, "/contact", "Deals: support", 3),
    ];
  }, "realized/sce-gdr-02/quantumaipartners_com.v1");
  const browser = await chromium.launch();
  try {
    const built = await compilerPipeline({ root: ROOT, config: {} as never }).build(
      site.tree,
      join(site.work, "site"),
    );
    assert.ok("dist" in built, JSON.stringify(built));
    const dist = (built as { dist: string }).dist;
    const { acceptance } = siteExpectations(
      ROOT,
      "semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml",
    );
    const verdicts = async () => {
      const report = await measurePageAcceptance({
        dist,
        expectation: acceptance,
        viewports: [{ name: "mobile", width: 390, height: 844 }],
      });
      assert.deepEqual(report.errors, []);
      return report.rows.filter((row) => row.status !== "PASS").map((row) => row.detail);
    };
    assert.deepEqual(await verdicts(), []);

    const server = await new StaticDistServer().start(dist);
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.goto(server.baseUrl);
      const quote = page.locator("blockquote.pull-quote", { hasText: "commercial knowledge" });
      assert.deepEqual(await quote.locator("a").allInnerTexts(), [
        "commercial knowledge",
        "sales effort",
      ]);
      const row = page.locator(".list-glyph-fractured li", { hasText: "records across" });
      assert.equal(await row.locator("a").getAttribute("href"), "/crm-transformation");
      assert.equal(await row.innerText(), "Disconnected records across systems");

      await page.goto(`${server.baseUrl}/how-it-works/`);
      const steps = page
        .locator("ol.steps > li, ol > li")
        .filter({ hasText: /^(Connect|Enrich|Activate|Close)/ });
      assert.equal(await steps.count(), 4);
      const step = async (index: number) => {
        const item = steps.nth(index);
        return {
          name: await item.locator(".item-name a").allTextContents(),
          text: await item.locator(".item-text a").allTextContents(),
          all: await item.locator("a").allTextContents(),
          split: await item.locator(".item").count(),
        };
      };
      assert.deepEqual(await step(0), { name: [], text: [], all: [], split: 1 });
      // An item without a link is printed as if no link existed on the page.
      assert.equal(
        await steps.nth(0).innerHTML(),
        '<span class="item"><strong class="item-name">Connect<span class="item-colon">:</span></strong> ' +
          '<span class="item-text item-sentence">bring your existing CRM and relevant enterprise records together for analysis.</span></span>',
      );
      assert.deepEqual(await step(1), {
        name: ["Transform"],
        text: [],
        all: ["Transform"],
        split: 1,
      });
      // The first words after the name.
      const words = "prioritize opportunities";
      assert.deepEqual(await step(2), { name: [], text: [words], all: [words], split: 1 });
      assert.deepEqual(await step(3), {
        name: [],
        text: [],
        all: ["Deals: support"],
        split: 0,
      });
      const how = site.routes.find((route) => route.path === "/how-it-works");
      const block = how?.sections.find((entry) => entry.section_id === SECTION)?.blocks[0];
      assert.deepEqual(await steps.allTextContents(), block && "items" in block && block.items);
    } finally {
      await browser.close();
      await server.close();
    }

    // Reading a block whole hides nothing: a word nobody accepted is still found next to a link.
    const path = join(dist, "index.html");
    const html = readFileSync(path, "utf8");
    const changed = html.replace("Disconnected <a", "Truly disconnected <a");
    assert.notEqual(changed, html);
    writeFileSync(path, changed);
    assert.match(
      (await verdicts()).join("; "),
      /no accepted input: "Truly disconnected records across systems"/,
    );
  } finally {
    await browser.close();
    site.done();
  }
});

test("the template links exactly the words the contract's own rule finds", async () => {
  const site = editedTree((routes) => {
    const [home] = routes;
    assert.ok(home);
    home.contextual_links = [
      link("hero", 0, "/contact", "CRM"),
      link("hero", 1, "/services", "graph of accounts"),
      link("hero", 2, "/contact", "CRM"),
    ];
  });
  try {
    const { copyParts, relatedLinks } = await presentationOf(site.tree);
    // One link per page: of several to the same page only the first is shown.
    assert.deepEqual(relatedLinks("/"), []);
    const read = (block: number, text: string) =>
      copyParts({ route: "/", section: "hero", block }, text);
    for (const text of ["Your CRM, read well.", "CRM", "A non-CRM-based CRMs list", "crm"]) {
      const [span] = anchorSpans(text, "CRM");
      const parts = read(0, text);
      assert.equal(parts.map((part) => part.text).join(""), text);
      assert.equal(parts.filter((part) => part.href).length, span ? 1 : 0, text);
      if (span) {
        const at = parts.findIndex((part) => part.href);
        const before = parts.slice(0, at).map((part) => part.text);
        assert.equal(before.join("").length, span.start, text);
      }
    }
    assert.deepEqual(read(1, "A graph of accounts."), [
      { text: "A " },
      { text: "graph of accounts", href: "/services" },
      { text: "." },
    ]);
    // Another place, another section and another list item are left alone.
    assert.deepEqual(read(2, "Your CRM."), [{ text: "Your CRM." }]);
    assert.deepEqual(copyParts({ route: "/", section: "trust", block: 0 }, "CRM"), [
      { text: "CRM" },
    ]);
    assert.deepEqual(copyParts({ route: "/", section: "hero", block: 0, item: 0 }, "CRM"), [
      { text: "CRM" },
    ]);
  } finally {
    site.done();
  }
});

test("words with punctuation of their own are found as they are written", async () => {
  for (const [anchor, text] of [
    ["(beta) plan", "Our (beta) plan is open."],
    ["C++", "We write C++ daily."],
    ["a|b tests", "Run a|b tests first."],
    ["été", "En été, nous."],
    ["$& cost", "The $& cost is low."],
  ] as const) {
    const site = editedTree((routes) => {
      const [home] = routes;
      assert.ok(home);
      home.contextual_links = [link("hero", 0, "/contact", anchor)];
    });
    try {
      const { copyParts } = await presentationOf(site.tree);
      const parts = copyParts({ route: "/", section: "hero", block: 0 }, text);
      assert.equal(parts.map((part) => part.text).join(""), text);
      assert.equal(parts.find((part) => part.href)?.text, anchor);
      assert.equal(anchorSpans(text, anchor).length, 1);
    } finally {
      site.done();
    }
  }
});

test("a link the page cannot show leaves the words as they are", async () => {
  const site = editedTree((routes) => {
    const [home] = routes;
    assert.ok(home);
    home.contextual_links = [
      link("hero", 0, "/", "itself"),
      link("hero", 0, "/gone", "a lost page"),
      link("hero", 0, "/contact", "these words"),
      link("hero", 0, "/services", "words are"),
    ];
  });
  try {
    const { copyParts } = await presentationOf(site.tree);
    const read = (text: string) => copyParts({ route: "/", section: "hero", block: 0 }, text);
    assert.deepEqual(read("It links itself and a lost page."), [
      { text: "It links itself and a lost page." },
    ]);
    // Two links over the same words: the first stands, and no text is lost or doubled.
    assert.deepEqual(read("Read: these words are here."), [
      { text: "Read: " },
      { text: "these words", href: "/contact" },
      { text: " are here." },
    ]);
  } finally {
    site.done();
  }
});

test("a route offers links in its copy only when it has a section of body copy", () => {
  const placements = (...sections: Array<string | [string, string[]]>) => {
    const blueprint = {
      payload: {
        routes: [
          {
            route_id: "/x",
            sections: sections.map((entry) => {
              const [component_class, content_slots] =
                typeof entry === "string" ? [entry, ["body"]] : entry;
              return { section_id: component_class, component_class, content_slots };
            }),
          },
        ],
      },
    } as unknown as Parameters<typeof linkPlacementsByRoute>[0];
    return linkPlacementsByRoute(blueprint)["/x"];
  };
  for (const copy of ["prose", "hero", "process", "services_overview", "editorial"])
    assert.deepEqual(placements("cta", copy), ["contextual", "related"], copy);
  // Every class SEO-Bot treats as functional (its FUNCTIONAL_COMPONENT_CLASSES), and the FAQ: offering
  // a link in the copy of a page with nothing else would ask for one SEO-Bot has no place for.
  for (const functional of [
    "form",
    "contact_form",
    "lead_form",
    "quote_form",
    "booking_form",
    "cta",
    "cta_band",
    "cta_banner",
    "final_cta",
    "map",
    "location_map",
    "service_area",
    "service_area_map",
    "contact_details",
    "Contact Info",
    "confirmation",
    "faq",
    "disclaimer",
    "compliance_note",
  ])
    assert.deepEqual(placements(functional), ["related"], functional);
  assert.deepEqual(placements(["prose", ["faq"]]), ["related"]);
  assert.deepEqual(placements(), ["related"]);
});
