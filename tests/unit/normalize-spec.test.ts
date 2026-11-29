// L9_META: layer=test, role=unit, status=active, version=1.1.0
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse, stringify } from "yaml";
import { buildFlatSpec, NormalizeSpecError } from "../../scripts/normalize-spec.js";
import { validateDomainSpec } from "../../src/pipeline/validateDomainSpec.js";

const VALID_VALUE_PROPOSITION = {
  status: "locked",
  target_customer: ["technical buyers"],
  problem: ["integration risk"],
  outcome: ["working AI systems"],
  mechanism: ["engineering delivery"],
  differentiators: ["systems discipline"],
  reasons_to_believe: ["engineering depth"],
  boundaries: ["no guaranteed outcomes"],
};

function rich(overrides: Record<string, unknown> = {}) {
  return {
    domain_spec: {
      metadata: { spec_id: "test-client", version: "1.1.0" },
      identity: {
        business_name: "Test Co",
        legal_name: "Test Company LLC",
        canonical_url: "https://test.example.com",
        brand_positioning: {
          one_liner: "Grounded test positioning",
          primary_value: "Grounded value",
        },
      },
      market: {
        niche: "ai_consulting",
        competitive_angle: "Grounded angle",
        buying_triggers: ["integration_backlog"],
        objections: ["integration_risk"],
      },
      audience: {
        decision_makers: ["cto"],
        pain_points: ["integration_risk"],
        trust_requirements: ["engineering_depth"],
      },
      offer: {
        core_offer: "AI systems",
        service_lines: [{ name: "AI Strategy" }],
        deliverables: ["roadmap"],
      },
      value_proposition: { ...VALID_VALUE_PROPOSITION },
      conversion: {
        primary_conversion: { label: "Book an Intro Call" },
        secondary_conversions: [{ label: "Email Us" }],
        cta_library: ["Book an Intro Call", "Email Us"],
      },
      authority: { credibility_claims: [] },
      geography: { service_area_model: "remote_first", primary_regions: ["US"] },
      content: {
        content_tone: { banned_claims: ["guaranteed_roi"] },
        required_pages: [
          {
            path: "/",
            template: "homepage",
            purpose: "Convert qualified buyers",
            priority: 1,
          },
        ],
        page_templates: [{ template_name: "homepage", required_sections: ["hero"] }],
      },
      seo: {
        primary_keyword_cluster: {
          cluster_name: "test",
          target_page: "/",
          intent: "service_provider",
          keywords: ["ai consulting"],
        },
        secondary_keyword_clusters: [],
        metadata_rules: { title_pattern: "T", description_pattern: "D" },
        schema_rules: ["Organization"],
        internal_linking_rules: { hub_pages: ["/"], spoke_pages: [], prohibited_links: [] },
      },
      design: {
        design_status: "placeholder",
        brand_tokens: {
          colors: "{{COLOR_TOKENS_PLACEHOLDER}}",
          typography: "{{TYPOGRAPHY_PLACEHOLDER}}",
        },
      },
      ...overrides,
    },
  };
}

test("semantic compiler derives executable first-party authority", () => {
  const flat = buildFlatSpec(rich());
  assert.equal(flat.business_facts?.legal_name, "Test Company LLC");
  assert.equal(flat.business_facts?.core_offer, "AI systems");
  assert.deepEqual(flat.business_facts?.service_lines, ["AI Strategy"]);
  assert.equal(flat.value_proposition?.differentiators[0], "systems discipline");
  assert.equal(flat.conversion_authority?.primary_action, "Book an Intro Call");
  assert.deepEqual(flat.content_guardrails?.forbidden_claims, ["guaranteed_roi"]);
  assert.equal(flat.routes[0].purpose, "Convert qualified buyers");
  assert.equal(flat.routes[0].template, "homepage");
  assert.equal(flat.routes[0].priority, 1);
  assert.deepEqual(flat.seo_contract?.route_targets?.[0], {
    cluster_name: "test",
    target_page: "/",
    intent: "service_provider",
    keywords: ["ai consulting"],
  });
  assert.equal(flat.semantic_provenance?.compiler_version, "1.1.0");
  assert.ok(flat.semantic_provenance?.runtime_authority_paths.includes("offer"));
  assert.doesNotThrow(() => validateDomainSpec(flat, "semantic-compiler"));
});

test("v1.1 requires an explicit grounded value proposition", () => {
  assert.throws(
    () => buildFlatSpec(rich({ value_proposition: undefined })),
    /value_proposition is required/,
  );
});

