// L9_META: layer=test, role=c11_integration_inventory_contract, status=active, version=1.0.0
//
// Campaign 11 (SCE-GDR-02) lane L6 parts 6a and 6b.
// Spec: docs/campaigns/campaign-11-sce-gdr-02/lanes/L6-integration-qualification.md.
//
// The inventories are claims about code. This test makes them fail when the code moves:
// - every citation {path, line, line_end?, anchor} names an existing file, an in-range line, and the
//   anchor text occurs within those lines;
// - every row carries an allowed classification and its required fields;
// - post-assembly-mutations.yaml starts with PostHogSnippetStage, lists ImageValidation, places every
//   row after SiteAssemblerStage in FactoryExecutionPlan, and covers every stage that writes under
//   ctx.outputDir;
// - legacy-responsibilities.yaml covers every private method of SiteAssemblerStage and every file
//   under astro_template/;
// - every `path:line` citation in seam-design.md resolves;
// - a citation into a file M5-RET-ASM retired (tombstoned SiteAssemblerStage, deleted
//   SectionRegistry and the components only it reached) is checked against the frozen citation
//   ledger in lanes/M5-RET-ASM-retire-site-assembler.md: the cited span recorded at the base
//   revision must carry the anchor, and where git still has that blob the span must equal it;
// - compiler-qualification.yaml records the D-09 pin, a verdict, and per-file digests that still
//   equal the committed realized/sce-gdr-01 tree, so its "identical bytes" claim stays reproducible.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";

const ROOT = process.cwd();
const DIR = "docs/campaigns/campaign-11-sce-gdr-02/integration";
const PIN = "d3b87e5dc3159f83d8d020faba82e8a8220f739e";
const BASELINE_PIN = "9294e4ef50621e922fb3d68335c1f9d36a004a0a";
const PLAN = "src/pipeline/FactoryExecutionPlan.ts";
const ASSEMBLER = "src/stages/SiteAssemblerStage.ts";
const REALIZERS = new Set(["SiteAssemblerStage.ts", "CompilerRealizationStage.ts"]);
const RETIREMENT =
  "docs/campaigns/campaign-11-sce-gdr-02/lanes/M5-RET-ASM-retire-site-assembler.md";

type Citation = { path: string; line: number; line_end?: number; anchor: string };
type Mutation = {
  id: string;
  stage: string;
  class: string;
  plan_position: Citation;
  writes: string;
  citations: Citation[];
  classification: string;
  rationale: string;
  compiler_path_status: string;
};
type Responsibility = {
  id: string;
  responsibility: string;
  owner_code: string;
  helpers?: string[];
  template_paths?: string[];
  citations: Citation[];
  classification: string;
  compiler_path: string;
  parity_witness: string;
  retirement_precondition: string;
};

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const lines = (path: string) => read(path).split("\n");
const doc = <T>(name: string): T => parse(read(`${DIR}/${name}`)) as T;
const mutations = doc<{ schema: string; classifications: string[]; mutations: Mutation[] }>(
  "post-assembly-mutations.yaml",
);
const legacy = doc<{
  schema: string;
  classifications: string[];
  responsibilities: Responsibility[];
}>("legacy-responsibilities.yaml");

type LedgerCitation = Citation & { row: string; span: string };
type Ledger = {
  schema: string;
  base_revision: string;
  retired_paths: Record<
    string,
    { blob: string; disposition: "tombstoned" | "deleted"; lines: number }
  >;
  assembler_private_methods: string[];
  citations: LedgerCitation[];
};

/** The M5-RET-ASM citation ledger: the fenced JSON block after its marker comment. */
const ledger = ((): Ledger => {
  const text = read(RETIREMENT);
  const at = text.indexOf("<!-- m5-ret-asm:citation-ledger -->");
  assert.ok(at >= 0, `${RETIREMENT} carries the citation ledger`);
  const block = /```json\n([\s\S]*?)\n```/.exec(text.slice(at));
  assert.ok(block, "the ledger is a fenced json block");
  return JSON.parse(block[1] as string) as Ledger;
})();

/** The blob's text when this clone still has it (a shallow CI clone does not). */
function blobText(blob: string): string | undefined {
  try {
    return execFileSync("git", ["cat-file", "-p", blob], { cwd: ROOT, encoding: "utf8" });
  } catch {
    return undefined;
  }
}

/**
 * A citation into a retired file is a claim about code at the retirement base. It must match a
 * ledger entry exactly, the recorded span must carry the anchor, the live file must be gone or
 * the tombstone, and when git still has the base blob the recorded span must equal its lines.
 */
