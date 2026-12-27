// L9_META: layer=test, role=c11_compiler_realization_contract, status=active, version=1.0.0
//
// Campaign 11 lane L6 6c. Seam: docs/campaigns/campaign-11-sce-gdr-02/integration/seam-design.md.
//
// - Plan topology: without a selection every mode is refused (legacy assembly retired, M5-RET-ASM).
//   Selecting `semantic-compiler` puts CompilerRealizationStage in the assembler's mandatory slot with the
//   assembler absent, and convergence then requires realization evidence (I01, I05, I09).
// - The stage fails closed, with a typed failure and no evidence written, on: a missing compiler,
//   a checkout at another sha, an imported package that is not the pinned source, a compiler
//   refusal, a realized tree that differs from the compiler's record, a stale pin, and another
//   client's request.
// - The release receipt binds the realization record, and refuses a compiler-realized source
//   without one. Rollback resolves accepted, verified releases only and imports no realizer.
// - With L9_SEMANTIC_COMPILER_ROOT pointing at a checkout at the pin, the real compiler realizes
//   the fixture twice through the stage, deterministically. Without it that test is skipped,
//   because the compiler is not a Website-Bot dependency (GDR-E4 precedent).
//
// The unit tests drive the stage through a ProcessRunner test double. The double writes the
// requested outputs and reports their digests, so they exercise the stage's control flow, not
// the compiler. The real-compiler test above is the compiler witness.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";
import {
  PresentationModeError,
  presentationEvidence,
} from "../../src/build-sandbox/presentation.js";
import { shellPolicy, vercelHeaderRules } from "../../src/build-sandbox/shell-policy.js";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { computeAssemblySourceDigest } from "../../src/pipeline/evidence/AssemblyManifest.js";
import {
  type RealizationEvidence,
  realizationDrift,
} from "../../src/pipeline/evidence/RealizationEvidence.js";
import {
  buildFactoryExecutionPlan,
  mandatoryStagesFor,
  requiredEvidenceFor,
} from "../../src/pipeline/FactoryExecutionPlan.js";
import { refuseLegacyRealization, resolveRollbackTarget } from "../../src/realization/rollback.js";
import {
  type ProcessOutcome,
  type ProcessRunner,
  packageDigest,
  readCompilerPin,
} from "../../src/realization/semanticCompiler.js";
import { SITE_BINDING } from "../../src/realization/siteProduct.js";
import { CompilerRealizationStage } from "../../src/stages/CompilerRealizationStage.js";
import { ReleaseReceiptStage } from "../../src/stages/ReleaseReceiptStage.js";
import { withRunInputs } from "../fixtures/c11-compiler-realization/runInputs.js";
import {
  cleanupContext,
  fixtureBuildProof,
  fixtureContext,
} from "../helpers/siteFactoryFixture.js";

const ROOT = process.cwd();
const REQUEST = "tests/fixtures/c11-compiler-realization/qap.compile-request.yaml";
const QAP = "quantumaipartners_com";
const QAP_ROUTES = ["/", "/crm-transformation", "/revops", "/how-it-works", "/contact"];
const PIN = readCompilerPin(ROOT);
const sha256 = (bytes: Buffer | string) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

const qapContext = (): BuildContext =>
  withRunInputs(
    fixtureContext({
      client_id: QAP,
      routes: QAP_ROUTES.map((slug) => ({ slug, title: slug, components: [] })),
    } as never),
  );

/** A compiler checkout stand-in: a .git dir, an interpreter path and the package source. */
function fakeCompilerRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "c11-compiler-"));
  mkdirSync(join(root, ".git"));
  mkdirSync(join(root, ".venv/bin"), { recursive: true });
  writeFileSync(join(root, ".venv/bin/python"), "");
  mkdirSync(join(root, "src", PIN.package), { recursive: true });
  writeFileSync(join(root, "src", PIN.package, "__init__.py"), "VERSION = 'fixture'\n");
  return root;
}

