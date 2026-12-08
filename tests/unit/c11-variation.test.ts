// L9_META: layer=test, role=c11_variation, status=active, version=1.0.0
//
// Campaign 11 lane L4 VARY (W4, W5). Spec: docs/campaigns/campaign-11-sce-gdr-02/lanes/L4-variation-cross-client.md.
//
// W4: QAP-v2 is realized from the same DomainSpec, the same content and the same frozen templates
// and compilation profile as QAP-v1; only the presentation spec differs. Always checked:
// - every template under templates/sce-gdr-02 and the compilation profile are byte-identical to
//   the pins of both the v1 and v2 requests, and both requests pin the same template set (frozen);
// - the two requests differ only in the presentation input and the output root;
// - the DomainSpec and content digests are identical between v1 and v2, the presentation differs;
// - the v2 realized tree is exactly the compiler's recorded output, and run.json binds its digest;
// - v2 places every content section, and its envelope is current.
// W5: the Replay Plumbing spec is refused for the identifier grammar alone (finding L4-G1).
// With L9_SEMANTIC_COMPILER_ROOT naming a compiler checkout at the D-09 pin, the v2 tree is
// also recompiled from a clean root and compared byte for byte.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";
import {
  generatePresentationEnvelope,
  validatePresentationSpec,
} from "../../scripts/generate-presentation-envelope.js";

const ROOT = process.cwd();
const DIR = "semantic/sce-gdr-02";
const V1 = `${DIR}/quantumaipartners_com.v1.compile-request.yaml`;
const V2 = `${DIR}/quantumaipartners_com.v2.compile-request.yaml`;
const PROFILE = `${DIR}/compilation-profile.yaml`;
const TEMPLATES = "templates/sce-gdr-02";
const V2_SPEC = `${DIR}/presentation/quantumaipartners_com.v2.presentation.yaml`;
const V2_ENVELOPE = `${DIR}/presentation/quantumaipartners_com.v2.semantic-spec.yaml`;
const V2_RESULT = "realized/sce-gdr-02/quantumaipartners_com.v2.compile-result.yaml";
const V2_RUN = "realized/sce-gdr-02/quantumaipartners_com.v2.run.json";
const PLUMBING_SPEC = `${DIR}/presentation/replay-plumbing.v1.presentation.yaml`;
const CONTENT = "fixtures/replay-qap/seo-bot/04-structured-content.json";
const DIAGNOSTICS = "docs/campaigns/campaign-11-sce-gdr-02/evidence/variation-diagnostics.json";
const COMPILER_PIN = "9294e4ef50621e922fb3d68335c1f9d36a004a0a";

type Pin = { path: string; digest: string };
type Request = {
  semantic_spec: Pin & { ref: string };
  semantic_inputs: (Pin & { ref: string; revision: string })[];
  compilation_profile: { digest: string };
  outputs: { id: string; path: string; template?: Pin; asset?: Pin }[];
  output_root: string;
};

const read = (path: string) => readFileSync(join(ROOT, path));
const sha256 = (bytes: Buffer | string) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const request = (path: string): Request => parse(read(path).toString("utf8"));
const presentationInput = (req: Request) =>
  req.semantic_inputs.find((input) => input.ref.startsWith("website-bot.presentation-spec/"));

function files(root: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile())
        out.set(relative(root, path).replaceAll("\\", "/"), readFileSync(path));
      else assert.fail(`unexpected non-regular file: ${path}`);
    }
  };
  walk(root);
  return out;
}

/** Digest of a tree: sorted relative paths with the sha256 of each file (as run.json records it). */
function treeDigest(root: string): string {
  const hash = createHash("sha256");
  const entries = [...files(root).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [path, bytes] of entries) {
    hash.update(`${path}\0`);
    hash.update(createHash("sha256").update(bytes).digest());
  }
  return `sha256:${hash.digest("hex")}`;
}

