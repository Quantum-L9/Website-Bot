// L9_META: layer=test, role=registration_resume_runner_contract, status=active, version=1.0.0
//
// Campaign WB-SB-CONVERGENCE-01 lane WB-2: the real PipelineRunner drives the
// real HandoffEmitterStage across a resume with SEO-Bot registration pending.
// The retry happens inside the stage's resume check, so a hard failure there
// must be recorded as that stage's failure and the build finished as failed —
// it used to escape the runner with no failure evidence and a "running" build.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { onboardingReports } from "../../scripts/report-seo-bot-onboarding.mjs";
import { getBuildDb } from "../../src/pipeline/BuildDB.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { FileEvidenceStore } from "../../src/pipeline/evidence/FileEvidenceStore.js";
import { PipelineRunner, type Stage } from "../../src/pipeline/PipelineRunner.js";
import {
  HandoffEmitterStage,
  SEO_BOT_REGISTRATION_STATE_FILE,
  seoBotOnboardingPending,
  seoBotRegistrationOutstanding,
} from "../../src/stages/HandoffEmitterStage.js";
import { ReleaseReceiptFinalizerStage } from "../../src/stages/ReleaseReceiptFinalizerStage.js";
import { ReleaseReceiptStage } from "../../src/stages/ReleaseReceiptStage.js";
import {
  cleanupContext,
  fixtureAssemblyManifest,
  fixtureBuildProof,
  fixtureContext,
  fixtureDeploymentEvidence,
  fixturePublicationEvidence,
} from "../helpers/siteFactoryFixture.js";

process.env.BUILD_DB_PATH ??= join(mkdtempSync(join(tmpdir(), "wb-2-resume-db-")), "build.db");

type Ctx = ReturnType<typeof fixtureContext>;
type FetchImpl = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

async function prepareSucceededRelease(ctx: Ctx): Promise<void> {
  ctx.mode = "end-to-end";
  ctx.deployTarget = {
    githubRepo: "example/disposable-site",
    githubRepoId: "123",
    sourceBranch: "main",
    vercelProjectId: "prj_1",
    seoBotGithubCredentialRef: "env://SEO_BOT_SITE_GITHUB_TOKEN",
    seoBotVercelDeployHookRef: "env://SEO_BOT_SITE_VERCEL_DEPLOY_HOOK",
  };
  ctx.evidenceStore = new FileEvidenceStore({
    rootDir: ctx.evidenceStore.rootDir,
    clientId: ctx.clientId,
    buildId: ctx.buildId,
    mode: "end-to-end",
    now: () => new Date("2026-07-20T00:00:03.000Z"),
  });
  ctx.evidenceIndex = await ctx.evidenceStore.initialize();
  const assembly = fixtureAssemblyManifest(ctx);
  const assemblyRecord = await ctx.evidenceStore.writeAssembly(assembly);
  const build = fixtureBuildProof(ctx, assemblyRecord.sha256, assembly.sourceDigest);
  const buildRecord = await ctx.evidenceStore.writeBuild(build);
  const publication = fixturePublicationEvidence(ctx, build, buildRecord.sha256);
  const publicationRecord = await ctx.evidenceStore.writePublication(publication);
  await ctx.evidenceStore.writeDeployment(
    fixtureDeploymentEvidence(ctx, publication, publicationRecord.sha256),
  );
  ctx.qualityEvidence = { seoBaseline: "skipped", visualQa: "passed" };
  ctx.visualQaPassed = true;
  await new ReleaseReceiptStage(() => new Date("2026-07-20T00:00:03.000Z")).run(ctx);
  await new ReleaseReceiptFinalizerStage().run(ctx);
}

function healthyAck(init?: RequestInit): Record<string, unknown> {
  const contract = JSON.parse(String(init?.body)) as {
    client: { id: string };
    contract_id: string;
    integrity: { payload_digest: string };
    proof: { receipt_id: string };
    site: { repository: { full_name: string; branch: string; commit_sha: string } };
  };
  return {
    schema: "seo-bot.website-factory-registration-ack/v1",
    registered: true,
    maintenance_ready: true,
    client_id: contract.client.id,
    contract_id: contract.contract_id,
    contract_digest: contract.integrity.payload_digest,
    release_receipt_id: contract.proof.receipt_id,
    verified_repository: contract.site.repository.full_name,
    verified_branch: contract.site.repository.branch,
    verified_commit_sha: contract.site.repository.commit_sha,
    probes: [
      { name: "repository", ok: true },
      { name: "branch", ok: true },
      { name: "manifest", ok: true },
      { name: "home-page", ok: true },
    ],
    acknowledged_at: "2026-07-20T00:00:04.000Z",
  };
}

