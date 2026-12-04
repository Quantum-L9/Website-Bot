// L9_META: layer=test, role=discoverability_generator, status=active, version=1.0.0

import assert from "node:assert/strict";
import test from "node:test";
import { loadCheckContract } from "../../src/discoverability/contract.js";
import {
  ASTRO_SITEMAP_INTEGRATION,
  renderRobotsTxt,
  renderSitemapXml,
  sitemapPagesJson,
} from "../../src/discoverability/generate.js";
import { isAllowed, parseRobots } from "../../src/discoverability/robots.js";
import {
  canonicalPathForRoute,
  siteSpecFromDomainSpec,
} from "../../src/discoverability/site-spec.js";
import { parseSitemap } from "../../src/discoverability/sitemap.js";
import type { DomainSpec } from "../../src/pipeline/BuildContext.js";
import { goodSpec, ORIGIN } from "../helpers/discoverabilityFixtures.js";

test("robots.txt allows every crawler, blocks only declared ones, and names the absolute sitemap", () => {
  const spec = goodSpec();
  const robots = renderRobotsTxt(spec);
  assert.equal(robots, renderRobotsTxt(goodSpec()), "deterministic");
  assert.equal(robots, `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap-index.xml\n`);
  const parsed = parseRobots(robots);
  for (const crawler of loadCheckContract().contract.crawlers)
    assert.ok(isAllowed(parsed, crawler.token, "/services/"), crawler.token);

  const blocked = parseRobots(
    renderRobotsTxt(goodSpec({ blocked_crawlers: ["GPTBot", "CCBot"] }), "/sitemap.xml"),
  );
  assert.equal(isAllowed(blocked, "GPTBot", "/"), false);
  assert.equal(isAllowed(blocked, "ccbot", "/contact/"), false, "tokens match case-insensitively");
  assert.equal(isAllowed(blocked, "Googlebot", "/"), true);
  assert.deepEqual(blocked.sitemaps, [`${ORIGIN}/sitemap.xml`]);
});

test("RFC 9309: the longest rule wins and Allow wins a tie", () => {
  const robots = parseRobots(
    "User-agent: *\nDisallow: /private\nAllow: /private/public\nDisallow: /x\nAllow: /x\nDisallow: /*.pdf$\n",
  );
  assert.equal(isAllowed(robots, "Googlebot", "/private/data"), false);
  assert.equal(isAllowed(robots, "Googlebot", "/private/public/page"), true);
  assert.equal(isAllowed(robots, "Googlebot", "/x"), true);
  assert.equal(isAllowed(robots, "Googlebot", "/files/a.pdf"), false);
  assert.equal(isAllowed(robots, "Googlebot", "/files/a.pdf?x=1"), true);
});

test("the sitemap and the Astro sitemap filter list exactly the indexable canonical URLs", () => {
  const spec = goodSpec();
  const expected = [`${ORIGIN}/`, `${ORIGIN}/services/`, `${ORIGIN}/contact/`];
  assert.deepEqual(parseSitemap(renderSitemapXml(spec)), { kind: "urlset", locs: expected });
  assert.deepEqual(JSON.parse(sitemapPagesJson(spec)), expected);
  assert.match(
    ASTRO_SITEMAP_INTEGRATION,
    /sitemapPages\.includes\(page\)/,
    "data is read, not embedded",
  );
});

test("the factory site spec comes from the DomainSpec: directory-format canonicals, noindex routes", () => {
  const domainSpec = {
    business_name: "Example Client",
    seo_contract: { site_url: "www.example-client.com/", phone: "+1 555 0100" },
    routes: [
      { slug: "/", title: "Home", components: [] },
      { slug: "/services", title: "Services", components: [] },
      { slug: "/thank-you", title: "Thanks", components: [], noindex: true },
    ],
  } as unknown as DomainSpec;
  const spec = siteSpecFromDomainSpec(domainSpec);
  assert.equal(spec.origin, ORIGIN);
  assert.deepEqual(spec.pages, [
    { path: "/", indexable: true, protected: false },
    { path: "/services/", indexable: true, protected: false },
    { path: "/thank-you/", indexable: false, protected: false },
  ]);
  assert.equal(spec.organization.telephone, "+1 555 0100");
  assert.equal(spec.website.name, "Example Client");
  assert.equal(canonicalPathForRoute("contact/"), "/contact/");
});
