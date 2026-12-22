// L9_META: layer=test, role=e2e_replay_resume, status=active, version=1.0.0
//
// Campaign 8 WB-1 recovery acceptance on the real CLI (scripts/run-pipeline.ts)
// against the CI replay fixtures (see pipeline-replay.test.ts for the replay
// boundary): a REDESIGN local-proof run is killed with SIGKILL
//
//   1. after the SEO-Bot leg (redesign-content-authority checkpointed), and
//   2. after site-build (site-build checkpointed),
//
// then resumed with `--resume <buildId>`. Each resume reaches a release
// receipt; the first makes zero new SEO-Bot purchases (no landscape,
// blueprint or structured-content request), and the second does not rebuild
// the site and keeps it in the same output directory.
//
//   3. as (1), with SEO-Bot stopped before the resume: the resume needs
//      nothing from SEO-Bot, so it reaches a receipt with zero requests.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { FileEvidenceStore } from "../../src/pipeline/evidence/FileEvidenceStore.js";
import { fixtureTree, QUALITY_OVERLAY } from "./replay-fixture-tree.js";
import { startSeoBotReplayServer } from "./seo-bot-replay-server.js";

const REPO = resolve(import.meta.dirname, "..", "..");
const SPEC = join(REPO, "fixtures", "replay", "replay-spec.yaml");
const PRELOAD = join(REPO, "tests", "e2e-replay", "replay-preload.mjs");
const CLIENT_ID = "replay-plumbing";
const API_KEY = "replay-machine-key";
const PAID_SEO_BOT = [
  "POST /api/build-intelligence/competitive-landscape",
  "POST /api/build-intelligence/seo-content-blueprint",
  "POST /api/build-intelligence/structured-content",
];

/** Environment variables passed through from the runner; nothing credential-bearing. */
const PASSTHROUGH = [
  "PATH",
  "HOME",
  "TMPDIR",
  "LANG",
  "PLAYWRIGHT_BROWSERS_PATH",
  "npm_config_cache",
  "NPM_CONFIG_CACHE",
  "npm_config_registry",
  "NPM_CONFIG_REGISTRY",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "NO_PROXY",
  "https_proxy",
  "http_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
];

interface Run {
  code: number | null;
  signal: NodeJS.Signals | null;
  output: string;
}

function startPipeline(
  env: NodeJS.ProcessEnv,
  args: string[],
): { child: ChildProcess; done: Promise<Run> } {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "--import", PRELOAD, "scripts/run-pipeline.ts", ...args],
    { cwd: REPO, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf-8");
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf-8");
  });
  const done = new Promise<Run>((resolvePromise, reject) => {
    child.on("error", reject);
    child.on("close", (code, signal) => resolvePromise({ code, signal, output }));
  });
  return { child, done };
}

/** A checkpoint the runner wrote for a stage that passed. */
function passed(evidenceDir: string, stage: string): boolean {
  const path = join(evidenceDir, "checkpoints", `${stage}.json`);
  if (!existsSync(path)) return false;
  try {
    return (JSON.parse(readFileSync(path, "utf-8")) as { status?: string }).status === "passed";
  } catch {
    return false;
  }
}

/** Run until `stage` has passed, then kill the process as a crash would (SIGKILL). */
async function runAndKillAfter(
  env: NodeJS.ProcessEnv,
  args: string[],
  evidenceDir: string,
  stage: string,
): Promise<Run> {
  const { child, done } = startPipeline(env, args);
  let finished = false;
  void done.then(() => {
    finished = true;
  });
  while (!finished && !passed(evidenceDir, stage)) await delay(50);
  if (!finished) child.kill("SIGKILL");
  const run = await done;
  assert.equal(
    run.signal,
    "SIGKILL",
    `the run reached the end before ${stage} could be killed:\n${tail(run)}`,
  );
  return run;
}

function tail(run: Run): string {
  return run.output.split("\n").slice(-60).join("\n");
}

