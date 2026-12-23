// L9_META: layer=test, role=logger_test_runner_stderr_contract, status=active, version=1.0.0
//
// Campaign 11 M5-LOG (DECISIONS.yaml D-23, Logger): under the node test runner
// src/core/logger.ts writes its output to stderr (fd 2), never stdout (fd 1).
//
// Root-cause witness. Under default process isolation each test file runs in a
// child whose fd 1 carries the runner's protocol stream (v8-serialized frames
// the parent decodes). The pino-pretty transport runs in a worker thread and
// writes straight to its destination fd, outside the runner's capture of
// process.stdout. With destination fd 1 its bytes interleave with protocol
// frames; when a write lands inside a frame the parent fails with "Unable to
// deserialize cloned data". That interleave is timing-dependent and cannot be
// forced deterministically, so this file asserts the destination the defect
// depends on, observed through a real `node --test` run:
// - default isolation: the runner reports bytes the child wrote to fd 1 as
//   `test:stdout` events and bytes written to fd 2 as `test:stderr` events
//   (both end up as `#` lines in a TAP report, so the report text alone cannot
//   tell them apart). The logger's output must arrive only as `test:stderr`.
// - --test-isolation=none: no child; the logger shares the runner's process, so
//   its output must be on the process's stderr and absent from its stdout.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as logger from "../../src/core/logger.js";

// Namespace import so the runner witnesses still run against a logger that
// predates loggerOptions (the reproduction on main).
const loggerOptions = (...args: Parameters<typeof logger.loggerOptions>) =>
  logger.loggerOptions(...args);

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const loggerUrl = pathToFileURL(join(repoRoot, "src", "core", "logger.ts")).href;

// Reporter for the inner run: one JSON line per fd event the runner observed.
const FD_EVENT_REPORTER = `export default async function* fdEvents(source) {
  for await (const event of source) {
    if (event.type === "test:stdout" || event.type === "test:stderr") {
      yield JSON.stringify({ type: event.type, message: event.data.message }) + "\\n";
    } else if (event.type === "test:fail") {
      yield JSON.stringify({ type: event.type, name: event.data.name }) + "\\n";
    }
  }
}
`;

// Node 22 spells the isolation flag --experimental-test-isolation; Node 23+
// spells it --test-isolation. Process isolation is the default either way.
function isolationArgs(isolation: "process" | "none"): string[] {
  if (isolation === "process") return [];
  const major = Number(process.versions.node.split(".")[0]);
  return [major >= 23 ? "--test-isolation=none" : "--experimental-test-isolation=none"];
}

function runInnerTestRun(marker: string, isolation: "process" | "none") {
  const dir = mkdtempSync(join(tmpdir(), "m5-logger-runner-"));
  try {
    const fixture = join(dir, "emits-log.test.ts");
    writeFileSync(
      fixture,
      [
        'import test from "node:test";',
        `import { createModuleLogger } from ${JSON.stringify(loggerUrl)};`,
        'test("logs through the module logger", () => {',
        `  createModuleLogger("m5-logger-witness").info(${JSON.stringify(marker)});`,
        "});",
        "",
      ].join("\n"),
    );
    const reporter = join(dir, "fd-events-reporter.mjs");
    writeFileSync(reporter, FD_EVENT_REPORTER);
    const env: NodeJS.ProcessEnv = { ...process.env, LOG_LEVEL: "info" };
    // The outer runner marks this process as its child; the inner run must be a
    // top-level runner of its own, exactly like `make test-fast`.
    delete env.NODE_TEST_CONTEXT;
    delete env.NODE_ENV;
    // Nor may it inherit a reporter the outer run was given through NODE_OPTIONS: node refuses
    // two reporters without a destination for each.
    env.NODE_OPTIONS = (env.NODE_OPTIONS ?? "")
      .split(/\s+/)
      .filter((option) => !option.startsWith("--test-reporter"))
      .join(" ");
    const reporterArgs =
      isolation === "process"
        ? [`--test-reporter=${pathToFileURL(reporter).href}`]
        : ["--test-reporter=tap"];
    return spawnSync(
      process.execPath,
      ["--import", "tsx", "--test", ...isolationArgs(isolation), ...reporterArgs, fixture],
      { cwd: repoRoot, env, encoding: "utf8", timeout: 120_000 },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function assertRan(result: ReturnType<typeof spawnSync>) {
  assert.equal(result.error, undefined, `inner test run did not start: ${String(result.error)}`);
  assert.equal(
    result.status,
    0,
    `inner test run failed (status ${result.status})\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
}

test("under the node test runner the logger never writes to the child's fd 1", () => {
  const marker = `m5-logger-marker-${process.pid}-${Date.now()}`;
  const result = runInnerTestRun(marker, "process");
  assertRan(result);
  const events = String(result.stdout)
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as { type: string; message?: string });
  const onStdout = events.filter((e) => e.type === "test:stdout").map((e) => e.message ?? "");
  const onStderr = events.filter((e) => e.type === "test:stderr").map((e) => e.message ?? "");
  assert.deepEqual(
    onStdout.filter((m) => m.includes(marker) || m.includes("m5-logger-witness")),
    [],
    `logger output reached the test child's stdout (fd 1):\n${onStdout.join("")}`,
  );
  assert.ok(
    onStderr.some((m) => m.includes(marker)),
    `logger output did not reach the test child's stderr (fd 2):\n${String(result.stdout)}\n${String(result.stderr)}`,
  );
});

test("in-process test runner: logger output on stderr, none on stdout", () => {
  const marker = `m5-logger-marker-inproc-${process.pid}-${Date.now()}`;
  const result = runInnerTestRun(marker, "none");
  assertRan(result);
  assert.ok(
    !String(result.stdout).includes(marker) && !String(result.stdout).includes("m5-logger-witness"),
    `logger output reached stdout under the in-process test runner:\n${result.stdout}`,
  );
  assert.ok(
    String(result.stderr).includes(marker),
    `logger output did not reach stderr under the in-process test runner:\n${result.stderr}`,
  );
});

test("under the node test runner the pretty transport is bound to fd 2", () => {
  const options = loggerOptions({ NODE_TEST_CONTEXT: "child-v8", LOG_LEVEL: "info" }, []);
  assert.deepEqual(options, {
    level: "info",
    transport: { target: "pino-pretty", options: { colorize: true, destination: 2 } },
  });
  const inProcess = loggerOptions({}, ["--test", "--test-isolation=none"]);
  assert.deepEqual(inProcess.transport, {
    target: "pino-pretty",
    options: { colorize: true, destination: 2 },
  });
});

test("with NODE_ENV=production the logger configuration is unchanged", () => {
  assert.deepEqual(loggerOptions({ NODE_ENV: "production" }, []), {
    level: "info",
    transport: undefined,
  });
  assert.deepEqual(loggerOptions({ NODE_ENV: "production", LOG_LEVEL: "warn" }, []), {
    level: "warn",
    transport: undefined,
  });
  // Production stays production even when a test runner marker is present.
  assert.deepEqual(
    loggerOptions({ NODE_ENV: "production", NODE_TEST_CONTEXT: "child-v8" }, ["--test"]),
    { level: "info", transport: undefined },
  );
});

test("outside production and outside the test runner the transport is unchanged", () => {
  assert.deepEqual(loggerOptions({}, []), {
    level: "info",
    transport: { target: "pino-pretty", options: { colorize: true } },
  });
});
