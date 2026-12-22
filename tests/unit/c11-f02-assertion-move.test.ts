// L9_META: layer=test, role=c11_f02_assertion_move, status=active, version=1.0.0
//
// Campaign 11 M5, lane M5-F02A (D-23, finding C11-L7-F02). Before the two F02
// scripts retire (lane M5-F02B), every assertion they make on a pull request
// has to be made in the PR-required path (make test-fast) instead. The
// obligation map is in
// docs/campaigns/campaign-11-sce-gdr-02/enforcement/findings/C11-L7-F02.md;
// each test below is titled with its map row (F02-Vn).
//
// On a pull request, scripts/validate-site-factory.ts runs twice:
// - build-and-validate.yml "Site-factory structural proof" (npm run site:validate);
// - ci.yml Gate 5 "Real generated Astro build and browser validation"
//   (npm run site:validate:build: + astro check, astro build and a browser render
//   of every route).
// scripts/run-disposable-site-factory-e2e.ts has no pull_request caller.
//
// The scripts made those assertions by constructing the stages themselves and
// filling every component with a fixed sentence (the F02 defect, I05/I06/E14).
// Here the same assertions are made on one real run of FactoryExecutionPlan:
// scripts/run-pipeline.ts in local-proof mode on the committed recorded
// fixtures (fixtures/replay, with the site-quality overlay), where every
// provider request is answered by a recorded response and any other request
// fails the run. This test constructs no stage and writes no route content.
//
// Needs Docker (the build sandbox image is built on demand) and Playwright's
// Chromium, exactly like the build-sandbox suites already in make test-fast.
// Without a Docker daemon it is skipped outside CI and fails under CI
// (tests/helpers/buildSandbox.ts).

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test, { after, before } from "node:test";
import { parse } from "yaml";
import { computeAssemblySourceDigest } from "../../src/pipeline/evidence/AssemblyManifest.js";
import { FileEvidenceStore } from "../../src/pipeline/evidence/FileEvidenceStore.js";
import { buildFactoryExecutionPlan } from "../../src/pipeline/FactoryExecutionPlan.js";
import { validateDomainSpec } from "../../src/pipeline/validateDomainSpec.js";
import type { RenderedSiteValidationReport } from "../../src/validation/rendered-site.js";
import {
  normalizeRouteSlug,
  validateGeneratedSite,
} from "../../src/validation/validate-generated-site.js";
import { fixtureTree, QUALITY_OVERLAY } from "../e2e-replay/replay-fixture-tree.js";
import { passthroughEnv, REPO, runPipeline } from "../e2e-replay/replay-harness.js";
import { startSeoBotReplayServer } from "../e2e-replay/seo-bot-replay-server.js";
import { ensureSandboxImage, sandboxSkipReason } from "../helpers/buildSandbox.js";

const SPEC = join(REPO, "fixtures", "replay", "replay-spec.yaml");
const CLIENT_ID = "replay-plumbing";
// The recorded SEO-Bot artifacts are sealed for this build, and the client refuses an artifact
// that names another one.
const BUILD_ID = "replay-build";
const API_KEY = "replay-machine-key";
// Same local-proof compile request the e2e replay suites pass for this client.
// ci-test-client.v1 is the pipeline:plan fixture and is refused here: the
// compiler stage requires semantic_spec.ref to end with /replay-plumbing.
const COMPILE_REQUEST = "semantic/sce-gdr-02/replay-plumbing.v1.compile-request.yaml";

/** The fixed sentences the two retiring scripts wrote into every component. */
const FABRICATED_SENTENCES = [
  /Validated fixture content for /,
  /Disposable end-to-end verification content for /,
  /structural-placeholder/,
];

const SKIP = await sandboxSkipReason();

interface PlanRun {
  code: number | null;
  output: string;
  refused: unknown[];
  evidenceDir: string;
  outputDir: string;
  store: FileEvidenceStore;
}

let work: string | undefined;
let run: PlanRun | undefined;
const spec = validateDomainSpec(parse(readFileSync(SPEC, "utf-8")) as unknown, SPEC);
const specSlugs = spec.routes.map((route) => normalizeRouteSlug(route.slug)).sort();

