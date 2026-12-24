// L9_META: layer=test, role=pre_deploy_blind_judge, status=active, version=2.0.0
//
// PreDeployBlindJudgeStage judges every mode that publishes or deploys. Its
// verdict becomes the blind_judge_vs_baseline readiness level. What the
// verdict does is set by WEBSITE_BOT_JUDGE_ENFORCEMENT (ADR-0021):
//   blocking  PASS -> publication proceeds; FAIL, NOT_RUN, BLOCKED -> refused.
//   advisory  (default) every verdict is recorded and the run continues.
// In both modes NOT_RUN / BLOCKED stay NOT_RUN / BLOCKED, never PASS.
// No paid API is called: absent credentials exercise the real judge, every
// other verdict comes from an injected judge runner.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { assertJudgeReport, type JudgeReportV1 } from "@quantum-l9/bot-interop";
import { type BuildContext, clientAssetRoot } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { buildReadinessLadder } from "../../src/pipeline/evidence/ReadinessLadder.js";
import { buildFactoryExecutionPlan } from "../../src/pipeline/FactoryExecutionPlan.js";
import {
  BLIND_JUDGE_WAIVER_ENV,
  type JudgeRunner,
  judgedRoutes,
  PreDeployBlindJudgeStage,
} from "../../src/stages/PreDeployBlindJudgeStage.js";
import type { JudgeReport } from "../../src/validation/blind-judge.js";
import { critiquePath } from "../../src/validation/judge-report.js";
import {
  cleanupContext,
  fixtureAssemblyManifest,
  fixtureBuildProof,
  fixtureContext,
} from "../helpers/siteFactoryFixture.js";

// These plans are only inspected. This request pins no SEO-Bot content package, so every intent
// can plan on it.
const REALIZATION = {
  mode: "semantic-compiler" as const,
  requestPath: "semantic/sce-gdr-01/supplementalinsurancepros_com.compile-request.yaml",
};

const BASELINE = "https://current-site.example.com";

async function contextWithBuild(baseline: string | null = BASELINE): Promise<BuildContext> {
  const ctx = fixtureContext(
    baseline ? { assets: { sourceSite: { url: baseline, enabled: false } } } : {},
  );
  const assembly = fixtureAssemblyManifest(ctx);
  const assemblyRecord = await ctx.evidenceStore.writeAssembly(assembly);
  await ctx.evidenceStore.writeBuild(
    fixtureBuildProof(ctx, assemblyRecord.sha256, assembly.sourceDigest),
  );
  return ctx;
}

function report(status: JudgeReport["status"], reasons: string[] = []): JudgeReport {
  return {
    schema: "website-bot.blind-judge-report/v1",
    run_id: "run",
    status,
    reasons,
    candidate: "dist",
    baseline: BASELINE,
    pairs: 2,
    // A decided run has trials: one baseline-preferred trial for FAIL, one
    // candidate-preferred trial for PASS.
    trials:
      status === "FAIL" || status === "PASS"
        ? [
            {
              pair: "/::desktop_1440",
              trial: 1,
              candidate_side: "A",
              raw_preference: status === "PASS" ? "A" : "B",
              candidate_preference: status === "PASS" ? "CANDIDATE" : "BASELINE",
              candidate_delta: { visual_hierarchy: status === "PASS" ? 1 : -1 },
              candidate_critical_defects: [],
            },
          ]
        : [],
    aggregate: {
      decisive: status === "PASS" ? 6 : 0,
      candidate_wins: status === "PASS" ? 6 : 0,
      win_rate: status === "PASS" ? 1 : null,
      wilson_lower_bound: status === "PASS" ? 0.61 : null,
      mean_delta: {},
    },
    instruction_sha256: null,
    errors: status === "BLOCKED" ? ["/::desktop_1440: navigation timeout"] : [],
  };
}

const runnerReturning =
  (status: JudgeReport["status"], reasons: string[] = []): JudgeRunner =>
  async () =>
    report(status, reasons);

const noCapture = { capture: async () => assert.fail("capture must not run") };

async function runStage(
  ctx: BuildContext,
  runner: JudgeRunner,
  env: NodeJS.ProcessEnv = {},
): Promise<BuildError | undefined> {
  try {
    await new PreDeployBlindJudgeStage(runner, env, noCapture).run(ctx);
    return undefined;
  } catch (error) {
    assert.ok(error instanceof BuildError, String(error));
    return error;
  }
}

