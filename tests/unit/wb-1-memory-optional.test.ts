// L9_META: layer=test, role=memory_optional_build_path_contract, status=active, version=1.0.0
//
// Campaign 8 WB-1 (RC6) scope item 5, operator decision Q2: memory is
// optional for the build path. With no memory token and no memory service an
// LLM call succeeds and the outcome records memory as unavailable; with
// L9_MEMORY_MODE=required it fails with a typed error naming memory, not
// "fetch failed".

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { afterEach, beforeEach } from "node:test";
import type { WebsiteFactoryHandoffV3 } from "@quantum-l9/bot-interop";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { PipelineRunner, type Stage } from "../../src/pipeline/PipelineRunner.js";
import { createWebsiteFactoryLLM, type LlmTransport } from "../../src/services/llm.js";
import {
  memoryOutcome,
  recordWebsiteRelease,
  resetGovernedMemory,
} from "../../src/services/memory.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

// This file's pipeline runs (two of them concurrently) must not share the
// repository build DB with other test processes running in parallel.
process.env.BUILD_DB_PATH ??= join(mkdtempSync(join(tmpdir(), "wb-1-memory-db-")), "build.db");

const MEMORY_KEYS = [
  "L9_MEMORY_MODE",
  "L9_MEMORY_TOKEN",
  "L9_MEMORY_URL",
  "GRAPHITI_MCP_TOKEN",
  "GRAPHITI_MCP_URL",
  "HOME",
] as const;
let saved: Partial<Record<(typeof MEMORY_KEYS)[number], string | undefined>> = {};

beforeEach(() => {
  saved = Object.fromEntries(MEMORY_KEYS.map((key) => [key, process.env[key]]));
  for (const key of MEMORY_KEYS) delete process.env[key];
  // No ~/.cursor/graphiti.env overlay can supply a token in these tests.
  process.env.HOME = "/nonexistent-wb-1-home";
  resetGovernedMemory();
});

afterEach(async () => {
  for (const server of downServices.splice(0))
    await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const key of MEMORY_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  resetGovernedMemory();
});

/**
 * A memory service that is down: it accepts each connection and resets it.
 * Listening for the whole test (rather than a closed port) so no other
 * process can take the port in between.
 */
