// L9_META: layer=test, role=c10_research_port, status=active, version=1.0.0
//
// Campaign 10 F-003 / F-006 (docs/campaigns/campaign-10/RESEARCH_PORT_SPEC.md).
// F-003: Website-Bot never sends a route-title or nav-label research seed and
// forwards the spec's client authority instead, as `research_context`
// (l9.research-context/v1, CTO interface decision 2026-12-04). F-006: the client's own
// domains, from verified spec identity only, travel with the request and can
// never become a donor, selected or replacement. The stage runs against the
// committed, sealed competitive-landscape fixture of the REDESIGN replay,
// loaded unchanged; only the spec (the stage's input) varies.
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import type { CompetitiveLandscapeArtifact } from "@quantum-l9/bot-interop";
import { parse } from "yaml";
import type { DonorIngestionRequest } from "../../src/intelligence/DonorIngestion.js";
import {
  declaredSeedQueries,
  isOwnDomain,
  operatorExclusionsFromSpec,
  RESEARCH_CONTEXT_SCHEMA,
  researchContextFromSpec,
} from "../../src/intelligence/research-context.js";
import { SeoBuildIntelligenceHttpClient } from "../../src/intelligence/SeoBuildIntelligenceHttpClient.js";
import type {
  CompetitiveLandscapeRequest,
  SeoBuildIntelligencePort,
} from "../../src/intelligence/SeoBuildIntelligencePort.js";
import type { BuildContext, DomainSpec } from "../../src/pipeline/BuildContext.js";
import { clientAssetRoot } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  acquireAcceptedDonors,
  CompetitiveIntelligenceStage,
  qualifiedDonorCandidates,
} from "../../src/stages/CompetitiveIntelligenceStage.js";
import { makeDonorEvidence, makeLandscape } from "./redesign-fixtures.js";

const ROOT = resolve(import.meta.dirname, "../..");
const RECORDED_LANDSCAPE = resolve(ROOT, "fixtures/replay/seo-bot/03-competitive-landscape.json");
const REPLAY_SPEC = resolve(ROOT, "fixtures/replay/replay-spec.yaml");

function recordedLandscape(): CompetitiveLandscapeArtifact {
  const recorded = JSON.parse(readFileSync(RECORDED_LANDSCAPE, "utf8")) as {
    body: CompetitiveLandscapeArtifact;
  };
  return recorded.body;
}

/** The replay spec, as an independent copy the test may vary. */
function replaySpec(): DomainSpec {
  return parse(readFileSync(REPLAY_SPEC, "utf8")) as DomainSpec;
}

const SENTINEL = "c10-research-port: stop after donor acquisition";

interface Run {
  request?: CompetitiveLandscapeRequest;
  ingested: string[];
  ctx: BuildContext;
  error?: unknown;
}

async function runStage(spec: DomainSpec): Promise<Run> {
  const landscape = recordedLandscape();
  const ctx = {
    buildId: landscape.build_id,
    clientId: landscape.client_id,
    dryRun: false,
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    resume: false,
    domainSpec: spec,
    stageResults: new Map(),
    seoBuildIntelligencePreflight: { status: "ready" },
    // Pattern harvest is the first model call after donor acquisition; the
    // F-003/F-006 surface is complete by then, so the run stops there.
    llm: {
      async strategize() {
        throw new Error(SENTINEL);
      },
    },
  } as unknown as BuildContext;
  rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
  // The port is injected; these only satisfy the stage's configuration guard.
  process.env.SEO_BOT_URL = "https://seo-bot.invalid";
  process.env.SEO_BOT_API_KEY = "shared-test-key";
  const run: Run = { ingested: [], ctx };
  const port: SeoBuildIntelligencePort = {
    async preflight() {
      return { status: "ready", produced_at: "2026-12-04T00:00:00.000Z" } as never;
    },
    async createCompetitiveLandscape(request) {
      run.request = structuredClone(request);
      return landscape;
    },
    async createSEOContentBlueprint() {
      throw new Error("unused");
    },
    async createStructuredContent() {
      throw new Error("unused");
    },
  };
  try {
    await new CompetitiveIntelligenceStage(
      () => port,
      () => ({
        async ingest(request: DonorIngestionRequest) {
          run.ingested.push(request.domain);
          return makeDonorEvidence(request.domain);
        },
        async close() {},
      }),
    ).run(ctx);
  } catch (error) {
    run.error = error;
  } finally {
    rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
  }
  return run;
}

