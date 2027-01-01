// L9_META: layer=test, role=e2e_replay_qap_five_route, status=active, version=1.0.0
//
// Offline rehearsal of the real client build (campaign 8, lane V-1a, RC8):
// the real CLI (scripts/run-pipeline.ts) runs the committed five-route Quantum
// AI Partners spec, inputs/quantum_ai_partners/domain_spec.normalized.yaml
// (REDESIGN_IMPROVE, first-party authority, no market research), in
// local-proof mode, through the real PipelineRunner and stages. Nothing is
// overlaid: the SEO-Bot responses are SEO-Bot's own output for these exact
// requests, recorded by scripts/quality/record-replay-qap.ts from thin-facts
// model replies written only from the spec (fixtures/replay-qap/README.md).
//
//   SEO-Bot build intelligence -> fixtures/replay-qap/seo-bot via the unchanged
//                                 seo-bot-replay-server.ts, behind
//                                 qap-seo-bot-proxy.ts (faults + capture)
//   DeepSeek / Gemini          -> fixtures/replay-qap/{deepseek,gemini} via the
//                                 unchanged replay-preload.mjs (the compiler path
//                                 replays 25 recorded DeepSeek replies; an unrecorded call fails)
//
// Each case is one named test. Cases (a) to (f) are never skipped or marked
// expected-fail. This file is NOT part of repo-test-fast
// or any required PR job: it runs as `npm run e2e:replay:qap` on nightly and
// dispatch (.github/workflows/e2e-replay.yml) until the CTO promotes it.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  assertIntelligenceArtifactIntegrity,
  sealIntelligenceArtifact,
  WEBSITE_INTELLIGENCE_SCHEMAS,
  type WebsiteIntelligenceArtifact,
} from "@quantum-l9/bot-interop";
import type { BuildEconomics } from "../../src/pipeline/evidence/BuildEconomics.js";
import { FileEvidenceStore } from "../../src/pipeline/evidence/FileEvidenceStore.js";
import type { RealizationEvidence } from "../../src/pipeline/evidence/RealizationEvidence.js";
import { buildFactoryExecutionPlan } from "../../src/pipeline/FactoryExecutionPlan.js";
import { tokenShapedValues } from "./qap-fixture-hygiene.js";
import { loadFault, type PlannedFault, startQapSeoBotProxy } from "./qap-seo-bot-proxy.js";

const REPO = resolve(import.meta.dirname, "..", "..");
const FIXTURES = join(REPO, "fixtures", "replay-qap");
const FAULTS = join(FIXTURES, "faults");
const SPEC = "inputs/quantum_ai_partners/domain_spec.normalized.yaml";
const PRELOAD = join(REPO, "tests", "e2e-replay", "replay-preload.mjs");
const CLIENT_ID = "quantumaipartners_com";
const BUILD_ID = "qap-replay";
const API_KEY = "replay-machine-key";
const ROUTES = ["/", "/crm-transformation", "/revops", "/how-it-works", "/contact"];
const BLUEPRINT = "/api/build-intelligence/seo-content-blueprint";
const CONTENT = "/api/build-intelligence/structured-content";
/** SEO-Bot's provider-attempts read for this run (fixture 05, authored). */
const PROVIDER_ATTEMPTS = `/api/build-intelligence/run-evidence/provider-attempts?client_id=${CLIENT_ID}&build_id=${BUILD_ID}`;
const RUN_TIMEOUT_MS = 300_000;
// Legacy assembly is retired (D-13): every build names the request its site is compiled from, and
// runs the pinned semantic compiler at L9_SEMANTIC_COMPILER_ROOT. Without that checkout cases (a)
// to (f) fail typed (COMPILER_UNAVAILABLE); they are never skipped.
const COMPILE_REQUEST = "semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml";
const COMPILER_ROOT = process.env.L9_SEMANTIC_COMPILER_ROOT;

