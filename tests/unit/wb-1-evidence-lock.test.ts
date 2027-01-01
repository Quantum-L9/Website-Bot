// L9_META: layer=test, role=evidence_index_lock_recovery, status=active, version=1.0.0
//
// Campaign 8 WB-1 (RC1): a run killed while it held the evidence-index lock
// left `.evidence-index.lock` behind, and every resume then failed with
// "evidence index is locked by another writer". A lock whose holder is gone is
// broken; a lock held by a live process is still respected.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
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

// E2E Replay run 53113695338: the writer was killed after it created the lock and before it wrote its
// pid. The resume could not tell that empty lock from a live one and stopped.
void test("WB-1: a writer killed the moment its lock appears does not stop the resume", async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-1-lock-"));
  try {
    const evidence = store(root);
    await evidence.initialize();
    const killed = spawnSync(
      process.execPath,
      ["--import", "tsx", "tests/fixtures/evidence-lock/killed-writer.fixture.mjs", root],
      { encoding: "utf-8" },
    );
    assert.equal(killed.signal, "SIGKILL", killed.stderr);
    assert.ok(existsSync(join(root, ".evidence-index.lock")), "the killed writer left its lock");
    await writeSomething(evidence);
    assert.ok(await evidence.referenceFor("assembly"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("WB-1: a lock of a killed run that had this process's pid is broken", async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-1-lock-"));
  try {
    const evidence = store(root);
    await evidence.initialize();
    writeFileSync(join(root, ".evidence-index.lock"), `${process.pid}\n`);
    await writeSomething(evidence);
    assert.ok(await evidence.referenceFor("assembly"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("WB-1: writes that start together in one process wait for each other", async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-1-lock-"));
  try {
    const evidence = store(root);
    const before = await evidence.initialize();
    await Promise.all([writeSomething(evidence), writeSomething(store(root))]);
    const after = await store(root).initialize();
    assert.equal(after.revision, before.revision + 2, "neither write was lost");
    assert.ok(!existsSync(join(root, ".evidence-index.lock")), "the lock is released");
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
