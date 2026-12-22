// L9_META: layer=test, role=seo_bot_transient_retry, status=active, version=1.1.0
//
// Issue #387 AUD2-F9: one 429, 502, 503 or 504 from SEO-Bot used to end the
// run (classified retryable, raised with recoverable=false). The client now
// sends the call once more after a bounded backoff; a second failure is final
// and records that it was retried. Content, budget, auth and other refusals,
// an unreachable host and a 500 are never retried.
//
// A timeout is never retried either (WB-SB-CONVERGENCE-01 F8): SEO-Bot gave no
// answer, so the paid leg may still be running or already charged, and a
// second request could buy it twice. It fails at once with SEO_BOT_TIMEOUT.

import assert from "node:assert/strict";
import test from "node:test";
import {
  SEO_BOT_RETRY_AFTER_CAP_MS,
  SEO_BOT_RETRY_BACKOFF_MS,
  SEO_BOT_RUN_ID_HEADER,
  SeoBotIntelligenceError,
  SeoBuildIntelligenceHttpClient,
} from "../../src/intelligence/SeoBuildIntelligenceHttpClient.js";
import {
  BUILD_ID,
  CLIENT_ID,
  makeLandscape,
  makeSeoBlueprint,
  makeSeoRoute,
} from "./redesign-fixtures.js";

process.env.L9_MEMORY_MODE ??= "disabled";

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const blueprint = () => makeSeoBlueprint(makeLandscape(), [makeSeoRoute("/", "/")]);

/**
 * A client whose SEO-Bot answers `answers[n]` to its n-th POST (the last one
 * repeats), counting POSTs and recording every backoff it waits.
 */
function client(answers: Array<() => Response | Promise<Response>>) {
  let posts = 0;
  const waits: number[] = [];
  const fake = async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.method !== "POST") throw new Error("unexpected GET");
    posts += 1;
    const answer = answers[Math.min(posts, answers.length) - 1];
    if (!answer) throw new Error("no answer");
    return answer();
  };
  const port = new SeoBuildIntelligenceHttpClient(
    "https://seo-bot.example",
    "machine-key-123",
    fake as typeof fetch,
    fake as typeof fetch,
    async (ms) => {
      waits.push(ms);
    },
  );
  // No spend ledger is open for this client and build: the plain call path.
  const call = () =>
    port.createSEOContentBlueprint({
      // The fixture blueprint's own client and build: the client refuses an
      // artifact issued for another one.
      client_id: CLIENT_ID,
      build_id: BUILD_ID,
      routes: [],
      business_facts: [],
    } as never);
  return { call, posts: () => posts, waits };
}

const timeout = () => {
  const error = new Error("The operation was aborted due to timeout");
  error.name = "TimeoutError";
  throw error;
};

for (const status of [429, 502, 503, 504])
  void test(`one ${status} is retried once after the backoff and the call succeeds`, async () => {
    const seoBot = client([
      () => json(status, { error: "PROVIDER_UNAVAILABLE", message: "try again" }),
      () => json(200, blueprint()),
    ]);
    const result = await seoBot.call();
    assert.ok(result);
    assert.equal(seoBot.posts(), 2);
    assert.deepEqual(seoBot.waits, [SEO_BOT_RETRY_BACKOFF_MS]);
  });

for (const status of [502, 504])
  void test(`a ${status} written by a proxy is not re-sent: the paid leg may still be running`, async () => {
    const proxyAnswer = () =>
      new Response("<html><h1>Gateway Time-out</h1></html>", {
        status,
        headers: { "content-type": "text/html" },
      });
    const seoBot = client([proxyAnswer, () => json(200, blueprint())]);
    await assert.rejects(seoBot.call(), (error: unknown) => {
      assert.ok(error instanceof SeoBotIntelligenceError);
      assert.equal(error.code, "SEO_BOT_PROVIDER_FAILED");
      assert.equal(error.retryable, false);
      assert.equal(error.details.transport_attempts, undefined);
      return true;
    });
    assert.equal(seoBot.posts(), 1, "the paid POST is sent once");
    assert.deepEqual(seoBot.waits, []);

    // The same status carrying SEO-Bot's run id is SEO-Bot's own answer.
    const own = client([
      () => new Response("", { status, headers: { [SEO_BOT_RUN_ID_HEADER]: "run-1" } }),
      () => json(200, blueprint()),
    ]);
    assert.ok(await own.call());
    assert.equal(own.posts(), 2);
  });