const level = (ctx: BuildContext) => ctx.readiness?.blind_judge_vs_baseline;
/** The critique the stage wrote, read from where the readiness level points. */
function readCritiqueOf(ctx: BuildContext): JudgeReportV1 {
  const ref = level(ctx)?.evidence_ref;
  assert.ok(ref, "the readiness level references the critique");
  assert.equal(resolve(ref), critiquePath(clientAssetRoot(ctx), "blind_judge"));
  const critique: unknown = JSON.parse(readFileSync(ref, "utf-8"));
  assertJudgeReport(critique);
  assert.equal(critique.subject.build_id, ctx.buildId);
  return critique;
}
const BLOCKING = { WEBSITE_BOT_JUDGE_ENFORCEMENT: "blocking" } as const;
const ADVISORY = { WEBSITE_BOT_JUDGE_ENFORCEMENT: "advisory" } as const;

test("blocking: absent judge credentials are NOT_RUN and block publication; never PASS", async () => {
  const ctx = await contextWithBuild();
  try {
    // The real judge: no DEEPSEEK_API_KEY, so nothing is captured or sent.
    const error = await runStage(
      ctx,
      (await import("../../src/validation/blind-judge.js")).runJudge,
      BLOCKING,
    );
    assert.equal(error?.code, "PRE_DEPLOY_JUDGE_BLOCKED");
    assert.match(error?.message ?? "", /NOT_RUN .*MISSING_EVALUATOR_CREDENTIALS/);
    assert.match(error?.message ?? "", /blocking judge enforcement/);
    assert.equal(level(ctx)?.state, "NOT_RUN");
    // The level references the critique, which records why nothing ran.
    assert.equal(readCritiqueOf(ctx).verdict.overall, "not_run");
    // The ladder carries it as NOT_RUN, never inferred upward.
    assert.equal(buildReadinessLadder(ctx.readiness).levels[4]?.state, "NOT_RUN");
  } finally {
    cleanupContext(ctx);
  }
});

test("advisory (the default): absent judge credentials are NOT_RUN and the run continues", async () => {
  const ctx = await contextWithBuild();
  try {
    const error = await runStage(
      ctx,
      (await import("../../src/validation/blind-judge.js")).runJudge,
      {},
    );
    assert.equal(error, undefined);
    assert.equal(level(ctx)?.state, "NOT_RUN");
    assert.match(level(ctx)?.reason ?? "", /MISSING_EVALUATOR_CREDENTIALS/);
    assert.match(level(ctx)?.reason ?? "", /judge enforcement advisory \(default\)/);
  } finally {
    cleanupContext(ctx);
  }
});

test("the deprecated waiver maps to advisory and records its reason; the level stays NOT_RUN", async () => {
  const ctx = await contextWithBuild();
  try {
    const error = await runStage(
      ctx,
      runnerReturning("NOT_RUN", ["MISSING_EVALUATOR_CREDENTIALS"]),
      {
        [BLIND_JUDGE_WAIVER_ENV]: "pilot client approved launch without the judge",
      },
    );
    assert.equal(error, undefined);
    assert.equal(level(ctx)?.state, "NOT_RUN");
    assert.match(
      level(ctx)?.reason ?? "",
      /judge enforcement advisory \(deprecated_waiver\): pilot client approved launch without the judge/,
    );
  } finally {
    cleanupContext(ctx);
  }
});

test("blocking: a BLOCKED judge refuses publication", async () => {
  const ctx = await contextWithBuild();
  try {
    const error = await runStage(ctx, runnerReturning("BLOCKED", ["CAPTURE_FAILED"]), BLOCKING);
    assert.equal(error?.code, "PRE_DEPLOY_JUDGE_BLOCKED");
    assert.equal(level(ctx)?.state, "BLOCKED");
    assert.match(level(ctx)?.reason ?? "", /CAPTURE_FAILED: \/::desktop_1440: navigation timeout/);
  } finally {
    cleanupContext(ctx);
  }
});

test("advisory: a BLOCKED judge is recorded as BLOCKED and the run continues", async () => {
  const ctx = await contextWithBuild();
  try {
    const error = await runStage(ctx, runnerReturning("BLOCKED", ["CAPTURE_FAILED"]), ADVISORY);
    assert.equal(error, undefined);
    assert.equal(level(ctx)?.state, "BLOCKED");
    assert.match(level(ctx)?.reason ?? "", /CAPTURE_FAILED/);
  } finally {
    cleanupContext(ctx);
  }
});

