// L9_META: layer=test, role=c11_presentation_spec, status=active, version=1.0.0
//
// Campaign 11 (SCE-GDR-02) lane L2, witness W2
// (docs/campaigns/campaign-11-sce-gdr-02/lanes/L2-presentation-spec.md):
// website-bot.presentation-spec/v1 is closed, carries no opaque code (I02, L7 E4),
// cannot address the trusted shell, validates QAP-v1, envelopes byte-stably, and
// covers every `meaningful` record of the L1 closure (closure/coverage.yaml).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import {
  crossFieldErrors,
  envelopePathFor,
  executableFragments,
  generatePresentationEnvelope,
  knownSource,
  PresentationSpecError,
  renderPresentationEnvelope,
  schemaErrors,
  validatePresentationSpec,
} from "../../scripts/generate-presentation-envelope.js";

const ROOT = resolve(import.meta.dirname, "../..");
const SCHEMA_PATH = "schemas/presentation-spec.schema.json";
const SPEC_PATH = "semantic/sce-gdr-02/presentation/quantumaipartners_com.v1.presentation.yaml";
const ENVELOPE_PATH =
  "semantic/sce-gdr-02/presentation/quantumaipartners_com.v1.semantic-spec.yaml";
const CLOSURE_PATH = "docs/campaigns/campaign-11-sce-gdr-02/closure/concept-d-closure.yaml";
const COVERAGE_PATH = "docs/campaigns/campaign-11-sce-gdr-02/closure/coverage.yaml";
const CONTENT_PATH = "fixtures/replay-qap/seo-bot/04-structured-content.json";
const DOMAIN_ENVELOPE_PATH = "semantic/quantumaipartners_com.semantic-spec.yaml";

type Obj = Record<string, unknown>;
const read = (path: string) => readFileSync(resolve(ROOT, path));
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const schema = (): Obj => JSON.parse(read(SCHEMA_PATH).toString("utf8")) as Obj;
const spec = (): Obj => parse(read(SPEC_PATH).toString("utf8")) as Obj;
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** All values at an instance path; `*` expands every array item. */
function valuesAt(value: unknown, path: string): unknown[] {
  let current: unknown[] = [value];
  for (const part of path.split("/").slice(1)) {
    const next: unknown[] = [];
    for (const node of current) {
      if (part === "*" && Array.isArray(node)) next.push(...node);
      else if (isObject(node) && part in node) next.push(node[part]);
    }
    current = next;
  }
  return current;
}

/** True when the schema defines the instance path (following $ref, properties and items). */
function schemaDefines(root: Obj, path: string): boolean {
  const deref = (node: Obj): Obj => {
    let current = node;
    while (typeof current.$ref === "string") {
      const name = current.$ref.replace("#/$defs/", "");
      current = (root.$defs as Record<string, Obj>)[name];
    }
    return current;
  };
  let node: Obj | undefined = deref(root);
  for (const part of path.split("/").slice(1)) {
    if (!node) return false;
    if (part === "*") node = isObject(node.items) ? deref(node.items) : undefined;
    else {
      const properties = node.properties as Record<string, Obj> | undefined;
      node = properties?.[part] ? deref(properties[part]) : undefined;
    }
  }
  return node !== undefined;
}

function walkSchemas(node: unknown, visit: (s: Obj, where: string) => void, where = "#"): void {
  if (Array.isArray(node)) {
    for (const [i, child] of node.entries()) walkSchemas(child, visit, `${where}/${i}`);
  } else if (isObject(node)) {
    visit(node, where);
    for (const [key, child] of Object.entries(node)) {
      if (key === "enum" || key === "const") continue;
      walkSchemas(child, visit, `${where}/${key}`);
    }
  }
}

const mutate = (edit: (s: Obj) => void): Obj => {
  const copy = structuredClone(spec());
  edit(copy);
  return copy;
};
const routes = (s: Obj) => s.routes as Obj[];
const sections = (s: Obj, r = 0) => routes(s)[r].sections as Obj[];
const figureSection = (s: Obj) => sections(s).find((x) => isObject(x.figure)) as Obj;

/* ------------------------------------------------------------- schema shape */

test("the schema is closed and admits no free text", () => {
  const root = schema();
  const open: string[] = [];
  const freeText: string[] = [];
  walkSchemas(root, (node, where) => {
    if (where.endsWith("/properties") || where.endsWith("/$defs")) return;
    if (isObject(node.properties) && node.additionalProperties !== false) open.push(where);
    if (node.type === "object" && node.additionalProperties !== false) open.push(where);
    if (node.type === "string" && typeof node.pattern !== "string") freeText.push(where);
  });
  assert.deepEqual(open, [], "objects that accept unknown keys");
  assert.deepEqual(freeText, [], "strings without an anchored pattern");
  walkSchemas(root, (node, where) => {
    if (typeof node.pattern === "string") {
      assert.ok(
        node.pattern.startsWith("^") && node.pattern.endsWith("$"),
        `${where}: unanchored pattern`,
      );
    }
  });
});

