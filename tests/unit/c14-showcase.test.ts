// L9_META: layer=test, role=c14_showcase_and_challenger, status=active, version=1.0.0
//
// Campaign 14 PR 7: the L9 Visual Capability Showcase and the QAP v3 challenger. The showcase must use
// every registered capability, so a capability cannot be added without joining it. Both are compiled
// on the shared templates and profile, and their committed trees are the compiler's recorded output.
// The motion probe runs on the built showcase (npm and Chromium, no compiler).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import { probeMotion } from "../../src/validation/motion-probe.js";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path));
const sha256 = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const DIR = "semantic/sce-gdr-02";
const CLIENTS = [
  {
    request: `${DIR}/l9-showcase.v1.compile-request.yaml`,
    result: "realized/sce-gdr-02/l9-showcase.compile-result.yaml",
  },
  {
    request: `${DIR}/quantumaipartners_com.v3.compile-request.yaml`,
    result: "realized/sce-gdr-02/quantumaipartners_com.v3.compile-result.yaml",
  },
];
type Pin = { path: string; digest: string };
type Request = {
  semantic_spec: Pin;
  semantic_inputs: (Pin & { ref: string })[];
  compilation_profile: { digest: string };
  outputs: { id: string; path: string; template?: Pin; asset?: Pin }[];
  output_root: string;
};
const request = (path: string): Request => parse(read(path).toString("utf8")) as Request;

function files(root: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else out.set(relative(root, path).replaceAll("\\", "/"), readFileSync(path));
    }
  };
  walk(root);
  return out;
}

test("the showcase uses every registered capability", () => {
  const registry = JSON.parse(read("capabilities/registry.json").toString("utf8")) as {
    capabilities: Record<string, unknown>;
  };
  const spec = read(`${DIR}/presentation/l9-showcase.v1.presentation.yaml`).toString("utf8");
  const used = new Set([...spec.matchAll(/capability:\s*(\S+)/g)].map((match) => match[1]));
  for (const id of Object.keys(registry.capabilities))
    assert.ok(used.has(id), `the showcase does not use ${id}`);
});

test("the showcase uses every registered motion kind, and a scene image layer", () => {
  const registry = JSON.parse(read("capabilities/registry.json").toString("utf8")) as {
    capabilities: Record<string, { motion_kinds?: string[] }>;
  };
  const spec = parse(
    read(`${DIR}/presentation/l9-showcase.v1.presentation.yaml`).toString("utf8"),
  ) as {
    routes: Array<{
      sections: Array<{
        scene?: { capability: string; motion: { kind: string }; layers?: { source: string }[] };
      }>;
    }>;
  };
  const scenes = spec.routes.flatMap((route) => route.sections.flatMap((s) => s.scene ?? []));
  for (const [id, entry] of Object.entries(registry.capabilities))
    for (const kind of entry.motion_kinds ?? [])
      assert.ok(
        scenes.some((scene) => scene.capability === id && scene.motion.kind === kind),
        `the showcase does not use ${id} with ${kind} motion`,
      );
  assert.ok(
    scenes.some((scene) => scene.layers?.some((layer) => layer.source === "image")),
    "the showcase draws no scene image layer",
  );
});

test("the showcase and the challenger are compiled on the shared templates, and their trees are the recorded output", () => {
  const qap = request(`${DIR}/quantumaipartners_com.v2.compile-request.yaml`);
  const shared = new Map(
    qap.outputs.filter((o) => o.template).map((o) => [o.template?.path, o.template?.digest]),
  );
  for (const { request: path, result } of CLIENTS) {
    const req = request(path);
    assert.equal(req.compilation_profile.digest, qap.compilation_profile.digest, path);
    for (const output of req.outputs.filter((o) => o.template))
      assert.equal(
        output.template?.digest,
        shared.get(output.template?.path),
        `${path}: ${output.id}`,
      );
    for (const pin of [req.semantic_spec, ...req.semantic_inputs])
      assert.equal(sha256(read(pin.path)), pin.digest, pin.path);
    // biome-ignore lint/suspicious/noExplicitAny: the compiler's result document is read field by field.
    const recorded: any = parse(read(result).toString("utf8"));
    assert.equal(recorded.status, "succeeded");
    const observed = new Map<string, string>(
      recorded.provenance.target_observation.observations.map(
        (o: { relative_path: string; observed_content_digest: string }) => [
          o.relative_path,
          o.observed_content_digest,
        ],
      ),
    );
    const realized = files(join(ROOT, req.output_root));
    assert.deepEqual([...realized.keys()].sort(), req.outputs.map((o) => o.path).sort(), path);
    for (const [file, bytes] of realized)
      assert.equal(sha256(bytes), observed.get(file), `${path}: ${file}`);
  }
});

test("the challenger is QAP v2's composition with native motion added, and nothing else", () => {
  const v2 = parse(
    read(`${DIR}/presentation/quantumaipartners_com.v2.presentation.yaml`).toString("utf8"),
  ) as Record<string, unknown> & {
    visual_system: { motion: { policy: string } };
    routes: { sections: Record<string, unknown>[] }[];
  };
  const v3 = parse(
    read(`${DIR}/presentation/quantumaipartners_com.v3.presentation.yaml`).toString("utf8"),
  ) as typeof v2;
  assert.equal(v3.visual_system.motion.policy, "scroll_linked");
  const strip = (spec: typeof v2) => {
    const copy = structuredClone(spec) as typeof v2;
    delete copy.spec_id;
    copy.visual_system.motion.policy = "*";
    for (const route of copy.routes) for (const section of route.sections) delete section.scene;
    return copy;
  };
  assert.deepEqual(strip(v3), strip(v2));
});

test("the built showcase passes the motion probe", { timeout: 900_000 }, async () => {
  const work = mkdtempSync(join(tmpdir(), "c14-showcase-"));
  try {
    const built = await compilerPipeline({ root: ROOT, config: {} as never }).build(
      join(ROOT, "realized/sce-gdr-02/l9-showcase"),
      join(work, "site"),
    );
    assert.ok("dist" in built, JSON.stringify(built));
    const report = await probeMotion({ dist: (built as { dist: string }).dist });
    assert.equal(report.status, "PASS", report.findings.map((f) => f.message).join("\n"));
    const capabilities = new Set(
      report.routes.flatMap((route) => route.scenes.map((scene) => scene.capability)),
    );
    assert.deepEqual([...capabilities].sort(), [
      "kinetic-heading",
      "layered-parallax",
      "scroll-reveal",
    ]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
