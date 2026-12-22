// L9_META: layer=test_support, role=e2e_replay_qap_recorder, status=active, version=1.0.0
//
// Re-records the SEO-Bot responses of the five-route QAP replay
// (fixtures/replay-qap/seo-bot) by running the REAL Website-Bot pipeline
// against the REAL SEO-Bot build-intelligence routes, in one process, with no
// provider reached:
//
//   Website-Bot pipeline  -> scripts/run-pipeline.ts, local-proof, --redesign,
//                            inputs/quantum_ai_partners/domain_spec.normalized.yaml
//                            (child process, tests/e2e-replay/replay-preload.mjs)
//   SEO-Bot               -> registerBuildIntelligenceRoutes() from an SEO-Bot
//                            checkout (SEO_BOT_DIR), on a loopback Fastify app
//   SEO-Bot's DeepSeek    -> answered ONLY from the authored model replies in
//                            fixtures/replay-qap/record/model/*.json
//
// Every request Website-Bot sends and every response SEO-Bot returns is
// captured. The responses become the replay fixtures; the requests and SEO-Bot's
// own verdicts are written to fixtures/replay-qap/record/ so a reviewer can see
// what was asked and what SEO-Bot's current rules said about the content.
//
//   SEO_BOT_DIR=/path/to/SEO-Bot npx tsx scripts/quality/record-replay-qap.ts
//   npx @biomejs/biome format --write fixtures/replay-qap
//
// See fixtures/replay-qap/README.md for what the model replies may and may not
// contain. This script never edits them: if SEO-Bot refuses honest content, the
// refusal is the recording.

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
} from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  redactTokenShaped,
  tokenShapedValues,
} from "../../tests/e2e-replay/qap-fixture-hygiene.js";

const REPO = resolve(import.meta.dirname, "..", "..");
const FIXTURES = join(REPO, "fixtures", "replay-qap");
const MODEL_DIR = join(FIXTURES, "record", "model");
const SPEC = "inputs/quantum_ai_partners/domain_spec.normalized.yaml";
const CLIENT_ID = "quantumaipartners_com";
// The request qap-replay.test.ts realizes this recording with.
const COMPILE_REQUEST = "semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml";
export const QAP_BUILD_ID = "qap-replay";
const API_KEY = "replay-machine-key";
const PRELOAD = join(REPO, "tests", "e2e-replay", "replay-preload.mjs");

interface ModelReply {
  /** Blueprint calls: the prompt's `task`; content calls: the operation name. */
  task?: string;
  batch?: string[];
  operation?: "STRUCTURED_CONTENT_GENERATION" | "CONTENT_VALIDATION";
  route_id?: string;
  repair?: boolean;
  reply: unknown;
  name: string;
}

type Fault =
  | { kind: "provider-503"; route_id: string }
  | { kind: "repair-repeats-draft"; route_id: string };

interface Exchange {
  method: string;
  path: string;
  request: unknown;
  status: number;
  response: unknown;
}

function loadReplies(): ModelReply[] {
  return readdirSync(MODEL_DIR)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => ({ name, ...JSON.parse(readFileSync(join(MODEL_DIR, name), "utf-8")) }));
}