test("unknown value_proposition.status is rejected, never coerced to locked", () => {
  for (const status of ["approved", "LOCKED", "Draft", "", undefined, null, 1]) {
    assert.throws(
      () => buildFlatSpec(rich({ value_proposition: { ...VALID_VALUE_PROPOSITION, status } })),
      /value_proposition\.status must be one of locked\|draft/,
      `expected rejection for status ${JSON.stringify(status)}`,
    );
  }
});

test("an explicit draft value proposition stays draft", () => {
  const flat = buildFlatSpec(
    rich({ value_proposition: { ...VALID_VALUE_PROPOSITION, status: "draft" } }),
  );
  assert.equal(flat.value_proposition?.status, "draft");
});

test("new unclassified source fields fail closed", () => {
  assert.throws(
    () => buildFlatSpec(rich({ surprise_semantics: { silent_loss: true } })),
    /UNMAPPED_SOURCE_FIELD: surprise_semantics\.silent_loss/,
  );
});

test("semantic compiler never promotes placeholders into business authority", () => {
  const flat = buildFlatSpec(
    rich({
      authority: {
        credibility_claims: ["Licensed"],
        licenses: [
          {
            license_type: "test",
            states: ["US"],
            license_number: "{{LICENSE_PLACEHOLDER}}",
          },
        ],
      },
    }),
  );
  assert.equal(flat.business_facts?.licenses, undefined);
  assert.deepEqual(flat.business_facts?.credibility_claims, ["Licensed"]);
});

test("resolved license facts preserve type, jurisdictions, and license number", () => {
  const flat = buildFlatSpec(
    rich({
      authority: {
        credibility_claims: ["Licensed"],
        licenses: [
          {
            license_type: "public_adjuster",
            states: ["TN", "NC", "GA"],
            license_number: "PA-12345",
          },
        ],
      },
    }),
  );
  assert.deepEqual(flat.business_facts?.licenses, ["public_adjuster TN NC GA PA-12345"]);
});

test("explicit business_facts override compiler-derived keys", () => {
  const flat = buildFlatSpec(
    rich({ business_facts: { core_offer: "Operator locked offer", custom_fact: true } }),
  );
  assert.equal(flat.business_facts?.core_offer, "Operator locked offer");
  assert.equal(flat.business_facts?.custom_fact, true);
});

test("carries market_research and rejects unknown values", () => {
  assert.equal(buildFlatSpec(rich({ market_research: "requested" })).market_research, "requested");
  assert.equal(buildFlatSpec(rich({})).market_research, undefined);
  assert.throws(
    () => buildFlatSpec(rich({ market_research: "request" })),
    /market_research must be/,
  );
});

test("carries build_intent and rejects unknown values", () => {
  assert.equal(
    buildFlatSpec(rich({ build_intent: "REDESIGN_IMPROVE" })).build_intent,
    "REDESIGN_IMPROVE",
  );
  assert.equal(buildFlatSpec(rich({})).build_intent, undefined);
  assert.throws(() => buildFlatSpec(rich({ build_intent: "UPGRADE" })), /build_intent must be/);
});

test("carries client design authority without pre-translating it", () => {
  const references = [{ reference_id: "linear", accepted: false, rejection_reason: "too generic" }];
  const vision = { brand_attributes: ["calm"], palette: { primary: "#112233" } };
  const flat = buildFlatSpec(rich({ client_vision: vision, design_references: references }));
  assert.deepEqual(flat.client_vision, vision);
  assert.deepEqual(flat.design_references, references);
  assert.throws(
    () => buildFlatSpec(rich({ client_vision: "bad" })),
    /client_vision must be an object/,
  );
  assert.throws(
    () => buildFlatSpec(rich({ design_references: {} })),
    /design_references must be an array/,
  );
});

test("structured brand tokens become resolved first-party design", () => {
  const flat = buildFlatSpec(
    rich({
      design: {
        design_status: "resolved",
        brand_tokens: {
          colors: { primary: "#0B0F17", secondary: "#111827", accent: "#22D3EE" },
          typography: { heading: "Space Grotesk", body: "Inter" },
        },
      },
    }),
  );
  assert.equal(flat.design.status, "resolved");
  assert.deepEqual(flat.design.palette, {
    primary: "#0B0F17",
    secondary: "#111827",
    accent: "#22D3EE",
  });
  assert.deepEqual(flat.design.fonts, {
    font_heading: "Space Grotesk",
    font_body: "Inter",
  });
});

