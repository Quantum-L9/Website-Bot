// L9_META: layer=test, role=llm_profile_config_contract, status=active, version=1.0.0
//
// Models are configuration (ADR-0020, campaign 8 WB-5a): callers name a task profile,
// llm-profiles.json maps it to a model and parameters, and an LLM_PROFILES_FILE overlay
// changes the model sent with no code change. Every test drives a capturing transport:
// no network, no paid calls.

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  createWebsiteFactoryLLM,
  DEEPSEEK_DEFAULT_MODEL,
  DEEPSEEK_DEFAULT_VISION_MODEL,
  type LlmTransport,
  TASK_PROFILES,
  TaskComplexity,
  TaskType,
} from "../../src/services/llm.js";

process.env.L9_MEMORY_MODE ??= "disabled";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

interface Captured {
  url: string;
  body: Record<string, unknown>;
}

function harness() {
  const calls: Captured[] = [];
  const transport: LlmTransport = async (url, init) => {
    calls.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return new Response(
      JSON.stringify({
        id: "req",
        choices: [{ finish_reason: "stop", message: { content: "ok" } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  return { calls, transport };
}

function overlay(doc: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "llm-profiles-"));
  const path = join(dir, "profiles.json");
  writeFileSync(path, typeof doc === "string" ? doc : JSON.stringify(doc));
  return path;
}

function env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { DEEPSEEK_API_KEY: "ds-key", ...extra } as NodeJS.ProcessEnv;
}

const isLlmFailure = (pattern: RegExp) => (error: unknown) =>
  error instanceof BuildError && error.code === "LLM_CALL_FAILED" && pattern.test(error.message);

function shot(): string {
  const path = join(mkdtempSync(join(tmpdir(), "vqa-")), "home.png");
  writeFileSync(path, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  return path;
}

void test("P1 shipped defaults reproduce the pre-port behaviour", async () => {
  const shipped = JSON.parse(
    readFileSync(join(REPO_ROOT, "src/services/llm-profiles.json"), "utf8"),
  ) as { defaults: { model: string; vision_model: string; parameters: unknown } };
  assert.equal(DEEPSEEK_DEFAULT_MODEL, shipped.defaults.model);
  assert.equal(DEEPSEEK_DEFAULT_VISION_MODEL, shipped.defaults.vision_model);
  // The values that were hard-coded before the port.
  assert.equal(DEEPSEEK_DEFAULT_MODEL, "deepseek-v4-pro");
  assert.equal(DEEPSEEK_DEFAULT_VISION_MODEL, "deepseek-flash");

  const h = harness();
  const llm = createWebsiteFactoryLLM("c", { env: env(), transport: h.transport });
  await llm.generateContent("a");
  await llm.designReasoning("b");
  await llm.validateLayout([shot()], "Page: /");
  assert.equal(h.calls.length, 3);
  assert.equal(h.calls[0].body.model, "deepseek-v4-pro");
  assert.equal(h.calls[0].body.temperature, undefined);
  assert.equal(h.calls[0].body.top_p, undefined);
  assert.equal(h.calls[1].body.reasoning_effort, "low");
  assert.equal(h.calls[2].body.model, "deepseek-flash");
});

void test("P2 every non-search task type is a configured profile", () => {
  for (const type of Object.values(TaskType)) {
    const searchGrounded = [
      TaskType.COMPETITOR_RESEARCH,
      TaskType.CITATION_CHECK,
      TaskType.FACT_VERIFICATION,
      TaskType.MARKET_RESEARCH,
      TaskType.LINK_PROSPECTING,
    ] as string[];
    assert.equal(TASK_PROFILES.includes(type), !searchGrounded.includes(type), type);
  }
});

void test("P3 changing one profile's model in config changes the model sent, with no code change", async () => {
  const path = overlay({ profiles: { content_generation: { model: "deepseek-flash" } } });
  const h = harness();
  const llm = createWebsiteFactoryLLM("c", {
    env: env({ LLM_PROFILES_FILE: path }),
    transport: h.transport,
  });
  await llm.generateContent("a");
  await llm.generateSchema("b");
  assert.equal(h.calls.length, 2, "exactly one request per call");
  assert.equal(h.calls[0].body.model, "deepseek-flash");
  assert.equal(h.calls[1].body.model, "deepseek-v4-pro", "other profiles keep the default");
  const usage = llm.flushUsage();
  assert.equal(usage[0].model, "deepseek-flash");
});

void test("P4 the overlay can change defaults; a profile's own model beats DEEPSEEK_MODEL", async () => {
  const path = overlay({
    defaults: { model: "deepseek-flash" },
    profiles: { code_generation: { model: "deepseek-v4-pro" } },
  });
  const h = harness();
  const llm = createWebsiteFactoryLLM("c", {
    env: env({ LLM_PROFILES_FILE: path }),
    transport: h.transport,
  });
  await llm.generateContent("a");
  await llm.generateSchema("b");
  assert.equal(h.calls[0].body.model, "deepseek-flash");
  assert.equal(h.calls[1].body.model, "deepseek-v4-pro");

  const withEnv = harness();
  const llm2 = createWebsiteFactoryLLM("c", {
    env: env({ LLM_PROFILES_FILE: path, DEEPSEEK_MODEL: "deepseek-flash" }),
    transport: withEnv.transport,
  });
  await llm2.generateSchema("b");
  assert.equal(withEnv.calls[0].body.model, "deepseek-v4-pro");
});

void test("P5 a model with no configured pricing is refused before any request", async () => {
  const cases: Array<[string, Record<string, string>]> = [
    ["profile", { LLM_PROFILES_FILE: overlay({ profiles: { scoring: { model: "deepseek-x" } } }) }],
    ["vision", { LLM_PROFILES_FILE: overlay({ defaults: { vision_model: "deepseek-x" } }) }],
    ["env", { DEEPSEEK_MODEL: "deepseek-x" }],
  ];
  for (const [label, extra] of cases) {
    const h = harness();
    const llm = createWebsiteFactoryLLM("c", { env: env(extra), transport: h.transport });
    await assert.rejects(() => llm.generateContent("a"), isLlmFailure(/no verified pricing/));
    assert.equal(h.calls.length, 0, label);
  }
});

void test("P6 a configured price admits a new model id", async () => {
  const path = overlay({
    pricing: {
      "deepseek-next": {
        cache_hit_per_mtok: 0.01,
        cache_miss_per_mtok: 0.5,
        output_per_mtok: 2,
        vision: false,
      },
    },
    profiles: { content_generation: { model: "deepseek-next" } },
  });
  const h = harness();
  const llm = createWebsiteFactoryLLM("c", {
    env: env({ LLM_PROFILES_FILE: path }),
    transport: h.transport,
  });
  await llm.generateContent("a");
  assert.equal(h.calls[0].body.model, "deepseek-next");
  const [usage] = llm.flushUsage();
  assert.ok(Math.abs(usage.costUsd - (10 * 0.5 + 5 * 2) / 1e6) < 1e-15);
});

void test("P7 an invalid overlay fails closed before any request", async () => {
  const bad: Array<[string, string]> = [
    ["unreadable", join(tmpdir(), "llm-profiles-missing", "nope.json")],
    ["not json", overlay("{not json")],
    ["unknown profile", overlay({ profiles: { competitor_research: {} } })],
    ["unknown field", overlay({ profiles: { scoring: { router: "x" } } })],
    ["second provider", overlay({ provider: "openai" })],
    ["bad temperature", overlay({ profiles: { scoring: { parameters: { temperature: 3 } } } })],
    ["bad top_p", overlay({ profiles: { scoring: { parameters: { top_p: 0 } } } })],
    ["bad effort", overlay({ defaults: { parameters: { reasoning_effort: "turbo" } } })],
    ["unknown parameter", overlay({ defaults: { parameters: { seed: 1 } } })],
    ["incomplete price", overlay({ pricing: { "deepseek-y": { vision: false } } })],
  ];
  for (const [label, path] of bad) {
    const h = harness();
    const llm = createWebsiteFactoryLLM("c", {
      env: env({ LLM_PROFILES_FILE: path }),
      transport: h.transport,
    });
    await assert.rejects(() => llm.generateContent("a"), isLlmFailure(/LLM profile config/), label);
    assert.equal(h.calls.length, 0, label);
  }
});

void test("P8 profile parameters: sampling only without thinking, effort only with thinking", async () => {
  const path = overlay({
    profiles: {
      content_generation: { parameters: { temperature: 0.2, top_p: 0.9 } },
      strategic_reasoning: { parameters: { temperature: 0.2, reasoning_effort: "high" } },
    },
  });
  const h = harness();
  const llm = createWebsiteFactoryLLM("c", {
    env: env({ LLM_PROFILES_FILE: path }),
    transport: h.transport,
  });
  await llm.generateContent("a");
  await llm.strategize(
    {
      type: TaskType.STRATEGIC_REASONING,
      complexity: TaskComplexity.HIGH,
      requiresReasoning: true,
    },
    "s",
    "u",
  );
  assert.equal(h.calls[0].body.temperature, 0.2);
  assert.equal(h.calls[0].body.top_p, 0.9);
  assert.equal(h.calls[0].body.reasoning_effort, undefined);
  assert.deepEqual(h.calls[1].body.thinking, { type: "enabled" });
  assert.equal(h.calls[1].body.reasoning_effort, "high");
  assert.equal(h.calls[1].body.temperature, undefined);
});

void test("P9 no source file outside the profile config names a DeepSeek model id", () => {
  const offenders: string[] = [];
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
  for (const top of ["src", "scripts"]) {
    for (const file of walk(join(REPO_ROOT, top))) {
      if (!/\.(ts|tsx|js|mjs)$/.test(file)) continue;
      const rel = relative(REPO_ROOT, file).replaceAll("\\", "/");
      if (rel === "scripts/validate-llm-wiring.mjs") continue;
      if (/["'`]deepseek-[A-Za-z0-9._-]+["'`]/.test(readFileSync(file, "utf8")))
        offenders.push(rel);
    }
  }
  assert.deepEqual(offenders, []);
});
