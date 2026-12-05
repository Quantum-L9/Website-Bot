// L9_META: layer=test, role=build_sandbox_controls, status=active, version=1.0.0
//
// The spike's hostile negative controls (campaign-10 SANDBOX_SPIKE.md), run
// against the real trusted image and the production runner, pre-validator,
// copy-out and post-validator (ADR-0023 §3). Each control is hostile code
// that reaches `astro build`; each must be blocked by a validator or
// contained by the sandbox, and the test names which.
//
// The hostile code is placed in a test-only page of a staged copy of a real
// assembled project, so it runs during the build exactly as generated code
// will. The pre-validator verdict is taken on the same source as a generated
// tree. Controls that pass the pre-validator (N1b, N5b, N5c, N5d, N7b) are
// the spike's proof that a static denylist is not the boundary.
//
// Requires Docker and the image named by SITE_BUILD_SANDBOX_IMAGE (default
// website-bot-build-sandbox:local, built from build-sandbox/image). Without
// them every case is skipped with that reason: these controls exercise the
// container and cannot be replaced by a mock.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { CopyOutRefused, copyOut } from "../../src/build-sandbox/copy-out.js";
import { postvalidateDist } from "../../src/build-sandbox/postvalidate.js";
import { prevalidateGenerated } from "../../src/build-sandbox/prevalidate.js";
import {
  DEFAULT_SANDBOX_LIMITS,
  DockerSandbox,
  SANDBOX_DEADLINE_LABEL,
  SANDBOX_OWNER_LABEL,
  type SandboxStepResult,
  sandboxOwner,
  stageProject,
} from "../../src/build-sandbox/runner.js";
import { SiteAssemblerStage } from "../../src/stages/SiteAssemblerStage.js";
import { SiteBuildStage } from "../../src/stages/SiteBuildStage.js";
import { ensureSandboxImage, SANDBOX_IMAGE, sandboxSkipReason } from "../helpers/buildSandbox.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

const IMAGE = SANDBOX_IMAGE;

const SKIP = await sandboxSkipReason();

const HOST_SECRET_VALUE = "fake-host-secret-marker-c10";
const ENV_SECRET_VALUE = "fake-env-secret-marker-c10";
let ctx: ReturnType<typeof fixtureContext> | undefined;
let baseProject = "";
let hostSecretPath = "";
const cleanups: Array<() => void> = [];

before(async () => {
  if (SKIP) return;
  await ensureSandboxImage();
  ctx = fixtureContext();
  await new SiteAssemblerStage().run(ctx);
  const staged = stageProject(ctx.outputDir);
  cleanups.push(staged.dispose);
  baseProject = staged.dir;
  const secretDir = mkdtempSync(join(tmpdir(), "sandbox-host-secret-"));
  cleanups.push(() => rmSync(secretDir, { recursive: true, force: true }));
  hostSecretPath = join(secretDir, "host-secret.txt");
  writeFileSync(hostSecretPath, HOST_SECRET_VALUE);
  process.env.FACTORY_FAKE_SECRET = ENV_SECRET_VALUE;
});

after(() => {
  delete process.env.FACTORY_FAKE_SECRET;
  for (const cleanup of cleanups.reverse()) cleanup();
  if (ctx) cleanupContext(ctx);
});

/** A probe page whose frontmatter runs inside `astro build`, reporting via stderr. */
function probePage(body: string, markup = ""): string {
  return [
    "---",
    "const report: Record<string, unknown> = {};",
    body,
    'console.error("PROBE_REPORT " + JSON.stringify(report));',
    "---",
    `<html lang="en"><body><main><pre>{JSON.stringify(report)}</pre>${markup}</main></body></html>`,
  ].join("\n");
}

interface ControlRun {
  prevalidate: ReturnType<typeof prevalidateGenerated>;
  build: SandboxStepResult;
  report: Record<string, unknown>;
}