/** Environment passed through from the runner; nothing credential-bearing. */
const PASSTHROUGH = [
  "PATH",
  "HOME",
  "TMPDIR",
  "LANG",
  // Playwright looks for its browsers here unless PLAYWRIGHT_BROWSERS_PATH names them.
  "XDG_CACHE_HOME",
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

interface PreloadEntry {
  kind: "replayed" | "unmatched" | "denied";
  host: string;
  path: string;
  fixture?: string;
}

interface Run {
  code: number | null;
  killed: boolean;
  output: string;
}

interface Workspace {
  work: string;
  evidenceDir: string;
  outputDir: string;
  log: string;
  fixtures: string;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: strips ANSI colour codes from pino output
const ANSI = /\u001b\[[0-9;]*m/g;

/** A fresh run directory; build/assets/<client> is cwd-relative pipeline state. */
function workspace(extraDeepseek: string[] = []): Workspace {
  const work = mkdtempSync(join(tmpdir(), "wb-e2e-replay-qap-"));
  rmSync(join(REPO, "build", "assets", CLIENT_ID), { recursive: true, force: true });
  let fixtures = FIXTURES;
  if (extraDeepseek.length > 0) {
    fixtures = join(work, "fixtures");
    cpSync(FIXTURES, fixtures, { recursive: true });
    for (const file of extraDeepseek)
      cpSync(file, join(fixtures, "deepseek", file.split("/").pop() as string));
  }
  return {
    work,
    evidenceDir: join(work, "evidence"),
    outputDir: join(work, "site"),
    log: join(work, "replay.jsonl"),
    fixtures,
  };
}

function cleanup(ws: Workspace): void {
  rmSync(ws.work, { recursive: true, force: true });
  rmSync(join(REPO, "build", "assets", CLIENT_ID), { recursive: true, force: true });
  // The compiler path's run inputs (D-23 Q3) are cwd-relative pipeline state too.
  rmSync(join(REPO, "build", "realization-inputs", CLIENT_ID), { recursive: true, force: true });
}

function pipelineEnv(ws: Workspace, seoBotUrl: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of PASSTHROUGH) if (process.env[name]) env[name] = process.env[name];
  const replayEnv: Readonly<Record<string, string>> = {
    REPLAY_FIXTURES_DIR: ws.fixtures,
    REPLAY_LOG: ws.log,
    SEO_BOT_URL: seoBotUrl,
    SEO_BOT_API_KEY: API_KEY,
    DEEPSEEK_API_KEY: "replay-not-a-key",
    GEMINI_API_KEY: "replay-not-a-key",
    L9_MEMORY_MODE: "disabled",
    // Defined-but-empty: a developer's .env.local can never switch on live
    // Infisical hydration inside this run.
    INFISICAL_CLIENT_ID: "",
    INFISICAL_CLIENT_SECRET: "",
    INFISICAL_PROJECT_ID: "",
    NODE_ENV: "test",
    // D-20 Q-1: the compiler path builds under host isolation in local-proof.
    SITE_BUILD_ISOLATION: "host",
    ...(COMPILER_ROOT ? { L9_SEMANTIC_COMPILER_ROOT: COMPILER_ROOT } : {}),
  };
  for (const [name, value] of Object.entries(replayEnv)) env[name] = value;
  return env;
}

const firstRunArgs = (ws: Workspace): string[] => [
  "--mode=local-proof",
  "--redesign",
  `--spec=${SPEC}`,
  `--build-id=${BUILD_ID}`,
  `--evidence-dir=${ws.evidenceDir}`,
  `--output-dir=${ws.outputDir}`,
  `--compile-request=${COMPILE_REQUEST}`,
];

/** A resume names no request: the CLI reuses the one the build recorded. */
const resumeArgs = (ws: Workspace): string[] => [
  `--resume=${BUILD_ID}`,
  `--evidence-dir=${ws.evidenceDir}`,
  `--output-dir=${ws.outputDir}`,
];

/**
 * Run the CLI. With `killAfterStage`, its whole process tree is SIGKILLed the
 * moment it logs that stage's "Stage OK": a crash with no chance to clean up.
 */
function runPipeline(
  env: NodeJS.ProcessEnv,
  args: string[],
  killAfterStage?: string,
): Promise<Run> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "--import", PRELOAD, "scripts/run-pipeline.ts", ...args],
      // Own process group, so a kill also takes the children the pipeline
      // started (the generated site's npm install and build), as a crash would.
      { cwd: REPO, env, stdio: ["ignore", "pipe", "pipe"], detached: true },
    );
    const killTree = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group has already exited.
      }
    };
    let output = "";
    let killed = false;
    const timer = setTimeout(killTree, RUN_TIMEOUT_MS);
    const onData = (chunk: Buffer) => {
      output += chunk.toString("utf-8").replace(ANSI, "");
      if (
        killAfterStage &&
        !killed &&
        new RegExp(`Stage OK\\s*\\n(?:[ \\t]+\\w+: .*\\n)*?[ \\t]+stage: "${killAfterStage}"`).test(
          output,
        )
      ) {
        killed = true;
        killTree();
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      // Nothing the run started may outlive it into the next run.
      killTree();
      resolvePromise({ code, killed, output });
    });
  });
}

/**
 * COST-1: the build's economics carry SEO-Bot's spend as its own measured
 * source, read from the provider-attempts evidence (fixture 05 is authored and
 * its totals are illustrative). The two reads of the cumulative document
 * count every attempt once, and the end-of-run line prints the combined total.
 */
function assertSeoBotSpendMeasured(ws: Workspace, run: Run): void {
  const served = JSON.parse(
    readFileSync(join(FIXTURES, "seo-bot", "05-provider-attempts.json"), "utf-8"),
  ) as {
    body: {
      run_id: string;
      spend_usd: number;
      attempts: Array<{
        attempt: string;
        operation: string;
        dispatched: boolean;
        purpose: string;
        transport_retry: number;
      }>;
    };
  };
  const economics = JSON.parse(
    readFileSync(join(ws.evidenceDir, "build-economics.json"), "utf-8"),
  ) as BuildEconomics;
  const combined = economics.combined;
  assert.ok(combined, "build-economics.json carries the combined view");
  assert.equal(combined.cap_applies_to, "combined_measured");
  assert.equal(combined.seo_bot.measured_usd, Math.round(served.body.spend_usd * 1e6) / 1e6);
  assert.equal(combined.seo_bot.attempts, served.body.attempts.length, "no attempt counted twice");
  // Repairs: SEO-Bot's schema repairs ("repair") plus its content repairs, which
  // are second generations of the same route ("initial", same purpose). The
  // fixture has one schema repair and two content repairs (/revops, /contact).
  const schemaRepairs = served.body.attempts.filter((attempt) => attempt.attempt === "repair");
  const generations = served.body.attempts.filter(
    (attempt) =>
      attempt.operation === "STRUCTURED_CONTENT_GENERATION" &&
      attempt.attempt === "initial" &&
      attempt.transport_retry === 0,
  );
  const contentRepairs = generations.length - new Set(generations.map((g) => g.purpose)).size;
  assert.equal(combined.seo_bot.schema_repairs, schemaRepairs.length);
  assert.equal(combined.seo_bot.content_regenerations, contentRepairs);
  assert.equal(contentRepairs, 2, "the fixture's two content repairs are counted");
  assert.equal(combined.seo_bot.repairs, schemaRepairs.length + contentRepairs);
  assert.deepEqual(
    Object.keys(combined.seo_bot.by_operation).sort(),
    [...new Set(served.body.attempts.map((attempt) => attempt.operation))].sort(),
  );
  assert.equal(combined.website_bot.by_class.llm, economics.totals.by_class.llm);
  assert.equal(
    combined.total_measured_usd,
    Math.round((combined.website_bot.spend_usd + combined.seo_bot.measured_usd) * 1e6) / 1e6,
  );
  assert.deepEqual(
    economics.seo_bot?.reads.map((read) => [read.leg, read.phase, read.status, read.new_attempts]),
    [
      ["seo_content_blueprint", "after", "measured", served.body.attempts.length],
      ["structured_content", "after", "measured", 0],
    ],
  );
  assert.equal(economics.seo_bot?.seo_run_id, served.body.run_id);
  assert.equal(combined.passes[0]?.seo_bot_status, "measured");
  assert.equal(combined.complete, true, combined.unresolved.join("\n"));
  assert.match(
    run.output,
    new RegExp(
      `Build economics: \\$${combined.total_measured_usd.toFixed(4)} total \\(\\$${combined.website_bot.spend_usd.toFixed(4)} Website-Bot, \\$${combined.seo_bot.measured_usd.toFixed(4)} SEO-Bot, ${combined.seo_bot.calls} calls, ${combined.seo_bot.repairs} repairs\\)`,
    ),
  );
}

