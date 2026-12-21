// L9_META: layer=test, role=c15_deployment_probe, status=active, version=1.0.0
//
// Campaign 15 L2: after a Git-commit deployment reaches READY, the deployed URL must serve the
// qualified build byte for byte, with every header the project's vercel.json declares. Campaign
// 14's previews were static uploads of dist/: the files matched but vercel.json never applied, so
// none of its headers reached a visitor. That case is a FAIL here.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { shellPolicy, vercelHeaderRules } from "../../src/build-sandbox/shell-policy.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { FileEvidenceStore } from "../../src/pipeline/evidence/FileEvidenceStore.js";
import { VercelDeployStage } from "../../src/stages/VercelDeployStage.js";
import {
  probeDeployment,
  servedPath,
  sourceMatcher,
  VERCEL_BYPASS_HEADER,
} from "../../src/validation/deployment-probe.js";
import {
  cleanupContext,
  fixtureAssemblyManifest,
  fixtureContext,
  persistFixtureBuildProof,
  persistFixturePublicationEvidence,
  withEnv,
} from "../helpers/siteFactoryFixture.js";

const DIST: Record<string, string> = {
  "index.html": "<!doctype html><title>Home</title>",
  "about/index.html": "<!doctype html><title>About</title>",
  "_astro/BaseLayout.abc123.css": "body{margin:0}",
  "robots.txt": "User-agent: *\nAllow: /\n",
};

function writeProject(dir: string): void {
  writeFileSync(
    join(dir, "vercel.json"),
    JSON.stringify({ headers: vercelHeaderRules(shellPolicy()) }),
  );
  for (const [file, body] of Object.entries(DIST)) {
    const path = join(dir, "dist", file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
}

type Serve = { headers: boolean; tamper?: string; status?: number; requireSecret?: string };

/** A deployment serving the project's dist/, applying its vercel.json rules when `headers`. */
function deployment(projectDir: string, serve: Serve) {
  const requests: { url: string; headers: Record<string, string> }[] = [];
  const rules = vercelHeaderRules(shellPolicy());
  const fetchImpl = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const sent = (init.headers ?? {}) as Record<string, string>;
    requests.push({ url: url.href, headers: sent });
    if (serve.status) return new Response("", { status: serve.status });
    if (serve.requireSecret && sent[VERCEL_BYPASS_HEADER] !== serve.requireSecret)
      return new Response("", { status: 401 });
    const file = Object.keys(DIST).find((name) => servedPath(name) === url.pathname);
    if (!file) return new Response("not found", { status: 404 });
    const headers = new Headers();
    if (serve.headers)
      for (const rule of rules)
        if (sourceMatcher(rule.source)?.test(url.pathname))
          for (const { key, value } of rule.headers) headers.set(key, value);
    const body =
      serve.tamper === file ? "tampered" : readFileSync(join(projectDir, "dist", file), "utf8");
    return new Response(body, { status: 200, headers });
  };
  return { fetchImpl, requests };
}

function withProject(check: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "c15-probe-"));
  writeProject(dir);
  return check(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
}

const URL_ = "https://preview.example.vercel.app";

void test("a deployment serving the qualified build with every declared header passes", () =>
  withProject(async (dir) => {
    const { fetchImpl } = deployment(dir, { headers: true });
    const report = await probeDeployment({ deploymentUrl: URL_, projectDir: dir, fetchImpl });
    assert.equal(report.status, "PASS", report.findings.join("\n"));
    assert.equal(report.files.checked, Object.keys(DIST).length);
    assert.ok(report.headers.some((h) => h.key === "Strict-Transport-Security" && h.ok));
    assert.ok(
      report.headers.some((h) => h.path.startsWith("/_astro/") && h.key === "Cache-Control"),
    );
  }));

void test("a static upload of dist/ (files match, vercel.json not applied) fails", () =>
  withProject(async (dir) => {
    const { fetchImpl } = deployment(dir, { headers: false });
    const report = await probeDeployment({ deploymentUrl: URL_, projectDir: dir, fetchImpl });
    assert.equal(report.status, "FAIL");
    assert.equal(report.files.mismatched.length, 0, "the bytes are the qualified ones");
    assert.ok(report.findings.includes("/: Strict-Transport-Security is not served"));
    assert.ok(report.findings.includes("/: Content-Security-Policy is not served"));
  }));

void test("a served file whose bytes differ from the qualified build fails", () =>
  withProject(async (dir) => {
    const { fetchImpl } = deployment(dir, { headers: true, tamper: "about/index.html" });
    const report = await probeDeployment({ deploymentUrl: URL_, projectDir: dir, fetchImpl });
    assert.equal(report.status, "FAIL");
    assert.deepEqual(
      report.files.mismatched.map((file) => file.path),
      ["about/index.html"],
    );
  }));

void test("a protected deployment is NOT_RUN without the bypass secret, and probed with it", () =>
  withProject(async (dir) => {
    const locked = deployment(dir, { headers: true, requireSecret: "s3cret" });
    const refused = await probeDeployment({
      deploymentUrl: URL_,
      projectDir: dir,
      fetchImpl: locked.fetchImpl,
    });
    assert.equal(refused.status, "NOT_RUN");
    assert.match(refused.notRunReason ?? "", /VERCEL_AUTOMATION_BYPASS_SECRET/);
    const opened = await probeDeployment({
      deploymentUrl: URL_,
      projectDir: dir,
      fetchImpl: locked.fetchImpl,
      bypassSecret: "s3cret",
    });
    assert.equal(opened.status, "PASS", opened.findings.join("\n"));
    assert.ok(
      locked.requests.every((r) => r.url.startsWith(URL_)),
      "only the deployment origin",
    );
  }));

