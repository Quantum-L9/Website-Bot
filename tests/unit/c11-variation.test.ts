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
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";
import { runEvidence } from "../../scripts/c11/evidence.js";
import {
  generatePresentationEnvelope,
  validatePresentationSpec,
} from "../../scripts/generate-presentation-envelope.js";
import { FORM_STYLE_TEMPLATE } from "../../src/realization/formStyle.js";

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
const PLUMBING = `${DIR}/replay-plumbing.v1.compile-request.yaml`;
const PLUMBING_RESULT = "realized/sce-gdr-02/replay-plumbing.compile-result.yaml";
const PLUMBING_SPEC = `${DIR}/presentation/replay-plumbing.v1.presentation.yaml`;
const CONTENT = "fixtures/replay-qap/seo-bot/04-structured-content.json";
const DIAGNOSTICS = "docs/campaigns/campaign-11-sce-gdr-02/evidence/variation-diagnostics.json";
const COMPILER_PIN = "e50edfc1b969414712d7f525087c4287711cd25b";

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
    [...pins.keys(), FORM_STYLE_TEMPLATE].sort(),
    "no template beyond the pinned set and the one a site has to ask for",
  );
  for (const [path, bytes] of onDisk)
    if (`${TEMPLATES}/${path}` === FORM_STYLE_TEMPLATE) assert.ok(!pins.has(FORM_STYLE_TEMPLATE));
    else assert.equal(sha256(bytes), pins.get(`${TEMPLATES}/${path}`), `${path} changed`);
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

test("W5: the Replay Plumbing spec is admitted by the presentation schema (L4-G1 resolved)", () => {
  const schema = JSON.parse(read("schemas/presentation-spec.schema.json").toString("utf8"));
  const errors = validatePresentationSpec(parse(read(PLUMBING_SPEC).toString("utf8")), schema);
  assert.deepEqual(errors, []);
});

test("W5: the Replay Plumbing request reuses the QAP templates and profile, and nothing of QAP's", () => {
  const v1 = request(V1);
  const w5 = request(PLUMBING);
  assert.equal(w5.compilation_profile.digest, v1.compilation_profile.digest, "same profile");
  const pinned = new Map(
    v1.outputs.filter((o) => o.template).map((o) => [o.template?.path, o.template?.digest]),
  );
  const templates = w5.outputs.filter((o) => o.template);
  assert.ok(templates.length > 0);
  for (const output of templates) {
    assert.ok(output.template?.path.startsWith(`${TEMPLATES}/`), output.id);
    assert.equal(output.template?.digest, pinned.get(output.template?.path), output.id);
  }
  const qap = new Set(v1.semantic_inputs.map((input) => input.digest));
  qap.add(v1.semantic_spec.digest);
  assert.notEqual(w5.semantic_spec.digest, v1.semantic_spec.digest, "its own DomainSpec");
  for (const input of w5.semantic_inputs)
    assert.ok(!qap.has(input.digest), `${input.ref} is a QAP input`);
  for (const pin of [w5.semantic_spec, ...w5.semantic_inputs])
    assert.equal(sha256(read(pin.path)), pin.digest, pin.path);
});

test("W5: the realized Replay Plumbing tree is exactly the compiler's recorded output", () => {
  const req = request(PLUMBING);
  // biome-ignore lint/suspicious/noExplicitAny: the compiler's result document is read field by field.
  const res: any = parse(read(PLUMBING_RESULT).toString("utf8"));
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
});

test("W5: the Replay Plumbing spec places two pictures and the realized tree renders them by placement", () => {
  const spec = parse(read(PLUMBING_SPEC).toString("utf8")) as {
    routes: { route: string; sections: { image?: { role: string } }[] }[];
  };
  const placed = spec.routes.flatMap((route) =>
    route.sections.flatMap((s) => (s.image ? [`${route.route}:${s.image.role}`] : [])),
  );
  assert.deepEqual(placed.sort(), ["/:hero", "/:service"]);
  const realized = files(join(ROOT, request(PLUMBING).output_root));
  const component = realized.get("src/components/Image.astro")?.toString("utf8") ?? "";
  assert.match(component, /data-image-slot=\{delivered\.placement\}/);
  assert.match(component, /width=\{delivered\.width\} height=\{delivered\.height\}/);
  assert.match(realized.get("src/components/Section.astro")?.toString("utf8") ?? "", /<Image /);
});

test("W5: the realized Replay Plumbing tree carries no QAP residue", () => {
  const realized = files(join(ROOT, request(PLUMBING).output_root));
  for (const [path, bytes] of realized) {
    if (!/\.(astro|ts|mjs|css|json|md|txt)$/.test(path)) continue;
    assert.doesNotMatch(bytes.toString("utf8"), /quantum|qap\b/i, path);
  }
});

