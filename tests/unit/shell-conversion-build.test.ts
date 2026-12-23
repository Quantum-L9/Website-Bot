// L9_META: layer=test, role=shell_conversion_build, status=active, version=1.0.0
//
// What a visitor and a search engine meet on a built sce-gdr-02 site: the provider form this build
// verified (titled, its height reserved, no layout shift), tracked email links, related pages, menus
// without noindex routes, the not-found page, the tab icon and share image from delivered assets, and
// the page language. The build needs npm and Chromium but no compiler: each case replaces values in
// the realized site data exactly where the compiler binds them.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";
import { shellPolicy } from "../../src/build-sandbox/shell-policy.js";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import { StaticDistServer } from "../../src/validation/rendered-site.js";

const ROOT = process.cwd();
const TREE = "realized/sce-gdr-02/ci-test-client";
const EMBED = "https://www.cognitoforms.com/f/XahKK9dVBE6JTM2z_XX_RA/9";
const EMAIL = "hello@ci-test.example";
const LOGO = {
  id: "logo",
  placement: "global:logo",
  src: "/images/logo.png",
  alt: "CI Test Business logo",
  width: 512,
  height: 512,
  source: "provided",
  sha256: "0".repeat(64),
};

// biome-ignore lint/suspicious/noExplicitAny: the realized site data is edited field by field.
type Data = Record<string, any>;

/** Builds a copy of the realized tree with `edit` applied to its site data; returns its dist. */
async function build(
  edit: (data: Data) => void,
  options: { rename?: [string, string] } = {},
): Promise<{ dist: string; done: () => void }> {
  const work = mkdtempSync(join(tmpdir(), "shell-conversion-"));
  const tree = join(work, "tree");
  cpSync(join(ROOT, TREE), tree, { recursive: true });
  const path = join(tree, "src/data/site.ts");
  let text = readFileSync(path, "utf8");
  if (options.rename) {
    const [from, to] = options.rename;
    text = text.replaceAll(`"${from}"`, `"${to}"`);
    renameSync(join(tree, `src/pages${from}`), join(tree, `src/pages${to}`));
    const page = join(tree, `src/pages${to}/index.astro`);
    writeFileSync(page, readFileSync(page, "utf8").replaceAll(`"${from}"`, `"${to}"`));
  }
  const line = (name: string) =>
    new RegExp(`^((?:export )?const ${name}(?:: [^=]+)? = )(.*);$`, "m");
  const names = ["specData", "images", "leadCapture", "shellPolicy"];
  const data = Object.fromEntries(
    names.map((name) => [name, JSON.parse(line(name).exec(text)?.[2] ?? "null")]),
  ) as Data;
  edit(data);
  for (const name of names)
    text = text.replace(
      line(name),
      (_match, head: string) => `${head}${JSON.stringify(data[name])};`,
    );
  writeFileSync(path, text);
  const built = await compilerPipeline({ root: ROOT, config: {} as never }).build(
    tree,
    join(work, "site"),
  );
  assert.ok("dist" in built, JSON.stringify(built));
  return {
    dist: (built as { dist: string }).dist,
    done: () => rmSync(work, { recursive: true, force: true }),
  };
}

const htmlOf = (dist: string, path: string) => readFileSync(join(dist, path), "utf8");
const navOf = (html: string) =>
  /<nav class="site-nav[\s\S]*?<\/nav>/.exec(html)?.[0] ?? assert.fail("no primary navigation");
const footerOf = (html: string) => /<footer[\s\S]*?<\/footer>/.exec(html)?.[0] ?? "";

