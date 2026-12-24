// L9_META: layer=test, role=c15_deployment_probe, status=active, version=1.1.0
//
// Campaign 15 L2: after a Git-commit deployment reaches READY, the deployed URL must serve the
// qualified build byte for byte, with every header the project's vercel.json declares. Campaign
// 14's previews were static uploads of dist/: the files matched but vercel.json never applied, so
// none of its headers reached a visitor. That case is a FAIL here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { JudgeReportV1, WebsiteFactoryHandoffV3 } from "@quantum-l9/bot-interop";
import { shellPolicy, vercelHeaderRules } from "../../src/build-sandbox/shell-policy.js";
import { clientAssetRoot } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import type { DeploymentEvidence } from "../../src/pipeline/evidence/DeploymentEvidence.js";
import { FileEvidenceStore } from "../../src/pipeline/evidence/FileEvidenceStore.js";
import { PipelineRunner, type Stage } from "../../src/pipeline/PipelineRunner.js";
import { SpendLedger } from "../../src/pipeline/SpendLedger.js";
import { isPublicationExcluded } from "../../src/services/hashing.js";
import { ReleaseReceiptStage } from "../../src/stages/ReleaseReceiptStage.js";
import { VercelDeployStage } from "../../src/stages/VercelDeployStage.js";
import {
  probeDeployment,
  servedPath,
  sourceMatcher,
  VERCEL_BYPASS_HEADER,
} from "../../src/validation/deployment-probe.js";
import { critiquePath } from "../../src/validation/judge-report.js";
import {
  cleanupContext,
  fixtureAssemblyManifest,
  fixtureContext,
  persistFixtureBuildProof,
  persistFixturePublicationEvidence,
  withEnv,
} from "../helpers/siteFactoryFixture.js";

process.env.BUILD_DB_PATH ??= join(mkdtempSync(join(tmpdir(), "c15-probe-db-")), "build.db");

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

type Serve = {
  headers: boolean;
  tamper?: string;
  requireSecret?: string;
  /** How protection answers: Vercel Authentication redirects to its login (Campaign 14 record). */
  login?: string;
  /**
   * X-Robots-Tag this address serves. Vercel sends noindex at every deployment's unique URL, so that
   * is the default; null serves none, as a production domain does.
   */
  robots?: string | null;
  /** Answer for the nth request of a path (from 1) in place of the site's own. */
  fault?: (path: string, nth: number, init: RequestInit) => Promise<Response> | undefined;
};
const VERCEL_LOGIN = "https://vercel.com/sso-api?url=preview";

/** A deployment serving the project's dist/, applying its vercel.json rules when `headers`. */
function deployment(projectDir: string, serve: Serve) {
  const requests: { url: string; headers: Record<string, string> }[] = [];
  const rules = vercelHeaderRules(shellPolicy());
  const fetchImpl = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const sent = (init.headers ?? {}) as Record<string, string>;
    requests.push({ url: url.href, headers: sent });
    const nth = requests.filter((request) => request.url === url.href).length;
    const fault = serve.fault?.(url.pathname, nth, init);
    if (fault) return fault;
    if (serve.requireSecret && sent[VERCEL_BYPASS_HEADER] !== serve.requireSecret)
      return serve.login
        ? new Response("Protected by Vercel Authentication", {
            status: 302,
            headers: { location: serve.login },
          })
        : new Response("", { status: 401 });
    const file = Object.keys(DIST).find((name) => servedPath(name) === url.pathname);
    if (!file) return new Response("not found", { status: 404 });
    const headers = new Headers();
    const robots = serve.robots === undefined ? "noindex" : serve.robots;
    if (robots !== null) headers.set("x-robots-tag", robots);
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

void test("text that arrives uncompressed is recorded, and refuses only when the budgets block", () =>
  withProject(async (dir) => {
    const large = "x".repeat(5_000);
    // Outside DIST: a page, a script, an image and a small text file, each served as the case says.
    const files: Record<string, string> = {
      "big/index.html": large,
      "app.js": large,
      "photo.webp": large,
      "small.txt": "x".repeat(1_399),
    };
    for (const [file, body] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, "dist", file)), { recursive: true });
      writeFileSync(join(dir, "dist", file), body);
    }
    const probe = (encodings: Record<string, string>, budgetsBlock?: boolean) =>
      probeDeployment({
        deploymentUrl: URL_,
        projectDir: dir,
        budgetsBlock,
        fetchImpl: deployment(dir, {
          headers: true,
          fault: (path) => {
            const file = Object.keys(files).find((name) => servedPath(name) === path);
            if (!file) return undefined;
            const headers = new Headers({
              ...(encodings[file] ? { "content-encoding": encodings[file] } : {}),
              ...Object.fromEntries(
                vercelHeaderRules(shellPolicy()).flatMap((rule) =>
                  rule.headers.map(({ key, value }) => [key, value]),
                ),
              ),
            });
            return Promise.resolve(new Response(files[file], { headers }));
          },
        }).fetchImpl,
      });
    const compressed = await probe({ "big/index.html": "br", "app.js": "gzip" }, true);
    assert.equal(compressed.status, "PASS", compressed.findings.join("; "));
    assert.deepEqual(compressed.compression, { checked: 2, plain: [] });
    const plain = { "app.js": "identity", "big/index.html": "br" };
    const recorded = await probe(plain);
    assert.equal(recorded.status, "PASS");
    assert.deepEqual(recorded.compression, {
      checked: 2,
      plain: [{ path: "app.js", bytes: 5_000 }],
    });
    const refused = await probe(plain, true);
    assert.equal(refused.status, "FAIL");
    assert.deepEqual(refused.findings, ["app.js: 5000 bytes of text arrive uncompressed"]);
  }));

void test("a redirect source that would name another host is never requested, nor sent the secret", () =>
  withProject(async (dir) => {
    const file = join(dir, "vercel.json");
    const config = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    for (const source of [".evil.example/x", "@evil.example/x", ":x"]) {
      config.redirects = [{ source, destination: "/", permanent: true }];
      writeFileSync(file, JSON.stringify(config));
      const site = deployment(dir, { headers: true, requireSecret: "s3cret" });
      const report = await probeDeployment({
        deploymentUrl: URL_,
        projectDir: dir,
        fetchImpl: site.fetchImpl,
        bypassSecret: "s3cret",
      });
      assert.notEqual(report.status, "PASS");
      assert.match(report.notRunReason ?? "", /is not a path of/);
      assert.ok(site.requests.every((request) => new URL(request.url).origin === URL_));
    }
  }));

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
      locked.requests.every((r) => new URL(r.url).origin === URL_),
      "only the deployment origin",
    );
  }));

