// L9_META: layer=test, role=visual_judge_failure_modes, status=active, version=1.0.0
//
// Campaign 9 VQA-2: every way the stages after site-quality-check
// (pre-deploy-visual-qa, release-receipt, redesign-integrity-receipt,
// terminal-convergence) can fail or silently degrade on a real run, driven
// through the real stage and the real verifier with a fake browser and fake
// evaluator replies shaped like the build adapter's (src/services/llm.ts).
// Required: the judge stays advisory (never fails the build on a verdict);
// every evaluation ends with a verdict and reason or an explicit recorded
// inconclusive with its cause; config faults still fail loudly; and the
// receipt and terminal stages cannot fail because a judge was inconclusive.
// (The integrity receipt's advisory rule is covered in
// tests/unit/redesign-integrity-receipt.test.ts, "ADR-0021: advisory ...".)

import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { assertJudgeReport, type JudgeReportV1 } from "@quantum-l9/bot-interop";
import { type BuildContext, clientAssetRoot } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  deriveCombinedEconomics,
  type SeoBotAttempt,
} from "../../src/pipeline/evidence/BuildEconomics.js";
import { TerminalConvergenceStage } from "../../src/pipeline/FactoryExecutionPlan.js";
import { PreDeployVisualQAStage } from "../../src/stages/PreDeployVisualQAStage.js";
import { ReleaseReceiptStage } from "../../src/stages/ReleaseReceiptStage.js";
import { loadVerifier, settle, VISUAL_QA_VIEWPORTS } from "../../src/stages/VisualQAStage.js";
import { judgeEnforcement } from "../../src/validation/judge-enforcement.js";
import { critiquePath } from "../../src/validation/judge-report.js";
import {
  cleanupContext,
  fixtureAssemblyManifest,
  fixtureContext,
  persistFixtureBuildProof,
} from "../helpers/siteFactoryFixture.js";

process.env.L9_MEMORY_MODE ??= "disabled";

const PASS = JSON.stringify({ verdict: "pass", defects: [], summary: "Layout is clean." });
const CRITICAL = JSON.stringify({
  verdict: "fail",
  defects: [{ severity: "critical", description: "Hero text overflows its container." }],
  summary: "Critical overflow.",
});
const ADVISORY = { DEEPSEEK_API_KEY: "test-key" } as NodeJS.ProcessEnv;
const BLOCKING = { ...ADVISORY, WEBSITE_BOT_JUDGE_ENFORCEMENT: "blocking" } as NodeJS.ProcessEnv;

type Reply = (call: number) => Promise<string>;

interface ReportEvaluation {
  verdict: string;
  reason?: { code: string; detail: string };
}
interface VerifierReport {
  status: string;
  reasons: string[];
  evaluations: ReportEvaluation[];
  evaluation_reasons: Record<string, number>;
}

/** A context with persisted build evidence whose adapter answers `reply` per call. */
async function localContext(reply: Reply) {
  const ctx = fixtureContext();
  const assembly = fixtureAssemblyManifest(ctx);
  await ctx.evidenceStore.writeAssembly(assembly);
  await persistFixtureBuildProof(ctx, assembly.sourceDigest);
  const calls: string[] = [];
  ctx.llm = {
    ...ctx.llm,
    validateLayout: async (shots: string[]) => {
      calls.push(shots[0] ?? "");
      return reply(calls.length);
    },
  } as BuildContext["llm"];
  return { ctx, calls };
}

/** The real verifier with a fake browser; `screenshot` can fail a capture. */
function verifierWith(screenshot?: (path: string, viewport: string) => void) {
  return async () => {
    const real = await loadVerifier();
    return {
      ...real,
      defaultDeps: () => ({
        env: { DEEPSEEK_API_KEY: "test-key" },
        fetch: async () => ({ ok: true, status: 200 }),
        async launchBrowser() {
          return {
            version: "fake-chromium",
            async open(viewport: { name: string }) {
              return {
                goto: async (url: string) => ({ status: 200, url }),
                screenshot: async (path: string) =>
                  screenshot ? screenshot(path, viewport.name) : writeFileSync(path, `png:${path}`),
                close: async () => {},
              };
            },
            close: async () => {},
          };
        },
        now: () => new Date("2026-12-01T00:00:00.000Z"),
      }),
    };
  };
}