before(async () => {
  if (SKIP) return;
  await ensureSandboxImage();
  work = mkdtempSync(join(tmpdir(), "wb-c11-f02-"));
  const evidenceDir = join(work, "evidence");
  const outputDir = join(work, "site");
  const log = join(work, "replay.jsonl");
  // build/assets/<client>/ is cwd-relative pipeline state; start from none.
  rmSync(join(REPO, "build", "assets", CLIENT_ID), { recursive: true, force: true });
  const replay = fixtureTree(work, QUALITY_OVERLAY);
  const seoBot = await startSeoBotReplayServer(join(replay.dir, "seo-bot"), API_KEY);
  try {
    // Provider keys are placeholders the replay preload answers; Infisical is
    // defined-but-empty so no developer .env.local can switch live hydration on.
    const replayEnv: Record<string, string> = {
      REPLAY_FIXTURES_DIR: replay.dir,
      REPLAY_LOG: log,
      SEO_BOT_URL: seoBot.url,
      SEO_BOT_API_KEY: API_KEY,
      L9_MEMORY_MODE: "disabled",
    };
    for (const key of ["DEEPSEEK_API_KEY", "GEMINI_API_KEY"]) replayEnv[key] = "replay-not-a-key";
    for (const key of ["CLIENT_ID", "CLIENT_SECRET", "PROJECT_ID"])
      replayEnv[`INFISICAL_${key}`] = "";
    const flags: Record<string, string> = {
      mode: "local-proof",
      spec: SPEC,
      "build-id": BUILD_ID,
      "evidence-dir": evidenceDir,
      "output-dir": outputDir,
      "compile-request": COMPILE_REQUEST,
    };
    const { code, output } = await runPipeline({ ...passthroughEnv(), ...replayEnv }, [
      "--redesign",
      ...Object.entries(flags).map(([flag, value]) => `--${flag}=${value}`),
    ]);
    const entries: { kind: string }[] = existsSync(log)
      ? readFileSync(log, "utf-8")
          .split("\n")
          .flatMap((line) => (line ? [JSON.parse(line) as { kind: string }] : []))
      : [];
    const refused = entries.filter((entry) => entry.kind !== "replayed");
    const store = new FileEvidenceStore({
      clientId: CLIENT_ID,
      buildId: BUILD_ID,
      mode: "local-proof",
      rootDir: evidenceDir,
    });
    await store.initialize();
    run = { code, output, refused, evidenceDir, outputDir, store };
  } finally {
    await seoBot.close();
  }
});

after(() => {
  rmSync(join(REPO, "build", "assets", CLIENT_ID), { recursive: true, force: true });
  if (work) rmSync(work, { recursive: true, force: true });
});

function planRun(): PlanRun {
  assert.ok(run, "the plan run did not happen");
  const tail = run.output.split("\n").slice(-60).join("\n");
  assert.deepEqual(run.refused, [], `requests outside the recorded fixtures:\n${tail}`);
  assert.equal(run.code, 0, `the plan run exited ${String(run.code)}:\n${tail}`);
  return run;
}

function filesUnder(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk(root);
  return files;
}

const options = { skip: SKIP, timeout: 900_000 };

