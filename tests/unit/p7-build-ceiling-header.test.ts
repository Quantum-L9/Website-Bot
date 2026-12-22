// L9_META: layer=test, role=seo_bot_build_ceiling_header, status=active, version=2.0.0
//
// Campaign 10 P-7 (CTO REMEDIATE #407). SEO-Bot #214 keeps the latest
// x-l9-build-ceiling-usd of a build and enforces it on all spend recorded for
// that build id, so the header is the CUMULATIVE admitted SEO-Bot allowance:
// the sum of the per-leg reserves admitted so far, the current leg included,
// truncated to 4 decimal places and never lower than a value sent earlier.
// Each leg is reserved at SEO-Bot's published per-leg worst case
// (config/seo-bot-spend-bounds.json, mirrored from SEO-Bot #214 @ 4d68b47),
// and admission uses SEO-Bot's returned x-l9-build-spend where it is known.
// No real SEO-Bot is contacted: a fake applies SEO-Bot's ceiling rule.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  type CompetitiveLandscapeArtifact,
  type PageContentContractArtifact,
  refForArtifact,
  type SEOContentBlueprintArtifact,
  sealIntelligenceArtifact,
} from "@quantum-l9/bot-interop";
import {
  formatBuildCeilingUsd,
  SEO_BOT_BUILD_ECONOMICS_HEADERS,
  SEO_BOT_PROVIDER_ATTEMPTS_PATH,
  SeoBuildIntelligenceHttpClient,
} from "../../src/intelligence/SeoBuildIntelligenceHttpClient.js";
import type {
  CompetitiveLandscapeRequest,
  SEOContentBlueprintRequest,
} from "../../src/intelligence/SeoBuildIntelligencePort.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import type { BuildEconomics } from "../../src/pipeline/evidence/BuildEconomics.js";
import { specDigest } from "../../src/pipeline/ResumeTarget.js";
import {
  loadSeoBotSpendBounds,
  seoBotLegUpperBoundUsd,
} from "../../src/pipeline/SeoBotSpendBounds.js";
import { readBuildEconomics, SpendLedger } from "../../src/pipeline/SpendLedger.js";
import { issuedFor, legIdentityOf } from "./seo-bot-leg-fixtures.js";

const CLIENT = "p7-client";
const LANDSCAPE = "/api/build-intelligence/competitive-landscape";
const BLUEPRINT = "/api/build-intelligence/seo-content-blueprint";
const CONTENT = "/api/build-intelligence/structured-content";
const SEO_RUN = "seo-run:p7";
const CEILING = SEO_BOT_BUILD_ECONOMICS_HEADERS.buildCeilingUsd;

/** Recorded SEO-Bot responses: the plumbing landscape and the five-route QAP build. */
function fixture(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>;
}
const RECORDED_LANDSCAPE = fixture("fixtures/replay/seo-bot/03-competitive-landscape.json")
  .body as CompetitiveLandscapeArtifact;
const RECORDED_BLUEPRINT = fixture("fixtures/replay-qap/seo-bot/03-seo-content-blueprint.json")
  .body as SEOContentBlueprintArtifact;
const RECORDED_CONTENT = fixture("fixtures/replay-qap/seo-bot/04-structured-content.json") as {
  seal: Parameters<typeof sealIntelligenceArtifact>[0];
  payload: Record<string, unknown>;
};
const QAP_ROUTES = RECORDED_BLUEPRINT.payload.routes;

interface Sent {
  method: string;
  path: string;
  headers: Headers;
}

/**
 * A fake SEO-Bot. `spendFor` is what SEO-Bot counts for a leg; it applies
 * #214's rule to the latest ceiling the build sent (a leg whose counted spend
 * would pass it is refused with 402) and returns the build's
 * l9.build-spend-summary/v1 in x-l9-build-spend.
 */
