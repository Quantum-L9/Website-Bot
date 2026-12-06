// L9_META: layer=test, role=semantic_spec_envelope_contract, status=active, version=1.0.0
//
// SCE-GDR-01 lane GDR-E2 (W2(a), W6): Website-Bot publishes its DomainSpec as an
// `l9.semantic-spec/v1` envelope with a machine-readable JSON Schema for the
// body. Spec: docs/sce-gdr-01/GDR-E2.spec.md.
//
// - Regenerating each committed envelope is byte-identical, and the envelope
//   carries the source's own data and nothing else.
// - The body schema is checked against validateDomainSpec, which stays the
//   authority: every repository spec the validator accepts validates against
//   the schema, and the invalid specs below are rejected by both.
// - No byte of inputs/quantum_ai_partners/domain_spec.normalized.yaml changes.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";
import {
  BODY_SCHEMA_PATH,
  generateSemanticSpecEnvelope,
  renderSemanticSpecEnvelope,
  SEMANTIC_SPEC_SCHEMA,
  SemanticSpecEnvelopeError,
} from "../../scripts/generate-semantic-spec.js";
import { validateDomainSpec } from "../../src/pipeline/validateDomainSpec.js";

const ROOT = process.cwd();
const QAP_SOURCE = "inputs/quantum_ai_partners/domain_spec.normalized.yaml";
// The operator-chosen QAP spec (GDR-1); its bytes are sealed by the replay suites.
const QAP_SOURCE_SHA256 = "9a6f6b4d3f6980dc6bd45a78039ebfb3d052ac22152667155fa37cc4e9fd7bc5";

const ENVELOPES = [
  { source: QAP_SOURCE, envelope: "semantic/quantumaipartners_com.semantic-spec.yaml" },
  {
    source: "examples/supplemental-insurance-pros/domain_spec.normalized.yaml",
    envelope: "semantic/supplementalinsurancepros_com.semantic-spec.yaml",
  },
] as const;

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function read(path: string): Buffer {
  return readFileSync(join(ROOT, path));
}

// The mutation cases below reach arbitrary paths of a parsed spec.
// biome-ignore lint/suspicious/noExplicitAny: a parsed YAML document has no static shape
type LooseSpec = Record<string, any>;

function clone<T>(value: T): T {
  return structuredClone(value);
}

// ---------------------------------------------------------------------------
// A JSON Schema 2020-12 evaluator for exactly the keywords the DomainSpec
// schema uses. It fails closed: a schema node with any other keyword is an
// error, so the schema cannot silently gain a constraint this test ignores.
// (scripts/validate-evidence-schemas.mjs uses the same in-repository approach;
// it is not importable because it runs on import.)
// ---------------------------------------------------------------------------

type Schema = Record<string, unknown> | boolean;

