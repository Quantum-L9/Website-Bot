// L9_META: layer=test, role=execution_plan_regression, status=active, version=1.0.0

import assert from "node:assert/strict";
import test from "node:test";
import type { BuildContext, ExecutionMode } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import type { BuildIntent } from "../../src/pipeline/BuildIntent.js";
import {
  buildFactoryExecutionPlan,
  confinedCompileRequestPath,
  TerminalConvergenceStage,
} from "../../src/pipeline/FactoryExecutionPlan.js";

// Legacy assembly is retired (M5-RET-ASM): every plan names its compiler realization. This request
// pins no SEO-Bot content package, so both intents can plan on it.
const REALIZATION = {
  mode: "semantic-compiler" as const,
  requestPath: "semantic/sce-gdr-01/supplementalinsurancepros_com.compile-request.yaml",
};
/** A request that pins the run's SEO-Bot structured content package. */
const CONTENT_PACKAGE_REQUEST = "tests/fixtures/c11-compiler-realization/qap.compile-request.yaml";

test("compile-request paths stay inside the workspace before any plan is built", () => {
  assert.equal(
    confinedCompileRequestPath("tests/fixtures/c11-compiler-realization/qap.compile-request.yaml"),
    "tests/fixtures/c11-compiler-realization/qap.compile-request.yaml",
  );
  for (const hostile of ["../etc/passwd", "../..", "/etc/passwd", "foo/../../etc/passwd"]) {
    assert.throws(
      () =>
        buildFactoryExecutionPlan({
          mode: "plan",
          specPath: "fixtures/ci-test-spec.yaml",
          realization: { mode: "semantic-compiler", requestPath: hostile },
        }),
      /compile request path/,
      hostile,
    );
  }
});

test("terminal convergence accepts a resume-skipped mandatory stage (valid checkpoint)", async () => {
  // Regression: resume marks checked stages {ok:true, skipped:true}; a resume
  // after a downstream failure (e.g. site-build) must converge, not dead-end.
  const ctx = {
    stageResults: new Map([["placeholder-scan", { ok: true, skipped: true }]]),
  } as unknown as BuildContext;
  await new TerminalConvergenceStage("plan", ["placeholder-scan"], []).run(ctx);
  assert.strictEqual(
    ctx.stageResults.get("placeholder-scan")?.ok,
    true,
    "resume-skipped mandatory stage with valid checkpoint must converge, not dead-end",
  );
});

test("terminal convergence rejects a failed mandatory stage", async () => {
  const ctx = {
    stageResults: new Map([["placeholder-scan", { ok: false, skipped: false }]]),
  } as unknown as BuildContext;
  await assert.rejects(
    new TerminalConvergenceStage("plan", ["placeholder-scan"], []).run(ctx),
    /Mandatory stage did not converge: placeholder-scan/,
  );
});

test("end-to-end plan owns the complete proof-gated topology", () => {
  const plan = buildFactoryExecutionPlan({
    mode: "end-to-end",
    specPath: "fixtures/ci-test-spec.yaml",
    realization: REALIZATION,
  });
  const names = plan.stages.map((stage) => stage.name);
  assert.deepEqual(names, [
    "domain-spec-loader",
    "unknown-resolver",
    "source-site-ingestion",
    "design-intelligence",
    "content-generation",
    "schema-generator",
    "image-asset-planning",
    "image-generation",
    "placeholder-scan",
    "lead-endpoint-verification",
    "compiler-realization",
    "image-validation",
    "posthog-snippet",
    "site-build",
    "rendered-site-validation",
    "site-quality-check",
    "pre-deploy-visual-qa",
    "discoverability-gate",
    "accessibility-audit",
    "performance-budget",
    "pre-deploy-blind-judge",
    "client-source-publish",
    "vercel-deploy",
    "release-receipt",
    "seo-baseline",
    "visual-qa",
    "release-receipt-finalizer",
    "handoff-emitter",
    "terminal-convergence",
  ]);
  assert.ok(plan.requiredEvidence.includes("handoff"));
});

test("every mode that builds a site runs the quality checker right after rendered validation, and cannot skip it", () => {
  for (const mode of ["local-proof", "publish-proof", "end-to-end"] as const) {
    const plan = buildFactoryExecutionPlan({
      mode,
      specPath: "fixtures/ci-test-spec.yaml",
      realization: REALIZATION,
    });
    const names = plan.stages.map((stage) => stage.name);
    assert.equal(
      names.indexOf("site-quality-check"),
      names.indexOf("rendered-site-validation") + 1,
      mode,
    );
    assert.ok(names.indexOf("site-quality-check") < names.indexOf("release-receipt"), mode);
    assert.ok(plan.mandatoryStages.includes("site-quality-check"), `${mode} cannot skip it`);
  }
  const plan = buildFactoryExecutionPlan({
    mode: "plan",
    specPath: "fixtures/ci-test-spec.yaml",
    realization: REALIZATION,
  });
  assert.equal(
    plan.stages.some((stage) => stage.name === "site-quality-check"),
    false,
    "plan mode builds nothing to check",
  );
});

