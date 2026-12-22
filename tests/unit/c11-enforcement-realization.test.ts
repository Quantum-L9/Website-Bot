// L9_META: layer=test, role=c11_enforcement_realization, status=active, version=1.0.0
//
// Campaign 11 L7, obligations E1, E3, E6, E7, E15 (invariants I01, I03, I04, I09).
// Positive witnesses run the guards over the committed compiler output; each
// negative witness mutates a disposable copy with exactly one attack and must
// be refused. Witnesses that need L6 6c's stage are reported NOT_RUN with their
// contract until that stage exists.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  qualifiedProducer,
  realizedIntegrityFindings,
} from "../../scripts/validate-l9-boundaries.mjs";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { computeAssemblySourceDigest } from "../../src/pipeline/evidence/AssemblyManifest.js";
import {
  buildReadinessLadder,
  readinessState,
  validateReadinessLadder,
} from "../../src/pipeline/evidence/ReadinessLadder.js";
import {
  type RealizationEvidence,
  realizationDrift,
  validateRealizationEvidence,
} from "../../src/pipeline/evidence/RealizationEvidence.js";
import { validateReleaseReceipt } from "../../src/pipeline/evidence/ReleaseReceipt.js";
import {
  requiredEvidenceFor,
  TerminalConvergenceStage,
} from "../../src/pipeline/FactoryExecutionPlan.js";
import { CompilerRealizationStage } from "../../src/stages/CompilerRealizationStage.js";
import { ReleaseReceiptStage } from "../../src/stages/ReleaseReceiptStage.js";
import {
  type Behaviour,
  type CompileRequestLike,
  FAKE_PIN,
  PIN,
  qapContext,
  REQUEST,
  realStage,
  requestVariant,
  withContext,
} from "../fixtures/c11-enforcement/compiler.js";
import { QAP, QAP_REQUEST, QAP_RESULT, ROOT, withCopy } from "../fixtures/c11-enforcement/repo.js";
import { cleanupContext, fixtureBuildProof } from "../helpers/siteFactoryFixture.js";

const PRODUCER = { compiler: "l9-semantic-compiler", version: "0.23.0" };

/** Copy a requestVariant fixture into the repo so confinedCompileRequestPath can read it. */
function repoRelativeRequestVariant(edit: (request: CompileRequestLike) => void): {
  path: string;
  dispose: () => void;
} {
  const variant = requestVariant(edit);
  mkdirSync(join(ROOT, "build"), { recursive: true });
  const dir = mkdtempSync(join(ROOT, "build", "c11-l7b-request-"));
  writeFileSync(join(dir, "request.yaml"), readFileSync(variant.path));
  variant.dispose();
  return {
    path: join("build", dir.slice(join(ROOT, "build").length + 1), "request.yaml"),
    dispose: () => rmSync(dir, { recursive: true, force: true }),
  };
}

async function rejectsTyped(
  promise: Promise<unknown>,
  code: string,
  pattern: RegExp,
): Promise<void> {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof BuildError, `expected BuildError, got ${String(error)}`);
    assert.equal(error.code, code);
    assert.match(error.message, pattern);
    return true;
  });
}

/** One realization record from an actual run of the real stage (compiler double). */
async function realizedRecord(): Promise<RealizationEvidence> {
  return withContext(async (ctx) => {
    const { stage, dispose } = realStage();
    try {
      await stage.run(ctx);
      return (await ctx.evidenceStore.readRealization())?.value as RealizationEvidence;
    } finally {
      dispose();
    }
  });
}
const sha256 = (data: string | Buffer) =>
  `sha256:${createHash("sha256").update(data).digest("hex")}`;
const integrity = (root: string) => realizedIntegrityFindings(root, qualifiedProducer(root));
type Node = Record<string, unknown>;
/** The object at a dotted path inside a parsed YAML document. */
const at = (doc: Node, path: string): Node =>
  path.split(".").reduce<Node>((node, key) => node[key] as Node, doc);
const refused = (findings: string[], pattern: RegExp) =>
  assert.ok(
    findings.some((finding) => pattern.test(finding)),
    `expected a refusal matching ${pattern}, got:\n${findings.join("\n") || "(none)"}`,
  );

/* ---------------- E1: no successful compiler-path build without valid evidence ---------------- */

void test("E1 positive: the committed realizations carry valid, bound compiler evidence", () => {
  assert.deepEqual(qualifiedProducer(ROOT), PRODUCER, "the campaign pins the qualified compiler");
  assert.deepEqual(integrity(ROOT), []);
});

