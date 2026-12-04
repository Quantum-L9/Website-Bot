// L9_META: layer=test, role=seo_bot_typed_failure_contract, status=active, version=1.0.0
//
// Campaign 8 WB-1 (RC5) scope item 3: a non-2xx from SEO-Bot becomes a typed
// build error. SEO-Bot's typed body (error, operation, batch, attempt,
// failed_requirements, unsupported_claims, run_id, provider_attempts and the
// truncation measurements) is parsed into failure evidence with its own code,
// the SEO-Bot run id, the attempt path and a retry classification: transport,
// 429, 502, 503 and 504 retryable; 422 content and 402 budget not. Requests
// carry run_ref so both bots' evidence correlate, and network failures and
// timeouts name the endpoint.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SeoBuildIntelligenceHttpClient } from "../../src/intelligence/SeoBuildIntelligenceHttpClient.js";
import { type BuildContext, clientAssetRoot } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { sanitizeEvidenceDetails } from "../../src/pipeline/evidence/EvidenceCanonicalizer.js";
import { FileEvidenceStore } from "../../src/pipeline/evidence/FileEvidenceStore.js";
import { PipelineRunner } from "../../src/pipeline/PipelineRunner.js";
import { specDigest } from "../../src/pipeline/ResumeTarget.js";
import { SpendLedger } from "../../src/pipeline/SpendLedger.js";
import { RedesignContentAuthorityStage } from "../../src/stages/RedesignContentAuthorityStage.js";
import {
  BUILD_ID,
  CLIENT_ID,
  makeLandscape,
  makeSeoBlueprint,
  makeSeoRoute,
  makeWebsiteBlueprint,
} from "./redesign-fixtures.js";

process.env.BUILD_DB_PATH ??= join(mkdtempSync(join(tmpdir(), "wb-1-seo-db-")), "build.db");

const SEO_RUN_ID = "seo-run-7f3a";
const BLUEPRINT_PATH = "/api/build-intelligence/seo-content-blueprint";
const PACKAGE_PATH = "/api/build-intelligence/structured-content";

/** SEO-Bot's failLeg body for ContentRequirementUnsatisfiedError (422). */
const CONTENT_REJECTED = {
  error: "CONTENT_REQUIREMENT_UNSATISFIED",
  message: "route /services left 2 required content slots unsatisfied",
  failed_requirements: [{ route_id: "/services", requirement_id: "service-area-proof" }],
  unsupported_claims: [{ route_id: "/", claim: "licensed in all 50 states" }],
  run_id: SEO_RUN_ID,
  provider_attempts: `/api/build-intelligence/run-evidence/${SEO_RUN_ID}/provider-attempts`,
};

/** SEO-Bot's failLeg body for DeepSeekOutputTruncatedError (502). */
const PROVIDER_TRUNCATED = {
  error: "DEEPSEEK_OUTPUT_TRUNCATED",
  message: "structured_content route batch 3 stopped at its output cap",
  operation: "structured_content",
  batch: "routes-3",
  attempt: "initial",
  policy: "fail_closed",
  finish_reason: "length",
  max_tokens: 8192,
  completion_tokens: 8192,
  prompt_tokens: 3110,
  reasoning_tokens: 0,
  run_id: SEO_RUN_ID,
  provider_attempts: `/api/build-intelligence/run-evidence/${SEO_RUN_ID}/provider-attempts`,
};

interface Seen {
  path: string;
  body: Record<string, unknown>;
}

type Answer = (path: string) => Response | Promise<Response>;

function client(answer: Answer, seen: Seen[] = []): SeoBuildIntelligenceHttpClient {
  const fake = async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    seen.push({ path, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    return answer(path);
  };
  return new SeoBuildIntelligenceHttpClient(
    "https://seo-bot.example",
    "machine-key-123",
    fake as typeof fetch,
    fake as typeof fetch,
  );
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "x-l9-seo-run-id": SEO_RUN_ID },
  });
}

function authorities() {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const seoBlueprint = makeSeoBlueprint(landscape, [makeSeoRoute("/", "/")]);
  return { landscape, blueprint, seoBlueprint };
}

