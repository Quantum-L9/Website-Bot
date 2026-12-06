// L9_META: layer=test, role=sce_gdr_01_e4_realization_contract, status=active, version=1.0.0
//
// SCE-GDR-01 lane GDR-E4 (W3, W5, W6). Spec: docs/sce-gdr-01/GDR-E4.spec.md.
//
// The L9 semantic compiler is the only realizer. Its generic templated-text and opaque-asset
// targets (compiler #123) render each client site from Website-Bot-owned inputs:
//   semantic/<client>.semantic-spec.yaml        the DomainSpec envelope (GDR-E2)
//   templates/sce-gdr-01/                       the site templates
//   semantic/sce-gdr-01/<client>.compile-request.yaml
// The compiler writes realized/sce-gdr-01/<client>/. Its own stdout is committed as
// realized/sce-gdr-01/<client>.compile-result.yaml, from a clean output root. Nothing under
// realized/ is edited by hand.
//
// Always checked:
// - every pin in each request (spec, content package, templates, assets, profile) is the
//   current file's sha256, so the realization is not stale against its inputs;
// - the realized tree is exactly the requested outputs, and each file's bytes are the bytes
//   the compiler recorded (so no realized file was edited after the compile);
// - provenance and the receipt list the digest of the spec, every template, every asset and
//   the SEO-Bot package;
// - W6: both clients use the same templates and the same compiler identity; only the inputs
//   differ.
// With L9_SEMANTIC_COMPILER_ROOT pointing at a compiler checkout at COMPILER_COMMIT, it also
// regenerates each site twice and asserts the bytes equal the committed tree (W5).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";

const ROOT = process.cwd();
const COMPILER_COMMIT = "064cbf9e79e5fb0f6759abe520441228d7a184af";
const COMPILER_IDENTITY = { compiler: "l9-semantic-compiler", version: "0.19.0" };
const QAP = "quantumaipartners_com";
const SIP = "supplementalinsurancepros_com";
const SEO_BOT_PACKAGE = "fixtures/replay-qap/seo-bot/04-structured-content.json";
const SEO_BOT_PACKAGE_SHA256 = "dcfe7df98274da24fd23f7cf60b62445f5efd33cefcce5683af51d8ec0c688ed";
const QAP_SPEC_SHA256 = "9a6f6b4d3f6980dc6bd45a78039ebfb3d052ac22152667155fa37cc4e9fd7bc5";
const QAP_ROUTES = ["/", "/crm-transformation", "/revops", "/how-it-works", "/contact"];

type Pin = { path: string; digest: string };
type Output = { id: string; path: string; template?: Pin; asset?: Pin };
type Request = {
  semantic_spec: Pin & { ref: string; revision: string };
  semantic_inputs: (Pin & { ref: string })[];
  compilation_profile: { digest: string };
  outputs: Output[];
  output_root: string;
};

const sha256 = (bytes: Buffer | string) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const fileDigest = (path: string) => sha256(readFileSync(join(ROOT, path)));
const request = (client: string): Request =>
  parse(readFileSync(join(ROOT, `semantic/sce-gdr-01/${client}.compile-request.yaml`), "utf8"));
// biome-ignore lint/suspicious/noExplicitAny: the compiler's result document is checked field by field.
const result = (client: string): any =>
  parse(readFileSync(join(ROOT, `realized/sce-gdr-01/${client}.compile-result.yaml`), "utf8"));

function files(root: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (dir: string) => {
    // Entry types come from the directory read itself, so no stat precedes the read (no TOCTOU).
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile())
        out.set(relative(root, path).split("\\").join("/"), readFileSync(path));
      else assert.fail(`unexpected non-regular file in a realized tree: ${path}`);
    }
  };
  walk(root);
  return out;
}

for (const client of [QAP, SIP]) {
  test(`${client}: every request pin is the current input's sha256`, () => {
    const req = request(client);
    assert.equal(fileDigest(req.semantic_spec.path), req.semantic_spec.digest);
    for (const input of req.semantic_inputs) assert.equal(fileDigest(input.path), input.digest);
    assert.equal(
      fileDigest("semantic/sce-gdr-01/compilation-profile.yaml"),
      req.compilation_profile.digest,
    );
    for (const output of req.outputs) {
      const pin = output.template ?? output.asset;
      assert.ok(pin, `${output.id} names a template or an asset`);
      assert.equal(fileDigest(pin.path), pin.digest, output.id);
    }
  });

  test(`${client}: the realized tree is exactly the compiler's recorded output`, () => {
    const req = request(client);
    const res = result(client);
    assert.equal(res.status, "succeeded");
    assert.deepEqual(res.receipt.producer_identity, COMPILER_IDENTITY);
    const recorded = new Map<string, string>(
      res.provenance.target_observation.observations.map(
        (o: { relative_path: string; observed_content_digest: string }) => [
          o.relative_path,
          o.observed_content_digest,
        ],
      ),
    );
    const realized = files(join(ROOT, req.output_root));
    assert.deepEqual(
      [...realized.keys()].sort(),
      req.outputs.map((o) => o.path).sort(),
      "no file beyond the requested outputs",
    );
    for (const [path, bytes] of realized) assert.equal(sha256(bytes), recorded.get(path), path);
  });

  test(`${client}: provenance and receipt list every consumed input's digest`, () => {
    const req = request(client);
    const res = result(client);
    const pinned = new Map<string, string>(
      res.provenance.pinned_inputs.map((p: { path: string; digest: string }) => [p.path, p.digest]),
    );
    for (const output of req.outputs) {
      const pin = (output.template ?? output.asset) as Pin;
      assert.equal(pinned.get(pin.path), pin.digest, output.id);
    }
    const receipt = new Map<string, string>(
      res.receipt.inputs.map((i: { ref: string; digest: string }) => [i.ref, i.digest]),
    );
    assert.equal(receipt.get(req.semantic_spec.ref), req.semantic_spec.digest);
    assert.equal(res.provenance.semantic_spec.digest, req.semantic_spec.digest);
    for (const input of req.semantic_inputs) assert.equal(receipt.get(input.ref), input.digest);
  });
}

