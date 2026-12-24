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

/** The digest of a page of a site built in `year`. */
const digestIn = (year: number, content: Partial<RouteContent> = {}) =>
  contentDigest(pageContent(content), year);
const BASE = digestIn(2026);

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
  const digests = changes.map((change) => digestIn(2026, change));
  assert.equal(new Set([BASE, ...digests]).size, changes.length + 1);
});

test("what only the build decides does not change it", () => {
  for (const same of [
    { text: "Services\n\n  We repair roofs.\t© 2026 CI Test Business" },
    { json_ld: ['{ "name": "CI Test Business",\n "@type": "Organization" }'] },
    { json_ld: ['{"@type":"Organization","name":"CI Test Business","dateModified":"2026-12-23"}'] },
    { title: " Services |  CI Test Business " },
  ] satisfies Array<Partial<RouteContent>>)
    assert.equal(digestIn(2026, same), BASE, JSON.stringify(same));

  const withFile = (hash: string) =>
    digestIn(2026, {
      links: [`/_astro/price.list.${hash}.pdf`, `/_astro/plan.${hash}.pdf?download=1`],
      json_ld: [`{"image":"https://example.com/_astro/hero.${hash}_Z1abc.webp"}`],
    });
  assert.equal(withFile("BxC3d_9-"), withFile("Q0aaaaaa"));
  assert.notEqual(
    digestIn(2026, { links: ["/_astro/plan.pdf"] }),
    digestIn(2026, { links: ["/_astro/other.pdf"] }),
  );
  // A year in the copy is content; the year of the copyright line is the year of the build.
  assert.notEqual(
    digestIn(2026, { text: "Serving Raleigh since 1998" }),
    digestIn(2026, { text: "Serving Raleigh since 1999" }),
  );
});

test("a site built in two years agrees: the year of the build is left out of a copyright line", () => {
  for (const line of [
    "© YEAR CI",
    "©YEAR CI",
    "© 2019-YEAR CI",
    "© Acme YEAR",
    "© Acme. All rights reserved YEAR",
    "Copyright YEAR Acme",
    "COPYRIGHT YEAR ACME",
    "Copyright Acme YEAR",
    "Copyright © YEAR",
    "(c) YEAR Acme",
    "Copyright (c) 2019 – YEAR Acme",
  ]) {
    const built = (year: number) =>
      digestIn(year, { text: `Home\n${line.replace("YEAR", String(year))}\nCall us` });
    assert.equal(built(2026), built(2027), line);
    assert.equal(
      digestIn(2026, { text: "", headings: [{ level: 2, text: line.replace("YEAR", "2026") }] }),
      digestIn(2027, { text: "", headings: [{ level: 2, text: line.replace("YEAR", "2027") }] }),
      `heading ${line}`,
    );
  }
});

test("every other year, and a year outside a copyright line, is the site's own words", () => {
  for (const [before, after] of [
    ["© Acme, serving Austin since 1998", "© Acme, serving Austin since 1989"],
    ["© 2018-2026 CI", "© 2019-2026 CI"],
    ["© 2025 CI", "© 2026 CI"],
    ["© Acme 2026", "© Apex 2026"],
    ["(c) 1500", "(c) 2500"],
    ["(c) 2000 square feet", "(c) 2050 square feet"],
    ["© 20260 parts", "© 20270 parts"],
    ["Open since 2026", "Open since"],
    // The mark stands on another line.
    ["© Acme\nBest roofer 2026", "© Acme\nBest roofer"],
  ] as const)
    assert.notEqual(digestIn(2026, { text: before }), digestIn(2026, { text: after }), before);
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