function redesignCtx(): BuildContext {
  const root = mkdtempSync(join(tmpdir(), "wb-1-seo-evidence-"));
  const { landscape, blueprint } = authorities();
  return {
    buildId: BUILD_ID,
    clientId: CLIENT_ID,
    dryRun: false,
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    resume: false,
    autoRegisterSeoBot: false,
    llm: { flushUsage: () => [] } as unknown as BuildContext["llm"],
    outputDir: "",
    evidenceStore: new FileEvidenceStore({
      rootDir: root,
      clientId: CLIENT_ID,
      buildId: BUILD_ID,
      mode: "local-proof",
    }),
    seoBuildIntelligencePreflight: { status: "ready" },
    competitiveLandscape: landscape,
    websiteBlueprint: blueprint,
    domainSpec: {
      client_id: CLIENT_ID,
      business_name: "Redesign Test",
      vertical: "test",
      geography: { states: ["NC"], primary_state: "NC" },
      design: { status: "pending" },
      routes: [{ slug: "/", title: "Home", components: ["hero"] }],
      seo_contract: { target_keywords: ["test query"] },
      market_research: "requested",
    },
    qualityEvidence: { seoBaseline: "pending", visualQa: "pending" },
    generatedContent: new Map(),
    generatedSchemas: new Map(),
    visualQaPassed: false,
    stageResults: new Map(),
    startedAt: new Date(),
  } as unknown as BuildContext;
}

/** The real content-authority stage, through the real runner and ledger, against a fake SEO-Bot. */
async function runContentAuthority(answer: Answer, seen: Seen[] = []) {
  const ctx = redesignCtx();
  rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
  ctx.spendLedger = SpendLedger.open({
    buildId: ctx.buildId,
    clientId: ctx.clientId,
    mode: ctx.mode,
    buildIntent: ctx.buildIntent,
    specPath: "fixtures/spec.yaml",
    specDigest: specDigest({ spec: "wb-1-seo" }),
    rootDir: ctx.evidenceStore.rootDir,
    resume: false,
  });
  const runner = new PipelineRunner();
  runner.register(new RedesignContentAuthorityStage(() => client(answer, seen)));
  const error = await runner.run(ctx).then(
    () => undefined,
    (caught: unknown) => caught,
  );
  const failure = (await ctx.evidenceStore.readFailure())?.value;
  rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
  rmSync(ctx.evidenceStore.rootDir, { recursive: true, force: true });
  return { error, failure };
}

interface SeoBotDetails {
  endpoint: string;
  http_status?: number;
  seo_bot_code?: string;
  run_id?: string;
  run_ref?: string;
  provider_attempts?: string;
  operation?: string;
  batch?: string;
  attempt?: string;
  failed_requirements?: unknown[];
  unsupported_claims?: unknown[];
  truncation?: Record<string, unknown>;
  retryable: boolean;
}

void test("WB-1: a 422 CONTENT_REQUIREMENT_UNSATISFIED is recorded with its own code, run id and no-retry", async () => {
  const { seoBlueprint } = authorities();
  const { error, failure } = await runContentAuthority((path) =>
    path === BLUEPRINT_PATH ? json(201, seoBlueprint) : json(422, CONTENT_REJECTED),
  );
  assert.ok(error instanceof BuildError && error.code === "SEO_BOT_CONTENT_REJECTED");
  assert.ok(failure, "failure evidence was written");
  assert.equal(failure.code, "SEO_BOT_CONTENT_REJECTED", "not UNKNOWN");
  assert.equal(failure.providerStatus, 422);
  const details = failure.sanitizedDetails?.seo_bot as SeoBotDetails;
  assert.equal(details.seo_bot_code, "CONTENT_REQUIREMENT_UNSATISFIED");
  assert.equal(details.run_id, SEO_RUN_ID);
  assert.equal(
    details.run_ref,
    BUILD_ID,
    "the request's run_ref is recorded beside SEO-Bot's run id",
  );
  assert.equal(details.provider_attempts, CONTENT_REJECTED.provider_attempts);
  assert.equal(details.endpoint, PACKAGE_PATH);
  assert.deepEqual(details.failed_requirements, CONTENT_REJECTED.failed_requirements);
  assert.deepEqual(details.unsupported_claims, CONTENT_REJECTED.unsupported_claims);
  assert.equal(details.retryable, false);
  assert.equal(failure.sanitizedDetails?.retryable, false);
  assert.match(failure.message, /CONTENT_REQUIREMENT_UNSATISFIED/);
});

void test("WB-1: a 502 from SEO-Bot is recorded with its code, attempt path, run id and retryable", async () => {
  const { seoBlueprint } = authorities();
  const { error, failure } = await runContentAuthority((path) =>
    path === BLUEPRINT_PATH ? json(201, seoBlueprint) : json(502, PROVIDER_TRUNCATED),
  );
  assert.ok(error instanceof BuildError && error.code === "SEO_BOT_PROVIDER_FAILED");
  assert.ok(failure);
  assert.equal(failure.code, "SEO_BOT_PROVIDER_FAILED");
  assert.equal(failure.providerStatus, 502);
  const details = failure.sanitizedDetails?.seo_bot as SeoBotDetails;
  assert.equal(details.seo_bot_code, "DEEPSEEK_OUTPUT_TRUNCATED");
  assert.equal(details.run_id, SEO_RUN_ID);
  assert.equal(details.operation, "structured_content");
  assert.equal(details.batch, "routes-3");
  assert.equal(details.attempt, "initial");
  assert.equal(details.retryable, true);
  assert.deepEqual(details.truncation, {
    policy: "fail_closed",
    finish_reason: "length",
    output_cap: 8192,
    output_used: 8192,
    prompt_size: 3110,
    reasoning_size: 0,
  });
  assert.match(failure.message, /structured_content\/routes-3\/initial/);
});

