// L9_META: layer=test, role=seo_bot_evicted_before_read, status=active, version=1.0.0
//
// Issue #387 AUD2-D4: after SEO-Bot restarts, the resume's first "before"
// read of the run's provider attempts answers 404 (SEO-Bot's run-evidence
// store is in-process). That read was recorded as unresolved, so the leg was
// admitted with a warning and the report said "CAP NOT FULLY ENFORCED" for a
// build whose every SEO-Bot request had been read. A 404 is now an eviction,
// not unknown spend, only when nothing sent to SEO-Bot is unread: no unknown
// pass and no leg cut off before its after-read. Every other case still warns.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type {
  SeoBotProviderAttemptReceipt,
  SeoBotProviderAttemptsRead,
} from "../../src/intelligence/SeoBuildIntelligencePort.js";
import {
  BUILD_ECONOMICS_FILE,
  type BuildEconomics,
  formatEconomicsLine,
} from "../../src/pipeline/evidence/BuildEconomics.js";
import { specDigest } from "../../src/pipeline/ResumeTarget.js";
import { readBuildEconomics, SpendLedger } from "../../src/pipeline/SpendLedger.js";

process.env.L9_MEMORY_MODE ??= "disabled";

const CLIENT = "d4-client";
const SPEC = specDigest({ spec: "d4" });
let sequence = 0;

function receipt(id: string, cost: number): SeoBotProviderAttemptReceipt {
  return {
    attempt_id: id,
    operation: "structured_content",
    purpose: "[build-intelligence] structured_content",
    batch: null,
    attempt: "initial",
    transport_retry: 0,
    provider: "deepseek",
    model: "deepseek-v4-flash",
    policy: "json",
    temperature: 0,
    max_tokens: 4000,
    dispatched: true,
    duration_ms: 1000,
    finish_reason: "stop",
    prompt_tokens: 1000,
    completion_tokens: 500,
    reasoning_tokens: 0,
    cost_usd: cost,
    pricing_basis: "deepseek-peak-table",
    outcome: "OK",
  };
}

const measured =
  (build: string, attempts: SeoBotProviderAttemptReceipt[]) =>
  async (): Promise<SeoBotProviderAttemptsRead> => ({
    status: "ok",
    document: {
      schema: "l9.seo-bot-provider-attempts/v1",
      run_id: "seo-run:d4",
      client_id: CLIENT,
      build_id: build,
      produced_at: "2026-12-01T00:00:00.000Z",
      attempt_count: attempts.length,
      attempts,
      spend_usd: attempts.reduce((sum, entry) => sum + (entry.cost_usd ?? 0), 0),
      unpriced_attempt_count: 0,
      leg_failures: [],
    } as never,
  });

const unavailable = (status: number) => async (): Promise<SeoBotProviderAttemptsRead> => ({
  status: "unavailable",
  http_status: status,
  reason: `SEO-Bot provider-attempts answered ${status}`,
});

function ledger(root: string, build: string, resume: boolean): SpendLedger {
  const opened = SpendLedger.open({
    buildId: build,
    clientId: CLIENT,
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    specPath: "spec.yaml",
    specDigest: SPEC,
    rootDir: root,
    resume,
  });
  opened.beginRun(resume);
  opened.beginStage("redesign-content-authority");
  return opened;
}

/** Pass 1: one leg, admitted and read after; the run then stops (failed or killed). */
async function firstPass(
  root: string,
  build: string,
  end: "failed" | "killed_before_after_read" | "after_read_unresolved",
): Promise<void> {
  const pass = ledger(root, build, false);
  await pass.beforeSeoBotLeg("seo_content_blueprint", measured(build, []));
  if (end === "killed_before_after_read") return;
  await pass.afterSeoBotLeg(
    "seo_content_blueprint",
    end === "after_read_unresolved" ? unavailable(503) : measured(build, [receipt("a-1", 0.01)]),
  );
  pass.finishRun("failed");
}