const ANNOTATIONS = new Set(["$schema", "$id", "$comment", "title", "description", "$defs"]);
const ASSERTIONS = new Set([
  "$ref",
  "type",
  "properties",
  "required",
  "additionalProperties",
  "propertyNames",
  "dependentRequired",
  "items",
  "minItems",
  "maxItems",
  "minLength",
  "pattern",
  "enum",
  "const",
  "minimum",
  "exclusiveMinimum",
  "anyOf",
  "allOf",
  "not",
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function typeMatches(type: string, value: unknown): boolean {
  switch (type) {
    case "object":
      return isObject(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "boolean":
      return typeof value === "boolean";
    case "number":
      return typeof value === "number";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "null":
      return value === null;
    default:
      throw new Error(`unsupported type ${type}`);
  }
}

function jsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function compileSchema(root: Record<string, unknown>): (value: unknown) => string | null {
  const resolve = (ref: string): Schema => {
    if (!ref.startsWith("#/")) throw new Error(`external $ref not allowed: ${ref}`);
    const target = ref
      .slice(2)
      .split("/")
      .reduce<unknown>((node, key) => (isObject(node) ? node[key] : undefined), root);
    if (target === undefined) throw new Error(`unresolved $ref ${ref}`);
    return target as Schema;
  };
  const validate = (schema: Schema, value: unknown, path: string): string | null => {
    if (schema === true) return null;
    if (schema === false) return `${path}: rejected by false schema`;
    for (const key of Object.keys(schema))
      if (!ANNOTATIONS.has(key) && !ASSERTIONS.has(key))
        throw new Error(`unsupported schema keyword ${key} at ${path}`);
    if (typeof schema.$ref === "string") {
      const error = validate(resolve(schema.$ref), value, path);
      if (error) return error;
    }
    if (typeof schema.type === "string" && !typeMatches(schema.type, value))
      return `${path}: expected ${schema.type}`;
    if ("const" in schema && !jsonEqual(schema.const, value)) return `${path}: expected const`;
    if (Array.isArray(schema.enum) && !schema.enum.some((option) => jsonEqual(option, value)))
      return `${path}: not in enum`;
    if (typeof value === "string") {
      if (typeof schema.minLength === "number" && [...value].length < schema.minLength)
        return `${path}: shorter than ${schema.minLength}`;
      if (typeof schema.pattern === "string" && !new RegExp(schema.pattern, "u").test(value))
        return `${path}: does not match ${schema.pattern}`;
    }
    if (typeof value === "number") {
      if (typeof schema.minimum === "number" && !(value >= schema.minimum))
        return `${path}: below minimum`;
      if (typeof schema.exclusiveMinimum === "number" && !(value > schema.exclusiveMinimum))
        return `${path}: not above exclusive minimum`;
    }
    if (Array.isArray(value)) {
      if (typeof schema.minItems === "number" && value.length < schema.minItems)
        return `${path}: fewer than ${schema.minItems} items`;
      if (typeof schema.maxItems === "number" && value.length > schema.maxItems)
        return `${path}: more than ${schema.maxItems} items`;
      if (schema.items !== undefined)
        for (const [index, item] of value.entries()) {
          const error = validate(schema.items as Schema, item, `${path}[${index}]`);
          if (error) return error;
        }
    }
    if (isObject(value)) {
      for (const key of (schema.required as string[] | undefined) ?? [])
        if (!(key in value)) return `${path}.${key}: required`;
      const dependent = (schema.dependentRequired as Record<string, string[]> | undefined) ?? {};
      for (const [key, needs] of Object.entries(dependent))
        if (key in value)
          for (const need of needs)
            if (!(need in value)) return `${path}.${need}: required by ${key}`;
      const properties = (schema.properties as Record<string, Schema> | undefined) ?? {};
      for (const [key, item] of Object.entries(value)) {
        if (schema.propertyNames !== undefined) {
          const error = validate(schema.propertyNames as Schema, key, `${path}{${key}}`);
          if (error) return error;
        }
        const child =
          key in properties ? properties[key] : (schema.additionalProperties as Schema | undefined);
        if (child !== undefined) {
          const error = validate(child, item, `${path}.${key}`);
          if (error) return error;
        }
      }
    }
    if (Array.isArray(schema.allOf))
      for (const part of schema.allOf as Schema[]) {
        const error = validate(part, value, path);
        if (error) return error;
      }
    if (
      Array.isArray(schema.anyOf) &&
      !(schema.anyOf as Schema[]).some((part) => validate(part, value, path) === null)
    )
      return `${path}: matches no anyOf branch`;
    if (schema.not !== undefined && validate(schema.not as Schema, value, path) === null)
      return `${path}: matches a forbidden schema`;
    return null;
  };
  return (value) => validate(root, value, "$");
}

const schemaDocument = JSON.parse(read(BODY_SCHEMA_PATH).toString("utf8")) as Record<
  string,
  unknown
>;
const schemaError = compileSchema(schemaDocument);

function validatorAccepts(spec: unknown): boolean {
  try {
    validateDomainSpec(spec, "test");
    return true;
  } catch {
    return false;
  }
}

/** Every git-tracked YAML file shaped like a DomainSpec (flat or wrapped). */
function repositoryDomainSpecs(): { path: string; document: unknown }[] {
  const files = execFileSync("git", ["ls-files", "*.yaml", "*.yml"], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);
  const specs: { path: string; document: unknown }[] = [];
  for (const path of files) {
    let document: unknown;
    try {
      document = parse(read(path).toString("utf8"));
    } catch {
      continue;
    }
    const root = isObject(document) && "domain_spec" in document ? document.domain_spec : document;
    if (isObject(root) && ("client_id" in root || "business_name" in root))
      specs.push({ path, document });
  }
  return specs;
}

function bodyOf(document: unknown): unknown {
  return isObject(document) && "domain_spec" in document ? document.domain_spec : document;
}

// ---------------------------------------------------------------------------
// Envelope generation
// ---------------------------------------------------------------------------

test("the QAP normalized spec keeps its sealed bytes", () => {
  assert.equal(sha256(read(QAP_SOURCE)), QAP_SOURCE_SHA256);
});

for (const { source, envelope } of ENVELOPES) {
  test(`regenerating ${envelope} is byte-identical`, () => {
    const first = generateSemanticSpecEnvelope(source);
    assert.equal(generateSemanticSpecEnvelope(source), first, "two generations differ");
    assert.equal(read(envelope).toString("utf8"), first, `${envelope} is stale`);
  });

  test(`${envelope} wraps exactly the source's data, with provenance`, () => {
    const document = parse(read(envelope).toString("utf8")) as Record<string, unknown>;
    const sourceBytes = read(source);
    const body = bodyOf(parse(sourceBytes.toString("utf8"))) as Record<string, unknown>;
    assert.deepEqual(Object.keys(document), [
      "schema",
      "id",
      "revision",
      "body",
      "dimensions",
      "semantic_inputs",
      "provenance",
    ]);
    assert.equal(document.schema, SEMANTIC_SPEC_SCHEMA);
    assert.equal(document.id, `website-bot.domain-spec/${body.client_id}`);
    assert.equal(document.revision, `sha256:${sha256(sourceBytes)}`);
    assert.deepEqual(document.body, body);
    assert.deepEqual(document.dimensions, {});
    assert.deepEqual(document.semantic_inputs, []);
    assert.deepEqual(document.provenance, {
      authority: "derived",
      generator: "scripts/generate-semantic-spec.ts",
      source: { path: source, sha256: sha256(sourceBytes) },
      body_schema: { path: BODY_SCHEMA_PATH, sha256: sha256(read(BODY_SCHEMA_PATH)) },
      body_validator: "src/pipeline/validateDomainSpec.ts#validateDomainSpec",
    });
    assert.equal(schemaError(document.body), null, "envelope body fails the body schema");
  });
}

test("the generator refuses a source validateDomainSpec rejects", () => {
  const body = bodyOf(parse(read(QAP_SOURCE).toString("utf8"))) as Record<string, unknown>;
  const invalid = clone(body);
  delete invalid.business_name;
  assert.throws(
    () =>
      renderSemanticSpecEnvelope({
        sourceBytes: new TextEncoder().encode(stringify(invalid)),
        sourcePath: "invalid.yaml",
        schemaBytes: read(BODY_SCHEMA_PATH),
      }),
    SemanticSpecEnvelopeError,
  );
});

test("a wrapped { domain_spec } source is enveloped as its flat body", () => {
  const body = bodyOf(parse(read(QAP_SOURCE).toString("utf8")));
  const rendered = renderSemanticSpecEnvelope({
    sourceBytes: new TextEncoder().encode(stringify({ domain_spec: body })),
    sourcePath: "wrapped.yaml",
    schemaBytes: read(BODY_SCHEMA_PATH),
  });
  assert.deepEqual((parse(rendered) as Record<string, unknown>).body, body);
});

// ---------------------------------------------------------------------------
// The body schema against validateDomainSpec
// ---------------------------------------------------------------------------

test("every repository spec validateDomainSpec accepts validates against the schema", () => {
  const accepted = repositoryDomainSpecs().filter(({ document }) => validatorAccepts(document));
  const paths = accepted.map(({ path }) => path);
  for (const { source } of ENVELOPES) assert.ok(paths.includes(source), `${source} not accepted`);
  assert.ok(accepted.length >= 13, `only ${accepted.length} accepted specs found`);
  const failures = accepted
    .map(({ path, document }) => ({ path, error: schemaError(bodyOf(document)) }))
    .filter(({ error }) => error !== null);
  assert.deepEqual(failures, []);
});

test("the schema accepts what the validator's text coercion accepts", () => {
  const body = clone(bodyOf(parse(read(QAP_SOURCE).toString("utf8")))) as LooseSpec;
  const slot = body.assets.imageSlots[0];
  slot.imageSize = ["2K"];
  slot.preferredSources = [["provided"]];
  assert.ok(validatorAccepts(body), "validator rejected the coerced spec");
  assert.equal(schemaError(body), null);
});

type Mutation = readonly [string, (spec: LooseSpec) => void];

const INVALID: readonly Mutation[] = [
  ["client_id missing", (s) => delete s.client_id],
  ["business_name blank", (s) => (s.business_name = "   ")],
  ["vertical not a string", (s) => (s.vertical = 7)],
  ["market_research outside its enum", (s) => (s.market_research = "maybe")],
  ["geography.states empty", (s) => (s.geography.states = [])],
  ["routes empty", (s) => (s.routes = [])],
  ["a route without components", (s) => (s.routes[0].components = [])],
  ["a route title blank", (s) => (s.routes[0].title = "")],
  ["design.status outside its enum", (s) => (s.design.status = "draft")],
  ["seo_contract.phone not a phone number", (s) => (s.seo_contract = { phone: "TBD" })],
  [
    "seo_contract.contact_form without contact_route",
    (s) => (s.seo_contract = { contact_form: { provider: "cognito_forms" } }),
  ],
  [
    "seo_contract.contact_form with another provider",
    (s) => (s.seo_contract = { contact_route: "/", contact_form: { provider: "typeform" } }),
  ],
  ["business_facts key that collides with a generated fact", (s) => (s.business_facts.phone = "1")],
  ["business_facts value that is an object", (s) => (s.business_facts.bad = { a: 1 })],
  [
    "value_proposition with a placeholder",
    (s) => (s.value_proposition.problem = ["{{PROBLEM_PLACEHOLDER}}"]),
  ],
  ["value_proposition.status outside its enum", (s) => (s.value_proposition.status = "final")],
  ["conversion_authority missing cta_library", (s) => delete s.conversion_authority.cta_library],
  [
    "content_guardrails.forbidden_claims empty",
    (s) => (s.content_guardrails.forbidden_claims = []),
  ],
  [
    "semantic_provenance missing compiler_version",
    (s) => delete s.semantic_provenance.compiler_version,
  ],
  ["an image slot size outside 1K|2K|4K", (s) => (s.assets.imageSlots[0].imageSize = "8K")],
  ["an image slot without required", (s) => delete s.assets.imageSlots[0].required],
  ["assets.generation.budgetUsd negative", (s) => (s.assets.generation.budgetUsd = -1)],
  ["deploy.github_repo not owner/repository", (s) => (s.deploy = { github_repo: "no-slash" })],
  [
    "deploy.publish_credential_ref not env://NAME",
    (s) => (s.deploy = { github_repo: "o/r", publish_credential_ref: "secret" }),
  ],
  ["provision without vercel", (s) => (s.provision = { github: { owner: "quantum-l9" } })],
  [
    "a provision vercel environment target outside its enum",
    (s) =>
      (s.provision = {
        github: { owner: "quantum-l9" },
        vercel: { environment: [{ key: "A", value_ref: "env://A", targets: ["staging"] }] },
      }),
  ],
];

for (const [name, mutate] of INVALID) {
  test(`rejected by both the validator and the schema: ${name}`, () => {
    const spec = clone(bodyOf(parse(read(QAP_SOURCE).toString("utf8")))) as LooseSpec;
    assert.ok(validatorAccepts(spec) && schemaError(spec) === null, "base spec must be valid");
    mutate(spec);
    assert.equal(validatorAccepts(spec), false, "validateDomainSpec accepted it");
    assert.notEqual(schemaError(spec), null, "the schema accepted it");
  });
}
