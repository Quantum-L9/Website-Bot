// L9_META: layer=test, role=evidence_index_lock_recovery, status=active, version=1.0.0
//
// Campaign 8 WB-1 (RC1): a run killed while it held the evidence-index lock
// left `.evidence-index.lock` behind, and every resume then failed with
// "evidence index is locked by another writer". A lock whose holder is gone is
// broken; a lock held by a live process is still respected.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileEvidenceStore } from "../../src/pipeline/evidence/FileEvidenceStore.js";
import {
  cleanupContext,
  fixtureAssemblyManifest,
  fixtureContext,
} from "../helpers/siteFactoryFixture.js";

function store(root: string): FileEvidenceStore {
  return new FileEvidenceStore({
    rootDir: root,
    clientId: "ci-test-client",
    buildId: "lock-build",
    mode: "local-proof",
  });
}

/** A pid that is certainly not running: a child that has already exited. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"]);
  return Number(child.stdout.toString());
}

async function writeSomething(evidence: FileEvidenceStore): Promise<void> {
  const ctx = fixtureContext();
  try {
    await evidence.writeAssembly({ ...fixtureAssemblyManifest(ctx), buildId: "lock-build" });
  } finally {
    cleanupContext(ctx);
  }
}

void test("WB-1: a lock left by a killed writer is broken and the write proceeds", async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-1-lock-"));
  try {
    const evidence = store(root);
    await evidence.initialize();
    writeFileSync(join(root, ".evidence-index.lock"), `${deadPid()}\n`);
    await writeSomething(evidence);
    assert.ok(await evidence.referenceFor("assembly"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("WB-1: an old lock with no recorded holder is broken", async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-1-lock-"));
  try {
    const evidence = store(root);
    await evidence.initialize();
    const lock = join(root, ".evidence-index.lock");
    writeFileSync(lock, "");
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    await writeSomething(evidence);
    assert.ok(await evidence.referenceFor("assembly"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("WB-1: a lock held by a live process is still respected", async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-1-lock-"));
  try {
    const evidence = store(root);
    await evidence.initialize();
    // The parent of this test process is alive for the whole test.
    writeFileSync(join(root, ".evidence-index.lock"), `${process.ppid}\n`);
    await assert.rejects(writeSomething(evidence), /locked by another writer/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
