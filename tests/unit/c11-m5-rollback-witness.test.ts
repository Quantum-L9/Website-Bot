// L9_META: layer=test, role=c11_m5_rollback_witness, status=active, version=1.0.0
//
// Campaign 11 M5 (legacy retirement), lane M5-WIT. Rollback witness for I05/I10, E10, E13 and
// DECISIONS D-10/D-13: rollback restores an already-accepted, digest-verified release and never
// invokes the legacy assembler. Spec and witness map:
// docs/campaigns/campaign-11-sce-gdr-02/lanes/M5-WIT-parity-rollback.md.
//
// The accepted release is produced by the existing stages on recorded fixtures (no paid call, no
// network): tests/fixtures/c11-m5/accepted-release.ts. Rollback is the existing
// src/realization/rollback.ts; this file adds witnesses only. Main has no production executor
// that writes an accepted release's bytes back out (rollback stops at resolving the accepted
// target, gap M5-WIT-G03), so the byte-identical restore below is a test harness driven only by
// the resolved target and the accepted evidence. It regenerates nothing.
//
// `todo` witnesses execute on every run and report an open typed gap; they never pass silently.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import test from "node:test";
import { rollbackBlockFindings, rollbackFindings } from "../../scripts/validate-l9-boundaries.mjs";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  type AssemblyManifestFile,
  computeAssemblySourceDigest,
} from "../../src/pipeline/evidence/AssemblyManifest.js";
import { realizationDrift } from "../../src/pipeline/evidence/RealizationEvidence.js";
import {
  type RollbackRefusalCode,
  RollbackRefusedError,
  type RollbackTarget,
  refuseLegacyRealization,
  resolveRollbackTarget,
} from "../../src/realization/rollback.js";
import { CompilerRealizationStage } from "../../src/stages/CompilerRealizationStage.js";
import { SiteAssemblerStage } from "../../src/stages/SiteAssemblerStage.js";
import { SiteBuildStage } from "../../src/stages/SiteBuildStage.js";
import { ROOT } from "../fixtures/c11-enforcement/repo.js";
import { acceptedRelease } from "../fixtures/c11-m5/accepted-release.js";

const sha256Hex = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** The accepted source files: what the accepted assembly evidence binds, path and digest. */
async function acceptedFiles(ctx: BuildContext): Promise<AssemblyManifestFile[]> {
  const assembly = await ctx.evidenceStore.readAssembly();
  assert.ok(assembly, "an accepted release carries assembly evidence");
  return assembly.value.files;
}

/**
 * Test harness: restore the accepted release's source into `into`, verifying every file against
 * the accepted evidence, and return the restored tree's digest. It copies bytes only; it names
 * and runs no stage. A byte that does not match the accepted digest is a mismatch, not a restore.
 */