const stage = (env = ADVISORY, screenshot?: (path: string, viewport: string) => void) =>
  new PreDeployVisualQAStage(verifierWith(screenshot), env, () => "vqa-2");

function cleanup(ctx: BuildContext): void {
  rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
  cleanupContext(ctx);
}

function critique(ctx: BuildContext): JudgeReportV1 {
  const value: unknown = JSON.parse(
    readFileSync(critiquePath(clientAssetRoot(ctx), "visual_qa"), "utf-8"),
  );
  assertJudgeReport(value);
  return value;
}

function verifierReport(ctx: BuildContext): VerifierReport {
  return JSON.parse(
    readFileSync(
      resolve(clientAssetRoot(ctx), "visual-qa", "pre-deploy-vqa-2", "report.json"),
      "utf-8",
    ),
  ) as VerifierReport;
}

const PAIRS = 3 * VISUAL_QA_VIEWPORTS.length;

/** Adapter-shaped failures (src/services/llm.ts dispatch). */
const adapterError = {
  truncated: () =>
    new BuildError(
      "LLM_CALL_FAILED",
      "DeepSeek response for visual-qa rejected: finish_reason=length",
      false,
      { finish_reason: "length", output_tokens: 4000, max_tokens: 4000 },
    ),
  empty: () =>
    new BuildError("LLM_CALL_FAILED", "DeepSeek response for visual-qa rejected: empty content"),
  timeout: () =>
    new BuildError(
      "LLM_CALL_FAILED",
      "LLM provider unavailable for visual-qa: DeepSeek request failed (TimeoutError)",
    ),
  http: (status: number, message: string) =>
    new BuildError(
      "LLM_CALL_FAILED",
      `LLM provider unavailable for visual-qa: DeepSeek HTTP ${status}: ${message}`,
    ),
};

/**
 * Advisory runs where every evaluation fails the same way: the stage
 * completes, the critique is written and valid, and every trial carries its
 * exact cause.
 */
const SAME_FAILURE: Array<[string, Reply, string, string, RegExp]> = [
  [
    "a truncated reply",
    () => Promise.reject(adapterError.truncated()),
    "inconclusive",
    "TRUNCATED",
    /cut off after 4000 output tokens \(cap 4000\)/,
  ],
  [
    "a non-JSON reply",
    async () => "The layout looks great overall.",
    "inconclusive",
    "NOT_JSON",
    /is not JSON/,
  ],
  [
    "an empty reply",
    () => Promise.reject(adapterError.empty()),
    "inconclusive",
    "EMPTY_REPLY",
    /returned no text/,
  ],
  [
    "a provider timeout",
    () => Promise.reject(adapterError.timeout()),
    "error",
    "PROVIDER_TIMEOUT",
    /TimeoutError/,
  ],
  [
    "a provider 429",
    () => Promise.reject(adapterError.http(429, "rate limited")),
    "error",
    "PROVIDER_HTTP",
    /DeepSeek HTTP 429: rate limited/,
  ],
  [
    "a provider 503",
    () => Promise.reject(adapterError.http(503, "overloaded")),
    "error",
    "PROVIDER_HTTP",
    /DeepSeek HTTP 503/,
  ],
  [
    "a provider 400 for an oversized screenshot",
    () => Promise.reject(adapterError.http(400, "image too large")),
    "error",
    "PROVIDER_HTTP",
    /DeepSeek HTTP 400: image too large/,
  ],
];