const compilerRoot = process.env.L9_SEMANTIC_COMPILER_ROOT;
test("W5: a clean-root compile of Replay Plumbing is byte-identical to the committed tree", {
  skip: compilerRoot
    ? false
    : "set L9_SEMANTIC_COMPILER_ROOT to a compiler checkout at the qualified pin",
  timeout: 600_000,
}, () => {
  const root = compilerRoot as string;
  const work = mkdtempSync(join(tmpdir(), "c11-w5-"));
  try {
    const path = join(work, "request.yaml");
    writeFileSync(path, stringify({ ...request(PLUMBING), output_root: join(work, "out") }));
    execFileSync(join(root, ".venv/bin/python"), ["-m", "l9_semantic_compiler", "compile", path], {
      cwd: ROOT,
      stdio: "pipe",
    });
    assert.deepEqual(files(join(work, "out")), files(join(ROOT, request(PLUMBING).output_root)));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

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

// ── W4 build evidence, produced in CI (CTO decision 2026-12-08) ──────────────────────────
// The authoring session may not build a realized tree, so this build, the W6 checks and axe run
// in CI: Analyze (central Core) runs this file in make test-fast with Playwright's Chromium and
// npm registry access. Outside CI it is NOT_RUN, never PASS. Removal trigger: none; it is the
// evidence path for QAP-v2's build. The run.json build section cites the CI run that passed it.

const IN_CI = process.env.CI === "true";
const V2_ACCEPTANCE_OUT = "build/c11-l4-ci-evidence/quantumaipartners_com.v2";

function runTool(tool: string, args: string[], cwd: string): string {
  return execFileSync(tool, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

test("W4 build in CI: QAP-v2 builds, renders the fictional disclosure, and passes W6 and axe", {
  skip: IN_CI
    ? false
    : "NOT_RUN outside CI: the QAP-v2 build and W6/axe evidence are produced in CI (CTO decision 2026-12-08)",
  timeout: 540_000,
}, async () => {
  const req = request(V2);
  const work = mkdtempSync(join(tmpdir(), "c11-l4-v2-build-"));
  try {
    const site = join(work, "site");
    cpSync(join(ROOT, req.output_root), site, { recursive: true });
    runTool("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund"], site);
    let tree = "";
    try {
      tree = runTool("npm", ["ls", "--all", "--json"], site);
    } catch (error) {
      tree = String((error as { stdout?: string }).stdout ?? "");
    }
    const packages = new Set<string>();
    const walk = (node: { dependencies?: Record<string, { version?: string }> }) => {
      for (const [name, child] of Object.entries(node.dependencies ?? {})) {
        packages.add(`${name}@${child.version ?? "?"}`);
        walk(child as typeof node);
      }
    };
    walk(JSON.parse(tree));
    assert.ok(packages.size > 0, "npm resolved the realized tree's dependencies");
    runTool("npx", ["--no-install", "astro", "build"], site);
    const dist = join(site, "dist");

    // The fictional disclosure (L4-G7, #438) and the primary action (L4-G6) are rendered.
    const crm = readFileSync(join(dist, "crm-transformation/index.html"), "utf8");
    assert.match(crm, /class="caption-detail"[^>]*>\s*\(fictional illustrative example\)/);
    for (const page of [
      "index.html",
      "crm-transformation/index.html",
      "how-it-works/index.html",
      "revops/index.html",
      "contact/index.html",
    ])
      assert.match(readFileSync(join(dist, page), "utf8"), /class="[^"]*action-primary/, page);

    const summary = await runEvidence({
      site: "sce-gdr-02-quantumaipartners_com.v2",
      outDir: join(ROOT, V2_ACCEPTANCE_OUT),
      dist,
      semanticSpec: req.semantic_spec.path,
    });
    const axe = JSON.parse(readFileSync(join(ROOT, V2_ACCEPTANCE_OUT, "axe.json"), "utf8"));
    const contrastViolations = (
      axe.results as { route: string; viewport: string; violations: { id: string }[] }[]
    ).flatMap((result) =>
      result.violations
        .filter((v) => v.id === "color-contrast")
        .map(() => `${result.route} ${result.viewport}`),
    );
    // One line the run.json build section cites, with the CI run that printed it.
    console.log(
      `C11-L4-CI-EVIDENCE ${JSON.stringify({
        realized_tree_digest: treeDigest(join(ROOT, req.output_root)),
        request_digest: sha256(read(V2)),
        built_site_digest: treeDigest(dist),
        resolved_dependencies: {
          count: packages.size,
          sha256: sha256([...packages].sort().join("\n")),
        },
        gates: summary.gates,
        status: summary.status,
        lab_vitals: summary.lab_vitals,
        axe_summary: axe.summary,
        color_contrast_violations: contrastViolations,
      })}`,
    );
    assert.deepEqual(contrastViolations, [], "no colour-contrast violation on any route (L4-G6)");
    assert.deepEqual(summary.gates, {
      discoverability: "PASS",
      rendered_site: "PASS",
      axe: "PASS",
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