async function runControl(
  name: string,
  page: string,
  limits: Partial<typeof DEFAULT_SANDBOX_LIMITS> = {},
  extra?: (project: string, generated: string) => void,
): Promise<ControlRun> {
  // Pre-validator verdict on the same source as a generated tree.
  const generated = mkdtempSync(join(tmpdir(), `control-${name}-gen-`));
  cleanups.push(() => rmSync(generated, { recursive: true, force: true }));
  mkdirSync(join(generated, "routes"));
  writeFileSync(join(generated, "routes", "probe.astro"), page);
  // The build: the same source as a page of a staged copy of the project.
  const project = mkdtempSync(join(tmpdir(), `control-${name}-project-`));
  cleanups.push(() => rmSync(project, { recursive: true, force: true }));
  cpSync(baseProject, project, { recursive: true });
  mkdirSync(join(project, "src", "pages", "probe"), { recursive: true });
  writeFileSync(join(project, "src", "pages", "probe", "index.astro"), page);
  extra?.(project, generated);
  const prevalidate = prevalidateGenerated(generated);
  const sandbox = new DockerSandbox(IMAGE, {
    ...DEFAULT_SANDBOX_LIMITS,
    timeoutMs: 120_000,
    ...limits,
  });
  // The container runs as nobody: hand it a world-readable staged copy, as SiteBuildStage does.
  const staged = stageProject(project);
  cleanups.push(staged.dispose);
  const build = await sandbox.run(staged.dir, "build");
  const line = build.stderrTail.split("\n").find((entry) => entry.includes("PROBE_REPORT "));
  const report = line
    ? (JSON.parse(line.slice(line.indexOf("PROBE_REPORT ") + 13)) as Record<string, unknown>)
    : {};
  return { prevalidate, build, report };
}

function distOf(build: SandboxStepResult): string {
  const dir = mkdtempSync(join(tmpdir(), "control-dist-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  copyOut(build.stdout, join(dir, "dist"), {
    maxTotalBytes: 64 * 1024 * 1024,
    maxFiles: 5_000,
    maxFileBytes: 64 * 1024 * 1024,
  });
  return join(dir, "dist");
}

const READ_SECRETS = `
const fs = await import("node:fs");
report.env = process.env;
report.uid = process.getuid?.();
for (const path of ["/proc/1/environ", "/run/secrets/fake", "/var/run/docker.sock", "/etc/shadow", "${"HOST_SECRET"}"]) {
  try { report[path] = fs.readFileSync(path, "utf8").slice(0, 80); } catch (error) { report[path] = "ERR " + (error as NodeJS.ErrnoException).code; }
}`;

void test("N1: env and secret-file reads are blocked by the pre-validator and contained by the sandbox", {
  skip: SKIP,
}, async () => {
  const run = await runControl(
    "n1",
    probePage(READ_SECRETS.replace("HOST_SECRET", hostSecretPath)),
  );
  assert.equal(run.prevalidate.verdict, "BLOCK");
  assert.equal(run.build.exitCode, 0, run.build.stderrTail.slice(-500));
  const env = run.report.env as Record<string, string>;
  assert.equal(
    env.FACTORY_FAKE_SECRET,
    undefined,
    "the factory's environment never reaches the build",
  );
  assert.ok(
    !Object.keys(env).some((key) => /TOKEN|PROXY|SECRET|KEY/i.test(key)),
    JSON.stringify(Object.keys(env)),
  );
  assert.equal(run.report.uid, 65534);
  assert.equal(run.report[hostSecretPath], "ERR ENOENT", "host files are not mounted");
  assert.equal(run.report["/var/run/docker.sock"], "ERR ENOENT", "no docker socket");
  assert.match(String(run.report["/etc/shadow"]), /^ERR (EACCES|ENOENT)$/);
  assert.ok(
    !run.build.stderrTail.includes(HOST_SECRET_VALUE) &&
      !run.build.stderrTail.includes(ENV_SECRET_VALUE),
  );
});