test("blocking: a FAIL verdict refuses publication", async () => {
  const ctx = await contextWithBuild();
  try {
    const error = await runStage(
      ctx,
      runnerReturning("FAIL", ["CANDIDATE_NOT_PREFERRED"]),
      BLOCKING,
    );
    assert.equal(error?.code, "PRE_DEPLOY_JUDGE_BLOCKED");
    assert.match(error?.message ?? "", /preferred the client's current site/);
    assert.equal(level(ctx)?.state, "FAIL");
    assert.match(level(ctx)?.evidence_ref ?? "", /judge-reports\/blind_judge\.json$/);
    assert.doesNotMatch(level(ctx)?.reason ?? "", /waiver/);
  } finally {
    cleanupContext(ctx);
  }
});

test("advisory: a FAIL verdict is recorded as FAIL with its report and the run continues", async () => {
  const ctx = await contextWithBuild();
  try {
    const error = await runStage(ctx, runnerReturning("FAIL", ["CANDIDATE_NOT_PREFERRED"]), {
      [BLIND_JUDGE_WAIVER_ENV]: "ship it",
    });
    assert.equal(error, undefined);
    assert.equal(level(ctx)?.state, "FAIL");
    assert.match(level(ctx)?.evidence_ref ?? "", /judge-reports\/blind_judge\.json$/);
    assert.match(level(ctx)?.reason ?? "", /CANDIDATE_NOT_PREFERRED/);
    const critique = readCritiqueOf(ctx);
    assert.equal(critique.verdict.overall, "fail");
    assert.match(critique.disposition.change_note ?? "", /^run_continued/);
    assert.equal(critique.disposition.changed_anything, false);
    assert.equal(critique.producer.model.settings.enforcement_source, "deprecated_waiver");
  } finally {
    cleanupContext(ctx);
  }
});

test("a PASS verdict publishes and records its report as evidence, in either mode", async () => {
  for (const env of [BLOCKING, ADVISORY]) {
    const ctx = await contextWithBuild();
    let invocation: Parameters<JudgeRunner>[0] | undefined;
    try {
      const error = await runStage(
        ctx,
        async (received) => {
          invocation = received;
          return report("PASS");
        },
        env,
      );
      assert.equal(error, undefined);
      assert.equal(level(ctx)?.state, "PASS");
      assert.match(level(ctx)?.evidence_ref ?? "", /judge-reports\/blind_judge\.json$/);
      assert.deepEqual(invocation?.baseline, { url: BASELINE });
      assert.deepEqual(invocation?.viewports, ["desktop_1440", "iphone_14"]);
      assert.ok(invocation?.candidate.dist, "the persisted build's dist is the candidate");
    } finally {
      cleanupContext(ctx);
    }
  }
});

/** A runner answering the floor and the bar of the aesthetic benchmark in turn. */
function benchmarkRunner(statuses: JudgeReport["status"][]): JudgeRunner & { asked: string[] } {
  const asked: string[] = [];
  const runner: JudgeRunner = async (invocation) => {
    asked.push(invocation.runId.replace(/^.*-/, ""));
    assert.ok(invocation.baseline.screenshots, "the anchor is kept screenshots, never a live site");
    return report(statuses[asked.length - 1] ?? assert.fail("one comparison too many"));
  };
  return Object.assign(runner, { asked });
}

test("a client with no existing site is held to the benchmark: it beats the floor and holds the bar", async () => {
  const ctx = await contextWithBuild(null);
  try {
    const runner = benchmarkRunner(["PASS", "PASS"]);
    assert.equal(await runStage(ctx, runner, BLOCKING), undefined);
    assert.deepEqual(runner.asked, ["floor", "bar"]);
    assert.equal(level(ctx)?.state, "PASS");
    assert.equal(readCritiqueOf(ctx).verdict.overall, "pass");
  } finally {
    cleanupContext(ctx);
  }
});

test("a sound but plain new site is refused, and the bar is not paid for", async () => {
  const ctx = await contextWithBuild(null);
  try {
    const runner = benchmarkRunner(["FAIL"]);
    const error = await runStage(ctx, runner, BLOCKING);
    assert.equal(error?.code, "PRE_DEPLOY_JUDGE_BLOCKED");
    assert.match(error?.message ?? "", /the aesthetic benchmark/);
    assert.deepEqual(runner.asked, ["floor"]);
    assert.equal(level(ctx)?.state, "FAIL");
    assert.match(level(ctx)?.reason ?? "", /does not beat the floor/);
  } finally {
    cleanupContext(ctx);
  }
});

test("a new site that beats the floor but loses to the bar is refused", async () => {
  const ctx = await contextWithBuild(null);
  try {
    const error = await runStage(ctx, benchmarkRunner(["PASS", "FAIL"]), BLOCKING);
    assert.equal(error?.code, "PRE_DEPLOY_JUDGE_BLOCKED");
    assert.match(level(ctx)?.reason ?? "", /does not hold against the bar/);
    assert.equal(readCritiqueOf(ctx).verdict.overall, "fail");
  } finally {
    cleanupContext(ctx);
  }
});

test("missing or tied benchmark evidence never passes a new site", async () => {
  for (const [statuses, state] of [
    [["NOT_RUN"], "NOT_RUN"],
    [["BLOCKED"], "BLOCKED"],
    [["INCONCLUSIVE"], "BLOCKED"],
    [["PASS", "NOT_RUN"], "NOT_RUN"],
  ] as const) {
    const ctx = await contextWithBuild(null);
    try {
      const error = await runStage(ctx, benchmarkRunner([...statuses]), BLOCKING);
      assert.equal(error?.code, "PRE_DEPLOY_JUDGE_BLOCKED", statuses.join());
      assert.equal(level(ctx)?.state, state, statuses.join());
    } finally {
      cleanupContext(ctx);
    }
  }
});

test("blocking: an all-tie (INCONCLUSIVE) judge refuses publication; advisory records it and continues", async () => {
  for (const [env, refused] of [
    [BLOCKING, true],
    [ADVISORY, false],
  ] as const) {
    const ctx = await contextWithBuild();
    try {
      const error = await runStage(
        ctx,
        runnerReturning("INCONCLUSIVE", ["NO_DECISIVE_TRIALS"]),
        env,
      );
      assert.equal(error?.code, refused ? "PRE_DEPLOY_JUDGE_BLOCKED" : undefined);
      assert.equal(level(ctx)?.state, "BLOCKED");
      assert.match(level(ctx)?.reason ?? "", /NO_DECISIVE_TRIALS/);
    } finally {
      cleanupContext(ctx);
    }
  }
});

test("an invalid enforcement value is a configuration error, not a default", async () => {
  const ctx = await contextWithBuild();
  try {
    const error = await runStage(ctx, async () => assert.fail("the judge must not run"), {
      WEBSITE_BOT_JUDGE_ENFORCEMENT: "warn",
    });
    assert.equal(error?.code, "VALIDATION_FAILED");
    assert.match(error?.message ?? "", /must be advisory or blocking/);
  } finally {
    cleanupContext(ctx);
  }
});

test("the judge sees home first and at most three routes", () => {
  const routes = [
    { slug: "/services", title: "S", components: [] },
    { slug: "/", title: "H", components: [] },
    { slug: "/about", title: "A", components: [] },
    { slug: "/contact", title: "C", components: [] },
  ];
  assert.deepEqual(
    judgedRoutes({ domainSpec: { routes } as unknown as BuildContext["domainSpec"] }),
    ["/", "/services", "/about"],
  );
});

test("publish and deploy modes judge before client-source-publish and vercel-deploy; local-proof does not", () => {
  for (const mode of ["publish-proof", "end-to-end"] as const) {
    const plan = buildFactoryExecutionPlan({
      mode,
      specPath: "fixtures/ci-test-spec.yaml",
      realization: REALIZATION,
    });
    const names = plan.stages.map((stage) => stage.name);
    const judge = names.indexOf("pre-deploy-blind-judge");
    assert.ok(judge > names.indexOf("rendered-site-validation"), mode);
    assert.ok(judge < names.indexOf("client-source-publish"), mode);
    if (names.includes("vercel-deploy")) assert.ok(judge < names.indexOf("vercel-deploy"), mode);
    assert.ok(plan.mandatoryStages.includes("pre-deploy-blind-judge"), `${mode} cannot skip it`);
  }
  const local = buildFactoryExecutionPlan({
    mode: "local-proof",
    specPath: "fixtures/ci-test-spec.yaml",
    realization: REALIZATION,
  });
  assert.equal(
    local.stages.some((stage) => stage.name === "pre-deploy-blind-judge"),
    false,
  );
});
