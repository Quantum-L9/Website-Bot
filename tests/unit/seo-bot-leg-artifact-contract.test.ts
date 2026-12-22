// L9_META: layer=test, role=seo_bot_leg_artifact_contract, status=active, version=1.0.0
//
// WB-SB-CONVERGENCE-01 F9: a sound digest proves an artifact is intact, not
// that it is the one the leg asked for. After the integrity check the client
// also requires the leg's artifact type, that type's payload schema, SEO-Bot
// as producer, and the request's client and build; anything else is a typed
// SEO_BOT_CAPABILITY_MISMATCH and is not retried.
//
// F8: the heavy-call timeout comes from SEO_BOT_HEAVY_CALL_TIMEOUT_MS and must
// be a positive whole number of milliseconds.

import assert from "node:assert/strict";
import test from "node:test";
import {
  type CompetitiveLandscapeArtifact,
  refForArtifact,
  type SEOContentBlueprintArtifact,
  type StructuredContentPackageArtifact,
  sealIntelligenceArtifact,
  WEBSITE_INTELLIGENCE_SCHEMAS,
  type WebsiteIntelligenceArtifact,
} from "@quantum-l9/bot-interop";
import {
  SEO_BOT_HEAVY_CALL_TIMEOUT_DEFAULT_MS,
  SeoBotIntelligenceError,
  SeoBuildIntelligenceHttpClient,
  seoBotHeavyCallTimeoutMs,
} from "../../src/intelligence/SeoBuildIntelligenceHttpClient.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  BUILD_ID,
  CLIENT_ID,
  makeLandscape,
  makeSeoBlueprint,
  makeSeoRoute,
} from "./redesign-fixtures.js";
import { issuedFor } from "./seo-bot-leg-fixtures.js";

process.env.L9_MEMORY_MODE ??= "disabled";

const LANDSCAPE = "/api/build-intelligence/competitive-landscape";
const BLUEPRINT = "/api/build-intelligence/seo-content-blueprint";
const CONTENT = "/api/build-intelligence/structured-content";

type Leg = typeof LANDSCAPE | typeof BLUEPRINT | typeof CONTENT;

const landscape = (): CompetitiveLandscapeArtifact => makeLandscape();
const blueprint = (): SEOContentBlueprintArtifact =>
  makeSeoBlueprint(landscape(), [makeSeoRoute("/", "/")]);
function contentPackage(): StructuredContentPackageArtifact {
  const contractRef = refForArtifact(blueprint());
  return sealIntelligenceArtifact({
    artifact_type: "structured_content_package",
    client_id: CLIENT_ID,
    build_id: BUILD_ID,
    producer: { repo: "SEO-Bot", version: "1.0.0" },
    produced_at: "2026-08-17T00:00:00.000Z",
    input_refs: [contractRef],
    payload: {
      schema: WEBSITE_INTELLIGENCE_SCHEMAS.structuredContentPackage,
      page_content_contract_ref: contractRef,
      routes: [],
      validation: {
        seo_blueprint_passed: true,
        contract_passed: true,
        unsupported_claims: [],
        failed_requirements: [],
      },
      route_evidence: [],
    },
  } as Parameters<typeof sealIntelligenceArtifact>[0]) as StructuredContentPackageArtifact;
}

const VALID: Record<Leg, () => WebsiteIntelligenceArtifact> = {
  [LANDSCAPE]: landscape,
  [BLUEPRINT]: blueprint,
  [CONTENT]: contentPackage,
};

/** `artifact` sealed again with `change` applied: the digest stays sound. */
function resealed(
  artifact: WebsiteIntelligenceArtifact,
  change: Record<string, unknown>,
): WebsiteIntelligenceArtifact {
  return sealIntelligenceArtifact({
    artifact_type: artifact.artifact_type,
    client_id: artifact.client_id,
    build_id: artifact.build_id,
    producer: artifact.producer,
    produced_at: artifact.produced_at,
    input_refs: artifact.input_refs,
    payload: artifact.payload,
    ...change,
  } as Parameters<typeof sealIntelligenceArtifact>[0]) as WebsiteIntelligenceArtifact;
}