test("a verified embedded form stands on the contact page, titled and with its height reserved, and nothing shifts", {
  timeout: 600_000,
}, async () => {
  const policy = shellPolicy({ embeddedFormUrl: EMBED });
  const site = await build((data) => {
    data.leadCapture = {
      ...data.leadCapture,
      form_action: null,
      primary_action: { label: "Get a quote", href: "/contact#quote" },
      email_action: { label: EMAIL, href: `mailto:${EMAIL}` },
      contact_action: {
        kind: "embedded_form",
        route: "/contact",
        provider: "cognito_forms",
        embedUrl: EMBED,
        email: EMAIL,
      },
    };
    data.shellPolicy = { ...data.shellPolicy, meta: policy.meta };
  });
  const browser = await chromium.launch();
  const server = new StaticDistServer();
  const { baseUrl, close } = await server.start(site.dist);
  try {
    const html = htmlOf(site.dist, "contact/index.html");
    assert.equal(html.split("<iframe").length - 1, 1, "one embed");
    assert.match(html, /data-lead-capture="embedded_form"/);
    assert.doesNotMatch(html, /not yet enabled in this preview/);
    assert.doesNotMatch(htmlOf(site.dist, "index.html"), /<iframe/, "only the contact route");
    // Every email link is a tracked call to action, in the section and in the footer.
    const mailto = [...html.matchAll(/<a\b[^>]*href="mailto:[^>]*>/g)].map((match) => match[0]);
    assert.ok(mailto.length >= 2);
    for (const link of mailto) assert.match(link, /\sdata-cta[\s=>]/);

    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      const violations: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") violations.push(message.text());
      });
      let answer: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        answer = resolve;
      });
      // The provider answers late, so a frame that took its height from its content would move the page.
      await page.route(`${EMBED}**`, async (route) => {
        await held;
        await route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html lang="en"><title>Form</title><main><h1>Form</h1></main></html>',
        });
      });
      await page.goto(`${baseUrl}/contact/`, { waitUntil: "domcontentloaded" });
      const frame = page.locator("iframe.lead-form-embed");
      const before = await frame.boundingBox();
      const footerTop = "document.querySelector('footer').getBoundingClientRect().top + scrollY";
      const top = await page.evaluate<number>(footerTop);
      answer();
      await page.waitForLoadState("load");
      assert.equal(await frame.getAttribute("title"), "CI Test Business contact form");
      assert.deepEqual(await frame.boundingBox(), before, "the frame keeps its reserved box");
      assert.equal(await page.evaluate<number>(footerTop), top, "nothing below it moved");
      assert.ok((before?.height ?? 0) >= 600 && (before?.width ?? 0) <= viewport.width);
      assert.equal(
        await page.evaluate<number>("document.documentElement.scrollWidth - innerWidth"),
        0,
      );
      assert.deepEqual(violations, [], "the page's own policy admits the frame");
      const { violations: axe } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      assert.deepEqual(
        axe.map((violation) => violation.id),
        [],
      );
      await context.close();
    }
  } finally {
    await browser.close();
    await close();
    site.done();
  }
});

test("menus leave out noindex routes, the footer keeps a legal one, and the shell states the spec's language and delivered assets", {
  timeout: 600_000,
}, async () => {
  const site = await build(
    (data) => {
      data.specData.language = "es-MX";
      const legal = data.specData.routes.find(
        (route: { slug: string }) => route.slug === "/privacy",
      );
      legal.noindex = true;
      data.images = [LOGO, { ...LOGO, id: "hero", placement: "/:hero", src: "/images/hero.webp" }];
    },
    { rename: ["/services", "/privacy"] },
  );
  try {
    const home = htmlOf(site.dist, "index.html");
    assert.match(home, /<html lang="es-MX"/);
    assert.ok(!navOf(home).includes('href="/privacy"'), "no menu lists the noindex route");
    assert.ok(
      footerOf(home).includes('href="/privacy"'),
      "a visitor can still reach the legal page",
    );
    const related = /<nav class="related" aria-label="Related pages">[\s\S]*?<\/nav>/.exec(
      home,
    )?.[0];
    assert.match(related ?? "", /<a href="\/contact">Contact<\/a>/);
    assert.ok(!related?.includes("/privacy"), "a noindex page is not promoted");
    assert.match(home, /<link rel="icon" type="image\/png" href="\/images\/logo\.png">/);
    assert.match(home, /og:image" content="https:\/\/ci-test\.example\.com\/images\/hero\.webp"/);

    const missing = htmlOf(site.dist, "404.html");
    assert.match(missing, /<meta name="robots" content="noindex, nofollow">/);
    assert.doesNotMatch(missing, /rel="canonical"|og:url/, "it stands at no address of its own");
    assert.match(missing, /<h1[^>]*>Page not found<\/h1>/);
    assert.match(missing, /<main id="main">[\s\S]*href="\/"/);
    assert.ok(!htmlOf(site.dist, "sitemap-0.xml").includes("404"));
  } finally {
    site.done();
  }
});

test("a site that delivers no image states no icon and no share image, and its language is English", {
  timeout: 600_000,
}, async () => {
  const site = await build((data) => {
    data.images = [];
    data.leadCapture = { ...data.leadCapture, email_action: null, contact_action: null };
  });
  try {
    for (const path of ["index.html", "contact/index.html", "404.html"]) {
      const html = htmlOf(site.dist, path);
      assert.match(html, /<html lang="en"/);
      assert.doesNotMatch(html, /rel="icon"|og:image|mailto:|<iframe/, path);
    }
    // Nothing was verified: the contact page still says so instead of showing a form.
    const contact = htmlOf(site.dist, "contact/index.html");
    assert.match(contact, /data-lead-capture="unavailable"/);
    assert.match(contact, /Online inquiries are not yet enabled in this preview/);
  } finally {
    site.done();
  }
});