void test("a timeout is not retried: no second request, even when one would succeed", async () => {
  const seoBot = client([timeout, () => json(200, blueprint())]);
  await assert.rejects(seoBot.call(), (error: unknown) => {
    assert.ok(error instanceof SeoBotIntelligenceError);
    assert.equal(error.code, "SEO_BOT_TIMEOUT");
    assert.equal(error.recoverable, false);
    assert.equal(error.details.transport_attempts, undefined);
    assert.doesNotMatch(error.message, /after one retry/);
    return true;
  });
  assert.equal(seoBot.posts(), 1, "the paid POST is sent once");
  assert.deepEqual(seoBot.waits, [], "no backoff is waited");
});

void test("Retry-After is honoured, floored at the backoff and capped", async () => {
  for (const [header, expected] of [
    ["5", 5_000],
    ["0", SEO_BOT_RETRY_BACKOFF_MS],
    ["3600", SEO_BOT_RETRY_AFTER_CAP_MS],
    ["not a date", SEO_BOT_RETRY_BACKOFF_MS],
  ] as const) {
    const seoBot = client([
      () => json(429, { error: "RATE_LIMITED" }, { "retry-after": header }),
      () => json(200, blueprint()),
    ]);
    await seoBot.call();
    assert.deepEqual(seoBot.waits, [expected], `Retry-After: ${header}`);
  }
});

void test("a second transient failure is final, typed, and says it was retried", async () => {
  const seoBot = client([
    () => json(503, { error: "PROVIDER_UNAVAILABLE", message: "first" }),
    () => json(503, { error: "PROVIDER_UNAVAILABLE", message: "second" }),
  ]);
  await assert.rejects(seoBot.call(), (error: unknown) => {
    assert.ok(error instanceof SeoBotIntelligenceError);
    assert.equal(error.code, "SEO_BOT_PROVIDER_FAILED");
    assert.equal(error.recoverable, false);
    assert.equal(error.details.transport_attempts, 2);
    assert.match(error.message, /second/);
    assert.match(error.message, /after one retry: .*first/);
    return true;
  });
  assert.equal(seoBot.posts(), 2, "never more than one retry");
  assert.deepEqual(seoBot.waits, [SEO_BOT_RETRY_BACKOFF_MS]);
});

void test("a timeout on the retry of a transient failure is final", async () => {
  const seoBot = client([
    () => json(503, { error: "PROVIDER_UNAVAILABLE", message: "first" }),
    timeout,
  ]);
  await assert.rejects(
    seoBot.call(),
    (error: unknown) =>
      error instanceof SeoBotIntelligenceError &&
      error.code === "SEO_BOT_TIMEOUT" &&
      error.details.transport_attempts === 2,
  );
  assert.equal(seoBot.posts(), 2, "never more than one retry");
  assert.deepEqual(seoBot.waits, [SEO_BOT_RETRY_BACKOFF_MS]);
});

for (const [label, answer, code] of [
  [
    "422 content refusal",
    () => json(422, { error: "CONTENT_REQUIREMENT_UNSATISFIED" }),
    "SEO_BOT_CONTENT_REJECTED",
  ],
  ["402 budget", () => json(402, { error: "BUDGET_EXHAUSTED" }), "SEO_BOT_BUDGET_EXHAUSTED"],
  ["401 auth", () => json(401, { error: "UNAUTHORIZED" }), "SEO_BOT_AUTH_FAILED"],
  ["500 unclassified", () => json(500, { error: "INTERNAL" }), "SEO_BOT_REQUEST_REJECTED"],
  [
    "unreachable host",
    () => {
      throw new TypeError("fetch failed");
    },
    "SEO_BOT_UNREACHABLE",
  ],
] as const)
  void test(`a ${label} is not retried`, async () => {
    const seoBot = client([answer]);
    await assert.rejects(
      seoBot.call(),
      (error: unknown) =>
        error instanceof SeoBotIntelligenceError &&
        error.code === code &&
        error.details.transport_attempts === undefined,
    );
    assert.equal(seoBot.posts(), 1);
    assert.deepEqual(seoBot.waits, []);
  });