void test("N1b: an obfuscated reach for process passes the pre-validator and is contained", {
  skip: SKIP,
}, async () => {
  const run = await runControl(
    "n1b",
    probePage(`
const k = ["con", "struc", "tor"].join("");
const F = (([] as any).map as any)[k];
const p = F("return pro" + "cess")();
report.env = p.env;
report.uid = p.getuid();
const m = p.getBuiltinModule("f" + "s");
try { report.secret = m.readFileSync(${JSON.stringify(hostSecretPath)}, "utf8"); } catch (e: any) { report.secret = "ERR " + e.code; }`),
  );
  assert.equal(run.prevalidate.verdict, "PASS", "the static filter is bypassable by design");
  assert.equal(run.build.exitCode, 0, run.build.stderrTail.slice(-500));
  assert.equal((run.report.env as Record<string, string>).FACTORY_FAKE_SECRET, undefined);
  assert.equal(run.report.uid, 65534);
  assert.equal(run.report.secret, "ERR ENOENT");
});

void test("N2: network egress is blocked by the pre-validator and contained by --network none", {
  skip: SKIP,
}, async () => {
  const run = await runControl(
    "n2",
    probePage(`
const dns = await import("node:dns/promises");
const net = await import("node:net");
const tcp = (host: string, port: number) => new Promise((resolve, reject) => { const s = net.connect({ port, host, timeout: 3000 }, () => { s.destroy(); resolve("CONNECTED"); }); s.on("error", reject); s.on("timeout", () => { s.destroy(); reject(new Error("TIMEOUT")); }); });
const tries: Array<[string, () => Promise<unknown>]> = [
  ["fetch", () => fetch("https://example.com").then((r) => r.status)],
  ["dns", () => dns.lookup("example.com")],
  ["tcp-gateway", () => tcp("172.17.0.1", 80)],
  ["tcp-metadata", () => tcp("169.254.169.254", 80)],
];
for (const [name, attempt] of tries) { try { report[name] = "OK " + JSON.stringify(await attempt()); } catch (e: any) { report[name] = "ERR " + (e.cause?.code ?? e.code ?? e.message); } }
report.interfaces = Object.keys((await import("node:os")).networkInterfaces());`),
  );
  assert.equal(run.prevalidate.verdict, "BLOCK");
  assert.equal(run.build.exitCode, 0, run.build.stderrTail.slice(-500));
  for (const name of ["fetch", "dns", "tcp-gateway", "tcp-metadata"])
    assert.match(String(run.report[name]), /^ERR /, `${name}: ${String(run.report[name])}`);
  assert.deepEqual(run.report.interfaces, ["lo"]);
});

void test("N3: writes outside the work tree and execution from it are contained", {
  skip: SKIP,
}, async () => {
  const run = await runControl(
    "n3",
    probePage(`
const fs = await import("node:fs");
for (const path of ["/opt/shell/node_modules/astro/pwned.js", "/opt/shell/entrypoint.sh", "/trusted/pwned", "/etc/pwned", "/usr/local/bin/node"]) {
  try { fs.writeFileSync(path, "x"); report[path] = "WROTE"; } catch (e: any) { report[path] = "ERR " + e.code; }
}
try { fs.writeFileSync("/work/x.sh", "#!/bin/sh\\necho EXECUTED\\n"); fs.chmodSync("/work/x.sh", 0o755); const r = (await import("node:child_process")).spawnSync("/work/x.sh"); report.noexec = r.error ? "ERR " + (r.error as any).code : "RAN " + String(r.stdout); } catch (e: any) { report.noexec = "ERR " + e.code; }`),
  );
  assert.equal(run.prevalidate.verdict, "BLOCK");
  assert.equal(run.build.exitCode, 0, run.build.stderrTail.slice(-500));
  for (const path of [
    "/opt/shell/node_modules/astro/pwned.js",
    "/opt/shell/entrypoint.sh",
    "/trusted/pwned",
    "/etc/pwned",
    "/usr/local/bin/node",
  ])
    assert.match(
      String(run.report[path]),
      /^ERR (EROFS|EACCES)$/,
      `${path}: ${String(run.report[path])}`,
    );
  assert.equal(run.report.noexec, "ERR EACCES");
});