test("QAP: the operator-chosen spec, five routes, the locked logo and the pinned SEO-Bot copy", () => {
  const req = request(QAP);
  const envelope = parse(readFileSync(join(ROOT, req.semantic_spec.path), "utf8"));
  assert.equal(envelope.revision, `sha256:${QAP_SPEC_SHA256}`);
  assert.equal(
    fileDigest("inputs/quantum_ai_partners/domain_spec.normalized.yaml"),
    `sha256:${QAP_SPEC_SHA256}`,
  );
  const pages = req.outputs.filter((o) => o.path.startsWith("src/pages/"));
  assert.deepEqual(
    pages.map((o) => o.path),
    QAP_ROUTES.map((r) => `src/pages/${r === "/" ? "index" : r.slice(1)}.astro`),
  );
  const [content] = req.semantic_inputs;
  assert.equal(content.path, SEO_BOT_PACKAGE);
  assert.equal(content.digest, `sha256:${SEO_BOT_PACKAGE_SHA256}`);
  const logo = req.outputs.find((o) => o.asset);
  assert.equal(
    logo?.asset?.path,
    "inputs/quantum_ai_partners/assets/quantum-ai-partners-logo-LOCKED.jpg",
  );
  // Every route's copy comes from the package: its metadata title is in the realized data.
  const site = readFileSync(join(ROOT, req.output_root, "src/data/site.ts"), "utf8");
  const pkg = JSON.parse(readFileSync(join(ROOT, SEO_BOT_PACKAGE), "utf8"));
  for (const route of pkg.payload.routes)
    assert.ok(site.includes(JSON.stringify(route.metadata.title)));
});

test("W6: both clients use the same templates and compiler; only the inputs differ", () => {
  const templates = (client: string) =>
    new Set(
      request(client)
        .outputs.filter((o) => o.template)
        .map((o) => `${o.template?.path}@${o.template?.digest}`),
    );
  assert.deepEqual([...templates(SIP)].sort(), [...templates(QAP)].sort());
  assert.deepEqual(result(SIP).receipt.producer_identity, result(QAP).receipt.producer_identity);
  assert.notEqual(request(SIP).semantic_spec.digest, request(QAP).semantic_spec.digest);
});

const compilerRoot = process.env.L9_SEMANTIC_COMPILER_ROOT;
test("W5: regenerating each site twice is byte-identical to the committed tree", {
  skip: compilerRoot
    ? false
    : "set L9_SEMANTIC_COMPILER_ROOT to a compiler checkout at COMPILER_COMMIT (the compiler is not a Website-Bot dependency)",
}, () => {
  const root = compilerRoot as string;
  assert.equal(
    execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    COMPILER_COMMIT,
  );
  const python = join(root, ".venv/bin/python");
  for (const client of [QAP, SIP]) {
    const committed = files(join(ROOT, request(client).output_root));
    for (const run of [1, 2]) {
      const work = mkdtempSync(join(tmpdir(), `sce-gdr-e4-${client}-${run}-`));
      try {
        const req = { ...request(client), output_root: join(work, "out") };
        const path = join(work, "request.yaml");
        writeFileSync(path, stringify(req));
        execFileSync(python, ["-m", "l9_semantic_compiler", "compile", path], {
          cwd: ROOT,
          stdio: "pipe",
        });
        assert.deepEqual(files(join(work, "out")), committed, `${client} run ${run}`);
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    }
  }
});

// GDR-ASTRO (security): the highest first_patched_version among the 28 Dependabot alerts on the
// realized package.json files (astro <= 5.16.9) is 7.4.7 (GHSA-r3h5-4585-7x3w).
const ASTRO_MIN_PATCHED = [7, 4, 7];
const versionAtLeast = (version: string, floor: number[]) => {
  const parts = version.split(".").map(Number);
  for (const [index, bound] of floor.entries()) {
    if (parts[index] !== bound) return parts[index] > bound;
  }
  return true;
};

for (const client of [QAP, SIP]) {
  test(`${client}: astro is pinned at or above every patched version, static output, no image service`, () => {
    const root = join(ROOT, request(client).output_root);
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    const astro: string = pkg.dependencies.astro;
    assert.match(astro, /^\d+\.\d+\.\d+$/, "astro is pinned to an exact version");
    assert.ok(versionAtLeast(astro, ASTRO_MIN_PATCHED), `astro ${astro} < 7.4.7`);
    assert.equal(pkg.engines.node, ">=22.23.4");
    // No adapter or integration: GHSA-2pvr (Host-header SSRF) needs on-demand rendering.
    assert.deepEqual(Object.keys(pkg.dependencies).sort(), [
      "@astrojs/check",
      "astro",
      "typescript",
    ]);
    assert.match(readFileSync(join(root, "astro.config.mjs"), "utf8"), /output: "static"/);
    // No image service: GHSA-26w7 (AVIF RCE) needs astro image optimization.
    for (const [path, bytes] of files(root)) {
      if (/\.(astro|ts|mjs)$/.test(path)) {
        assert.doesNotMatch(bytes.toString("utf8"), /astro:assets|getImage|<Image|<Picture/, path);
      }
    }
  });
}