const downServices: Server[] = [];
async function downMemoryUrl(): Promise<string> {
  const server = createServer((socket) => socket.destroy());
  downServices.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

/** A DeepSeek stand-in that always answers; no network, no spend. */
function deepseek(): { calls: number; transport: LlmTransport } {
  const state = {
    calls: 0,
    transport: (async () => {
      state.calls += 1;
      return new Response(
        JSON.stringify({
          id: "req-1",
          model: "deepseek-flash",
          choices: [{ finish_reason: "stop", message: { role: "assistant", content: "copy" } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, prompt_cache_miss_tokens: 10 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as LlmTransport,
  };
  return state;
}

function llm(transport: LlmTransport) {
  return createWebsiteFactoryLLM("ci-test-client", {
    env: { DEEPSEEK_API_KEY: "ds-key" } as NodeJS.ProcessEnv,
    transport,
  });
}

const RELEASE = {
  client: { id: "ci-test-client", domain: "ci-test.example.com" },
  proof: { receipt_id: "receipt-1", source_digest: "a", dist_digest: "b" },
  site: {
    repository: { full_name: "o/r", branch: "main", commit_sha: "c" },
    deployment: { deployment_url: "https://x.example" },
  },
} as unknown as WebsiteFactoryHandoffV3;

void test("WB-1: with no memory token and no service, an LLM call succeeds and memory is recorded unconfigured", async () => {
  const provider = deepseek();
  assert.equal(await llm(provider.transport).generateContent("write a hero"), "copy");
  assert.equal(provider.calls, 1);
  const outcome = memoryOutcome();
  assert.equal(outcome.mode, "optional", "optional is the default (Q2)");
  assert.equal(outcome.state, "unconfigured");
});

void test("WB-1: with a token but the memory service down, the LLM call succeeds and memory is recorded unavailable", async () => {
  process.env.L9_MEMORY_TOKEN = "memory-token";
  process.env.L9_MEMORY_URL = await downMemoryUrl();
  const provider = deepseek();
  assert.equal(await llm(provider.transport).generateContent("write a hero"), "copy");
  const outcome = memoryOutcome();
  assert.equal(outcome.state, "unavailable");
  assert.equal(outcome.operations[0]?.operation, "hydrate");
  assert.equal(outcome.operations[0]?.ok, false);
  assert.equal(outcome.endpoint, process.env.L9_MEMORY_URL);
});

void test("WB-1: the handoff's release write does not fail when memory is down", async () => {
  process.env.L9_MEMORY_TOKEN = "memory-token";
  process.env.L9_MEMORY_URL = await downMemoryUrl();
  assert.equal(await recordWebsiteRelease(RELEASE, [{ path: "/", title: "Home" }]), undefined);
  assert.equal(memoryOutcome().state, "unavailable");
});

void test("WB-1: L9_MEMORY_MODE=required without a token fails with a typed memory error", async () => {
  process.env.L9_MEMORY_MODE = "required";
  const provider = deepseek();
  await assert.rejects(
    llm(provider.transport).generateContent("write a hero"),
    (error: unknown) =>
      error instanceof BuildError &&
      error.code === "MEMORY_UNAVAILABLE" &&
      /Governed memory is required/.test(error.message) &&
      /L9_MEMORY_TOKEN/.test(error.message),
  );
  assert.equal(provider.calls, 0, "nothing was dispatched");
});

void test("WB-1: L9_MEMORY_MODE=required with the service down names memory, not just 'fetch failed'", async () => {
  process.env.L9_MEMORY_MODE = "required";
  process.env.L9_MEMORY_TOKEN = "memory-token";
  process.env.L9_MEMORY_URL = await downMemoryUrl();
  const provider = deepseek();
  await assert.rejects(
    llm(provider.transport).generateContent("write a hero"),
    (error: unknown) =>
      error instanceof BuildError &&
      error.code === "MEMORY_UNAVAILABLE" &&
      error.message.includes(`Governed memory hydrate at ${process.env.L9_MEMORY_URL}`) &&
      /L9_MEMORY_MODE=required/.test(error.message),
  );
  assert.equal(provider.calls, 0);
});

void test("WB-1: the pipeline writes the memory outcome into the build's evidence", async () => {
  const ctx = fixtureContext();
  const provider = deepseek();
  ctx.llm = llm(provider.transport);
  const content: Stage = {
    name: "content-generation",
    version: "1.0.0",
    async run(stageCtx) {
      await stageCtx.llm.generateContent("write a hero");
    },
  };
  try {
    await new PipelineRunner().register(content).run(ctx);
    const recorded = JSON.parse(
      readFileSync(join(ctx.evidenceStore.rootDir, "memory-outcome.json"), "utf-8"),
    ) as { state: string; mode: string; buildId: string };
    assert.equal(recorded.state, "unconfigured");
    assert.equal(recorded.mode, "optional");
    assert.equal(recorded.buildId, ctx.buildId);
  } finally {
    cleanupContext(ctx);
  }
});

void test("WB-1: each build records only its own memory outcome, also when builds share a process", async () => {
  process.env.L9_MEMORY_TOKEN = "memory-token";
  process.env.L9_MEMORY_URL = await downMemoryUrl();
  const first = fixtureContext();
  const second = fixtureContext();
  const stageFor = (calls: number): Stage => ({
    name: "content-generation",
    version: "1.0.0",
    async run(stageCtx) {
      for (let call = 0; call < calls; call += 1)
        await stageCtx.llm.generateContent("write a hero");
    },
  });
  try {
    first.llm = llm(deepseek().transport);
    second.llm = llm(deepseek().transport);
    // Concurrent builds in one process: two operations in one, one in the other.
    await Promise.all([
      new PipelineRunner().register(stageFor(2)).run(first),
      new PipelineRunner().register(stageFor(1)).run(second),
    ]);
    const read = (ctx: typeof first) =>
      JSON.parse(readFileSync(join(ctx.evidenceStore.rootDir, "memory-outcome.json"), "utf-8")) as {
        buildId: string;
        state: string;
        operations: unknown[];
      };
    assert.equal(read(first).operations.length, 2);
    assert.equal(read(second).operations.length, 1);
    assert.equal(read(second).buildId, second.buildId);
    assert.equal(read(second).state, "unavailable");
  } finally {
    cleanupContext(first);
    cleanupContext(second);
  }
});

void test("WB-1: a missing required credential is recorded in the build's memory outcome", async () => {
  process.env.L9_MEMORY_MODE = "required";
  const ctx = fixtureContext();
  ctx.llm = llm(deepseek().transport);
  const content: Stage = {
    name: "content-generation",
    version: "1.0.0",
    async run(stageCtx) {
      await stageCtx.llm.generateContent("write a hero");
    },
  };
  try {
    await assert.rejects(
      new PipelineRunner().register(content).run(ctx),
      (error: unknown) => error instanceof BuildError && error.code === "MEMORY_UNAVAILABLE",
    );
    const recorded = JSON.parse(
      readFileSync(join(ctx.evidenceStore.rootDir, "memory-outcome.json"), "utf-8"),
    ) as { state: string; mode: string; operations: Array<{ operation: string; ok: boolean }> };
    assert.equal(recorded.mode, "required");
    assert.equal(recorded.state, "unconfigured", "not 'unused': memory is what blocked the build");
    assert.deepEqual(
      recorded.operations.map((operation) => [operation.operation, operation.ok]),
      [["resolve-credentials", false]],
    );
  } finally {
    cleanupContext(ctx);
  }
});
