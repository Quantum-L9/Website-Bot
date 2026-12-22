// L9_META: layer=test, role=c11_m5_retire_site_assembler, status=active, version=1.0.0
//
// Campaign 11 (SCE-GDR-02) sub-campaign M5, lane M5-RET-ASM: the legacy SiteAssembler
// realization is retired (DECISIONS D-10, D-13; COMPILER_NATIVE_INVARIANTS I05, I10; ADR-0024).
// Spec: docs/campaigns/campaign-11-sce-gdr-02/lanes/M5-RET-ASM-retire-site-assembler.md.
//
// - No execution mode or build intent plans SiteAssemblerStage; with a compiler selection the
//   one realization stage is CompilerRealizationStage, and without one every mode is refused
//   with the typed LEGACY_REALIZATION_REFUSED (no silent fallback).
// - A request to realize through legacy assembly fails closed with that typed error and writes
//   nothing.
// - The responsibilities this lane migrated hold on the compiler path: R-01 (input gate before
//   any compile) and R-06 (deploy target resolved exactly as the assembler did).
// - No source or template imports SectionRegistry or SectionRenderer; the registry and the
//   components only it reached are gone; the component-class vocabulary resolves unchanged.
// - The boundary validator sees no legacy realization entry besides the recorded F02 scripts
//   (lane M5-F02B), and no rollback path reaches a realizer.
// - The lane spec carries one row per R-01..R-26 with the L6 classification and a status.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import {
  RECORDED_REALIZER_BYPASSES,
  realizerEntryFindings,
  rollbackFindings,
} from "../../scripts/validate-l9-boundaries.mjs";
import type { BuildContext, ExecutionMode } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { resolveDeployTarget } from "../../src/pipeline/deployTarget.js";
import {
  buildFactoryExecutionPlan,
  mandatoryStagesFor,
} from "../../src/pipeline/FactoryExecutionPlan.js";
import {
  rendersRouteFaqs,
  resolveSectionRenderer,
  sectionShowsBoundImage,
} from "../../src/pipeline/sectionClasses.js";
import { SiteAssemblerStage } from "../../src/stages/SiteAssemblerStage.js";
import { QAP, realStage, withContext } from "../fixtures/c11-enforcement/compiler.js";

const ROOT = process.cwd();
const CAMPAIGN = "docs/campaigns/campaign-11-sce-gdr-02";
const SPEC = `${CAMPAIGN}/lanes/M5-RET-ASM-retire-site-assembler.md`;
const MODES: ExecutionMode[] = ["plan", "local-proof", "publish-proof", "end-to-end"];
const INTENTS = ["COPY", "REDESIGN_IMPROVE"] as const;
// A request without a SEO-Bot content package: both intents can plan on it.
const SELECTION = {
  mode: "semantic-compiler" as const,
  requestPath: "semantic/sce-gdr-01/supplementalinsurancepros_com.compile-request.yaml",
};
const REALIZERS = new Set(["site-assembler", "compiler-realization"]);
const isLegacyRefusal = (error: unknown) =>
  error instanceof BuildError && error.code === "LEGACY_REALIZATION_REFUSED";

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const sha256Hex = (text: string) => createHash("sha256").update(text).digest("hex");

function codeFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (path: string) => {
    for (const name of readdirSync(path)) {
      if (name === "node_modules") continue;
      const child = join(path, name);
      if (statSync(child).isDirectory()) walk(child);
      else if (/\.(?:ts|mts|mjs|js|astro)$/.test(name)) out.push(relative(ROOT, child));
    }
  };
  walk(join(ROOT, dir));
  return out;
}

/* ---------------- the plan ---------------- */