function buildRow(buildId: string): { status: string; error_code: string | null } {
  const { sqlite } = getBuildDb();
  try {
    return sqlite.prepare("SELECT status, error_code FROM builds WHERE id = ?").get(buildId) as {
      status: string;
      error_code: string | null;
    };
  } finally {
    sqlite.close();
  }
}

function stageRuns(buildId: string): Array<{ stage_name: string; status: string }> {
  const { sqlite } = getBuildDb();
  try {
    return sqlite
      .prepare("SELECT stage_name, status FROM stage_runs WHERE build_id = ? ORDER BY id")
      .all(buildId) as Array<{ stage_name: string; status: string }>;
  } finally {
    sqlite.close();
  }
}

/** Make the first resume after the pending run see `damage` done to its evidence. */
interface ResumeOptions {
  damage?: (run: { ctx: Ctx; statePath: string }) => Promise<void> | void;
}

/**
 * A released build whose first run left registration pending (SEO-Bot answered
 * 403), then a resume of it through the real runner against `onResume`.
 */
async function resumeAfterPending(
  onResume: (init?: RequestInit) => Response,
  body: (
    run: { ctx: Ctx; statePath: string; calls: () => number },
    error: unknown,
    resumeAgain: () => Promise<unknown>,
  ) => Promise<void>,
  options: ResumeOptions = {},
): Promise<void> {
  const ctx = fixtureContext();
  const outputRoot = mkdtempSync(join(tmpdir(), "wb-2-resume-output-"));
  let resuming = false;
  let calls = 0;
  const fetchImpl: FetchImpl = async (_input, init) => {
    calls += 1;
    return resuming ? onResume(init) : new Response("forbidden", { status: 403 });
  };
  const runner = () =>
    new PipelineRunner([], ["handoff-emitter"]).register(
      new HandoffEmitterStage(
        fetchImpl,
        join(outputRoot, "handoff.yaml"),
        join(outputRoot, "ack.json"),
        0,
      ),
    );
  try {
    await prepareSucceededRelease(ctx);
    ctx.autoRegisterSeoBot = true;
    process.env.SEO_BOT_URL = "https://seo-bot.example.com";
    process.env.SEO_BOT_API_KEY = "shared-test-key";
    const statePath = join(ctx.evidenceStore.rootDir, SEO_BOT_REGISTRATION_STATE_FILE);

    ctx.resume = false;
    await runner().run(ctx);
    assert.equal(calls, 1);
    assert.ok(existsSync(statePath), "the first run recorded registration as pending");
    assert.equal(await ctx.evidenceStore.readRegistrationAck(), undefined);
    assert.equal(buildRow(ctx.buildId).status, "success");

    resuming = true;
    const resume = async (): Promise<unknown> => {
      ctx.resume = true;
      // What the CLI decides when the operator does not repeat the flag.
      ctx.autoRegisterSeoBot = seoBotRegistrationOutstanding(ctx.evidenceStore.rootDir);
      ctx.stageResults = new Map();
      try {
        await runner().run(ctx);
      } catch (caught) {
        return caught;
      }
    };
    await options.damage?.({ ctx, statePath });
    await body({ ctx, statePath, calls: () => calls }, await resume(), resume);
  } finally {
    delete process.env.SEO_BOT_URL;
    delete process.env.SEO_BOT_API_KEY;
    cleanupContext(ctx);
    rmSync(outputRoot, { recursive: true, force: true });
  }
}

void test("WB-2: a resume with registration pending stores the acknowledgement and clears the pending record", async () => {
  await resumeAfterPending(
    (init) => Response.json(healthyAck(init), { status: 201 }),
    async ({ ctx, statePath, calls }, error) => {
      assert.equal(error, undefined);
      assert.equal(calls(), 2, "the resume posted the stored handoff once");
      assert.ok(await ctx.evidenceStore.readRegistrationAck());
      assert.ok(!existsSync(statePath), "the pending record is removed");
      assert.equal(buildRow(ctx.buildId).status, "success");
      // The stage was reused, not re-run: registration alone was retried.
      assert.deepEqual(
        stageRuns(ctx.buildId).map((row) => row.status),
        ["ok", "skipped"],
      );
    },
  );
});

void test("WB-2: a truncated pending record is registered again, not a resume conflict", async () => {
  await resumeAfterPending(
    (init) => Response.json(healthyAck(init), { status: 201 }),
    async ({ ctx, statePath, calls }, error) => {
      assert.equal(error, undefined);
      assert.equal(calls(), 2);
      assert.ok(await ctx.evidenceStore.readRegistrationAck());
      assert.ok(!existsSync(statePath));
    },
    { damage: ({ statePath }) => writeFileSync(statePath, '{"schema": "website-bot.seo') },
  );
});

