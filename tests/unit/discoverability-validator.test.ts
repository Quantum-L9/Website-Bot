// L9_META: layer=test, role=discoverability_validator, status=active, version=1.0.0
//
// Campaign 10 acceptance: one validator, the same checks against a built
// directory and a deployed URL, and a regression test for every class the
// obligation names. Each regression breaks a passing site one way.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { Socket } from "node:net";
import { join } from "node:path";
import test, { after, before, mock } from "node:test";
import { loadCheckContract } from "../../src/discoverability/contract.js";
import { parseSiteSpec } from "../../src/discoverability/site-spec.js";
import { directorySource, urlSource } from "../../src/discoverability/source.js";
import {
  type DiscoverabilityReport,
  validateDiscoverability,
} from "../../src/discoverability/validate.js";
import {
  applyUnifiedDiff,
  CONCEPT_D_DIR,
  extractConceptD,
  goodSiteFiles,
  goodSpec,
  jsonLd,
  ORIGIN,
  type Override,
  page,
  type SiteFiles,
  serveSite,
  transportProbe,
  writeSite,
} from "../helpers/discoverabilityFixtures.js";

const contract = loadCheckContract();

// Nothing here may reach a real address: on a CI runner each attempt waits out a 10-second timeout.
const outside: string[] = [];
const connect = Socket.prototype.connect;
before(() => {
  mock.method(Socket.prototype, "connect", function (this: Socket, ...args: unknown[]) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const host = (first as { host?: string } | undefined)?.host;
    if (host && !/^(127\.|localhost$)/.test(host)) outside.push(host);
    return Reflect.apply(connect, this, args);
  });
});
after(() => assert.deepEqual(outside, [], "addresses outside this machine were contacted"));

function statusOf(report: DiscoverabilityReport, checkId: string, subject?: string): string[] {
  return report.checks
    .filter((row) => row.check_id === checkId && (!subject || row.subject === subject))
    .map((row) => row.status);
}

function assertFails(report: DiscoverabilityReport, checkId: string, subject?: string): void {
  assert.equal(report.status, "FAIL");
  assert.ok(
    statusOf(report, checkId, subject).includes("FAIL"),
    `${checkId}${subject ? ` ${subject}` : ""} should FAIL: ${JSON.stringify(report.checks.filter((row) => row.status !== "PASS"))}`,
  );
}

async function directoryReport(files: SiteFiles, spec = goodSpec()) {
  return validateDiscoverability(directorySource(writeSite(files)), spec, contract);
}

async function urlReport(files: SiteFiles, override?: Override, spec = goodSpec()) {
  const server = await serveSite(writeSite(files), override);
  try {
    return await validateDiscoverability(
      urlSource(server.url, { allowLoopbackForTests: true, transport: transportProbe() }),
      spec,
      contract,
    );
  } finally {
    await server.close();
  }
}

function withFile(path: string, content: string): SiteFiles {
  return { ...goodSiteFiles(), [path]: content };
}

function without(path: string): SiteFiles {
  const files = goodSiteFiles();
  delete files[path];
  return files;
}

function digestTree(dir: string): string {
  const hash = createHash("sha256");
  const walk = (current: string) => {
    const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else hash.update(`${path}\0`).update(readFileSync(path));
    }
  };
  walk(dir);
  return hash.digest("hex");
}

test("a site that meets the obligation passes every contract check, and the validator writes nothing", async () => {
  const dir = writeSite(goodSiteFiles());
  const before = digestTree(dir);
  const report = await validateDiscoverability(directorySource(dir), goodSpec(), contract);
  // Transport (contract 1.2.0) is URL mode only: reported NOT_RUN out of mode here.
  assert.deepEqual(
    report.checks.filter((row) => row.status !== "PASS" && !row.out_of_mode),
    [],
  );
  assert.ok(
    report.checks
      .filter((row) => row.out_of_mode)
      .every((row) => row.status === "NOT_RUN" && row.check_id.startsWith("transport.")),
  );
  assert.equal(report.status, "PASS");
  assert.equal(report.schema, "l9.discoverability-report/v1");
  assert.equal(report.contract_sha256, contract.sha256);
  const covered = new Set(report.checks.map((row) => row.check_id));
  for (const check of contract.contract.checks) assert.ok(covered.has(check.id), check.id);
  assert.equal(digestTree(dir), before, "validation is observational");
});

