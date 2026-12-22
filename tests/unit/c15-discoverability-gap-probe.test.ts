// L9_META: layer=test, role=c15_discoverability_gap_probe, status=active, version=1.0.0
//
// Campaign 15 L5: the probe that decides whether a discoverability gap exists must itself detect
// every gap it reports on, or its "no findings" on the committed sites would mean nothing.
import assert from "node:assert/strict";
import test from "node:test";
import {
  insideHidden,
  pagePath,
  probePage,
  siteFindings,
} from "../../scripts/c15/discoverability-gap-probe.js";

const page = (opts: {
  title?: string;
  description?: string;
  lang?: string | null;
  h1s?: number;
  body?: string;
}) =>
  `<!doctype html><html${opts.lang === null ? "" : ` lang="${opts.lang ?? "en"}"`}><head>` +
  `<title>${opts.title ?? "Home"}</title>` +
  (opts.description === undefined
    ? ""
    : `<meta name="description" content="${opts.description}">`) +
  `</head><body>${"<h1>Heading</h1>".repeat(opts.h1s ?? 1)}${opts.body ?? ""}</body></html>`;

test("a clean site has no findings", () => {
  const pages = [
    probePage(
      "index.html",
      page({ title: "Home", description: "Home page", body: '<a href="/about/">About</a>' }),
    ),
    probePage(
      "about/index.html",
      page({ title: "About", description: "About us", body: '<a href="/">Home</a>' }),
    ),
  ];
  assert.deepEqual(siteFindings(pages), []);
});

test("every reported gap is detected", () => {
  const pages = [
    probePage(
      "index.html",
      page({
        title: "Same",
        description: "Same",
        h1s: 2,
        lang: null,
        body: '<img src="/a.webp"><img src="/b.webp" alt=""><a href="/about/">About</a><a href="/untitled/">U</a>',
      }),
    ),
    probePage("about/index.html", page({ title: "Same", description: "Same" })),
    probePage("lost/index.html", page({ title: "Lost" })),
    probePage("untitled/index.html", page({ title: "", description: "Untitled page" })),
  ];
  assert.deepEqual(siteFindings(pages).sort(), [
    "/: 1 img without alt",
    "/: 1 non-decorative img with empty alt",
    "/: 2 h1 elements",
    "/: no html lang",
    "/lost/: no meta description",
    "/lost/: orphan",
    "/untitled/: no title",
    "duplicate description on /, /about/",
    "duplicate title on /, /about/",
  ]);
});

test("a decorative empty alt (aria-hidden image or container) is not a finding", () => {
  const html = page({
    description: "d",
    body: '<div class="scene-layers" aria-hidden="true"><div><img src="/x.webp" alt=""></div></div><img src="/y.webp" alt="" aria-hidden="true">',
  });
  const probe = probePage("index.html", html);
  assert.equal(probe.images, 2);
  assert.equal(probe.non_decorative_empty_alt, 0);
  assert.equal(insideHidden('<div aria-hidden="true"></div><img>', 30), false, "after it closes");
});

test("noindex pages and 404.html are not held to indexable-page rules", () => {
  const hidden = probePage(
    "draft/index.html",
    '<html lang="en"><head><meta name="robots" content="noindex"><title></title></head><body></body></html>',
  );
  assert.equal(hidden.indexable, false);
  assert.equal(probePage("404.html", page({})).indexable, false);
  assert.deepEqual(siteFindings([probePage("index.html", page({ description: "d" })), hidden]), []);
  assert.equal(pagePath("about/index.html"), "/about/");
});

test("a void or self-closed aria-hidden element does not hide the content after it (F-511-2)", () => {
  const masks = [
    '<img src="/deco.webp" alt="" aria-hidden="true">',
    '<hr aria-hidden="true">',
    '<svg viewBox="0 0 1 1"><path d="M0 0" aria-hidden="true"/></svg>',
  ];
  for (const mask of masks) {
    const probe = probePage(
      "index.html",
      page({ description: "d", body: `${mask}<main><img src="/photo.webp" alt=""></main>` }),
    );
    const decorativeMask = mask.startsWith("<img") ? 1 : 0;
    assert.equal(
      probe.non_decorative_empty_alt,
      1,
      `${mask}: the content image after it is still reported`,
    );
    assert.equal(probe.images, 1 + decorativeMask);
  }
});