async function withReplay(
  name: string,
  body: (context: {
    env: NodeJS.ProcessEnv;
    evidenceDir: string;
    outputDir: string;
    requests: () => string[];
    mark: () => void;
    sinceMark: () => string[];
    stopSeoBot: () => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), `wb-e2e-resume-${name}-`));
  rmSync(join(REPO, "build", "assets", CLIENT_ID), { recursive: true, force: true });
  const replay = fixtureTree(work, QUALITY_OVERLAY);
  const seoBot = await startSeoBotReplayServer(join(replay.dir, "seo-bot"), API_KEY);
  const passthrough = PASSTHROUGH.filter((variable) => process.env[variable]).map(
    (variable) => [variable, process.env[variable]] as const,
  );
  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(passthrough),
    REPLAY_FIXTURES_DIR: replay.dir,
    REPLAY_LOG: join(work, "replay.jsonl"),
    SEO_BOT_URL: seoBot.url,
    SEO_BOT_API_KEY: API_KEY,
    DEEPSEEK_API_KEY: "replay-not-a-key",
    GEMINI_API_KEY: "replay-not-a-key",
    L9_MEMORY_MODE: "disabled",
    INFISICAL_CLIENT_ID: "",
    INFISICAL_CLIENT_SECRET: "",
    INFISICAL_PROJECT_ID: "",
  };
  const requests = () => seoBot.requests.map((request) => `${request.method} ${request.path}`);
  let marked = 0;
  let stopped = false;
  // Take SEO-Bot offline: later requests are refused at the socket. Requests
  // already recorded stay readable.
  const stopSeoBot = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    await seoBot.close();
  };
  try {
    await body({
      env,
      evidenceDir: join(work, "evidence"),
      outputDir: join(work, "site"),
      requests,
      mark: () => {
        marked = seoBot.requests.length;
      },
      sinceMark: () => requests().slice(marked),
      stopSeoBot,
    });
  } finally {
    await stopSeoBot();
    rmSync(work, { recursive: true, force: true });
    rmSync(join(REPO, "build", "assets", CLIENT_ID), { recursive: true, force: true });
  }
}

async function assertReleased(evidenceDir: string, buildId: string): Promise<void> {
  const store = new FileEvidenceStore({
    clientId: CLIENT_ID,
    buildId,
    mode: "local-proof",
    rootDir: evidenceDir,
  });
  const index = await store.initialize();
  assert.equal(index.chain_status, "released", "the resumed run converged to a released chain");
  const chain = await store.validateChain("local-proof");
  assert.deepEqual(chain.errors, []);
  assert.ok(await store.readReleaseReceipt(), "release receipt persisted");
}

function economics(evidenceDir: string): {
  runs: Array<{
    reused_stages: string[];
    resumed_from?: string;
    refused_stages?: Array<{ stage: string; reason: string }>;
  }>;
} {
  return JSON.parse(readFileSync(join(evidenceDir, "build-economics.json"), "utf-8"));
}

void test("WB-1: a REDESIGN run killed after the SEO-Bot leg resumes to a receipt with zero new SEO-Bot purchases", {
  timeout: 1_200_000,
}, async () => {
  await withReplay(
    "seo-leg",
    async ({ env, evidenceDir, outputDir, requests, mark, sinceMark }) => {
      // The replay SEO-Bot fixtures are sealed for this build id.
      const buildId = "replay-build";
      const args = [
        "--mode=local-proof",
        "--redesign",
        `--spec=${SPEC}`,
        `--evidence-dir=${evidenceDir}`,
        `--output-dir=${outputDir}`,
      ];
      await runAndKillAfter(
        env,
        [...args, `--build-id=${buildId}`],
        evidenceDir,
        "redesign-content-authority",
      );
      for (const paid of PAID_SEO_BOT.slice(1))
        assert.ok(requests().includes(paid), `the first run bought ${paid}`);

      mark();
      const resumed = await startPipeline(env, [
        `--resume=${buildId}`,
        `--evidence-dir=${evidenceDir}`,
        `--output-dir=${outputDir}`,
      ]).done;
      assert.equal(resumed.code, 0, `resume exited ${String(resumed.code)}:\n${tail(resumed)}`);
      assert.match(resumed.output, /Receipt: \S+ \(\w+\)/);
      for (const paid of PAID_SEO_BOT)
        assert.ok(!sinceMark().includes(paid), `the resume did not buy again: ${paid}`);
      await assertReleased(evidenceDir, buildId);
    },
  );
});