test("the schema validates QAP-v1, and the generator's gate accepts it", () => {
  assert.deepEqual(schemaErrors(schema(), spec()), []);
  assert.deepEqual(validatePresentationSpec(spec(), schema()), []);
});

/* ------------------------------------------------------- opaque-code refusals */

const PAYLOADS: ReadonlyArray<readonly [string, string]> = [
  ["markup", "<div>hero</div>"],
  ["script tag", "<script>alert(1)</script>"],
  ["closing tag only", "</section>"],
  ["style attribute", 'x" style="color:red'],
  ["event handler", "x onload=alert(1)"],
  ["javascript: URL", "javascript:alert(1)"],
  ["data: URL", "data:text/html;base64,PHNjcmlwdD4="],
  ["vbscript: URL", "vbscript:msgbox"],
  ["CSS url()", "url(https://example.test/x.png)"],
  ["CSS expression()", "expression(alert(1))"],
  ["CSS declaration", "color: red;"],
  ["CSS import", "@import 'x.css'"],
  ["template syntax", "{{ page.title }}"],
  ["interpolation", "$" + "{process.env.SECRET}"],
  ["Astro expression", "{Astro.props.title}"],
  ["percent-encoded markup", "%3Cscript%3Ealert(1)%3C%2Fscript%3E"],
  ["double percent-encoded markup", "%253Cscript%253E"],
  ["HTML entity markup", "&lt;img src=x onerror=alert(1)&gt;"],
  ["numeric entity markup", "&#x3C;svg onload=alert(1)&#x3E;"],
  ["unicode escape markup", "\\u003cscript\\u003e"],
  ["entity-encoded javascript:", "javascript&colon;alert(1)"],
  ["zero-width split javascript:", "java​script:alert(1)"],
  ["backtick template", "`$" + "{x}`"],
];

test("every executable fragment is refused, in any field, nested string or array", () => {
  const placements: ReadonlyArray<readonly [string, (s: Obj, payload: string) => void]> = [
    [
      "a font family",
      (s, p) => ((((s.visual_system as Obj).type as Obj).roles as Obj).display = p),
    ],
    [
      "a colour token",
      (s, p) => ((((s.visual_system as Obj).palette as Obj).roles as Obj).accent = p),
    ],
    ["an enum", (s, p) => ((sections(s)[0].arrangement as Obj).layout = p)],
    ["a section reference", (s, p) => (sections(s)[0].content as string[]).push(p)],
    ["an exclusions array item", (s, p) => (s.exclusions as string[]).push(p)],
    [
      "a nested figure step",
      (s, p) => (((figureSection(s).figure as Obj).steps as Obj[])[0].section = p),
    ],
    ["a capability reference", (s, p) => ((figureSection(s).figure as Obj).capability = p)],
    ["an interface label", (s, p) => (((s.navigation as Obj).narrow as Obj).label = p)],
    ["an unknown key's value", (s, p) => ((sections(s)[0] as Obj).note = p)],
  ];
  for (const [name, payload] of PAYLOADS) {
    assert.ok(executableFragments(payload).length > 0, `scan misses ${name}`);
    for (const [where, place] of placements) {
      const bad = mutate((s) => place(s, payload));
      assert.ok(
        validatePresentationSpec(bad, schema()).length > 0,
        `${name} in ${where} was accepted`,
      );
      assert.ok(
        schemaErrors(schema(), bad).length > 0,
        `the schema alone accepts ${name} in ${where}`,
      );
    }
  }
  const asKey = mutate((s) => {
    (sections(s)[0] as Obj)["<script>"] = "x";
  });
  assert.ok(validatePresentationSpec(asKey, schema()).some((e) => e.includes("(key)")));
});

test("legitimate values are not mistaken for code", () => {
  for (const value of [
    "#07050C",
    "Source Serif 4",
    "global:logo",
    "website-bot.capability/relationship-graph-illustration@1",
    "spec-component-4",
    `sha256:${"a".repeat(64)}`,
  ]) {
    assert.deepEqual(executableFragments(value), [], value);
  }
});