for (const [label, reply, verdict, code, detail] of SAME_FAILURE)
  void test(`advisory: ${label} ends every evaluation with its recorded cause and the run continues`, async () => {
    const { ctx, calls } = await localContext(reply);
    try {
      await stage().run(ctx);
      assert.equal(calls.length, PAIRS, "one call per screenshot, no retry");
      const report = verifierReport(ctx);
      for (const evaluation of report.evaluations) {
        assert.equal(evaluation.verdict, verdict);
        assert.equal(evaluation.reason?.code, code);
        assert.match(String(evaluation.reason?.detail), detail);
      }
      assert.deepEqual(report.evaluation_reasons, { [code]: PAIRS });
      assert.ok(
        report.reasons.includes(
          verdict === "error" ? "EVALUATION_FAILED" : "EVALUATION_INCONCLUSIVE",
        ),
      );
      const written = critique(ctx);
      assert.equal(written.verdict.overall, "inconclusive");
      const reasons = written.not_assessed.map((item) => item.reason);
      assert.equal(reasons.filter((reason) => reason.includes(`${code}:`)).length, PAIRS);
      assert.equal(ctx.visualQaPassed, false);
    } finally {
      cleanup(ctx);
    }
  });

void test("advisory: a partial set of evaluations names each missing screenshot's cause", async () => {
  const { ctx } = await localContext(async () => PASS);
  try {
    // The iphone_14 screenshots never reach the disk.
    await stage(ADVISORY, (path, viewport) => {
      if (viewport !== "iphone_14") writeFileSync(path, `png:${path}`);
    }).run(ctx);
    const report = verifierReport(ctx);
    assert.ok(report.reasons.includes("CAPTURE_FAILED"));
    assert.ok(report.reasons.includes("INCOMPLETE_COVERAGE"));
    const written = critique(ctx);
    const missing = written.not_assessed.filter((item) => item.what.includes("iphone_14"));
    assert.equal(missing.length, 3);
    for (const item of missing) assert.match(item.reason, /capture .*: ENOENT/);
    assert.equal(written.verdict.overall, "inconclusive");
  } finally {
    cleanup(ctx);
  }
});

void test("advisory: an empty screenshot file is recorded with its cause", async () => {
  const { ctx } = await localContext(async () => PASS);
  try {
    await stage(ADVISORY, (path) => writeFileSync(path, "")).run(ctx);
    const reasons = critique(ctx).not_assessed.map((item) => item.reason);
    assert.ok(reasons.some((reason) => /the screenshot file is empty \(0 bytes\)/.test(reason)));
  } finally {
    cleanup(ctx);
  }
});

void test("a reply with more than 8 defects is judged, not discarded", async () => {
  const many = JSON.stringify({
    verdict: "pass",
    defects: Array.from({ length: 12 }, (_, index) => ({
      severity: "minor",
      description: `Spacing detail ${index + 1}`,
    })),
    summary: "Only polish.",
  });
  const { ctx } = await localContext(async () => many);
  try {
    await stage().run(ctx);
    assert.ok(verifierReport(ctx).evaluations.every((evaluation) => evaluation.verdict === "ok"));
    assert.equal(ctx.visualQaPassed, true);
    assert.equal(ctx.qualityEvidence.visualQa, "passed");
  } finally {
    cleanup(ctx);
  }
});

void test("advisory: a reply whose own fields are malformed cannot make the critique invalid", async () => {
  const hostile = JSON.stringify({
    verdict: "fail",
    defects: [
      { severity: "major", description: "Repeated sentence.", criterion: "", confidence: "high" },
      {
        severity: "minor",
        description: " ",
        why: "  ",
        observed: " ",
        criterion: 7,
        section: { a: 1 },
        quoted_text: 42,
      },
      "not a defect",
    ],
    passes: [{ criterion: "", observed: "fine" }, { observed: 5 }],
    summary: { nested: true },
  });
  const { ctx } = await localContext(async () => hostile);
  try {
    await stage().run(ctx);
    const written = critique(ctx);
    assert.equal(written.verdict.overall, "fail");
    assert.ok(written.findings.every((finding) => finding.criterion.length > 0));
    assert.equal(ctx.qualityEvidence.visualQa, "failed");
  } finally {
    cleanup(ctx);
  }
});