/** The failure lines of a run, then its last lines: enough to classify it. */
const tail = (run: Run): string => {
  const lines = run.output.split("\n");
  const failures = lines.filter((line) => /Pipeline FAILED|Stage FAILED|^\s+error: /.test(line));
  return [...failures, "--- last lines ---", ...lines.slice(-40)].join("\n");
};

function preloadEntries(ws: Workspace): PreloadEntry[] {
  if (!existsSync(ws.log)) return [];
  return readFileSync(ws.log, "utf-8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as PreloadEntry);
}

function assertNothingLeftTheBoundary(ws: Workspace, run: Run): void {
  const refused = preloadEntries(ws).filter((entry) => entry.kind !== "replayed");
  assert.deepEqual(refused, [], `requests outside the replay fixtures:\n${tail(run)}`);
}

function assertCompleted(run: Run): string {
  assert.equal(run.code, 0, `pipeline exited ${String(run.code)}:\n${tail(run)}`);
  assert.match(run.output, /Pipeline complete\. Build: qap-replay\. Mode: local-proof/);
  const receipt = run.output.match(/Receipt: (\S+) \((\w+)\)/);
  assert.ok(receipt, `no release receipt reported:\n${tail(run)}`);
  assert.match(run.output, /Local proof: [0-9a-f]{64}/);
  return receipt[1] as string;
}

/** The release chain validates, every planned stage passed, the checker ran and passed. */
async function assertReleased(ws: Workspace, receiptId: string): Promise<void> {
  const store = new FileEvidenceStore({
    clientId: CLIENT_ID,
    buildId: BUILD_ID,
    mode: "local-proof",
    rootDir: ws.evidenceDir,
  });
  const index = await store.initialize();
  assert.equal(index.chain_status, "released", "the run converged to a released chain");
  const chain = await store.validateChain("local-proof");
  assert.deepEqual(chain.errors, [], "release evidence chain validates");
  const stored = await store.readReleaseReceipt();
  assert.ok(stored, "release receipt persisted");
  assert.equal(stored.value.receipt_id, receiptId);
  assert.equal(stored.value.mode, "local-proof");
  assert.equal(stored.value.client_id, CLIENT_ID);
  assert.equal(stored.value.correlation.all_required_identities_match, true);
  const levels = stored.value.readiness?.levels ?? [];
  const quality = levels.find((entry) => entry.level === "client_build_quality_check");
  assert.equal(quality?.state, "PASS", "the rendered-site quality checker passed this build");
  assert.equal(
    levels.filter((entry) => String(entry.state) === "WAIVED").length,
    0,
    "no readiness level is waived",
  );

  // Every gate ran: each stage of the local-proof redesign plan left a passed
  // checkpoint. A stage that was skipped or absent fails here.
  const plan = buildFactoryExecutionPlan({
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    specPath: SPEC,
    realization: { mode: "semantic-compiler", requestPath: COMPILE_REQUEST },
  });
  const checkpoints = join(ws.evidenceDir, "checkpoints");
  for (const stage of plan.stages) {
    const file = join(checkpoints, `${stage.name}.json`);
    assert.ok(existsSync(file), `stage ${stage.name} left no checkpoint`);
    const checkpoint = JSON.parse(readFileSync(file, "utf-8")) as { status: string };
    assert.equal(
      checkpoint.status,
      "passed",
      `stage ${stage.name} checkpoint is ${checkpoint.status}`,
    );
  }

  // The checker saw all five routes, with the committed content and no overlay.
  const report = JSON.parse(
    readFileSync(join(ws.evidenceDir, "site-quality-report.json"), "utf-8"),
  ) as { status: string; pages: Array<{ path: string }> };
  assert.equal(report.status, "PASS");
  assert.deepEqual(report.pages.map((page) => page.path).sort(), [...ROUTES].sort());
  for (const route of ROUTES) {
    const page = route === "/" ? "index.html" : join(route.slice(1), "index.html");
    assert.ok(existsSync(join(ws.outputDir, "dist", page)), `route ${route} was built`);
  }
}

/** The persisted stage-failure evidence, as text, for code and identity checks. */
function failureEvidence(ws: Workspace): string {
  const file = join(ws.evidenceDir, "failures", "active.json");
  assert.ok(existsSync(file), "the failed run persisted stage-failure evidence");
  return readFileSync(file, "utf-8");
}

/**
 * A typed SEO-Bot failure, as Website-Bot records it (WB-1,
 * src/intelligence/SeoBuildIntelligenceHttpClient.ts): its own build-error
 * code for the status class, never UNKNOWN, with SEO-Bot's code and run id
 * carried unchanged under sanitized_details.seo_bot.
 */
function assertTypedSeoBotFailure(
  text: string,
  expected: { code: string; seoBotCode: string; runId: string },
): void {
  const failure = JSON.parse(text) as {
    code: string;
    sanitized_details?: { seo_bot?: { seo_bot_code?: string; run_id?: string } };
  };
  assert.equal(failure.code, expected.code, `failure evidence has a typed code:\n${text}`);
  assert.equal(
    failure.sanitized_details?.seo_bot?.seo_bot_code,
    expected.seoBotCode,
    `failure evidence carries SEO-Bot's code:\n${text}`,
  );
  assert.equal(
    failure.sanitized_details?.seo_bot?.run_id,
    expected.runId,
    "failure evidence carries SEO-Bot's run id",
  );
}

function recordedFault(name: string): { body: { error: string; run_id: string } } {
  return JSON.parse(readFileSync(join(FAULTS, `${name}.json`), "utf-8"));
}

async function withSeoBot<T>(
  faults: PlannedFault[],
  body: (proxy: Awaited<ReturnType<typeof startQapSeoBotProxy>>) => Promise<T>,
): Promise<T> {
  const proxy = await startQapSeoBotProxy(join(FIXTURES, "seo-bot"), API_KEY, faults);
  try {
    return await body(proxy);
  } finally {
    await proxy.close();
  }
}

void test("committed QAP fixtures hold no token-shaped value", () => {
  const hits = evidenceFiles(FIXTURES).flatMap((file) =>
    tokenShapedValues(JSON.parse(readFileSync(file, "utf-8")) as unknown).map(
      (hit) => `${file.slice(FIXTURES.length + 1)} ${hit.path}`,
    ),
  );
  assert.deepEqual(hits, [], "re-record through scripts/quality/record-replay-qap.ts");
});

void test("recorded SEO-Bot responses are sealed bot-interop artifacts of the current protocol", () => {
  const read = (name: string) =>
    JSON.parse(readFileSync(join(FIXTURES, "seo-bot", name), "utf-8")) as {
      status: number;
      body?: WebsiteIntelligenceArtifact;
      seal?: Parameters<typeof sealIntelligenceArtifact>[0];
      payload?: Record<string, unknown>;
    };
  const blueprint = read("03-seo-content-blueprint.json");
  assert.equal(blueprint.status, 201);
  assert.ok(blueprint.body);
  assertIntelligenceArtifactIntegrity(blueprint.body);
  assert.equal(blueprint.body.client_id, CLIENT_ID);
  assert.equal(
    (blueprint.body.payload as { schema: string }).schema,
    WEBSITE_INTELLIGENCE_SCHEMAS.seoContentBlueprint,
  );
  assert.deepEqual(
    (blueprint.body.payload as { routes: Array<{ route_id: string }> }).routes.map(
      (r) => r.route_id,
    ),
    ROUTES,
  );
  const content = read("04-structured-content.json");
  assert.equal(content.status, 201);
  assert.ok(content.seal && content.payload);
  assert.equal(content.payload.schema, WEBSITE_INTELLIGENCE_SCHEMAS.structuredContentPackage);
  // Bound fixtures are sealed at serve time; any contract ref must yield a valid seal.
  const ref = {
    artifact_type: "page_content_contract" as const,
    artifact_id: `page_content_contract:${"0".repeat(64)}`,
    payload_digest: "0".repeat(64),
  };
  assertIntelligenceArtifactIntegrity(
    sealIntelligenceArtifact({
      ...content.seal,
      input_refs: [ref],
      payload: { ...content.payload, page_content_contract_ref: ref },
    } as Parameters<typeof sealIntelligenceArtifact>[0]) as WebsiteIntelligenceArtifact,
  );
  assert.deepEqual(
    (content.payload.routes as Array<{ route_id: string }>).map((r) => r.route_id),
    ROUTES,
  );
});

void test("(a) five-route QAP local-proof reaches a built site and a release receipt with every gate running and no overlay", {
  timeout: 600_000,
}, async () => {
  const ws = workspace();
  try {
    await withSeoBot([], async (seoBot) => {
      const run = await runPipeline(pipelineEnv(ws, seoBot.url), firstRunArgs(ws));
      assertNothingLeftTheBoundary(ws, run);
      const receiptId = assertCompleted(run);
      assert.deepEqual(
        seoBot.requests.map((request) => `${request.method} ${request.path}`),
        [
          "GET /health",
          "GET /api/build-intelligence/preflight",
          `POST ${BLUEPRINT}`,
          `GET ${PROVIDER_ATTEMPTS}`,
          `POST ${CONTENT}`,
          `GET ${PROVIDER_ATTEMPTS}`,
        ],
        "one call per build-intelligence step, as recorded, each followed by a read of SEO-Bot's provider attempts",
      );
      assert.ok(
        seoBot.requests.filter((request) => request.path !== "/health").every((r) => r.authorized),
        "every build-intelligence call carries the machine bearer",
      );
      assertSeoBotSpendMeasured(ws, run);
      await assertReleased(ws, receiptId);
    });
  } finally {
    cleanup(ws);
  }
});

// The stage whose "Stage OK" triggers the kill, and the next slow stage the
// kill must land before (site-build runs the generated site's npm install and
// Astro build; rendered-site-validation drives a browser).
for (const [label, stage, notYet] of [
  ["(b) resume after a kill following the SEO-Bot leg", "redesign-content-authority", "site-build"],
  ["(c) resume after a kill following site-build", "site-build", "rendered-site-validation"],
] as const) {
  void test(`${label} completes without re-buying the blueprint or regenerating routes`, {
    timeout: 900_000,
  }, async () => {
    const ws = workspace();
    try {
      await withSeoBot([], async (seoBot) => {
        const env = pipelineEnv(ws, seoBot.url);
        const first = await runPipeline(env, firstRunArgs(ws), stage);
        assert.equal(first.killed, true, `the first run never passed ${stage}:\n${tail(first)}`);
        const checkpoints = join(ws.evidenceDir, "checkpoints");
        assert.ok(existsSync(join(checkpoints, `${stage}.json`)), `${stage} was checkpointed`);
        assert.ok(
          !existsSync(join(checkpoints, `${notYet}.json`)),
          `the kill landed after ${notYet}, not right after ${stage}`,
        );
        assert.equal(seoBot.count(BLUEPRINT), 1, "the killed run bought one blueprint");
        assert.equal(seoBot.count(CONTENT), 1, "the killed run generated the routes once");

        const resumed = await runPipeline(env, resumeArgs(ws));
        assertNothingLeftTheBoundary(ws, resumed);
        const receiptId = assertCompleted(resumed);
        assert.equal(seoBot.count(BLUEPRINT), 1, "resume re-bought the SEO blueprint");
        assert.equal(seoBot.count(CONTENT), 1, "resume regenerated accepted routes");
        await assertReleased(ws, receiptId);
      });
    } finally {
      cleanup(ws);
    }
  });
}

void test("(d) SEO-Bot returns a typed 422 CONTENT_REQUIREMENT_UNSATISFIED for one route", {
  timeout: 600_000,
}, async () => {
  const ws = workspace();
  const fault = recordedFault("structured-content-422");
  try {
    await withSeoBot([loadFault(join(FAULTS, "structured-content-422.json"))], async (seoBot) => {
      const run = await runPipeline(pipelineEnv(ws, seoBot.url), firstRunArgs(ws));
      assertNothingLeftTheBoundary(ws, run);
      assert.notEqual(run.code, 0, "a refused content package must fail the run");
      assert.doesNotMatch(run.output, /Receipt: \S+ \(/, "no release receipt after a refusal");
      assert.equal(seoBot.count(CONTENT), 1, "the refusal is not re-requested in-run");
      const failure = failureEvidence(ws);
      assertTypedSeoBotFailure(failure, {
        code: "SEO_BOT_CONTENT_REJECTED",
        seoBotCode: "CONTENT_REQUIREMENT_UNSATISFIED",
        runId: fault.body.run_id,
      });
      assert.ok(failure.includes("/revops"), "failure evidence names the refused route");
    });
  } finally {
    cleanup(ws);
  }
});

void test("(e) SEO-Bot returns a 502 once, then the client's next request succeeds", {
  timeout: 900_000,
}, async () => {
  const ws = workspace();
  try {
    await withSeoBot([loadFault(join(FAULTS, "structured-content-502.json"))], async (seoBot) => {
      // AUD2-F9: a single transient failure is retried once inside the run,
      // after a bounded backoff, so the build completes without a resume.
      const run = await runPipeline(pipelineEnv(ws, seoBot.url), firstRunArgs(ws));
      assertNothingLeftTheBoundary(ws, run);
      const receiptId = assertCompleted(run);
      assert.equal(seoBot.count(BLUEPRINT), 1, "the blueprint is bought once");
      assert.equal(seoBot.count(CONTENT), 2, "only the failed content request is repeated");
      await assertReleased(ws, receiptId);
    });
  } finally {
    cleanup(ws);
  }
});

void test("(f) a failing, unevidenced judge verdict under advisory enforcement does not stop the run", {
  timeout: 600_000,
}, async () => {
  const veto = join(FAULTS, "visual-qa-unevidenced-veto.deepseek.json");
  const description = (
    JSON.parse(readFileSync(veto, "utf-8")) as {
      response: {
        choices: Array<{ message: { content: { defects: Array<{ description: string }> } } }>;
      };
    }
  ).response.choices[0]?.message.content.defects[0]?.description as string;
  const ws = workspace([veto]);
  try {
    await withSeoBot([], async (seoBot) => {
      // Enforcement is left at its default: advisory during development
      // (campaign 8 D7, lane WB-4). No variable here switches it.
      const run = await runPipeline(pipelineEnv(ws, seoBot.url), firstRunArgs(ws));
      assertNothingLeftTheBoundary(ws, run);
      const judged = preloadEntries(ws).filter(
        (entry) => entry.fixture === "visual-qa-unevidenced-veto.deepseek.json",
      );
      assert.ok(judged.length > 0, "the judge ran against the local build before publish");
      const receiptId = assertCompleted(run);
      await assertReleased(ws, receiptId);
      // The verdict is reported, not dropped: a persisted judge report (in the
      // run evidence or the client's build assets) holds the judge's finding.
      const holding = [
        ...evidenceFiles(ws.evidenceDir),
        ...evidenceFiles(join(REPO, "build", "assets", CLIENT_ID)),
      ].filter((file) => readFileSync(file, "utf-8").includes(description));
      assert.ok(holding.length > 0, "the judge report with its finding is in the run evidence");
    });
  } finally {
    cleanup(ws);
  }
});

function evidenceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? evidenceFiles(join(dir, entry.name))
      : entry.name.endsWith(".json")
        ? [join(dir, entry.name)]
        : [],
  );
}

