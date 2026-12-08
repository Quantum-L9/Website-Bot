// L9_META: layer=test, role=c11_m5_g01_rollback_refusal, status=active, version=1.0.0
//
// Campaign 11 M5-G01 (gap G01 of the M5-WIT witnesses; L7 E10, E14). Every refusal of
// src/realization/rollback.ts is one typed RollbackRefusedError: a BuildError with code
// LEGACY_REALIZATION_REFUSED, a stable `refusalCode` per reason and the `owner` of the evidence
// (or request) it refuses. For each reason the test asserts the class, the code, the owner, and
// that no restore and no realizer runs: the store sees no write, the realized tree is untouched,
// and rollback.ts imports no stage.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { closeSync, openSync, readdirSync, readFileSync, writeSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import type { EvidenceStore } from "../../src/pipeline/evidence/EvidenceStore.js";
import { FileEvidenceStore } from "../../src/pipeline/evidence/FileEvidenceStore.js";
import {
  ROLLBACK_REFUSALS,
  type RollbackRefusalCode,
  RollbackRefusedError,
  refuseLegacyRealization,
  resolveRollbackTarget,
} from "../../src/realization/rollback.js";
import { ReleaseReceiptFinalizerStage } from "../../src/stages/ReleaseReceiptFinalizerStage.js";
import { ReleaseReceiptStage } from "../../src/stages/ReleaseReceiptStage.js";
import { qapContext, ROOT, realStage } from "../fixtures/c11-enforcement/compiler.js";
import {
  cleanupContext,
  fixtureBuildProof,
  fixtureDeploymentEvidence,
  fixturePublicationEvidence,
} from "../helpers/siteFactoryFixture.js";

const AT = () => new Date("2026-12-08T00:00:00.000Z");