void test("the budget cap reached mid-stage stops the build, after recording the evaluations already made", async () => {
  const { ctx, calls } = await localContext(async (call) => {
    if (call <= 2) return PASS;
    throw new BuildError(
      "BUDGET_EXCEEDED",
      "Build budget exceeded at pre-deploy-visual-qa: class llm",
    );
  });
  try {
    await assert.rejects(
      stage().run(ctx),
      (error: unknown) => error instanceof BuildError && error.code === "BUDGET_EXCEEDED",
    );
    assert.equal(calls.length, PAIRS, "each screenshot's call was refused, none retried");
    const report = verifierReport(ctx);
    assert.equal(report.evaluations.filter((e) => e.verdict === "ok").length, 2);
    assert.equal(report.evaluation_reasons.BUDGET_REFUSED, PAIRS - 2);
    const written = critique(ctx);
    assert.match(written.verdict.aggregation.description, /./);
    assert.equal(
      written.passes.filter((p) => p.criterion === "no_critical_or_major_defect").length,
      2,
    );
    assert.match(written.disposition?.change_note ?? "", /^run_stopped/);
  } finally {
    cleanup(ctx);
  }
});

void test("resume after a failed visual QA attempt judges the candidate again and replaces the critique", async () => {
  let replies = CRITICAL;
  const { ctx } = await localContext(async () => replies);
  try {
    await assert.rejects(
      stage(BLOCKING).run(ctx),
      (error: unknown) => error instanceof BuildError && error.code === "VISUAL_QA_FAILED",
    );
    assert.equal(critique(ctx).verdict.overall, "fail");
    replies = PASS;
    await stage(BLOCKING).run(ctx);
    assert.equal(critique(ctx).verdict.overall, "pass");
    assert.equal(ctx.visualQaPassed, true);
    assert.equal(ctx.qualityEvidence.visualQa, "passed");
  } finally {
    cleanup(ctx);
  }
});

void test("config faults still fail loudly: a verifier that cannot load stops the stage", async () => {
  const { ctx } = await localContext(async () => PASS);
  try {
    const broken = new PreDeployVisualQAStage(
      async () => {
        throw new Error("Cannot find module 'scripts/verify-visual-qa.mjs'");
      },
      ADVISORY,
      () => "vqa-2",
    );
    await assert.rejects(broken.run(ctx), /Cannot find module/);
  } finally {
    cleanup(ctx);
  }
});

void test("an inconclusive advisory judge cannot fail the release receipt or terminal convergence", async () => {
  const { ctx } = await localContext(() => Promise.reject(adapterError.truncated()));
  try {
    await stage().run(ctx);
    assert.equal(critique(ctx).verdict.overall, "inconclusive");
    await new ReleaseReceiptStage(() => new Date("2026-12-01T00:00:00.000Z")).run(ctx);
    assert.ok(ctx.releaseReceipt, "the release receipt was written");
    assert.equal(ctx.releaseReceipt?.qa.visual_qa, "failed");
    ctx.stageResults.set("pre-deploy-visual-qa", { ok: true });
    ctx.stageResults.set("release-receipt", { ok: true });
    await new TerminalConvergenceStage(
      "local-proof",
      ["pre-deploy-visual-qa", "release-receipt"],
      ["assembly", "build", "release"],
    ).run(ctx);
  } finally {
    cleanup(ctx);
  }
});