test("canonical reference source compiles exactly to its committed v1.1 IR", () => {
  const source = parse(
    readFileSync("examples/supplemental-insurance-pros/domain_spec.source.yaml", "utf-8"),
  );
  const committed = parse(
    readFileSync("examples/supplemental-insurance-pros/domain_spec.normalized.yaml", "utf-8"),
  );
  const flat = buildFlatSpec(source);
  assert.deepEqual(flat, committed);
  assert.equal(flat.value_proposition?.status, "locked");
  assert.ok(flat.routes.every((route) => route.purpose && route.template && route.priority));
  assert.ok((flat.seo_contract?.route_targets?.length ?? 0) > 0);
  assert.equal(flat.semantic_provenance?.source_spec_version, "1.1.0");
});

test("legacy v1.0 source remains compilable without a value proposition block", () => {
  const source = parse(
    readFileSync("examples/quantum-ai-partners/domain_spec.source.yaml", "utf-8"),
  );
  const flat = buildFlatSpec(source);
  assert.equal(flat.value_proposition, undefined);
  assert.ok(flat.business_facts && Object.keys(flat.business_facts).length > 0);
  assert.doesNotThrow(() => validateDomainSpec(flat, "legacy-v1"));
});

test("importing the normalizer does not run its CLI writer", () => {
  // This suite imports buildFlatSpec. Before the entry-point guard, that import
  // executed main() and rewrote the committed IR, making the tests a writer of
  // the very artifact normalize-spec:check compares against.
  const outPath = "examples/supplemental-insurance-pros/domain_spec.normalized.yaml";
  const mtimeBefore = statSync(outPath).mtimeMs;
  const bodyBefore = readFileSync(outPath, "utf-8");

  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "-e", "await import('./scripts/normalize-spec.ts');"],
    { encoding: "utf-8" },
  );

  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    statSync(outPath).mtimeMs,
    mtimeBefore,
    "importing scripts/normalize-spec.ts rewrote the committed IR",
  );
  assert.equal(readFileSync(outPath, "utf-8"), bodyBefore);
});

const SUPPLEMENTAL_OUT = "examples/supplemental-insurance-pros/domain_spec.normalized.yaml";
const QUANTUM_SOURCE = "examples/quantum-ai-partners/domain_spec.source.yaml";
const QUANTUM_OUT = "examples/quantum-ai-partners/domain_spec.normalized.yaml";

function runCli(args: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/normalize-spec.ts", ...args], {
    encoding: "utf-8",
  });
}

test("a one-sided --in resolves its own committed pair, never another client's output", () => {
  // The defect this guards: filling the missing half from COMMITTED_SPECS[0]
  // paired one client's source with a different client's artifact, so
  // `--in <quantum source>` compiled quantum and wrote it over supplemental's
  // committed IR while looking entirely deliberate.
  const bodyBefore = readFileSync(SUPPLEMENTAL_OUT, "utf-8");
  const mtimeBefore = statSync(SUPPLEMENTAL_OUT).mtimeMs;

  const result = runCli(["--check", "--in", QUANTUM_SOURCE]);

  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout + result.stderr,
    new RegExp(QUANTUM_OUT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    "a one-sided --in must be judged against its own pair's output",
  );
  assert.equal(readFileSync(SUPPLEMENTAL_OUT, "utf-8"), bodyBefore);
  assert.equal(statSync(SUPPLEMENTAL_OUT).mtimeMs, mtimeBefore);
});