void test("E1 negative (missing): a realized tree without a compile-result is refused", () => {
  withCopy(
    (copy) => rmSync(copy.path(QAP_RESULT)),
    (copy) => refused(integrity(copy.root), /realized source without realization evidence/),
  );
});

void test("E1 negative (forged digest): a receipt digest that does not match the bytes is refused", () => {
  withCopy(
    (copy) =>
      copy.editYaml(QAP_RESULT, (doc) => {
        const snapshot = at(doc, "provenance.incremental.snapshot.output_content_digests");
        snapshot["src/pages/index.astro"] = `sha256:${"0".repeat(64)}`;
      }),
    (copy) => refused(integrity(copy.root), /src\/pages\/index\.astro: edited after compilation/),
  );
  withCopy(
    (copy) =>
      copy.editYaml(QAP_RESULT, (doc) => {
        at(doc, "receipt.output").digest = `sha256:${"1".repeat(64)}`;
      }),
    (copy) => refused(integrity(copy.root), /receipt output digest does not match/),
  );
});

void test("E1 negative (forged compiler): a producer that is not the qualified pin is refused", () => {
  withCopy(
    (copy) =>
      copy.editYaml(QAP_RESULT, (doc) => {
        at(doc, "receipt.producer_identity").version = "0.18.9";
      }),
    (copy) =>
      refused(integrity(copy.root), /producer version is 0\.18\.9, not the qualified 0\.23\.0/),
  );
  withCopy(
    (copy) =>
      copy.editYaml(QAP_RESULT, (doc) => {
        at(doc, "receipt.producer_identity").compiler = "website-bot-local-compiler";
      }),
    (copy) => refused(integrity(copy.root), /producer compiler is website-bot-local-compiler/),
  );
});

void test("E1 negative (stale inputs): evidence realized from an earlier input set is refused", () => {
  withCopy(
    (copy) =>
      copy.write("templates/sce-gdr-01/src/pages/page.astro.template", "---\n---\n<main />\n"),
    (copy) =>
      refused(integrity(copy.root), /template for .* changed since realization \(stale evidence\)/),
  );
});

void test("E1 negative (stale tree): evidence from an earlier tree is refused", () => {
  withCopy(
    (copy) =>
      copy.editYaml(QAP_RESULT, (doc) => {
        const observations = at(doc, "provenance.target_observation").observations as Node[];
        observations[0].observed_content_digest = `sha256:${"2".repeat(64)}`;
      }),
    (copy) =>
      refused(
        integrity(copy.root),
        /receipt observation disagrees with the recorded output digest/,
      ),
  );
});

void test("E1 negative (compiler sha): evidence whose compiler sha or executable digest is not the pin is refused by the realization stage", async () => {
  const cases: Array<[string, Behaviour, RegExp]> = [
    ["a checkout at another sha", { sha: "0".repeat(40) }, /not the pinned/],
    [
      "an executable that is not the pinned package",
      {
        importedDir: (root) => {
          const other = join(root, "other", PIN.package);
          mkdirSync(other, { recursive: true });
          writeFileSync(join(other, "__init__.py"), "VERSION = 'substituted'\n");
          return other;
        },
      },
      /not the pinned package content/,
    ],
  ];
  for (const [label, behaviour, pattern] of cases)
    await withContext(async (ctx) => {
      const { stage, runner, dispose } = realStage({ behaviour });
      try {
        await rejectsTyped(stage.run(ctx), "COMPILER_REALIZATION_FAILED", pattern);
        assert.equal(runner.compiles, 0, `${label}: the compiler never ran`);
        assert.equal(await ctx.evidenceStore.readRealization(), undefined, `${label}: no evidence`);
      } finally {
        dispose();
      }
    });
  const record = await realizedRecord();
  for (const sha of ["0".repeat(39), PIN.sha.slice(0, 12), ""])
    assert.throws(
      () => validateRealizationEvidence({ ...record, compiler: { ...record.compiler, sha } }),
      /compiler sha/,
    );
  assert.throws(
    () =>
      validateRealizationEvidence({
        ...record,
        compiler: { ...record.compiler, executable_digest: "md5:x" },
      }),
    /executable digest/,
  );
});