test("the same checks give the same verdicts against a directory and a served URL", async () => {
  const files = goodSiteFiles();
  const fromDir = await directoryReport(files);
  const fromUrl = await urlReport(files);
  // Every check both modes can prove gives the same verdict; transport
  // (contract 1.2.0) is URL mode only and is compared in its own suite.
  const shape = (report: DiscoverabilityReport) =>
    report.checks
      .filter((row) => !row.check_id.startsWith("transport."))
      .map((row) => `${row.check_id}|${row.subject}|${row.status}`);
  assert.equal(fromUrl.mode, "url");
  assert.deepEqual(
    fromUrl.checks.filter((row) => row.status !== "PASS" && !row.check_id.startsWith("transport.")),
    [],
  );
  assert.deepEqual(shape(fromUrl), shape(fromDir));
});

test("rejects a missing robots.txt and a missing sitemap", async () => {
  assertFails(await directoryReport(without("robots.txt")), "robots.present");
  assertFails(await directoryReport(without("sitemap.xml")), "sitemap.present");
  assertFails(
    await directoryReport(withFile("robots.txt", "User-agent: *\nAllow: /\n")),
    "robots.names_sitemap",
  );
});

test("rejects a wrong domain in a canonical or in the sitemap", async () => {
  assertFails(
    await directoryReport(
      withFile(
        "services/index.html",
        page("/services/", { canonical: "https://preview.vercel.app/services/" }),
      ),
    ),
    "page.canonical",
    "/services/",
  );
  const sitemap = goodSiteFiles()["sitemap.xml"].replace(
    `${ORIGIN}/contact/`,
    "https://example-client-git-main.vercel.app/contact/",
  );
  const report = await directoryReport(withFile("sitemap.xml", sitemap));
  assertFails(report, "sitemap.urls_on_origin");
  assertFails(report, "sitemap.exact_indexable_set");
});

test("rejects a blocked crawler: Disallow: / for everyone, or a blocked AI bot", async () => {
  const sitemapLine = `Sitemap: ${ORIGIN}/sitemap.xml\n`;
  assertFails(
    await directoryReport(withFile("robots.txt", `User-agent: *\nDisallow: /\n${sitemapLine}`)),
    "robots.allows_crawlers",
  );
  const blockedBot = `User-agent: *\nAllow: /\n\nUser-agent: GPTBot\nDisallow: /\n${sitemapLine}`;
  assertFails(await directoryReport(withFile("robots.txt", blockedBot)), "robots.allows_crawlers");
  const declared = await directoryReport(
    withFile("robots.txt", blockedBot),
    goodSpec({ blocked_crawlers: ["GPTBot"] }),
  );
  assert.deepEqual(
    statusOf(declared, "robots.allows_crawlers"),
    ["PASS"],
    "a declared block is allowed",
  );
});

test("rejects an accidental noindex in meta or in the X-Robots-Tag header", async () => {
  assertFails(
    await directoryReport(
      withFile("services/index.html", page("/services/", { robots: "noindex,follow" })),
    ),
    "page.indexing_directives",
    "/services/",
  );
  const headerNoindex: Override = (path) =>
    path === "/services/"
      ? { status: 200, headers: { "x-robots-tag": "noindex" }, body: page("/services/") }
      : undefined;
  assertFails(
    await urlReport(goodSiteFiles(), headerNoindex),
    "page.indexing_directives",
    "/services/",
  );
  const vercelHeaders = JSON.stringify({
    headers: [{ source: "/(.*)", headers: [{ key: "X-Robots-Tag", value: "noindex" }] }],
  });
  assertFails(
    await directoryReport(withFile("vercel.json", vercelHeaders)),
    "page.indexing_directives",
    "/",
  );
});

