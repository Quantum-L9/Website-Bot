// L9_META: layer=test, role=production_fundamentals_independent_audit, status=active, version=1.0.0
//
// Campaign 10 independent audit of Website-Bot PR #407 (head 4543515), against
// docs/campaigns/campaign-10/PRODUCTION_FUNDAMENTALS_SPEC.md and the CTO answers
// of 2026-12-05. No real SEO-Bot is contacted. The auditor adds tests only.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { assertUrlAllowed, isForbiddenAddress } from "../../src/ingestion/UrlPolicy.js";
import {
  SEO_BOT_BUILD_ECONOMICS_HEADERS,
  SeoBuildIntelligenceHttpClient,
} from "../../src/intelligence/SeoBuildIntelligenceHttpClient.js";
import { specDigest } from "../../src/pipeline/ResumeTarget.js";
import { SpendLedger } from "../../src/pipeline/SpendLedger.js";
import { makeLandscape, makeSeoBlueprint, makeSeoRoute } from "./redesign-fixtures.js";
import { issuedFor, legIdentityOf } from "./seo-bot-leg-fixtures.js";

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
        ? issuedFor(makeSeoBlueprint(landscape, [makeSeoRoute("/", "/")]), legIdentityOf(init))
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

const leg = {
  client_id: CLIENT,
  routes: [],
  business_facts: [],
};

// AUDIT-407-1 (CTO ANSWER Q1, 2026-12-05). x-l9-build-ceiling-usd is the
// cumulative admitted SEO-Bot allowance for the build: the sum of the admitted
// per-leg reserves, the current leg included; monotonic; truncated to 4 places.
// SEO-Bot #214 checks the latest header against the build's cumulative spend,
// so a per-leg value refuses the later legs of an ordinary multi-leg build
// (a 5-route build reserves more at SEO-Bot than one leg's reserve). Two legs
// of the same kind are sized identically, so the second header must carry both.
void test("AUDIT-407-1: the ceiling header is the build's cumulative admitted SEO-Bot allowance", async () => {
  const root = mkdtempSync(join(tmpdir(), "audit-407-"));
  const build = `audit-407-${process.pid}`;
  try {
    const ledger = SpendLedger.open({
      buildId: build,
      clientId: CLIENT,
      mode: "local-proof",
      buildIntent: "REDESIGN_IMPROVE",
      specPath: "spec.yaml",
      specDigest: specDigest({ spec: "audit-407" }),
      rootDir: root,
      resume: false,
    });
    ledger.beginRun(false);
    ledger.beginStage("redesign-content-authority");
    const seen: Seen[] = [];
    const http = client(seen, build);
    type Request = Parameters<SeoBuildIntelligenceHttpClient["createSEOContentBlueprint"]>[0];
    await http.createSEOContentBlueprint({ ...leg, build_id: build } as unknown as Request);
    await http.createSEOContentBlueprint({ ...leg, build_id: build } as unknown as Request);
    const headers = seen
      .filter((entry) => entry.method === "POST")
      .map((entry) => Number(entry.headers.get(SEO_BOT_BUILD_ECONOMICS_HEADERS.buildCeilingUsd)));
    assert.equal(headers.length, 2);
    const [first, second] = headers;
    assert.ok(first > 0, "the first leg carries a ceiling");
    assert.ok(second > first, `monotonic: ${second} after ${first}`);
    // Cumulative over two identically sized legs, within 4-place truncation.
    assert.ok(second >= 2 * first - 0.0001, `cumulative: ${second} for two legs of ${first}`);
    ledger.endStage("redesign-content-authority", { ok: true, durationMs: 1 });
    ledger.finishRun("success");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// AUDIT-407-2 (CTO ANSWER Q1, IPv6 parity): multicast ff00::/8 is refused, as
// SEO-Bot's outbound guard refuses it.
void test("AUDIT-407-2: IPv6 multicast ff00::/8 is a forbidden address", () => {
  for (const address of ["ff02::1", "ff05::2", "ff0e::1"]) {
    assert.ok(isForbiddenAddress(address), `${address} is allowed`);
    assert.throws(() => assertUrlAllowed(`https://[${address}]/`), `${address} URL is allowed`);
  }
});
