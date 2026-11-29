// L9_META: layer=test, role=provisioned_resume_contract, status=active, version=1.0.0
//
// Campaign 8 WB-1 (RC1) scope item 6: provisioning writes a deploy block into
// the spec file after the resume digest was taken, so a provisioned run could
// never resume (RESUME_INPUT_CHANGED). The digest must be stable across the
// pipeline's own write without accepting a human edit.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { PipelineRunner, type Stage } from "../../src/pipeline/PipelineRunner.js";
import { specDigest } from "../../src/pipeline/ResumeTarget.js";
import { SpendLedger } from "../../src/pipeline/SpendLedger.js";
import { buildProvisioningRequest } from "../../src/provisioning/request.js";
import { SpecDeploymentWriter } from "../../src/provisioning/SpecDeploymentWriter.js";
import type { ProvisioningReceipt, ProvisioningRequest } from "../../src/provisioning/types.js";
import { ProvisionClientStage } from "../../src/stages/ProvisionClientStage.js";
import { cleanupContext, fixtureContext, fixtureSpec } from "../helpers/siteFactoryFixture.js";

process.env.BUILD_DB_PATH ??= join(mkdtempSync(join(tmpdir(), "wb-1-provision-db-")), "build.db");

/** Offline provider: real SpecDeploymentWriter; GitHub and Vercel answers derived from the request. */
function offlineCoordinator() {
  const writer = new SpecDeploymentWriter();
  return {
    async provision(request: ProvisioningRequest): Promise<ProvisioningReceipt> {
      const fullName = `${request.github.owner}/${request.github.repository}`;
      const branch = request.github.sourceBranch;
      const github = {
        provider: "github",
        created: true,
        repositoryId: "42",
        fullName,
        sourceBranch: branch,
        htmlUrl: `https://github.com/${fullName}`,
      };
      const vercel = {
        provider: "vercel",
        created: true,
        projectId: `prj_${request.vercel.project}`,
        projectName: request.vercel.project,
        linkedRepository: fullName,
        productionBranch: branch,
        environmentKeys: [],
        deploymentTrigger: "git-push",
      };
      const spec = writer.write(request, github as never, vercel as never);
      return {
        schema: "website-bot.provisioning-receipt/v1",
        status: "succeeded",
        clientId: request.clientId,
        idempotencyKey: "offline",
        github,
        vercel,
        spec,
        maintenance: request.maintenance,
        errors: [],
      } as unknown as ProvisioningReceipt;
    },
  };
}

/** The resume digest exactly as scripts/run-pipeline.ts takes it. */
const digestOf = (path: string): string => specDigest(parse(readFileSync(path, "utf-8")));

function openLedger(ctx: BuildContext, specPath: string, resume: boolean): SpendLedger {
  return SpendLedger.open({
    buildId: ctx.buildId,
    clientId: ctx.clientId,
    mode: ctx.mode,
    buildIntent: ctx.buildIntent,
    specPath,
    specDigest: digestOf(specPath),
    rootDir: ctx.evidenceStore.rootDir,
    resume,
  });
}

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "wb-1-provision-spec-"));
  const specPath = join(dir, "domain_spec.yaml");
  const spec = fixtureSpec({
    provision: {
      enabled: true,
      github: { owner: "Quantum-L9" },
      vercel: { project: "ci-test-site" },
    },
  } as never);
  writeFileSync(specPath, stringify(spec), "utf-8");
  const ctx = fixtureContext();
  ctx.domainSpec = spec;
  return { dir, specPath, ctx };
}

const crash: Stage = {
  name: "site-build",
  version: "1.0.0",
  async run() {
    throw new BuildError("BUILD_FAILED", "process died during the build");
  },
};
const done: Stage = { name: "site-build", version: "1.0.0", async run() {} };

async function provisionedRunThatDies(ctx: BuildContext, specPath: string): Promise<string> {
  const before = digestOf(specPath);
  ctx.spendLedger = openLedger(ctx, specPath, false);
  ctx.resume = false;
  const runner = new PipelineRunner();
  runner.register(new ProvisionClientStage(specPath, {}, offlineCoordinator() as never));
  runner.register(crash);
  await assert.rejects(runner.run(ctx));
  assert.match(readFileSync(specPath, "utf-8"), /github_repo: Quantum-L9\/ci-test-client-site/);
  assert.notEqual(digestOf(specPath), before, "provisioning rewrote the spec file");
  return before;
}

void test("WB-1: a provisioned run resumes after the pipeline wrote its deploy block", async () => {
  const { dir, specPath, ctx } = setup();
  try {
    assert.ok(
      buildProvisioningRequest(ctx.domainSpec, specPath, { planOnly: false }).persistDeployBlock,
    );
    const original = await provisionedRunThatDies(ctx, specPath);

    ctx.spendLedger = openLedger(ctx, specPath, true);
    assert.equal(
      ctx.spendLedger.specDigest,
      original,
      "the build stays bound to its original spec",
    );
    ctx.resume = true;
    ctx.stageResults = new Map();
    await new PipelineRunner().register(done).run(ctx);
    assert.equal(ctx.stageResults.get("site-build")?.ok, true);
  } finally {
    cleanupContext(ctx);
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("WB-1: a human edit after provisioning is still a changed input", async () => {
  const { dir, specPath, ctx } = setup();
  try {
    await provisionedRunThatDies(ctx, specPath);
    writeFileSync(
      specPath,
      readFileSync(specPath, "utf-8").replace("CI Test Business", "CI Test Business Renamed"),
    );
    assert.throws(
      () => openLedger(ctx, specPath, true),
      (error: unknown) => error instanceof BuildError && error.code === "RESUME_INPUT_CHANGED",
    );
  } finally {
    cleanupContext(ctx);
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("WB-1: an edit to the deploy block the pipeline wrote is still a changed input", async () => {
  const { dir, specPath, ctx } = setup();
  try {
    await provisionedRunThatDies(ctx, specPath);
    writeFileSync(
      specPath,
      readFileSync(specPath, "utf-8").replace(
        "Quantum-L9/ci-test-client-site",
        "Quantum-L9/elsewhere",
      ),
    );
    assert.throws(
      () => openLedger(ctx, specPath, true),
      (error: unknown) => error instanceof BuildError && error.code === "RESUME_INPUT_CHANGED",
    );
  } finally {
    cleanupContext(ctx);
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("WB-1: the original, unprovisioned spec also still resumes", async () => {
  const { dir, specPath, ctx } = setup();
  try {
    const original = readFileSync(specPath, "utf-8");
    await provisionedRunThatDies(ctx, specPath);
    writeFileSync(specPath, original);
    assert.doesNotThrow(() => openLedger(ctx, specPath, true));
  } finally {
    cleanupContext(ctx);
    rmSync(dir, { recursive: true, force: true });
  }
});
