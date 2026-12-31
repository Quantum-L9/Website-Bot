/**
 * A failed check is labelled from what the runner knows, not from a word in its output. The local
 * site-factory suite prints "timeout" and "ENOENT" in the names of passing tests, so one failing
 * test was reported as a Timeout and the report did not name it (run 52915299687).
 */

import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { describe, test } from "node:test";
import { EvidenceCollector } from "../../src/core/EvidenceCollector.js";
import { PreflightEngine } from "../../src/core/PreflightEngine.js";
import type { PreflightCheck } from "../../src/types/index.js";
import { executeCommandSecurely } from "../../src/utils/secureExecution.js";
import { createTestEnvironment, MockRepositoryAdapter } from "../setup.js";

type AdapterResult = Awaited<ReturnType<MockRepositoryAdapter["executeCommand"]>>;

class FixedResultAdapter extends MockRepositoryAdapter {
  constructor(private readonly fixed: AdapterResult) {
    super();
  }

  override async executeCommand(): Promise<AdapterResult> {
    return this.fixed;
  }
}

async function runCheck(result: AdapterResult): Promise<PreflightCheck> {
  const env = await createTestEnvironment();
  try {
    const adapter = new FixedResultAdapter(result);
    const engine = new PreflightEngine(
      adapter,
      await EvidenceCollector.create(adapter, env.evidenceDir),
    );
    const [check] = await engine.executeAll([
      {
        check_id: "site-test-local",
        check_name: "site-test-local",
        blocking: true,
        command: "true",
        working_directory: ".",
        status: "Unknown",
        exit_code: null,
        termination_signal: null,
        started_at: "",
        ended_at: "",
        duration: 0,
        primary_failure_classification: null,
        contributing_causes: [],
        root_cause_group: null,
        evidence_references: [],
      },
    ]);
    ok(check);
    return check;
  } finally {
    await env.cleanup();
  }
}

function exited(exitCode: number, stdout: string, stderr = ""): AdapterResult {
  return { exitCode, stdout, stderr, duration: 826_038, terminationSignal: null, timedOut: false };
}

/** The shape of the real failing log: node:test TAP, trimmed. */
const FAILING_SUITE = [
  "ok 110 - a timeout is not retried: no second request, even when one would succeed",
  "not ok 326 - a missing pinned input is typed (open finding) # TODO verifyPins throws a raw ENOENT",
  "not ok 327 - needs a sandbox # SKIP no docker",
  "# not ok 1 - tests/fixtures/site-test-watchdog/idle-forever.fixture.mjs",
  "not ok 445 - post-assembly-mutations: shape, classification and citations",
  "  ---",
  "  failureType: 'testCodeFailure'",
  "  ...",
  "# fail 1",
].join("\n");

describe("PreflightEngine failure label", () => {
  test("a failed command that prints the word timeout is not a Timeout", async () => {
    for (const word of ["timeout", "timed out"]) {
      const check = await runCheck(exited(1, `checked the ${word} handling\n2 problems`));
      strictEqual(check.status, "Failed", word);
      strictEqual(check.primary_failure_classification, "PreflightFailure", word);
      strictEqual(check.exit_code, 1);
    }
  });

  test("a command the runner stops for time is a Timeout, whatever it printed", async () => {
    const stopped = executeCommandSecurely("sleep 5", { timeout: 300 });
    strictEqual(stopped.timedOut, true);
    const check = await runCheck({ ...stopped, stdout: FAILING_SUITE });
    strictEqual(check.status, "Timeout");
    strictEqual(check.primary_failure_classification, "Timeout");
    strictEqual(check.exit_code, null);
  });

  test("exit code 124, timeout(1)'s own, is a Timeout without any text", async () => {
    const check = await runCheck(exited(124, ""));
    strictEqual(check.status, "Timeout");
    strictEqual(check.primary_failure_classification, "Timeout");
  });

  test("a failing test suite is a PreflightFailure, not the label of a word in its log", async () => {
    const check = await runCheck(exited(1, FAILING_SUITE));
    strictEqual(check.status, "Failed");
    strictEqual(check.primary_failure_classification, "PreflightFailure");
  });

  test("the report names the failing test, and no todo, skipped or quoted one", async () => {
    const check = await runCheck(exited(1, FAILING_SUITE));
    deepStrictEqual(check.contributing_causes, [
      "Non-zero exit code: 1",
      "Failing test: post-assembly-mutations: shape, classification and citations",
    ]);
  });

  test("a long list of failing tests is cut and counted", async () => {
    const lines = Array.from({ length: 12 }, (_, i) => `not ok ${i + 1} - case ${i + 1}`);
    const check = await runCheck(exited(1, lines.join("\n")));
    strictEqual(check.contributing_causes.length, 12);
    strictEqual(check.contributing_causes[1], "Failing test: case 1");
    strictEqual(check.contributing_causes.at(-1), "2 more failing tests");
  });

  test("a passing suite with an open todo names no failing test", async () => {
    const check = await runCheck(exited(0, "not ok 1 - open # TODO later\nok 2 - fine"));
    strictEqual(check.status, "Passed");
    deepStrictEqual(check.contributing_causes, []);
  });
});