void test("F-003: with no declared keywords, no route-title or nav-label seed is sent", async () => {
  const spec = replaySpec();
  delete spec.seo_contract?.target_keywords;
  spec.business_facts = {
    service_lines: ["drain cleaning", "water heater repair"],
    decision_makers: ["homeowners"],
  };
  spec.routes = spec.routes.map((route, index) =>
    index === 0
      ? { ...route, purpose: "Show homeowners which plumbing problems we fix and how fast" }
      : route,
  );
  const run = await runStage(spec);

  const request = run.request;
  assert.ok(request, "the landscape request was sent");
  // With a research context, no seed_queries are sent at all.
  assert.equal(request.seed_queries, undefined);
  const seeds: readonly string[] = request.seed_queries ?? [];
  const navLabels = spec.routes.map((route) => route.title.toLowerCase());
  for (const seed of seeds) {
    for (const label of navLabels)
      assert.ok(
        !seed.toLowerCase().includes(label),
        `seed ${seed} derives from nav label ${label}`,
      );
  }
  assert.deepEqual(seeds, []);
  // The spec's client authority travels instead, as l9.research-context/v1.
  const context = request.research_context;
  assert.ok(context, "research_context is sent");
  assert.equal(context.schema, RESEARCH_CONTEXT_SCHEMA);
  assert.deepEqual(context.offers, ["drain cleaning", "water heater repair"]);
  assert.deepEqual(context.audience, ["homeowners"]);
  assert.ok(context.business_facts.some((fact) => fact.key === "business_name"));
  // Only routes with a purpose; the title travels as `label`, for SEO-Bot to
  // reject nav-label seeds, never as a seed.
  assert.deepEqual(context.routes, [
    {
      route_id: "/",
      purpose: "Show homeowners which plumbing problems we fix and how fast",
      label: "Home",
    },
  ]);
  // Never inferred from the niche or vertical.
  assert.equal(context.service_area_model, undefined);
});

void test("F-003: with a research context, declared keywords are not sent as seeds", async () => {
  const spec = replaySpec();
  spec.business_facts = { service_lines: ["drain cleaning"] };
  const run = await runStage(spec);
  assert.ok(run.request?.research_context);
  assert.equal(run.request?.seed_queries, undefined);
});

void test("F-003: legacy path — without a research context, declared keywords are the only seeds", async () => {
  const run = await runStage(replaySpec());
  assert.deepEqual(run.request?.seed_queries, ["plumber raleigh nc", "drain cleaning raleigh"]);
});

void test("F-006: the request carries the client's own domains from spec identity", async () => {
  const run = await runStage(replaySpec());
  assert.deepEqual(run.request?.operator_exclusions, ["replay-plumbing.example"]);
});

void test("F-006: control — the recorded rank-1 domain is a donor when it is not the client's", async () => {
  const run = await runStage(replaySpec());
  assert.equal(new Set(run.ingested).has("donor-0.plumbing.example"), true);
  assert.equal(run.ctx.acceptedDonors?.length, 10);
  assert.match(String((run.error as Error | undefined)?.message), new RegExp(SENTINEL));
});

void test("F-006: an own domain at rank 1 of the recorded landscape never becomes a donor", async () => {
  const spec = replaySpec();
  // The client's verified canonical origin is the domain the recorded SERP
  // ranks first. Only the spec changes; the sealed fixture is untouched.
  spec.seo_contract = { ...spec.seo_contract, site_url: "https://www.donor-0.plumbing.example/" };
  const run = await runStage(spec);

  assert.deepEqual(run.request?.operator_exclusions, [
    "donor-0.plumbing.example",
    "www.donor-0.plumbing.example",
  ]);
  assert.equal(
    new Set(run.ingested).has("donor-0.plumbing.example"),
    false,
    "own domain was never crawled",
  );
  // The recorded pool has exactly ten domains, so excluding the client's own
  // leaves nine. Qualification is not weakened to hit the count: the build
  // reports insufficiency instead of accepting the client's site.
  assert.ok(run.error instanceof BuildError);
  assert.equal(run.error.code, "COMPETITIVE_EVIDENCE_INCOMPLETE");
  assert.equal(run.ctx.acceptedDonors, undefined);
});