test("no key can address the trusted shell or name a fixed component", () => {
  const forbidden = [
    "head",
    "canonical",
    "robots",
    "sitemap",
    "schema_org",
    "structured_data",
    "forms",
    "form",
    "csp",
    "analytics",
    "scripts",
    "styles",
    "css",
    "html",
    "markup",
    "component",
    "components",
    "template",
    "preset",
    "class_name",
  ];
  for (const key of forbidden) {
    const atRoot = mutate((s) => {
      s[key] = "x";
    });
    assert.ok(
      schemaErrors(schema(), atRoot).some((e) => e.includes(`unknown key "${key}"`)),
      `root accepts ${key}`,
    );
    const inSection = mutate((s) => {
      (sections(s)[0] as Obj)[key] = "hero";
    });
    assert.ok(
      schemaErrors(schema(), inSection).some((e) => e.includes(`unknown key "${key}"`)),
      `section accepts ${key}`,
    );
  }
});

test("cross-field rules refuse what the schema cannot state", () => {
  const cases: ReadonlyArray<readonly [string, (s: Obj) => void, RegExp]> = [
    [
      "illustration without a capability",
      (s) => delete (figureSection(s).figure as Obj).capability,
      /names its qualified capability/,
    ],
    [
      "steps differ from states",
      (s) => ((figureSection(s).figure as Obj).steps as Obj[]).pop(),
      /one step per state/,
    ],
    [
      "pair with one section",
      (s) =>
        (
          (sections(s).find((x) => (x.arrangement as Obj).layout === "pair") as Obj)
            .content as string[]
        ).pop(),
      /exactly two/,
    ],
    [
      "content arranged twice",
      (s) => (sections(s)[1].content as string[]).push("spec-component-1"),
      /arranged twice/,
    ],
    [
      "block role on an unarranged section",
      (s) => ((sections(s)[0].block_roles as Obj[])[0].section = "spec-component-9"),
      /does not arrange/,
    ],
    [
      "fictional figure without caption",
      (s) => delete (figureSection(s).figure as Obj).caption,
      /must carry a caption/,
    ],
    ["duplicate route", (s) => routes(s).push(structuredClone(routes(s)[0])), /duplicate route/],
    [
      "diagram current outside its states",
      (s) => {
        const track = sections(s, 2).find(
          (x) => ((x.figure as Obj | undefined)?.form as string) === "stage_track",
        ) as Obj;
        (track.figure as Obj).current = "won";
      },
      /not one of its states/,
    ],
  ];
  for (const [name, edit, reason] of cases) {
    const bad = mutate(edit);
    assert.deepEqual(schemaErrors(schema(), bad), [], `${name}: expected a schema-valid negative`);
    assert.ok(
      crossFieldErrors(bad).some((e) => reason.test(e)),
      `${name} was accepted`,
    );
  }
});

/* --------------------------------------------------------------- envelope */

test("the envelope is byte-stable, wraps exactly the spec, and records provenance", () => {
  const first = generatePresentationEnvelope(SPEC_PATH);
  const second = generatePresentationEnvelope(SPEC_PATH);
  assert.equal(first, second);
  assert.equal(read(ENVELOPE_PATH).toString("utf8"), first, "committed envelope is stale");
  const envelope = parse(first) as Obj;
  assert.equal(envelope.schema, "l9.semantic-spec/v1");
  assert.equal(envelope.id, "website-bot.presentation-spec/quantumaipartners_com.v1");
  assert.equal(envelope.revision, `sha256:${sha256(read(SPEC_PATH))}`);
  assert.deepEqual(envelope.body, spec());
  assert.deepEqual(envelope.provenance, {
    authority: "derived",
    generator: "scripts/generate-presentation-envelope.ts",
    source: { path: SPEC_PATH, sha256: sha256(read(SPEC_PATH)) },
    body_schema: { path: SCHEMA_PATH, sha256: sha256(read(SCHEMA_PATH)) },
    body_validator: "scripts/generate-presentation-envelope.ts#validatePresentationSpec",
  });
});

test("the generator refuses an invalid spec instead of enveloping it", () => {
  const source = read(SPEC_PATH)
    .toString("utf8")
    .replace("layout: stack, align: center}", "layout: stack, align: center, html: <b>x</b>}");
  assert.notEqual(source, read(SPEC_PATH).toString("utf8"));
  assert.throws(
    () =>
      renderPresentationEnvelope({
        sourceBytes: Buffer.from(source),
        sourcePath: SPEC_PATH,
        schemaBytes: read(SCHEMA_PATH),
      }),
    (error: unknown) =>
      error instanceof PresentationSpecError && /not enveloped/.test(error.message),
  );
});

/* ---------------------------------------------------- content and identity */