void test("WB-1: status classification: retryable transport and provider failures, not content or budget", async () => {
  const cases: Array<[number, string, boolean]> = [
    [422, "SEO_BOT_CONTENT_REJECTED", false],
    [402, "SEO_BOT_BUDGET_EXHAUSTED", false],
    [502, "SEO_BOT_PROVIDER_FAILED", true],
    [503, "SEO_BOT_PROVIDER_FAILED", true],
    [504, "SEO_BOT_PROVIDER_FAILED", true],
    [429, "SEO_BOT_PROVIDER_FAILED", true],
    [401, "SEO_BOT_AUTH_FAILED", false],
    [409, "SEO_BOT_REQUEST_REJECTED", false],
    [500, "SEO_BOT_REQUEST_REJECTED", false],
  ];
  for (const [status, code, retryable] of cases) {
    const seo = client(() => json(status, { error: "X", message: "m", run_id: SEO_RUN_ID }));
    await assert.rejects(
      seo.createStructuredContent({
        client_id: CLIENT_ID,
        build_id: BUILD_ID,
        page_content_contract: {} as never,
      }),
      (error: unknown) =>
        error instanceof BuildError &&
        error.code === code &&
        (error.context?.retryable as boolean) === retryable,
      `${status} -> ${code}`,
    );
  }
});

void test("WB-1: the truncation measurements survive evidence sanitization", () => {
  const sanitized = sanitizeEvidenceDetails({
    seo_bot: { truncation: { output_cap: 8192, output_used: 8192, prompt_size: 3110 } },
  }) as { seo_bot: { truncation: Record<string, unknown> } };
  assert.equal(sanitized.seo_bot.truncation.output_cap, 8192);
});

void test("WB-1: network failures and timeouts name the endpoint and are retryable", async () => {
  const refused = client(() => {
    throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 10.0.0.1:443") });
  });
  await assert.rejects(
    refused.createSEOContentBlueprint({
      client_id: CLIENT_ID,
      build_id: BUILD_ID,
      routes: [],
      business_facts: [],
    }),
    (error: unknown) =>
      error instanceof BuildError &&
      error.code === "SEO_BOT_UNREACHABLE" &&
      error.message.includes(BLUEPRINT_PATH) &&
      error.message.includes("ECONNREFUSED") &&
      error.context?.retryable === true,
  );
  const slow = client(() => {
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  });
  await assert.rejects(
    slow.createStructuredContent({
      client_id: CLIENT_ID,
      build_id: BUILD_ID,
      page_content_contract: {} as never,
    }),
    (error: unknown) =>
      error instanceof BuildError &&
      error.code === "SEO_BOT_TIMEOUT" &&
      error.message.includes(PACKAGE_PATH) &&
      error.context?.retryable === true,
  );
});

void test("WB-1: every build-intelligence request carries run_ref (the build id unless given)", async () => {
  const seen: Seen[] = [];
  const seo = client(() => json(500, { error: "X" }), seen);
  const ignore = () => undefined;
  await seo
    .createCompetitiveLandscape({
      client_id: CLIENT_ID,
      build_id: BUILD_ID,
      market: { niche: "n", country: "US", language: "en", device: "desktop" },
      seed_queries: ["q"],
      research_authority: {
        business_name: "n",
        vertical: "n",
        geography: { states: ["NC"], primary_state: "NC" },
        business_facts: [],
        routes: [],
      },
      operator_exclusions: [],
      desired_donor_count: 10,
    })
    .catch(ignore);
  await seo
    .createSEOContentBlueprint({
      client_id: CLIENT_ID,
      build_id: BUILD_ID,
      routes: [],
      business_facts: [],
    })
    .catch(ignore);
  await seo
    .createStructuredContent({
      client_id: CLIENT_ID,
      build_id: BUILD_ID,
      run_ref: "explicit-run",
      page_content_contract: {} as never,
    })
    .catch(ignore);
  assert.deepEqual(
    seen.map((request) => request.body.run_ref),
    [BUILD_ID, BUILD_ID, "explicit-run"],
  );
});