function checkRetiredCitation(where: string, citation: Citation): void {
  const retired = ledger.retired_paths[citation.path];
  assert.ok(retired, `${where}: ${citation.path} is not a retired path`);
  const live = join(ROOT, citation.path);
  if (retired.disposition === "deleted")
    assert.ok(!existsSync(live), `${citation.path} is deleted`);
  else assert.match(read(citation.path), /status=retired/, `${citation.path} is the tombstone`);
  const entry = ledger.citations.find(
    (row) =>
      row.path === citation.path &&
      row.line === citation.line &&
      row.line_end === citation.line_end &&
      row.anchor === citation.anchor,
  );
  assert.ok(entry, `${where}: ${citation.path}:${citation.line} is in the citation ledger`);
  assert.ok(entry.span.includes(citation.anchor), `${where}: the recorded span carries the anchor`);
  const base = blobText(retired.blob);
  if (base !== undefined)
    assert.equal(
      base
        .split("\n")
        .slice(citation.line - 1, citation.line_end ?? citation.line)
        .join("\n"),
      entry.span,
      `${where}: the recorded span equals ${citation.path} at ${ledger.base_revision}`,
    );
}

function checkCitation(where: string, citation: Citation): void {
  assert.ok(citation && typeof citation.path === "string", `${where}: citation needs a path`);
  if (ledger.retired_paths[citation.path]) {
    checkRetiredCitation(where, citation);
    return;
  }
  assert.ok(existsSync(join(ROOT, citation.path)), `${where}: ${citation.path} does not exist`);
  const text = lines(citation.path);
  const end = citation.line_end ?? citation.line;
  assert.ok(
    Number.isInteger(citation.line) && citation.line >= 1 && end >= citation.line,
    `${where}: bad line range ${citation.line}-${end}`,
  );
  assert.ok(
    end <= text.length,
    `${where}: ${citation.path} has ${text.length} lines, cited ${end}`,
  );
  assert.ok(citation.anchor?.trim(), `${where}: citation needs an anchor`);
  const span = text.slice(citation.line - 1, end).join("\n");
  assert.ok(
    span.includes(citation.anchor),
    `${where}: anchor ${JSON.stringify(citation.anchor)} not in ${citation.path}:${citation.line}-${end}`,
  );
}

/**
 * Every repository file under dir: tracked, or untracked and not ignored. A path the repository's
 * .gitignore declares as run output (astro_template/validation/*.jsonl, written by the template's
 * verify:* scripts during the suite) is not a template file, so the inventory does not depend on
 * which tests ran first. A new, unignored file is still counted.
 */
function filesUnder(dir: string): string[] {
  const listed = spawnSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", dir],
    { cwd: ROOT, encoding: "utf-8" },
  );
  assert.equal(listed.status, 0, `git ls-files ${dir} failed: ${listed.stderr}`);
  return [...new Set(listed.stdout.split("\0").filter(Boolean))]
    .filter((path) => existsSync(join(ROOT, path)))
    .sort();
}

test("post-assembly-mutations: shape, classification and citations", () => {
  assert.equal(mutations.schema, "website-bot.post-assembly-mutations/v1");
  assert.deepEqual(mutations.classifications, [
    "pinned_compiler_input",
    "qualified_deterministic_transformation",
    "not_a_tree_mutation",
  ]);
  assert.ok(mutations.mutations.length > 0);
  const ids = mutations.mutations.map((row) => row.id);
  assert.equal(new Set(ids).size, ids.length, "row ids are unique");
  for (const row of mutations.mutations) {
    for (const field of ["stage", "class", "writes", "rationale", "compiler_path_status"] as const)
      assert.ok(String(row[field] ?? "").trim(), `${row.id}: ${field} is required`);
    assert.ok(
      mutations.classifications.includes(row.classification),
      `${row.id}: classification ${row.classification}`,
    );
    assert.ok(row.citations?.length > 0, `${row.id}: at least one code citation`);
    checkCitation(`${row.id} plan_position`, row.plan_position);
    assert.equal(row.plan_position.path, PLAN, `${row.id}: plan_position cites ${PLAN}`);
    for (const [index, citation] of row.citations.entries())
      checkCitation(`${row.id}[${index}]`, citation);
    assert.ok(
      row.citations.some((citation) => citation.path === `src/stages/${row.class}.ts`),
      `${row.id}: cites its own stage file src/stages/${row.class}.ts`,
    );
  }
});