test("templates and the compilation profile are frozen: byte-identical to both requests' pins", () => {
  const v1 = request(V1);
  const v2 = request(V2);
  assert.equal(sha256(read(PROFILE)), v1.compilation_profile.digest, "profile vs v1 pin");
  assert.equal(v2.compilation_profile.digest, v1.compilation_profile.digest, "same profile");
  const pinned = (req: Request) =>
    new Map(
      req.outputs.filter((o) => o.template).map((o) => [o.template?.path, o.template?.digest]),
    );
  assert.deepEqual(pinned(v2), pinned(v1), "both requests pin the same template set");
  const onDisk = files(join(ROOT, TEMPLATES));
  const pins = pinned(v1);
  assert.deepEqual(
    [...onDisk.keys()].map((path) => `${TEMPLATES}/${path}`).sort(),
    [...pins.keys()].sort(),
    "no template beyond the pinned set",
  );
  for (const [path, bytes] of onDisk)
    assert.equal(sha256(bytes), pins.get(`${TEMPLATES}/${path}`), `${path} changed`);
});

test("v1 and v2 requests differ only in the presentation input and the output root", () => {
  const strip = (req: Request) => {
    const copy = structuredClone(req) as Record<string, unknown>;
    delete copy.output_root;
    copy.semantic_inputs = req.semantic_inputs.filter((input) => input !== presentationInput(req));
    copy.outputs = req.outputs.map((output) => {
      const values = (output as { values?: Record<string, { $select?: { source?: string } }> })
        .values;
      if (!values?.presentation?.$select) return output;
      return {
        ...output,
        values: {
          ...values,
          presentation: { $select: { ...values.presentation.$select, source: "*" } },
        },
      };
    });
    return copy;
  };
  assert.deepEqual(strip(request(V2)), strip(request(V1)));
});

test("W4: same DomainSpec and content digests, a different presentation", () => {
  const v1 = request(V1);
  const v2 = request(V2);
  assert.equal(v2.semantic_spec.digest, v1.semantic_spec.digest, "DomainSpec digest");
  const content = (req: Request) =>
    req.semantic_inputs.find((input) =>
      input.ref.startsWith("seo-bot.structured-content-package/"),
    );
  assert.equal(content(v2)?.digest, content(v1)?.digest, "content digest");
  assert.notEqual(presentationInput(v2)?.digest, presentationInput(v1)?.digest);
  assert.notEqual(presentationInput(v2)?.revision, presentationInput(v1)?.revision);
  for (const req of [v1, v2]) {
    assert.equal(sha256(read(req.semantic_spec.path)), req.semantic_spec.digest);
    for (const input of req.semantic_inputs)
      assert.equal(sha256(read(input.path)), input.digest, input.ref);
  }
});

test("v2 changes no claim: every fictional figure keeps v1's disclosure labels (audit L4-A1)", () => {
  type Figure = {
    fictional?: boolean;
    caption?: string;
    caption_detail?: string;
    skip_label?: string;
  };
  const figures = (path: string): Figure[] =>
    (
      parse(read(path).toString("utf8")) as { routes: { sections: { figure?: Figure }[] }[] }
    ).routes.flatMap((route) =>
      route.sections.flatMap((section) => (section.figure ? [section.figure] : [])),
    );
  const v1 = figures(`${DIR}/presentation/quantumaipartners_com.v1.presentation.yaml`).filter(
    (f) => f.fictional,
  );
  const v2 = figures(V2_SPEC).filter((f) => f.fictional);
  const v1Disclosure = new Set(v1.map((f) => f.caption_detail).filter(Boolean));
  assert.ok(v1Disclosure.size > 0, "v1 states a fictional disclosure");
  for (const figure of v2) {
    assert.ok(figure.caption, "a fictional figure carries a caption");
    assert.ok(v1Disclosure.has(figure.caption_detail), "v2 keeps v1's fictional disclosure");
  }
  const illustrations = v2.filter((f) => (f as { kind?: string }).kind === "illustration");
  for (const figure of illustrations)
    assert.ok(figure.skip_label, "a fictional illustration keeps its skip link");
});