/** Which authored reply answers one SEO-Bot DeepSeek request; undefined = refused. */
function selectReply(
  replies: ModelReply[],
  body: { messages: Array<{ role: string; content: string }> },
): {
  reply?: ModelReply;
  key: Record<string, unknown>;
} {
  const user = body.messages.find((message) => message.role === "user")?.content ?? "";
  const head = user.split("\n\n---\n")[0] ?? "";
  let prompt: Record<string, unknown> = {};
  try {
    prompt = JSON.parse(head) as Record<string, unknown>;
  } catch {
    // Not a JSON prompt: only an operation-keyed reply can answer it.
  }
  if (typeof prompt.task === "string") {
    const batch = (prompt.current_batch as Array<{ route_id: string }> | undefined)?.map(
      (route) => route.route_id,
    );
    const key = { task: prompt.task, batch };
    const reply = replies.find(
      (candidate) =>
        candidate.task === prompt.task &&
        (batch === undefined || JSON.stringify(candidate.batch) === JSON.stringify(batch)),
    );
    return { reply, key };
  }
  const contractRoute = prompt.contract_route as { route_id?: string } | undefined;
  if (prompt.generated_route !== undefined) {
    // SEO-Bot's semantic content judge (content-validator.ts).
    const key = { operation: "CONTENT_VALIDATION", route_id: contractRoute?.route_id };
    const reply = replies.find(
      (candidate) =>
        candidate.operation === "CONTENT_VALIDATION" &&
        candidate.route_id === contractRoute?.route_id,
    );
    return { reply, key };
  }
  if (contractRoute?.route_id) {
    const repair = Boolean(prompt.repair_instructions);
    const key = {
      operation: "STRUCTURED_CONTENT_GENERATION",
      route_id: contractRoute.route_id,
      repair,
    };
    const reply = replies.find(
      (candidate) =>
        candidate.operation === "STRUCTURED_CONTENT_GENERATION" &&
        candidate.route_id === contractRoute.route_id &&
        Boolean(candidate.repair) === repair,
    );
    return { reply, key };
  }
  const key = { unrecognized_prompt_keys: Object.keys(prompt) };
  return { reply: undefined, key };
}

/** Build-intelligence endpoints the pipeline calls; the proxy forwards nothing else. */
const ENDPOINTS = [
  { method: "GET", path: "/health" },
  { method: "GET", path: "/api/build-intelligence/preflight" },
  { method: "POST", path: "/api/build-intelligence/seo-content-blueprint" },
  { method: "POST", path: "/api/build-intelligence/structured-content" },
] as const;

function recordedEndpoint(
  method: string | undefined,
  url: string | undefined,
): (typeof ENDPOINTS)[number] | undefined {
  return ENDPOINTS.find((endpoint) => endpoint.method === method && endpoint.path === url);
}

/** Only the headers SEO-Bot reads: the machine bearer and the body type. */
function forwardedHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof headers.authorization === "string") out.authorization = headers.authorization;
  if (typeof headers["content-type"] === "string") out["content-type"] = headers["content-type"];
  return out;
}

/** Only the headers Website-Bot reads back: the body type and SEO-Bot's run id. */
function returnedHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof headers["content-type"] === "string") out["content-type"] = headers["content-type"];
  const runId = headers["x-l9-seo-run-id"];
  if (typeof runId === "string") out["x-l9-seo-run-id"] = runId;
  return out;
}