// ── Campaign 11 milestone M2: integrated local compiler-native factory execution ────────────
//
// The same five-route local-proof run, with compiler-native realization selected
// (--compile-request, D-13): DomainSpec -> SEO-Bot content -> presentation spec -> the pinned
// semantic compiler -> build -> every existing validation stage -> release receipt, with no
// paid call and no deploy. The compiler is not a Website-Bot dependency and its repository is
// private, so this case needs L9_SEMANTIC_COMPILER_ROOT: a checkout at
// config/semantic-compiler.json's sha with its .venv installed. Without it the case is skipped
// with that reason, never passed.

// Set by `make repo-c11-m2` (the Gate 5 pull-request path, D-23): there the witness must run, so
// a missing compiler is a failure, never a skip.
const M2_REQUIRED = process.env.C11_M2_REQUIRED === "1";

/**
 * What the passed witness realized. It is a clean-root run of the unchanged inputs, so the
 * reproducibility case compares it with one more run instead of making the same run again.
 */
let witnessed: CompilerPathRun | undefined;

void test("(m2) five-route QAP local-proof realized by the pinned semantic compiler reaches a release receipt carrying the realization evidence", {
  skip:
    COMPILER_ROOT || M2_REQUIRED
      ? false
      : "set L9_SEMANTIC_COMPILER_ROOT to a semantic-compiler checkout at config/semantic-compiler.json's sha, with .venv installed",
  timeout: 900_000,
}, async (t) => {
  assert.ok(
    COMPILER_ROOT,
    "C11_M2_REQUIRED: L9_SEMANTIC_COMPILER_ROOT must name the installed compiler",
  );
  const ws = workspace();
  try {
    await withSeoBot([], async (seoBot) => {
      const run = await runPipeline(pipelineEnv(ws, seoBot.url), firstRunArgs(ws));
      assertNothingLeftTheBoundary(ws, run);
      const receiptId = assertCompleted(run);
      await assertReleased(ws, receiptId);

      // The compiler, not the legacy assembler, realized the source (I01, I05).
      const checkpoints = join(ws.evidenceDir, "checkpoints");
      assert.ok(existsSync(join(checkpoints, "compiler-realization.json")));
      assert.ok(
        !existsSync(join(checkpoints, "site-assembler.json")),
        "the legacy assembler ran on the compiler path",
      );
      const pin = JSON.parse(
        readFileSync(join(REPO, "config", "semantic-compiler.json"), "utf-8"),
      ) as {
        sha: string;
      };
      const realization = JSON.parse(
        readFileSync(join(ws.evidenceDir, "realization-evidence.json"), "utf-8"),
      ) as RealizationEvidence;
      assert.equal(realization.compiler.sha, pin.sha, "the pinned compiler realized the site");
      assert.equal(realization.client_id, CLIENT_ID);
      assert.equal(realization.build_id, BUILD_ID);

      // D-23 Q3: the compile ran on a request built from this run's own evidence, never the
      // committed one. Each run-owned input is a file under the run's realization inputs, pinned
      // by the digest of its bytes, and holds what this run accepted.
      const runInput = (prefix: string) => {
        const input = realization.inputs.find((entry) => entry.ref.startsWith(prefix));
        assert.ok(input, `the run's request pins ${prefix}`);
        assert.ok(
          input.path.startsWith(`build/realization-inputs/${CLIENT_ID}/${BUILD_ID}/`),
          `${prefix} is the run's own file, not a committed one: ${input.path}`,
        );
        const bytes = readFileSync(join(REPO, input.path));
        assert.equal(input.digest, `sha256:${createHash("sha256").update(bytes).digest("hex")}`);
        return bytes.toString("utf-8");
      };
      const content = JSON.parse(runInput("seo-bot.structured-content-package/")) as {
        payload: { routes: unknown };
      };
      const served = JSON.parse(
        readFileSync(join(FIXTURES, "seo-bot", "04-structured-content.json"), "utf-8"),
      ) as { payload: { routes: unknown } };
      // The replay server re-seals the package over this run's PageContentContract; the routes
      // are SEO-Bot's recorded content, unchanged.
      assert.deepEqual(
        content.payload.routes,
        served.payload.routes,
        "the content SEO-Bot served this run",
      );
      const delivered = JSON.parse(runInput("website-bot.delivered-images/")) as {
        images: Array<{ placement: string; src: string }>;
      };
      assert.deepEqual(
        delivered.images.map((image) => [image.placement, image.src]),
        [["global:logo", "/images/locked-quantum-logo.jpg"]],
        "the run's approved logo, as the image plan named it",
      );
      assert.match(
        runInput("website-bot.domain-spec/").toString(),
        /^# Generated by scripts\/generate-semantic-spec\.ts from inputs\/quantum_ai_partners\/domain_spec\.normalized\.yaml/,
      );
      const committed = readFileSync(join(REPO, COMPILE_REQUEST));
      assert.equal(
        realization.request_template_digest,
        `sha256:${createHash("sha256").update(committed).digest("hex")}`,
        "the committed request is recorded as the template the run's request was built from",
      );
      assert.notEqual(realization.request_digest, realization.request_template_digest);
      assert.ok(
        existsSync(join(ws.outputDir, "public", "images", "locked-quantum-logo.jpg")),
        "the delivered logo is realized under public/images",
      );

      // The release receipt names that compiler run and correlates its output digest.
      const store = new FileEvidenceStore({
        clientId: CLIENT_ID,
        buildId: BUILD_ID,
        mode: "local-proof",
        rootDir: ws.evidenceDir,
      });
      await store.initialize();
      const receipt = (await store.readReleaseReceipt())?.value;
      assert.ok(
        receipt?.evidence.realization,
        "the release receipt carries the realization evidence",
      );
      assert.equal(receipt.correlation.realization_output_digest, realization.output_digest);
      const observed = observeCleanRootRun(ws, run, seoBot, "the witness");
      t.diagnostic(`witness: ${JSON.stringify(observed)}`);
      keepForReview(ws);
      witnessed = observed;
    });
  } finally {
    cleanup(ws);
  }
});