void test("F-006: replacement selection skips own domains and keeps competitors eligible", async () => {
  const landscape = makeLandscape({ extraDomains: ["competitor-x.example.com"] });
  const own = ["donor-0.example.com"];
  const pool = new Set(
    qualifiedDonorCandidates(landscape, own).map((candidate) => candidate.domain),
  );
  assert.equal(pool.has("donor-0.example.com"), false);
  assert.equal(pool.has("competitor-x.example.com"), true);

  const ingested: string[] = [];
  const accepted = await acquireAcceptedDonors(
    landscape,
    {
      async ingest(request) {
        ingested.push(request.domain);
        return makeDonorEvidence(request.domain);
      },
      async close() {},
    },
    resolve(ROOT, ".tmp-c10-research-port"),
    3,
    own,
  );
  assert.equal(accepted.length, 10);
  assert.equal(new Set(ingested).has("donor-0.example.com"), false);
  assert.ok(accepted.some((donor) => donor.domain === "competitor-x.example.com"));
});

void test("F-006: own-domain matching covers www and subdomains, never look-alikes", () => {
  const own = ["acme.com", "www.acme.com"];
  assert.equal(isOwnDomain("acme.com", own), true);
  assert.equal(isOwnDomain("WWW.Acme.com", own), true);
  assert.equal(isOwnDomain("shop.acme.com", own), true);
  assert.equal(isOwnDomain("notacme.com", own), false);
  assert.equal(isOwnDomain("acme.com.evil.example", own), false);
});

void test("F-006: exclusions come from site_url and the source site only; nothing is invented", () => {
  const base = replaySpec();
  const none = { ...base, seo_contract: {} } as DomainSpec;
  assert.deepEqual(operatorExclusionsFromSpec(none), []);

  const both = {
    ...base,
    seo_contract: { site_url: "https://WWW.Acme.com:443/about?x=1" },
    assets: { sourceSite: { url: "http://legacy.acme-old.example/", enabled: false } },
  } as DomainSpec;
  assert.deepEqual(operatorExclusionsFromSpec(both), [
    "acme.com",
    "legacy.acme-old.example",
    "www.acme.com",
  ]);

  const invalid = { ...base, seo_contract: { site_url: "not a url" } } as DomainSpec;
  assert.deepEqual(operatorExclusionsFromSpec(invalid), []);
});

void test("F-003: the research context maps only DomainSpec authority", () => {
  const spec = {
    ...replaySpec(),
    vertical: "national_enterprise_software",
    seo_contract: { target_keywords: ["  a b ", "A B", "", "c"] },
    business_facts: {
      service_lines: ["drain cleaning", "Drain Cleaning", " leak detection "],
      decision_makers: ["facility_manager"],
      warranty_years: 5,
      licensed: true,
    },
    value_proposition: {
      status: "draft",
      target_customer: ["homeowners"],
      problem: ["leaks"],
      outcome: ["dry homes"],
      mechanism: ["same-day repair"],
      differentiators: ["licensed"],
      reasons_to_believe: [],
      boundaries: [],
    },
  } as DomainSpec;
  assert.deepEqual(declaredSeedQueries(spec), ["a b", "c"]);
  const context = researchContextFromSpec(spec);
  assert.ok(context);
  assert.deepEqual(context.offers, ["drain cleaning", "leak detection"]);
  assert.deepEqual(context.audience, ["facility_manager", "homeowners"]);
  const facts = new Map(context.business_facts.map((fact) => [fact.key, fact.value]));
  assert.equal(facts.get("warranty_years"), "5");
  assert.equal(facts.get("licensed"), "true");
  assert.equal(facts.get("service_lines"), "drain cleaning; Drain Cleaning; leak detection");
  for (const fact of context.business_facts) assert.equal(typeof fact.value, "string");
  // The replay routes state no purpose, so none is sent; titles never stand in.
  assert.deepEqual(context.routes, []);
  // A national-sounding vertical does not produce an area model.
  assert.equal(context.service_area_model, undefined);
});

void test("F-003: service_area_model only when the spec declares a valid one", () => {
  const base = { ...replaySpec(), business_facts: { service_lines: ["x"] } } as DomainSpec;
  const declared = {
    ...base,
    business_facts: { service_lines: ["x"], service_area_model: "remote_first" },
  } as DomainSpec;
  assert.equal(researchContextFromSpec(declared)?.service_area_model, "remote_first");
  const invalid = {
    ...base,
    business_facts: { service_lines: ["x"], service_area_model: "nationwide" },
  } as DomainSpec;
  assert.equal(researchContextFromSpec(invalid)?.service_area_model, undefined);
});