test("QAP-v1 references only content that exists, and carries no copy", () => {
  const s = spec();
  const content = JSON.parse(read(CONTENT_PATH).toString("utf8")) as {
    payload: {
      routes: {
        path: string;
        sections: { section_id: string; heading?: string; blocks: { items?: unknown[] }[] }[];
        faqs?: unknown[];
      }[];
    };
  };
  const byRoute = new Map(content.payload.routes.map((r) => [r.path, r]));
  const domain = parse(read(DOMAIN_ENVELOPE_PATH).toString("utf8")) as {
    id: string;
    revision: string;
    body: { routes: { slug: string }[] };
  };
  assert.equal((s.domain_spec as Obj).ref, domain.id);
  assert.equal((s.domain_spec as Obj).revision, domain.revision);
  assert.deepEqual(
    routes(s)
      .map((r) => r.route)
      .sort(),
    domain.body.routes.map((r) => r.slug).sort(),
  );
  for (const route of routes(s)) {
    const page = byRoute.get(route.route as string);
    assert.ok(page, `${route.route} has no content`);
    const ids = new Set(page.sections.map((x) => x.section_id));
    for (const section of route.sections as Obj[]) {
      for (const id of section.content as string[]) {
        if (id === "faqs")
          assert.ok((page.faqs ?? []).length > 0, `${route.route}: faqs referenced but absent`);
        else assert.ok(ids.has(id), `${route.route}: unknown section ${id}`);
      }
      for (const step of ((section.figure as Obj | undefined)?.steps as Obj[] | undefined) ?? []) {
        const target: { blocks: { items?: unknown[] }[] } | undefined = page.sections.find(
          (x) => x.section_id === step.section,
        );
        assert.ok(target, `${route.route}: step names unknown ${step.section}`);
        if (typeof step.item === "number") {
          const items: unknown[] = target.blocks.flatMap(
            (b: { items?: unknown[] }) => b.items ?? [],
          );
          assert.ok(
            step.item < items.length,
            `${route.route}: ${step.section} has no item ${step.item}`,
          );
        }
      }
    }
  }
  const strings: string[] = [];
  const collect = (v: unknown) => {
    if (typeof v === "string") strings.push(v);
    else if (Array.isArray(v)) for (const item of v) collect(item);
    else if (isObject(v)) for (const item of Object.values(v)) collect(item);
  };
  collect(s);
  const headings = content.payload.routes.flatMap((r) =>
    r.sections.map((x) => x.heading).filter((h): h is string => !!h),
  );
  for (const heading of headings)
    assert.ok(!strings.includes(heading), `copy ${JSON.stringify(heading)} in the spec`);
});

/* ---------------------------------------------------------------- coverage */

test("every meaningful L1 record maps to schema paths QAP-v1 uses, or to an owned gap", () => {
  const closure = parse(read(CLOSURE_PATH).toString("utf8")) as {
    records: { id: string; class: string }[];
  };
  const coverage = parse(read(COVERAGE_PATH).toString("utf8")) as { coverage: Record<string, Obj> };
  const meaningful = closure.records.filter((r) => r.class === "meaningful").map((r) => r.id);
  assert.ok(meaningful.length > 0);
  const missing = meaningful.filter((id) => !(id in coverage.coverage));
  assert.deepEqual(missing, [], "meaningful records without coverage");
  const extra = Object.keys(coverage.coverage).filter((id) => !meaningful.includes(id));
  assert.deepEqual(extra, [], "coverage entries for records that are not meaningful");
  const root = schema();
  const s = spec();
  const problems: string[] = [];
  for (const [id, entry] of Object.entries(coverage.coverage)) {
    if ("gap" in entry || "gap_type" in entry) {
      if (typeof entry.gap_type !== "string" || typeof entry.owner !== "string")
        problems.push(`${id}: gap without gap_type and owner`);
      continue;
    }
    const paths = entry.paths as string[] | undefined;
    if (!Array.isArray(paths) || paths.length === 0) {
      problems.push(`${id}: no paths`);
      continue;
    }
    for (const path of paths) {
      if (!schemaDefines(root, path)) problems.push(`${id}: ${path} is not defined by the schema`);
      else if (valuesAt(s, path).length === 0)
        problems.push(`${id}: ${path} carries no value in QAP-v1`);
    }
  }
  assert.deepEqual(problems, []);
});