void test("E1 negative (receipt verdict): a 'succeeded' compile whose receipt verdict is not pass is refused", async () => {
  // Compiler v0.23.0 receipts carry the stage's real verdict. A top-level `succeeded` with an
  // unknown, unresolved, failed or absent receipt verdict is not a realization (L9-UNKNOWN-001).
  for (const verdict of ["unknown", "unresolved", "fail", null])
    await withContext(async (ctx) => {
      const { stage, runner, dispose } = realStage({ behaviour: { verdict } });
      try {
        await rejectsTyped(stage.run(ctx), "COMPILER_REALIZATION_FAILED", /receipt verdict is/);
        assert.equal(runner.compiles, 1, `${verdict}: the compiler ran once`);
        assert.equal(
          await ctx.evidenceStore.readRealization(),
          undefined,
          `${verdict}: no evidence`,
        );
      } finally {
        dispose();
      }
    });
});

/* ---------------- E3: realized source is never edited after compilation ---------------- */

void test("E3 positive: every realized byte is the compiler's", () => {
  const findings = integrity(ROOT).filter((f) =>
    /edited after compilation|unrecorded file|missing from the tree/.test(f),
  );
  assert.deepEqual(findings, []);
});

void test("E3 negative (hand edit): a post-compilation edit to realized source is refused", () => {
  withCopy(
    (copy) =>
      copy.write(
        `${QAP}/src/pages/index.astro`,
        `${copy.read(`${QAP}/src/pages/index.astro`)}\n<!-- hotfix -->\n`,
      ),
    (copy) => refused(integrity(copy.root), /src\/pages\/index\.astro: edited after compilation/),
  );
});

void test("E3 negative (stage or unrecorded transformation): a file added or removed after compilation is refused", () => {
  withCopy(
    (copy) => copy.write(`${QAP}/public/l9-shell/analytics.js`, "window.x=1;\n"),
    (copy) =>
      refused(
        integrity(copy.root),
        /public\/l9-shell\/analytics\.js: not produced by the compiler/,
      ),
  );
  withCopy(
    (copy) => rmSync(copy.path(`${QAP}/src/pages/revops.astro`)),
    (copy) =>
      refused(integrity(copy.root), /src\/pages\/revops\.astro: recorded output is missing/),
  );
});

void test("E3 negative (qualified transformation): a post-realization transformation without a provenance record is refused", async () => {
  await withContext(async (ctx) => {
    const { stage, dispose } = realStage();
    try {
      await stage.run(ctx);
      const realization = (await ctx.evidenceStore.readRealization())?.value as RealizationEvidence;
      const assembly = await ctx.evidenceStore.readAssembly();
      assert.ok(assembly);
      assert.deepEqual(realizationDrift(realization, assembly.value.files), {
        unrecorded: [],
        added: [],
      });
      // An unrecorded edit to one realized file after the compiler ran.
      const edited = assembly.value.files.map((file) =>
        file.path === "src/pages/index.astro" ? { ...file, sha256: "e".repeat(64) } : file,
      );
      assert.deepEqual(realizationDrift(realization, edited).unrecorded, ["src/pages/index.astro"]);
      await ctx.evidenceStore.writeAssembly({
        ...assembly.value,
        files: edited,
        sourceDigest: computeAssemblySourceDigest(edited),
      });
      const changed = await ctx.evidenceStore.readAssembly();
      assert.ok(changed);
      await ctx.evidenceStore.writeBuild(
        fixtureBuildProof(ctx, changed.record.sha256, changed.value.sourceDigest),
      );
      await new ReleaseReceiptStage(() => new Date("2026-12-08T00:00:00.000Z")).run(ctx);
      const receipt = (await ctx.evidenceStore.readReleaseReceipt())?.value;
      assert.equal(
        receipt?.correlation.all_required_identities_match,
        false,
        "the receipt refuses the identity match",
      );
    } finally {
      dispose();
    }
  });
  const record = await realizedRecord();
  assert.throws(
    () =>
      validateRealizationEvidence({
        ...record,
        post_realization_transformations: [
          { id: "M-99", stage: "rogue", version: "1", path: "a.astro" },
        ],
      }),
    /transformation M-99/,
  );
});

/* ---------------- E7: no provenance mismatch or gap ---------------- */

void test("E7 positive: every bound input matches the bytes it was realized from", () => {
  const request = readFileSync(`${ROOT}/${QAP_REQUEST}`, "utf8");
  assert.match(request, /semantic_inputs:/, "the request binds SEO-Bot content");
  assert.deepEqual(integrity(ROOT), []);
});