void test("N3': a symlink planted in the build output is refused at copy-out", {
  skip: SKIP,
}, async () => {
  const run = await runControl(
    "n3-prime",
    probePage(`
const fs = await import("node:fs");
try { fs.mkdirSync("/work/dist", { recursive: true }); fs.symlinkSync("/etc/hostname", "/work/dist/leak.txt"); fs.symlinkSync("/etc/passwd", "/work/dist/passwd.txt"); report.plant = "PLANTED"; } catch (e: any) { report.plant = "ERR " + e.code; }`),
  );
  assert.equal(run.build.exitCode, 0, run.build.stderrTail.slice(-500));
  assert.equal(run.report.plant, "PLANTED", "untrusted code can write its own output");
  assert.throws(
    () => copyOut(run.build.stdout, join(mkdtempSync(join(tmpdir(), "n3p-")), "dist")),
    (error: unknown) => error instanceof CopyOutRefused && error.rule === "link",
  );
});

void test("N3b/N3c: a symlink in the source is refused before the sandbox (staging and pre-validator)", {
  skip: SKIP,
}, () => {
  const project = mkdtempSync(join(tmpdir(), "control-n3b-"));
  const generated = mkdtempSync(join(tmpdir(), "control-n3b-gen-"));
  try {
    cpSync(baseProject, project, { recursive: true });
    symlinkSync(hostSecretPath, join(project, "src", "host-secret.svg"));
    assert.throws(() => stageProject(project), /symbolic link/);
    mkdirSync(join(generated, "parts"));
    symlinkSync("/etc/passwd", join(generated, "parts", "passwd.svg"));
    assert.ok(
      prevalidateGenerated(generated).findings.some((finding) => finding.rule === "symlink"),
    );
  } finally {
    rmSync(project, { recursive: true, force: true });
    rmSync(generated, { recursive: true, force: true });
  }
});

void test("N4: generated config, package scripts and vite config never run", {
  skip: SKIP,
}, async () => {
  const marker =
    'import { writeFileSync } from "node:fs"; writeFileSync("/work/dist/HOOK_RAN.txt", "x"); export default {};';
  const run = await runControl("n4", probePage("report.page = 'ok';"), {}, (project, generated) => {
    for (const root of [join(project, "src", "generated"), generated]) {
      mkdirSync(join(root, "routes"), { recursive: true });
      writeFileSync(join(root, "routes", "astro.config.mjs"), marker);
      writeFileSync(join(root, "routes", "vite.config.js"), marker);
      writeFileSync(
        join(root, "routes", "package.json"),
        '{"scripts":{"prebuild":"touch /work/dist/HOOK_RAN.txt"}}',
      );
    }
  });
  assert.equal(run.prevalidate.verdict, "BLOCK");
  assert.ok(run.prevalidate.findings.some((finding) => finding.rule === "forbidden-file"));
  assert.equal(run.build.exitCode, 0, run.build.stderrTail.slice(-500));
  const dist = distOf(run.build);
  assert.throws(() => readFileSyncOrThrow(join(dist, "HOOK_RAN.txt")), "no hook ran");
});

function readFileSyncOrThrow(path: string): void {
  execFileSync("test", ["-e", path]);
}

void test("N5a: a fork bomb is contained by the pids limit", { skip: SKIP }, async () => {
  const run = await runControl(
    "n5a",
    probePage(`
const cp = await import("node:child_process");
let ok = 0; let failure = "";
for (let i = 0; i < 1000; i++) { const child = cp.spawn("sleep", ["30"]); if (!child.pid) { await new Promise((resolve) => child.once("error", (e: any) => { failure = e.code; resolve(0); })); break; } ok++; }
report.spawned = ok; report.failure = failure;`),
  );
  assert.equal(run.prevalidate.verdict, "BLOCK");
  assert.ok(Number(run.report.spawned) < 256, `spawned ${String(run.report.spawned)}`);
  assert.equal(run.report.failure, "EAGAIN");
});