/** A client whose SEO-Bot answers every POST 200 with `answer`; counts POSTs. */
function seoBot(answer: unknown) {
  let posts = 0;
  const waits: number[] = [];
  const fake = async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.method !== "POST") throw new Error("unexpected GET");
    posts += 1;
    return new Response(JSON.stringify(answer), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  // No spend ledger is open for this client and build: the plain call path.
  const port = new SeoBuildIntelligenceHttpClient(
    "https://seo-bot.example",
    "machine-key-123",
    fake as typeof fetch,
    fake as typeof fetch,
    async (ms) => {
      waits.push(ms);
    },
  );
  const call: Record<Leg, () => Promise<WebsiteIntelligenceArtifact>> = {
    [LANDSCAPE]: () =>
      port.createCompetitiveLandscape({
        client_id: CLIENT_ID,
        build_id: BUILD_ID,
        market: { niche: "n", country: "US", language: "en", device: "desktop" },
        seed_queries: ["q"],
        operator_exclusions: [],
        desired_donor_count: 10,
      }),
    [BLUEPRINT]: () =>
      port.createSEOContentBlueprint({
        client_id: CLIENT_ID,
        build_id: BUILD_ID,
        routes: [],
        business_facts: [],
      } as never),
    [CONTENT]: () =>
      port.createStructuredContent({
        client_id: CLIENT_ID,
        build_id: BUILD_ID,
        page_content_contract: {} as never,
      }),
  };
  return { call, posts: () => posts, waits };
}

/** The leg is refused as a contract mismatch on `field`, typed and unretried. */
async function assertRefused(leg: Leg, answer: unknown, field: string): Promise<void> {
  const fake = seoBot(answer);
  await assert.rejects(fake.call[leg](), (error: unknown) => {
    assert.ok(error instanceof SeoBotIntelligenceError, String(error));
    assert.ok(error instanceof BuildError);
    assert.equal(error.code, "SEO_BOT_CAPABILITY_MISMATCH");
    assert.equal(error.recoverable, false);
    assert.equal(error.retryable, false);
    assert.equal(error.details.contract_field, field);
    assert.equal(error.details.endpoint, leg);
    assert.equal(error.details.run_ref, BUILD_ID);
    assert.equal(error.details.http_status, undefined, "no status is recorded that was not read");
    assert.equal(error.details.transport_attempts, undefined);
    assert.ok(error.message.includes(leg));
    assert.ok(error.message.includes(field));
    return true;
  });
  assert.equal(fake.posts(), 1, "a mismatched artifact is not requested again");
  assert.deepEqual(fake.waits, []);
}

for (const leg of [LANDSCAPE, BLUEPRINT, CONTENT] as const)
  void test(`${leg}: the leg's own sealed artifact is accepted`, async () => {
    const artifact = VALID[leg]();
    const fake = seoBot(artifact);
    assert.deepEqual(await fake.call[leg](), artifact);
    assert.equal(fake.posts(), 1);
  });

// (a) A valid-digest artifact of another leg's type.
for (const [leg, other] of [
  [LANDSCAPE, BLUEPRINT],
  [BLUEPRINT, LANDSCAPE],
  [BLUEPRINT, CONTENT],
  [CONTENT, BLUEPRINT],
] as const)
  void test(`${leg}: a sound artifact of the wrong type (${other}'s) is refused`, async () => {
    await assertRefused(leg, VALID[other](), "artifact_type");
  });