/** The palette of the recorded design-token response. */
function recordedColours(): string[] {
  const file = join(REPO, "fixtures", "replay", "deepseek", "04-design-tokens.json");
  return [...readFileSync(file, "utf-8").matchAll(/#[0-9a-fA-F]{6}\b/g)].map((match) =>
    match[0].toLowerCase(),
  );
}

void test("F02-V0: the realization stages these rows rely on are mandatory in the local-proof plan", () => {
  // Legacy assembly is retired (M5-RET-ASM): the plan realizes through the compiler stage, and a
  // plan without a compiler selection is refused. The planned topology is all this row checks.
  const plan = buildFactoryExecutionPlan({
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    specPath: SPEC,
    realization: {
      mode: "semantic-compiler",
      requestPath: "tests/fixtures/c11-compiler-realization/qap.compile-request.yaml",
    },
  });
  for (const stage of [
    "domain-spec-loader",
    "design-intelligence",
    "compiler-realization",
    "site-build",
    "rendered-site-validation",
  ])
    assert.ok(plan.mandatoryStages.includes(stage), `${stage} is mandatory in local-proof`);
  assert.ok(
    !plan.mandatoryStages.includes("site-assembler"),
    "the retired assembler is not planned",
  );
  assert.deepEqual(
    plan.requiredEvidence.filter(
      (kind) => kind === "assembly" || kind === "build" || kind === "realization",
    ),
    ["assembly", "build", "realization"],
  );
});

void test(
  "F02-V1: the plan loads a valid DomainSpec and realizes every route it declares",
  options,
  async () => {
    const { store } = planRun();
    const assembly = await store.readAssembly();
    assert.ok(assembly, "the plan persisted assembly evidence");
    assert.equal(assembly.value.clientId, spec.client_id);
    assert.deepEqual([...assembly.value.routes].map(normalizeRouteSlug).sort(), specSlugs);
  },
);

void test(
  "F02-V2 (order): design intelligence resolves the recorded palette before realization",
  options,
  async () => {
    const { output } = planRun();
    // The runner logs `Stage start` with the stage name for every stage it executes.
    // biome-ignore lint/suspicious/noControlCharactersInRegex: strips ANSI colour codes
    const plain = output.replace(/\u001b\[[0-9;]*m/g, "");
    const started = (stage: string) => plain.search(new RegExp(`stage: "${stage}"`));
    const design = started("design-intelligence");
    const realization = started("compiler-realization");
    assert.ok(design >= 0 && realization >= 0, "the plan run started both stages");
    assert.ok(design < realization, "design-intelligence starts before compiler-realization");
    assert.ok(recordedColours().length > 0, "the recorded design response carries a palette");
    assert.match(
      plain,
      /Design tokens retained in BuildContext|generating fresh tokens from design direction|Design tokens resolved/,
      "design-intelligence resolved a palette before realization",
    );
  },
);

void test("F02-V2: design intelligence runs before assembly and its tokens reach the assembled source", {
  ...options,
  todo: "M5-MIG-G01: design tokens are not a compile input; the realized palette is the pinned presentation spec's own. Owner: L6 seam + presentation authoring.",
}, () => {
  const { outputDir } = planRun();
  const colours = recordedColours();
  const source = filesUnder(join(outputDir, "src"))
    .filter((file) => /\.(?:astro|css|json|ts|mjs)$/.test(file))
    .map((file) => readFileSync(file, "utf-8").toLowerCase())
    .join("\n");
  assert.ok(
    colours.some((colour) => source.includes(colour)),
    "a colour from the recorded design tokens is present in the realized source",
  );
});

void test(
  "F02-V3: the assembled source passes the generated-site structural validation",
  options,
  () => {
    const { outputDir } = planRun();
    assert.doesNotThrow(() => validateGeneratedSite(outputDir, spec.routes));
  },
);

void test(
  "F02-V4: assembly evidence carries a source digest that matches its files and the build",
  options,
  async () => {
    const { store } = planRun();
    const assembly = await store.readAssembly();
    const build = await store.readBuild();
    assert.ok(assembly && build, "assembly and build evidence persisted");
    assert.match(assembly.value.sourceDigest, /^[a-f0-9]{64}$/);
    assert.equal(computeAssemblySourceDigest(assembly.value.files), assembly.value.sourceDigest);
    assert.equal(build.value.sourceDigest, assembly.value.sourceDigest);
  },
);

void test(
  "F02-V5: the build installs, passes astro check and astro build, and builds every route",
  options,
  async () => {
    const { store, outputDir } = planRun();
    const build = await store.readBuild();
    assert.ok(build, "build evidence persisted");
    const passed = new Map(build.value.checks.map((check) => [check.name, check.status]));
    for (const name of [
      "install",
      "astro-check",
      "astro-build",
      "route-assertion",
      "sitemap-assertion",
    ])
      assert.equal(passed.get(name as never), "passed", `${name} passed`);
    assert.match(build.value.distDigest, /^[a-f0-9]{64}$/);
    assert.deepEqual([...build.value.builtRoutes].map(normalizeRouteSlug).sort(), specSlugs);
    for (const slug of specSlugs) {
      const page =
        slug === "" || slug === "/" ? "index.html" : join(slug.replace(/^\//, ""), "index.html");
      assert.ok(existsSync(join(outputDir, "dist", page)), `dist/${page} built`);
    }
  },
);

void test(
  "F02-V6: a real browser renders every route of the built site and the validation passes",
  options,
  () => {
    const { evidenceDir } = planRun();
    const reportPath = join(evidenceDir, "rendered-site-validation.json");
    assert.ok(existsSync(reportPath), "rendered-site validation report persisted");
    const report = JSON.parse(readFileSync(reportPath, "utf-8")) as RenderedSiteValidationReport;
    assert.equal(report.status, "PASS");
    assert.equal(report.summary.routes, spec.routes.length);
    assert.equal(report.summary.failed, 0);
    assert.ok(report.summary.renders >= spec.routes.length, "every route rendered at least once");
    assert.deepEqual(
      [...new Set(report.routes.map((route) => normalizeRouteSlug(route.route)))].sort(),
      specSlugs,
    );
  },
);

void test(
  "F02-V7: the realized site carries no fabricated sentence, and its content is judged, not NOT_JUDGED",
  options,
  async () => {
    const { store, outputDir } = planRun();
    for (const file of filesUnder(outputDir).filter((path) =>
      /\.(?:astro|html|json|md)$/.test(path),
    )) {
      const text = readFileSync(file, "utf-8");
      for (const sentence of FABRICATED_SENTENCES)
        assert.doesNotMatch(
          text,
          sentence,
          `${relative(outputDir, file)} carries fabricated content`,
        );
    }
    const receipt = await store.readReleaseReceipt();
    assert.ok(receipt, "release receipt persisted");
    const quality = receipt.value.readiness?.levels.find(
      (entry) => entry.level === "client_build_quality_check",
    );
    assert.equal(quality?.state, "PASS", "the rendered-site quality checker judged this content");
  },
);

// AUDIT-A1 BEGIN: audit-contributed correctness criterion (L9-AUDIT-001), not part of the
// producer's map rows. Contributed by the M5 auditor at Quantum-L9/website-bot#446@f1e8985
// (carried to 4cc5343, a pure merge of main). The producer resolves it by changing the map
// or the replacement tests until it passes; it is never weakened, skipped or deleted.
//
// Finding A1: on a pull request scripts/validate-site-factory.ts runs on the ci-test-spec
// fixture (npm run site:validate and site:validate:build). That spec has no build_intent
// (parseBuildIntent defaults it to COPY) and its design status is resolved, so every PR run
// takes DesignIntelligenceStage.runCopy's resolved branch: the spec's own palette and fonts
// become the design tokens with no model call, and those tokens are assembled, built (astro
// check, astro build) and rendered in a browser. Map row F02-V2 lists that branch in its
// retired check ("DesignIntelligenceStage for a resolved COPY design"), but its replacement
// realizes the replay spec, which is REDESIGN_IMPROVE with a pending design: it proves the
// model-generated token path, not the resolved COPY path. Once M5-F02B removes the CI steps,
// no make test-fast test would prove that a resolved COPY design reaches a built site.
//
// The criterion: the map row for the resolved COPY design branch is satisfied by a
// replacement test that is in make test-fast and realizes a committed COPY spec with a
// resolved design, or by an explicit typed gap or retirement with an owner (the lane spec
// allows "a typed gap or retirement with an owner"). It reads committed files only.

const AUDIT_A1_MARKER = "// AUDIT-A1 BEGIN";
const AUDIT_A1_RECORD = join(
  REPO,
  "docs",
  "campaigns",
  "campaign-11-sce-gdr-02",
  "enforcement",
  "findings",
  "C11-L7-F02.md",
);

/** Test files named by Repo.mk's repo-test-fast recipe (what make test-fast runs). */
function auditA1TestFastFiles(): string[] {
  const text = readFileSync(join(REPO, "Repo.mk"), "utf-8");
  const start = text.indexOf("\nrepo-test-fast:");
  assert.ok(start >= 0, "Repo.mk defines repo-test-fast");
  const rest = text.slice(start + 1);
  const next = rest.slice(1).search(/\n[A-Za-z0-9_.-]+:/);
  const recipe = next < 0 ? rest : rest.slice(0, next + 1);
  return [...new Set(recipe.match(/tests\/[A-Za-z0-9_./-]+\.test\.ts/g) ?? [])];
}

/** Rows of the obligation map table: `| F02-… | retired check | replacement | CI job |`. */
function auditA1MapRows(): { id: string; retired: string; replacement: string }[] {
  return readFileSync(AUDIT_A1_RECORD, "utf-8")
    .split("\n")
    .filter((line) => /^\|\s*F02-[A-Za-z0-9]+\s*\|/.test(line))
    .map((line) => {
      const cells = line.split("|").map((cell) => cell.trim());
      return { id: cells[1] ?? "", retired: cells[2] ?? "", replacement: cells[3] ?? "" };
    });
}

/** A test file's source, without this audit block. */
function auditA1Source(file: string): string {
  const text = readFileSync(join(REPO, file), "utf-8");
  const marker = text.indexOf(AUDIT_A1_MARKER);
  return marker < 0 ? text : text.slice(0, marker);
}

/** Spec files a source names, as a literal path or as join(…, "fixtures", …, "x.yaml"). */
function auditA1ReferencedSpecs(source: string): string[] {
  const specs = new Set<string>();
  for (const match of source.matchAll(/["'`](fixtures\/[A-Za-z0-9_./-]+\.ya?ml)["'`]/g))
    if (match[1]) specs.add(match[1]);
  for (const call of source.matchAll(/join\(([^()]*)\)/g)) {
    const parts = [...(call[1] ?? "").matchAll(/["'`]([^"'`]+)["'`]/g)].map((m) => m[1] ?? "");
    const fixtures = parts.indexOf("fixtures");
    if (fixtures >= 0 && /\.ya?ml$/.test(parts.at(-1) ?? ""))
      specs.add(parts.slice(fixtures).join("/"));
  }
  return [...specs];
}

/** A committed spec realized as COPY (explicit or by default) with a resolved design. */
function auditA1IsResolvedCopySpec(path: string): boolean {
  const absolute = join(REPO, path);
  if (!existsSync(absolute)) return false;
  const doc = parse(readFileSync(absolute, "utf-8")) as {
    build_intent?: unknown;
    design?: { status?: unknown };
  } | null;
  const intent = doc?.build_intent;
  const copy = intent === undefined || intent === null || intent === "" || intent === "COPY";
  return copy && doc?.design?.status === "resolved";
}

void test("AUDIT-A1 (#446@f1e8985): the resolved COPY design branch the F02 validator ran on PRs has a make test-fast replacement or a typed gap with an owner", () => {
  const rows = auditA1MapRows();
  assert.ok(rows.length > 0, "the F02 record carries an obligation map");
  const branchRows = rows.filter(
    (row) => /resolved/i.test(row.retired) && /\bCOPY\b/.test(row.retired),
  );
  assert.ok(
    branchRows.length > 0,
    "the obligation map names the resolved COPY design branch that site:validate exercised " +
      "on the ci-test-spec fixture (COPY by default, design resolved)",
  );
  const fast = auditA1TestFastFiles();
  const evidence: string[] = [];
  const satisfied = branchRows.some((row) => {
    // A typed gap or retirement: no replacement, a typed code and a named owner.
    if (/^none\b/i.test(row.replacement)) {
      const typed = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/.test(row.replacement);
      const owner = /\bowner\b/i.test(row.replacement);
      evidence.push(`${row.id}: replacement "none" typed=${typed} owner=${owner}`);
      return typed && owner;
    }
    // A replacement: its titled test is in make test-fast and realizes a resolved COPY spec.
    return [...row.replacement.matchAll(/"([^"]+)"/g)]
      .map((match) => match[1] ?? "")
      .some((title) => {
        const owners = fast.filter(
          (file) => existsSync(join(REPO, file)) && auditA1Source(file).includes(title),
        );
        if (owners.length === 0) {
          evidence.push(`${row.id}: "${title}" is in no make test-fast file`);
          return false;
        }
        return owners.some((file) => {
          const specs = auditA1ReferencedSpecs(auditA1Source(file));
          const resolvedCopy = specs.filter(auditA1IsResolvedCopySpec);
          evidence.push(
            `${row.id}: "${title}" in ${file} realizes ${specs.join(", ") || "no committed spec"}; ` +
              `resolved COPY specs among them: ${resolvedCopy.join(", ") || "none"}`,
          );
          return resolvedCopy.length > 0;
        });
      });
  });
  assert.ok(
    satisfied,
    "no make test-fast replacement realizes a COPY spec with a resolved design, and no typed " +
      "gap with an owner covers it, so retiring site:validate and site:validate:build loses " +
      `that pull-request assertion:\n${evidence.join("\n")}`,
  );
});