void test("the cost report counts SEO-Bot's content repairs, not only its schema repairs", () => {
  const attempt = (
    id: string,
    operation: string,
    purpose: string,
    extra: Partial<SeoBotAttempt> = {},
  ): SeoBotAttempt => ({
    attempt_id: id,
    seo_run_id: "seo-run:x",
    pass: 1,
    observed_after: "structured_content",
    operation,
    purpose: `[build-intelligence] ${purpose}`,
    provider: "deepseek",
    model: "deepseek-v4-pro",
    attempt: "initial",
    transport_retry: 0,
    dispatched: true,
    outcome: "OK",
    prompt_tokens: 10,
    completion_tokens: 10,
    reasoning_tokens: 0,
    cost_usd: 0.01,
    pricing_basis: "deepseek-peak-per-mtok",
    ...extra,
  });
  const generation = "STRUCTURED_CONTENT_GENERATION";
  const combined = deriveCombinedEconomics({
    cap_usd: 10,
    charges: [],
    runs: [],
    seo_bot: {
      source: "seo_bot",
      evidence_schema: "l9.seo-bot-provider-attempts/v1",
      recorded_from_pass: 1,
      reads: [],
      leg_failures: [],
      attempts: [
        attempt("b1", "SEO_CONTENT_BLUEPRINT", "seo-content-blueprint:batch-1:b"),
        attempt("b2", "SEO_CONTENT_BLUEPRINT", "seo-content-blueprint:batch-1:b", {
          attempt: "repair",
        }),
        // /crm-transformation: a draft and its one bounded content repair (c9-live-7).
        attempt("g1", generation, "structured-content:/crm-transformation"),
        attempt("g2", generation, "structured-content:/crm-transformation"),
        // /: a draft whose first dispatch was retried after a transport error: not a repair.
        attempt("g3", generation, "structured-content:/", { outcome: "TRANSPORT_ERROR" }),
        attempt("g4", generation, "structured-content:/", { transport_retry: 1 }),
        // A refusal before dispatch is not a generation.
        attempt("g5", generation, "structured-content:/contact", {
          dispatched: false,
          cost_usd: 0,
        }),
        attempt("g6", generation, "structured-content:/contact"),
      ],
    },
  });
  assert.equal(combined.seo_bot.schema_repairs, 1);
  assert.equal(combined.seo_bot.content_regenerations, 1);
  assert.equal(combined.seo_bot.repairs, 2);
});

void test("AUD2-F10: a critique that cannot be written is recorded as inconclusive; advisory stays advisory", async () => {
  const { ctx } = await localContext(async () => PASS);
  try {
    const run = {
      runId: "vqa-2-f10",
      url: "http://127.0.0.1:1",
      pages: ["/"],
      viewports: ["desktop_1920"],
      reportPath: resolve(clientAssetRoot(ctx), "visual-qa", "vqa-2-f10", "report.json"),
      exitedZero: true,
    };
    // A screenshot digest that is not a sha256 cannot pass the shared report's validation.
    const report = {
      schema: "website-bot.visual-qa-report/v1",
      status: "PASS",
      reasons: [],
      captures: [
        {
          page: "/",
          viewport: "desktop_1920",
          status: "captured",
          screenshot: { path: "/tmp/shot.png", sha256: "not-a-digest" },
        },
      ],
      evaluations: [{ page: "/", viewport: "desktop_1920", verdict: "ok", analysis: PASS }],
      errors: [],
    };
    settle(
      ctx,
      { report, run, problems: [], critical: false, major: false },
      judgeEnforcement(ADVISORY),
      { label: "local build" },
    );
    const written = critique(ctx);
    // The critique is written as inconclusive with no trial; the shared report
    // derives "not_run" for a report with no trial (toJudgeReport), with the cause.
    assert.equal(written.verdict.overall, "not_run");
    assert.match(
      written.not_assessed.map((item) => item.reason).join("\n"),
      /the visual QA critique could not be written: JUDGE_REPORT_INVALID/,
    );
    assert.equal(ctx.visualQaPassed, false, "an unwritable critique never counts as a pass");
    assert.equal(ctx.qualityEvidence.visualQa, "failed");
    // Under blocking enforcement the same outcome stops the run, with its cause.
    assert.throws(
      () =>
        settle(
          ctx,
          { report, run, problems: [], critical: false, major: false },
          judgeEnforcement(BLOCKING),
          { label: "local build" },
        ),
      (error: unknown) =>
        error instanceof BuildError &&
        error.code === "VISUAL_QA_FAILED" &&
        /critique could not be written/.test(error.message),
    );
  } finally {
    cleanup(ctx);
  }
});