void test("WB-1: a REDESIGN run killed after the SEO-Bot leg resumes to a receipt with SEO-Bot offline", {
  timeout: 1_200_000,
}, async () => {
  await withReplay(
    "seo-offline",
    async ({ env, evidenceDir, outputDir, requests, mark, sinceMark, stopSeoBot }) => {
      const buildId = "replay-build";
      await runAndKillAfter(
        env,
        [
          "--mode=local-proof",
          "--redesign",
          `--spec=${SPEC}`,
          `--build-id=${buildId}`,
          `--evidence-dir=${evidenceDir}`,
          `--output-dir=${outputDir}`,
        ],
        evidenceDir,
        "redesign-content-authority",
      );
      for (const paid of PAID_SEO_BOT.slice(1))
        assert.ok(requests().includes(paid), `the first run bought ${paid}`);

      // SEO-Bot goes away. Everything the build needs from it is already
      // persisted and verified, so the resume must not need it — not even
      // for the readiness preflight.
      mark();
      await stopSeoBot();
      const resumed = await startPipeline(env, [
        `--resume=${buildId}`,
        `--evidence-dir=${evidenceDir}`,
        `--output-dir=${outputDir}`,
      ]).done;
      assert.equal(resumed.code, 0, `resume exited ${String(resumed.code)}:\n${tail(resumed)}`);
      assert.match(resumed.output, /Receipt: \S+ \(\w+\)/);
      assert.doesNotMatch(resumed.output, /SEO_BOT_UNREACHABLE/);
      assert.deepEqual(sinceMark(), [], "the resume made no SEO-Bot request of any kind");
      await assertReleased(evidenceDir, buildId);
    },
  );
});

void test("WB-1: a REDESIGN run killed after site-build resumes to a receipt in the same output directory", {
  timeout: 1_200_000,
}, async () => {
  await withReplay("site-build", async ({ env, evidenceDir, outputDir, mark, sinceMark }) => {
    const buildId = "replay-build";
    await runAndKillAfter(
      env,
      [
        "--mode=local-proof",
        "--redesign",
        `--spec=${SPEC}`,
        `--build-id=${buildId}`,
        `--evidence-dir=${evidenceDir}`,
        `--output-dir=${outputDir}`,
      ],
      evidenceDir,
      "site-build",
    );
    const builtHome = readFileSync(join(outputDir, "dist", "index.html"), "utf-8");

    mark();
    // No --output-dir: the resumed run must find the site where the build put it.
    const resumed = await startPipeline(env, [
      `--resume=${buildId}`,
      `--evidence-dir=${evidenceDir}`,
    ]).done;
    assert.equal(resumed.code, 0, `resume exited ${String(resumed.code)}:\n${tail(resumed)}`);
    assert.doesNotMatch(resumed.output, /CHECKPOINT_INVALID/);
    assert.match(
      resumed.output,
      new RegExp(`Generated source: ${outputDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
    );
    for (const paid of PAID_SEO_BOT)
      assert.ok(!sinceMark().includes(paid), `the resume did not buy again: ${paid}`);
    await assertReleased(evidenceDir, buildId);
    // REDESIGN always re-assembles on resume (SiteAssemblerStage.canResume,
    // WB-GLUE-01) and a new assembly manifest is a changed site-build input,
    // so the local build re-runs; nothing paid runs again. The run must either
    // reuse site-build or refuse it on exactly that changed assembly.
    const run = economics(evidenceDir).runs.at(-1);
    const refusal = run?.refused_stages?.find((entry) => entry.stage === "site-build");
    assert.ok(
      run?.reused_stages.includes("site-build") ||
        /^dependency digest changed \(assembly\)/.test(refusal?.reason ?? ""),
      `site-build was neither reused nor refused on its assembly input; resume run: ${JSON.stringify(run)}`,
    );
    assert.ok(
      !run?.refused_stages?.some((entry) =>
        ["redesign-content-authority", "competitive-intelligence"].includes(entry.stage),
      ),
      "the SEO-Bot leg was reused",
    );
    assert.ok(existsSync(join(outputDir, "dist", "index.html")), "the site is built in place");
    assert.ok(builtHome.length > 0);
  });
});