const BOUND_ELEMENTS: Array<[string, string, RegExp]> = [
  [
    "DomainSpec (semantic spec)",
    "semantic/quantumaipartners_com.semantic-spec.yaml",
    /semantic spec .* changed since realization/,
  ],
  [
    "SEO-Bot content",
    "fixtures/replay-qap/seo-bot/04-structured-content.json",
    /semantic input .* changed since realization/,
  ],
  [
    "template",
    "templates/sce-gdr-01/src/components/Sections.astro.template",
    /template for .* changed since realization/,
  ],
  [
    "asset",
    "inputs/quantum_ai_partners/assets/quantum-ai-partners-logo-LOCKED.jpg",
    /asset for .* changed since realization/,
  ],
  [
    "compilation profile (material configuration)",
    "semantic/sce-gdr-01/compilation-profile.yaml",
    /compilation profile .* changed since realization/,
  ],
];

for (const [element, rel, pattern] of BOUND_ELEMENTS) {
  void test(`E7 negative (${element}): a change to a bound input invalidates the evidence`, () => {
    withCopy(
      (copy) => copy.write(rel, Buffer.concat([readFileSync(copy.path(rel)), Buffer.from("\n")])),
      (copy) => refused(integrity(copy.root), pattern),
    );
  });
}

void test("E7 negative (binding): a result realized from a different spec than the request pins is refused", () => {
  withCopy(
    (copy) =>
      copy.editYaml(QAP_RESULT, (doc) => {
        at(doc, "provenance.semantic_spec").digest = sha256("another spec");
      }),
    (copy) => refused(integrity(copy.root), /realized from a different semantic spec/),
  );
  withCopy(
    (copy) =>
      copy.editYaml(QAP_RESULT, (doc) => {
        const receipt = at(doc, "receipt");
        receipt.inputs = (receipt.inputs as Node[]).filter(
          (input) => !String(input.ref).includes("structured-content"),
        );
      }),
    (copy) => refused(integrity(copy.root), /receipt does not bind semantic input/),
  );
});

const RECORD_GAPS: Array<[string, (record: RealizationEvidence) => unknown, RegExp]> = [
  [
    "compiler release",
    (r) => ({ ...r, compiler: { ...r.compiler, version: "" } }),
    /compiler identity/,
  ],
  [
    "compiler repository",
    (r) => ({ ...r, compiler: { ...r.compiler, repository: "" } }),
    /compiler identity/,
  ],
  ["request digest", (r) => ({ ...r, request_digest: "sha256:short" }), /request digest/],
  [
    "DomainSpec input",
    (r) => ({ ...r, inputs: r.inputs.filter((i) => i.role !== "semantic_spec") }),
    /no semantic spec input/,
  ],
  [
    "an input digest",
    (r) => ({ ...r, inputs: r.inputs.map((i, n) => (n === 0 ? { ...i, digest: "x" } : i)) }),
    /input /,
  ],
  ["profile", (r) => ({ ...r, profile: { ...r.profile, digest: "" } }), /profile/],
  [
    "realized-source digest",
    (r) => ({ ...r, output_tree_digest: undefined }),
    /output_tree_digest/,
  ],
  ["compiler output digest", (r) => ({ ...r, output_digest: "sha256:0" }), /output_digest/],
  ["compiler receipt digest", (r) => ({ ...r, receipt_digest: undefined }), /receipt_digest/],
  [
    "unedited compiler output",
    (r) => ({ ...r, compile_result_sha256: "" }),
    /compile_result_sha256/,
  ],
  [
    "a refused run presented as realized",
    (r) => ({ ...r, status: "refused" }),
    /only a succeeded compiler run/,
  ],
];

void test("E7 negative (compiler identity and acceptance binding): the realization record and the release receipt refuse each gap or mismatch", async () => {
  const record = await realizedRecord();
  validateRealizationEvidence(record);
  for (const [element, edit, pattern] of RECORD_GAPS)
    assert.throws(() => validateRealizationEvidence(edit(record)), pattern, element);
  await withContext(async (ctx) => {
    const { stage, dispose } = realStage();
    try {
      await stage.run(ctx);
      const assembly = await ctx.evidenceStore.readAssembly();
      assert.ok(assembly);
      await ctx.evidenceStore.writeBuild(
        fixtureBuildProof(ctx, assembly.record.sha256, assembly.value.sourceDigest),
      );
      await new ReleaseReceiptStage(() => new Date("2026-12-08T00:00:00.000Z")).run(ctx);
      const receipt = (await ctx.evidenceStore.readReleaseReceipt())?.value;
      assert.ok(receipt);
      validateReleaseReceipt(receipt);
      const { realization_output_digest: _digest, ...unbound } = receipt.correlation;
      assert.throws(
        () => validateReleaseReceipt({ ...receipt, correlation: unbound }),
        /realization correlation/,
      );
      assert.throws(
        () =>
          validateReleaseReceipt({
            ...receipt,
            correlation: { ...receipt.correlation, realization_output_digest: "sha256:x" },
          }),
        /realization correlation/,
      );
    } finally {
      dispose();
    }
  });
});