/** The pin the fake checkouts satisfy: the pinned compiler's identity with the fixture package's digest. */
const FAKE_PIN = (() => {
  const root = fakeCompilerRoot();
  try {
    return { ...PIN, package_digest: packageDigest(join(root, "src", PIN.package)) };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
})();

type Behaviour = {
  sha?: string;
  importedDir?: (root: string) => string;
  refuse?: boolean;
  tamper?: boolean;
  /** The realized vercel.json omits Strict-Transport-Security (Campaign 15 L1). */
  weakHosting?: boolean;
  /** `git status` reports a modified package path. */
  dirty?: boolean;
  /** Changes the checkout before the run (for example an edited editable install). */
  edit?: (root: string) => void;
};

/** Test double for git, the import probe and `compile`; see the header comment. */
class FakeRunner implements ProcessRunner {
  compiles = 0;
  constructor(private readonly behaviour: Behaviour = {}) {}
  async run(command: string, args: string[]): Promise<ProcessOutcome> {
    if (command === "git" && args.includes("status"))
      return {
        exitCode: 0,
        stdout: this.behaviour.dirty ? ` M src/${PIN.package}/__init__.py\n` : "",
        stderr: "",
      };
    if (command === "git")
      return { exitCode: 0, stdout: `${this.behaviour.sha ?? PIN.sha}\n`, stderr: "" };
    const root = dirname(dirname(dirname(command)));
    if (args[0] === "-c") {
      const dir = this.behaviour.importedDir?.(root) ?? join(root, "src", PIN.package);
      return { exitCode: 0, stdout: `${dir}\n`, stderr: "" };
    }
    this.compiles += 1;
    const request = parse(readFileSync(args[3], "utf8"));
    if (this.behaviour.refuse)
      return {
        exitCode: 2,
        stdout: stringify({
          status: "refused",
          typed_failure: "l9.semantic-compiler.error/REVISION_MISMATCH",
          failing_pass_ref: "P2.exact_dependency_resolution",
          exact_subject_coordinates: { ref: request.semantic_spec.ref },
        }),
        stderr: "",
      };
    const observations = [];
    for (const output of request.outputs as { path: string }[]) {
      // vercel.json is a real hosting configuration: the stage refuses one without the headers
      // shell-policy.ts owns (Campaign 15 L1).
      const rules = vercelHeaderRules(shellPolicy());
      if (this.behaviour.weakHosting)
        rules[0].headers = rules[0].headers.filter((h) => h.key !== "Strict-Transport-Security");
      const bytes =
        output.path === "vercel.json"
          ? `${JSON.stringify({ headers: rules }, null, 2)}\n`
          : `fixture output for ${output.path}\n`;
      const target = join(request.output_root, output.path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(
        target,
        this.behaviour.tamper && output.path === "package.json" ? "tampered" : bytes,
      );
      observations.push({ relative_path: output.path, observed_content_digest: sha256(bytes) });
    }
    return {
      exitCode: 0,
      stdout: stringify({
        status: "succeeded",
        receipt: {
          receipt_digest: sha256("receipt"),
          receipt_identity: "l9.receipt-instance/fixture",
          // A 0.23.0 receipt always carries its verdict; only "pass" is accepted.
          result: "pass",
          producer_identity: { compiler: "l9-semantic-compiler", version: PIN.version },
          verification_basis: { semantic_equivalence: { independence: "producer_self_check" } },
        },
        provenance: { output_digest: sha256("output"), target_observation: { observations } },
      }),
      stderr: "",
    };
  }
}

async function expectTypedFailure(promise: Promise<unknown>, code: string, pattern?: RegExp) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof BuildError, `expected BuildError, got ${String(error)}`);
    assert.equal(error.code, code);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

async function noRealizationEvidence(ctx: BuildContext) {
  assert.equal(await ctx.evidenceStore.readRealization(), undefined, "no realization evidence");
  assert.equal(await ctx.evidenceStore.readAssembly(), undefined, "no assembly evidence");
}

// ── Plan topology ──────────────────────────────────────────────────────────────────────────

// M5-RET-ASM: the default-off qualification period is over (D-13, ADR-0024). Without a compiler
// selection no plan is built; there is no legacy default to fall back to.
void test("no selection: every mode refuses to plan, with no legacy fallback", () => {
  for (const mode of ["plan", "local-proof", "publish-proof", "end-to-end"] as const)
    assert.throws(
      () => buildFactoryExecutionPlan({ mode, specPath: "spec.yaml" }),
      (error: unknown) =>
        error instanceof BuildError && error.code === "LEGACY_REALIZATION_REFUSED",
      mode,
    );
});

void test("semantic-compiler selection replaces the assembler; no assembler is reachable", () => {
  // A request without a SEO-Bot content package: both intents can plan on it.
  const realization = {
    mode: "semantic-compiler" as const,
    requestPath: "semantic/sce-gdr-01/supplementalinsurancepros_com.compile-request.yaml",
  };
  for (const mode of ["plan", "local-proof", "publish-proof", "end-to-end"] as const) {
    const plan = buildFactoryExecutionPlan({ mode, specPath: "spec.yaml", realization });
    const names = plan.stages.map((stage) => stage.name);
    assert.ok(names.includes("compiler-realization"), `${mode}: compiler stage planned`);
    assert.ok(!names.includes("site-assembler"), `${mode}: assembler absent`);
    assert.ok(plan.mandatoryStages.includes("compiler-realization"), `${mode}: mandatory`);
    assert.ok(!plan.mandatoryStages.includes("site-assembler"), `${mode}: assembler not mandatory`);
    assert.equal(
      names.indexOf("compiler-realization") + 1,
      names.indexOf("image-validation"),
      `${mode}: in the assembler's position`,
    );
  }
  assert.ok(
    mandatoryStagesFor("local-proof", "REDESIGN_IMPROVE", realization).includes(
      "compiler-realization",
    ),
  );
  assert.deepEqual(requiredEvidenceFor("plan", realization), []);
  assert.ok(requiredEvidenceFor("local-proof", realization).includes("realization"));
  assert.throws(
    () =>
      buildFactoryExecutionPlan({
        mode: "local-proof",
        specPath: "spec.yaml",
        realization,
        skipStages: ["compiler-realization"],
      }),
    /Cannot skip mandatory/,
  );
});

// ── Stage: positive path (test double) ─────────────────────────────────────────────────────

void test("realizes the pinned request, verifies the tree, and writes realization + assembly", async () => {
  const ctx = qapContext();
  const compilerRoot = fakeCompilerRoot();
  try {
    const runner = new FakeRunner();
    await new CompilerRealizationStage({
      pin: FAKE_PIN,
      requestPath: REQUEST,
      compilerRoot,
      runner,
    }).run(ctx);
    assert.equal(runner.compiles, 1);
    const realization = (await ctx.evidenceStore.readRealization())?.value as RealizationEvidence;
    assert.equal(realization.compiler.sha, PIN.sha);
    assert.equal(realization.compiler.repository, PIN.repository);
    assert.match(realization.compiler.executable_digest, /^sha256:[a-f0-9]{64}$/);
    // D-23 Q3: the committed request is the template; the run compiled a request built from its
    // own DomainSpec and content, pinned under build/realization-inputs.
    assert.equal(realization.request_template_digest, sha256(readFileSync(join(ROOT, REQUEST))));
    assert.notEqual(realization.request_digest, realization.request_template_digest);
    for (const role of ["semantic_spec", "semantic_input"] as const)
      assert.ok(
        realization.inputs
          .filter((input) => input.role === role)
          .every((input) => input.path.startsWith(`build/realization-inputs/${QAP}/`)),
        `${role} inputs are the run's own files`,
      );
    assert.equal(realization.semantic_equivalence_independence, "producer_self_check");
    assert.ok(realization.inputs.some((input) => input.role === "semantic_spec"));
    assert.ok(realization.inputs.some((input) => input.role === "semantic_input"));
    const assembly = (await ctx.evidenceStore.readAssembly())?.value;
    assert.ok(assembly?.generatorVersion.startsWith(`l9-semantic-compiler@${PIN.version}+`));
    assert.equal(ctx.outputDir, assembly?.outputDir);
    assert.ok(existsSync(join(ctx.outputDir, "src/layouts/BaseLayout.astro")));
    assert.deepEqual(realizationDrift(realization, assembly?.files ?? []), {
      unrecorded: [],
      added: [],
    });
    assert.ok(
      await new CompilerRealizationStage({
        pin: FAKE_PIN,
        requestPath: REQUEST,
        compilerRoot,
        runner,
      }).canResume(ctx),
    );
  } finally {
    cleanupContext(ctx);
    rmSync(compilerRoot, { recursive: true, force: true });
  }
});

// ── Stage: fail closed ─────────────────────────────────────────────────────────────────────

void test("fails closed, writing no evidence, when the compiler cannot be verified or refuses", async () => {
  const cases: [string, Behaviour | "no-root", RegExp][] = [
    ["no compiler checkout", "no-root", /L9_SEMANTIC_COMPILER_ROOT is not set/],
    ["checkout at another sha", { sha: "0".repeat(40) }, /not the pinned/],
    [
      "imported package is not the pinned source",
      {
        importedDir: (root) => {
          const other = join(root, "other", PIN.package);
          mkdirSync(other, { recursive: true });
          writeFileSync(join(other, "__init__.py"), "VERSION = 'substituted'\n");
          return other;
        },
      },
      /imported package .* is not the pinned package content/,
    ],
    [
      "an edited editable install at the pinned sha (auditor C1)",
      {
        edit: (root) =>
          writeFileSync(join(root, "src", PIN.package, "__init__.py"), "VERSION = 'forked'\n"),
      },
      /checkout's package .* is not the pinned package content/,
    ],
    ["a modified package path in the checkout", { dirty: true }, /has local modifications/],
    ["compiler refusal", { refuse: true }, /REVISION_MISMATCH at P2\.exact_dependency_resolution/],
    [
      "realized tree differs from the compiler's record",
      { tamper: true },
      /package\.json is sha256:/,
    ],
    [
      "a realized vercel.json without a required security header (Campaign 15 L1)",
      { weakHosting: true },
      /realized hosting configuration refused: vercel\.json hosting-header-missing \(Strict-Transport-Security\)/,
    ],
  ];
  for (const [label, behaviour, pattern] of cases) {
    const ctx = qapContext();
    const compilerRoot = fakeCompilerRoot();
    const previous = process.env.L9_SEMANTIC_COMPILER_ROOT;
    try {
      delete process.env.L9_SEMANTIC_COMPILER_ROOT;
      writeFileSync(join(ctx.outputDir, "sentinel"), "prior release");
      if (behaviour !== "no-root") behaviour.edit?.(compilerRoot);
      const stage = new CompilerRealizationStage({
        pin: FAKE_PIN,
        requestPath: REQUEST,
        compilerRoot: behaviour === "no-root" ? undefined : compilerRoot,
        runner: new FakeRunner(behaviour === "no-root" ? {} : behaviour),
      });
      await expectTypedFailure(stage.run(ctx), "COMPILER_REALIZATION_FAILED", pattern);
      await noRealizationEvidence(ctx);
      assert.equal(
        readFileSync(join(ctx.outputDir, "sentinel"), "utf8"),
        "prior release",
        `${label}: prior tree untouched`,
      );
    } finally {
      if (previous !== undefined) process.env.L9_SEMANTIC_COMPILER_ROOT = previous;
      cleanupContext(ctx);
      rmSync(compilerRoot, { recursive: true, force: true });
    }
  }
});

void test("refuses a stale pin and another client's request before running the compiler", async () => {
  mkdirSync(join(ROOT, "build"), { recursive: true });
  const workAbs = mkdtempSync(join(ROOT, "build", "c11-request-"));
  const workRel = workAbs.slice(ROOT.length + 1);
  const compilerRoot = fakeCompilerRoot();
  try {
    const request = parse(readFileSync(join(ROOT, REQUEST), "utf8"));
    const stale = {
      ...request,
      semantic_spec: { ...request.semantic_spec, digest: sha256("stale") },
    };
    writeFileSync(join(workAbs, "stale.yaml"), stringify(stale));
    const other = {
      ...request,
      semantic_spec: { ...request.semantic_spec, ref: "website-bot.domain-spec/another_client" },
    };
    writeFileSync(join(workAbs, "other.yaml"), stringify(other));

    for (const [file, code, pattern] of [
      ["stale.yaml", "COMPILER_REALIZATION_FAILED", /but the request pins/],
      ["other.yaml", "VALIDATION_FAILED", /not client quantumaipartners_com/],
    ] as const) {
      const ctx = qapContext();
      const runner = new FakeRunner();
      try {
        const stage = new CompilerRealizationStage({
          pin: FAKE_PIN,
          requestPath: join(workRel, file),
          compilerRoot,
          runner,
        });
        await expectTypedFailure(stage.run(ctx), code, pattern);
        assert.equal(runner.compiles, 0, `${file}: the compiler never ran`);
        await noRealizationEvidence(ctx);
      } finally {
        cleanupContext(ctx);
      }
    }
  } finally {
    rmSync(workAbs, { recursive: true, force: true });
    rmSync(compilerRoot, { recursive: true, force: true });
  }
});

// ── Receipt consumers ──────────────────────────────────────────────────────────────────────

void test("the release receipt binds the realization record and its output digest", async () => {
  const ctx = qapContext();
  const compilerRoot = fakeCompilerRoot();
  try {
    await new CompilerRealizationStage({
      pin: FAKE_PIN,
      requestPath: REQUEST,
      compilerRoot,
      runner: new FakeRunner(),
    }).run(ctx);
    const assembly = await ctx.evidenceStore.readAssembly();
    assert.ok(assembly);
    await ctx.evidenceStore.writeBuild(
      fixtureBuildProof(ctx, assembly.record.sha256, assembly.value.sourceDigest),
    );
    await new ReleaseReceiptStage(() => new Date("2026-12-08T00:00:00.000Z")).run(ctx);
    const receipt = (await ctx.evidenceStore.readReleaseReceipt())?.value;
    const realization = await ctx.evidenceStore.readRealization();
    assert.equal(receipt?.evidence.realization?.sha256, realization?.record.sha256);
    assert.equal(receipt?.correlation.realization_output_digest, realization?.value.output_digest);
    assert.equal(receipt?.correlation.all_required_identities_match, true);
  } finally {
    cleanupContext(ctx);
    rmSync(compilerRoot, { recursive: true, force: true });
  }
});

void test("a compiler-realized assembly without realization evidence gets no receipt", async () => {
  const ctx = qapContext();
  const files = [
    {
      path: "src/pages/index.astro",
      sha256: "b".repeat(64),
      bytes: 1,
      owner: "website-bot" as const,
    },
  ];
  try {
    await ctx.evidenceStore.writeAssembly({
      schema: "website-bot.assembly-manifest/v2",
      buildId: ctx.buildId,
      clientId: ctx.clientId,
      generatorVersion: `l9-semantic-compiler@${PIN.version}+${PIN.sha.slice(0, 12)}`,
      templateVersion: "version:1",
      templateDigest: "a".repeat(64),
      routes: ["/"],
      files,
      sourceDigest: computeAssemblySourceDigest(files),
    } as never);
    await expectTypedFailure(
      new ReleaseReceiptStage().run(ctx),
      "EVIDENCE_REFERENCE_MISSING",
      /requires realization evidence/,
    );
  } finally {
    cleanupContext(ctx);
  }
});

void test("realizationDrift names realized files changed without a recorded transformation", () => {
  const record = {
    output_files: [
      { path: "a.astro", digest: `sha256:${"1".repeat(64)}` },
      { path: "b.astro", digest: `sha256:${"2".repeat(64)}` },
      { path: "c.astro", digest: `sha256:${"3".repeat(64)}` },
    ],
    post_realization_transformations: [
      {
        id: "M-02",
        stage: "posthog-snippet",
        version: "2.0.0",
        path: "b.astro",
        pre_digest: `sha256:${"2".repeat(64)}`,
        post_digest: `sha256:${"9".repeat(64)}`,
      },
    ],
  } as unknown as RealizationEvidence;
  const drift = realizationDrift(record, [
    { path: "a.astro", sha256: "1".repeat(64) },
    { path: "b.astro", sha256: "9".repeat(64) },
    { path: "c.astro", sha256: "4".repeat(64) },
    { path: "package-lock.json", sha256: "5".repeat(64) },
  ]);
  assert.deepEqual(drift, { unrecorded: ["c.astro"], added: ["package-lock.json"] });
});

// ── Rollback ───────────────────────────────────────────────────────────────────────────────

void test("rollback restores accepted releases only and never reaches a realizer", async () => {
  assert.throws(
    () => refuseLegacyRealization("rollback request"),
    (error: unknown) => {
      assert.ok(error instanceof BuildError);
      assert.equal(error.code, "LEGACY_REALIZATION_REFUSED");
      return true;
    },
  );
  const source = readFileSync(join(ROOT, "src/realization/rollback.ts"), "utf8");
  assert.ok(!/from "\.\.\/stages\//.test(source), "rollback imports no stage");
  assert.ok(
    !/SiteAssembler|CompilerRealization/.test(
      source.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, ""),
    ),
    "rollback names no realizer",
  );
  const ctx = qapContext();
  try {
    await assert.rejects(
      resolveRollbackTarget(ctx.evidenceStore),
      "no accepted release, nothing to restore",
    );
  } finally {
    cleanupContext(ctx);
  }
});

// ── The real compiler ──────────────────────────────────────────────────────────────────────

const compilerRoot = process.env.L9_SEMANTIC_COMPILER_ROOT;
void test("the pinned compiler realizes the fixture through the stage, deterministically", {
  skip: compilerRoot
    ? false
    : "set L9_SEMANTIC_COMPILER_ROOT to a compiler checkout at config/semantic-compiler.json's sha, with .venv installed (the compiler is not a Website-Bot dependency)",
  timeout: 600_000,
}, async () => {
  const digests: string[] = [];
  for (const run of [1, 2]) {
    const ctx = qapContext();
    try {
      await new CompilerRealizationStage({ requestPath: REQUEST, compilerRoot }).run(ctx);
      const realization = (await ctx.evidenceStore.readRealization())?.value as RealizationEvidence;
      assert.equal(realization.compiler.sha, PIN.sha, `run ${run}`);
      assert.equal(realization.semantic_equivalence_independence, "producer_self_check");
      digests.push(`${realization.output_digest} ${realization.output_tree_digest}`);
    } finally {
      cleanupContext(ctx);
    }
  }
  assert.equal(digests[0], digests[1], "two clean-root realizations are byte-identical");
});

// ── SiteBuild presentation evidence (gap G-06) ─────────────────────────────────────────────

void test("a compiler-realized build records a compiled presentation bound to the compiler run", () => {
  const realization = { compilerSha: PIN.sha, outputDigest: sha256("output") };
  const evidence = presentationEvidence({
    declaredMode: null,
    generatedBodyPresent: false,
    generatedBodyValid: false,
    realization,
  });
  assert.equal(evidence.source, "compiled");
  assert.equal(evidence.creative_acceptance, "NOT_EVALUATED");
  assert.deepEqual(evidence.realization, {
    compiler_sha: PIN.sha,
    output_digest: realization.outputDigest,
  });
  for (const ambiguous of [
    { declaredMode: "registry" as const, generatedBodyPresent: false },
    { declaredMode: null, generatedBodyPresent: true },
  ])
    assert.throws(
      () => presentationEvidence({ ...ambiguous, generatedBodyValid: true, realization }),
      PresentationModeError,
    );
  assert.equal(
    presentationEvidence({
      declaredMode: null,
      generatedBodyPresent: false,
      generatedBodyValid: false,
    }).source,
    "registry",
    "without realization the legacy record is unchanged",
  );
});

// ── The canonical product build beside the current compile ─────────────────────────────────

/** FakeRunner plus the compiler's product commands, which build the files `compile` last wrote. */
class ProductRunner extends FakeRunner {
  private compiled = "";
  constructor(private readonly edit?: string) {
    super();
  }
  override async run(
    command: string,
    args: string[],
    options?: { cwd: string },
  ): Promise<ProcessOutcome> {
    const cwd = options?.cwd ?? "";
    if (args[2] === "product-lock") {
      writeFileSync(join(cwd, "semantics.lock.yaml"), "lock\n");
      return { exitCode: 0, stdout: "status: generated\n", stderr: "" };
    }
    if (args[2] !== "package-build") {
      if (args[2] === "compile") this.compiled = parse(readFileSync(args[3], "utf8")).output_root;
      return super.run(command, args);
    }
    const tree = join(args[args.indexOf("--output-dir") + 1], "package");
    cpSync(this.compiled, tree, { recursive: true });
    if (this.edit) writeFileSync(join(tree, this.edit), "edited");
    const contractText = readFileSync(join(cwd, "site-realization.yaml"), "utf8");
    const { product } = parse(readFileSync(join(cwd, "product-topology.yaml"), "utf8"));
    const { outputs } = parse(contractText) as { outputs: { path: string }[] };
    mkdirSync(join(tree, "evidence"));
    writeFileSync(
      join(tree, "evidence/artifact-manifest.yaml"),
      stringify({
        product_ref: product.id,
        target_binding: SITE_BINDING,
        authority_revision: `Quantum-L9/.github@${"b".repeat(40)}`,
        binding_admission: "admitted",
        manifest_digest: sha256("manifest"),
        implementation_ir_digest: sha256("ir"),
        emission: {
          record_digest: sha256("record"),
          site_realization_contract: {
            ref: `${product.id}.contract/site-realization@1`,
            digest: sha256(contractText),
          },
          artifacts: outputs.map(({ path }) => ({
            path,
            digest: sha256(readFileSync(join(tree, path))),
          })),
        },
      }),
    );
    return { exitCode: 0, stdout: "status: built_unrealized\nunresolved: []\n", stderr: "" };
  }
}

void test("a requested product build is recorded with the site it matches, and stops one it does not", async () => {
  const ctx = qapContext();
  const compilerRoot = fakeCompilerRoot();
  const stage = (runner: ProductRunner) =>
    new CompilerRealizationStage({
      pin: { ...FAKE_PIN, product_build: { authority_revision: "b".repeat(40) } },
      requestPath: REQUEST,
      compilerRoot,
      runner,
      authorityRoot: compilerRoot,
    });
  try {
    await expectTypedFailure(
      stage(new ProductRunner("package.json")).run(ctx),
      "COMPILER_REALIZATION_FAILED",
      /differ from the current compile: package\.json/,
    );
    await noRealizationEvidence(ctx);
    await stage(new ProductRunner()).run(ctx);
    const build = (await ctx.evidenceStore.readRealization())?.value.product_build;
    assert.equal(build?.product_ref, `website-bot.site/${QAP}`);
    assert.equal(build?.manifest_digest, sha256("manifest"));
    assert.equal(build?.realized, false);
  } finally {
    cleanupContext(ctx);
    rmSync(compilerRoot, { recursive: true, force: true });
  }
});

void test("a requested product build that cannot run fails the stage and is never resumed past", async () => {
  const ctx = qapContext();
  const compilerRoot = fakeCompilerRoot();
  const stage = (authorityRoot: string) =>
    new CompilerRealizationStage({
      pin: { ...FAKE_PIN, product_build: { authority_revision: "b".repeat(40) } },
      requestPath: REQUEST,
      compilerRoot,
      runner: new FakeRunner(),
      authorityRoot,
    });
  try {
    await expectTypedFailure(
      stage(join(compilerRoot, "absent")).run(ctx),
      "COMPILER_REALIZATION_FAILED",
      /absent is not a git checkout/,
    );
    await noRealizationEvidence(ctx);
    await stage("").run(ctx);
    const stored = (await ctx.evidenceStore.readRealization())?.value;
    assert.ok(stored && !("product_build" in stored), "unset: no record");
    assert.equal(await stage("").canResume(ctx), true);
    assert.equal(await stage(join(compilerRoot, "absent")).canResume(ctx), false);
  } finally {
    cleanupContext(ctx);
    rmSync(compilerRoot, { recursive: true, force: true });
  }
});
