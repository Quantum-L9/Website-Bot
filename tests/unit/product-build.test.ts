// L9_META: layer=test, role=product_build, status=active, version=1.0.0
//
// The canonical product build that runs beside the current compile (src/realization/productBuild.ts):
// it accepts only the same files with the same bytes, and every doubt is a typed refusal.
// The compiler here is a double that keeps its documented output form; the real one is exercised by
// scripts/quality/build-replay-site.ts when L9_SEMANTIC_AUTHORITY_ROOT is set.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { validateRealizationEvidence } from "../../src/pipeline/evidence/RealizationEvidence.js";
import { readCompileRequest } from "../../src/realization/compileRequestSelection.js";
import { buildSiteProduct } from "../../src/realization/productBuild.js";
import type { CompilerPin, ProcessRunner } from "../../src/realization/semanticCompiler.js";
import { SITE_BINDING, type SiteRequest } from "../../src/realization/siteProduct.js";
import { sha256Text } from "../../src/services/hashing.js";

const ROOT = process.cwd();
const REQUEST = "semantic/c16/scrapmanagement_com.champion.compile-request.yaml";
const D = (text: string) => `sha256:${sha256Text(text)}`;
const PIN: CompilerPin = {
  repository: "Quantum-L9/l9-semantic-compiler-engine",
  sha: "a".repeat(40),
  version: "0.0.0",
  package: "l9_semantic_compiler",
  package_digest: D("package"),
  product_build: {
    authority_revision: "b".repeat(40),
    candidate: { revision: "c".repeat(40), gate: "gate" },
  },
};
const site = (path: string) => `file ${path}\n`;

// biome-ignore lint/suspicious/noExplicitAny: an open YAML document, edited field by field
type Manifest = Record<string, any>;

interface Behaviour {
  refuse?: "product-lock" | "package-build";
  manifest?: (manifest: Manifest) => void;
  report?: Record<string, unknown>;
  file?: { path: string; text: string };
}

function double(behaviour: Behaviour, calls: string[][]): ProcessRunner {
  return {
    async run(_command, args, { cwd }) {
      const command = args[2] as string;
      calls.push(args);
      if (behaviour.refuse === command)
        return {
          exitCode: 2,
          stdout: stringify({ typed_failure: "TYPED", message: "why" }),
          stderr: "",
        };
      if (command === "product-lock") {
        writeFileSync(join(cwd, "semantics.lock.yaml"), "lock\n");
        return { exitCode: 0, stdout: "status: generated\n", stderr: "" };
      }
      const contractText = readFileSync(join(cwd, "site-realization.yaml"), "utf-8");
      const contract = parse(contractText) as { outputs: { path: string }[] };
      const tree = join(args[args.indexOf("--output-dir") + 1] as string, "package");
      const topology = parse(readFileSync(join(cwd, "product-topology.yaml"), "utf-8"));
      const manifest = {
        product_ref: topology.product.id,
        target_binding: SITE_BINDING,
        authority_revision: `Quantum-L9/.github@${"c".repeat(40)}`,
        binding_admission: "pending_admission",
        manifest_digest: D("manifest"),
        implementation_ir_digest: D("ir"),
        emission: {
          record_digest: D("record"),
          site_realization_contract: {
            ref: `${topology.product.id}.contract/site-realization@1`,
            digest: D(contractText),
          },
          artifacts: contract.outputs.map(({ path }) => ({ path, digest: D(site(path)) })),
        },
      };
      behaviour.manifest?.(manifest);
      const write = (path: string, text: string) => {
        mkdirSync(dirname(join(tree, path)), { recursive: true });
        writeFileSync(join(tree, path), text);
      };
      for (const { path } of contract.outputs) write(path, site(path));
      if (behaviour.file) write(behaviour.file.path, behaviour.file.text);
      write("evidence/artifact-manifest.yaml", stringify(manifest));
      const report = { status: "built_unrealized", unresolved: [], ...behaviour.report };
      return { exitCode: 0, stdout: stringify(report), stderr: "" };
    },
  };
}