test("v2's envelope is current and v2 places every content section", () => {
  assert.equal(read(V2_ENVELOPE).toString("utf8"), generatePresentationEnvelope(V2_SPEC));
  const spec = parse(read(V2_SPEC).toString("utf8")) as {
    routes: { route: string; sections: { content: string[] }[] }[];
  };
  const routes = JSON.parse(read(CONTENT).toString("utf8")).payload.routes as {
    path: string;
    sections: { section_id: string }[];
    faqs: unknown[];
  }[];
  assert.deepEqual(spec.routes.map((r) => r.route).sort(), routes.map((r) => r.path).sort());
  for (const page of routes) {
    const placed =
      spec.routes.find((r) => r.route === page.path)?.sections.flatMap((s) => s.content) ?? [];
    for (const section of page.sections)
      assert.ok(placed.includes(section.section_id), `${page.path}: ${section.section_id}`);
    if (page.faqs.length > 0) assert.ok(placed.includes("faqs"), `${page.path}: faqs`);
  }
});

test("the v2 realized tree is exactly the compiler's recorded output, bound by run.json", () => {
  const req = request(V2);
  // biome-ignore lint/suspicious/noExplicitAny: the compiler's result document is read field by field.
  const res: any = parse(read(V2_RESULT).toString("utf8"));
  assert.equal(res.status, "succeeded");
  const recorded = new Map<string, string>(
    res.provenance.target_observation.observations.map(
      (o: { relative_path: string; observed_content_digest: string }) => [
        o.relative_path,
        o.observed_content_digest,
      ],
    ),
  );
  const realized = files(join(ROOT, req.output_root));
  assert.deepEqual([...realized.keys()].sort(), req.outputs.map((o) => o.path).sort());
  for (const [path, bytes] of realized) assert.equal(sha256(bytes), recorded.get(path), path);
  const run = JSON.parse(read(V2_RUN).toString("utf8"));
  assert.equal(run.compile.request.digest, sha256(read(V2)));
  assert.equal(run.compile.compiler.revision, COMPILER_PIN);
  assert.equal(run.compile.realized_tree_digest, treeDigest(join(ROOT, req.output_root)));
  assert.ok(
    run.resolved_dependencies.count > 0 &&
      run.resolved_dependencies.entries.length === run.resolved_dependencies.count,
  );
});

test("the variation diagnostics cover every route and stay diagnostics (D-08)", () => {
  const diagnostics = JSON.parse(read(DIAGNOSTICS).toString("utf8"));
  assert.equal(diagnostics.kind, "diagnostic");
  const routes = (
    JSON.parse(read(CONTENT).toString("utf8")).payload.routes as { path: string }[]
  ).map((r) => r.path);
  assert.deepEqual(Object.keys(diagnostics.routes).sort(), routes.sort());
  for (const route of Object.values(diagnostics.routes) as { dom_tag_sequence_distance: number }[])
    assert.ok(route.dom_tag_sequence_distance >= 0 && route.dom_tag_sequence_distance <= 1);
});

test("W5: the Replay Plumbing spec is refused for the identifier grammar alone (finding L4-G1)", () => {
  const schema = JSON.parse(read("schemas/presentation-spec.schema.json").toString("utf8"));
  const errors = validatePresentationSpec(parse(read(PLUMBING_SPEC).toString("utf8")), schema);
  assert.ok(errors.length > 0, "L4-G1 is fixed: realize W5 and replace this witness");
  for (const error of errors)
    assert.match(error, /^\/(spec_id|client_id|domain_spec\/ref): /, error);
});

const compilerRoot = process.env.L9_SEMANTIC_COMPILER_ROOT;
test("W4: a clean-root compile of v2 is byte-identical to the committed tree", {
  skip: compilerRoot
    ? false
    : "set L9_SEMANTIC_COMPILER_ROOT to a compiler checkout at the D-09 pin (the compiler is not a Website-Bot dependency)",
  timeout: 600_000,
}, () => {
  const root = compilerRoot as string;
  assert.equal(
    execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    COMPILER_PIN,
  );
  const work = mkdtempSync(join(tmpdir(), "c11-variation-"));
  try {
    const path = join(work, "request.yaml");
    writeFileSync(path, stringify({ ...request(V2), output_root: join(work, "out") }));
    execFileSync(join(root, ".venv/bin/python"), ["-m", "l9_semantic_compiler", "compile", path], {
      cwd: ROOT,
      stdio: "pipe",
    });
    assert.deepEqual(files(join(work, "out")), files(join(ROOT, request(V2).output_root)));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
