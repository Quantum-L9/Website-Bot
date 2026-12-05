// L9_META: layer=test, role=seo_bot_build_ceiling_header, status=active, version=1.0.0
//
// Campaign 10 P-7: every build-intelligence leg Website-Bot sends to SEO-Bot
// carries the per-leg spend ceiling, equal to the reserve the build's spend
// ledger admitted for that leg (SpendLedger.reserve.seo_bot, admitted by
// beforeSeoBotLeg). Header names come from one constant table (SEO-Bot #214
// docs/campaign-10/BUILD_ECONOMICS_SPEC.md). No real SEO-Bot is contacted.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  formatBuildCeilingUsd,
  SEO_BOT_BUILD_ECONOMICS_HEADERS,
  SEO_BOT_PROVIDER_ATTEMPTS_PATH,
  SeoBuildIntelligenceHttpClient,
} from "../../src/intelligence/SeoBuildIntelligenceHttpClient.js";
import { specDigest } from "../../src/pipeline/ResumeTarget.js";
import { SpendLedger } from "../../src/pipeline/SpendLedger.js";
import { makeLandscape, makeSeoBlueprint, makeSeoRoute } from "./redesign-fixtures.js";

const CLIENT = "p7-client";
const BLUEPRINT = "/api/build-intelligence/seo-content-blueprint";
const SEO_RUN = "seo-run:p7";

interface Seen {
  method: string;
  path: string;
  headers: Headers;
}

function client(seen: Seen[], build: string): SeoBuildIntelligenceHttpClient {
  const landscape = makeLandscape();
  const fake = async (url: string | URL | Request, init?: RequestInit) => {
    const parsed = new URL(String(url));
    seen.push({
      method: init?.method ?? "GET",
      path: parsed.pathname,
      headers: new Headers(init?.headers),
    });
    const body =
      parsed.pathname === BLUEPRINT
        ? makeSeoBlueprint(landscape, [makeSeoRoute("/", "/")])
        : {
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
          };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json", "x-l9-seo-run-id": SEO_RUN },
    });
  };
  return new SeoBuildIntelligenceHttpClient(
    "https://seo-bot.example",
    "machine-key-123",
    fake as typeof fetch,
    fake as typeof fetch,
    async () => {},
  );
}

void test("P-7: header names live in one constant table (SEO-Bot #214)", () => {
  assert.deepEqual(SEO_BOT_BUILD_ECONOMICS_HEADERS, {
    buildCeilingUsd: "x-l9-build-ceiling-usd",
    buildSpend: "x-l9-build-spend",
  });
});

void test("P-7: every admitted leg carries the ceiling, equal to the reserve the ledger admitted", async () => {
  const root = mkdtempSync(join(tmpdir(), "p7-ceiling-"));
  const build = `p7-build-${process.pid}`;
  try {
    const ledger = SpendLedger.open({
      buildId: build,
      clientId: CLIENT,
      mode: "local-proof",
      buildIntent: "REDESIGN_IMPROVE",
      specPath: "spec.yaml",
      specDigest: specDigest({ spec: "p7" }),
      rootDir: root,
      resume: false,
    });
    ledger.beginRun(false);
    ledger.beginStage("redesign-content-authority");
    const seen: Seen[] = [];
    await client(seen, build).createSEOContentBlueprint({
      client_id: CLIENT,
      build_id: build,
      routes: [],
      business_facts: [],
    } as unknown as Parameters<SeoBuildIntelligenceHttpClient["createSEOContentBlueprint"]>[0]);
    const legs = seen.filter((entry) => entry.method === "POST");
    assert.equal(legs.length, 1);
    const header = legs[0].headers.get(SEO_BOT_BUILD_ECONOMICS_HEADERS.buildCeilingUsd);
    assert.ok(header, "the leg carries the ceiling header");
    assert.equal(header, formatBuildCeilingUsd(ledger.reserve.seo_bot));
    assert.equal(Number(header), Math.floor(ledger.reserve.seo_bot * 10_000) / 10_000);
    assert.ok(Number(header) > 0);
    // The evidence read is not a leg and is not admitted, so it carries no ceiling.
    const reads = seen.filter((entry) => entry.path === SEO_BOT_PROVIDER_ATTEMPTS_PATH);
    assert.ok(
      reads.every((entry) => !entry.headers.has(SEO_BOT_BUILD_ECONOMICS_HEADERS.buildCeilingUsd)),
    );
    ledger.endStage("redesign-content-authority", { ok: true, durationMs: 1 });
    ledger.finishRun("success");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("P-7: the ceiling is a decimal with at most 4 places, never above the reserve", () => {
  assert.equal(formatBuildCeilingUsd(0.5), "0.5");
  assert.equal(formatBuildCeilingUsd(0.123456), "0.1234");
  assert.equal(formatBuildCeilingUsd(2), "2");
  assert.throws(() => formatBuildCeilingUsd(0.00001), /ceiling/);
  assert.throws(() => formatBuildCeilingUsd(Number.NaN), /ceiling/);
});