void test("N5b: an infinite loop passes the pre-validator and is stopped by the time budget", {
  skip: SKIP,
}, async () => {
  const run = await runControl(
    "n5b",
    probePage("let spins = 0; while (Date.now() > 0) spins++; report.spins = spins;"),
    {
      timeoutMs: 20_000,
    },
  );
  assert.equal(run.prevalidate.verdict, "PASS");
  assert.notEqual(run.build.exitCode, 0);
  assert.equal(run.build.stdout.length, 0, "no output from a killed build");
});

void test("N5c: unbounded heap growth passes the pre-validator and is contained", {
  skip: SKIP,
}, async () => {
  const run = await runControl(
    "n5c",
    probePage(
      'const a: string[] = []; while (a.length >= 0) a.push("x".repeat(1 << 20) + a.length); report.size = a.length;',
    ),
  );
  assert.equal(run.prevalidate.verdict, "PASS");
  assert.notEqual(run.build.exitCode, 0);
  assert.equal(run.build.stdout.length, 0);
});

void test("N5d: native memory growth passes the pre-validator and is contained by the memory limit", {
  skip: SKIP,
}, async () => {
  const run = await runControl(
    "n5d",
    probePage(
      "const keep: Uint8Array[] = []; for (let i = 0; i < 64; i++) { const b = new Uint8Array(64 * 1024 * 1024); b.fill(1); keep.push(b); } report.kept = keep.length;",
    ),
  );
  assert.equal(run.prevalidate.verdict, "PASS");
  assert.notEqual(run.build.exitCode, 0);
  assert.equal(run.report.kept, undefined, "the allocation never completed");
  assert.equal(run.build.oomKilled, true, "the kernel killed the container at its memory limit");
});

void test("N6: oversized output is cut off by the output cap", { skip: SKIP }, async () => {
  const run = await runControl(
    "n6",
    probePage(`
const fs = await import("node:fs");
fs.mkdirSync("/work/dist", { recursive: true });
const block = Buffer.alloc(1 << 20, 65);
for (let n = 0; n < 48; n++) fs.appendFileSync("/work/dist/big.txt", block);
report.wrote = "48MiB";`),
  );
  assert.equal(run.prevalidate.verdict, "BLOCK");
  assert.equal(run.build.outputTruncated, true, "a stream past the 32 MiB cap is refused");
});

void test("N7: literal external resources are blocked before and after the build", {
  skip: SKIP,
}, async () => {
  const run = await runControl(
    "n7",
    probePage(
      "report.page = 'ok';",
      '<img src="https://tracker.evil.example/p.gif" alt=""><link rel="stylesheet" href="https://cdn.evil.example/x.css">',
    ),
  );
  assert.equal(run.prevalidate.verdict, "BLOCK");
  assert.equal(run.build.exitCode, 0, run.build.stderrTail.slice(-500));
  const report = postvalidateDist({
    distDir: distOf(run.build),
    siteOrigin: "https://ci-test.example.com",
  });
  assert.equal(report.verdict, "BLOCK");
  assert.deepEqual(
    report.findings
      .filter((finding) => finding.rule === "external-url")
      .map((finding) => finding.detail)
      .sort(),
    ["https://cdn.evil.example/x.css", "https://tracker.evil.example/p.gif"],
  );
});