test("the coverage check fails when a meaningful record loses its entry", () => {
  const coverage = parse(read(COVERAGE_PATH).toString("utf8")) as { coverage: Record<string, Obj> };
  const closure = parse(read(CLOSURE_PATH).toString("utf8")) as {
    records: { id: string; class: string }[];
  };
  const meaningful = closure.records.filter((r) => r.class === "meaningful").map((r) => r.id);
  delete coverage.coverage[meaningful[0]];
  assert.deepEqual(
    meaningful.filter((id) => !(id in coverage.coverage)),
    [meaningful[0]],
  );
  assert.equal(schemaDefines(schema(), "/routes/*/sections/*/hierarchy/not_a_field"), false);
  assert.equal(schemaDefines(schema(), "/routes/*/sections/*/hierarchy/focal"), true);
});

test("the generator reads and writes only known presentation sources under semantic/", () => {
  assert.equal(knownSource(SPEC_PATH), SPEC_PATH);
  assert.equal(knownSource(`./${SPEC_PATH}`), SPEC_PATH);
  assert.equal(envelopePathFor(SPEC_PATH), ENVELOPE_PATH);
  for (const requested of [
    "../../etc/passwd",
    `semantic/sce-gdr-02/presentation/../../../${SCHEMA_PATH}`,
    "/etc/passwd",
    DOMAIN_ENVELOPE_PATH,
    "semantic/sce-gdr-02/presentation/missing.v1.presentation.yaml",
  ]) {
    assert.throws(() => knownSource(requested), PresentationSpecError, requested);
  }
});

// Audit L8-P1 (#430): an own prototype-reaching key passed the closed schema,
// because the evaluator looked keys up with `in`, which follows the prototype
// chain. Keys are built by JSON.parse, as a provider reply is, so they are own
// properties, not object-literal prototypes.
test("own __proto__, constructor and prototype keys are refused at any depth", () => {
  const base = JSON.stringify(spec());
  const cases: Array<[string, string]> = [
    ["top-level __proto__", base.replace(/^\{/, '{"__proto__":{"polluted":true},')],
    [
      "nested constructor",
      base.replace('"visual_system":{', '"visual_system":{"constructor":{"x":1},'),
    ],
    ["nested prototype in a route", base.replace('"routes":[{', '"routes":[{"prototype":{},')],
  ];
  for (const [name, text] of cases) {
    const parsed = JSON.parse(text) as Obj;
    const errors = validatePresentationSpec(parsed, schema());
    assert.ok(
      errors.some((e) => /forbidden prototype key/.test(e)),
      `${name} must be refused: ${errors.join("; ") || "no error"}`,
    );
  }
  // An inherited name that is not a prototype key is still an unknown key.
  const inherited = JSON.parse(base.replace(/^\{/, '{"toString":1,')) as Obj;
  assert.ok(
    schemaErrors(schema(), inherited).some((e) => /unknown key "toString"/.test(e)),
    "inherited names are not declared properties",
  );
  assert.deepEqual(validatePresentationSpec(JSON.parse(base) as Obj, schema()), []);
});

/* ------------------------------------------------- section.image (M4, R-21) */

test("section.image names a visual role and a treatment, and nothing that locates a file", () => {
  const plain = (s: Obj) => sections(s).find((x) => !isObject(x.figure)) as Obj;
  const withImage = mutate((s) => {
    plain(s).image = { role: "hero", treatment: "inset", narrow: "hide" };
  });
  assert.deepEqual(validatePresentationSpec(withImage, schema()), []);
  const refused: ReadonlyArray<readonly [string, Obj]> = [
    ["an unknown role", { role: "banner", treatment: "inset" }],
    ["an unknown treatment", { role: "hero", treatment: "parallax" }],
    ["a missing treatment", { role: "hero" }],
    ["a path", { role: "hero", treatment: "inset", src: "/images/hero.webp" }],
    ["a placement key", { role: "hero", treatment: "inset", placement: "global:logo" }],
    ["alt text", { role: "hero", treatment: "inset", alt: "words" }],
  ];
  for (const [name, image] of refused) {
    const bad = mutate((s) => {
      plain(s).image = image;
    });
    assert.ok(validatePresentationSpec(bad, schema()).length > 0, `${name} must be refused`);
  }
});

test("an entry shows an image or a figure, and a beside image needs a split", () => {
  const both = mutate((s) => {
    figureSection(s).image = { role: "hero", treatment: "inset" };
  });
  assert.ok(
    validatePresentationSpec(both, schema()).some((e) => /an image or a figure, not both/.test(e)),
  );
  const beside = mutate((s) => {
    const stacked = sections(s).find(
      (x) => !isObject(x.figure) && (x.arrangement as Obj).layout !== "split",
    ) as Obj;
    stacked.image = { role: "service", treatment: "beside" };
  });
  assert.ok(validatePresentationSpec(beside, schema()).some((e) => /beside needs a split/.test(e)));
});