function restoreAccepted(
  from: string,
  files: AssemblyManifestFile[],
  into: string,
): { digest: string; mismatches: string[] } {
  const mismatches: string[] = [];
  const restored: AssemblyManifestFile[] = [];
  for (const file of files) {
    const source = join(from, file.path);
    const target = join(into, file.path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
    const bytes = readFileSync(target);
    if (sha256Hex(bytes) !== file.sha256 || bytes.length !== file.bytes) mismatches.push(file.path);
    restored.push({ ...file, sha256: sha256Hex(bytes), bytes: bytes.length });
  }
  return { digest: computeAssemblySourceDigest(restored), mismatches };
}

/* ---------------- positive: the accepted release, exactly as accepted ---------------- */

void test("M5 rollback positive (target): an accepted compiler-path release resolves to exactly its receipt's coordinates, and every evidence reference it names verifies", async () => {
  const { ctx, dispose } = await acceptedRelease();
  try {
    const receipt = (await ctx.evidenceStore.readReleaseReceipt())?.value;
    assert.equal(receipt?.status, "succeeded", "the release is accepted (finalized)");
    const target = await resolveRollbackTarget(ctx.evidenceStore);
    const expected: RollbackTarget = {
      receiptId: receipt.receipt_id,
      clientId: receipt.client_id,
      buildId: receipt.build_id,
      sourceDigest: receipt.correlation.source_digest,
      distDigest: receipt.correlation.dist_digest,
      commitSha: receipt.correlation.commit_sha,
      deploymentId: receipt.correlation.deployment_id,
      realizationOutputDigest: receipt.correlation.realization_output_digest,
    };
    assert.deepEqual(target, expected);
    assert.ok(target.realizationOutputDigest, "a compiler-realized release keeps its realization");
    const references = Object.entries(receipt.evidence);
    assert.ok(references.some(([kind]) => kind === "realization"));
    for (const [kind, reference] of references) {
      assert.ok(reference, kind);
      assert.equal(await ctx.evidenceStore.verifyReference(reference), true, `${kind} verifies`);
      const bytes = readFileSync(join(ctx.evidenceStore.rootDir, reference.relative_path));
      assert.equal(sha256Hex(bytes), reference.sha256, `${kind} bytes match the receipt`);
    }
  } finally {
    dispose();
  }
});

void test("M5 rollback positive (restore): the accepted realized source is restored byte-identically, and its digest verifies against the receipt and the compiler's realization record", async () => {
  const { ctx, dispose } = await acceptedRelease();
  const into = mkdtempSync(join(tmpdir(), "c11-m5-restore-"));
  try {
    const target = await resolveRollbackTarget(ctx.evidenceStore);
    const files = await acceptedFiles(ctx);
    const { digest, mismatches } = restoreAccepted(ctx.outputDir, files, into);
    assert.deepEqual(mismatches, []);
    assert.equal(digest, target.sourceDigest, "restored source digest equals the receipt's");
    for (const file of files)
      assert.ok(
        readFileSync(join(into, file.path)).equals(readFileSync(join(ctx.outputDir, file.path))),
        `${file.path} is byte-identical`,
      );
    const realization = (await ctx.evidenceStore.readRealization())?.value;
    assert.ok(realization);
    assert.equal(realization.output_digest, target.realizationOutputDigest);
    assert.deepEqual(
      realizationDrift(realization, files).unrecorded,
      [],
      "every realized file restored is the compiler's own recorded output",
    );
  } finally {
    rmSync(into, { recursive: true, force: true });
    dispose();
  }
});

/** Every realizer a rollback could reach, counted while `body` runs. */
async function withRealizersWatched(body: () => Promise<void>): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const restore: Array<() => void> = [];
  for (const [name, klass] of [
    ["SiteAssemblerStage", SiteAssemblerStage],
    ["SiteBuildStage", SiteBuildStage],
    ["CompilerRealizationStage", CompilerRealizationStage],
  ] as const) {
    const prototype = klass.prototype as unknown as { run: (...args: unknown[]) => unknown };
    const original = prototype.run;
    counts[name] = 0;
    prototype.run = function watched(this: unknown, ...args: unknown[]) {
      counts[name] += 1;
      return original.apply(this, args);
    };
    restore.push(() => {
      prototype.run = original;
    });
  }
  try {
    await body();
  } finally {
    for (const undo of restore) undo();
  }
  return counts;
}

/** Relative imports reachable from `entry`, transitively, as repository paths. */
function reachableModules(entry: string): Set<string> {
  const seen = new Set<string>();
  const pending = [entry];
  while (pending.length) {
    const file = pending.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(join(ROOT, file), "utf8");
    for (const match of text.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)) {
      const target = relative(
        ROOT,
        resolve(ROOT, dirname(file), match[1].replace(/\.js$/, ".ts")),
      ).replaceAll("\\", "/");
      if (existsSync(join(ROOT, target))) pending.push(target);
    }
  }
  return seen;
}