test("mandatory evidence stages cannot be skipped", () => {
  assert.throws(
    () =>
      buildFactoryExecutionPlan({
        mode: "end-to-end",
        specPath: "fixtures/ci-test-spec.yaml",
        realization: REALIZATION,
        skipStages: ["site-build"],
      }),
    /Cannot skip mandatory end-to-end stages: site-build/,
  );
});

test("plan mode contains no provider mutation stages", () => {
  const plan = buildFactoryExecutionPlan({
    mode: "plan",
    specPath: "fixtures/ci-test-spec.yaml",
    realization: REALIZATION,
  });
  const names = plan.stages.map((stage) => stage.name);
  assert.equal(names.includes("client-source-publish"), false);
  assert.equal(names.includes("vercel-deploy"), false);
  assert.equal(names.at(-1), "terminal-convergence");
});

test("REDESIGN_IMPROVE inserts competitive-intelligence before design generation", () => {
  const plan = buildFactoryExecutionPlan({
    mode: "local-proof",
    specPath: "fixtures/ci-test-spec.yaml",
    realization: REALIZATION,
    buildIntent: "REDESIGN_IMPROVE",
  });
  const names = plan.stages.map((stage) => stage.name);
  const intelligenceIndex = names.indexOf("competitive-intelligence");
  const designIndex = names.indexOf("design-intelligence");
  assert.ok(intelligenceIndex > -1, "competitive-intelligence must be present in improve mode");
  assert.ok(
    intelligenceIndex < designIndex,
    "competitive-intelligence must run before design-intelligence",
  );
});

test("REDESIGN preflight precedes competitive intelligence", () => {
  // Regression: the readiness proof used to live INSIDE
  // redesign-content-authority, which runs after competitive-intelligence —
  // so the first paid build-intelligence call happened before any preflight.
  const plan = buildFactoryExecutionPlan({
    mode: "end-to-end",
    specPath: "fixtures/ci-test-spec.yaml",
    realization: REALIZATION,
    buildIntent: "REDESIGN_IMPROVE",
  });
  const names = plan.stages.map((stage) => stage.name);
  assert.ok(names.includes("seo-build-intelligence-preflight"));
  assert.ok(
    names.indexOf("seo-build-intelligence-preflight") < names.indexOf("competitive-intelligence"),
    "preflight must precede the first paid SEO-Bot call",
  );
  assert.ok(
    names.indexOf("competitive-intelligence") < names.indexOf("redesign-content-authority"),
  );
  assert.ok(names.indexOf("unknown-resolver") < names.indexOf("seo-build-intelligence-preflight"));
  assert.ok(
    plan.mandatoryStages.includes("seo-build-intelligence-preflight"),
    "seo-build-intelligence-preflight must be mandatory under REDESIGN_IMPROVE",
  );
  assert.throws(() =>
    buildFactoryExecutionPlan({
      mode: "end-to-end",
      specPath: "fixtures/ci-test-spec.yaml",
      realization: REALIZATION,
      buildIntent: "REDESIGN_IMPROVE",
      skipStages: ["seo-build-intelligence-preflight"],
    }),
  );
});

test("redesign integrity gate runs before success finalization and handoff", () => {
  const plan = buildFactoryExecutionPlan({
    mode: "end-to-end",
    specPath: "fixtures/ci-test-spec.yaml",
    realization: REALIZATION,
    buildIntent: "REDESIGN_IMPROVE",
  });
  const names = plan.stages.map((stage) => stage.name);
  const at = (name: string) => {
    const index = names.indexOf(name);
    assert.ok(index > -1, `${name} must be present in an end-to-end redesign plan`);
    return index;
  };
  // ReleaseReceiptFinalizerStage records status "succeeded" and
  // HandoffEmitterStage performs the external POST. A gate after either can
  // only reject a run that has already been published, so ordering here IS
  // the guarantee — nothing else enforces it.
  assert.ok(
    at("visual-qa") < at("redesign-integrity-receipt"),
    "redesign-integrity-receipt reads ctx.qualityEvidence.visualQa and must follow visual-qa",
  );
  assert.ok(
    at("redesign-integrity-receipt") < at("release-receipt-finalizer"),
    "an invalid redesign must be rejected before the release is recorded as succeeded",
  );
  assert.ok(
    at("release-receipt-finalizer") < at("handoff-emitter"),
    "handoff follows finalization",
  );
  assert.ok(at("handoff-emitter") < at("terminal-convergence"), "terminal-convergence stays last");
});

