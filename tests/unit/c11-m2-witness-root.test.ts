// L9_META: layer=test, role=c11_m2_witness_root, status=active, version=1.0.0
//
// WB-1 reactivation (Campaign 11, wb-c11-sce-gdr-02): `make repo-c11-m2` installs the pinned
// semantic compiler and then runs the M2 witness against it. Both lines must name one compiler
// root, outside the checkout: E11 (Website-Bot holds no compiler copy) scans the working tree, and
// on push Gate 5 runs make test-fast in the same workspace. The witness line used to default to
// $(CURDIR)/.cache/l9-semantic-compiler-engine, inside the repository.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";

const ROOT = join(import.meta.dirname, "..", "..");

function cleanEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.L9_SEMANTIC_COMPILER_ROOT;
  delete env.RUNNER_TEMP;
  delete env.TMPDIR;
  return { ...env, ...extra };
}

/** The root the witness line of `make repo-c11-m2` resolves to under env. */
function witnessRoot(env: NodeJS.ProcessEnv): string {
  const dry = spawnSync("make", ["--dry-run", "--no-print-directory", "repo-c11-m2"], {
    cwd: ROOT,
    env,
    encoding: "utf8",
  });
  assert.equal(dry.status, 0, dry.stderr);
  const witness = dry.stdout.split("\n").find((line) => line.includes("C11_M2_REQUIRED=1"));
  assert.ok(witness, `no witness line in make repo-c11-m2: ${dry.stdout}`);
  const assignment = witness.split(" C11_M2_REQUIRED=1")[0];
  assert.match(assignment ?? "", /^L9_SEMANTIC_COMPILER_ROOT=/);
  const resolved = spawnSync(
    "bash",
    ["-c", `${assignment}; printf %s "$L9_SEMANTIC_COMPILER_ROOT"`],
    { env, encoding: "utf8" },
  );
  assert.equal(resolved.status, 0, resolved.stderr);
  return resolved.stdout;
}

test("E11: the M2 witness defaults to the runner temp directory, outside the repository", () => {
  const temp = mkdtempSync(join(tmpdir(), "wb-m2-root-"));
  try {
    const root = witnessRoot(cleanEnv({ RUNNER_TEMP: temp }));
    assert.equal(root, join(temp, "l9-semantic-compiler-engine"));
    assert.ok(relative(ROOT, root).startsWith(".."), `${root} lies inside ${ROOT}`);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("E11: without RUNNER_TEMP the M2 witness falls back to TMPDIR, then /tmp, never the checkout", () => {
  const temp = mkdtempSync(join(tmpdir(), "wb-m2-root-"));
  try {
    assert.equal(
      witnessRoot(cleanEnv({ TMPDIR: temp })),
      join(temp, "l9-semantic-compiler-engine"),
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  assert.equal(witnessRoot(cleanEnv({})), "/tmp/l9-semantic-compiler-engine");
});

test("an explicit L9_SEMANTIC_COMPILER_ROOT is used as given", () => {
  assert.equal(
    witnessRoot(cleanEnv({ L9_SEMANTIC_COMPILER_ROOT: "/opt/compiler-root" })),
    "/opt/compiler-root",
  );
});