void test("a redirect to the Vercel login is protection, NOT_RUN, whether or not a secret was sent", () =>
  withProject(async (dir) => {
    const locked = deployment(dir, { headers: true, requireSecret: "s3cret", login: VERCEL_LOGIN });
    const probe = (bypassSecret?: string) =>
      probeDeployment({
        deploymentUrl: URL_,
        projectDir: dir,
        fetchImpl: locked.fetchImpl,
        bypassSecret,
      });
    const anonymous = await probe();
    assert.equal(anonymous.status, "NOT_RUN");
    assert.match(
      anonymous.notRunReason ?? "",
      /no bypass secret was sent .*302.*vercel\.com login/,
    );
    const refused = await probe("wrong");
    assert.equal(refused.status, "NOT_RUN");
    assert.match(refused.notRunReason ?? "", /refused the bypass secret .*302.*vercel\.com login/);
    assert.equal((await probe("s3cret")).status, "PASS");
  }));

void test("a redirect anywhere but the Vercel login is the site's own answer, a FAIL", () =>
  withProject(async (dir) => {
    for (const login of ["https://elsewhere.example/", "https://notvercel.com/sso-api"]) {
      const { fetchImpl } = deployment(dir, { headers: true, requireSecret: "s3cret", login });
      const report = await probeDeployment({ deploymentUrl: URL_, projectDir: dir, fetchImpl });
      assert.equal(report.status, "FAIL", login);
      assert.ok(report.findings.includes("index.html: served with HTTP 302"));
    }
  }));

void test("a transient failure is retried: a dropped, rate-limited or failing request then passes", () =>
  withProject(async (dir) => {
    const faults: (() => Promise<Response>)[] = [
      () => Promise.reject(new TypeError("fetch failed")),
      async () => new Response("", { status: 429, headers: { "retry-after": "7" } }),
      async () => new Response("", { status: 503 }),
    ];
    const delays: number[] = [];
    for (const fail of faults) {
      const { fetchImpl } = deployment(dir, {
        headers: true,
        fault: (path, nth) => (path === "/about/" && nth === 1 ? fail() : undefined),
      });
      const report = await probeDeployment({
        deploymentUrl: URL_,
        projectDir: dir,
        fetchImpl,
        sleep: async (milliseconds) => void delays.push(milliseconds),
      });
      assert.equal(report.status, "PASS", report.notRunReason ?? report.findings.join("\n"));
    }
    assert.deepEqual(delays, [500, 7_000, 500]);
  }));