void test("M5 rollback positive (no legacy assembler): resolving and restoring an accepted release runs no realizer, and the rollback module reaches no stage or plan", async () => {
  const { ctx, dispose } = await acceptedRelease();
  const into = mkdtempSync(join(tmpdir(), "c11-m5-restore-"));
  try {
    const counts = await withRealizersWatched(async () => {
      await resolveRollbackTarget(ctx.evidenceStore);
      restoreAccepted(ctx.outputDir, await acceptedFiles(ctx), into);
    });
    assert.deepEqual(counts, {
      SiteAssemblerStage: 0,
      SiteBuildStage: 0,
      CompilerRealizationStage: 0,
    });
  } finally {
    rmSync(into, { recursive: true, force: true });
    dispose();
  }
  const reached = [...reachableModules("src/realization/rollback.ts")];
  assert.deepEqual(
    reached.filter(
      (path) => path.startsWith("src/stages/") || path === "src/pipeline/FactoryExecutionPlan.ts",
    ),
    [],
    "rollback imports, directly or transitively, no stage and not the plan",
  );
  assert.deepEqual(
    rollbackFindings(ROOT),
    [],
    "no rollback block in the repository reaches a realizer",
  );
});

/* ---------------- negative: anything else is refused ---------------- */

void test("M5 rollback negative (digest mismatch): a restored artifact whose bytes do not match the accepted receipt is refused", async () => {
  const { ctx, dispose } = await acceptedRelease();
  const into = mkdtempSync(join(tmpdir(), "c11-m5-restore-"));
  try {
    const target = await resolveRollbackTarget(ctx.evidenceStore);
    const files = await acceptedFiles(ctx);
    const edited = files.find((file) => file.path.endsWith(".astro"));
    assert.ok(edited);
    // A post-acceptance edit of realized source (I03): the bytes no longer are the accepted ones.
    writeFileSync(join(ctx.outputDir, edited.path), "<h1>patched after acceptance</h1>\n");
    const { digest, mismatches } = restoreAccepted(ctx.outputDir, files, into);
    assert.deepEqual(mismatches, [edited.path]);
    assert.notEqual(digest, target.sourceDigest, "the edited tree is not the accepted release");
  } finally {
    rmSync(into, { recursive: true, force: true });
    dispose();
  }
});

const TAMPERED_EVIDENCE = [
  "assembly-manifest.json",
  "build-proof.json",
  "realization-evidence.json",
  "release-receipt.json",
] as const;

/** Change one recorded hex digit in a stored evidence file, so its bytes no longer verify. */
function tamper(ctx: BuildContext, file: string): void {
  const path = join(ctx.evidenceStore.rootDir, file);
  const text = readFileSync(path, "utf8");
  const edited = text.replace(
    /[0-9a-f]{64}/,
    (hex) => `${hex.slice(0, 63)}${hex.endsWith("0") ? "1" : "0"}`,
  );
  assert.notEqual(edited, text, `${file} carries a digest to tamper`);
  writeFileSync(path, edited);
}

void test("M5 rollback negative (tampered evidence): an accepted release whose assembly, build, realization or receipt evidence no longer verifies is not restored", async () => {
  for (const file of TAMPERED_EVIDENCE) {
    const { ctx, dispose } = await acceptedRelease();
    try {
      tamper(ctx, file);
      await assert.rejects(resolveRollbackTarget(ctx.evidenceStore), `${file}: refused`);
    } finally {
      dispose();
    }
  }
});

// G01 closed by #451: each tampered evidence file is refused as #451's typed RollbackRefusedError
// (a BuildError LEGACY_REALIZATION_REFUSED) whose refusalCode names the evidence that failed.
const TYPED_REFUSALS: Record<(typeof TAMPERED_EVIDENCE)[number], RollbackRefusalCode> = {
  "assembly-manifest.json": "ROLLBACK_ASSEMBLY_EVIDENCE_TAMPERED",
  "build-proof.json": "ROLLBACK_BUILD_EVIDENCE_TAMPERED",
  "realization-evidence.json": "ROLLBACK_REALIZATION_EVIDENCE_TAMPERED",
  "release-receipt.json": "ROLLBACK_RECEIPT_TAMPERED",
};