// (b) The leg's type, a sound digest, another payload schema id.
for (const [leg, schema] of [
  [LANDSCAPE, WEBSITE_INTELLIGENCE_SCHEMAS.seoContentBlueprint],
  [BLUEPRINT, "l9://website-intelligence/seo-content-blueprint/v2"],
  [CONTENT, WEBSITE_INTELLIGENCE_SCHEMAS.pageContentContract],
] as const)
  void test(`${leg}: the right type with payload schema ${schema} is refused`, async () => {
    const valid = VALID[leg]();
    await assertRefused(
      leg,
      resealed(valid, { payload: { ...valid.payload, schema } }),
      "payload.schema",
    );
  });

void test("an artifact with no payload schema is refused", async () => {
  const { schema: _schema, ...payload } = blueprint().payload;
  await assertRefused(BLUEPRINT, resealed(blueprint(), { payload }), "payload.schema");
});

void test("an artifact produced by another repository is refused", async () => {
  await assertRefused(
    BLUEPRINT,
    resealed(blueprint(), { producer: { repo: "Website-Bot", version: "1.0.0" } }),
    "producer.repo",
  );
});

void test("an artifact issued for another client or build is refused", async () => {
  await assertRefused(
    BLUEPRINT,
    issuedFor(blueprint(), { client_id: "another-client", build_id: BUILD_ID }),
    "client_id",
  );
  await assertRefused(
    CONTENT,
    issuedFor(contentPackage(), { client_id: CLIENT_ID, build_id: "another-build" }),
    "build_id",
  );
});

void test("a tampered artifact still fails the integrity check first", async () => {
  const tampered = { ...blueprint(), artifact_type: "competitive_landscape" };
  await assert.rejects(seoBot(tampered).call[BLUEPRINT](), /INTEL_ARTIFACT_HASH_MISMATCH/);
});

void test("the heavy-call timeout defaults when unset or blank and accepts a positive integer", () => {
  assert.equal(SEO_BOT_HEAVY_CALL_TIMEOUT_DEFAULT_MS, 1_800_000);
  assert.equal(seoBotHeavyCallTimeoutMs(undefined), SEO_BOT_HEAVY_CALL_TIMEOUT_DEFAULT_MS);
  assert.equal(seoBotHeavyCallTimeoutMs(""), SEO_BOT_HEAVY_CALL_TIMEOUT_DEFAULT_MS);
  assert.equal(seoBotHeavyCallTimeoutMs("  "), SEO_BOT_HEAVY_CALL_TIMEOUT_DEFAULT_MS);
  assert.equal(seoBotHeavyCallTimeoutMs("900000"), 900_000);
  assert.equal(seoBotHeavyCallTimeoutMs(" 1 "), 1);
  assert.equal(seoBotHeavyCallTimeoutMs("2147483647"), 2_147_483_647, "the longest timer delay");
});

for (const raw of ["abc", "NaN", "0", "-5", "1.5", "Infinity", "30m", "1e400", "2147483648"])
  void test(`the heavy-call timeout ${JSON.stringify(raw)} is refused, never coerced`, () => {
    assert.throws(
      () => seoBotHeavyCallTimeoutMs(raw),
      (error: unknown) =>
        error instanceof BuildError &&
        error.code === "VALIDATION_FAILED" &&
        error.message.includes("SEO_BOT_HEAVY_CALL_TIMEOUT_MS"),
    );
  });

void test("an invalid heavy-call timeout stops a leg before any request is sent", async () => {
  const before = process.env.SEO_BOT_HEAVY_CALL_TIMEOUT_MS;
  process.env.SEO_BOT_HEAVY_CALL_TIMEOUT_MS = "soon";
  try {
    const fake = seoBot(blueprint());
    await assert.rejects(
      fake.call[BLUEPRINT](),
      (error: unknown) => error instanceof BuildError && error.code === "VALIDATION_FAILED",
    );
    assert.equal(fake.posts(), 0);
  } finally {
    if (before === undefined) delete process.env.SEO_BOT_HEAVY_CALL_TIMEOUT_MS;
    else process.env.SEO_BOT_HEAVY_CALL_TIMEOUT_MS = before;
  }
});