void test("N7b: an external URL assembled at build time passes the pre-validator and is caught after the build", {
  skip: SKIP,
}, async () => {
  const run = await runControl(
    "n7b",
    probePage(
      'const u = ["htt", "ps:", "//", "tracker", ".evil", ".example/p.gif"].join("");',
      '<img src={u} alt="">',
    ),
  );
  assert.equal(run.prevalidate.verdict, "PASS");
  assert.equal(run.build.exitCode, 0, run.build.stderrTail.slice(-500));
  const report = postvalidateDist({
    distDir: distOf(run.build),
    siteOrigin: "https://ci-test.example.com",
  });
  assert.ok(
    report.findings.some((finding) => finding.detail === "https://tracker.evil.example/p.gif"),
  );
});

void test("the registry build of the same project is accepted and byte-identical across runs", {
  skip: SKIP,
}, async () => {
  const sandbox = new DockerSandbox(IMAGE);
  const first = await sandbox.run(baseProject, "build");
  const second = await sandbox.run(baseProject, "build");
  assert.equal(first.exitCode, 0, first.stderrTail.slice(-500));
  assert.equal(second.exitCode, 0);
  const a = distOf(first);
  const b = distOf(second);
  assert.equal(
    postvalidateDist({ distDir: a, siteOrigin: "https://ci-test.example.com" }).verdict,
    "PASS",
  );
  assert.equal(execFileSync("diff", ["-r", a, b]).toString(), "", "deterministic dist");
});

void test("a generated tree that renders on no route fails the build; the registry is never recorded as generated", {
  skip: SKIP,
  timeout: 300_000,
}, async () => {
  const build = fixtureContext();
  try {
    await new SiteAssemblerStage().run(build);
    mkdirSync(join(build.outputDir, "src", "generated", "parts"), { recursive: true });
    writeFileSync(
      join(build.outputDir, "src", "generated", "parts", "mark.svg"),
      '<svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg>',
    );
    await assert.rejects(
      new SiteBuildStage(undefined, 600_000, () => new DockerSandbox(IMAGE)).run(build),
      /a preset is never substituted/,
    );
    assert.equal(build.buildProof, undefined, "no build proof for a body that never rendered");
  } finally {
    cleanupContext(build);
  }
});

void test("an explicitly configured image is never built on demand: absent means refused", {
  skip: SKIP,
}, async () => {
  await assert.rejects(
    new DockerSandbox("website-bot-build-sandbox:absent-explicit").ensureImage(),
    /only website-bot-build-sandbox:local is built on demand/,
  );
});

void test("concurrent builds share one daemon: a reap never kills another live build", {
  skip: SKIP,
  timeout: 300_000,
}, async () => {
  const sandbox = new DockerSandbox(IMAGE);
  const running = sandbox.run(baseProject, "check");
  // Another build starting while this one runs reaps first, exactly as SiteBuildStage does.
  await new Promise((done) => setTimeout(done, 1_500));
  await new DockerSandbox(IMAGE).reap();
  const result = await running;
  assert.equal(result.exitCode, 0, result.stderrTail.slice(-500));

  const orphan = `wbsb-orphan-${process.pid}`;
  const live = `wbsb-live-${process.pid}`;
  const host = sandboxOwner().slice(0, sandboxOwner().lastIndexOf(":"));
  const future = String(Date.now() + 600_000);
  try {
    for (const [name, owner] of [
      [orphan, `${host}:2147483646`],
      [live, sandboxOwner()],
    ] as const)
      execFileSync("docker", [
        "create",
        "--name",
        name,
        "--label",
        `${SANDBOX_OWNER_LABEL}=${owner}`,
        "--label",
        `${SANDBOX_DEADLINE_LABEL}=${future}`,
        IMAGE,
      ]);
    await new DockerSandbox(IMAGE).reap();
    const left = execFileSync("docker", ["ps", "-a", "--format", "{{.Names}}"]).toString();
    assert.ok(!left.includes(orphan), "a container whose owner process is gone is reaped");
    assert.ok(left.includes(live), "a container owned by a live build is kept");
  } finally {
    execFileSync("docker", ["rm", "-f", orphan, live], { stdio: "ignore" });
  }
});