function seoBot(
  sent: Sent[],
  build: string,
  options: {
    spendFor?: (path: string) => number;
    summary?: (counted: number, ceiling: number | null) => string | null;
    fail?: (path: string, attempt: number) => number | undefined;
  } = {},
): SeoBuildIntelligenceHttpClient {
  let counted = 0;
  let ceiling: number | null = null;
  const attempts = new Map<string, number>();
  const fake = async (url: string | URL | Request, init?: RequestInit) => {
    const parsed = new URL(String(url));
    const headers = new Headers(init?.headers);
    sent.push({ method: init?.method ?? "GET", path: parsed.pathname, headers });
    if (parsed.pathname === SEO_BOT_PROVIDER_ATTEMPTS_PATH)
      return json(200, {
        schema: "l9.seo-bot-provider-attempts/v1",
        run_id: SEO_RUN,
        client_id: CLIENT,
        build_id: build,
        produced_at: "2026-12-05T00:00:00.000Z",
        attempt_count: 0,
        attempts: [],
        spend_usd: 0,
        unpriced_attempt_count: 0,
        leg_failures: [],
      });
    const header = headers.get(CEILING);
    if (header !== null) ceiling = Number(header);
    const attempt = (attempts.get(parsed.pathname) ?? 0) + 1;
    attempts.set(parsed.pathname, attempt);
    const failure = options.fail?.(parsed.pathname, attempt);
    const add = options.spendFor?.(parsed.pathname) ?? 0;
    const summary = (value: number): Record<string, string> => {
      const text = options.summary
        ? options.summary(value, ceiling)
        : JSON.stringify({
            schema: "l9.build-spend-summary/v1",
            client_id: CLIENT,
            build_id: build,
            ceiling_usd: ceiling,
            reserved_usd: value,
            actual_usd: value,
            calls: 1,
            unpriced_calls: 0,
            by_provider: {},
            counted_usd: value,
            exhausted: ceiling !== null && value >= ceiling,
            overshoots: [],
          });
      return text === null ? {} : { [SEO_BOT_BUILD_ECONOMICS_HEADERS.buildSpend]: text };
    };
    if (failure !== undefined) return json(failure, { error: "transient" }, summary(counted));
    if (ceiling !== null && counted + add > ceiling + 1e-9)
      return json(402, { error: "BUILD_CEILING_EXHAUSTED" }, summary(counted));
    counted += add;
    // The recorded artifacts, issued for this request's client and build as
    // SEO-Bot seals them; the client refuses an answer naming another build.
    const identity = legIdentityOf(init);
    if (parsed.pathname === LANDSCAPE)
      return json(200, issuedFor(RECORDED_LANDSCAPE, identity), summary(counted));
    if (parsed.pathname === BLUEPRINT)
      return json(201, issuedFor(RECORDED_BLUEPRINT, identity), summary(counted));
    const request = JSON.parse(String(init?.body)) as {
      page_content_contract: PageContentContractArtifact;
    };
    const contractRef = refForArtifact(request.page_content_contract);
    const artifact = sealIntelligenceArtifact({
      ...RECORDED_CONTENT.seal,
      ...identity,
      input_refs: [contractRef],
      payload: { ...RECORDED_CONTENT.payload, page_content_contract_ref: contractRef },
    });
    return json(200, artifact, summary(counted));
  };
  return new SeoBuildIntelligenceHttpClient(
    "https://seo-bot.example",
    "machine-key-123",
    fake as typeof fetch,
    fake as typeof fetch,
    async () => {},
  );
}

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "x-l9-seo-run-id": SEO_RUN, ...extra },
  });
}

function open(root: string, build: string, capUsd?: number, resume = false): SpendLedger {
  const ledger = SpendLedger.open({
    buildId: build,
    clientId: CLIENT,
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    specPath: "spec.yaml",
    specDigest: specDigest({ spec: "p7" }),
    rootDir: root,
    resume,
    ...(capUsd === undefined ? {} : { capUsd }),
  });
  ledger.beginRun(resume);
  ledger.beginStage("competitive-intelligence");
  return ledger;
}

function landscapeRequest(build: string): CompetitiveLandscapeRequest {
  return {
    client_id: CLIENT,
    build_id: build,
    market: { niche: "ai consulting", country: "US", language: "English", device: "desktop" },
    seed_queries: ["ai consulting"],
    desired_donor_count: 3,
    operator_exclusions: [],
  } as unknown as CompetitiveLandscapeRequest;
}

