// L9_META: layer=test, role=client_geography_contract, status=active, version=1.0.0
//
// What an operator declares about where a business works reaches SEO-Bot, the
// research and the baseline unchanged, and nothing is added to it.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { declaredMarkets } from "@quantum-l9/bot-interop";
import { parse } from "yaml";
import { buildFlatSpec } from "../../scripts/normalize-spec.js";
import {
  clientGeographyFromSpec,
  searchLocationFromSpec,
} from "../../src/intelligence/client-geography.js";
import { researchContextFromSpec } from "../../src/intelligence/research-context.js";
import type { BuildContext, DomainSpec } from "../../src/pipeline/BuildContext.js";
import { validateDomainSpec } from "../../src/pipeline/validateDomainSpec.js";
import { SEOBaselineStage } from "../../src/stages/SEOBaselineStage.js";

const yaml = (path: string) => parse(readFileSync(path, "utf-8"));
const source = (name: string) => yaml(`examples/${name}/domain_spec.source.yaml`);
const insurance = () => buildFlatSpec(source("supplemental-insurance-pros"));
const consulting = () => buildFlatSpec(source("quantum-ai-partners"));
const roofer = () => yaml("fixtures/safehavenrr-golden-spec.yaml") as DomainSpec;
const places = (spec: DomainSpec) =>
  declaredMarkets(clientGeographyFromSpec(spec).geography).map((market) => market.location_name);

void test("a state-based business keeps its model and all nine states", () => {
  const { geography, warnings } = clientGeographyFromSpec(insurance());
  assert.equal(geography.service_area_model, "state_based");
  assert.equal(geography.primary_state, "TN");
  assert.deepEqual([...geography.states_served].sort(), [
    "AL",
    "AR",
    "GA",
    "KY",
    "MO",
    "MS",
    "NC",
    "TN",
    "VA",
  ]);
  assert.deepEqual(warnings, []);
  assert.equal(researchContextFromSpec(insurance())?.service_area_model, "state_based");
  assert.equal(searchLocationFromSpec(insurance()), "Tennessee,United States");
  assert.equal(places(insurance()).length, 9);
});

void test("its placeholder address is no office", () => {
  assert.equal(insurance().geography.physical_locations, undefined);
  assert.deepEqual(clientGeographyFromSpec(insurance()).geography.physical_locations, []);
});

void test("a remote-first business is searched for in its country, and has no state", () => {
  const { geography } = clientGeographyFromSpec(consulting());
  assert.equal(geography.service_area_model, "remote_first");
  assert.equal(geography.primary_state, undefined);
  assert.deepEqual(geography.countries, ["US"]);
  assert.deepEqual(places(consulting()), ["United States"]);
});

void test("a city business keeps its city and named service areas; none becomes an office", () => {
  const { geography } = clientGeographyFromSpec(roofer());
  assert.deepEqual(geography.primary_city, { city: "Charlotte", state: "NC" });
  assert.ok(geography.service_areas.some((area) => area.name === "Ballantyne"));
  assert.deepEqual(geography.physical_locations, []);
  // Declared local, it is searched for from its city; the areas without a state are not located.
  const local = roofer();
  local.business_facts = { ...local.business_facts, service_area_model: "local" };
  assert.equal(searchLocationFromSpec(local), "Charlotte,North Carolina,United States");
  // It declares no model, so its state represents it.
  assert.equal(searchLocationFromSpec(roofer()), "North Carolina,United States");
});

void test("every declared state is searched for by its own name", () => {
  // Kentucky, Mississippi, Arkansas and Missouri all became "United States" before.
  for (const [code, name] of [
    ["KY", "Kentucky"],
    ["MS", "Mississippi"],
    ["AR", "Arkansas"],
    ["MO", "Missouri"],
  ]) {
    const spec = insurance();
    spec.geography = { primary_state: code, states: [code] };
    assert.equal(searchLocationFromSpec(spec), `${name},United States`);
  }
});

void test("a place that is not understood is named, and never becomes the whole country", () => {
  const spec = insurance();
  spec.geography = { primary_state: "Ontario", states: ["Ontario"] };
  spec.business_facts = { ...spec.business_facts, service_area_model: "nationwide" };
  const { geography, warnings } = clientGeographyFromSpec(spec);
  assert.deepEqual(geography.countries, []);
  assert.equal(geography.service_area_model, undefined);
  assert.ok(warnings.some((warning) => warning.includes('"nationwide" is not one of')));
  assert.ok(warnings.some((warning) => warning.includes('"Ontario" is not a US state')));
  assert.throws(() => searchLocationFromSpec(spec), /SEARCH_MARKET_UNRESOLVED/);
});

void test("an office is carried only when the operator declared its city and state", () => {
  const nested = source("supplemental-insurance-pros") as {
    domain_spec: { geography: Record<string, unknown> };
  };
  nested.domain_spec.geography.physical_locations = [
    { address: "1 Main St", city: "Nashville", state: "TN" },
    { address: "2 Main St" },
    { address: "{{ADDRESS_PLACEHOLDER}}", city: "Memphis", state: "TN" },
  ];
  const spec = buildFlatSpec(nested);
  assert.deepEqual(spec.geography.physical_locations, [{ city: "Nashville", state: "TN" }]);
  assert.deepEqual(validateDomainSpec(spec, "declared office").geography, spec.geography);
  assert.deepEqual(clientGeographyFromSpec(spec).geography.physical_locations, [
    { city: "Nashville", state: "TN" },
  ]);
  for (const declared of [[{ city: "{{CITY}}", state: "TN" }], ["Nashville"], [null], "TN"]) {
    spec.geography.physical_locations = declared as never;
    const reading = clientGeographyFromSpec(spec);
    assert.deepEqual(reading.geography.physical_locations, []);
    assert.equal(reading.warnings.length, 1);
  }
});

void test("the SEO baseline is read in the client's market, and not at all without one", async (t) => {
  const saved = { ...process.env };
  t.after(() => {
    process.env = saved;
  });
  process.env.DATAFORSEO_LOGIN = "login";
  process.env.DATAFORSEO_PASSWORD = "password";
  const sent: Array<{ keyword: string; location_name?: string; location_code?: number }> = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: { body: string }) => {
    sent.push(...JSON.parse(init.body));
    return new Response("{}", { status: 500 });
  });
  const run = async (spec: DomainSpec) => {
    const ctx = { domainSpec: spec, dryRun: false, qualityEvidence: {} } as unknown as BuildContext;
    await new SEOBaselineStage().run(ctx);
    return ctx.qualityEvidence.seoBaseline;
  };
  await run(insurance());
  assert.ok(sent.length > 0);
  for (const task of sent) {
    assert.equal(task.location_name, "Tennessee,United States");
    assert.equal(task.location_code, undefined);
  }
  sent.length = 0;
  const unknown = insurance();
  unknown.geography = { primary_state: "Ontario", states: ["Ontario"] };
  assert.equal(await run(unknown), "failed");
  assert.deepEqual(sent, []);
});
