// L9_META: layer=test, role=c14_capability_registry, status=active, version=1.0.0
//
// Campaign 14 PR 3: capability references resolve to registered implementations. The registry
// (capabilities/registry.json) is the one list; the presentation validator, the shell's dispatcher
// and every compile request must agree with it, and a capability that is not registered is refused
// before it can reach a build.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { validatePresentationSpec } from "../../scripts/generate-presentation-envelope.js";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf-8");
type Entry = {
  slot: string;
  kind?: string;
  /** A capability with markup of its own; a style-only capability names its class instead. */
  component?: { template: string; output: string };
  style?: string;
  accepts: string[];
  runtime: string;
  fallback: string;
  qualification: string;
};
const registry = JSON.parse(read("capabilities/registry.json")) as {
  schema: string;
  capabilities: Record<string, Entry>;
};
const schema = JSON.parse(read("schemas/presentation-spec.schema.json")) as {
  $defs: { figure: { properties: Record<string, unknown> }; capability_ref: { pattern: string } };
};
const REQUESTS = readdirSync(join(ROOT, "semantic/sce-gdr-02")).filter((name) =>
  name.endsWith(".compile-request.yaml"),
);
const SPECS = readdirSync(join(ROOT, "semantic/sce-gdr-02/presentation")).filter((name) =>
  name.endsWith(".presentation.yaml"),
);

test("every registry entry is well formed and names a template that exists", () => {
  assert.equal(registry.schema, "website-bot.capability-registry/v1");
  const ids = Object.keys(registry.capabilities);
  assert.ok(ids.length > 0);
  const figureKeys = new Set(Object.keys(schema.$defs.figure.properties));
  for (const [id, entry] of Object.entries(registry.capabilities)) {
    assert.match(id, new RegExp(schema.$defs.capability_ref.pattern), id);
    assert.ok(Boolean(entry.component) !== Boolean(entry.style), `${id}: a component or a style`);
    if (entry.component) {
      assert.ok(existsSync(join(ROOT, entry.component.template)), `${id}: template`);
      assert.match(
        entry.component.output,
        /^src\/components\/capabilities\/[A-Z][A-Za-z]+\.astro$/,
      );
    } else assert.match(entry.style ?? "", /^capability-[a-z]+(-[a-z]+)*$/, `${id}: style class`);
    assert.ok(["none", "bundled-script"].includes(entry.runtime), `${id}: runtime`);
    assert.ok(["static", "hidden"].includes(entry.fallback), `${id}: fallback`);
    assert.ok(existsSync(join(ROOT, entry.qualification)), `${id}: qualification test`);
    if (entry.slot === "figure")
      for (const key of entry.accepts)
        assert.ok(figureKeys.has(key), `${id} accepts unknown ${key}`);
  }
});

test("every compile request realizes every registered component from its template", () => {
  assert.ok(REQUESTS.length >= 4);
  for (const name of REQUESTS) {
    const request = parse(read(`semantic/sce-gdr-02/${name}`)) as {
      outputs: { path: string; template?: { path: string } }[];
    };
    for (const [id, entry] of Object.entries(registry.capabilities)) {
      if (!entry.component) continue;
      const component = entry.component;
      const output = request.outputs.find((candidate) => candidate.path === component.output);
      assert.equal(output?.template?.path, component.template, `${name}: ${id}`);
    }
  }
});

test("the shell dispatches exactly the registered figure capabilities and stops on any other", () => {
  const figure = read("templates/sce-gdr-02/src/components/Figure.astro.template");
  const block = /const CAPABILITIES = \{([\s\S]*?)\} as const;/.exec(figure)?.[1] ?? "";
  const dispatched = [...block.matchAll(/"([^"]+)":/g)].map((match) => match[1]).sort();
  const registered = Object.entries(registry.capabilities)
    .filter(([, entry]) => entry.slot === "figure")
    .map(([id]) => id)
    .sort();
  assert.deepEqual(dispatched, registered);
  assert.match(figure, /is not a capability this shell carries/);
});

test("every capability a committed presentation spec names is registered", () => {
  for (const name of SPECS) {
    const text = read(`semantic/sce-gdr-02/presentation/${name}`);
    for (const match of text.matchAll(/capability:\s*(\S+)/g))
      assert.ok(registry.capabilities[match[1] as string], `${name}: ${match[1]}`);
  }
});

test("the validator refuses a capability that is not registered", () => {
  const spec = parse(
    read("semantic/sce-gdr-02/presentation/quantumaipartners_com.v1.presentation.yaml"),
  ) as {
    routes: { sections: { figure?: { kind: string; capability?: string } }[] }[];
  };
  const figure = spec.routes
    .flatMap((route) => route.sections)
    .find((s) => s.figure?.kind === "illustration")?.figure;
  assert.ok(figure, "QAP v1 has an illustration");
  assert.deepEqual(validatePresentationSpec(spec, schema), []);
  figure.capability = "website-bot.capability/unregistered-drawing@1";
  assert.ok(
    validatePresentationSpec(spec, schema).some((error) =>
      /unregistered-drawing@1 is not a registered illustration capability/.test(error),
    ),
  );
});