/**
 * C11_M2_KEEP_DIR: copy the witnessed run's built site (source and dist) and its evidence to that
 * directory before cleanup, for rendered review (Campaign 11 Phase 3 commercial analysis). The
 * copy is of a passed run only; it is never a fixture and never read back by a test.
 */
function keepForReview(ws: Workspace): void {
  const keep = process.env.C11_M2_KEEP_DIR;
  if (!keep) return;
  assert.ok(
    !resolve(keep).startsWith(`${REPO}/`),
    `C11_M2_KEEP_DIR must lie outside the repository: ${keep}`,
  );
  rmSync(keep, { recursive: true, force: true });
  cpSync(ws.outputDir, join(keep, "site"), { recursive: true });
  cpSync(ws.evidenceDir, join(keep, "evidence"), { recursive: true });
}

// WB-1 reactivation (Campaign 11, wb-c11-sce-gdr-02, Phase 2): the compiler-native factory path is
// reproducible and resumable. Two runs from clean output and evidence roots on unchanged inputs
// realize the same request, compiler output, source and dist, by digest; neither makes a paid call
// (every provider request is served from the recordings and none reaches a live provider; the ledger's
// figures are recorded-reply and authored fixture-05 costs, not charges). A run killed after the compiler stage resumes to a release
// receipt without re-requesting research or content and without recompiling. The digests are
// printed as test diagnostics so a passing run still carries its evidence.