function blueprintRequest(build: string): SEOContentBlueprintRequest {
  return {
    client_id: CLIENT,
    build_id: build,
    routes: QAP_ROUTES.map((route) => ({ route_id: route.route_id, path: route.path })),
    business_facts: [],
  } as unknown as SEOContentBlueprintRequest;
}

function contentContract(build: string, routes = QAP_ROUTES): PageContentContractArtifact {
  return sealIntelligenceArtifact({
    artifact_type: "page_content_contract",
    client_id: CLIENT,
    build_id: build,
    producer: { repo: "Website-Bot", version: "test" },
    produced_at: "2026-12-05T00:00:00.000Z",
    payload: { routes: routes.map((route) => ({ route_id: route.route_id, path: route.path })) },
  } as Parameters<typeof sealIntelligenceArtifact>[0]) as unknown as PageContentContractArtifact;
}

function ceilings(sent: Sent[]): string[] {
  return sent
    .filter((entry) => entry.method === "POST")
    .map((entry) => entry.headers.get(CEILING) ?? "absent");
}

const truncate4 = (usd: number) => Math.floor(usd * 10_000 + 1e-6) / 10_000;

void test("P-7: header names live in one constant table (SEO-Bot #214)", () => {
  assert.deepEqual(SEO_BOT_BUILD_ECONOMICS_HEADERS, {
    buildCeilingUsd: "x-l9-build-ceiling-usd",
    buildSpend: "x-l9-build-spend",
  });
});

void test("P-7: per-leg bounds mirror SEO-Bot #214's published worst case for a 5-route build", () => {
  const bounds = loadSeoBotSpendBounds();
  assert.equal(bounds.source.head, "4d68b4724dc40749dd54a0f96e601d17f57f5bdd");
  assert.equal(
    seoBotLegUpperBoundUsd(bounds, "preflight", 5),
    0,
    "preflight makes no provider call",
  );
  const landscape = seoBotLegUpperBoundUsd(bounds, "competitive_landscape", 5);
  const blueprint = seoBotLegUpperBoundUsd(bounds, "seo_content_blueprint", 5);
  const content = seoBotLegUpperBoundUsd(bounds, "structured_content", 5);
  assert.equal(landscape, 0.288, "72 SERPs x $0.004");
  assert.equal(
    blueprint,
    1.023924,
    "global intent + 4-route batch + 1-route batch + 12 donor pages",
  );
  assert.equal(content, 7.389677, "5 routes x (40/5 generation + 120/5 judge dispatches)");
  assert.equal(
    truncate4(landscape + blueprint + content),
    bounds.source.published_worst_case_usd.five_route_build_with_landscape,
  );
  assert.equal(
    truncate4(blueprint + content),
    bounds.source.published_worst_case_usd.five_route_build_without_landscape,
  );
  // More routes, more worst case: never the 5-route figure for a larger build.
  assert.ok(seoBotLegUpperBoundUsd(bounds, "structured_content", 6) > content);
  assert.ok(seoBotLegUpperBoundUsd(bounds, "seo_content_blueprint", 7) > blueprint);
});