/** Recorder scratch space under the git-ignored build/ directory, never a shared temp dir. */
function scratchRoot(): string {
  const root = join(REPO, "build", "qap-record");
  mkdirSync(root, { recursive: true });
  return root;
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function parseJson(raw: Buffer): unknown {
  if (raw.length === 0) return undefined;
  try {
    return JSON.parse(raw.toString("utf-8")) as unknown;
  } catch {
    return raw.toString("utf-8");
  }
}

async function main(): Promise<void> {
  const seoBotDir = process.env.SEO_BOT_DIR;
  if (!seoBotDir) throw new Error("SEO_BOT_DIR must name an SEO-Bot checkout with npm ci run");
  const seoBot = resolve(seoBotDir);

  // SEO-Bot validates its whole configuration at import. Every value below is
  // an inert placeholder for a service the build-intelligence routes do not
  // reach in this recording (no database, cache, DataForSEO or router call).
  // One inert value for every credential-shaped name; none is ever sent anywhere.
  const INERT = "replay-not-a-key";
  const placeholders: Readonly<Record<string, string>> = {
    DATABASE_URL: "postgres://127.0.0.1:9/replay",
    REDIS_URL: "redis://127.0.0.1:9",
    POSTHOG_API_URL: "http://127.0.0.1:9",
    POSTHOG_PERSONAL_API_KEY: INERT,
    DATAFORSEO_LOGIN: INERT,
    DATAFORSEO_PASSWORD: INERT,
    PAGESPEED_API_KEY: INERT,
    OPENROUTER_API_KEY: INERT,
    PERPLEXITY_API_KEY: INERT,
    DEEPSEEK_API_KEY: INERT,
    // The machine credential Website-Bot presents; SEO-Bot's preflight checks it.
    SEO_BOT_API_KEY: API_KEY,
    L9_MEMORY_MODE: "disabled",
    NODE_ENV: "test",
  };
  for (const [name, value] of Object.entries(placeholders)) process.env[name] = value;
  // SEO-Bot keeps its spend ledger and run evidence under <cwd>/.l9.
  const seoBotState = mkdtempSync(join(scratchRoot(), "seo-bot-"));
  process.chdir(seoBotState);

  const replies = loadReplies();
  const used = new Set<string>();
  const refused: Array<Record<string, unknown>> = [];
  let fault: Fault | undefined;
  const realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== "api.deepseek.com") {
      if (url.hostname === "127.0.0.1") return realFetch(input, init);
      throw new TypeError(`record: network access to ${url.hostname} is denied`);
    }
    const body = JSON.parse(String(init?.body)) as {
      model?: string;
      messages: Array<{ role: string; content: string }>;
    };
    let { reply, key } = selectReply(replies, body);
    const active = fault;
    const faulted =
      active !== undefined &&
      key.operation === "STRUCTURED_CONTENT_GENERATION" &&
      key.route_id === active.route_id;
    if (faulted && active.kind === "provider-503") {
      // The provider is unavailable for this route's generation call.
      return new Response(JSON.stringify({ error: { message: "Service Unavailable" } }), {
        status: 503,
        headers: { "content-type": "application/json" },
      });
    }
    if (faulted && active.kind === "repair-repeats-draft" && key.repair) {
      // The model's repair repeats its first draft, so the requirement it
      // missed stays missed and the route's one repair is spent.
      reply = replies.find(
        (candidate) =>
          candidate.operation === "STRUCTURED_CONTENT_GENERATION" &&
          candidate.route_id === active.route_id &&
          !candidate.repair,
      );
    }
    if (!reply) {
      refused.push({ ...key, user_prompt: body.messages.find((m) => m.role === "user")?.content });
      return new Response(JSON.stringify({ error: { message: "record: no authored reply" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
    used.add(reply.name);
    const content = JSON.stringify(reply.reply);
    return new Response(
      JSON.stringify({
        id: `qap-record-${reply.name}`,
        object: "chat.completion",
        // DeepSeek echoes the model it was asked for; models are configuration.
        model: body.model,
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
        usage: {
          prompt_tokens: Math.ceil(body.messages.map((m) => m.content).join("").length / 4),
          completion_tokens: Math.ceil(content.length / 4),
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const seoBotRequire = createRequire(join(seoBot, "package.json"));
  const Fastify = (await import(pathToFileURL(seoBotRequire.resolve("fastify")).href)).default;
  const evidenceStore = await import(
    pathToFileURL(join(seoBot, "src/build-intelligence/run-evidence-store.ts")).href
  );
  evidenceStore._setRunEvidenceStateRootForTests(join(seoBotState, "run-evidence"));
  const { registerBuildIntelligenceRoutes } = await import(
    pathToFileURL(join(seoBot, "src/api/build-intelligence.ts")).href
  );
  const app = Fastify({ logger: false });
  app.get("/health", async () => ({ status: "ok", service: "seo-bot" }));
  await registerBuildIntelligenceRoutes(app);
  const seoBotUrl = await app.listen({ host: "127.0.0.1", port: 0 });
  const upstream = new URL(seoBotUrl);

  const exchanges: Exchange[] = [];
  const proxy = createServer((request, response) => {
    void (async () => {
      const raw = await readBody(request);
      const target = recordedEndpoint(request.method, request.url);
      if (!target) {
        response.writeHead(404, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "record proxy: not a build-intelligence endpoint" }));
        return;
      }
      const answer = await new Promise<IncomingMessage>((resolveAnswer, reject) => {
        const forward = httpRequest(
          {
            host: upstream.hostname,
            port: upstream.port,
            method: target.method,
            path: target.path,
            headers: forwardedHeaders(request.headers),
          },
          resolveAnswer,
        );
        forward.on("error", reject);
        forward.end(raw);
      });
      const answerBody = await readBody(answer);
      exchanges.push({
        method: target.method,
        path: target.path,
        request: parseJson(raw),
        status: answer.statusCode ?? 0,
        response: parseJson(answerBody),
      });
      response.writeHead(answer.statusCode ?? 502, returnedHeaders(answer.headers));
      response.end(answerBody);
    })().catch((error: unknown) => {
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: `record proxy: ${String(error)}` }));
    });
  });
  await new Promise<void>((resolveListen) => proxy.listen(0, "127.0.0.1", resolveListen));
  const proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;

  const work = mkdtempSync(join(scratchRoot(), "run-"));
  rmSync(join(REPO, "build", "assets", CLIENT_ID), { recursive: true, force: true });
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
    L9_SEMANTIC_COMPILER_ROOT: process.env.L9_SEMANTIC_COMPILER_ROOT,
    REPLAY_FIXTURES_DIR: FIXTURES,
    REPLAY_LOG: join(work, "replay.jsonl"),
    SEO_BOT_URL: proxyUrl,
    SEO_BOT_API_KEY: API_KEY,
    DEEPSEEK_API_KEY: "replay-not-a-key",
    GEMINI_API_KEY: "replay-not-a-key",
    L9_MEMORY_MODE: "disabled",
    INFISICAL_CLIENT_ID: "",
    INFISICAL_CLIENT_SECRET: "",
    INFISICAL_PROJECT_ID: "",
    NODE_ENV: "test",
  };
  for (const name of [
    "HTTPS_PROXY",
    "https_proxy",
    "NO_PROXY",
    "no_proxy",
    "NODE_EXTRA_CA_CERTS",
  ]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const code = await new Promise<number | null>((resolveRun, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "--import",
        PRELOAD,
        "scripts/run-pipeline.ts",
        "--mode=local-proof",
        "--redesign",
        `--spec=${SPEC}`,
        `--compile-request=${COMPILE_REQUEST}`,
        `--build-id=${QAP_BUILD_ID}`,
        `--evidence-dir=${join(work, "evidence")}`,
        `--output-dir=${join(work, "site")}`,
      ],
      { cwd: REPO, env, stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf-8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf-8");
    });
    child.on("error", reject);
    child.on("close", (exit) => {
      writeFileSync(join(work, "pipeline.log"), output, "utf-8");
      resolveRun(exit);
    });
  });
  // Fault recordings: SEO-Bot's own failure responses for the same request,
  // under one provider or model fault on route 3 of 5 (/revops). Served by
  // the replay test in place of the recording (qap-seo-bot-proxy.ts).
  const contentExchange = exchanges.find(
    (exchange) =>
      exchange.path === "/api/build-intelligence/structured-content" && exchange.status === 201,
  );
  const faults: Record<string, unknown> = {};
  if (contentExchange) {
    for (const [name, planned] of [
      ["structured-content-502", { kind: "provider-503", route_id: "/revops" }],
      ["structured-content-422", { kind: "repair-repeats-draft", route_id: "/revops" }],
    ] as const) {
      fault = planned;
      const answer = await fetch(`${seoBotUrl}/api/build-intelligence/structured-content`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${API_KEY}` },
        body: JSON.stringify(contentExchange.request),
      });
      fault = undefined;
      const fixture = {
        method: "POST",
        path: "/api/build-intelligence/structured-content",
        status: answer.status,
        fault: planned,
        body: (await answer.json()) as unknown,
      };
      faults[name] = answer.status;
      mkdirSync(join(FIXTURES, "faults"), { recursive: true });
      writeCleanFixture(join(FIXTURES, "faults", `${name}.json`), fixture);
    }
  }
  proxy.closeAllConnections();
  proxy.close();
  await app.close();
  globalThis.fetch = realFetch;

  writeRecording(exchanges);
  const verdicts = exchanges.map((exchange) => ({
    method: exchange.method,
    path: exchange.path,
    status: exchange.status,
    ...(exchange.status >= 400 ? { response: exchange.response } : {}),
  }));
  const unused = replies.map((reply) => reply.name).filter((name) => !used.has(name));
  const record = join(FIXTURES, "record");
  writeCleanFixture(join(record, "recording.json"), {
    pipeline_exit: code,
    seo_bot: verdicts,
    faults,
    unused_model_replies: unused,
    refused_model_requests: refused.map(({ user_prompt: _, ...key }) => key),
  });
  mkdirSync(join(record, "requests"), { recursive: true });
  for (const exchange of exchanges) {
    if (exchange.method !== "POST") continue;
    const name = exchange.path.split("/").pop() as string;
    // A record of what Website-Bot asked, not served: token-shaped values
    // (spec fact keys such as "stage_3_activate_revops") become REDACTED.
    writeCleanFixture(
      join(record, "requests", `${name}.json`),
      redactTokenShaped(exchange.request),
    );
  }
  if (refused.length > 0) {
    writeFileSync(join(work, "refused-model-requests.json"), JSON.stringify(refused, null, 2));
  }
  console.log(
    JSON.stringify(
      {
        pipeline_exit: code,
        faults,
        work,
        seo_bot: verdicts.map((v) => `${v.method} ${v.path} ${v.status}`),
        unused,
        refused: refused.length,
      },
      null,
      2,
    ),
  );
  rmSync(seoBotState, { recursive: true, force: true });
}

/** Captured SEO-Bot responses -> replay fixtures (seo-bot-replay-server.ts format). */
function writeRecording(exchanges: Exchange[]): void {
  const out = join(FIXTURES, "seo-bot");
  const seen = new Set<string>();
  let index = 0;
  for (const exchange of exchanges) {
    const id = `${exchange.method} ${exchange.path}`;
    if (seen.has(id) || exchange.status >= 400) continue;
    seen.add(id);
    index += 1;
    const name = `${String(index).padStart(2, "0")}-${exchange.path.split("/").pop()}.json`;
    let fixture: unknown = {
      method: exchange.method,
      path: exchange.path,
      status: exchange.status,
      body: exchange.response,
    };
    if (exchange.path === "/api/build-intelligence/structured-content") {
      // The response is sealed over the PageContentContract Website-Bot
      // computes in-run; the replay server re-seals at serve time over the
      // contract it actually receives, exactly as SEO-Bot does.
      const sealed = exchange.response as {
        artifact_type: string;
        client_id: string;
        build_id: string;
        producer: { repo: string; version: string };
        produced_at: string;
        payload: Record<string, unknown>;
      };
      const { page_content_contract_ref: _bound, ...payload } = sealed.payload;
      fixture = {
        method: exchange.method,
        path: exchange.path,
        status: exchange.status,
        bind: "page_content_contract",
        seal: {
          artifact_type: sealed.artifact_type,
          client_id: sealed.client_id,
          build_id: sealed.build_id,
          producer: sealed.producer,
          produced_at: sealed.produced_at,
        },
        payload,
      };
    }
    writeCleanFixture(join(out, name), fixture);
  }
}

/**
 * Write a committed fixture, refusing one that holds a token-shaped value. A
 * served recording is SEO-Bot's own output and is never rewritten to pass, so
 * a hit here means the recording itself must change, not the scanner.
 */
function writeCleanFixture(path: string, fixture: unknown): void {
  const hits = tokenShapedValues(fixture);
  if (hits.length > 0) {
    throw new Error(
      `refusing to write ${path}: token-shaped value at ${hits.map((hit) => hit.path).join(", ")}`,
    );
  }
  writeFileSync(path, `${JSON.stringify(fixture, null, 2)}\n`, "utf-8");
}

await main();
