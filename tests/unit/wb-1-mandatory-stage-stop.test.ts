// L9_META: layer=test, role=mandatory_stage_failure_contract, status=active, version=1.0.0
//
// Campaign 8 WB-1 (RC5) scope item 4: a mandatory stage that fails stops the
// run. "Recoverable" used to mean "continue": a recoverable schema-generator
// failure let the run publish, deploy and finalize before terminal
// convergence failed, and a recoverable design-intelligence failure let paid
// content generation run before the assembler failed on missing tokens.

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  buildFactoryExecutionPlan,
  executeFactoryPlan,
} from "../../src/pipeline/FactoryExecutionPlan.js";
import { PipelineRunner, type Stage } from "../../src/pipeline/PipelineRunner.js";
import { specDigest } from "../../src/pipeline/ResumeTarget.js";
import { SpendLedger } from "../../src/pipeline/SpendLedger.js";
import { DesignIntelligenceStage } from "../../src/stages/DesignIntelligenceStage.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

process.env.BUILD_DB_PATH ??= join(mkdtempSync(join(tmpdir(), "wb-1-mandatory-db-")), "build.db");

const PUBLISH_OR_DEPLOY = [
  "client-source-publish",
  "vercel-deploy",
  "release-receipt-finalizer",
  "handoff-emitter",
];

function withLedger(ctx: BuildContext): BuildContext {
  ctx.spendLedger = SpendLedger.open({
    buildId: ctx.buildId,
    clientId: ctx.clientId,
    mode: ctx.mode,
    buildIntent: ctx.buildIntent,
    specPath: "fixtures/spec.yaml",
    specDigest: specDigest({ spec: "wb-1-mandatory" }),
    rootDir: ctx.evidenceStore.rootDir,
    resume: false,
  });
  return ctx;
}

/** Every stage of the real end-to-end plan, recording that it started; one fails recoverably. */
function recordingPlan(failing: string, started: string[]) {
  const plan = buildFactoryExecutionPlan({
    mode: "end-to-end",
    specPath: "fixtures/spec.yaml",
    // Legacy assembly is retired (M5-RET-ASM): the plan realizes through the compiler stage.
    realization: {
      mode: "semantic-compiler",
      requestPath: "semantic/sce-gdr-01/supplementalinsurancepros_com.compile-request.yaml",
    },
  });
  const stages: Stage[] = plan.stages.map((stage) => ({
    name: stage.name,
    version: stage.version,
    async run() {
      started.push(stage.name);
      if (stage.name === failing)
        throw new BuildError("SCHEMA_GENERATION_FAILED", "FAQ JSON parse failed", true, {
          retryable: true,
        });
    },
  }));
  return { ...plan, stages };
}

void test("WB-1: a recoverable failure in mandatory schema-generator ends the run before publish or deploy", async () => {
  const ctx = withLedger(fixtureContext());
  const started: string[] = [];
  const plan = recordingPlan("schema-generator", started);
  try {
    assert.ok(plan.mandatoryStages.includes("schema-generator"));
    await assert.rejects(
      executeFactoryPlan(ctx, plan),
      (error: unknown) =>
        error instanceof BuildError &&
        error.code === "SCHEMA_GENERATION_FAILED" &&
        /mandatory stage schema-generator failed/.test(error.message),
    );
    assert.equal(started.at(-1), "schema-generator", "nothing started after the failed stage");
    for (const stage of PUBLISH_OR_DEPLOY)
      assert.ok(!started.includes(stage), `${stage} never started`);
    const failure = (await ctx.evidenceStore.readFailure())?.value;
    assert.equal(failure?.stage, "schema-generator");
    assert.equal(failure?.code, "SCHEMA_GENERATION_FAILED");
  } finally {
    cleanupContext(ctx);
  }
});

void test("WB-1: a recoverable failure outside the mandatory set still lets the run continue", async () => {
  const ctx = withLedger(fixtureContext());
  const started: string[] = [];
  const optional: Stage = {
    name: "optional-enrichment",
    version: "1.0.0",
    async run() {
      started.push("optional-enrichment");
      throw new BuildError("INTELLIGENCE_UNAVAILABLE", "enrichment unavailable", true);
    },
  };
  const next: Stage = {
    name: "next",
    version: "1.0.0",
    async run() {
      started.push("next");
    },
  };
  const runner = new PipelineRunner([], ["next"]);
  runner.register(optional).register(next);
  try {
    await runner.run(ctx);
    assert.deepEqual(started, ["optional-enrichment", "next"]);
  } finally {
    cleanupContext(ctx);
  }
});

void test("WB-1: a failed design-token call stops the run before paid content generation", async () => {
  const ctx = withLedger(fixtureContext());
  ctx.designTokens = undefined;
  ctx.domainSpec.design = { status: "pending" } as BuildContext["domainSpec"]["design"];
  let contentCalls = 0;
  ctx.llm = {
    ...ctx.llm,
    designReasoning: async () => {
      throw new Error("provider 503");
    },
    generateContent: async () => {
      contentCalls += 1;
      return "copy";
    },
    flushUsage: () => [],
  } as unknown as BuildContext["llm"];
  const content: Stage = {
    name: "content-generation",
    version: "1.0.0",
    async run(stageCtx) {
      await stageCtx.llm.generateContent("prompt");
    },
  };
  const runner = new PipelineRunner([], ["design-intelligence", "content-generation"]);
  runner.register(new DesignIntelligenceStage()).register(content);
  try {
    await assert.rejects(
      runner.run(ctx),
      (error: unknown) => error instanceof BuildError && error.code === "DESIGN_REASONING_FAILED",
    );
    assert.equal(contentCalls, 0, "no content was bought after design-intelligence failed");
    const failure = (await ctx.evidenceStore.readFailure())?.value;
    assert.equal(failure?.stage, "design-intelligence");
    assert.equal(failure?.recoverable, false);
    assert.equal(failure?.sanitizedDetails?.retryable, true, "the failure says a retry may help");
  } finally {
    cleanupContext(ctx);
  }
});