void test("WB-2: a pending record left beside a matching acknowledgement is removed and not reported", async () => {
  let leftover = "";
  await resumeAfterPending(
    (init) => Response.json(healthyAck(init), { status: 201 }),
    async ({ ctx, statePath, calls }, error, resumeAgain) => {
      assert.equal(error, undefined);
      // The process stopped after storing the acknowledgement, before removing the record.
      writeFileSync(statePath, leftover);
      assert.equal(await seoBotOnboardingPending(ctx), undefined, "onboarding is complete");
      assert.equal(await resumeAgain(), undefined);
      assert.equal(calls(), 2, "an acknowledged handoff is not posted again");
      assert.ok(!existsSync(statePath));
    },
    {
      damage: ({ statePath }) => {
        leftover = readFileSync(statePath, "utf-8");
      },
    },
  );
});

void test("WB-2: a 409 on the resumed registration is a recorded stage failure and a failed build", async () => {
  await resumeAfterPending(
    () => new Response("a newer release is registered", { status: 409 }),
    async ({ ctx, calls }, error) => {
      assert.ok(error instanceof BuildError);
      assert.equal(error.code, "HANDOFF_EMIT_FAILED");
      assert.match(error.message, /\(409\)/);
      assert.equal(calls(), 2);
      const failure = (await ctx.evidenceStore.readFailure())?.value;
      assert.equal(failure?.stage, "handoff-emitter");
      assert.equal(failure?.code, "HANDOFF_EMIT_FAILED");
      assert.equal(ctx.stageResults.get("handoff-emitter")?.ok, false);
      const build = buildRow(ctx.buildId);
      assert.equal(build.status, "failed", "the build is finished, not left running");
      assert.equal(build.error_code, "HANDOFF_EMIT_FAILED");
      assert.equal(stageRuns(ctx.buildId).at(-1)?.status, "failed");
      assert.equal(await ctx.evidenceStore.readRegistrationAck(), undefined);
    },
  );
});

void test("a resume check that throws keeps the passed checkpoint, so completed external work is not redone", async () => {
  const ctx = fixtureContext();
  let runs = 0;
  let provider: "up" | "down" = "up";
  /** An external mutation whose completed state is verified against a provider. */
  const publish: Stage = {
    name: "client-source-publish",
    version: "1.0.0",
    evidence: { inputs: () => [], outputs: () => [], resumable: true, externalMutation: true },
    async canResume() {
      if (provider === "down") throw new TypeError("fetch failed");
      return true;
    },
    async run() {
      runs += 1;
    },
  };
  const run = async (resume: boolean): Promise<unknown> => {
    ctx.resume = resume;
    ctx.stageResults = new Map();
    try {
      await new PipelineRunner([], [publish.name]).register(publish).run(ctx);
    } catch (caught) {
      return caught;
    }
  };
  try {
    assert.equal(await run(false), undefined);
    provider = "down";
    assert.match(String(await run(true)), /fetch failed/);
    assert.equal(buildRow(ctx.buildId).status, "failed");
    assert.equal((await ctx.evidenceStore.readFailure())?.value.stage, publish.name);
    assert.equal((await ctx.evidenceStore.readCheckpoint(publish.name))?.status, "passed");

    provider = "up";
    assert.equal(await run(true), undefined);
    assert.equal(runs, 1, "the published source is not published again");
    const index = await ctx.evidenceStore.readIndex();
    assert.equal(index.failed_stage, undefined, "the reused stage clears its earlier failure");
    assert.equal(index.artifacts.failure, undefined);
    assert.equal(index.failure_history.length, 1);
  } finally {
    cleanupContext(ctx);
  }
});

void test("the CI report names every incomplete onboarding, damaged records included", async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-2-report-"));
  try {
    assert.deepEqual(onboardingReports(join(root, "absent")), []);
    for (const [build, body] of [
      ["a/one", '{"registration":"pending","reason":{"class":"unauthorized","http_status":403}}'],
      ["a/two", "{"],
    ] as const) {
      mkdirSync(join(root, build), { recursive: true });
      writeFileSync(join(root, build, SEO_BOT_REGISTRATION_STATE_FILE), body);
    }
    const reports = onboardingReports(root);
    assert.equal(reports.length, 2);
    assert.match(reports[0] ?? "", /a\/one: registration pending \(unauthorized, HTTP 403\)/);
    assert.match(reports[1] ?? "", /a\/two: .*unreadable/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  for (const workflow of ["build-site", "deploy-to-vercel", "provision-and-build-client"]) {
    const text = readFileSync(`.github/workflows/${workflow}.yml`, "utf-8");
    assert.match(text, /--auto-register-seo-bot/);
    assert.match(text, /if: always\(\)\n +run: node scripts\/report-seo-bot-onboarding\.mjs/);
    assert.match(text, /build\/evidence\/\*\*/);
  }
});