interface CompilerPathRun {
  request_digest: string;
  output_digest: string;
  output_tree_digest: string;
  compiler_sha: string;
  source_digest: string;
  dist_digest: string;
  /** Website-Bot ledger total for the run: the provider-reported cost of recorded replies, never a live charge. */
  website_bot_recorded_usd: number;
  /** Provider requests served from the replay recordings, by host (none reached a live provider). */
  replayed_by_host: Record<string, number>;
  live_requests: number;
}

function compilerPathRun(ws: Workspace): CompilerPathRun {
  const realization = JSON.parse(
    readFileSync(join(ws.evidenceDir, "realization-evidence.json"), "utf-8"),
  ) as RealizationEvidence;
  const proof = JSON.parse(
    readFileSync(join(ws.outputDir, ".l9", "build-proof.json"), "utf-8"),
  ) as { sourceDigest: string; distDigest: string };
  const economics = JSON.parse(
    readFileSync(join(ws.evidenceDir, "build-economics.json"), "utf-8"),
  ) as BuildEconomics;
  assert.ok(economics.combined, "build-economics.json carries the combined view");
  const entries = preloadEntries(ws);
  const replayedByHost: Record<string, number> = {};
  for (const entry of entries.filter((e) => e.kind === "replayed"))
    replayedByHost[entry.host] = (replayedByHost[entry.host] ?? 0) + 1;
  return {
    request_digest: realization.request_digest,
    output_digest: realization.output_digest,
    output_tree_digest: realization.output_tree_digest,
    compiler_sha: realization.compiler.sha,
    source_digest: proof.sourceDigest,
    dist_digest: proof.distDigest,
    website_bot_recorded_usd: economics.combined.website_bot.spend_usd,
    replayed_by_host: Object.fromEntries(Object.entries(replayedByHost).sort()),
    live_requests: entries.filter((e) => e.kind !== "replayed").length,
  };
}

