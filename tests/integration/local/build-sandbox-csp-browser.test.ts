// L9_META: layer=test, role=build_sandbox_csp_browser, status=active, version=1.0.0
//
// Plan PR 1 (ADR-0023 §1, OD-4): the registry build carries a static CSP with
// no unsafe-inline, nonce or hash, and a real browser records zero
// `securitypolicyviolation` events on every route, with analytics configured
// and without it. `external_requests` (rendered-site.ts) shows the only
// external origin a page reaches is the declared analytics origin.
//
// The negative control proves the probe is live: a page carrying the same CSP
// and an inline script, an inline style and an undeclared image records a
// violation for each and fails the route.
//
// The built-site cases require Docker and the build sandbox image
// (SITE_BUILD_SANDBOX_IMAGE, default website-bot-build-sandbox:local) and are
// skipped with that reason without them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DEFAULT_SANDBOX_IMAGE } from "../../../src/build-sandbox/runner.js";
import { shellPolicy } from "../../../src/build-sandbox/shell-policy.js";
import { PostHogSnippetStage } from "../../../src/stages/PostHogSnippetStage.js";
import { SiteAssemblerStage } from "../../../src/stages/SiteAssemblerStage.js";
import { SiteBuildStage } from "../../../src/stages/SiteBuildStage.js";
import { PlaywrightSiteRenderer } from "../../../src/validation/rendered-site.js";
import { cleanupContext, fixtureContext } from "../../helpers/siteFactoryFixture.js";

const IMAGE = process.env.SITE_BUILD_SANDBOX_IMAGE?.trim() || DEFAULT_SANDBOX_IMAGE;
const ANALYTICS_HOST = "https://eu.i.posthog.com";

function skipReason(): string | undefined {
  try {
    execFileSync("docker", ["image", "inspect", IMAGE], { stdio: "ignore" });
    return undefined;
  } catch {
    return `Docker or the build sandbox image ${IMAGE} is not available on this host`;
  }
}
const SKIP = skipReason();

const ANALYTICS_ENV = ["PUBLIC_POSTHOG_KEY", "POSTHOG_KEY", "POSTHOG_HOST", "POSTHOG_REQUIRED"];

async function renderBuiltSite(analytics: boolean) {
  const saved = Object.fromEntries(ANALYTICS_ENV.map((name) => [name, process.env[name]]));
  for (const name of ANALYTICS_ENV) delete process.env[name];
  if (analytics) {
    process.env.PUBLIC_POSTHOG_KEY = "phc_fake_public_project_key_for_csp_test";
    process.env.POSTHOG_HOST = ANALYTICS_HOST;
  }
  const ctx = fixtureContext();
  const shots = mkdtempSync(join(tmpdir(), "csp-shots-"));
  try {
    await new SiteAssemblerStage().run(ctx);
    await new PostHogSnippetStage().run(ctx);
    await new SiteBuildStage().run(ctx);
    return await new PlaywrightSiteRenderer().render({
      buildId: ctx.buildId,
      clientId: ctx.domainSpec.client_id,
      distDir: join(ctx.outputDir, "dist"),
      routes: ctx.domainSpec.routes.map((route) => ({ slug: route.slug, title: route.title })),
      screenshotDir: shots,
    });
  } finally {
    for (const name of ANALYTICS_ENV) {
      const value = saved[name];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(shots, { recursive: true, force: true });
    cleanupContext(ctx);
  }
}

void test("registry build without analytics: zero CSP violations and no external request", {
  skip: SKIP,
  timeout: 300_000,
}, async () => {
  const report = await renderBuiltSite(false);
  assert.ok(report.routes.length > 0);
  for (const route of report.routes) {
    assert.deepEqual(route.csp_violations, [], `${route.route} ${route.viewport}`);
    assert.deepEqual(route.external_requests, [], `${route.route} ${route.viewport}`);
    const check = route.checks.find((entry) => entry.name === "csp_violations");
    assert.equal(check?.status, "PASS");
  }
});

void test("registry build with analytics: zero CSP violations; only the declared analytics origin is reached", {
  skip: SKIP,
  timeout: 300_000,
}, async () => {
  const report = await renderBuiltSite(true);
  assert.ok(report.routes.length > 0);
  for (const route of report.routes) {
    assert.deepEqual(route.csp_violations, [], `${route.route} ${route.viewport}`);
    for (const url of route.external_requests ?? [])
      assert.equal(new URL(url).origin, ANALYTICS_HOST, `undeclared origin reached: ${url}`);
  }
});

void test("negative control: the shell CSP reports inline code and an undeclared origin", {
  timeout: 120_000,
}, async () => {
  const dist = mkdtempSync(join(tmpdir(), "csp-negative-"));
  const shots = mkdtempSync(join(tmpdir(), "csp-negative-shots-"));
  try {
    const policy = shellPolicy({ analyticsOrigin: ANALYTICS_HOST });
    mkdirSync(dist, { recursive: true });
    writeFileSync(
      join(dist, "index.html"),
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy.meta}"><title>Probe</title></head><body><main><h1>Probe</h1><script>document.title = "ran";</script><style>h1{color:red}</style><img src="https://tracker.invalid/p.gif" alt=""></main></body></html>`,
    );
    const report = await new PlaywrightSiteRenderer().render({
      buildId: "csp-negative",
      clientId: "csp-negative",
      distDir: dist,
      routes: [{ slug: "/", title: "Probe" }],
      screenshotDir: shots,
    });
    const route = report.routes[0];
    assert.ok(route);
    const violations = route.csp_violations ?? [];
    assert.ok(
      violations.some((entry) => entry.startsWith("script-src-elem blocked inline")),
      violations.join("\n"),
    );
    assert.ok(
      violations.some((entry) => entry.startsWith("style-src-elem blocked inline")),
      violations.join("\n"),
    );
    assert.ok(
      violations.some((entry) => entry.startsWith("img-src blocked https://tracker.invalid/")),
      violations.join("\n"),
    );
    assert.equal(route.checks.find((entry) => entry.name === "csp_violations")?.status, "FAIL");
    assert.equal(route.status, "FAIL");
  } finally {
    rmSync(dist, { recursive: true, force: true });
    rmSync(shots, { recursive: true, force: true });
  }
});