void test("P-7: a 5-route recorded build is admitted end to end under the cumulative header, never refused, under the combined cap", async () => {
  const root = mkdtempSync(join(tmpdir(), "p7-e2e-"));
  const build = `p7-e2e-${process.pid}`;
  try {
    const ledger = open(root, build);
    const sent: Sent[] = [];
    // What SEO-Bot counts for each leg of the recorded build (its reservations).
    const counted: Record<string, number> = {
      [LANDSCAPE]: 0.008,
      [BLUEPRINT]: 0.21,
      [CONTENT]: 0.62,
    };
    const client = seoBot(sent, build, { spendFor: (path) => counted[path] ?? 0 });
    await client.createCompetitiveLandscape(landscapeRequest(build));
    ledger.beginStage("redesign-content-authority");
    const blueprint = await client.createSEOContentBlueprint(blueprintRequest(build));
    assert.equal(blueprint.payload.routes.length, 5, "the recorded 5-route QAP blueprint");
    await client.createStructuredContent({
      client_id: CLIENT,
      build_id: build,
      page_content_contract: contentContract(build),
    });
    // Every leg was sent and answered: nothing refused on either side.
    const legs = sent.filter((entry) => entry.method === "POST").map((entry) => entry.path);
    assert.deepEqual(legs, [LANDSCAPE, BLUEPRINT, CONTENT]);
    assert.deepEqual(ceilings(sent), ["0.288", "1.3119", "8.7016"]);
    const record = readBuildEconomics(root) as BuildEconomics;
    const admissions = record.seo_bot?.leg_admissions ?? [];
    assert.deepEqual(
      admissions.map((entry) => [entry.leg, entry.routes, entry.reserved_usd, entry.ceiling_usd]),
      [
        ["competitive_landscape", null, 0.288, "0.288"],
        ["seo_content_blueprint", 5, 1.023924, "1.3119"],
        ["structured_content", 5, 7.389677, "8.7016"],
      ],
    );
    assert.equal(admissions.at(-1)?.cumulative_usd, 8.701601);
    // SEO-Bot's x-l9-build-spend summary is recorded per leg.
    assert.deepEqual(
      (record.seo_bot?.build_spend ?? []).map((entry) => [
        entry.leg,
        entry.status,
        entry.counted_usd,
      ]),
      [
        ["competitive_landscape", "reported", 0.008],
        ["seo_content_blueprint", "reported", 0.218],
        ["structured_content", "reported", 0.838],
      ],
    );
    assert.equal(ledger.seoBotKnownSpendUsd, 0.838, "SEO-Bot's counted spend is the known actual");
    assert.ok(ledger.spentUsd < record.cap_usd, "total under the combined cap");
    assert.equal(record.cap_usd, 10);
    assert.equal(record.budget_failure, undefined);
    ledger.endStage("redesign-content-authority", { ok: true, durationMs: 1 });
    ledger.finishRun("success");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("P-7: the header increases monotonically, across a retried leg and a resumed pass", async () => {
  const root = mkdtempSync(join(tmpdir(), "p7-monotonic-"));
  const build = `p7-monotonic-${process.pid}`;
  try {
    const first = open(root, build);
    const sent: Sent[] = [];
    // The blueprint answers 503 once; the client retries it once, as another admitted leg.
    const client = seoBot(sent, build, {
      spendFor: () => 0.05,
      fail: (path, attempt) => (path === BLUEPRINT && attempt === 1 ? 503 : undefined),
    });
    await client.createCompetitiveLandscape(landscapeRequest(build));
    await client.createSEOContentBlueprint(blueprintRequest(build));
    first.finishRun("failed");
    // A resumed pass of the same build keeps the persisted cumulative allowance.
    const resumed = open(root, build, undefined, true);
    await client.createSEOContentBlueprint(blueprintRequest(build));
    resumed.finishRun("success");
    const values = ceilings(sent).map(Number);
    assert.deepEqual(ceilings(sent), ["0.288", "1.3119", "2.3358", "3.3597"]);
    for (let i = 1; i < values.length; i += 1)
      assert.ok(values[i] >= values[i - 1], `ceiling ${values[i]} fell below ${values[i - 1]}`);
    for (const value of ceilings(sent))
      assert.match(value, /^\d+(\.\d{1,4})?$/, "a decimal with at most 4 places");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("P-7: a leg whose worst case exceeds the remaining cap is refused BEFORE dispatch", async () => {
  const root = mkdtempSync(join(tmpdir(), "p7-refuse-"));
  const build = `p7-refuse-${process.pid}`;
  try {
    const ledger = open(root, build, 5);
    const sent: Sent[] = [];
    const client = seoBot(sent, build, { spendFor: () => 0.1 });
    await client.createCompetitiveLandscape(landscapeRequest(build));
    await client.createSEOContentBlueprint(blueprintRequest(build));
    await assert.rejects(
      client.createStructuredContent({
        client_id: CLIENT,
        build_id: build,
        page_content_contract: contentContract(build),
      }),
      (error: unknown) =>
        error instanceof BuildError &&
        error.code === "BUDGET_EXCEEDED" &&
        /class seo_bot spent \$0\.2000 \+ requested \$7\.3897/.test(error.message),
    );
    assert.ok(
      !sent.some((entry) => entry.path === CONTENT),
      "the refused leg was never sent to SEO-Bot",
    );
    assert.deepEqual(
      ceilings(sent),
      ["0.288", "1.3119"],
      "no ceiling was raised for the refused leg",
    );
    const record = readBuildEconomics(root) as BuildEconomics;
    assert.equal(record.seo_bot?.leg_admissions?.length, 2, "the refused leg was not admitted");
    assert.equal(record.budget_failure?.requested_usd, 7.389677);
    ledger.finishRun("budget_exceeded");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("P-7: the next leg's admission uses SEO-Bot's reported actual spend where known", async () => {
  const root = mkdtempSync(join(tmpdir(), "p7-actual-"));
  const build = `p7-actual-${process.pid}`;
  try {
    const ledger = open(root, build, 8);
    const sent: Sent[] = [];
    // The evidence read reports nothing, but SEO-Bot's summary counts $0.90.
    const client = seoBot(sent, build, { spendFor: (path) => (path === BLUEPRINT ? 0.9 : 0) });
    await client.createSEOContentBlueprint(blueprintRequest(build));
    assert.equal(ledger.seoBotSpentUsd, 0, "nothing is measured from the run evidence");
    assert.equal(ledger.seoBotKnownSpendUsd, 0.9, "SEO-Bot's counted spend is known");
    // $0.90 + $7.389677 > $8: refused, although measured evidence alone ($0 + $7.39) would admit it.
    await assert.rejects(
      client.createStructuredContent({
        client_id: CLIENT,
        build_id: build,
        page_content_contract: contentContract(build),
      }),
      (error: unknown) => error instanceof BuildError && error.code === "BUDGET_EXCEEDED",
    );
    assert.ok(!sent.some((entry) => entry.path === CONTENT));
    ledger.finishRun("budget_exceeded");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("P-7: an absent or malformed x-l9-build-spend is recorded, never counted", async () => {
  const root = mkdtempSync(join(tmpdir(), "p7-malformed-"));
  const build = `p7-malformed-${process.pid}`;
  try {
    const ledger = open(root, build);
    let call = 0;
    const sent: Sent[] = [];
    const client = seoBot(sent, build, {
      spendFor: () => 0.1,
      summary: () => {
        call += 1;
        return call === 1 ? null : '{"schema":"l9.build-spend-summary/v1","counted_usd":"lots"}';
      },
    });
    await client.createCompetitiveLandscape(landscapeRequest(build));
    await client.createSEOContentBlueprint(blueprintRequest(build));
    const record = readBuildEconomics(root) as BuildEconomics;
    assert.deepEqual(
      (record.seo_bot?.build_spend ?? []).map((entry) => [entry.leg, entry.status]),
      [
        ["competitive_landscape", "absent"],
        ["seo_content_blueprint", "invalid"],
      ],
    );
    assert.equal(ledger.seoBotKnownSpendUsd, 0);
    ledger.finishRun("success");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("P-7: a structured-content leg with no readable route count is refused before dispatch", async () => {
  const root = mkdtempSync(join(tmpdir(), "p7-routes-"));
  const build = `p7-routes-${process.pid}`;
  try {
    const ledger = open(root, build);
    const sent: Sent[] = [];
    const client = seoBot(sent, build);
    await assert.rejects(
      client.createStructuredContent({
        client_id: CLIENT,
        build_id: build,
        page_content_contract: {} as never,
      }),
      (error: unknown) => error instanceof BuildError && error.code === "VALIDATION_FAILED",
    );
    assert.ok(!sent.some((entry) => entry.path === CONTENT));
    ledger.finishRun("failed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("P-7: the ceiling is a decimal with at most 4 places, truncated, never rounded up", () => {
  assert.equal(formatBuildCeilingUsd(0.5), "0.5");
  assert.equal(formatBuildCeilingUsd(0.123456), "0.1234");
  assert.equal(formatBuildCeilingUsd(8.701601), "8.7016");
  assert.equal(formatBuildCeilingUsd(1.311924), "1.3119");
  assert.equal(formatBuildCeilingUsd(2), "2");
  assert.throws(() => formatBuildCeilingUsd(0.00001), /ceiling/);
  assert.throws(() => formatBuildCeilingUsd(Number.NaN), /ceiling/);
});