void test("an unreachable host, a missing build or a non-https URL is NOT_RUN, never PASS", () =>
  withProject(async (dir) => {
    const down = async () => {
      throw new Error("ECONNREFUSED");
    };
    for (const report of [
      await probeDeployment({ deploymentUrl: URL_, projectDir: dir, fetchImpl: down }),
      await probeDeployment({ deploymentUrl: URL_, projectDir: join(dir, "absent") }),
      await probeDeployment({ deploymentUrl: "http://preview.example", projectDir: dir }),
    ])
      assert.equal(report.status, "NOT_RUN");
  }));

void test("served paths and vercel.json sources map as Vercel serves them", () => {
  assert.equal(servedPath("index.html"), "/");
  assert.equal(servedPath("about/index.html"), "/about/");
  assert.equal(servedPath("_astro/a.css"), "/_astro/a.css");
  assert.ok(sourceMatcher("/(.*)")?.test("/"));
  assert.ok(sourceMatcher("/_astro/(.*)")?.test("/_astro/a.css"));
  assert.equal(sourceMatcher("/_astro/(.*)")?.test("/about/"), false);
  assert.equal(sourceMatcher("/:path*"), undefined, "an unsupported pattern is not guessed");
});

// ── The stage ───────────────────────────────────────────────────────────────────────────────

const commit = "e".repeat(40);

async function deployContext() {
  const ctx = fixtureContext({
    deploy: {
      github_repo: "example/disposable-site",
      github_repo_id: "123",
      vercel_project_id: "prj_123",
    },
  });
  if (!ctx.evidenceStore.rootDir.startsWith("memory://"))
    rmSync(ctx.evidenceStore.rootDir, { recursive: true, force: true });
  ctx.mode = "end-to-end";
  ctx.evidenceStore = new FileEvidenceStore({
    rootDir: `${ctx.outputDir}.e2e-evidence`,
    clientId: ctx.clientId,
    buildId: ctx.buildId,
    mode: "end-to-end",
    now: () => new Date("2026-07-20T00:00:00.000Z"),
  });
  ctx.deployTarget = {
    githubRepo: "example/disposable-site",
    githubRepoId: "123",
    sourceBranch: "main",
    vercelProjectId: "prj_123",
  };
  const assembly = fixtureAssemblyManifest(ctx);
  await ctx.evidenceStore.writeAssembly(assembly);
  await persistFixtureBuildProof(ctx, assembly.sourceDigest);
  await persistFixturePublicationEvidence(ctx, commit);
  writeProject(ctx.outputDir);
  return ctx;
}

function vercelApi(site: ReturnType<typeof deployment>["fetchImpl"]) {
  return async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    if (url.split("?")[0].endsWith("/v13/deployments"))
      return Response.json({ id: "dep_123", url: "preview.example.vercel.app" });
    if (url.includes("/v13/deployments/dep_123"))
      return Response.json({
        id: "dep_123",
        readyState: "READY",
        url: "preview.example.vercel.app",
        projectId: "prj_123",
        meta: { githubCommitSha: commit },
        createdAt: 1_721_436_000_000,
        ready: 1_721_436_001_000,
      });
    return site(input, init);
  };
}

async function runStage(ctx: Awaited<ReturnType<typeof deployContext>>, serve: Serve) {
  const site = deployment(ctx.outputDir, serve);
  await withEnv(
    {
      VERCEL_TOKEN: "test-token",
      VERCEL_TARGET: "preview",
      VERCEL_TEAM_ID: undefined,
      VERCEL_AUTOMATION_BYPASS_SECRET: undefined,
    },
    async () => {
      await new VercelDeployStage(
        vercelApi(site.fetchImpl),
        async () => {},
        () => new Date("2026-07-20T00:00:02.000Z"),
        0,
        2,
      ).run(ctx);
    },
  );
}

void test("the deploy stage records a passing probe in the deployment evidence", async () => {
  const ctx = await deployContext();
  try {
    await runStage(ctx, { headers: true });
    const stored = await ctx.evidenceStore.readDeployment();
    assert.equal(stored?.value.probe?.status, "PASS");
    assert.equal(stored?.value.probe?.filesChecked, Object.keys(DIST).length);
    const report = readFileSync(join(ctx.outputDir, ".l9/deployment-probe.json"), "utf8");
    assert.match(report, /"status": "PASS"/);
  } finally {
    cleanupContext(ctx);
  }
});

void test("the deploy stage refuses a deployment that does not serve the declared headers", async () => {
  const ctx = await deployContext();
  try {
    await assert.rejects(runStage(ctx, { headers: false }), (error: unknown) => {
      assert.ok(error instanceof BuildError);
      assert.equal(error.code, "DEPLOYMENT_PROBE_FAILED");
      assert.match(error.message, /Strict-Transport-Security is not served/);
      return true;
    });
    assert.equal(await ctx.evidenceStore.readDeployment(), undefined, "no deployment evidence");
  } finally {
    cleanupContext(ctx);
  }
});

void test("a protected preview without the bypass secret is recorded NOT_RUN, with its reason", async () => {
  const ctx = await deployContext();
  try {
    await runStage(ctx, { headers: true, requireSecret: "s3cret" });
    const probe = (await ctx.evidenceStore.readDeployment())?.value.probe;
    assert.equal(probe?.status, "NOT_RUN");
    assert.match(probe?.notRunReason ?? "", /protected/);
  } finally {
    cleanupContext(ctx);
  }
});