void test("a file that stays unreadable is NOT_RUN, not a mismatch, and stops after its retries", () =>
  withProject(async (dir) => {
    const hang = (_path: string, _nth: number, init: RequestInit) =>
      new Promise<Response>((_done, reject) => {
        assert.ok(init.signal, "every request carries an abort signal");
        init.signal.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const cases: [NonNullable<Serve["fault"]>, RegExp][] = [
      [() => Promise.reject(new TypeError("fetch failed")), /fetch failed/],
      [async () => new Response("", { status: 503 }), /HTTP 503/],
      [hang, /no answer within 20 ms/],
    ];
    for (const [fault, reason] of cases) {
      const { fetchImpl, requests } = deployment(dir, {
        headers: true,
        fault: (path, nth, init) => (path === "/about/" ? fault(path, nth, init) : undefined),
      });
      const report = await probeDeployment({
        deploymentUrl: URL_,
        projectDir: dir,
        fetchImpl,
        requestTimeoutMs: 20,
        sleep: async () => {},
      });
      assert.equal(report.status, "NOT_RUN");
      assert.match(report.notRunReason ?? "", /^\/about\/ could not be read after 3 attempts/);
      assert.match(report.notRunReason ?? "", reason);
      assert.deepEqual(report.findings, []);
      assert.equal(requests.filter((r) => r.url.endsWith("/about/")).length, 3);
    }
  }));

void test("a mismatch already observed stays a FAIL when a later file cannot be read", () =>
  withProject(async (dir) => {
    const { fetchImpl } = deployment(dir, {
      headers: true,
      tamper: "about/index.html",
      fault: (path) =>
        path === "/robots.txt" ? Promise.resolve(new Response("", { status: 500 })) : undefined,
    });
    const report = await probeDeployment({
      deploymentUrl: URL_,
      projectDir: dir,
      fetchImpl,
      sleep: async () => {},
    });
    assert.equal(report.status, "FAIL");
    assert.deepEqual(report.findings, [
      "about/index.html: served bytes differ from the qualified build",
    ]);
  }));

void test("an unreachable host, a missing build or a non-https URL is NOT_RUN, never PASS", () =>
  withProject(async (dir) => {
    const down = async () => {
      throw new Error("ECONNREFUSED");
    };
    for (const report of [
      await probeDeployment({
        deploymentUrl: URL_,
        projectDir: dir,
        fetchImpl: down,
        sleep: async () => {},
      }),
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

void test("a preview must serve noindex; one that does not is refused", () =>
  withProject(async (dir) => {
    const probe = (robots: string | null) =>
      probeDeployment({
        deploymentUrl: URL_,
        projectDir: dir,
        fetchImpl: deployment(dir, { headers: true, robots }).fetchImpl,
        target: "preview",
      });
    const kept = await probe("noindex");
    assert.equal(kept.status, "PASS", kept.findings.join("\n"));
    assert.equal(kept.robots?.status, "PASS");
    for (const header of [null, "nofollow", "all"]) {
      const open = await probe(header);
      assert.equal(open.status, "FAIL", String(header));
      assert.match(open.findings.join("\n"), /preview serves no X-Robots-Tag noindex/);
    }
  }));

void test("production is judged on its own domain, never on the deployment's unique URL", () =>
  withProject(async (dir) => {
    const DOMAIN = "https://client.example";
    const probe = async (domain: Serve, productionUrl?: string) => {
      const unique = deployment(dir, { headers: true, requireSecret: "s3cret" });
      const live = deployment(dir, domain);
      const report = await probeDeployment({
        deploymentUrl: URL_,
        projectDir: dir,
        fetchImpl: (input, init) =>
          new URL(String(input)).origin === DOMAIN
            ? live.fetchImpl(input as string, init)
            : unique.fetchImpl(input as string, init),
        bypassSecret: "s3cret",
        target: "production",
        siteAddresses: productionUrl ? [productionUrl] : [],
      });
      return { report, live };
    };
    // The unique URL carries Vercel's noindex, and the build still passes.
    const open = await probe({ headers: true, robots: null }, DOMAIN);
    assert.equal(open.report.status, "PASS", open.report.findings.join("\n"));
    assert.equal(open.report.robots?.url, DOMAIN);
    assert.ok(
      open.live.requests.every((request) => !(VERCEL_BYPASS_HEADER in request.headers)),
      "the bypass secret is never sent to the public domain",
    );
    const blocked = await probe({ headers: true, robots: "noindex, nofollow" }, DOMAIN);
    assert.equal(blocked.report.status, "FAIL");
    assert.match(blocked.report.findings.join("\n"), /asks search engines not to index the site/);
    // With no domain to ask, production is not verified: NOT_RUN, never PASS.
    const unassigned = await probe({ headers: true, robots: null });
    assert.equal(unassigned.report.status, "NOT_RUN");
    assert.match(
      unassigned.report.notRunReason ?? "",
      /not assigned to the site's production domain/,
    );
    const locked = await probe({ headers: true, requireSecret: "other" }, DOMAIN);
    assert.equal(locked.report.status, "NOT_RUN");
    // The old site still answers there, open to search engines: its headers are not this site's.
    for (const robots of [null, "noindex"]) {
      const old = await probe({ headers: true, robots, tamper: "index.html" }, DOMAIN);
      assert.equal(old.report.status, "NOT_RUN");
      assert.match(old.report.notRunReason ?? "", /is not serving this build: .*old site/);
    }
  }));

void test("every declared redirect must answer 308 to its destination", () =>
  withProject(async (dir) => {
    const redirects = [
      { source: "/old", destination: "/about/", permanent: true },
      {
        source: "/",
        has: [{ type: "query", key: "p", value: { eq: "12" } }],
        destination: "/about/",
        permanent: true,
      },
    ];
    writeFileSync(
      join(dir, "vercel.json"),
      JSON.stringify({ redirects, headers: vercelHeaderRules(shellPolicy()) }),
    );
    const probe = (answers: Record<string, [number, string]>) => {
      const site = deployment(dir, { headers: true });
      return probeDeployment({
        deploymentUrl: URL_,
        projectDir: dir,
        fetchImpl: async (input, init) => {
          const url = new URL(String(input));
          const answer = answers[`${url.pathname}${url.search}`];
          return answer
            ? new Response("", { status: answer[0], headers: { location: answer[1] } })
            : site.fetchImpl(String(input), init);
        },
      });
    };
    const good = await probe({ "/old": [308, "/about/"], "/?p=12": [308, `${URL_}/about/?p=12`] });
    assert.equal(good.status, "PASS", good.findings.join("\n"));
    assert.equal(good.redirects?.length, 2);
    const bad = await probe({
      "/old": [307, "/about/"],
      "/?p=12": [308, "https://other.example/"],
    });
    assert.equal(bad.status, "FAIL");
    assert.equal(bad.findings.length, 2);
    const missing = await probe({ "/?p=12": [308, "/about/"] });
    assert.match(missing.findings.join("\n"), /^\/old: answers HTTP 404, not a permanent redirect/);
  }));

void test("an unknown path must answer 404 with the site's own not-found page", () =>
  withProject(async (dir) => {
    const page = "<!doctype html><title>Page not found</title>";
    writeFileSync(join(dir, "dist", "404.html"), page);
    const probe = (unknown: Response) => {
      const site = deployment(dir, { headers: true });
      return probeDeployment({
        deploymentUrl: URL_,
        projectDir: dir,
        fetchImpl: async (input, init) => {
          const { pathname } = new URL(String(input));
          if (pathname === "/404.html") return new Response(page, { status: 404 });
          return pathname.includes("no-such-page") ? unknown : site.fetchImpl(String(input), init);
        },
      });
    };
    const own = await probe(new Response(page, { status: 404 }));
    assert.equal(own.status, "PASS", own.findings.join("\n"));
    const soft = await probe(new Response(page, { status: 200 }));
    assert.match(soft.findings.join("\n"), /answers HTTP 200, not 404/);
    const foreign = await probe(new Response("NOT_FOUND", { status: 404 }));
    assert.match(foreign.findings.join("\n"), /own 404\.html/);
  }));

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

type FetchImpl = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function vercelApi(
  site: FetchImpl,
  options: {
    alias?: string[];
    url?: null;
    substate?: () => string | undefined;
    onCreate?: () => void;
  } = {},
) {
  return async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    if (url.split("?")[0].endsWith("/v13/deployments")) {
      options.onCreate?.();
      return Response.json({ id: "dep_123", url: "preview.example.vercel.app" });
    }
    if (url.includes("/v13/deployments/dep_123"))
      return Response.json({
        id: "dep_123",
        readyState: "READY",
        readySubstate: options.substate ? options.substate() : "PROMOTED",
        ...(options.url === null ? {} : { url: "preview.example.vercel.app" }),
        ...(options.alias ? { alias: options.alias } : {}),
        projectId: "prj_123",
        meta: { githubCommitSha: commit },
        createdAt: 1_721_436_000_000,
        ready: 1_721_436_001_000,
      });
    return site(input, init);
  };
}

function stageFor(fetchImpl: FetchImpl): VercelDeployStage {
  return new VercelDeployStage(
    fetchImpl,
    async () => {},
    () => new Date("2026-07-20T00:00:02.000Z"),
    0,
    2,
  );
}

async function withStageEnv(
  secret: string | undefined,
  body: () => Promise<unknown>,
): Promise<void> {
  await withEnv(
    {
      VERCEL_TOKEN: "test-token",
      VERCEL_TARGET: "preview",
      VERCEL_TEAM_ID: undefined,
      VERCEL_AUTOMATION_BYPASS_SECRET: secret,
    },
    async () => void (await body()),
  );
}

async function runStage(ctx: Awaited<ReturnType<typeof deployContext>>, serve: Serve) {
  const site = deployment(ctx.outputDir, serve);
  await withStageEnv(undefined, () => stageFor(vercelApi(site.fetchImpl)).run(ctx));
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

void test("a protected preview that redirects to the Vercel login completes the stage as NOT_RUN", async () => {
  for (const [secret, reason] of [
    [undefined, /no bypass secret was sent/],
    ["wrong", /refused the bypass secret/],
  ] as const) {
    const ctx = await deployContext();
    try {
      const site = deployment(ctx.outputDir, {
        headers: true,
        requireSecret: "s3cret",
        login: VERCEL_LOGIN,
      });
      await withStageEnv(secret, () => stageFor(vercelApi(site.fetchImpl)).run(ctx));
      const probe = (await ctx.evidenceStore.readDeployment())?.value.probe;
      assert.equal(probe?.status, "NOT_RUN");
      assert.match(probe?.notRunReason ?? "", reason);
    } finally {
      cleanupContext(ctx);
    }
  }
});

void test("the probe requests the deployment's own URL, so a redirecting first alias is no mismatch", async () => {
  const ctx = await deployContext();
  try {
    const site = deployment(ctx.outputDir, { headers: true });
    const fetchImpl: FetchImpl = async (input, init) =>
      new URL(String(input)).hostname === "www.client.example"
        ? new Response("", { status: 308, headers: { location: "https://client.example/" } })
        : site.fetchImpl(input, init);
    await withStageEnv(undefined, () =>
      stageFor(vercelApi(fetchImpl, { alias: ["www.client.example", "client.example"] })).run(ctx),
    );
    const stored = await ctx.evidenceStore.readDeployment();
    assert.equal(stored?.value.probe?.status, "PASS");
    assert.equal(stored?.value.deploymentUrl, "https://www.client.example");
    assert.ok(site.requests.every((request) => new URL(request.url).origin === URL_));
  } finally {
    cleanupContext(ctx);
  }
});

void test("a bypass secret that is not one line reaches no request and no file", async () => {
  const ctx = await deployContext();
  try {
    const canary = "canary-first-half\ncanary-second-half";
    const site = deployment(ctx.outputDir, { headers: true });
    // The Headers constructor is what the real fetch refuses the value with, quoting it.
    const strict: FetchImpl = async (input, init) => {
      new Headers(init?.headers);
      return site.fetchImpl(input, init);
    };
    await withStageEnv(canary, () => stageFor(vercelApi(strict)).run(ctx));
    const stored = await ctx.evidenceStore.readDeployment();
    assert.equal(stored?.value.probe?.status, "NOT_RUN");
    assert.match(stored?.value.probe?.notRunReason ?? "", /not a valid header value/);
    assert.equal(site.requests.length, 0);
    const files = [".l9/deployment-probe.json", ".l9/deployment-evidence.json"].map((path) =>
      readFileSync(join(ctx.outputDir, path), "utf8"),
    );
    for (const text of [...files, JSON.stringify(stored)]) assert.doesNotMatch(text, /canary-/);
  } finally {
    cleanupContext(ctx);
  }
});

void test("nor does it reach the log the stage writes", () => {
  // The logger writes outside this process's stdout object, so the case above runs in a child.
  const child = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--test-name-pattern=reaches no request and no file",
      fileURLToPath(import.meta.url),
    ],
    {
      encoding: "utf8",
      env: { ...process.env, NODE_ENV: "production", LOG_LEVEL: "debug", NODE_TEST_CONTEXT: "" },
    },
  );
  const output = child.stdout + child.stderr;
  assert.equal(child.status, 0, output);
  assert.match(output, /Deployment probe NOT_RUN/, "the stage's warning was captured");
  assert.doesNotMatch(output, /canary-/);
});

void test("request error text is redacted before it becomes the NOT_RUN reason", () =>
  withProject(async (dir) => {
    const report = await probeDeployment({
      deploymentUrl: URL_,
      projectDir: dir,
      bypassSecret: "canary-secret",
      fetchImpl: () => Promise.reject(new TypeError("bad header canary-secret")),
      sleep: async () => {},
    });
    assert.match(report.notRunReason ?? "", /bad header \[REDACTED\]/);
  }));

void test("both files the deploy stage writes stay out of the published client source", async () => {
  const ctx = await deployContext();
  try {
    await runStage(ctx, { headers: true });
    const written = readdirSync(join(ctx.outputDir, ".l9")).filter((name) =>
      name.startsWith("deployment-"),
    );
    assert.deepEqual(written.sort(), ["deployment-evidence.json", "deployment-probe.json"]);
    for (const name of written) assert.equal(isPublicationExcluded(`.l9/${name}`), true, name);
  } finally {
    cleanupContext(ctx);
  }
});

/** One run of the real runner over the deploy and receipt stages, as a build or its resume. */
async function runPipeline(
  ctx: Awaited<ReturnType<typeof deployContext>>,
  fetchImpl: FetchImpl,
  options: { resume: boolean; ledger: boolean; secret?: string; env?: Record<string, string> },
): Promise<void> {
  ctx.resume = options.resume;
  ctx.stageResults = new Map();
  ctx.deploymentEvidence = undefined;
  ctx.spendLedger = options.ledger
    ? SpendLedger.open({
        buildId: ctx.buildId,
        clientId: ctx.clientId,
        mode: ctx.mode,
        buildIntent: ctx.buildIntent,
        specPath: "fixtures/spec.yaml",
        specDigest: "a".repeat(64),
        rootDir: ctx.evidenceStore.rootDir,
        resume: options.resume,
      })
    : undefined;
  const stages: Stage[] = [stageFor(fetchImpl), new ReleaseReceiptStage()];
  const runner = new PipelineRunner();
  for (const stage of stages) runner.register(stage);
  await withStageEnv(options.secret, async () => {
    await withEnv(options.env ?? {}, () => runner.run(ctx) as Promise<void>);
  });
}

void test("resuming with the bypass secret probes the existing deployment and re-judges the release", async () => {
  for (const ledger of [true, false]) {
    const ctx = await deployContext();
    try {
      let created = 0;
      const serve: Serve = { headers: true, requireSecret: "s3cret", login: VERCEL_LOGIN };
      const site = deployment(ctx.outputDir, serve);
      const api = vercelApi(site.fetchImpl, { onCreate: () => created++ });
      const receiptDeployment = async () =>
        (await ctx.evidenceStore.readReleaseReceipt())?.value.evidence.deployment?.sha256;
      const skipped = (stage: string) => ctx.stageResults.get(stage)?.skipped === true;

      await runPipeline(ctx, api, { resume: false, ledger });
      const first = await ctx.evidenceStore.readDeployment();
      assert.equal(first?.value.probe?.status, "NOT_RUN");
      assert.equal(await receiptDeployment(), first?.record.sha256);

      // The same answer changes nothing: both stages are reused.
      await runPipeline(ctx, api, { resume: true, ledger });
      assert.equal((await ctx.evidenceStore.readDeployment())?.record.sha256, first?.record.sha256);
      assert.deepEqual([skipped("vercel-deploy"), skipped("release-receipt")], [true, true]);

      await runPipeline(ctx, api, { resume: true, ledger, secret: "s3cret" });
      const second = await ctx.evidenceStore.readDeployment();
      assert.equal(second?.value.probe?.status, "PASS");
      assert.equal(ctx.deploymentEvidence?.probe?.status, "PASS");
      assert.deepEqual(
        { ...second?.value, probe: undefined },
        { ...first?.value, probe: undefined },
      );
      assert.deepEqual([skipped("vercel-deploy"), skipped("release-receipt")], [true, false]);
      assert.equal(await receiptDeployment(), second?.record.sha256, "the receipt binds the pass");

      // A recorded pass is reused as it stands, without another probe.
      const before = site.requests.length;
      await runPipeline(ctx, api, { resume: true, ledger, secret: "s3cret" });
      assert.deepEqual([skipped("vercel-deploy"), skipped("release-receipt")], [true, true]);
      assert.equal(site.requests.length, before);
      assert.equal(created, 1, "no resume created a deployment");
    } finally {
      cleanupContext(ctx);
    }
  }
});

void test("a resume whose probe finds a mismatch refuses the deployment and records no pass", async () => {
  const ctx = await deployContext();
  try {
    const locked: Serve = { headers: true, requireSecret: "s3cret", tamper: "about/index.html" };
    const api = vercelApi(deployment(ctx.outputDir, locked).fetchImpl);
    await runPipeline(ctx, api, { resume: false, ledger: true });
    await assert.rejects(
      runPipeline(ctx, api, { resume: true, ledger: true, secret: "s3cret" }),
      (error: unknown) =>
        error instanceof BuildError &&
        error.code === "DEPLOYMENT_PROBE_FAILED" &&
        /about\/index\.html/.test(error.message),
    );
    assert.equal((await ctx.evidenceStore.readDeployment())?.value.probe?.status, "NOT_RUN");
  } finally {
    cleanupContext(ctx);
  }
});

void test("a resume judges and records the domain the host has assigned since, on the recorded target", async () => {
  const ctx = await deployContext();
  try {
    ctx.domainSpec.seo_contract = {
      ...ctx.domainSpec.seo_contract,
      site_url: "https://www.acme.example",
    };
    const site = deployment(ctx.outputDir, { headers: true });
    // The deployment's own URL is always noindex; a visitor's domain is not.
    const alias = ["acme-git-main.example.vercel.app"];
    const hosts: string[] = [];
    const api = vercelApi(
      async (input, init) => {
        const { host, pathname } = new URL(String(input));
        hosts.push(host);
        if (host === "www.acme.example") return new Response(DIST["index.html"]);
        if (host === "acme.example")
          return new Response("", {
            status: 308,
            headers: { location: "https://www.acme.example/" },
          });
        return await site.fetchImpl(
          String(new URL(pathname, "https://preview.example.vercel.app")),
          init,
        );
      },
      { alias },
    );
    const robots = () =>
      (
        JSON.parse(readFileSync(join(ctx.outputDir, ".l9/deployment-probe.json"), "utf8")) as {
          robots?: { target: string; status: string; url: string | null };
        }
      ).robots;
    await runPipeline(ctx, api, { resume: false, ledger: false });
    assert.equal(robots()?.target, "preview");
    const recorded = await ctx.evidenceStore.readDeployment();
    assert.ok(recorded);
    // The same deployment as a production one: judged on the site's domain, which it does not have yet.
    await ctx.evidenceStore.writeDeployment({
      ...recorded.value,
      target: "production",
      probe: undefined,
    });
    const resume = () => withStageEnv(undefined, () => stageFor(api).canResume(ctx));
    await resume();
    assert.equal(robots()?.target, "production", "the recorded target is the one judged");
    assert.equal(robots()?.status, "NOT_RUN");
    assert.ok(!hosts.includes("www.acme.example"));

    // The bare domain redirects to the declared one, so the declared host is asked.
    alias.unshift("acme.example", "www.acme.example");
    await resume();
    assert.deepEqual(
      [robots()?.status, robots()?.url],
      ["PASS", "https://www.acme.example"],
      "the alias the host reports now, not the stored list",
    );
    const after = (await ctx.evidenceStore.readDeployment())?.value;
    assert.deepEqual(after?.aliases, [
      "https://acme.example",
      "https://www.acme.example",
      "https://acme-git-main.example.vercel.app",
    ]);
    assert.equal(after?.probe?.status, "PASS");
    assert.equal(
      after?.deploymentUrl,
      "https://www.acme.example",
      "no handoff was sealed, so the address is the one that serves the site now",
    );
    assert.equal(after?.deploymentUrlReason, undefined);
  } finally {
    cleanupContext(ctx);
  }
});

const HOME = DIST["index.html"] as string;
const PRODUCTION = {
  VERCEL_TARGET: "production",
  WEBSITE_BOT_ALLOW_PRODUCTION: "true",
  WEBSITE_BOT_JUDGE_ENFORCEMENT: "blocking",
};
const redirectTo = (host: string) => () =>
  new Response("", { status: 308, headers: { location: `https://${host}/` } });

/** A passing verdict of one judge for this build, as a production deployment requires (ADR-0021). */
function passJudge(
  ctx: Awaited<ReturnType<typeof deployContext>>,
  judge: "blind_judge" | "visual_qa",
) {
  const path = critiquePath(clientAssetRoot(ctx), judge);
  const report: JudgeReportV1 = {
    schema: "l9.judge-report/v1",
    producer: {
      judge_id: judge === "visual_qa" ? "website-bot.visual-qa" : "website-bot.blind-judge",
      model: { provider: "deepseek", model: "deepseek-flash", settings: {} },
      rubric_version: "fixture",
    },
    subject: {
      build_id: ctx.buildId,
      route: "/",
      viewport: null,
      section: null,
      artifacts: [{ artifact: "site_build", digest: "a".repeat(64) }],
    },
    verdict: {
      overall: "pass",
      per_trial: [{ trial: 1, verdict: "pass" }],
      aggregation: { rule: "single_trial", description: "fixture" },
      trial_disagreement: false,
    },
    findings: [],
    not_assessed: [],
    passes: [{ criterion: "blind_preference", detail: "fixture" }],
    disposition: {
      written_to_evidence: true,
      returned_to_caller: true,
      shown_to_operator: false,
      fed_to_repair: false,
      changed_anything: false,
    },
  };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(report));
}

/**
 * One deploy of a site that declares `siteUrl`, with `hosts` answering for the site's own addresses
 * and the deployment protected, so that every address the bypass secret reached is known.
 */
async function deployAt(options: {
  alias: string[];
  hosts: Record<string, () => Response | Promise<Response>>;
  siteUrl?: string;
  target?: "preview" | "production";
  secret?: string | null;
  url?: null;
}) {
  const { secret = "s3cret", target = "production" } = options;
  const ctx = await deployContext();
  try {
    ctx.domainSpec.seo_contract = {
      ...ctx.domainSpec.seo_contract,
      site_url: options.siteUrl ?? "https://acme.example",
    };
    for (const judge of ["blind_judge", "visual_qa"] as const) passJudge(ctx, judge);
    const own = deployment(ctx.outputDir, { headers: true, requireSecret: "s3cret" });
    const requests: Array<{ host: string; secret: boolean; redirect?: string }> = [];
    const api = vercelApi(
      async (input, init = {}) => {
        const { host } = new URL(String(input));
        const sent = (init.headers ?? {}) as Record<string, string>;
        requests.push({ host, secret: VERCEL_BYPASS_HEADER in sent, redirect: init.redirect });
        const answer = options.hosts[host];
        return answer ? answer() : own.fetchImpl(input, init);
      },
      { alias: options.alias, ...(options.url === null ? { url: null } : {}) },
    );
    await withEnv(
      {
        VERCEL_TOKEN: "test-token",
        VERCEL_TEAM_ID: undefined,
        VERCEL_AUTOMATION_BYPASS_SECRET: secret ?? undefined,
        WEBSITE_BOT_BLIND_JUDGE_WAIVER: undefined,
        ...PRODUCTION,
        VERCEL_TARGET: target,
      },
      async () => void (await stageFor(api).run(ctx)),
    );
    const stored = (await ctx.evidenceStore.readDeployment())?.value;
    assert.ok(stored);
    for (const { host, secret: sent, redirect } of requests) {
      assert.equal(sent && host !== "preview.example.vercel.app", false, `secret sent to ${host}`);
      assert.equal(redirect, "manual", "no redirect is followed");
    }
    return { stored, requests };
  } finally {
    rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
    cleanupContext(ctx);
  }
}

void test("the site's own address is recorded only when it serves this build", async () => {
  const home = () => new Response(HOME);
  const alias = ["acme.example", "acme.vercel.app"];
  const VERCEL = "https://acme.vercel.app";
  const cases: Array<
    [name: string, options: Parameters<typeof deployAt>[0], url: string, reason?: RegExp]
  > = [
    [
      "it serves the build, whatever Vercel lists first",
      { alias: ["acme.vercel.app", "acme.example"], hosts: { "acme.example": home } },
      "https://acme.example",
    ],
    [
      "the deployment's own URL is protected and no secret is set; the domain is public",
      { alias, hosts: { "acme.example": home }, secret: null },
      "https://acme.example",
    ],
    [
      "DNS still on the old site",
      { alias, hosts: { "acme.example": () => new Response("<title>Old site</title>") } },
      VERCEL,
      /^acme\.example: it serves another home page than this build's; its DNS may still name the old/,
    ],
    [
      "404",
      { alias, hosts: { "acme.example": () => new Response("", { status: 404 }) } },
      VERCEL,
      /^acme\.example: it answers HTTP 404$/,
    ],
    [
      "no answer in time",
      {
        alias,
        hosts: { "acme.example": () => Promise.reject(new Error("no answer within 20000 ms")) },
      },
      VERCEL,
      /^acme\.example: \/ could not be read after 3 attempts: .*no answer within 20000 ms/,
    ],
    [
      "the bare address redirects to its www twin, which serves the build",
      {
        alias: ["acme.vercel.app", "www.acme.example", "acme.example"],
        hosts: { "acme.example": redirectTo("www.acme.example"), "www.acme.example": home },
      },
      "https://www.acme.example",
    ],
    [
      "both twins only redirect, so neither is recorded",
      {
        alias: ["www.acme.example", "acme.example", "acme.vercel.app"],
        hosts: {
          "acme.example": redirectTo("www.acme.example"),
          "www.acme.example": redirectTo("old.example"),
        },
      },
      VERCEL,
      /^acme\.example: it answers HTTP 308, a redirect to https:\/\/www\.acme\.example\/; www\.acme\.example: it answers HTTP 308, a redirect to https:\/\/old\.example\/$/,
    ],
    [
      "nothing else is assigned: the deployment's own URL",
      { alias: ["acme.example"], hosts: { "acme.example": () => new Response("old") } },
      URL_,
      /^acme\.example: it serves another home page/,
    ],
    [
      "the site's address is not assigned",
      { alias: ["acme.vercel.app"], hosts: {} },
      VERCEL,
      /^Vercel did not assign this deployment to acme\.example$/,
    ],
    [
      "a preview, not assigned to it",
      { alias: ["acme-git-main.vercel.app"], hosts: {}, target: "preview" },
      "https://acme-git-main.vercel.app",
      /^Vercel did not assign this deployment to acme\.example$/,
    ],
    [
      "a preview whose list names it while it serves another release",
      { alias, hosts: { "acme.example": () => new Response("live") }, target: "preview" },
      VERCEL,
      /^acme\.example: it serves another home page/,
    ],
  ];
  for (const [name, options, url, reason] of cases) {
    const { stored } = await deployAt(options);
    assert.equal(stored.deploymentUrl, url, name);
    if (reason) assert.match(stored.deploymentUrlReason ?? "", reason, name);
    else assert.equal(stored.deploymentUrlReason, undefined, name);
  }
});

void test("the bypass secret is sent to no address but the deployment's own", async () => {
  // deployAt checks every request; without an own URL there is no address to send it to.
  const { requests, stored } = await deployAt({
    alias: ["acme.vercel.app", "acme.example"],
    hosts: { "acme.example": () => new Response(HOME) },
    url: null,
  });
  assert.ok(requests.length > 0);
  assert.equal(
    requests.some((request) => request.secret),
    false,
  );
  assert.equal(stored.deploymentUrl, "https://acme.example");
  await assert.rejects(
    deployAt({
      alias: ["acme.example"],
      hosts: { "acme.example": () => Promise.reject(new Error("no answer")) },
      url: null,
    }),
    /no address for the deployment besides the site's own/,
  );
});

/**
 * A production deploy whose domain serves the release before it until Vercel has promoted this one,
 * after `lag` waits. `INTERVAL` x `MAX` is the stage's limit.
 */
const INTERVAL = 1_000;
const MAX = 4;
async function promotedAfter(
  lag: number,
  options: {
    alias?: string[];
    target?: "preview" | "production";
    edge?: number;
    /** The release before has the same home page. */
    sameHome?: boolean;
    substate?: null;
    /** Milliseconds one read of the domain takes. */
    readMs?: number;
    /** Answers a status call of the wait in place of Vercel's own answer. */
    statusFault?: (nth: number) => Response | undefined;
  } = {},
) {
  const { alias = ["acme.vercel.app", "acme.example"], target = "production" } = options;
  const ctx = await deployContext();
  try {
    ctx.domainSpec.seo_contract = {
      ...ctx.domainSpec.seo_contract,
      site_url: "https://acme.example",
    };
    for (const judge of ["blind_judge", "visual_qa"] as const) passJudge(ctx, judge);
    const waits: number[] = [];
    let reads = 0;
    let time = 0;
    let statusCalls = 0;
    const site = deployment(ctx.outputDir, { headers: true });
    const api = vercelApi(
      async (input, init) => {
        if (new URL(String(input)).host !== "acme.example") return site.fetchImpl(input, init);
        reads += 1;
        time += options.readMs ?? 0;
        // The edge can lag behind the API's own word.
        const live = waits.length >= lag + (options.edge ?? 0);
        const same = live || options.sameHome;
        return new Response(same ? HOME : "<title>The release before</title>");
      },
      {
        alias,
        substate: () =>
          options.substate === null ? undefined : waits.length >= lag ? "PROMOTED" : "STAGED",
      },
    );
    const withFaults: FetchImpl = async (input, init) => {
      if (String(input).includes("/v13/deployments/dep_123")) {
        statusCalls += 1;
        // The first one is the poll that saw READY.
        const fault = statusCalls > 1 && options.statusFault?.(statusCalls - 1);
        if (fault) return fault;
      }
      return api(input, init);
    };
    const stage = new VercelDeployStage(
      withFaults,
      async (milliseconds) => {
        waits.push(milliseconds);
        time += milliseconds;
      },
      () => new Date("2026-07-20T00:00:02.000Z"),
      INTERVAL,
      MAX,
      () => time,
    );
    await withStageEnv(undefined, async () => {
      await withEnv(
        { ...PRODUCTION, VERCEL_TARGET: target, WEBSITE_BOT_BLIND_JUDGE_WAIVER: undefined },
        async () => void (await stage.run(ctx)),
      );
    });
    const stored = (await ctx.evidenceStore.readDeployment())?.value;
    assert.ok(stored);
    return { stored, waits, reads, time };
  } finally {
    rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
    cleanupContext(ctx);
  }
}

void test("a production release waits, bounded, until the site's domain serves it", async () => {
  for (const [lag, edge] of [
    [0, 0],
    [1, 0],
    [MAX - 1, 0],
    // Promoted, and one interval later on the edge.
    [1, 1],
  ] as const) {
    const { stored, waits } = await promotedAfter(lag, { edge });
    assert.equal(stored.deploymentUrl, "https://acme.example", `lag ${lag}+${edge}`);
    assert.equal(stored.probe?.status, "PASS");
    assert.equal(stored.deploymentUrlReason, undefined);
    assert.equal(waits.length, lag + edge, "no longer than it takes");
  }
});

void test("a deployment that is never promoted ends the wait at its limit, which says what it was for", async () => {
  const { stored, waits } = await promotedAfter(Number.POSITIVE_INFINITY);
  assert.equal(waits.length, MAX);
  assert.ok(waits.reduce((sum, wait) => sum + wait, 0) <= MAX * INTERVAL);
  assert.equal(stored.deploymentUrl, "https://acme.vercel.app");
  assert.equal(stored.probe?.status, "NOT_RUN");
  assert.match(
    stored.deploymentUrlReason ?? "",
    /^acme\.example: it serves another home page.*; waited 4 s for Vercel to promote the deployment \(last reported: STAGED\)$/,
  );
});

void test("a staged deployment is not taken for the live one because the home page is the same", async () => {
  const late = await promotedAfter(2, { sameHome: true });
  assert.equal(late.waits.length, 2, "it waited for the promotion, not for the page");
  assert.equal(late.stored.deploymentUrl, "https://acme.example");
  assert.match(late.stored.probe?.siteAddress ?? "", /home page, and Vercel reports .* PROMOTED$/);

  const never = await promotedAfter(Number.POSITIVE_INFINITY, { sameHome: true });
  assert.equal(never.stored.deploymentUrl, "https://acme.vercel.app");
  assert.equal(never.stored.probe?.status, "NOT_RUN");
  assert.equal(never.stored.probe?.siteAddress, undefined);
  assert.match(
    never.stored.deploymentUrlReason ?? "",
    /^acme\.example: it serves this build's home page, but Vercel reports the deployment as STAGED/,
  );

  // Without Vercel's word the home page is all there is, and the evidence says so.
  const unknown = await promotedAfter(0, { sameHome: true, substate: null });
  assert.equal(unknown.stored.deploymentUrl, "https://acme.example");
  assert.match(unknown.stored.probe?.siteAddress ?? "", /only that page was compared/);
});

void test("a promoted deployment whose domain names another server is waited for one interval only", async () => {
  const { stored, waits } = await promotedAfter(0, { edge: Number.POSITIVE_INFINITY });
  assert.deepEqual(waits, [INTERVAL]);
  assert.equal(stored.deploymentUrl, "https://acme.vercel.app");
  assert.doesNotMatch(stored.deploymentUrlReason ?? "", /waited/, "Vercel did promote it");
});

void test("the time a read takes is part of its round", async () => {
  const { waits } = await promotedAfter(2, { substate: null, readMs: 300 });
  assert.deepEqual(waits, [INTERVAL - 300, INTERVAL - 300]);
  // The reason names the time that passed, not the limit.
  const slow = await promotedAfter(Number.POSITIVE_INFINITY, { substate: null, readMs: 1_800 });
  assert.match(slow.stored.deploymentUrlReason ?? "", /; waited 5 s for Vercel to promote/);
});

void test("the wait survives a failed status call, and no Retry-After stretches it", async () => {
  const gone = await promotedAfter(2, {
    statusFault: (nth) => (nth === 1 ? new Response("no", { status: 400 }) : undefined),
  });
  assert.equal(gone.stored.deploymentUrl, "https://acme.example");
  assert.equal(gone.stored.probe?.status, "PASS");

  const busy = await promotedAfter(Number.POSITIVE_INFINITY, {
    statusFault: () => new Response("", { status: 429, headers: { "retry-after": "3600" } }),
  });
  assert.deepEqual(busy.waits, [INTERVAL, (MAX - 1) * INTERVAL], "cut at the limit");
  assert.equal(busy.time, MAX * INTERVAL);
  assert.match(busy.stored.deploymentUrlReason ?? "", /; waited 4 s for Vercel to promote/);
});

void test("hosts that never answer cannot stretch the wait: two addresses and the status call", async () => {
  const hang = (init: RequestInit = {}) =>
    new Promise<Response>((_done, fail) => {
      // Holds the process open, as a socket does.
      const open = setInterval(() => {}, 1_000);
      const end = () => {
        clearInterval(open);
        fail(init.signal?.reason);
      };
      if (init.signal?.aborted) end();
      init.signal?.addEventListener("abort", end);
    });
  for (const hanging of ["site", "status"] as const) {
    const ctx = await deployContext();
    try {
      ctx.domainSpec.seo_contract = {
        ...ctx.domainSpec.seo_contract,
        site_url: "https://acme.example",
      };
      for (const judge of ["blind_judge", "visual_qa"] as const) passJudge(ctx, judge);
      const [interval, polls] = [100, 3];
      const site = deployment(ctx.outputDir, { headers: true });
      let ready = 0;
      let siteReads = 0;
      let statusCalls = 0;
      const api = vercelApi(
        async (input, init) => {
          if (!new URL(String(input)).host.endsWith("acme.example"))
            return site.fetchImpl(input, init);
          siteReads += 1;
          // Only the wait meets the silence; the probe after it has limits of its own.
          return hanging === "site" && performance.now() - ready < interval * polls
            ? hang(init)
            : new Response("<title>The release before</title>");
        },
        {
          alias: ["acme.example", "www.acme.example", "acme.vercel.app"],
          substate: () => undefined,
        },
      );
      const stage = new VercelDeployStage(
        async (input, init) => {
          if (String(input).includes("/v13/deployments/dep_123")) {
            statusCalls += 1;
            if (statusCalls === 1) ready = performance.now();
            else if (hanging === "status") return hang(init);
          }
          return api(input, init);
        },
        (milliseconds) => new Promise((done) => setTimeout(done, milliseconds)),
        () => new Date("2026-07-20T00:00:02.000Z"),
        interval,
        polls,
      );
      await withStageEnv(undefined, async () => {
        await withEnv(
          { ...PRODUCTION, WEBSITE_BOT_BLIND_JUDGE_WAIVER: undefined },
          async () => void (await stage.run(ctx)),
        );
      });
      const took = performance.now() - ready;
      assert.ok(took < 2_500, `${hanging}: ${Math.round(took)} ms for a limit of 300`);
      assert.ok(siteReads > 0 && statusCalls > 0);
      const stored = (await ctx.evidenceStore.readDeployment())?.value;
      assert.match(stored?.deploymentUrlReason ?? "", /waited 0 s for Vercel to promote/);
    } finally {
      rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
      cleanupContext(ctx);
    }
  }
});

void test("a preview, and a domain Vercel does not list, are not waited for", async () => {
  const never = Number.POSITIVE_INFINITY;
  const preview = await promotedAfter(never, { target: "preview" });
  assert.deepEqual(preview.waits, []);
  const unlisted = await promotedAfter(never, { alias: ["acme.vercel.app"] });
  assert.deepEqual([unlisted.waits, unlisted.reads], [[], 0]);
  assert.doesNotMatch(unlisted.stored.deploymentUrlReason ?? "", /waited/);
});

/** A production build that was deployed before its domain served it, through the real runner. */
async function deployedTooEarly(
  body: (run: {
    ctx: Awaited<ReturnType<typeof deployContext>>;
    goLive: () => void;
    resume: () => Promise<void>;
    /** The stage's own resume check. */
    stillStands: () => Promise<boolean>;
    deployed: () => Promise<{ sha256: string; url?: string; reason?: string; probe?: string }>;
  }) => Promise<void>,
): Promise<void> {
  const ctx = await deployContext();
  try {
    ctx.domainSpec.seo_contract = {
      ...ctx.domainSpec.seo_contract,
      site_url: "https://acme.example",
    };
    for (const judge of ["blind_judge", "visual_qa"] as const) passJudge(ctx, judge);
    let live = false;
    const site = deployment(ctx.outputDir, { headers: true });
    const api = vercelApi(
      async (input, init) =>
        new URL(String(input)).host === "acme.example"
          ? new Response(live ? HOME : "<title>The release before</title>")
          : site.fetchImpl(input, init),
      {
        alias: ["acme.vercel.app", "acme.example"],
        substate: () => (live ? "PROMOTED" : "STAGED"),
      },
    );
    const run = (resume: boolean) =>
      runPipeline(ctx, api, { resume, ledger: true, env: PRODUCTION });
    await run(false);
    await body({
      ctx,
      goLive: () => {
        live = true;
      },
      resume: () => run(true),
      stillStands: async () => {
        let stands = false;
        await withStageEnv(undefined, async () => {
          stands = await stageFor(api).canResume(ctx);
        });
        return stands;
      },
      deployed: async () => {
        const stored = await ctx.evidenceStore.readDeployment();
        return {
          sha256: stored?.record.sha256 ?? "",
          url: stored?.value.deploymentUrl,
          reason: stored?.value.deploymentUrlReason,
          probe: stored?.value.probe?.status,
        };
      },
    });
  } finally {
    rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
    cleanupContext(ctx);
  }
}

void test("a resume before the handoff is sealed records the address that serves the site now, and later stages see it", async () => {
  await deployedTooEarly(async ({ ctx, goLive, resume, deployed }) => {
    const receiptInput = async () =>
      (await ctx.evidenceStore.readReleaseReceipt())?.value.evidence.deployment?.sha256;
    const early = await deployed();
    assert.equal(early.url, "https://acme.vercel.app");
    assert.match(early.reason ?? "", /another home page/);
    assert.equal(await receiptInput(), early.sha256);

    goLive();
    await resume();
    const now = await deployed();
    assert.deepEqual([now.url, now.reason, now.probe], ["https://acme.example", undefined, "PASS"]);
    assert.equal(ctx.deploymentUrl, "https://acme.example");
    assert.equal(ctx.stageResults.get("vercel-deploy")?.skipped, true, "no new deployment");
    assert.notEqual(ctx.stageResults.get("release-receipt")?.skipped, true);
    assert.equal(await receiptInput(), now.sha256, "the receipt is of the changed evidence");
  });
});

void test("a resume corrects the address alone, when the probe finds what it found before", async () => {
  await deployedTooEarly(async ({ ctx, stillStands, deployed }) => {
    const early = await deployed();
    const stored = (await ctx.evidenceStore.readDeployment())?.value as DeploymentEvidence;
    // As an earlier version recorded it: the site's own address, unseen.
    await ctx.evidenceStore.writeDeployment({ ...stored, deploymentUrl: "https://acme.example" });
    assert.equal(await stillStands(), true);
    assert.equal((await deployed()).url, early.url);
  });
});

void test("once the handoff is sealed, a resume keeps the address it names", async () => {
  await deployedTooEarly(async ({ ctx, goLive, resume, stillStands, deployed }) => {
    const early = await deployed();
    // The stage asks only whether this build has one.
    const sealed = { contract_id: "sealed" } as unknown as WebsiteFactoryHandoffV3;
    ctx.evidenceStore.readHandoff = async () => sealed;
    goLive();
    await resume();
    const now = await deployed();
    assert.equal(now.probe, "PASS", "the probe's own result is still recorded");
    assert.deepEqual([now.url, now.reason], [early.url, early.reason]);

    // Nor does one that cannot be read count as none: it may have been sent.
    ctx.evidenceStore.readHandoff = async () => {
      throw new Error("damaged");
    };
    await ctx.evidenceStore.writeDeployment({
      ...((await ctx.evidenceStore.readDeployment())?.value as DeploymentEvidence),
      probe: undefined,
    });
    assert.equal(await stillStands(), true);
    assert.equal((await deployed()).probe, "PASS", "it was probed again");
    assert.equal((await deployed()).url, early.url);
  });
});
