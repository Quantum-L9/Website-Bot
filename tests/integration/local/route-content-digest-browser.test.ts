// L9_META: layer=test, role=route_content_digest_browser, status=active, version=1.0.0
//
// `l9.route-content-digest/v1` from the real renderer in a real Chromium: the same site built twice
// gives the same digests whatever the build puts in its file names, and one change gives one new one.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { PlaywrightSiteRenderer } from "../../../src/validation/rendered-site.js";
import { routeContentDigests } from "../../../src/validation/route-content-digest.js";

const work = mkdtempSync(join(tmpdir(), "content-digest-"));
after(() => rmSync(work, { recursive: true, force: true }));

interface Build {
  /** What a build decides: hashes in file names, the year, a nonce, scoped class names. */
  hash?: string;
  year?: number;
  style?: string;
  servicesTitle?: string;
  answer?: string;
  phoneOnly?: string;
  hidden?: string;
  since?: number;
  award?: string;
}

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

let builds = 0;
async function digests(build: Build = {}): Promise<Map<string, string>> {
  const { hash = "AAAAAAAA", year = 2026, style = "" } = build;
  builds += 1;
  const dist = join(work, `dist-${builds}`);
  const page = (title: string, body: string) =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta name="description" content="${title} described"><meta name="robots" content="index, follow">
<link rel="stylesheet" href="/_astro/site.${hash}.css">
<script nonce="${hash}">document.documentElement.dataset.build = "${hash}";</script>
<script type="application/ld+json">{"@type":"WebPage","name":"${title}","image":"/_astro/hero.${hash}.png"}</script>
</head><body data-astro-cid-${hash.toLowerCase()}><header><nav aria-label="Primary"><a href="/">Home</a><a href="/services/">Services</a></nav></header>
<main id="main-content"><h1>${title}</h1><img src="/_astro/hero.${hash}.png" alt="A roof">${body}</main>
<footer><p>© Example, roofing Austin since ${build.since ?? 1998}.
      All rights reserved <span>${year}</span></p><p>${build.award ?? "Best roofer 2026"}</p><noscript>${hash}</noscript></footer></body></html>`;
  const files: Record<string, string | Buffer> = {
    "index.html": page("Home", "<p>Welcome.</p>"),
    "services/index.html": page(
      build.servicesTitle ?? "Services",
      `<p>We repair roofs.</p>
<details><summary>How long?</summary><p>${build.answer ?? "A day."}</p></details>
<p class="phone">${build.phoneOnly ?? "Call now"}</p><p hidden>${build.hidden ?? "Thank you"}</p>`,
    ),
    [`_astro/site.${hash}.css`]: `.phone{display:none}@media(max-width:600px){.phone{display:block}}${style}`,
    [`_astro/hero.${hash}.png`]: PIXEL,
    "robots.txt": "User-agent: *\nAllow: /\n",
    "sitemap-index.xml": "<sitemapindex/>",
  };
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, name)), { recursive: true });
    writeFileSync(join(dist, name), content);
  }
  const report = await new PlaywrightSiteRenderer().render({
    buildId: `build-${builds}`,
    clientId: "digest-client",
    distDir: dist,
    routes: [
      { slug: "/", title: "Home" },
      { slug: "/services", title: "Services" },
    ],
    screenshotDir: join(work, `shots-${builds}`),
    buildYear: year,
  });
  return new Map(routeContentDigests(report).map((route) => [route.path, route.content_digest]));
}

void test("two builds of one site agree, and one change moves one digest", async () => {
  const first = await digests();
  assert.deepEqual([...first.keys()], ["/", "/services"]);
  assert.notEqual(first.get("/"), first.get("/services"));

  for (const again of [
    { hash: "Zz9_-xY1" },
    { year: 2027 },
    { style: "h1{text-transform:uppercase}main{padding:2rem}" },
    // Text no visitor sees at any width.
    { hidden: "Sent" },
  ])
    assert.deepEqual(await digests(again), first, JSON.stringify(again));

  // The footer is part of every page. Its year of the build does not count; every other year does.
  for (const change of [{ since: 1989 }, { award: "Best roofer 2025" }]) {
    const changed = await digests(change);
    for (const path of ["/", "/services"])
      assert.notEqual(changed.get(path), first.get(path), JSON.stringify(change));
  }

  for (const change of [
    { servicesTitle: "Roof repair" },
    // A closed answer is a click away, and a phone shows what a desktop hides.
    { answer: "Two days." },
    { phoneOnly: "Call us today" },
  ]) {
    const changed = await digests(change);
    assert.equal(changed.get("/"), first.get("/"), "the other page is the same");
    assert.notEqual(changed.get("/services"), first.get("/services"), JSON.stringify(change));
  }
});
