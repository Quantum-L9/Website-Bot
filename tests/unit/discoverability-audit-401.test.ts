// L9_META: layer=test, role=discoverability_independent_audit, status=active, version=1.0.0
//
// Campaign 10 independent audit of Website-Bot PR #401 (head 1149be4).
// Each test is one finding, written as a failing test against the lane spec
// (docs/campaigns/campaign-10/DISCOVERABILITY_SPEC.md) and the operator
// acceptance findings. The auditor does not change the builder's code; the
// builder repairs the cause until these pass.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import {
  canonicalUrl,
  parseSiteSpec,
  SITE_SPEC_SCHEMA,
  siteSpecFromDomainSpec,
} from "../../src/discoverability/site-spec.js";
import {
  type ArtifactResponse,
  type ArtifactSource,
  directorySource,
  urlSource,
} from "../../src/discoverability/source.js";
import {
  type DiscoverabilityReport,
  validateDiscoverability,
} from "../../src/discoverability/validate.js";
import {
  goodSiteFiles,
  goodSpec,
  ORIGIN,
  page,
  writeSite,
} from "../helpers/discoverabilityFixtures.js";

const REPO = join(import.meta.dirname, "..", "..");

function statuses(report: DiscoverabilityReport, checkId: string, subject?: string): string[] {
  return report.checks
    .filter((row) => row.check_id === checkId && (!subject || row.subject === subject))
    .map((row) => row.status);
}

// ----------------------------------------------------------------- publish seam

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : sourceFiles(path);
    return /\.(ts|mts|mjs|js)$/.test(name) ? [path] : [];
  });
}

