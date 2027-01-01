// L9_META: layer=test, role=evidence_index_lock_recovery, status=active, version=1.0.0
//
// Campaign 8 WB-1 (RC1): a run killed while it held the evidence-index lock
// left `.evidence-index.lock` behind, and every resume then failed with
// "evidence index is locked by another writer". A lock whose holder is gone is
// broken; a lock held by a live process is still respected.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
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

/** One write with the real store in a process of its own, under the given preload. */
function writeUnder(preload: string, root: string) {
  const fixtures = "tests/fixtures/evidence-lock";
  return spawnSync(
    process.execPath,
    [
      "--import",
      `./${fixtures}/${preload}`,
      "--import",
      "tsx",
      `${fixtures}/writer.fixture.mjs`,
      root,
    ],
    { encoding: "utf-8" },
  );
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
    const killed = writeUnder("killed-at-lock.fixture.mjs", root);
    assert.equal(killed.signal, "SIGKILL", killed.stderr);
    assert.ok(existsSync(join(root, ".evidence-index.lock")), "the killed writer left its lock");
    await writeSomething(evidence);
    assert.ok(await evidence.referenceFor("assembly"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("WB-1: evidence is written on a file system without hard links", async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-1-lock-"));
  try {
    const evidence = store(root);
    await evidence.initialize();
    const writer = writeUnder("no-hard-links.fixture.mjs", root);
    assert.equal(writer.status, 0, writer.stderr);
    assert.ok(await store(root).referenceFor("assembly"));
    assert.ok(!existsSync(join(root, ".evidence-index.lock")), "the lock is released");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("WB-1: a writer whose own lock file was cleaned away while it was paused tries again", async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-1-lock-"));
  try {
    const evidence = store(root);
    await evidence.initialize();
    const writer = writeUnder("cleaned-away.fixture.mjs", root);
    assert.equal(writer.status, 0, writer.stderr);
    assert.ok(await store(root).referenceFor("assembly"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Two containers that share an evidence folder can both run the build as process 1.
for (const [holder, host] of [
  ["another host", "\nanother-container\n"],
  ["no host, as an older version writes it", "\n"],
])
  void test(`WB-1: a lock with this process's pid and ${holder} is respected`, async () => {
    const root = mkdtempSync(join(tmpdir(), "wb-1-lock-"));
    try {
      const evidence = store(root);
      await evidence.initialize();
      const lock = join(root, ".evidence-index.lock");
      writeFileSync(lock, `${process.pid}${host}`);
      await assert.rejects(writeSomething(evidence), /locked by another writer/);
      assert.ok(existsSync(lock), "the other writer keeps its lock");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

void test("WB-1: a file a killed writer left beside the lock is removed once it is old", async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-1-lock-"));
  try {
    const [old, fresh] = ["1.old", "2.fresh"].map((id) =>
      join(root, `.evidence-index.lock.${id}.tmp`),
    );
    for (const path of [old, fresh]) writeFileSync(path, "1\n");
    const minuteAgo = new Date(Date.now() - 60_000);
    utimesSync(old, minuteAgo, minuteAgo);
    await store(root).initialize();
    assert.ok(!existsSync(old), "the abandoned file is gone");
    assert.ok(existsSync(fresh), "a file a live writer may still need stays");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("WB-1: a lock of a killed run that had this process's pid on this host is broken", async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-1-lock-"));
  try {
    const evidence = store(root);
    await evidence.initialize();
    writeFileSync(join(root, ".evidence-index.lock"), `${process.pid}\n${hostname()}\n`);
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