test("rejects meta robots and X-Robots-Tag that disagree, and a non-indexable page with no noindex", async () => {
  const disagree: Override = (path) =>
    path === "/thank-you/"
      ? {
          status: 200,
          headers: { "x-robots-tag": "all" },
          body: page("/thank-you/", { robots: "noindex" }),
        }
      : undefined;
  assertFails(
    await urlReport(goodSiteFiles(), disagree),
    "page.indexing_directives",
    "/thank-you/",
  );
  assertFails(
    await directoryReport(withFile("thank-you/index.html", page("/thank-you/"))),
    "noindex.respected",
    "/thank-you/",
  );
});

test("rejects every invalid canonical: missing, relative, cross-origin, not self-referencing, more than one", async () => {
  const cases: Array<[string, string]> = [
    ["missing", page("/services/", { canonical: null })],
    ["relative", page("/services/", { canonical: "/services/" })],
    ["cross-origin", page("/services/", { canonical: "https://other-site.com/services/" })],
    ["not self-referencing", page("/services/", { canonical: `${ORIGIN}/` })],
    ["more than one", page("/services/", { head: `<link rel="canonical" href="${ORIGIN}/">` })],
  ];
  for (const [label, html] of cases) {
    const report = await directoryReport(withFile("services/index.html", html));
    assertFails(report, "page.canonical", "/services/");
    assert.ok(
      report.checks.some((row) => row.check_id === "page.canonical" && row.status === "FAIL"),
      label,
    );
  }
});

test("rejects an incomplete sitemap and a sitemap listing a noindex page", async () => {
  const spec = goodSpec();
  const incomplete = goodSiteFiles()["sitemap.xml"].replace(
    `  <url><loc>${ORIGIN}/contact/</loc></url>\n`,
    "",
  );
  assertFails(
    await directoryReport(withFile("sitemap.xml", incomplete)),
    "sitemap.exact_indexable_set",
  );
  const withNoindex = goodSiteFiles()["sitemap.xml"].replace(
    "</urlset>",
    `  <url><loc>${ORIGIN}/thank-you/</loc></url>\n</urlset>`,
  );
  assertFails(
    await directoryReport(withFile("sitemap.xml", withNoindex), spec),
    "sitemap.exact_indexable_set",
  );
});

test("follows a sitemap index to its child sitemaps", async () => {
  const files = goodSiteFiles();
  files["sitemap-0.xml"] = files["sitemap.xml"];
  files["sitemap.xml"] =
    `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${ORIGIN}/sitemap-0.xml</loc></sitemap></sitemapindex>\n`;
  assert.equal((await directoryReport(files)).status, "PASS");
});

test("rejects JavaScript-only content", async () => {
  const shell = page("/services/", {
    body: '<div id="app"></div><script>document.getElementById("app").innerHTML = "<h1>Services</h1>";</script>',
  });
  const report = await directoryReport(withFile("services/index.html", shell));
  assertFails(report, "page.no_js_content", "/services/");
  const detail =
    report.checks.find(
      (row) => row.check_id === "page.no_js_content" && row.subject === "/services/",
    )?.detail ?? "";
  assert.match(detail, /no h1/);
  assert.match(detail, /no link to another declared indexable page/);
});

test("rejects invalid, incomplete, undeclared or inconsistent JSON-LD", async () => {
  assertFails(
    await directoryReport(
      withFile(
        "contact/index.html",
        page("/contact/", {
          jsonld: `${jsonLd()}<script type="application/ld+json">{"@type": </script>`,
        }),
      ),
    ),
    "jsonld.valid",
    "/contact/",
  );
  const orgOnly = `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "Organization", name: "Example Client", url: ORIGIN })}</script>`;
  assertFails(
    await directoryReport(withFile("contact/index.html", page("/contact/", { jsonld: orgOnly }))),
    "jsonld.required_types",
    "/contact/",
  );
  assertFails(
    await directoryReport(
      withFile(
        "contact/index.html",
        page("/contact/", { jsonld: jsonLd({ telephone: "+1 555 0100" }) }),
      ),
    ),
    "jsonld.facts",
    "/contact/",
  );
  const renamed = await directoryReport(
    withFile(
      "contact/index.html",
      page("/contact/", { jsonld: jsonLd({ name: "Example Client LLC" }) }),
    ),
  );
  assertFails(renamed, "jsonld.facts", "/contact/");
  assertFails(renamed, "jsonld.facts", "site");
});

