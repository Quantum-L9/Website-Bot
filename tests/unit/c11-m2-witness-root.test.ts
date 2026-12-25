// L9_META: layer=test, role=c11_m2_witness_root, status=active, version=1.0.0
//
// WB-1 reactivation (Campaign 11, wb-c11-sce-gdr-02): `make repo-c11-m2` installs the pinned
// semantic compiler and then runs the M2 witness against it. Both lines must name one compiler
// root, outside the checkout: E11 (Website-Bot holds no compiler copy) scans the working tree, and
// make test-fast realizes sites in one. The witness line used to default to
// $(CURDIR)/.cache/l9-semantic-compiler-engine, inside the repository.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { parse } from "yaml";

const ROOT = join(import.meta.dirname, "..", "..");

function cleanEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.L9_SEMANTIC_COMPILER_ROOT;
  delete env.RUNNER_TEMP;
  delete env.TMPDIR;
  return { ...env, ...extra };
}

const TARGETS = ["repo-c11-m2", "repo-c11-m2-witness"] as const;

/** The line of a make target that runs the M2 cases, as make would run it under env. */
function witnessLine(env: NodeJS.ProcessEnv, target: string): string {
  const dry = spawnSync("make", ["--dry-run", "--no-print-directory", target], {
    cwd: ROOT,
    env,
    encoding: "utf8",
  });
  assert.equal(dry.status, 0, dry.stderr);
  const witness = dry.stdout.split("\n").find((line) => line.includes("C11_M2_REQUIRED=1"));
  assert.ok(witness, `no witness line in make ${target}: ${dry.stdout}`);
  return witness;
}

/** The root both targets' witness lines resolve to under env. */
function witnessRoot(env: NodeJS.ProcessEnv): string {
  const [all, one] = TARGETS.map((target) => resolvedRoot(witnessLine(env, target), env));
  assert.equal(one, all, "both targets run against one compiler root");
  return all as string;
}

function resolvedRoot(witness: string, env: NodeJS.ProcessEnv): string {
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

// `node --test` passes when a name pattern matches nothing, so a renamed case would turn either
// target into a green run of zero tests.
test("each M2 target's name pattern selects exactly the cases it is for", () => {
  const source = readFileSync(join(ROOT, "tests/e2e-replay/qap-replay.test.ts"), "utf8");
  const names = [...source.matchAll(/^void test\("(\(m2\) [^"]+)"/gm)].map(
    (match) => match[1] ?? "",
  );
  const selected = (target: string) => {
    const pattern = /--test-name-pattern='([^']+)'/.exec(witnessLine(cleanEnv({}), target))?.[1];
    assert.ok(pattern, `${target} names its cases`);
    return names
      .filter((name) => new RegExp(pattern).test(name))
      .map((name) => name.split(/[ :]/)[1]);
  };
  assert.deepEqual(selected("repo-c11-m2"), [
    "five-route",
    "reproducibility",
    "resume",
    "authoring",
  ]);
  assert.deepEqual(selected("repo-c11-m2-witness"), ["five-route"]);
});

test("ci.yml runs the witness on every pull request and all four cases on every other event", () => {
  const { on, jobs } = parse(readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8")) as {
    on: Record<string, unknown>;
    jobs: Record<string, { if?: string; needs?: unknown; steps: { if?: string; run?: string }[] }>;
  };
  assert.deepEqual(Object.keys(on), ["pull_request", "push", "schedule", "workflow_dispatch"]);
  assert.equal(jobs.m2?.if, undefined, "the job runs on every event");
  assert.equal(jobs.m2?.needs, undefined, "the job waits for no other");
  const runs = (jobs.m2?.steps ?? []).filter((step) => step.run?.startsWith("make "));
  assert.deepEqual(
    runs.map((step) => [step.run, step.if]),
    [
      ["make repo-c11-m2-witness", "github.event_name == 'pull_request'"],
      ["make repo-c11-m2", "github.event_name != 'pull_request'"],
    ],
  );
});
