// L9_META: layer=test, role=domain_spec_fail_early_contract, status=active, version=1.0.0
//
// Campaign 8 lane WB-3 (RC5): a spec that cannot be built fails in
// validation, with a named error, before any provider or SEO-Bot call. Each
// case below used to pass validation and fail only after the paid content
// calls (unknown component, missing site_url) or reach SEO-Bot malformed
// (business_facts collisions and values, route_targets slug form).

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { stringify } from "yaml";
import { verifiedBusinessFactsFromSpec } from "../../src/intelligence/verified-business-facts.js";
import type { DomainSpec } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { PipelineRunner, type Stage } from "../../src/pipeline/PipelineRunner.js";
import {
  GENERATED_FACT_IDS,
  NAV_LABEL_MAX_WORDS,
  validateDomainSpec,
} from "../../src/pipeline/validateDomainSpec.js";
import type { WebsiteFactoryLLM } from "../../src/services/llm.js";
import { DomainSpecLoaderStage } from "../../src/stages/DomainSpecLoaderStage.js";
import { wordCount } from "../../src/validation/site-quality/checks.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

process.env.BUILD_DB_PATH ??= join(mkdtempSync(join(tmpdir(), "wb-fail-early-db-")), "build.db");

function baseSpec(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    client_id: "test-client",
    business_name: "Test Roofing Co",
    vertical: "roofing",
    geography: { states: ["NC"], primary_state: "NC" },
    design: { status: "resolved" },
    routes: [
      { slug: "/", title: "Home", components: ["hero"] },
      { slug: "/services", title: "Services", components: ["services_overview", "faq"] },
    ],
    seo_contract: { site_url: "https://example.com" },
    ...overrides,
  };
}

const rejects = (spec: Record<string, unknown>, pattern: RegExp, options = {}) =>
  assert.throws(
    () => validateDomainSpec(spec, "test.yaml", options),
    (error: unknown) =>
      error instanceof BuildError &&
      error.code === "VALIDATION_FAILED" &&
      pattern.test(error.message),
  );

/** Each bad-spec case with the named error it must fail with. */
const BAD_SPECS: readonly { name: string; spec: Record<string, unknown>; error: RegExp }[] = [
  {
    name: "a component requesting a composition the template has no section for",
    spec: baseSpec({
      routes: [{ slug: "/", title: "Home", components: ["hero", "video-carousel"] }],
    }),
    error:
      /unknown-component: routes\[0\]\.components\[1\] "video-carousel" requests a video composition/,
  },
  {
    name: "a component matching more than one registered section",
    spec: baseSpec({
      routes: [{ slug: "/", title: "Home", components: ["hero", "faq-cta"] }],
    }),
    error:
      /unknown-component: routes\[0\]\.components\[1\] "faq-cta" matches more than one registered section \(faq, cta\)/,
  },
  {
    name: "a top-level route title longer than a navigation label may be",
    spec: baseSpec({
      routes: [
        { slug: "/", title: "Home", components: ["hero"] },
        {
          slug: "/services",
          title: "Roof Repair and Replacement Services Near You",
          components: ["services_overview"],
        },
      ],
    }),
    error:
      /nav-title-too-long: routes\[1\]\.title "Roof Repair and Replacement Services Near You" has 7 words; it becomes a primary navigation label, which the rendered-site checker caps at 5/,
  },
  {
    name: "a route with an empty component list",
    spec: baseSpec({ routes: [{ slug: "/", title: "Home", components: [] }] }),
    error: /empty-components: routes\[0\]\.components is empty/,
  },
  {
    name: "a business_facts key that collides with a generated fact id",
    spec: baseSpec({ business_facts: { phone: "(704) 555-0100" } }),
    error: /business-fact-id-collision: business_facts\.phone becomes fact fact-phone/,
  },
  {
    name: "a nested business_facts value",
    spec: baseSpec({ business_facts: { warranty: { years: 10 } } }),
    error: /business-fact-value-invalid: business_facts\.warranty is a object/,
  },
  {
    name: "a null business_facts value",
    spec: baseSpec({ business_facts: { license: null } }),
    error: /business-fact-value-invalid: business_facts\.license is null/,
  },
  {
    name: "a route_targets target_page that matches a slug only after normalization",
    spec: baseSpec({
      seo_contract: {
        site_url: "https://example.com",
        route_targets: [
          {
            cluster_name: "roof repair",
            intent: "commercial",
            keywords: ["roof repair"],
            target_page: "/services/",
          },
        ],
      },
    }),
    error:
      /route-target-slug-form: seo_contract\.route_targets\[0\]\.target_page "\/services\/" matches route "\/services" only after normalization/,
  },
];

for (const { name, spec, error } of BAD_SPECS) {
  void test(`validation rejects ${name} with a named error`, () => {
    rejects(spec, error);
  });
}

void test("a spec's language must be a tag a browser can resolve; a spec without one is accepted", () => {
  for (const language of [undefined, "en", "es-MX", "zh-Hans"])
    assert.doesNotThrow(() =>
      validateDomainSpec(baseSpec(language === undefined ? {} : { language }), "test.yaml"),
    );
  for (const language of ["", "English", "en_US", "e", 7, 'en" onload="x'])
    rejects(baseSpec({ language }), /language, when present, must be a BCP 47 tag/);
});

