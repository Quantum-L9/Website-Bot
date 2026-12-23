// L9_META: layer=test, role=route_content_digest_contract, status=active, version=1.0.0
//
// The recipe of docs/architecture/route-content-digest.v1.md over collected page content. The
// collector itself runs in a real browser in
// tests/integration/local/route-content-digest-browser.test.ts.
import assert from "node:assert/strict";
import test from "node:test";
import {
  contentDigest,
  type RouteContent,
  routeContentDigests,
} from "../../src/validation/route-content-digest.js";
import { pageContent } from "../helpers/improvementLoopFixture.js";

const BASE = contentDigest(pageContent());

test("the digest of known content is pinned: changing the recipe needs a new schema id", () => {
  assert.equal(BASE, "29afd218e8b62832ae3a8c4f078144a2f10625fb08f1dc1f915760dca8aaed7b");
});

test("every covered part changes the digest", () => {
  const changes: Array<Partial<RouteContent>> = [
    { title: "Roof repair | CI Test Business" },
    { description: "What we do now." },
    { robots: "noindex" },
    { headings: [{ level: 1, text: "Our services" }] },
    { headings: [{ level: 2, text: "Services" }] },
    { text: "Services We repair gutters. © 2026 CI Test Business" },
    { links: ["/", "tel:+15550101"] },
    { image_alts: ["A slate roof"] },
    { image_alts: [null] },
    { json_ld: ['{"@type":"Organization","name":"Another Business"}'] },
    { json_ld: [] },
  ];
  const digests = changes.map((change) => contentDigest(pageContent(change)));
  assert.equal(new Set([BASE, ...digests]).size, changes.length + 1);
});

test("what only the build decides does not change it", () => {
  for (const same of [
    { text: "Services\n\n  We repair roofs.\t© 2027 CI Test Business" },
    { json_ld: ['{ "name": "CI Test Business",\n "@type": "Organization" }'] },
    { json_ld: ['{"@type":"Organization","name":"CI Test Business","dateModified":"2026-12-23"}'] },
    { title: " Services |  CI Test Business " },
  ] satisfies Array<Partial<RouteContent>>)
    assert.equal(contentDigest(pageContent(same)), BASE, JSON.stringify(same));

  const withFile = (hash: string) =>
    contentDigest(
      pageContent({
        links: [`/_astro/price.list.${hash}.pdf`, `/_astro/plan.${hash}.pdf?download=1`],
        json_ld: [`{"image":"https://example.com/_astro/hero.${hash}_Z1abc.webp"}`],
      }),
    );
  assert.equal(withFile("BxC3d_9-"), withFile("Q0aaaaaa"));
  assert.notEqual(
    contentDigest(pageContent({ links: ["/_astro/plan.pdf"] })),
    contentDigest(pageContent({ links: ["/_astro/other.pdf"] })),
  );
  // A year in the copy is content; the year of the copyright line is the year of the build.
  assert.notEqual(
    contentDigest(pageContent({ text: "Serving Raleigh since 1998" })),
    contentDigest(pageContent({ text: "Serving Raleigh since 1999" })),
  );
});

test("only the last year of a copyright line is left out", () => {
  const digest = (text: string) => contentDigest(pageContent({ text }));
  for (const line of [
    "© YEAR CI",
    "©YEAR CI",
    "© 2019-YEAR CI",
    "© Acme YEAR",
    "Contact © Acme, Inc. YEAR All rights reserved",
    "Copyright YEAR Acme",
    "Copyright © YEAR",
    "(c) YEAR Acme",
    "Copyright (c) 2019 – YEAR Acme",
  ]) {
    const [built, again] = ["2026", "2027"].map((year) => digest(line.replace("YEAR", year)));
    assert.equal(built, again, line);
  }
  for (const [before, after] of [
    // The start of a range, and the name, are the site's own words.
    ["© 2018-2026 CI", "© 2019-2026 CI"],
    ["© Acme 2026", "© Apex 2026"],
    ["(c) 1500", "(c) 2500"],
    ["(c) 1500 Main Street", "(c) 2500 Main Street"],
    ["a roof of (c) 2000 square feet", "a roof of (c) 2050 square feet"],
    ["© Acme. Serving 2000 homes", "© Acme. Serving 2050 homes"],
    ["Copyright law changed in 1976", "Copyright law changed in 1978"],
    ["© 20260 parts", "© 20270 parts"],
  ])
    assert.notEqual(digest(before as string), digest(after as string), before);
});

test("a page's digest covers every viewport, and a render without one is an error", () => {
  const render = (route: string, viewport: string, content_digest?: string) => ({
    route,
    viewport,
    ...(content_digest ? { content_digest } : {}),
  });
  const viewports = [{ name: "desktop" }, { name: "mobile" }];
  const report = (mobile: string) => ({
    viewports,
    routes: [
      render("/", "desktop", "a"),
      render("/x", "desktop", "a"),
      render("/", "mobile", "a"),
      render("/x", "mobile", mobile),
    ],
  });
  const [home, other] = routeContentDigests(report("a"));
  assert.deepEqual([home?.path, other?.path], ["/", "/x"]);
  assert.equal(home?.content_digest, other?.content_digest, "the path is not part of it");
  const [, changed] = routeContentDigests(report("b"));
  assert.notEqual(changed?.content_digest, other?.content_digest, "a change only a phone shows");

  assert.throws(
    () => routeContentDigests({ viewports, routes: [render("/", "desktop")] }),
    /\/ has no content digest at desktop/,
  );
  assert.throws(
    () => routeContentDigests({ viewports, routes: [render("/", "desktop", "a")] }),
    /\/ was not rendered at mobile/,
  );
});