test("rejects a login wall on a public page: auth challenge, login redirect, password form", async () => {
  const challenge: Override = (path) =>
    path === "/services/"
      ? { status: 401, headers: { "www-authenticate": 'Basic realm="preview"' } }
      : undefined;
  const challenged = await urlReport(goodSiteFiles(), challenge);
  assertFails(challenged, "page.public_200", "/services/");
  assertFails(challenged, "page.no_login_wall", "/services/");
  const redirect: Override = (path) =>
    path === "/contact/"
      ? { status: 307, headers: { location: "https://vercel.com/login?next=/contact/" } }
      : undefined;
  assertFails(await urlReport(goodSiteFiles(), redirect), "page.public_200", "/contact/");
  const form = page("/services/", {
    body: '<main><h1>Sign in</h1><form><input type="password" name="pw"></form></main>',
  });
  assertFails(
    await directoryReport(withFile("services/index.html", form)),
    "page.no_login_wall",
    "/services/",
  );
});

test("noindex is not access protection: a private page must be denied, never served with noindex", async () => {
  const serve =
    (status: number, robots?: string): Override =>
    (path) =>
      path === "/account/" ? { status, body: page("/account/", { robots }) } : undefined;
  const toItself: Override = (path) =>
    path === "/account/" ? { status: 308, headers: { location: "/account/" } } : undefined;
  const exposed: Array<[string, Override]> = [
    ["200 with noindex", serve(200, "noindex")],
    ["200 without noindex", serve(200)],
    ["redirect to itself", toItself],
  ];
  for (const [label, override] of exposed) {
    const report = await urlReport(goodSiteFiles(), override);
    assertFails(report, "protected.access_denied", "/account/");
    assert.ok(
      report.checks.some((row) => row.check_id === "protected.access_denied"),
      label,
    );
  }
  for (const status of [401, 403, 404, 410]) {
    const report = await urlReport(goodSiteFiles(), serve(status));
    assert.deepEqual(
      statusOf(report, "protected.access_denied", "/account/"),
      ["PASS"],
      `${status}`,
    );
  }
  const toLogin: Override = (path) =>
    path === "/account/"
      ? { status: 302, headers: { location: "/login?next=/account/" } }
      : undefined;
  assert.deepEqual(
    statusOf(await urlReport(goodSiteFiles(), toLogin), "protected.access_denied", "/account/"),
    ["PASS"],
  );
});

test("built-directory mode: a private route in the artifact fails unless its access mechanism is declared", async () => {
  const absent = await directoryReport(goodSiteFiles());
  assert.deepEqual(statusOf(absent, "protected.access_denied", "/account/"), ["PASS"]);
  assert.deepEqual(statusOf(absent, "protected.not_listed", "/account/"), ["PASS"]);
  const shipped = withFile("account/index.html", page("/account/", { robots: "noindex" }));
  assertFails(await directoryReport(shipped), "protected.access_denied", "/account/");
  const declared = goodSpec();
  declared.pages = declared.pages.map((entry) =>
    entry.protected ? { ...entry, access: "vercel-password" } : entry,
  );
  const deferred = await directoryReport(shipped, declared);
  assert.deepEqual(statusOf(deferred, "protected.access_denied", "/account/"), ["NOT_RUN"]);
  assert.equal(deferred.status, "FAIL", "NOT_RUN never passes the gate");
});