// AUDIT-401-1. Spec: "Every publish path calls that validator, and a test fails
// if a path is added that bypasses it." Operator: no gate can be bypassed by any
// publish path. A script that runs ClientSourcePublishStage and VercelDeployStage
// directly after SiteBuildStage, with no DiscoverabilityGateStage, is invisible to
// the seam test: it inspects only FactoryExecutionPlan stage lists and raw API
// primitives, and such a script reaches publication by instantiating the stages.
// (The disposable end-to-end script that once did so was retired, Campaign 11 D-23.)
test("AUDIT-401-1: every file that runs a publishing stage runs the discoverability gate before it", () => {
  const publisher = /new\s+(ClientSourcePublishStage|VercelDeployStage)\s*\(/;
  const offenders = ["src", "scripts"]
    .flatMap((dir) => sourceFiles(join(REPO, dir)))
    .filter((path) => !path.endsWith(join("src", "pipeline", "FactoryExecutionPlan.ts")))
    .filter((path) => {
      const text = readFileSync(path, "utf-8");
      const first = text.search(publisher);
      if (first < 0) return false;
      const gate = text.search(/new\s+DiscoverabilityGateStage\s*\(/);
      return gate < 0 || gate > first;
    })
    .map((path) => relative(REPO, path));
  assert.deepEqual(offenders, [], `publish paths that bypass the gate: ${offenders.join(", ")}`);
});

// ------------------------------------------------------------- private pages

/** URL mode over an in-memory host map, so no request leaves the process. */
function memoryUrlSource(
  target: string,
  routes: Record<string, ArtifactResponse>,
  fallback: ArtifactSource,
): ArtifactSource {
  return {
    mode: "url",
    target,
    async get(path) {
      const url = new URL(path, target);
      const hit = routes[url.href];
      if (hit) return hit;
      return fallback.get(url.pathname);
    },
  };
}

// AUDIT-401-2. Operator: a private page answering 200 fails, with or without
// noindex. Spec: a redirect passes only when "its target is not the page itself".
// Here the private /account/ redirects to the SAME page on a declared alias host,
// which serves it 200 to an anonymous request. redirectsAway() compares the
// target host with the origin and the base only, so the alias hop counts as
// "away" and protected.access_denied passes.
test("AUDIT-401-2: a private page that redirects to itself on an alias host is not access-protected", async () => {
  const spec = goodSpec({ aliases: ["example-client.com"] });
  const site = directorySource(writeSite(goodSiteFiles(spec)));
  const aliasAccount = "https://example-client.com/account/";
  const source = memoryUrlSource(
    ORIGIN,
    {
      [canonicalUrl(spec, "/account/")]: {
        status: 301,
        headers: { location: aliasAccount },
        body: "",
      },
      [aliasAccount]: {
        status: 200,
        headers: {},
        body: page("/account/", { robots: "noindex" }),
      },
    },
    site,
  );
  const report = await validateDiscoverability(source, spec);
  assert.deepEqual(statuses(report, "protected.access_denied", "/account/"), ["FAIL"]);
  assert.equal(report.status, "FAIL");
});

// ------------------------------------------------------------- noindex matrix

// AUDIT-401-3. Spec: "no indexable page carries noindex in either" meta robots
// or X-Robots-Tag. Bingbot is in the contract's crawler set, and
// <meta name="bingbot" content="noindex"> is a meta robots directive that
// removes the page from Bing. extractPage() reads only name="robots" and
// name="googlebot", so the indexable page passes page.indexing_directives.
test("AUDIT-401-3: a crawler-specific meta noindex on an indexable page fails", async () => {
  const files = {
    ...goodSiteFiles(),
    "services/index.html": page("/services/", {
      head: '<meta name="bingbot" content="noindex">',
    }),
  };
  const report = await validateDiscoverability(directorySource(writeSite(files)), goodSpec());
  assert.deepEqual(statuses(report, "page.indexing_directives", "/services/"), ["FAIL"]);
});

// ------------------------------------------------------------ URL mode guard

/** Runs a URL-mode robots fetch whose host resolves to `address`; returns the URLs fetched. */
async function fetchedFor(address: string): Promise<string[]> {
  const fetched: string[] = [];
  const source = urlSource(ORIGIN, {
    resolveHost: () => Promise.resolve([address]),
    fetchImpl: (input) => {
      fetched.push(String(input));
      return Promise.resolve(new Response("User-agent: *\nAllow: /\n", { status: 200 }));
    },
  });
  await source.get("/robots.txt", { follow: true }).catch(() => undefined);
  return fetched;
}

// AUDIT-401-4. Operator: DNS-resolved link-local addresses are refused. IPv6
// link-local is fe80::/10 (fe80:: through febf::). isForbiddenIpv6() matches the
// literal prefix "fe80" only, so a host resolving to fe90::1 or febf::1 is fetched.
test("AUDIT-401-4: a host resolving into IPv6 link-local fe80::/10 is refused", async () => {
  for (const address of ["fe90::1", "fea0::1", "febf::1"])
    assert.deepEqual(await fetchedFor(address), [], `${address} was fetched`);
});

// AUDIT-401-5. Operator: IPv6-mapped IPv4 is refused. ::ffff:7f00:1 is
// ::ffff:127.0.0.1 written in the hex form (the form the WHATWG URL parser
// produces for every mapped literal). isForbiddenIpv6() recognises only the
// dotted form, so a host resolving to it is fetched; the same gap lets
// https://[::ffff:127.0.0.1]/ through assertUrlAllowed.
test("AUDIT-401-5: a host resolving to IPv4-mapped loopback or metadata in hex form is refused", async () => {
  for (const address of ["::ffff:7f00:1", "::ffff:a9fe:a9fe", "::ffff:a00:1"])
    assert.deepEqual(await fetchedFor(address), [], `${address} was fetched`);
});

// ------------------------------------------------------------------- HTTPS

// AUDIT-401-6 (CTO DIRECTIVE: discoverability fundamentals, HTTPS included,
// are automatic product behavior and never depend on an operator-set value).
// validateDomainSpec requires seo_contract.site_url to be https, but the
// SITE_URL fallback is accepted as-is, and both siteSpecFromDomainSpec (the
// factory gate) and parseSiteSpec (the CLI) accept an http: origin. The gate
// then judges canonicals, the sitemap and JSON-LD against http URLs and
// passes a production site that is not served over HTTPS.
test("AUDIT-401-6: a production origin that is not https is refused by the gate's site spec", () => {
  const saved = process.env.SITE_URL;
  try {
    process.env.SITE_URL = "http://www.example-client.com";
    assert.throws(() =>
      siteSpecFromDomainSpec({
        business_name: "Example Client",
        routes: [{ slug: "/", title: "Home", components: [] }],
      } as unknown as Parameters<typeof siteSpecFromDomainSpec>[0]),
    );
  } finally {
    if (saved === undefined) delete process.env.SITE_URL;
    else process.env.SITE_URL = saved;
  }
  assert.throws(() =>
    parseSiteSpec({
      schema: SITE_SPEC_SCHEMA,
      origin: "http://www.example-client.com",
      pages: [{ path: "/", indexable: true }],
      organization: { name: "Example Client", url: "http://www.example-client.com" },
      website: { name: "Example Client", url: "http://www.example-client.com" },
      blocked_crawlers: [],
    }),
  );
});