void test("F-003: no declared offer means no research context; nothing is invented", () => {
  const spec = { ...replaySpec(), business_facts: { core_offer: "plumbing" } } as DomainSpec;
  assert.equal(researchContextFromSpec(spec), undefined);
});

void test("F-003: the research context respects l9.research-context/v1 bounds", () => {
  const many = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}-${i}`);
  const facts: Record<string, string> = { service_lines: "", decision_makers: "" };
  for (const key of many(60, "fact")) facts[key] = "v";
  const spec = {
    ...replaySpec(),
    business_facts: { ...facts, service_lines: many(25, "offer"), decision_makers: many(15, "dm") },
  } as unknown as DomainSpec;
  const context = researchContextFromSpec(spec);
  assert.ok(context);
  assert.equal(context.offers.length, 20);
  assert.equal(context.audience.length, 10);
  assert.equal(context.business_facts.length, 50);
});

void test("no client-specific literal is in the files this lane changed", () => {
  for (const file of [
    "src/intelligence/research-context.ts",
    "src/stages/CompetitiveIntelligenceStage.ts",
    "src/intelligence/SeoBuildIntelligencePort.ts",
    "src/intelligence/SeoBuildIntelligenceHttpClient.ts",
  ]) {
    const text = readFileSync(resolve(ROOT, file), "utf8").toLowerCase();
    for (const literal of ["quantumaipartners", "quantum ai partners", "qap"])
      assert.ok(!text.includes(literal), `${file} contains ${literal}`);
  }
});

/* ── HTTP adapter: the actual request body ─────────────────────────────────── */

function adapterRequest(
  seedQueries: string[],
  businessFacts?: DomainSpec["business_facts"],
): CompetitiveLandscapeRequest {
  const spec = { ...replaySpec(), ...(businessFacts ? { business_facts: businessFacts } : {}) };
  const researchContext = researchContextFromSpec(spec);
  return {
    client_id: "replay-plumbing",
    build_id: "replay-build",
    market: { niche: "plumbing", country: "US", language: "English", device: "desktop" },
    seed_queries: seedQueries,
    ...(researchContext ? { research_context: researchContext } : {}),
    operator_exclusions: operatorExclusionsFromSpec(spec),
    desired_donor_count: 10,
  };
}

function capturingClient(seen: Array<{ url: string; body: unknown }>) {
  const mock = async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), body: JSON.parse(String(init?.body ?? "null")) });
    return new Response(JSON.stringify(recordedLandscape()), { status: 200 });
  };
  return new SeoBuildIntelligenceHttpClient(
    "https://seo-bot.invalid",
    "shared-test-key",
    mock as typeof fetch,
    mock as typeof fetch,
  );
}

void test("adapter: with neither declared seeds nor a research context it refuses before any request", async () => {
  const seen: Array<{ url: string; body: unknown }> = [];
  await assert.rejects(
    capturingClient(seen).createCompetitiveLandscape(adapterRequest([])),
    (error: unknown) =>
      error instanceof BuildError && error.code === "COMPETITIVE_INTELLIGENCE_REQUIRED",
  );
  assert.equal(seen.length, 0, "no unseeded landscape is bought");
});

void test("adapter: the request body sends only declared seeds, never a route title", async () => {
  const seen: Array<{ url: string; body: unknown }> = [];
  await capturingClient(seen).createCompetitiveLandscape(adapterRequest(["plumber raleigh nc"]));
  assert.equal(seen.length, 1);
  const body = seen[0]?.body as { seed_queries: Array<{ query: string }> };
  assert.deepEqual(
    body.seed_queries.map((seed) => seed.query),
    ["plumber raleigh nc"],
  );
});

void test("adapter: the request body carries operator_exclusions and research_context", async () => {
  const seen: Array<{ url: string; body: unknown }> = [];
  await capturingClient(seen).createCompetitiveLandscape(
    adapterRequest([], { service_lines: ["drain cleaning"] }),
  );
  assert.equal(seen.length, 1);
  const body = seen[0]?.body as {
    seed_queries: unknown[];
    operator_exclusions?: string[];
    research_context?: { schema: string; offers: string[] };
  };
  assert.equal(body.seed_queries, undefined, "no seed_queries and no intent with a context");
  assert.deepEqual(body.operator_exclusions, ["replay-plumbing.example"]);
  assert.equal(body.research_context?.schema, "l9.research-context/v1");
  assert.deepEqual(body.research_context?.offers, ["drain cleaning"]);
});