test("private and public non-indexable pages stay out of the sitemap", async () => {
  const add = (path: string) =>
    goodSiteFiles()["sitemap.xml"].replace(
      "</urlset>",
      `  <url><loc>${ORIGIN}${path}</loc></url>\n</urlset>`,
    );
  const privateListed = await directoryReport(withFile("sitemap.xml", add("/account/")));
  assertFails(privateListed, "protected.not_listed", "/account/");
  const good = await directoryReport(goodSiteFiles());
  assert.deepEqual(statusOf(good, "noindex.respected", "/thank-you/"), ["PASS"]);
  const publicListed = await directoryReport(withFile("sitemap.xml", add("/thank-you/")));
  assertFails(publicListed, "noindex.respected", "/thank-you/");
});

test("an unreachable site is NOT_RUN and fails, never passes", async () => {
  const offline = urlSource("http://127.0.0.1:9", {
    allowLoopbackForTests: true,
    fetchImpl: () => Promise.reject(new Error("connect ECONNREFUSED")),
    transport: {
      certificate: () => Promise.reject(new Error("connect ECONNREFUSED")),
      redirects: () => Promise.reject(new Error("connect ECONNREFUSED")),
    },
  });
  const report = await validateDiscoverability(offline, goodSpec(), contract);
  assert.equal(report.status, "FAIL");
  assert.ok(report.summary.not_run > 0);
  assert.equal(
    report.checks.filter((row) => row.status === "PASS" && row.check_id.startsWith("page.")).length,
    0,
  );
});

test("Concept D fixture is byte-identical to the PR #399 archive and the PR #400 patch", () => {
  const provenance = JSON.parse(readFileSync(join(CONCEPT_D_DIR, "provenance.json"), "utf-8")) as {
    files: Record<string, string>;
    patch: { sha256: string };
  };
  const root = join(extractConceptD(), "..");
  for (const [path, sha] of Object.entries(provenance.files)) {
    assert.equal(
      createHash("sha256")
        .update(readFileSync(join(root, path)))
        .digest("hex"),
      sha,
      path,
    );
  }
  const patch = readFileSync(join(CONCEPT_D_DIR, "launch-patch.diff"));
  assert.equal(createHash("sha256").update(patch).digest("hex"), provenance.patch.sha256);
});

test("pre-patch Concept D fails; with the launch patch it passes the canonical, robots and sitemap checks", async () => {
  const spec = parseSiteSpec(
    JSON.parse(readFileSync(join(CONCEPT_D_DIR, "site-spec.json"), "utf-8")),
  );
  const site = extractConceptD();
  const before = await validateDiscoverability(directorySource(site), spec, contract);
  assert.equal(before.status, "FAIL");
  assertFails(before, "robots.present");
  assertFails(before, "sitemap.present");
  for (const path of ["/", "/crm-transformation/", "/revops/", "/how-it-works/", "/contact/"])
    assertFails(before, "page.canonical", path);

  applyUnifiedDiff(site, readFileSync(join(CONCEPT_D_DIR, "launch-patch.diff"), "utf-8"));
  const after = await validateDiscoverability(directorySource(site), spec, contract);
  const scoped = after.checks.filter((row) =>
    /^(robots|sitemap)\.|^page\.canonical$/.test(row.check_id),
  );
  assert.ok(scoped.length >= 11);
  assert.deepEqual(
    scoped.filter((row) => row.status !== "PASS"),
    [],
  );
});

test("rejects a malformed sitemap even when its <loc> values are right", async () => {
  const good = goodSiteFiles()["sitemap.xml"];
  const cases: Array<[string, string]> = [
    ["unclosed url", good.replace("</url>", "")],
    ["two locs in one url", good.replace("</loc></url>", `</loc><loc>${ORIGIN}/</loc></url>`)],
    ["wrong namespace", good.replace("http://www.sitemaps.org/schemas/sitemap/0.9", "urn:x")],
  ];
  for (const [label, xml] of cases) {
    const report = await directoryReport(withFile("sitemap.xml", xml));
    assert.deepEqual(statusOf(report, "sitemap.present"), ["FAIL"], label);
  }
});