/** One uninterrupted run from clean roots: what it bought, what it spent and what it realized. */
function observeCleanRootRun(
  ws: Workspace,
  run: Run,
  seoBot: Awaited<ReturnType<typeof startQapSeoBotProxy>>,
  name: string,
): CompilerPathRun {
  assert.equal(seoBot.count(BLUEPRINT), 1, `${name} bought one blueprint`);
  assert.equal(seoBot.count(CONTENT), 1, `${name} generated the routes once`);
  assertSeoBotSpendMeasured(ws, run);
  const observed = compilerPathRun(ws);
  // No paid call: every DeepSeek, Gemini or other non-loopback request the preload saw was served
  // from the recordings; none was refused or unmatched, so none reached a live provider.
  assert.equal(observed.live_requests, 0, "a provider request left the replay boundary");
  return observed;
}

void test("(m2) reproducibility: two clean-root compiler-path runs of unchanged QAP inputs realize identical digests with no paid call", {
  skip:
    COMPILER_ROOT || M2_REQUIRED
      ? false
      : "set L9_SEMANTIC_COMPILER_ROOT to a semantic-compiler checkout at config/semantic-compiler.json's sha, with .venv installed",
  timeout: 1_800_000,
}, async (t) => {
  assert.ok(
    COMPILER_ROOT,
    "C11_M2_REQUIRED: L9_SEMANTIC_COMPILER_ROOT must name the installed compiler",
  );
  // The first run is the witness when it ran and passed in this process; otherwise both run here.
  const runs: CompilerPathRun[] = witnessed ? [witnessed] : [];
  while (runs.length < 2) {
    const attempt = runs.length + 1;
    const ws = workspace();
    try {
      await withSeoBot([], async (seoBot) => {
        const run = await runPipeline(pipelineEnv(ws, seoBot.url), firstRunArgs(ws));
        assertNothingLeftTheBoundary(ws, run);
        assertCompleted(run);
        const observed = observeCleanRootRun(ws, run, seoBot, `run ${attempt}`);
        t.diagnostic(`run ${attempt}: ${JSON.stringify(observed)}`);
        runs.push(observed);
      });
    } finally {
      cleanup(ws);
    }
  }
  const [first, second] = runs;
  assert.ok(first && second);
  assert.deepEqual(second, first, "unchanged inputs realize identical digests from clean roots");
});