test("a one-sided --out resolves its own committed pair", () => {
  const result = runCli(["--check", "--out", QUANTUM_OUT]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    new RegExp(QUANTUM_SOURCE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    "a one-sided --out must compile its own pair's source",
  );
});

test("a one-sided override naming no committed pair fails instead of guessing", () => {
  const result = runCli(["--check", "--in", "examples/does-not-exist/domain_spec.source.yaml"]);
  assert.notEqual(result.status, 0, "an unrecognised one-sided path must not silently pick a pair");
  assert.match(result.stderr, /does not identify exactly one committed spec pair/);
});

test("the default gate covers every committed source-to-normalized pair", () => {
  // Preservation obligation: the check must not narrow back to one client.
  const result = runCli(["--check"]);
  assert.equal(result.status, 0, result.stderr);
  for (const outPath of [SUPPLEMENTAL_OUT, QUANTUM_OUT]) {
    assert.match(
      result.stdout,
      new RegExp(outPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      `${outPath} must be covered by the default check`,
    );
  }
});

// Campaign 8 lane WB-3 item 3 (RC5): the normalizer refuses what it cannot
// normalize faithfully, loudly and by field, instead of dropping it; --check
// agrees with what write mode puts on disk.

function refuses(source: unknown, pattern: RegExp) {
  assert.throws(
    () => buildFlatSpec(source),
    (error: unknown) => error instanceof NormalizeSpecError && pattern.test(error.message),
  );
}

test("write then --check agree for a source with no optional SEO fields", () => {
  const source = rich();
  const seo = source.domain_spec.seo as Record<string, unknown>;
  delete seo.metadata_rules;
  delete seo.schema_rules;
  delete seo.internal_linking_rules;
  const dir = mkdtempSync(join(tmpdir(), "wb-normalize-"));
  try {
    const inPath = join(dir, "source.yaml");
    const outPath = join(dir, "normalized.yaml");
    writeFileSync(inPath, stringify(source));
    const write = runCli(["--in", inPath, "--out", outPath]);
    assert.equal(write.status, 0, write.stderr);
    const written = parse(readFileSync(outPath, "utf-8"));
    assert.equal(Object.hasOwn(written.seo_contract, "metadata_rules"), false);
    const check = runCli(["--check", "--in", inPath, "--out", outPath]);
    assert.equal(check.status, 0, check.stdout + check.stderr);
    assert.match(check.stdout, /normalize-spec --check OK/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an unquoted phone parsed as a number is refused, not dropped", () => {
  refuses(
    rich({
      identity: {
        ...rich().domain_spec.identity,
        contact_placeholders: { phone: 7045550100 },
      },
    }),
    /identity\.contact_placeholders\.phone is number 7045550100; quote it in YAML/,
  );
});

test("noindex: yes is refused as a string, not dropped", () => {
  const source = parse(
    stringify(rich()).replace("priority: 1", "priority: 1\n        noindex: yes"),
  ) as ReturnType<typeof rich>;
  const page = (source.domain_spec.content as { required_pages: Record<string, unknown>[] })
    .required_pages[0];
  assert.equal(page?.noindex, "yes", "YAML 1.2 reads an unquoted yes as a string");
  refuses(source, /content\.required_pages\[0\]\.noindex is string "yes"; write the YAML boolean/);
});

test("every type problem is named in one refusal", () => {
  const source = rich({
    identity: { ...rich().domain_spec.identity, contact_placeholders: { phone: 7045550100 } },
  });
  const content = source.domain_spec.content as { required_pages: Record<string, unknown>[] };
  content.required_pages = [{ path: "/", template: "homepage", noindex: "no", priority: "1" }];
  assert.throws(
    () => buildFlatSpec(source),
    (error: unknown) => error instanceof NormalizeSpecError && error.problems.length === 3,
  );
});

test("an already-flat spec gets a clear message instead of a TypeError", () => {
  const flat = parse(readFileSync("fixtures/ci-test-spec.yaml", "utf-8"));
  refuses(flat, /already a flat DomainSpec .* needs no normalization/);
  const cli = runCli([
    "--in",
    "fixtures/ci-test-spec.yaml",
    "--out",
    join(tmpdir(), "unused.yaml"),
  ]);
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /already a flat DomainSpec/);
  assert.doesNotMatch(cli.stderr, /TypeError/);
});

test("a nested source missing a section names the section", () => {
  const source = rich();
  delete (source.domain_spec as Record<string, unknown>).seo;
  refuses(source, /missing section\(s\) seo/);
});

test("a layout: template with no sections is an error, not an empty route", () => {
  const source = rich();
  (source.domain_spec.content as { required_pages: Record<string, unknown>[] }).required_pages = [
    { path: "/", template: "layout:editorial" },
  ];
  refuses(source, /names layout "layout:editorial" and lists no sections/);
});

test("an unknown template with no sections is an error naming the known templates", () => {
  const source = rich();
  (source.domain_spec.content as { required_pages: Record<string, unknown>[] }).required_pages = [
    { path: "/", template: "landing" },
  ];
  refuses(source, /names unknown template "landing" \(content\.page_templates has homepage\)/);
});

test("a page with sections, or a known template, still normalizes", () => {
  const source = rich();
  (source.domain_spec.content as { required_pages: Record<string, unknown>[] }).required_pages = [
    { path: "/", template: "layout:editorial", sections: ["hero", "story"] },
  ];
  assert.deepEqual(buildFlatSpec(source).routes[0]?.components, ["hero", "story"]);
  assert.deepEqual(buildFlatSpec(rich()).routes[0]?.components, ["hero"]);
});

test("the provisioning example passes its own loader", () => {
  const path = "examples/provisioning/domain-spec.provisioning.example.yaml";
  const spec = validateDomainSpec(parse(readFileSync(path, "utf-8")), path);
  assert.equal(spec.provision?.enabled, true);
});