test("JSON-LD inside a comment or an inert template is not delivered structured data", async () => {
  for (const wrap of [
    (block: string) => `<!-- ${block} -->`,
    (block: string) => `<template>${block}</template>`,
  ]) {
    const report = await directoryReport(
      withFile("contact/index.html", page("/contact/", { jsonld: wrap(jsonLd()) })),
    );
    assertFails(report, "jsonld.required_types", "/contact/");
  }
});

async function guardedRobots(
  location: (base: string) => string,
  aliases?: (base: string) => string[],
) {
  const requested: string[] = [];
  let base = "";
  const files = { ...goodSiteFiles(), "robots-alias.txt": goodSiteFiles()["robots.txt"] };
  const server = await serveSite(writeSite(files), (path) =>
    path === "/robots.txt" ? { status: 302, headers: { location: location(base) } } : undefined,
  );
  base = server.url;
  try {
    const recording = (input: string, init?: RequestInit) => {
      requested.push(input);
      return fetch(input, init);
    };
    const report = await validateDiscoverability(
      urlSource(server.url, {
        allowLoopbackForTests: true,
        fetchImpl: recording,
        allowedHosts: aliases?.(base) ?? [],
        resolveHost: () => Promise.resolve(["93.184.216.34"]),
        transport: transportProbe(),
      }),
      goodSpec(),
      contract,
    );
    return { report, requested };
  } finally {
    await server.close();
  }
}

test("URL mode never follows a redirect to a metadata, private or undeclared host", async () => {
  for (const target of [
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.5/robots.txt",
    "https://attacker.example/robots.txt",
  ]) {
    const { report, requested } = await guardedRobots(() => target);
    assert.deepEqual(statusOf(report, "robots.present"), ["NOT_RUN"], target);
    assert.equal(report.status, "FAIL", target);
    assert.ok(
      !requested.some((url) => url.startsWith(target.slice(0, 20))),
      `${target} was requested`,
    );
  }
});

test("URL mode stops after the redirect hop limit and re-checks every hop", async () => {
  const { report, requested } = await guardedRobots(() => "/robots.txt");
  assert.deepEqual(statusOf(report, "robots.present"), ["NOT_RUN"]);
  assert.match(
    report.checks.find((row) => row.check_id === "robots.present")?.detail ?? "",
    /more than 5 redirects/,
  );
  assert.equal(requested.filter((url) => url.endsWith("/robots.txt")).length, 6);
});

test("URL mode follows a redirect to a declared alias host, and only then", async () => {
  const toAlias = (base: string) => `${base.replace("127.0.0.1", "localhost")}/robots-alias.txt`;
  const undeclared = await guardedRobots(toAlias);
  assert.deepEqual(statusOf(undeclared.report, "robots.present"), ["NOT_RUN"]);
  assert.match(
    undeclared.report.checks.find((row) => row.check_id === "robots.present")?.detail ?? "",
    /not the origin or a declared alias/,
  );
  const declared = await guardedRobots(toAlias, (base) => [new URL(toAlias(base)).host]);
  assert.deepEqual(statusOf(declared.report, "robots.present"), ["PASS"]);
  assert.ok(declared.requested.some((url) => url.includes("localhost")));
});

test("URL mode refuses plain http and forbidden addresses outside the loopback test allowance", async () => {
  const report = await validateDiscoverability(
    urlSource("http://www.example-client.com", {
      resolveHost: () => Promise.resolve(["93.184.216.34"]),
      transport: transportProbe(),
    }),
    goodSpec(),
    contract,
  );
  assert.match(
    report.checks.find((row) => row.check_id === "robots.present")?.detail ?? "",
    /https only/,
  );
  const rebinding = await validateDiscoverability(
    urlSource("https://www.example-client.com", {
      resolveHost: () => Promise.resolve(["10.1.2.3"]),
      transport: transportProbe(),
    }),
    goodSpec(),
    contract,
  );
  assert.match(
    rebinding.checks.find((row) => row.check_id === "robots.present")?.detail ?? "",
    /forbidden/,
  );
});