void test("M5 rollback negative (tampered evidence, typed): every refusal of tampered accepted evidence is a typed LEGACY_REALIZATION_REFUSED (G01 closed by #451)", async () => {
  for (const file of TAMPERED_EVIDENCE) {
    const { ctx, dispose } = await acceptedRelease();
    try {
      tamper(ctx, file);
      await assert.rejects(
        resolveRollbackTarget(ctx.evidenceStore),
        (error: unknown) =>
          error instanceof RollbackRefusedError &&
          error instanceof BuildError &&
          error.code === "LEGACY_REALIZATION_REFUSED" &&
          error.refusalCode === TYPED_REFUSALS[file],
        `${file}: typed refusal ${TYPED_REFUSALS[file]}`,
      );
    } finally {
      dispose();
    }
  }
});

const LEGACY_ROLLBACKS: Array<[string, string]> = [
  [
    "constructs the legacy assembler",
    "export async function rollbackRelease(target) {\n  const stage = new SiteAssemblerStage();\n  return stage;\n}",
  ],
  [
    "calls the legacy assembler",
    "export async function rollbackSite(ctx) {\n  await new SiteAssemblerStage().run(ctx);\n}",
  ],
  [
    "regenerates through the plan",
    "export const rollback = async (ctx) => {\n  return executeFactoryPlan(buildFactoryExecutionPlan({ mode: 'end-to-end' }), ctx);\n};",
  ],
  [
    "selects the legacy stage by name",
    "function rollBack(stages) {\n  stages.push('site-assembler');\n}",
  ],
];

void test("M5 rollback negative (legacy assembler): a rollback that would construct or call SiteAssemblerStage, or regenerate a site, is refused with a typed error and by the boundary validator", () => {
  assert.throws(
    () => refuseLegacyRealization("M5 rollback selecting legacy assembly"),
    (error: unknown) =>
      error instanceof BuildError &&
      error.code === "LEGACY_REALIZATION_REFUSED" &&
      /never invokes it/.test(error.message),
  );
  for (const [attack, source] of LEGACY_ROLLBACKS) {
    const findings = rollbackBlockFindings("src/release/rollback.ts", source);
    assert.equal(findings.length, 1, attack);
    assert.match(findings[0], /rollback reaches/, attack);
  }
  // The whole-tree scan the CI validator runs finds a planted legacy rollback.
  const root = mkdtempSync(join(tmpdir(), "c11-m5-planted-"));
  try {
    mkdirSync(join(root, "src/release"), { recursive: true });
    writeFileSync(join(root, "src/release/rollback.ts"), LEGACY_ROLLBACKS[1][1]);
    const findings = rollbackFindings(root);
    assert.equal(findings.length, 1);
    assert.match(findings[0], /^src\/release\/rollback\.ts:1: rollback reaches SiteAssemblerStage/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("M5 rollback (production restore executor): an accepted release's bytes are written back by a production executor bound to the resolved target, never by a realizer (open gap M5-WIT-G03)", {
  todo: "M5-WIT-G03: main has no production executor that restores an accepted release's artifacts; rollback ends at resolveRollbackTarget. The byte-identical restore above is a test harness. Owner: L6 / CTO (M4 cutover, D-10 rollback leg).",
}, async () => {
  // Dynamic lookup keeps this witness executable while the executor does not exist.
  const exported = Object.keys(await import("../../src/realization/rollback.js"));
  assert.ok(
    exported.some((name) => /^restore/i.test(name)),
    `src/realization/rollback.ts exports a restore executor (exports: ${exported.join(", ")})`,
  );
});