test("COPY intent (legacy default) keeps the original stage topology", () => {
  const plan = buildFactoryExecutionPlan({
    mode: "local-proof",
    specPath: "fixtures/ci-test-spec.yaml",
    realization: REALIZATION,
  });
  const names = plan.stages.map((stage) => stage.name);
  assert.equal(names.includes("competitive-intelligence"), false);
  assert.equal(names.includes("seo-build-intelligence-preflight"), false);
});

test("a COPY build on a request that pins SEO-Bot content is refused when the plan is built", () => {
  const build = (mode: ExecutionMode, buildIntent?: BuildIntent, requestPath?: string) => () =>
    buildFactoryExecutionPlan({
      mode,
      buildIntent,
      specPath: "fixtures/ci-test-spec.yaml",
      realization: {
        mode: "semantic-compiler",
        requestPath: requestPath ?? CONTENT_PACKAGE_REQUEST,
      },
    });
  for (const mode of ["local-proof", "publish-proof", "end-to-end"] as const) {
    for (const intent of ["COPY", undefined] as const)
      assert.throws(
        build(mode, intent),
        (error: unknown) =>
          error instanceof BuildError &&
          error.code === "BUILD_INTENT_REQUIRED" &&
          /seo-bot\.structured-content-package\/quantumaipartners_com/.test(error.message),
        `${mode}/${String(intent)}`,
      );
    assert.ok(build(mode, "REDESIGN_IMPROVE")());
    assert.throws(
      build(mode, "REDESIGN_IMPROVE", "semantic/sce-gdr-02/absent.compile-request.yaml"),
      /compile request does not exist/,
      mode,
    );
  }
  // Plan mode builds and pays for nothing; it stays the offline topology and pin proof.
  assert.ok(build("plan", "COPY")());
});

test("lead capture is verified after inputs exist and before assembly and the receipt", () => {
  for (const mode of ["plan", "local-proof", "publish-proof", "end-to-end"] as const) {
    const names = buildFactoryExecutionPlan({
      mode,
      specPath: "fixtures/ci-test-spec.yaml",
      realization: REALIZATION,
    }).stages.map((stage) => stage.name);
    const at = (name: string) => names.indexOf(name);
    assert.ok(at("lead-endpoint-verification") > at("placeholder-scan"), mode);
    assert.equal(at("lead-endpoint-verification"), at("compiler-realization") - 1, mode);
    assert.ok(at("lead-endpoint-verification") < at("release-receipt"), mode);
  }
});

test("publish-proof deploys a preview only when a Vercel token is present", () => {
  const previous = process.env.VERCEL_TOKEN;
  const namesFor = () =>
    buildFactoryExecutionPlan({
      mode: "publish-proof",
      specPath: "fixtures/ci-test-spec.yaml",
      realization: REALIZATION,
    }).stages.map((stage) => stage.name);
  try {
    delete process.env.VERCEL_TOKEN;
    assert.equal(namesFor().includes("vercel-deploy"), false);
    process.env.VERCEL_TOKEN = "fake-token-for-plan-shape";
    const names = namesFor();
    assert.ok(names.indexOf("client-source-publish") < names.indexOf("vercel-deploy"));
    assert.ok(names.indexOf("vercel-deploy") < names.indexOf("release-receipt"));
    // Never a mandatory stage: a credential-less publish-proof still converges.
    const plan = buildFactoryExecutionPlan({
      mode: "publish-proof",
      specPath: "fixtures/ci-test-spec.yaml",
      realization: REALIZATION,
    });
    assert.equal(plan.mandatoryStages.includes("vercel-deploy"), false);
  } finally {
    if (previous === undefined) delete process.env.VERCEL_TOKEN;
    else process.env.VERCEL_TOKEN = previous;
  }
});

test("ADR-0021: every building mode runs visual QA on the local build before publish", () => {
  for (const mode of ["local-proof", "publish-proof", "end-to-end"] as const) {
    const plan = buildFactoryExecutionPlan({
      mode,
      specPath: "fixtures/ci-test-spec.yaml",
      realization: REALIZATION,
    });
    const names = plan.stages.map((stage) => stage.name);
    const local = names.indexOf("pre-deploy-visual-qa");
    assert.equal(local, names.indexOf("site-quality-check") + 1, mode);
    if (names.includes("client-source-publish"))
      assert.ok(local < names.indexOf("client-source-publish"), mode);
    if (names.includes("visual-qa")) assert.ok(local < names.indexOf("visual-qa"), mode);
    assert.ok(plan.mandatoryStages.includes("pre-deploy-visual-qa"), `${mode} cannot skip it`);
  }
  const plan = buildFactoryExecutionPlan({
    mode: "plan",
    specPath: "fixtures/ci-test-spec.yaml",
    realization: REALIZATION,
  });
  assert.equal(
    plan.stages.some((stage) => stage.name === "pre-deploy-visual-qa"),
    false,
  );
});
