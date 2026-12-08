// L9_META: layer=test, role=logger_test_runner_stream, status=active, version=1.0.0
//
// Flake classification (environment): under `node --test`, each test file runs in a child whose
// stdout is the runner's serialized result stream. pino-pretty's worker thread wrote log lines to
// fd 1 directly, outside that stream; under load a line could split a serialized frame and the
// runner failed the whole file with "Unable to deserialize cloned data" (seen intermittently in
// make test-fast on tests/unit/c11-enforcement-lifecycle.test.ts). The race itself is not
// reproducible on demand, so this test pins the invariant that removes it: in a test-runner
// child the logger writes nothing to stdout, and its lines reach stderr.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import test from "node:test";
import { prettyDestination } from "../../src/core/logger.js";

const ROOT = resolve(import.meta.dirname, "..", "..");
const MARKER = "logger-stream-marker-7f3c";
const SCRIPT = `
  const { createModuleLogger } = await import("./src/core/logger.ts");
  createModuleLogger("stream-check").info("${MARKER}");
  await new Promise((r) => setTimeout(r, 300));
`;

function runLogger(env: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", SCRIPT], {
    cwd: ROOT,
    env: { ...process.env, NODE_ENV: "test", LOG_LEVEL: "info", ...env },
    encoding: "utf-8",
    timeout: 60_000,
  });
}

void test("under the test runner the logger writes nothing to stdout; its lines reach stderr", () => {
  const run = runLogger({ NODE_TEST_CONTEXT: "child-v8" });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!run.stdout.includes(MARKER), `log line on stdout: ${run.stdout}`);
  assert.ok(run.stderr.includes(MARKER), `log line missing from stderr: ${run.stderr}`);
});

void test("outside the test runner the logger keeps writing to stdout", () => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", SCRIPT],
    {
      cwd: ROOT,
      env: { ...env, NODE_ENV: "test", LOG_LEVEL: "info" },
      encoding: "utf-8",
      timeout: 60_000,
    },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.stdout.includes(MARKER), `log line missing from stdout: ${run.stdout}`);
});

void test("prettyDestination: stderr only when NODE_TEST_CONTEXT is set", () => {
  assert.equal(prettyDestination({ NODE_TEST_CONTEXT: "child-v8" }), 2);
  assert.equal(prettyDestination({}), 1);
});