void test("M5-RET-ASM plan: no execution mode or build intent plans SiteAssemblerStage; the one realizer is the compiler stage", () => {
  for (const mode of MODES)
    for (const buildIntent of INTENTS) {
      const plan = buildFactoryExecutionPlan({
        mode,
        buildIntent,
        specPath: "spec.yaml",
        realization: SELECTION,
      });
      const names = plan.stages.map((stage) => stage.name);
      const where = `${mode}/${buildIntent}`;
      assert.deepEqual(
        names.filter((name) => REALIZERS.has(name)),
        ["compiler-realization"],
        where,
      );
      assert.ok(!plan.stages.some((stage) => stage instanceof SiteAssemblerStage), where);
      assert.ok(plan.mandatoryStages.includes("compiler-realization"), where);
      assert.ok(!plan.mandatoryStages.includes("site-assembler"), where);
      assert.ok(!mandatoryStagesFor(mode, buildIntent).includes("site-assembler"), where);
      if (mode !== "plan") assert.ok(plan.requiredEvidence.includes("realization"), where);
    }
  const source = read("src/pipeline/FactoryExecutionPlan.ts");
  assert.doesNotMatch(source, /SiteAssemblerStage/, "the plan does not import the assembler");
  assert.doesNotMatch(source, /["']site-assembler["']/, "no mandatory list names site-assembler");
});

void test("M5-RET-ASM plan: without a compiler selection every mode is refused with LEGACY_REALIZATION_REFUSED, never a legacy fallback", () => {
  for (const mode of MODES)
    for (const buildIntent of INTENTS) {
      assert.throws(
        () => buildFactoryExecutionPlan({ mode, buildIntent, specPath: "spec.yaml" }),
        isLegacyRefusal,
        `${mode}/${buildIntent}`,
      );
      assert.throws(
        () =>
          buildFactoryExecutionPlan({
            mode,
            buildIntent,
            specPath: "spec.yaml",
            realization: { mode: "semantic-compiler", requestPath: " " },
          }),
        isLegacyRefusal,
        `${mode}/${buildIntent}: an empty request path is no selection`,
      );
    }
});

void test("M5-RET-ASM legacy request: realizing through SiteAssemblerStage fails closed with the typed refusal and writes nothing", async () => {
  await withContext(async (ctx) => {
    const sentinel = join(ctx.outputDir, "sentinel");
    const before = readdirSync(ctx.outputDir).sort();
    const stage = new SiteAssemblerStage();
    assert.equal(await stage.canResume(ctx), false);
    assert.deepEqual(stage.evidence.outputs(ctx), []);
    await assert.rejects(stage.run(ctx), isLegacyRefusal);
    assert.deepEqual(readdirSync(ctx.outputDir).sort(), before, "nothing was written");
    assert.equal(readFileSync(sentinel, "utf8"), "prior release");
    assert.equal(await ctx.evidenceStore.readAssembly(), undefined, "no assembly evidence");
  });
  assert.match(read("src/stages/SiteAssemblerStage.ts"), /status=retired/);
});

/* ---------------- migrated responsibilities ---------------- */

void test("R-01 migrate check (input gate, retain): the compiler stage refuses a missing business name, a missing geography or another client before any compile", async () => {
  const cases: Array<[string, (ctx: BuildContext) => void, string]> = [
    ["business name", (ctx) => (ctx.domainSpec.business_name = " "), "MISSING_INPUT"],
    ["geography", (ctx) => (ctx.domainSpec.geography = undefined as never), "MISSING_INPUT"],
    ["client", (ctx) => (ctx.clientId = "another_client_com"), "VALIDATION_FAILED"],
  ];
  for (const [what, mutate, code] of cases)
    await withContext(async (ctx) => {
      mutate(ctx);
      const { stage, runner, dispose } = realStage();
      try {
        await assert.rejects(
          stage.run(ctx),
          (error: unknown) => error instanceof BuildError && error.code === code,
          what,
        );
        assert.equal(runner.compiles, 0, `${what}: no compile runs for an invalid input`);
      } finally {
        dispose();
      }
    });
});

void test("R-06 migrate check (deploy target, retain): the compiler stage resolves ctx.deployTarget exactly as the retired assembler did, and refuses an invalid repository before any compile", async () => {
  const deploy = {
    github_repo: "quantum-l9-sites/qap-site",
    source_branch: "release/v1",
    vercel_deploy_hook: "https://api.vercel.com/v1/integrations/deploy/prj_x/abc",
  };
  await withContext(async (ctx) => {
    ctx.domainSpec.deploy = { ...deploy };
    const expected = resolveDeployTarget(ctx);
    assert.equal(expected?.githubRepo, deploy.github_repo);
    const { stage, dispose } = realStage();
    try {
      await stage.run(ctx);
      assert.deepEqual(ctx.deployTarget, expected);
    } finally {
      dispose();
    }
  });
  await withContext(async (ctx) => {
    ctx.domainSpec.deploy = { ...deploy, github_repo: "not a repo" };
    const { stage, runner, dispose } = realStage();
    try {
      await assert.rejects(
        stage.run(ctx),
        (error: unknown) => error instanceof BuildError && error.code === "VALIDATION_FAILED",
      );
      assert.equal(runner.compiles, 0);
    } finally {
      dispose();
    }
  });
});

/* ---------------- the registry and its components ---------------- */

void test("M5-RET-ASM registry: SectionRegistry, SectionRenderer and the components only they reached are gone, and nothing imports them", () => {
  const ledger = read(SPEC);
  const block = /<!-- m5-ret-asm:citation-ledger -->[\s\S]*?```json\n([\s\S]*?)\n```/.exec(ledger);
  assert.ok(block, "the spec carries the retirement ledger");
  const retired = JSON.parse(block[1] as string).retired_paths as Record<
    string,
    { disposition: string }
  >;
  const deleted = Object.entries(retired)
    .filter(([, row]) => row.disposition === "deleted")
    .map(([path]) => path);
  assert.ok(deleted.includes("astro_template/src/components/SectionRegistry.ts"));
  assert.ok(deleted.includes("astro_template/src/components/SectionRenderer.astro"));
  for (const path of deleted) assert.ok(!existsSync(join(ROOT, path)), `${path} is deleted`);
  const importers = ["src", "scripts", "packages", "astro_template/src"]
    .flatMap(codeFiles)
    .filter((path) =>
      /(?:from|import)\s+["'][^"']*\/(?:SectionRegistry|SectionRenderer)(?:\.[a-z]+)?["']/.test(
        read(path),
      ),
    );
  assert.deepEqual(
    importers,
    [],
    "no source or template imports SectionRegistry or SectionRenderer",
  );
});

void test("M5-RET-ASM vocabulary: the component-class resolver moved unchanged (registered, layout, generic, unsupported, ambiguous)", () => {
  assert.deepEqual(resolveSectionRenderer("hero"), { kind: "registered", name: "hero" });
  assert.deepEqual(resolveSectionRenderer("faq_section"), { kind: "registered", name: "faq" });
  assert.deepEqual(resolveSectionRenderer("editorial"), { kind: "layout", layout: "editorial" });
  assert.deepEqual(resolveSectionRenderer("rich_text"), { kind: "generic" });
  assert.deepEqual(resolveSectionRenderer("intro_story"), { kind: "generic" });
  assert.deepEqual(resolveSectionRenderer("hero_video"), { kind: "unsupported", token: "video" });
  assert.deepEqual(resolveSectionRenderer("faq_cta"), {
    kind: "ambiguous",
    candidates: ["faq", "cta"],
  });
  assert.equal(rendersRouteFaqs("faqs"), true);
  assert.equal(rendersRouteFaqs("process"), false);
  assert.equal(sectionShowsBoundImage("hero", "hero"), true);
  assert.equal(sectionShowsBoundImage("hero", "service"), false);
  assert.equal(sectionShowsBoundImage("gallery", "project_proof"), true);
  assert.equal(sectionShowsBoundImage("faq", "service"), false);
  assert.equal(sectionShowsBoundImage("services_overview", "service"), true);
  assert.doesNotMatch(
    read("src/pipeline/sectionClasses.ts"),
    /^import[^;]*["'][^"']*astro_template/m,
    "the vocabulary imports no template",
  );
});

void test("M5-RET-ASM vocabulary move proof: each moved block is byte-identical to its base block (sha256 in the lane spec)", () => {
  const moved: Array<{
    base: string;
    baseLines: [number, number];
    lines: [number, number];
    sha256: string;
  }> = [
    {
      base: "astro_template/src/components/SectionRegistry.ts",
      baseLines: [2, 36],
      lines: [10, 44],
      sha256: "5b678da42de89855f53178f1ffc18545c5acf39f19bc8263ad960d3b7e76a14b",
    },
    {
      base: "astro_template/src/components/SectionRegistry.ts",
      baseLines: [71, 151],
      lines: [46, 126],
      sha256: "3b75ec15e07c827c10d1c66e8d94f478abe90ede6c2d085a01a64388e4f5ac82",
    },
    {
      base: "src/stages/SiteAssemblerStage.ts",
      baseLines: [144, 171],
      lines: [127, 154],
      sha256: "7ec8fd44c1b3bc61f3618387755e867e15ec3b0c58bd89b57b00ffc351428781",
    },
  ];
  const spec = read(SPEC);
  const ledgerBlock = /<!-- m5-ret-asm:citation-ledger -->[\s\S]*?```json\n([\s\S]*?)\n```/.exec(
    spec,
  );
  assert.ok(ledgerBlock);
  const blobs = JSON.parse(ledgerBlock[1] as string).retired_paths as Record<
    string,
    { blob: string }
  >;
  const now = read("src/pipeline/sectionClasses.ts").split("\n");
  const slice = (text: string[], [from, to]: [number, number]) =>
    text.slice(from - 1, to).join("\n");
  for (const block of moved) {
    assert.ok(spec.includes(block.sha256), `the spec records ${block.sha256}`);
    assert.equal(
      sha256Hex(slice(now, block.lines)),
      block.sha256,
      `${block.base} ${block.baseLines.join("-")} moved unchanged`,
    );
    const blob = blobs[block.base]?.blob;
    assert.ok(blob, `${block.base} is in the retirement ledger`);
    let base: string | undefined;
    try {
      base = execFileSync("git", ["cat-file", "-p", blob], { cwd: ROOT, encoding: "utf8" });
    } catch {
      base = undefined; // a shallow clone lacks the base blob; the recorded hash still binds the move
    }
    if (base !== undefined)
      assert.equal(sha256Hex(slice(base.split("\n"), block.baseLines)), block.sha256);
  }
});

/* ---------------- boundary validator and rollback ---------------- */

void test("M5-RET-ASM boundaries: realizerEntryFindings has no legacy entry beyond the recorded F02 scripts, and no rollback path reaches a realizer", () => {
  const { findings, open } = realizerEntryFindings(ROOT);
  assert.deepEqual(findings, [], "no new realization entry point");
  const recorded = [...RECORDED_REALIZER_BYPASSES.keys()];
  for (const line of open)
    assert.ok(
      recorded.some((path) => line.startsWith(`${path}:`)),
      `only a recorded F02 bypass stays open (lane M5-F02B): ${line}`,
    );
  assert.deepEqual(rollbackFindings(ROOT), []);
  assert.doesNotMatch(read("src/realization/rollback.ts"), /^import .*Stage/m);
});

/* ---------------- manifest and spec ---------------- */

void test("M5-RET-ASM manifest: the assembler is recorded only as its retired tombstone, with no template extra sources", () => {
  const manifest = JSON.parse(read("config/stage-version-manifest.json")) as {
    extra_sources: Record<string, string[]>;
    stages: Record<string, { module: string; history: Array<{ version: string }> }>;
  };
  assert.equal(manifest.extra_sources["site-assembler"], undefined);
  const history = manifest.stages["site-assembler"]?.history ?? [];
  assert.equal(history.at(-1)?.version, new SiteAssemblerStage().version);
  assert.equal(new SiteAssemblerStage().version, "4.0.0");
});

void test("M5-RET-ASM spec: one row per R-01..R-26 with the L6 classification, a compiler-path owner, a parity witness and a PROVEN or WAITS_ON status", () => {
  const spec = read(SPEC);
  assert.match(spec, /^Brief-SHA256: [a-f0-9]{64}$/m);
  const legacy = parse(read(`${CAMPAIGN}/integration/legacy-responsibilities.yaml`)) as {
    responsibilities: Array<{ id: string; classification: string }>;
  };
  assert.equal(legacy.responsibilities.length, 26);
  for (const row of legacy.responsibilities) {
    const line = spec.split("\n").find((text) => text.startsWith(`| ${row.id} |`));
    assert.ok(line, `${row.id} has a row`);
    const cells = line.split("|").map((cell) => cell.trim());
    assert.equal(cells[2], row.classification, `${row.id}: classification`);
    assert.ok(cells[3], `${row.id}: compiler-path owner`);
    assert.ok(cells[4], `${row.id}: parity witness`);
    assert.match(cells[5] ?? "", /^(?:PROVEN|WAITS_ON \S.*)$/, `${row.id}: status`);
  }
});

// A throwaway write proves the fixture's output directory is writable, so the "writes nothing"
// assertion above cannot pass merely because the directory is read-only.
void test("M5-RET-ASM fixture: the legacy-request context's output directory is writable", async () => {
  await withContext(async (ctx) => {
    writeFileSync(join(ctx.outputDir, "probe"), "x");
    assert.ok(existsSync(join(ctx.outputDir, "probe")));
    assert.equal(ctx.clientId, QAP);
  });
});

// AUDIT-E1 BEGIN: audit-contributed correctness criterion (L9-AUDIT-001), contributed by the M5
// auditor at Quantum-L9/website-bot#456@cc49da8. The producer resolves it by changing the candidate
// until it passes; it is never weakened, skipped or deleted.
//
// Finding E1: the lane spec defines "PROVEN means the witness runs (no todo) against compiler-path
// output", and the R-01..R-26 table cites M5-WIT parity witnesses as each row's evidence. Row R-06 is
// marked PROVEN and cites "R-06 parity (deploy identity, retain)", but that witness is still a todo
// (M5-WIT-G07) at this head and fails: it asserts a truthy ctx.deployTarget on a fixture whose
// DomainSpec names no deploy repository, where resolveDeployTarget correctly returns undefined (the
// move is verbatim and the lane's own "R-06 migrate check" proves it). So the PROVEN claim does not
// hold by the spec's own definition. Closure: either the cited witness runs without todo, or the row
// no longer cites a todo witness as proof (for example it rests on the migrate check alone and names
// the stale M5-WIT witness as a follow-up).
void test("AUDIT-E1 (#456@cc49da8): every M5-WIT parity witness a PROVEN R-row cites runs without todo", () => {
  const parity = read("tests/unit/c11-m5-parity-witness.test.ts");
  const problems: string[] = [];
  for (const line of read(SPEC).split("\n")) {
    if (!/^\|\s*R-\d\d\s*\|/.test(line)) continue;
    const cells = line.split("|").map((cell) => cell.trim());
    const [row = "", , , witnesses = "", status = ""] = cells.slice(1);
    if (!status.startsWith("PROVEN")) continue;
    for (const cited of witnesses.split(";").map((entry) => entry.trim())) {
      if (!cited || /\(c11-m5-ret-asm\)/.test(cited)) continue;
      const at = parity.indexOf(`void test("${cited}`);
      if (at < 0) continue;
      const head = parity.slice(at, parity.indexOf("=>", at));
      if (/\btodo\s*:/.test(head))
        problems.push(`${row}: PROVEN cites "${cited}", which is a todo`);
    }
  }
  assert.deepEqual(problems, [], "a PROVEN row rests only on witnesses that run without todo");
});
