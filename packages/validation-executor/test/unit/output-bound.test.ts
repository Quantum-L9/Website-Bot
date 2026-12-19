/**
 * A command that prints more than the runner's capture bound is killed by
 * spawnSync (ENOBUFS, SIGTERM, no exit status). With Node's 1 MiB default the
 * local site-factory suite hit that bound on every nightly run, and because its
 * output contains the word "timeout" the kill was reported as a Timeout.
 */

import { ok, strictEqual } from "node:assert";
import { describe, test } from "node:test";
import { E2EEngine } from "../../src/core/E2EEngine.js";
import { EvidenceCollector } from "../../src/core/EvidenceCollector.js";
import { PreflightEngine } from "../../src/core/PreflightEngine.js";
import type { E2ETestResult, PreflightCheck } from "../../src/types/index.js";
import { executeAdapterCommand, executeCommandSecurely } from "../../src/utils/secureExecution.js";
import { createTestEnvironment, MockRepositoryAdapter } from "../setup.js";

type AdapterResult = Awaited<ReturnType<MockRepositoryAdapter["executeCommand"]>> & {
  terminationSignal?: string | null;
  timedOut?: boolean;
  outputLimitExceeded?: boolean;
};

class FixedResultAdapter extends MockRepositoryAdapter {
  constructor(private readonly fixed: AdapterResult) {
    super();
  }

  override async executeCommand(): Promise<AdapterResult> {
    return this.fixed;
  }
}

const THREE_MIB = `node -e "process.stdout.write('x'.repeat(3*1024*1024))"`;

describe("runner output bound", () => {
  test("a command printing more than 1 MiB and exiting 0 passes with its whole output", () => {
    const result = executeAdapterCommand(THREE_MIB, process.cwd(), 60_000);
    strictEqual(result.exitCode, 0);
    strictEqual(result.outputLimitExceeded, false);
    strictEqual(result.terminationSignal, null);
    strictEqual(result.stdout.length, 3 * 1024 * 1024);
  });

  test("a command past the bound is reported as an output-bound kill, not a timeout", () => {
    const result = executeCommandSecurely(THREE_MIB, {
      timeout: 60_000,
      allowShell: true,
      maxOutputBytes: 64 * 1024,
    });
    strictEqual(result.exitCode, null);
    strictEqual(result.outputLimitExceeded, true);
    strictEqual(result.timedOut, false);
  });
});

const OVERFLOW: AdapterResult = {
  exitCode: null,
  stdout: "LLM_PROVIDER_TIMEOUT_MS=1000\nok 1 - timeout handling",
  stderr: "spawnSync /usr/bin/sh ENOBUFS",
  duration: 218_207,
  terminationSignal: "SIGTERM",
  timedOut: false,
  outputLimitExceeded: true,
};

function pendingCheck(id: string): PreflightCheck {
  return {
    check_id: id,
    check_name: id,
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
  };
}

async function runPreflight(fixed: AdapterResult): Promise<PreflightCheck> {
  const env = await createTestEnvironment();
  try {
    const adapter = new FixedResultAdapter(fixed);
    const engine = new PreflightEngine(
      adapter,
      await EvidenceCollector.create(adapter, env.evidenceDir),
    );
    const [check] = await engine.executeAll([pendingCheck("site-test-local")]);
    return check;
  } finally {
    await env.cleanup();
  }
}

describe("classification of a kill the runner did not call a timeout", () => {
  test("preflight: an output-bound kill is a runner error whose cause names the bound", async () => {
    const check = await runPreflight(OVERFLOW);
    strictEqual(check.status, "Error");
    strictEqual(check.primary_failure_classification, "RunnerFailure");
    strictEqual(check.exit_code, null);
    ok(check.contributing_causes.some((cause) => cause.includes("capture bound")));
  });

  test("preflight: a signal kill is not a Timeout because its output says timeout", async () => {
    const check = await runPreflight({ ...OVERFLOW, outputLimitExceeded: false });
    strictEqual(check.status, "Failed");
    ok(check.primary_failure_classification !== "Timeout");
  });

  test("e2e: an output-bound kill is a runner error, not a Timeout", async () => {
    const env = await createTestEnvironment();
    try {
      const adapter = new FixedResultAdapter(OVERFLOW);
      const engine = new E2EEngine(
        adapter,
        await EvidenceCollector.create(adapter, env.evidenceDir),
      );
      const pending: E2ETestResult = {
        suite_id: "s",
        suite_name: "s",
        test_id: "t",
        test_name: "t",
        attempt: 1,
        command_or_invocation: "true",
        status: "Unknown",
        started_at: "",
        ended_at: "",
        duration: 0,
        assertion_or_error: null,
        exit_code_or_runner_result: null,
        primary_failure_classification: null,
        contributing_causes: [],
        root_cause_group: null,
        evidence_references: [],
      };
      const [result] = await engine.executeAll([pending]);
      strictEqual(result.status, "Error");
      strictEqual(result.primary_failure_classification, "RunnerFailure");
    } finally {
      await env.cleanup();
    }
  });
});