async function build(
  behaviour: Behaviour = {},
  options: { pin?: CompilerPin; realized?: (dir: string) => void; authority?: boolean } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "product-build-"));
  const calls: string[][] = [];
  try {
    const request = readCompileRequest(REQUEST, ROOT) as SiteRequest;
    const realized = join(dir, "realized");
    for (const { path } of request.outputs) {
      mkdirSync(dirname(join(realized, path)), { recursive: true });
      writeFileSync(join(realized, path), site(path));
    }
    options.realized?.(realized);
    if (options.authority !== false) mkdirSync(join(dir, "authority/.git"), { recursive: true });
    const record = await buildSiteProduct(request, realized, {
      installation: { python: "python" } as never,
      pin: options.pin ?? PIN,
      runner: double(behaviour, calls),
      authorityRoot: join(dir, "authority"),
      workspaceRoot: ROOT,
      work: join(dir, "work"),
    });
    return { record, calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("an identical site is recorded with its exact product coordinates, and is not called realized", async () => {
  const { record, calls } = await build();
  assert.deepEqual(
    calls.map((args) => args[2]),
    ["product-lock", "package-build"],
  );
  const flag = (args: string[] | undefined, name: string) => args?.[args.indexOf(name) + 1];
  assert.equal(flag(calls[0], "--authority-revision"), "b".repeat(40));
  assert.equal(flag(calls[1], "--pending-admission-gate"), "gate");
  assert.equal(flag(calls[1], "--candidate-authority-revision"), "c".repeat(40));
  assert.equal(record.binding.revision, `Quantum-L9/.github@${"c".repeat(40)}`);
  assert.equal(record.product_ref, "website-bot.site/scrapmanagement_com");
  assert.equal(record.manifest_digest, D("manifest"));
  assert.equal(record.implementation_ir_digest, D("ir"));
  assert.equal(record.lock_digest, D("lock\n"));
  assert.equal(record.binding_admission, "pending_admission");
  assert.equal(record.realized, false);
});

test("an admitted binding needs no candidate and no gate", async () => {
  const pin = { ...PIN, product_build: { authority_revision: "b".repeat(40) } };
  const admitted = (m: Manifest) => {
    m.binding_admission = "admitted";
    m.authority_revision = `Quantum-L9/.github@${"b".repeat(40)}`;
  };
  const { record, calls } = await build({ manifest: admitted }, { pin });
  assert.equal(record.binding_admission, "admitted");
  assert.ok(!calls[1]?.includes("--pending-admission-gate"));
  await assert.rejects(
    build(
      {
        manifest: (m) => {
          m.authority_revision = `Quantum-L9/.github@${"b".repeat(40)}`;
        },
      },
      { pin },
    ),
    /not admitted, and the pin names no candidate/,
  );
});

const REFUSALS: [string, RegExp, Behaviour, Parameters<typeof build>[1]?][] = [
  ["no authority checkout", /is not a git checkout/, {}, { authority: false }],
  [
    "a pin without a revision",
    /names no authority revision/,
    {},
    { pin: { ...PIN, product_build: undefined } },
  ],
  ["a refused lock", /product-lock exited 2: TYPED why/, { refuse: "product-lock" }],
  ["a refused build", /package-build exited 2: TYPED why/, { refuse: "package-build" }],
  ["an unresolved build", /package-build reports unresolved/, { report: { status: "unresolved" } }],
  ["a build with unresolved subjects", /package-build reports/, { report: { unresolved: ["x"] } }],
  [
    "another binding",
    /by l9\.binding\/other/,
    {
      manifest: (m) => {
        m.target_binding = "l9.binding/other@1";
      },
    },
  ],
  [
    "a binding read at another revision",
    /was read at Quantum-L9\/\.github@d/,
    {
      manifest: (m) => {
        m.authority_revision = `Quantum-L9/.github@${"d".repeat(40)}`;
      },
    },
  ],
  [
    "a file without a digest",
    /files without digests/,
    {
      manifest: (m) => {
        m.emission.artifacts[0].digest = undefined;
      },
    },
  ],
  [
    "another product",
    /artifact manifest is of other/,
    {
      manifest: (m) => {
        m.product_ref = "other";
      },
    },
  ],
  [
    "another contract",
    /another site contract/,
    {
      manifest: (m) => {
        m.emission.site_realization_contract.digest = D("x");
      },
    },
  ],
  [
    "a file the manifest does not record",
    /differ from the artifact manifest: public\/extra/,
    { file: { path: "public/extra", text: "x" } },
  ],
  [
    "an edited file",
    /differ from the artifact manifest: package\.json/,
    { file: { path: "package.json", text: "x" } },
  ],
  [
    "a site unlike the current compile",
    /differ from the current compile: package\.json/,
    {},
    { realized: (dir) => writeFileSync(join(dir, "package.json"), "x") },
  ],
  [
    "a manifest without an IR digest",
    /states no implementation_ir_digest/,
    {
      manifest: (m) => {
        delete m.implementation_ir_digest;
      },
    },
  ],
  [
    "an unknown admission",
    /unknown binding admission/,
    {
      manifest: (m) => {
        m.binding_admission = "maybe";
      },
    },
  ],
];
for (const [label, message, behaviour, options] of REFUSALS)
  test(`refused: ${label}`, async () => {
    await assert.rejects(
      build(behaviour, options),
      (error: unknown) =>
        error instanceof BuildError &&
        error.code === "COMPILER_REALIZATION_FAILED" &&
        message.test(error.message),
    );
  });

test("realization evidence accepts a whole product build record and refuses a claim of realization", async () => {
  const { record } = await build();
  const digest = D("x");
  const evidence = {
    schema: "website-bot.realization-evidence/v1",
    build_id: "b",
    client_id: "c",
    compiler: { repository: "r", sha: "a".repeat(40), version: "1", executable_digest: digest },
    request_digest: digest,
    request_template_digest: digest,
    inputs: [{ role: "semantic_spec", ref: "r", path: "p", digest }],
    profile: { ref: "p", revision: "1", digest },
    status: "succeeded",
    output_digest: digest,
    output_tree_digest: digest,
    output_files: [{ path: "p", digest }],
    receipt_digest: digest,
    receipt_identity: "i",
    semantic_equivalence_independence: "producer_self_check",
    compile_result_sha256: digest,
    post_realization_transformations: [],
    recorded_at: "now",
  };
  validateRealizationEvidence(evidence);
  validateRealizationEvidence({ ...evidence, product_build: record });
  for (const bad of [
    { realized: true },
    { manifest_digest: "" },
    { binding_admission: "yes" },
    { binding: { ref: "r", revision: "main" } },
  ])
    assert.throws(
      () => validateRealizationEvidence({ ...evidence, product_build: { ...record, ...bad } }),
      /product build/,
    );
});