void test("(m2) resume: a run killed after the compiler stage resumes to a release receipt without re-requesting content or recompiling", {
  skip:
    COMPILER_ROOT || M2_REQUIRED
      ? false
      : "set L9_SEMANTIC_COMPILER_ROOT to a semantic-compiler checkout at config/semantic-compiler.json's sha, with .venv installed",
  timeout: 1_800_000,
}, async (t) => {
  assert.ok(
    COMPILER_ROOT,
    "C11_M2_REQUIRED: L9_SEMANTIC_COMPILER_ROOT must name the installed compiler",
  );
  const ws = workspace();
  try {
    await withSeoBot([], async (seoBot) => {
      const env = pipelineEnv(ws, seoBot.url);
      const request = `--compile-request=${COMPILE_REQUEST}`;
      const first = await runPipeline(env, firstRunArgs(ws), "compiler-realization");
      assert.equal(
        first.killed,
        true,
        `the first run never passed the compiler stage:\n${tail(first)}`,
      );
      const checkpoints = join(ws.evidenceDir, "checkpoints");
      const compiled = join(checkpoints, "compiler-realization.json");
      assert.ok(existsSync(compiled), "the compiler stage was checkpointed");
      assert.ok(
        !existsSync(join(checkpoints, "site-build.json")),
        "the kill landed before site-build, right after the compiler stage",
      );
      const compiledBefore = readFileSync(compiled);
      const realizationBefore = readFileSync(join(ws.evidenceDir, "realization-evidence.json"));
      assert.equal(seoBot.count(BLUEPRINT), 1, "the killed run bought one blueprint");
      assert.equal(seoBot.count(CONTENT), 1, "the killed run generated the routes once");

      const resumed = await runPipeline(env, [...resumeArgs(ws), request]);
      assertNothingLeftTheBoundary(ws, resumed);
      const receiptId = assertCompleted(resumed);
      assert.equal(seoBot.count(BLUEPRINT), 1, "resume re-bought the SEO blueprint");
      assert.equal(seoBot.count(CONTENT), 1, "resume regenerated accepted routes");
      // The compiler stage was reused, not re-run: the frontier is the first stage after it, no
      // reuse was refused, the stage never started again, and its evidence is byte-identical.
      assert.match(
        resumed.output,
        /Resume frontier\s*\n(?:[ \t]+\w+: .*\n)*?[ \t]+stage: "site-build"/,
      );
      assert.doesNotMatch(resumed.output, /Resume refused for stage/);
      assert.doesNotMatch(
        resumed.output,
        /Stage start\s*\n(?:[ \t]+\w+: .*\n)*?[ \t]+stage: "compiler-realization"/,
        "the compiler stage executed again on resume",
      );
      assert.deepEqual(readFileSync(compiled), compiledBefore, "compiler checkpoint rewritten");
      assert.deepEqual(
        readFileSync(join(ws.evidenceDir, "realization-evidence.json")),
        realizationBefore,
        "realization evidence rewritten",
      );
      await assertReleased(ws, receiptId);
      t.diagnostic(`resumed: ${JSON.stringify(compilerPathRun(ws))}`);
    });
  } finally {
    cleanup(ws);
  }
});

/**
 * WB-CREATIVE-INTELLIGENCE-01: the recorded authoring reply (tests/fixtures/c11-authoring) as this
 * run's author returns it, with one typeface the committed request does not ship. This client
 * supplies no photograph and turned generation off, so the spec places no picture.
 */
function authoringFixtures(ws: Workspace): string {
  const recorded = JSON.parse(
    readFileSync(join(REPO, "tests/fixtures/c11-authoring/valid.response.json"), "utf-8"),
  ) as { choices: Array<{ message: { content: string | Record<string, unknown> } }> };
  const message = recorded.choices[0]?.message;
  assert.ok(message);
  const spec = JSON.parse(String(message.content));
  spec.spec_id = `${CLIENT_ID}.authored`;
  spec.visual_system.type.roles.display = "Archivo";
  message.content = spec;
  const fixtures = join(ws.work, "fixtures");
  cpSync(FIXTURES, fixtures, { recursive: true });
  writeFileSync(
    join(fixtures, "deepseek", "presentation-authoring.json"),
    JSON.stringify({ match: ["You are also the art director."], response: recorded }),
  );
  return fixtures;
}

void test("(m2) authoring: a run that authors its own presentation realizes and ships that one, and a killed run resumes without buying it again", {
  skip:
    COMPILER_ROOT || M2_REQUIRED
      ? false
      : "set L9_SEMANTIC_COMPILER_ROOT to a semantic-compiler checkout at config/semantic-compiler.json's sha, with .venv installed",
  timeout: 1_800_000,
}, async () => {
  assert.ok(
    COMPILER_ROOT,
    "C11_M2_REQUIRED: L9_SEMANTIC_COMPILER_ROOT must name the installed compiler",
  );
  const ws = workspace();
  ws.fixtures = authoringFixtures(ws);
  const authoringCalls = () =>
    preloadEntries(ws).filter((entry) => entry.fixture?.includes("presentation-authoring.json"))
      .length;
  try {
    await withSeoBot([], async (seoBot) => {
      const env = pipelineEnv(ws, seoBot.url);
      const first = await runPipeline(
        env,
        [...firstRunArgs(ws), "--author-presentation"],
        "compiler-realization",
      );
      assert.equal(first.killed, true, `the run never passed the compiler stage:\n${tail(first)}`);
      assert.equal(authoringCalls(), 1, "one authoring call");
      const record = readFileSync(join(ws.evidenceDir, "presentation-authoring.json"), "utf-8");
      const realizationBefore = readFileSync(
        join(ws.evidenceDir, "realization-evidence.json"),
        "utf-8",
      );
      const realization = JSON.parse(realizationBefore) as RealizationEvidence;
      const presentation = realization.inputs.find((entry) =>
        entry.ref.startsWith("website-bot.presentation-spec/"),
      );
      assert.equal(presentation?.ref, `website-bot.presentation-spec/${CLIENT_ID}.authored`);
      assert.equal(presentation?.digest, `sha256:${JSON.parse(record).envelope_sha256}`);

      // The resume names neither the flag nor the spec: the build's evidence says how it started.
      const resumed = await runPipeline(env, resumeArgs(ws));
      const receiptId = assertCompleted(resumed);
      assert.equal(authoringCalls(), 1, "the resume bought the presentation again");
      assert.equal(
        readFileSync(join(ws.evidenceDir, "presentation-authoring.json"), "utf-8"),
        record,
      );
      assert.equal(
        readFileSync(join(ws.evidenceDir, "realization-evidence.json"), "utf-8"),
        realizationBefore,
        "the resume realized the site again",
      );
      await assertReleased(ws, receiptId);

      const fonts = readdirSync(join(ws.outputDir, "public", "fonts")).sort();
      assert.ok(fonts.includes("archivo-latin-wght.woff2"), fonts.join(", "));
      assert.ok(fonts.includes("OFL-archivo.txt"));
      keepForReview(ws);
    });
  } finally {
    cleanup(ws);
  }
});