void test("validation rejects a missing site_url in every mode that assembles a site", () => {
  const spec = baseSpec({ seo_contract: undefined });
  for (const mode of ["local-proof", "publish-proof", "end-to-end"] as const) {
    rejects(spec, new RegExp(`missing-site-url: ${mode} mode assembles the site`), {
      mode,
      env: {},
    });
  }
});

void test("site_url is not required in plan mode, when SITE_URL is set, or when no mode is named", () => {
  const spec = baseSpec({ seo_contract: undefined });
  validateDomainSpec(spec, "test.yaml", { mode: "plan", env: {} });
  validateDomainSpec(spec, "test.yaml", {
    mode: "local-proof",
    env: { SITE_URL: "https://example.com" },
  });
  validateDomainSpec(spec, "test.yaml");
});

void test("buildable component names still validate: registered, layout, token-mapped and generic prose", () => {
  validateDomainSpec(
    baseSpec({
      routes: [
        {
          slug: "/",
          title: "Home",
          components: ["hero", "editorial", "faq-preview", "storm-damage-callout", "trust_bar"],
        },
      ],
    }),
    "test.yaml",
  );
});

void test("nav titles of up to five words, nested routes and noindex routes still validate", () => {
  validateDomainSpec(
    baseSpec({
      routes: [
        { slug: "/", title: "Home", components: ["hero"] },
        {
          slug: "/services",
          title: "Roof Repair & Storm Damage",
          components: ["services_overview"],
        },
        {
          slug: "/services/storm-damage",
          title: "Storm Damage Roof Repair for Charlotte Homeowners",
          components: ["hero"],
        },
        {
          slug: "/thank-you",
          title: "Thank You for Requesting Your Free Inspection",
          components: ["confirmation"],
          noindex: true,
        },
      ],
    }),
    "test.yaml",
  );
});

void test("the nav title limit is the rendered-site checker's own", () => {
  assert.equal(NAV_LABEL_MAX_WORDS, 5);
  assert.equal(wordCount("Roof Repair & Storm Damage"), 4, "symbols are not words");
});

void test("well-formed business_facts and an exact target_page still validate", () => {
  validateDomainSpec(
    baseSpec({
      business_facts: {
        hours: "24/7",
        warranty_years: 10,
        free_inspection: true,
        brands: ["GAF", "Owens Corning"],
        business_name: "Test Roofing Co",
      },
      seo_contract: {
        site_url: "https://example.com",
        route_targets: [
          {
            cluster_name: "roof repair",
            intent: "commercial",
            keywords: ["roof repair"],
            target_page: "/services",
          },
        ],
      },
    }),
    "test.yaml",
  );
});

void test("GENERATED_FACT_IDS is exactly the ids verifiedBusinessFactsFromSpec derives from first-class fields", () => {
  const spec = validateDomainSpec(
    baseSpec({
      seo_contract: {
        site_url: "https://example.com",
        phone: "+17045550100",
        contact_email: "hello@example.com",
      },
    }),
    "test.yaml",
  ) as DomainSpec;
  const derived = verifiedBusinessFactsFromSpec(spec).map((fact) => fact.fact_id);
  assert.deepEqual([...derived].sort(), [...GENERATED_FACT_IDS].sort());
});

/** Counts every provider call and every outbound HTTP request. */
function spyLLM(): WebsiteFactoryLLM & { calls: number } {
  const llm = {
    calls: 0,
    async generateContent() {
      llm.calls += 1;
      return "ok";
    },
    async designReasoning() {
      llm.calls += 1;
      return "ok";
    },
    async generateSchema() {
      llm.calls += 1;
      return "ok";
    },
    async validateLayout() {
      llm.calls += 1;
      return "ok";
    },
    async strategize() {
      llm.calls += 1;
      return "ok";
    },
    recordUsage() {},
    flushUsage: () => [],
  };
  return llm;
}

/** Stands in for the paid stages after the loader: one LLM call and one SEO-Bot request. */
function paidStage(counter: { runs: number }): Stage {
  return {
    name: "paid-after-loader",
    version: "1.0.0",
    evidence: { inputs: () => [], outputs: () => [], resumable: false, externalMutation: false },
    async run(ctx) {
      counter.runs += 1;
      await ctx.llm.generateContent("prompt");
      await fetch("http://seo-bot.invalid/v1/build-intelligence", { method: "POST" });
    },
  };
}

void test("a bad spec stops the pipeline at the spec loader with zero provider and zero SEO-Bot calls", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wb-fail-early-spec-"));
  const realFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = (async () => {
    fetches += 1;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    for (const { name, spec, error } of BAD_SPECS) {
      const ctx = fixtureContext();
      const llm = spyLLM();
      const counter = { runs: 0 };
      const specPath = join(dir, "spec.yaml");
      writeFileSync(specPath, stringify({ ...spec, client_id: ctx.clientId }));
      try {
        ctx.llm = llm;
        const runner = new PipelineRunner()
          .register(new DomainSpecLoaderStage(specPath))
          .register(paidStage(counter));
        await assert.rejects(
          () => runner.run(ctx),
          (failure: unknown) =>
            failure instanceof BuildError &&
            failure.code === "VALIDATION_FAILED" &&
            error.test(failure.message),
          name,
        );
        assert.equal(counter.runs, 0, `${name}: no stage after the loader ran`);
        assert.equal(llm.calls, 0, `${name}: no provider call`);
      } finally {
        cleanupContext(ctx);
      }
    }
    assert.equal(fetches, 0, "no SEO-Bot or other HTTP request");
  } finally {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});
