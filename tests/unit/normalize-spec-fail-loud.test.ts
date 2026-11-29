// L9_META: layer=test, role=normalize_spec_fail_loud_contract, status=active, version=1.0.0
//
// Campaign 8 lane WB-3 item 3 (RC5): the normalizer refuses what it cannot
// normalize faithfully, loudly and by field, instead of dropping it; --check
// agrees with what write mode puts on disk.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

function runCli(args: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/normalize-spec.ts", ...args], {
    encoding: "utf-8",
  });
}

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