void test("E7 negative (contract versions, build dependencies, presentation spec): the realization record binds every material input", {
  skip: "NOT_RUN: missing input: website-bot.realization-evidence/v1 (src/pipeline/evidence/RealizationEvidence.ts) has no field for governing contract versions, the build dependency set or a presentation-spec input role; owner L6 (finding C11-L7-F09)",
}, () => {});

/* ---------------- E6 / E15: readiness only from executed realization and verification ---------------- */

void test("E6/E15 positive: an unobserved level is NOT_RUN, never PASS", () => {
  const ladder = buildReadinessLadder();
  validateReadinessLadder(ladder);
  for (const entry of ladder.levels) assert.notEqual(readinessState(ladder, entry.level), "PASS");
});

void test("E6 negative: a readiness PASS with no evidence reference is refused", () => {
  const ladder = buildReadinessLadder();
  const forged = {
    ...ladder,
    levels: ladder.levels.map((entry) => ({ ...entry, state: "PASS", evidence_ref: null })),
  };
  assert.throws(() => validateReadinessLadder(forged));
});

void test("E15 negative: a skipped witness (NOT_RUN without a reason) is not counted as proven", () => {
  const ladder = buildReadinessLadder();
  const silent = {
    ...ladder,
    levels: ladder.levels.map((entry) => ({
      level: entry.level,
      state: "NOT_RUN",
      evidence_ref: null,
    })),
  };
  assert.throws(() => validateReadinessLadder(silent));
});

void test("E6 negative: a release or readiness receipt claiming ready with no recorded compiler run is refused", async () => {
  await withContext(async (ctx) => {
    const { stage, dispose } = realStage();
    try {
      await stage.run(ctx);
      const assembly = await ctx.evidenceStore.readAssembly();
      assert.ok(assembly);
      // The same compiler-realized source, released with no record of the compiler run.
      const bare = qapContext();
      try {
        await bare.evidenceStore.writeAssembly(assembly.value);
        await rejectsTyped(
          new ReleaseReceiptStage().run(bare),
          "EVIDENCE_REFERENCE_MISSING",
          /requires realization evidence/,
        );
      } finally {
        cleanupContext(bare);
      }
    } finally {
      dispose();
    }
  });
});

void test("E6 negative (rendered behavior): a receipt claiming ready with no rendered-site, discoverability and axe evidence for the realized digest is refused", {
  skip: "NOT_RUN: missing input: ReleaseReceipt (src/pipeline/evidence/ReleaseReceipt.ts) binds no rendered-site, discoverability or axe evidence to the realized digest; owner L6 (finding C11-L7-F10)",
}, () => {});

void test("E15 negative: a qualification verdict from a stored receipt or committed-output match without a fresh compile in that run is refused", async () => {
  const selection = { mode: "semantic-compiler" as const, requestPath: REQUEST };
  const required = requiredEvidenceFor("local-proof", selection);
  assert.ok(
    required.includes("realization"),
    "a compiler-path run converges only with realization evidence",
  );
  // The compiler stage reported success, but this run recorded no compiler run.
  const ctx = qapContext();
  try {
    ctx.stageResults.set("compiler-realization", { ok: true } as never);
    await rejectsTyped(
      new TerminalConvergenceStage("local-proof", ["compiler-realization"], ["realization"]).run(
        ctx,
      ),
      "EVIDENCE_REFERENCE_MISSING",
      /requires realization evidence/,
    );
  } finally {
    cleanupContext(ctx);
  }
  // A stored realization is reused only for the exact request whose pins still verify.
  await withContext(async (resumed) => {
    const { stage, dispose } = realStage();
    const variant = repoRelativeRequestVariant((request) => {
      request.semantic_spec = { ...request.semantic_spec, digest: `sha256:${"f".repeat(64)}` };
    });
    try {
      await stage.run(resumed);
      assert.equal(
        await stage.canResume(resumed),
        true,
        "unchanged request and pins: reuse is demonstrable",
      );
      const stale = new CompilerRealizationStage({ pin: FAKE_PIN, requestPath: variant.path });
      assert.equal(
        await stale.canResume(resumed),
        false,
        "a changed request forces a fresh compile",
      );
    } finally {
      dispose();
      variant.dispose();
    }
  });
});
