// L9_META: layer=test, role=c11_plan_fixture_client, status=active, version=1.0.0
//
// Campaign 11 M4: `npm run pipeline:plan` plans the CI fixture client (fixtures/ci-test-spec.yaml)
// on the compiler path, so the fixture has a complete compile request. These tests keep that
// request honest: its pins hold, it reuses the shared templates and profile, its committed tree
// is the compiler's recorded output, and the plan script names it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";
import { committedLeadCapture, leadCaptureText } from "../../scripts/generate-lead-capture.js";

const ROOT = process.cwd();
const DIR = "semantic/sce-gdr-02";
const REQUEST = `${DIR}/ci-test-client.v1.compile-request.yaml`;
const QAP = `${DIR}/quantumaipartners_com.v1.compile-request.yaml`;
const RESULT = "realized/sce-gdr-02/ci-test-client.compile-result.yaml";

type Pin = { path: string; digest: string };
type Request = {
  semantic_spec: Pin & { ref: string };
  semantic_inputs: (Pin & { ref: string })[];
  compilation_profile: { digest: string };
  outputs: { id: string; path: string; template?: Pin; asset?: Pin }[];
  output_root: string;
};

const read = (path: string) => readFileSync(join(ROOT, path));
const sha256 = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const request = (path: string): Request => parse(read(path).toString("utf8"));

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

test("the plan script plans the fixture spec with the fixture's own compile request", () => {
  const scripts = (
    JSON.parse(read("package.json").toString("utf8")) as { scripts: Record<string, string> }
  ).scripts;
  assert.match(scripts["pipeline:plan"] ?? "", /--spec=fixtures\/ci-test-spec\.yaml/);
  assert.ok((scripts["pipeline:plan"] ?? "").includes(`--compile-request=${REQUEST}`));
  assert.equal(request(REQUEST).semantic_spec.ref, "website-bot.domain-spec/ci-test-client");
});

test("every pin of the fixture request is the current file, and its inputs are its own", () => {
  const req = request(REQUEST);
  const pins = [
    req.semantic_spec,
    ...req.semantic_inputs,
    ...req.outputs.flatMap((output) =>
      [output.template, output.asset].filter((pin) => pin !== undefined),
    ),
  ];
  for (const pin of pins) assert.equal(sha256(read(pin.path)), pin.digest, pin.path);
  const qapInputs = new Set(request(QAP).semantic_inputs.map((input) => input.digest));
  for (const input of req.semantic_inputs) {
    assert.match(input.ref, /\/ci-test-client(\.v1)?$/, input.ref);
    assert.ok(!qapInputs.has(input.digest), `${input.ref} is a QAP input`);
  }
});

test("the fixture request reuses the shared templates and compilation profile", () => {
  const req = request(REQUEST);
  const qap = request(QAP);
  assert.equal(req.compilation_profile.digest, qap.compilation_profile.digest);
  const shared = new Map(
    qap.outputs.filter((o) => o.template).map((o) => [o.template?.path, o.template?.digest]),
  );
  for (const output of req.outputs.filter((o) => o.template))
    assert.equal(output.template?.digest, shared.get(output.template?.path), output.id);
});

test("the fixture's committed lead-capture document is what the generator writes", async () => {
  const doc = await committedLeadCapture(join(ROOT, "semantic/ci-test-client.semantic-spec.yaml"));
  assert.equal(
    read(`${DIR}/ci-test-client.lead-capture.json`).toString("utf8"),
    leadCaptureText(doc),
  );
  assert.equal(doc.form_action, null);
});

test("the fixture's realized tree is exactly the compiler's recorded output, one page per route", () => {
  const req = request(REQUEST);
  // biome-ignore lint/suspicious/noExplicitAny: the compiler's result document is read field by field.
  const result: any = parse(read(RESULT).toString("utf8"));
  assert.equal(result.status, "succeeded");
  const recorded = new Map<string, string>(
    result.provenance.target_observation.observations.map(
      (o: { relative_path: string; observed_content_digest: string }) => [
        o.relative_path,
        o.observed_content_digest,
      ],
    ),
  );
  const realized = files(join(ROOT, req.output_root));
  assert.deepEqual([...realized.keys()].sort(), req.outputs.map((o) => o.path).sort());
  for (const [path, bytes] of realized) assert.equal(sha256(bytes), recorded.get(path), path);
  const spec = parse(read("fixtures/ci-test-spec.yaml").toString("utf8")) as {
    routes: { slug: string }[];
  };
  for (const route of spec.routes) {
    const page =
      route.slug === "/" ? "src/pages/index.astro" : `src/pages${route.slug}/index.astro`;
    assert.ok(realized.has(page), `${route.slug} has its page`);
  }
});

const compilerRoot = process.env.L9_SEMANTIC_COMPILER_ROOT;
test("a clean-root compile of the fixture request is byte-identical to the committed tree", {
  skip: compilerRoot
    ? false
    : "set L9_SEMANTIC_COMPILER_ROOT to a compiler checkout at the qualified pin",
  timeout: 600_000,
}, () => {
  const work = mkdtempSync(join(tmpdir(), "c11-plan-fixture-"));
  try {
    const path = join(work, "request.yaml");
    writeFileSync(path, stringify({ ...request(REQUEST), output_root: join(work, "out") }));
    execFileSync(
      join(compilerRoot as string, ".venv/bin/python"),
      ["-m", "l9_semantic_compiler", "compile", path],
      { cwd: ROOT, stdio: "pipe" },
    );
    assert.deepEqual(files(join(work, "out")), files(join(ROOT, request(REQUEST).output_root)));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