test("post-assembly-mutations: starts with PostHogSnippetStage, lists ImageValidation, all after assembly", () => {
  assert.equal(mutations.mutations[0]?.class, "PostHogSnippetStage");
  assert.ok(mutations.mutations.some((row) => row.class === "ImageValidationStage"));
  const plan = lines(PLAN);
  // M5-RET-ASM: the plan's one realization stage is the compiler stage.
  const assemblerLine =
    plan.findIndex((line) => line.includes("new CompilerRealizationStage(")) + 1;
  assert.ok(assemblerLine > 0, "CompilerRealizationStage is in the plan");
  for (const row of mutations.mutations)
    assert.ok(
      row.plan_position.line > assemblerLine,
      `${row.id}: ${row.class} is planned after realization (line ${assemblerLine})`,
    );
});

test("post-assembly-mutations: every stage that writes under ctx.outputDir is inventoried", () => {
  const writers = readdirSync(join(ROOT, "src/stages"))
    // The realizers write the tree by definition; the inventory is what writes it afterwards.
    .filter((name) => name.endsWith("Stage.ts") && !REALIZERS.has(name))
    .filter((name) => {
      const source = read(`src/stages/${name}`);
      return (
        source.includes("ctx.outputDir") &&
        /writeFileSync\(|copyOut\(|cwd: ctx\.outputDir/.test(source)
      );
    })
    .map((name) => name.replace(/\.ts$/, ""));
  assert.ok(writers.includes("PostHogSnippetStage"), "the scan finds the known writer");
  const listed = new Set(mutations.mutations.map((row) => row.class));
  for (const writer of writers)
    assert.ok(listed.has(writer), `${writer} writes the tree but is not inventoried`);
});

test("legacy-responsibilities: shape, classification and citations", () => {
  assert.equal(legacy.schema, "website-bot.legacy-responsibilities/v1");
  assert.deepEqual(legacy.classifications, ["retain", "migrate", "replace", "retire"]);
  const ids = legacy.responsibilities.map((row) => row.id);
  assert.equal(new Set(ids).size, ids.length, "row ids are unique");
  for (const row of legacy.responsibilities) {
    for (const field of [
      "responsibility",
      "owner_code",
      "compiler_path",
      "parity_witness",
      "retirement_precondition",
    ] as const)
      assert.ok(String(row[field] ?? "").trim(), `${row.id}: ${field} is required`);
    assert.ok(
      legacy.classifications.includes(row.classification),
      `${row.id}: ${row.classification}`,
    );
    assert.ok(row.citations?.length > 0, `${row.id}: at least one code citation`);
    for (const [index, citation] of row.citations.entries())
      checkCitation(`${row.id}[${index}]`, citation);
  }
  for (const classification of legacy.classifications)
    assert.ok(
      legacy.responsibilities.some((row) => row.classification === classification),
      `at least one ${classification} row`,
    );
});

test("legacy-responsibilities: covers every SiteAssemblerStage private method", () => {
  // M5-RET-ASM: the assembler is a tombstone; its methods are the ones recorded at the
  // retirement base, re-derived from the base blob whenever git still has it.
  const scan = (text: string) =>
    [...text.matchAll(/^ {2}private (?:async )?([A-Za-z_]\w*)\(/gm)].map((match) => match[1]);
  const declared = ledger.assembler_private_methods;
  const base = blobText(ledger.retired_paths[ASSEMBLER]?.blob ?? "");
  if (base !== undefined) assert.deepEqual(scan(base), declared, "the ledger matches the base");
  assert.deepEqual(scan(read(ASSEMBLER)), [], "the tombstone declares no private method");
  assert.ok(declared.length > 20, "the scan finds the assembler's methods");
  const covered = new Set(legacy.responsibilities.flatMap((row) => row.helpers ?? []));
  for (const helper of covered) assert.ok(declared.includes(helper), `${helper} is not a method`);
  const missing = declared.filter((name) => !covered.has(name));
  assert.deepEqual(missing, [], "every private method belongs to a responsibility row");
});

test("legacy-responsibilities: covers every astro_template file", () => {
  const prefixes = legacy.responsibilities.flatMap((row) => row.template_paths ?? []);
  // A prefix naming files M5-RET-ASM retired is accounted for by the ledger, not the tree.
  const retired = Object.keys(ledger.retired_paths);
  for (const prefix of prefixes)
    assert.ok(
      existsSync(join(ROOT, prefix)) || retired.some((path) => path.startsWith(prefix)),
      `${prefix} exists or was retired by M5-RET-ASM`,
    );
  const missing = filesUnder("astro_template").filter(
    (file) =>
      !prefixes.some((prefix) =>
        prefix.endsWith("/") ? file.startsWith(prefix) : file === prefix,
      ),
  );
  assert.deepEqual(missing, [], "every template file belongs to a responsibility row");
});

test("seam-design: every path:line citation resolves", () => {
  const text = read(`${DIR}/seam-design.md`);
  const cited = [
    ...text.matchAll(
      /`((?:src|tests|config|build-sandbox|semantic|astro_template|realized)\/[\w./-]+):(\d+)(?:-(\d+))?`/g,
    ),
  ];
  assert.ok(cited.length >= 30, `seam-design cites code (${cited.length} citations)`);
  for (const [, path, start, end] of cited) {
    // A file M5-RET-ASM retired is measured as it was at the retirement base (the ledger).
    const retired = ledger.retired_paths[path as string];
    assert.ok(retired || existsSync(join(ROOT, path as string)), `${path} exists`);
    const count = retired ? retired.lines : lines(path as string).length;
    const last = Number(end ?? start);
    assert.ok(
      Number(start) >= 1 && last >= Number(start) && last <= count,
      `${path}:${start}-${last} within ${count} lines`,
    );
  }
  for (const section of [
    "FactoryExecutionPlan",
    "typed-failure",
    "Realization evidence",
    "rollback",
  ])
    assert.ok(text.toLowerCase().includes(section.toLowerCase()), `seam-design covers ${section}`);
});

test("seam-design: covers every receipt consumer, validator and shared seam named by D-13", () => {
  const text = read(`${DIR}/seam-design.md`);
  const stages = [
    "SiteAssemblerStage",
    "DesignIntelligenceStage",
    "ImageValidationStage",
    "PostHogSnippetStage",
    "SiteBuildStage",
    "RenderedSiteValidationStage",
    "SiteQualityCheckStage",
    "PreDeployVisualQAStage",
    "DiscoverabilityGateStage",
    "PreDeployBlindJudgeStage",
    "ReleaseReceiptStage",
    "RedesignIntegrityReceiptStage",
    "ReleaseReceiptFinalizerStage",
    "HandoffEmitterStage",
    "TerminalConvergenceStage",
  ];
  for (const stage of stages) {
    assert.ok(text.includes(stage), `seam-design covers ${stage}`);
    // Each named stage is a real class in this repository, so a rename breaks this test.
    const declared = readdirSync(join(ROOT, "src/stages")).some((name) =>
      read(`src/stages/${name}`).includes(`class ${stage} `),
    );
    assert.ok(declared || read(PLAN).includes(`class ${stage} `), `${stage} is declared in src`);
  }
  assert.ok(
    text.includes("src/pipeline/PipelineRunner.ts"),
    "seam-design covers checkpoint/resume",
  );
  for (const topic of ["Trusted shell", "Analytics", "never** invokes"])
    assert.ok(text.includes(topic), `seam-design covers ${topic}`);
});

test("compiler-qualification: pin, verdict and committed digests are reproducible", () => {
  const record = doc<{
    schema: string;
    compiler: { pin: string; baseline_pin: string; version: string };
    commands: string[];
    findings: { id: string; owner: string; disposition: string }[];
    verdict: { overall: string; realization_bytes: string; determinism: string };
    realized_file_digests: Record<string, string>;
    compile_result_digests: Record<string, { committed: string; pin: string }>;
  }>("compiler-qualification.yaml");
  assert.equal(record.schema, "website-bot.compiler-qualification/v1");
  assert.equal(record.compiler.pin, PIN);
  assert.equal(record.compiler.baseline_pin, BASELINE_PIN);
  assert.equal(record.compiler.version, "0.23.0");
  assert.ok(
    record.commands.some((command) => command.includes("python -m l9_semantic_compiler compile")),
  );
  assert.ok(
    ["QUALIFIED", "QUALIFIED_WITH_FINDING", "NOT_QUALIFIED"].includes(record.verdict.overall),
  );
  if (record.verdict.overall !== "QUALIFIED")
    assert.ok(record.findings.length > 0, "a qualified-with-finding verdict names its findings");
  for (const finding of record.findings)
    assert.ok(finding.owner && finding.disposition, finding.id);

  const sha = (path: string) =>
    `sha256:${createHash("sha256")
      .update(readFileSync(join(ROOT, path)))
      .digest("hex")}`;
  const tree = filesUnder("realized/sce-gdr-01")
    .map((path) => path.slice("realized/sce-gdr-01/".length))
    .filter((path) => !path.endsWith(".compile-result.yaml"));
  assert.deepEqual(
    Object.keys(record.realized_file_digests).sort(),
    tree.sort(),
    "every realized file is recorded",
  );
  for (const [path, digest] of Object.entries(record.realized_file_digests))
    assert.equal(
      sha(`realized/sce-gdr-01/${path}`),
      digest,
      `${path} still has the qualified bytes`,
    );
  for (const [path, digests] of Object.entries(record.compile_result_digests))
    assert.equal(
      sha(`realized/sce-gdr-01/${path}`),
      digests.committed,
      `${path} is the compile result committed at the qualified pin`,
    );
});