/** One accepted compiler-path release from the existing stages (same chain as M5-WIT). */
async function acceptedRelease(): Promise<{ ctx: BuildContext; dispose: () => void }> {
  const ctx = qapContext();
  const { stage, dispose: disposeCompiler } = realStage();
  const dispose = () => {
    disposeCompiler();
    cleanupContext(ctx);
  };
  try {
    ctx.mode = "end-to-end";
    ctx.evidenceStore = new FileEvidenceStore({
      rootDir: ctx.evidenceStore.rootDir,
      clientId: ctx.clientId,
      buildId: ctx.buildId,
      mode: "end-to-end",
      now: AT,
    });
    ctx.evidenceIndex = await ctx.evidenceStore.initialize();
    await stage.run(ctx);
    const assembly = await ctx.evidenceStore.readAssembly();
    if (!assembly) throw new Error("the compiler stage wrote no assembly evidence");
    const build = fixtureBuildProof(ctx, assembly.record.sha256, assembly.value.sourceDigest);
    const buildRecord = await ctx.evidenceStore.writeBuild(build);
    const publication = fixturePublicationEvidence(ctx, build, buildRecord.sha256);
    const publicationRecord = await ctx.evidenceStore.writePublication(publication);
    await ctx.evidenceStore.writeDeployment({
      ...fixtureDeploymentEvidence(ctx, publication, publicationRecord.sha256),
      target: "preview",
    });
    await new ReleaseReceiptStage(AT).run(ctx);
    ctx.qualityEvidence.visualQa = "passed";
    ctx.visualQaPassed = true;
    await new ReleaseReceiptFinalizerStage().run(ctx);
    return { ctx, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

/** Change one recorded hex digit in a stored evidence file, so its bytes no longer verify. */
function tamper(ctx: BuildContext, file: string): void {
  // One descriptor for the read and the write; the edit keeps the length, so no truncate.
  const fd = openSync(join(ctx.evidenceStore.rootDir, file), "r+");
  try {
    const text = readFileSync(fd, "utf8");
    const edited = text.replace(
      /[0-9a-f]{64}/,
      (hex) => `${hex.slice(0, 63)}${hex.endsWith("0") ? "1" : "0"}`,
    );
    assert.notEqual(edited, text, `${file} carries a digest to tamper`);
    writeSync(fd, edited, 0, "utf8");
  } finally {
    closeSync(fd);
  }
}

/** Digest of every file under a directory, so a restore or regeneration would show. */
function treeDigest(root: string): string {
  const hash = createHash("sha256");
  const walk = (dir: string) => {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else hash.update(relative(root, path)).update("\0").update(readFileSync(path));
    }
  };
  walk(root);
  return hash.digest("hex");
}

/** Wraps a store so any mutating call (a restore, a rewrite, a repair) is recorded. */
function watched(store: EvidenceStore): { store: EvidenceStore; mutations: string[] } {
  const mutations: string[] = [];
  const proxy = new Proxy(store, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver) as unknown;
      if (typeof value !== "function") return value;
      const name = String(property);
      return (...args: unknown[]) => {
        if (/^(write|transition|repair|rebuild|initialize)/.test(name)) mutations.push(name);
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { store: proxy, mutations };
}

function typedRefusal(expected: RollbackRefusalCode) {
  return (error: unknown) => {
    assert.ok(
      error instanceof RollbackRefusedError,
      `a RollbackRefusedError, got ${String(error)}`,
    );
    assert.ok(error instanceof BuildError);
    assert.equal(error.code, "LEGACY_REALIZATION_REFUSED");
    assert.equal(error.refusalCode, expected);
    assert.equal(error.owner, ROLLBACK_REFUSALS[expected].owner);
    assert.equal(error.context?.refusalCode, expected);
    assert.equal(error.context?.owner, ROLLBACK_REFUSALS[expected].owner);
    return true;
  };
}

const TAMPERED: Array<[string, RollbackRefusalCode, string]> = [
  ["assembly-manifest.json", "ROLLBACK_ASSEMBLY_EVIDENCE_TAMPERED", "compiler-realization"],
  ["build-proof.json", "ROLLBACK_BUILD_EVIDENCE_TAMPERED", "site-build"],
  ["realization-evidence.json", "ROLLBACK_REALIZATION_EVIDENCE_TAMPERED", "compiler-realization"],
  ["release-receipt.json", "ROLLBACK_RECEIPT_TAMPERED", "release-receipt"],
];

void test("M5-G01 control: an untampered accepted release resolves as the rollback target", async () => {
  const { ctx, dispose } = await acceptedRelease();
  try {
    const target = await resolveRollbackTarget(ctx.evidenceStore);
    assert.equal(target.clientId, ctx.clientId);
    assert.ok(target.realizationOutputDigest, "a compiler-realized release");
  } finally {
    dispose();
  }
});

for (const [file, refusalCode, owner] of TAMPERED) {
  void test(`M5-G01 tampered ${file}: refused as ${refusalCode}, owner ${owner}, nothing restored or realized`, async () => {
    const { ctx, dispose } = await acceptedRelease();
    try {
      tamper(ctx, file);
      const before = treeDigest(ctx.outputDir);
      const { store, mutations } = watched(ctx.evidenceStore);
      await assert.rejects(resolveRollbackTarget(store), typedRefusal(refusalCode));
      assert.equal(ROLLBACK_REFUSALS[refusalCode].owner, owner);
      assert.deepEqual(mutations, [], "a refused rollback writes no evidence");
      assert.equal(treeDigest(ctx.outputDir), before, "a refused rollback restores nothing");
    } finally {
      dispose();
    }
  });
}

void test("M5-G01 digest mismatch: a finalized release whose identities no longer match is refused as ROLLBACK_DIGEST_MISMATCH", async () => {
  const mutations: string[] = [];
  const store = {
    loadValidatedReleaseBundle: async () => ({
      validation: { valid: true },
      releaseReceipt: {
        receipt_id: "release-accepted",
        client_id: "quantumaipartners_com",
        build_id: "build-accepted",
        status: "succeeded",
        evidence: {},
        correlation: {
          all_required_identities_match: false,
          source_digest: `sha256:${"b".repeat(64)}`,
        },
      },
    }),
    verifyReference: async () => {
      mutations.push("verifyReference");
      return true;
    },
  } as unknown as EvidenceStore;
  await assert.rejects(resolveRollbackTarget(store), typedRefusal("ROLLBACK_DIGEST_MISMATCH"));
  assert.deepEqual(mutations, []);
});

void test("M5-G01 no accepted release: an empty evidence store is refused as ROLLBACK_NO_ACCEPTED_RELEASE", async () => {
  const ctx = qapContext();
  try {
    const { store, mutations } = watched(ctx.evidenceStore);
    await assert.rejects(
      resolveRollbackTarget(store),
      typedRefusal("ROLLBACK_NO_ACCEPTED_RELEASE"),
    );
    // readIndex initializes an absent index; that is the store's own read path, not a restore.
    assert.deepEqual(
      mutations.filter((name) => name !== "initialize"),
      [],
    );
  } finally {
    cleanupContext(ctx);
  }
});

void test("M5-G01 legacy-assembler request: refused as ROLLBACK_LEGACY_ASSEMBLER_REQUESTED, owner rollback", () => {
  assert.throws(
    () => refuseLegacyRealization("rollback request selecting legacy assembly"),
    typedRefusal("ROLLBACK_LEGACY_ASSEMBLER_REQUESTED"),
  );
  assert.equal(ROLLBACK_REFUSALS.ROLLBACK_LEGACY_ASSEMBLER_REQUESTED.owner, "rollback");
});

void test("M5-G01 every refusal in rollback.ts is typed, and rollback reaches no realizer", () => {
  const source = readFileSync(join(ROOT, "src/realization/rollback.ts"), "utf8");
  const code = source.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(code, /throw new (Build)?Error\(/, "no untyped or generic refusal");
  assert.doesNotMatch(code, /new BuildError\(/, "refusals go through RollbackRefusedError");
  assert.doesNotMatch(code, /from "\.\.\/stages\//, "rollback imports no stage");
  assert.doesNotMatch(code, /SiteAssembler|CompilerRealization/, "rollback names no realizer");
  assert.deepEqual(Object.keys(ROLLBACK_REFUSALS).sort(), [
    "ROLLBACK_ASSEMBLY_EVIDENCE_TAMPERED",
    "ROLLBACK_BUILD_EVIDENCE_TAMPERED",
    "ROLLBACK_DIGEST_MISMATCH",
    "ROLLBACK_EVIDENCE_INDEX_TAMPERED",
    "ROLLBACK_LEGACY_ASSEMBLER_REQUESTED",
    "ROLLBACK_NO_ACCEPTED_RELEASE",
    "ROLLBACK_REALIZATION_EVIDENCE_TAMPERED",
    "ROLLBACK_RECEIPT_TAMPERED",
  ]);
});

// AUDIT-C1 BEGIN: audit-contributed correctness criterion (L9-AUDIT-001), contributed by the M5
// auditor at Quantum-L9/website-bot#451@d0280e4. The producer resolves it by changing the
// candidate until it passes; it is never weakened, skipped or deleted.
//
// Finding C1: the lane spec says every refusal thrown by src/realization/rollback.ts is a
// RollbackRefusedError. When the stored evidence index itself is tampered, the store refuses the
// bundle and bundleRefusal re-reads the same index through store.referenceFor, which throws
// again; that raw error escapes resolveRollbackTarget untyped (a SyntaxError for an index that is
// not JSON, a plain Error "evidence root identity does not match current run" for an index naming
// another client). That is the G01 defect class this lane closes (I05: failures explicit and
// attributable). The criterion asks only for the typed refusal; which refusalCode names it is the
// producer's choice.
const AUDIT_C1_INDEX_TAMPERS: ReadonlyArray<[string, (text: string, clientId: string) => string]> =
  [
    ["is not JSON", () => "{"],
    [
      "names another client",
      (text, clientId) => text.replaceAll(clientId, "audit_other_client_com"),
    ],
  ];

for (const [label, mutate] of AUDIT_C1_INDEX_TAMPERS) {
  void test(`AUDIT-C1 (#451@d0280e4): a tampered evidence index (${label}) is refused as a typed RollbackRefusedError`, async () => {
    const { ctx, dispose } = await acceptedRelease();
    try {
      const indexPath = join(ctx.evidenceStore.rootDir, "evidence-index.json");
      const tampered = mutate(readFileSync(indexPath, "utf-8"), ctx.clientId);
      const fd = openSync(indexPath, "w");
      try {
        writeSync(fd, tampered);
      } finally {
        closeSync(fd);
      }
      const refusal = await resolveRollbackTarget(ctx.evidenceStore).then(
        () => undefined,
        (error: unknown) => error,
      );
      assert.ok(refusal !== undefined, "a tampered evidence index is refused");
      assert.ok(
        refusal instanceof RollbackRefusedError,
        `refusal is untyped: ${(refusal as Error)?.name}: ${(refusal as Error)?.message}`,
      );
      assert.equal(refusal.code, "LEGACY_REALIZATION_REFUSED");
    } finally {
      dispose();
    }
  });
}