/** Pass 2: the resume, whose before-read answers `before`. */
async function resume(
  root: string,
  build: string,
  before: () => Promise<SeoBotProviderAttemptsRead>,
): Promise<BuildEconomics> {
  const pass = ledger(root, build, true);
  await pass.beforeSeoBotLeg("structured_content", before);
  // SEO-Bot restarted: its run ledger now holds only this pass's attempt.
  await pass.afterSeoBotLeg("structured_content", measured(build, [receipt("a-2", 0.02)]));
  pass.finishRun("success");
  return readBuildEconomics(root) as BuildEconomics;
}

function workspace(): { root: string; build: string } {
  sequence += 1;
  return {
    root: mkdtempSync(join(tmpdir(), "d4-")),
    build: `d4-build-${process.pid}-${sequence}`,
  };
}

void test("a 404 before-read after a fully read pass is an eviction: no warning, cap fully enforced", async () => {
  const { root, build } = workspace();
  try {
    await firstPass(root, build, "failed");
    const record = await resume(root, build, unavailable(404));
    const before = record.seo_bot?.reads.find((read) => read.phase === "before");
    assert.equal(before?.status, "unresolved", "the read is kept as it happened");
    assert.equal(before?.http_status, 404);
    assert.equal(before?.evicted, true);
    assert.deepEqual(record.seo_bot?.admission_warnings, []);
    assert.equal(record.seo_bot?.pending_leg, null);
    assert.equal(record.combined?.cap_enforcement, "full");
    assert.equal(record.combined?.complete, true);
    assert.doesNotMatch(formatEconomicsLine(record), /CAP NOT FULLY ENFORCED/);
    assert.equal(
      record.combined?.passes.map((pass) => pass.seo_bot_status).join(","),
      "measured,measured",
    );
    assert.equal(record.seo_bot?.attempts.length, 2, "both passes' spend is measured");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("a leg cut off before its after-read keeps the warning: its spend may be missing", async () => {
  const { root, build } = workspace();
  try {
    await firstPass(root, build, "killed_before_after_read");
    const record = await resume(root, build, unavailable(404));
    const before = record.seo_bot?.reads.find((read) => read.phase === "before");
    assert.equal(before?.evicted, undefined);
    assert.equal(record.seo_bot?.admission_warnings?.length, 1);
    assert.equal(record.combined?.cap_enforcement, "partial");
    assert.match(formatEconomicsLine(record), /CAP NOT FULLY ENFORCED: 1 SEO-Bot leg/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("an earlier unresolved pass keeps the warning", async () => {
  const { root, build } = workspace();
  try {
    await firstPass(root, build, "after_read_unresolved");
    const record = await resume(root, build, unavailable(404));
    assert.equal(record.seo_bot?.reads.find((read) => read.phase === "before")?.evicted, undefined);
    assert.equal(record.combined?.cap_enforcement, "partial");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("an outage (503) is not an eviction, even after a fully read pass", async () => {
  const { root, build } = workspace();
  try {
    await firstPass(root, build, "failed");
    const record = await resume(root, build, unavailable(503));
    assert.equal(record.seo_bot?.reads.find((read) => read.phase === "before")?.evicted, undefined);
    assert.equal(record.combined?.cap_enforcement, "partial");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("a record from before pending_leg existed is never treated as fully read", async () => {
  const { root, build } = workspace();
  try {
    await firstPass(root, build, "failed");
    const path = join(root, BUILD_ECONOMICS_FILE);
    const stored = JSON.parse(readFileSync(path, "utf-8")) as BuildEconomics;
    delete stored.seo_bot?.pending_leg;
    writeFileSync(path, `${JSON.stringify(stored, null, 2)}\n`);
    const record = await resume(root, build, unavailable(404));
    assert.equal(record.seo_bot?.reads.find((read) => read.phase === "before")?.evicted, undefined);
    assert.equal(record.combined?.cap_enforcement, "partial");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
