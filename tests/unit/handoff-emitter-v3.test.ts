// L9_META: layer=source, role=tracked_file, status=active, version=1.0.0

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { siteSpecFromDomainSpec } from "../../src/discoverability/site-spec.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { FileEvidenceStore } from "../../src/pipeline/evidence/FileEvidenceStore.js";
import { TerminalConvergenceStage } from "../../src/pipeline/FactoryExecutionPlan.js";
import type { StageCheckpoint } from "../../src/pipeline/StageCheckpoint.js";
import {
  HandoffEmitterStage,
  SEO_BOT_REGISTRATION_STATE_FILE,
  type SeoBotRegistrationPending,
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

async function prepareSucceededRelease(ctx: ReturnType<typeof fixtureContext>) {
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
  const deployment = fixtureDeploymentEvidence(ctx, publication, publicationRecord.sha256);
  await ctx.evidenceStore.writeDeployment(deployment);
  ctx.qualityEvidence = { seoBaseline: "skipped", visualQa: "passed" };
  ctx.visualQaPassed = true;
  await new ReleaseReceiptStage(() => new Date("2026-07-20T00:00:03.000Z")).run(ctx);
  await new ReleaseReceiptFinalizerStage().run(ctx);
  return { publication, deployment };
}

void test("emits handoff only from a succeeded persisted release bundle", async () => {
  const ctx = fixtureContext();
  const outputRoot = mkdtempSync(join(tmpdir(), "handoff-output-"));
  try {
    const { publication } = await prepareSucceededRelease(ctx);
    await new HandoffEmitterStage(
      fetch,
      join(outputRoot, "handoff.yaml"),
      join(outputRoot, "ack.json"),
    ).run(ctx);
    const stored = await ctx.evidenceStore.readHandoff();
    assert.ok(stored);
    assert.equal(stored?.site.repository.commit_sha, publication.commitSha);
    assert.equal(
      stored?.proof.receipt_id,
      (await ctx.evidenceStore.readReleaseReceipt())?.value.receipt_id,
    );
    assert.ok(existsSync(join(outputRoot, "handoff.yaml")));
    const yaml = parse(readFileSync(join(outputRoot, "handoff.yaml"), "utf-8")) as {
      contract_id?: string;
    };
    assert.equal(yaml.contract_id, stored?.contract_id);
  } finally {
    cleanupContext(ctx);
    rmSync(outputRoot, { recursive: true, force: true });
  }
});

void test("persists only an identity-matching SEO-Bot maintenance acknowledgement", async () => {
  const ctx = fixtureContext();
  const outputRoot = mkdtempSync(join(tmpdir(), "handoff-output-"));
  try {
    const { publication } = await prepareSucceededRelease(ctx);
    ctx.autoRegisterSeoBot = true;
    process.env.SEO_BOT_URL = "https://seo-bot.example.com";
    process.env.SEO_BOT_API_KEY = "shared-test-key";
    const fakeFetch = async (
      _input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      const contract = JSON.parse(String(init?.body)) as {
        client: { id: string };
        contract_id: string;
        integrity: { payload_digest: string };
        proof: { receipt_id: string };
        site: { repository: { full_name: string; branch: string; commit_sha: string } };
      };
      return Response.json({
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
      });
    };
    await new HandoffEmitterStage(
      fakeFetch,
      join(outputRoot, "handoff.yaml"),
      join(outputRoot, "ack.json"),
    ).run(ctx);
    const acknowledgement = await ctx.evidenceStore.readRegistrationAck();
    assert.equal(acknowledgement?.verified_commit_sha, publication.commitSha);
    assert.equal((await ctx.evidenceStore.readIndex()).chain_status, "handed_off");
  } finally {
    delete process.env.SEO_BOT_URL;
    delete process.env.SEO_BOT_API_KEY;
    cleanupContext(ctx);
    rmSync(outputRoot, { recursive: true, force: true });
  }
});

void test("rejects an acknowledgement for a different commit", async () => {
  const ctx = fixtureContext();
  const outputRoot = mkdtempSync(join(tmpdir(), "handoff-output-"));
  try {
    await prepareSucceededRelease(ctx);
    ctx.autoRegisterSeoBot = true;
    process.env.SEO_BOT_URL = "https://seo-bot.example.com";
    process.env.SEO_BOT_API_KEY = "shared-test-key";
    const fakeFetch = async (
      _input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      const contract = JSON.parse(String(init?.body)) as any;
      return Response.json({
        schema: "seo-bot.website-factory-registration-ack/v1",
        registered: true,
        maintenance_ready: true,
        client_id: contract.client.id,
        contract_id: contract.contract_id,
        contract_digest: contract.integrity.payload_digest,
        release_receipt_id: contract.proof.receipt_id,
        verified_repository: contract.site.repository.full_name,
        verified_branch: contract.site.repository.branch,
        verified_commit_sha: "f".repeat(40),
        probes: [
          { name: "a", ok: true },
          { name: "b", ok: true },
          { name: "c", ok: true },
          { name: "d", ok: true },
        ],
        acknowledged_at: "2026-07-20T00:00:04.000Z",
      });
    };
    await assert.rejects(
      () =>
        new HandoffEmitterStage(
          fakeFetch,
          join(outputRoot, "handoff.yaml"),
          join(outputRoot, "ack.json"),
        ).run(ctx),
      /different commit/,
    );
    assert.equal(await ctx.evidenceStore.readRegistrationAck(), undefined);
  } finally {
    delete process.env.SEO_BOT_URL;
    delete process.env.SEO_BOT_API_KEY;
    cleanupContext(ctx);
    rmSync(outputRoot, { recursive: true, force: true });
  }
});

// Campaign 10 P-3: the handoff carries the discoverability site spec the gate
// judged (siteSpecFromDomainSpec), so SEO-Bot onboards with no hand-written
// client config and its verifier judges the same spec.
void test("P-3: the handoff carries the gate's discoverability site spec, inside the digest", async () => {
  const ctx = fixtureContext();
  const outputRoot = mkdtempSync(join(tmpdir(), "handoff-output-"));
  try {
    await prepareSucceededRelease(ctx);
    await new HandoffEmitterStage(
      fetch,
      join(outputRoot, "handoff.yaml"),
      join(outputRoot, "ack.json"),
    ).run(ctx);
    const stored = await ctx.evidenceStore.readHandoff();
    assert.ok(stored);
    const expected = JSON.parse(JSON.stringify(siteSpecFromDomainSpec(ctx.domainSpec)));
    assert.deepEqual(stored.discoverability_site_spec, expected);
    assert.equal(stored.discoverability_site_spec?.schema, "l9.discoverability-site-spec/v1");
  } finally {
    cleanupContext(ctx);
    rmSync(outputRoot, { recursive: true, force: true });
  }
});

// WB-2 (WB-SB-CONVERGENCE-01): a released site stays released when SEO-Bot
// registration does not complete. Onboarding is recorded as incomplete beside
// the handoff evidence; no acknowledgement is ever manufactured.

const TEST_KEY = "shared-test-key";
type FetchImpl = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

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

/** A fetch that answers from `respond` and counts its calls. */
function countingFetch(
  respond: (call: number, init?: RequestInit) => Response | Promise<Response>,
): {
  fetchImpl: FetchImpl;
  calls: () => number;
} {
  let calls = 0;
  return {
    fetchImpl: async (_input, init) => {
      calls += 1;
      return respond(calls, init);
    },
    calls: () => calls,
  };
}

interface RegistrationRun {
  ctx: ReturnType<typeof fixtureContext>;
  stage: HandoffEmitterStage;
  statePath: string;
  pending: () => SeoBotRegistrationPending | undefined;
}

/** Run the emitter with auto-registration against `fetchImpl`; `body` sees the result. */
async function withRegistration(
  fetchImpl: FetchImpl,
  body: (run: RegistrationRun, error: unknown) => Promise<void>,
  options: { env?: boolean } = {},
): Promise<void> {
  const ctx = fixtureContext();
  const outputRoot = mkdtempSync(join(tmpdir(), "handoff-output-"));
  try {
    await prepareSucceededRelease(ctx);
    ctx.autoRegisterSeoBot = true;
    if (options.env !== false) {
      process.env.SEO_BOT_URL = "https://seo-bot.example.com";
      process.env.SEO_BOT_API_KEY = TEST_KEY;
    }
    const stage = new HandoffEmitterStage(
      fetchImpl,
      join(outputRoot, "handoff.yaml"),
      join(outputRoot, "ack.json"),
      0,
    );
    const statePath = join(ctx.evidenceStore.rootDir, SEO_BOT_REGISTRATION_STATE_FILE);
    let error: unknown;
    try {
      await stage.run(ctx);
    } catch (caught) {
      error = caught;
    }
    await body(
      {
        ctx,
        stage,
        statePath,
        pending: () =>
          existsSync(statePath)
            ? (JSON.parse(readFileSync(statePath, "utf-8")) as SeoBotRegistrationPending)
            : undefined,
      },
      error,
    );
  } finally {
    delete process.env.SEO_BOT_URL;
    delete process.env.SEO_BOT_API_KEY;
    cleanupContext(ctx);
    rmSync(outputRoot, { recursive: true, force: true });
  }
}

/** The run completed, the handoff is persisted, and onboarding is recorded as pending. */
async function assertPending(
  run: RegistrationRun,
  error: unknown,
  expected: { class: string; http_status?: number; attempts: number },
): Promise<SeoBotRegistrationPending> {
  assert.equal(error, undefined, "a pending registration does not fail the stage");
  const handoff = await run.ctx.evidenceStore.readHandoff();
  assert.ok(handoff, "the handoff is persisted before registration");
  assert.equal(await run.ctx.evidenceStore.readRegistrationAck(), undefined);
  const pending = run.pending();
  assert.ok(pending, "the pending state is recorded beside the handoff evidence");
  assert.equal(pending.onboarding, "incomplete");
  if (expected.class !== "maintenance_not_ready") {
    // SEO-Bot never accepted the handoff: nothing is claimed.
    assert.equal(pending.registration, "pending");
    assert.equal(pending.seo_bot_response, undefined);
  }
  assert.equal(pending.contract_id, handoff.contract_id);
  assert.equal(pending.contract_digest, handoff.integrity.payload_digest);
  assert.equal(pending.reason.class, expected.class);
  assert.equal(pending.reason.http_status, expected.http_status);
  assert.equal(pending.attempts, expected.attempts);
  assert.ok(!readFileSync(run.statePath, "utf-8").includes(TEST_KEY));
  assert.deepEqual(run.stage.evidence.outputs(run.ctx), ["handoff"]);
  assert.equal((await run.ctx.evidenceStore.readIndex()).chain_status, "released");
  return pending;
}

void test("WB-2: missing registration env records pending without a request", async () => {
  const { fetchImpl, calls } = countingFetch(() => Response.json({}));
  await withRegistration(
    fetchImpl,
    async (run, error) => {
      await assertPending(run, error, { class: "registration_env_missing", attempts: 0 });
      assert.equal(calls(), 0);
    },
    { env: false },
  );
});

void test("WB-2: an offline SEO-Bot is retried once, then recorded as pending", async () => {
  const { fetchImpl, calls } = countingFetch(() => {
    throw new TypeError("fetch failed");
  });
  await withRegistration(fetchImpl, async (run, error) => {
    const pending = await assertPending(run, error, { class: "transport_error", attempts: 2 });
    assert.match(pending.reason.detail, /fetch failed/);
    assert.equal(calls(), 2);
  });
});

void test("WB-2: a registration timeout is recorded as pending without a retry", async () => {
  const { fetchImpl, calls } = countingFetch(() => {
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  });
  await withRegistration(fetchImpl, async (run, error) => {
    await assertPending(run, error, { class: "timeout", attempts: 1 });
    assert.equal(calls(), 1);
  });
});

void test("WB-2: a 503 is retried once, then recorded as pending", async () => {
  const { fetchImpl, calls } = countingFetch(
    () => new Response("registration not configured", { status: 503 }),
  );
  await withRegistration(fetchImpl, async (run, error) => {
    const pending = await assertPending(run, error, {
      class: "server_error",
      http_status: 503,
      attempts: 2,
    });
    assert.match(pending.reason.detail, /registration not configured/);
    assert.equal(calls(), 2);
  });
});

void test("WB-2: a 503 that clears on the retry is acknowledged", async () => {
  const { fetchImpl, calls } = countingFetch((call, init) =>
    call === 1 ? new Response("warming up", { status: 503 }) : Response.json(healthyAck(init)),
  );
  await withRegistration(fetchImpl, async (run, error) => {
    assert.equal(error, undefined);
    assert.equal(calls(), 2);
    assert.ok(await run.ctx.evidenceStore.readRegistrationAck());
    assert.equal(run.pending(), undefined);
  });
});

void test("WB-2: a 401 is recorded as pending and never records the API key", async () => {
  const { fetchImpl, calls } = countingFetch(
    () =>
      new Response(JSON.stringify({ registered: false, error: `unauthorized ${TEST_KEY}` }), {
        status: 401,
      }),
  );
  await withRegistration(fetchImpl, async (run, error) => {
    const pending = await assertPending(run, error, {
      class: "unauthorized",
      http_status: 401,
      attempts: 1,
    });
    assert.equal(calls(), 1);
    assert.ok(!JSON.stringify(pending).includes(TEST_KEY));
    assert.ok(!JSON.stringify(pending).includes("Bearer"));
  });
});

void test("WB-2: a 202 maintenance-not-ready answer is pending, never an acknowledgement", async () => {
  const { fetchImpl, calls } = countingFetch(() =>
    Response.json(
      {
        registered: true,
        maintenance_ready: false,
        clientId: "client-row-1",
        error: "REPOSITORY_UNREADABLE",
        probes: [{ name: "repository", ok: false }],
      },
      { status: 202 },
    ),
  );
  await withRegistration(fetchImpl, async (run, error) => {
    const pending = await assertPending(run, error, {
      class: "maintenance_not_ready",
      http_status: 202,
      attempts: 1,
    });
    assert.match(pending.reason.detail, /REPOSITORY_UNREADABLE/);
    assert.equal(calls(), 1);
    // SEO-Bot said the client is registered; the record says exactly that.
    assert.equal(pending.registration, "registered");
    assert.ok(!("surveillance_active" in pending), "no answer reports surveillance");
    assert.deepEqual(pending.seo_bot_response, { registered: true, maintenance_ready: false });
  });
});

void test("WB-2: a 202 not-ready answer that does not say registered claims no registration", async () => {
  const { fetchImpl } = countingFetch(() =>
    Response.json({ maintenance_ready: false, error: "REPOSITORY_UNREADABLE" }, { status: 202 }),
  );
  await withRegistration(fetchImpl, async (run, error) => {
    const pending = await assertPending(run, error, {
      class: "maintenance_not_ready",
      http_status: 202,
      attempts: 1,
    });
    assert.equal(pending.registration, "pending");
    assert.deepEqual(pending.seo_bot_response, { registered: false, maintenance_ready: false });
  });
});

/**
 * After an answer about another handoff this build still owes its own registration, so a resume
 * retries it. Nothing the answer said is taken over.
 */
function assertRegistrationOwed(run: RegistrationRun): void {
  const pending = run.pending();
  assert.equal(pending?.reason.class, "answer_invalid");
  assert.equal(pending?.registration, "pending");
  assert.equal(pending?.seo_bot_response, undefined);
}

for (const field of ["client_id", "contract_id", "contract_digest"])
  void test(`WB-2: a 202 not-ready answer for another ${field} is a hard failure`, async () => {
    const { fetchImpl } = countingFetch((_call, init) =>
      Response.json(
        { ...healthyAck(init), maintenance_ready: false, [field]: "another" },
        { status: 202 },
      ),
    );
    await withRegistration(fetchImpl, async (run, error) => {
      assert.ok(error instanceof BuildError);
      assert.equal(error.code, "HANDOFF_ACK_MISMATCH");
      assert.match(error.message, new RegExp(field));
      assertRegistrationOwed(run);
    });
  });

void test("WB-2: a new handoff still pending is released, not handed_off on an older acknowledgement", async () => {
  let online = true;
  const { fetchImpl } = countingFetch((_call, init) =>
    online
      ? Response.json(healthyAck(init), { status: 201 })
      : new Response("down", { status: 503 }),
  );
  await withRegistration(fetchImpl, async (run, error) => {
    assert.equal(error, undefined);
    const store = run.ctx.evidenceStore;
    assert.equal((await store.readIndex()).chain_status, "handed_off");

    online = false;
    run.ctx.domainSpec.business_name = `${run.ctx.domainSpec.business_name} Renamed`;
    const rerun = new HandoffEmitterStage(
      fetchImpl,
      run.statePath.replace(/[^/]+$/, "h.yaml"),
      run.statePath.replace(/[^/]+$/, "a.json"),
      0,
    );
    await rerun.run(run.ctx);
    assert.ok(run.pending());
    assert.equal(await store.readRegistrationAck(), undefined);
    assert.equal((await store.readIndex()).chain_status, "released");
    // Rebuilding the index from disk does not bring the retired answer back.
    assert.equal((await store.repairIndex()).chain_status, "released");
  });
});

void test("WB-2: a full re-run of an acknowledged build does not post again", async () => {
  let superseded = false;
  const { fetchImpl, calls } = countingFetch((_call, init) =>
    superseded
      ? new Response("a newer release is registered", { status: 409 })
      : Response.json(healthyAck(init), { status: 201 }),
  );
  await withRegistration(fetchImpl, async (run, error) => {
    assert.equal(error, undefined);
    assert.equal(calls(), 1);
    const acknowledgement = await run.ctx.evidenceStore.readRegistrationAck();
    assert.ok(acknowledgement);
    const handoff = await run.ctx.evidenceStore.readHandoff();

    // SEO-Bot has since registered a newer release and would answer 409.
    superseded = true;
    const rerun = new HandoffEmitterStage(fetchImpl, run.statePath.replace(/[^/]+$/, "h.yaml"));
    await rerun.run(run.ctx);
    assert.equal(calls(), 1, "the stored acknowledgement stands; nothing is posted");
    assert.deepEqual(await run.ctx.evidenceStore.readHandoff(), handoff);
    assert.deepEqual(await run.ctx.evidenceStore.readRegistrationAck(), acknowledgement);
    assert.deepEqual(rerun.evidence.outputs(run.ctx), ["handoff", "registration_ack"]);

    // A changed identity seals a new handoff the stored ack does not cover: it is posted.
    run.ctx.domainSpec.business_name = `${run.ctx.domainSpec.business_name} Renamed`;
    await assert.rejects(
      () =>
        new HandoffEmitterStage(fetchImpl, run.statePath.replace(/[^/]+$/, "h.yaml")).run(run.ctx),
      (caught: unknown) => caught instanceof BuildError && caught.code === "HANDOFF_EMIT_FAILED",
    );
    assert.equal(calls(), 2);
  });
});

void test("WB-2: an identity-mismatched acknowledgement stays a hard failure", async () => {
  const { fetchImpl } = countingFetch((_call, init) =>
    Response.json({ ...healthyAck(init), contract_digest: "0".repeat(64) }, { status: 201 }),
  );
  await withRegistration(fetchImpl, async (run, error) => {
    assert.ok(error instanceof BuildError);
    assert.equal(error.code, "HANDOFF_ACK_MISMATCH");
    assert.equal(await run.ctx.evidenceStore.readRegistrationAck(), undefined);
    assertRegistrationOwed(run);
  });
});

void test("WB-2: a 422 rejection of the handoff stays a hard failure", async () => {
  const { fetchImpl, calls } = countingFetch(
    () => new Response(`invalid handoff ${TEST_KEY}`, { status: 422 }),
  );
  await withRegistration(fetchImpl, async (run, error) => {
    assert.ok(error instanceof BuildError);
    assert.equal(error.code, "HANDOFF_EMIT_FAILED");
    assert.match(error.message, /\(422\)/);
    assert.ok(!error.message.includes(TEST_KEY));
    assert.equal(calls(), 1);
    assert.equal(run.pending(), undefined);
    assert.equal(await run.ctx.evidenceStore.readRegistrationAck(), undefined);
  });
});

void test("WB-2: a healthy 201 acknowledgement is stored and declared as before", async () => {
  const { fetchImpl, calls } = countingFetch((_call, init) =>
    Response.json(healthyAck(init), { status: 201 }),
  );
  await withRegistration(fetchImpl, async (run, error) => {
    assert.equal(error, undefined);
    assert.equal(calls(), 1);
    assert.ok(await run.ctx.evidenceStore.readRegistrationAck());
    assert.equal(run.pending(), undefined);
    assert.deepEqual(run.stage.evidence.outputs(run.ctx), ["handoff", "registration_ack"]);
    assert.equal((await run.ctx.evidenceStore.readIndex()).chain_status, "handed_off");
  });
});

void test("WB-2: a re-run reuses the sealed handoff and re-seals only on changed identity", async () => {
  const ctx = fixtureContext();
  const outputRoot = mkdtempSync(join(tmpdir(), "handoff-output-"));
  const emit = () =>
    new HandoffEmitterStage(
      fetch,
      join(outputRoot, "handoff.yaml"),
      join(outputRoot, "ack.json"),
    ).run(ctx);
  try {
    await prepareSucceededRelease(ctx);
    await emit();
    const first = await ctx.evidenceStore.readHandoff();
    assert.ok(first);
    const firstReference = await ctx.evidenceStore.referenceFor("handoff");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await emit();
    const second = await ctx.evidenceStore.readHandoff();
    assert.equal(second?.emitted_at, first.emitted_at);
    assert.equal(second?.integrity.payload_digest, first.integrity.payload_digest);
    assert.deepEqual(await ctx.evidenceStore.referenceFor("handoff"), firstReference);
    ctx.domainSpec.business_name = `${ctx.domainSpec.business_name} Renamed`;
    await emit();
    const third = await ctx.evidenceStore.readHandoff();
    assert.equal(third?.contract_id, first.contract_id);
    assert.notEqual(third?.integrity.payload_digest, first.integrity.payload_digest);
  } finally {
    cleanupContext(ctx);
    rmSync(outputRoot, { recursive: true, force: true });
  }
});

void test("WB-2: a resume with pending registration retries only registration", async () => {
  let healthy = false;
  const { fetchImpl, calls } = countingFetch((_call, init) =>
    healthy
      ? Response.json(healthyAck(init), { status: 201 })
      : new Response("unauthorized", { status: 403 }),
  );
  await withRegistration(fetchImpl, async (run, error) => {
    await assertPending(run, error, { class: "unauthorized", http_status: 403, attempts: 1 });
    const handoff = await run.ctx.evidenceStore.readHandoff();
    const reference = await run.ctx.evidenceStore.referenceFor("handoff");
    const checkpoint = {} as StageCheckpoint;

    // Still unauthorized: the resume holds, onboarding stays incomplete.
    assert.equal(await run.stage.canResume(run.ctx, checkpoint), true);
    assert.equal(calls(), 2);
    assert.ok(run.pending());
    assert.equal(await run.ctx.evidenceStore.readRegistrationAck(), undefined);

    healthy = true;
    assert.equal(await run.stage.canResume(run.ctx, checkpoint), true);
    assert.equal(calls(), 3);
    assert.ok(await run.ctx.evidenceStore.readRegistrationAck());
    assert.equal(run.pending(), undefined);
    // The handoff was neither rebuilt nor rewritten.
    assert.deepEqual(await run.ctx.evidenceStore.readHandoff(), handoff);
    assert.deepEqual(await run.ctx.evidenceStore.referenceFor("handoff"), reference);

    // Acknowledged: a further resume makes no request.
    assert.equal(await run.stage.canResume(run.ctx, checkpoint), true);
    assert.equal(calls(), 3);
  });
});

void test("WB-2: convergence accepts a pending registration but not a missing handoff", async () => {
  const converge = (ctx: ReturnType<typeof fixtureContext>) =>
    new TerminalConvergenceStage("end-to-end", [], []).run(ctx);
  const { fetchImpl } = countingFetch(() => new Response("down", { status: 500 }));
  await withRegistration(fetchImpl, async (run, error) => {
    await assertPending(run, error, { class: "server_error", http_status: 500, attempts: 1 });
    await converge(run.ctx);
    // Neither an acknowledgement nor a recorded pending state: not converged.
    rmSync(run.statePath);
    await assert.rejects(() => converge(run.ctx), /acknowledgement or a recorded pending/);
  });

  const ctx = fixtureContext();
  try {
    await prepareSucceededRelease(ctx);
    ctx.autoRegisterSeoBot = true;
    writeFileSync(
      join(ctx.evidenceStore.rootDir, SEO_BOT_REGISTRATION_STATE_FILE),
      JSON.stringify({ registration: "pending" }),
    );
    await assert.rejects(() => converge(ctx), /requires persisted handoff evidence/);
  } finally {
    cleanupContext(ctx);
  }
});

// WB-4: contracts/website-factory-handoff.v3.schema.json is closed at the root
// (additionalProperties: false) and did not declare discoverability_site_spec,
// which the stage always emits, so no emitted handoff satisfied the pack
// schema. The installed ajv (6.x, transitive) cannot load draft 2020-12, so the
// emitted handoff is checked by this walker over exactly the keywords the
// schema uses; an unknown keyword fails the test instead of being skipped.
type Schema = Record<string, unknown>;
const HANDLED_KEYWORDS = new Set([
  "$schema",
  "$id",
  "title",
  "description",
  "type",
  "const",
  "enum",
  "required",
  "properties",
  "additionalProperties",
  "items",
  "minItems",
  "maxItems",
  "uniqueItems",
  "minLength",
  "maxLength",
  "pattern",
  "format",
  "allOf",
  "contains",
  "minContains",
]);

function typeMatches(type: unknown, value: unknown): boolean {
  if (type === "object")
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  if (type === "array") return Array.isArray(value);
  return typeof value === type;
}

function checkFormat(format: unknown, value: string, path: string): string[] {
  if (format === "date-time")
    return Number.isNaN(Date.parse(value)) ? [`${path} is not a date-time`] : [];
  if (format === "uri") return URL.canParse(value) ? [] : [`${path} is not a uri`];
  return [`${path} uses unhandled format ${String(format)}`];
}

function checkString(schema: Schema, value: string, path: string): string[] {
  const errors: string[] = [];
  if (typeof schema.minLength === "number" && value.length < schema.minLength)
    errors.push(`${path} is shorter than ${schema.minLength}`);
  if (typeof schema.maxLength === "number" && value.length > schema.maxLength)
    errors.push(`${path} is longer than ${schema.maxLength}`);
  if (typeof schema.pattern === "string" && !new RegExp(schema.pattern, "u").test(value))
    errors.push(`${path} does not match ${schema.pattern}`);
  if (schema.format !== undefined) errors.push(...checkFormat(schema.format, value, path));
  return errors;
}

function checkArray(schema: Schema, value: unknown[], path: string): string[] {
  const errors: string[] = [];
  if (typeof schema.minItems === "number" && value.length < schema.minItems)
    errors.push(`${path} has fewer than ${schema.minItems} items`);
  if (typeof schema.maxItems === "number" && value.length > schema.maxItems)
    errors.push(`${path} has more than ${schema.maxItems} items`);
  if (
    schema.uniqueItems === true &&
    new Set(value.map((v) => JSON.stringify(v))).size !== value.length
  )
    errors.push(`${path} has duplicate items`);
  if (schema.items !== undefined)
    value.forEach((item, index) => {
      errors.push(...schemaErrors(schema.items as Schema, item, `${path}[${index}]`));
    });
  if (schema.contains !== undefined) {
    const matches = value.filter(
      (item) => schemaErrors(schema.contains as Schema, item, path).length === 0,
    ).length;
    if (matches < (typeof schema.minContains === "number" ? schema.minContains : 1))
      errors.push(`${path} does not contain ${JSON.stringify(schema.contains)}`);
  }
  return errors;
}

function checkObject(schema: Schema, value: Record<string, unknown>, path: string): string[] {
  const errors: string[] = [];
  const properties = (schema.properties ?? {}) as Record<string, Schema>;
  for (const key of (schema.required ?? []) as string[])
    if (!(key in value)) errors.push(`${path}.${key} is required`);
  for (const [key, child] of Object.entries(value)) {
    if (key in properties) errors.push(...schemaErrors(properties[key], child, `${path}.${key}`));
    else if (schema.additionalProperties === false) errors.push(`${path}.${key} is not allowed`);
  }
  return errors;
}

function schemaErrors(schema: Schema, value: unknown, path: string): string[] {
  const errors: string[] = [];
  for (const keyword of Object.keys(schema))
    if (!HANDLED_KEYWORDS.has(keyword)) errors.push(`${path}: unhandled keyword ${keyword}`);
  if ("const" in schema && value !== schema.const)
    errors.push(`${path} must be ${JSON.stringify(schema.const)}`);
  if (Array.isArray(schema.enum) && !schema.enum.includes(value))
    errors.push(`${path} is not one of ${JSON.stringify(schema.enum)}`);
  if (schema.type !== undefined && !typeMatches(schema.type, value))
    return [...errors, `${path} must be ${String(schema.type)}`];
  for (const part of (schema.allOf ?? []) as Schema[])
    errors.push(...schemaErrors(part, value, path));
  if (typeof value === "string") errors.push(...checkString(schema, value, path));
  else if (Array.isArray(value)) errors.push(...checkArray(schema, value, path));
  else if (value && typeof value === "object")
    errors.push(...checkObject(schema, value as Record<string, unknown>, path));
  return errors;
}

const HANDOFF_SCHEMA = JSON.parse(
  readFileSync("contracts/website-factory-handoff.v3.schema.json", "utf-8"),
) as Schema;

void test("WB-4: an emitted handoff carrying discoverability_site_spec satisfies the pack schema", async () => {
  const ctx = fixtureContext();
  const outputRoot = mkdtempSync(join(tmpdir(), "handoff-output-"));
  try {
    await prepareSucceededRelease(ctx);
    await new HandoffEmitterStage(
      fetch,
      join(outputRoot, "handoff.yaml"),
      join(outputRoot, "ack.json"),
    ).run(ctx);
    const stored = JSON.parse(JSON.stringify(await ctx.evidenceStore.readHandoff())) as Record<
      string,
      unknown
    >;
    assert.ok(stored.discoverability_site_spec, "the stage emits the site spec");
    assert.deepEqual(schemaErrors(HANDOFF_SCHEMA, stored, "handoff"), []);

    // The schema stays closed: an undeclared field is still refused, at the
    // root and inside the site spec, and a wrong spec schema id is refused.
    assert.deepEqual(schemaErrors(HANDOFF_SCHEMA, { ...stored, extra: 1 }, "handoff"), [
      "handoff.extra is not allowed",
    ]);
    const spec = stored.discoverability_site_spec as Record<string, unknown>;
    assert.deepEqual(
      schemaErrors(
        HANDOFF_SCHEMA,
        { ...stored, discoverability_site_spec: { ...spec, search_console_property: "x" } },
        "handoff",
      ),
      ["handoff.discoverability_site_spec.search_console_property is not allowed"],
    );
    assert.deepEqual(
      schemaErrors(
        HANDOFF_SCHEMA,
        { ...stored, discoverability_site_spec: { ...spec, schema: "other/v1" } },
        "handoff",
      ),
      ['handoff.discoverability_site_spec.schema must be "l9.discoverability-site-spec/v1"'],
    );
  } finally {
    cleanupContext(ctx);
    rmSync(outputRoot, { recursive: true, force: true });
  }
});

void test("WB-4: the committed handoff example satisfies the pack schema", () => {
  const example = JSON.parse(
    readFileSync("contracts/website-factory-handoff.v3.example.json", "utf-8"),
  ) as unknown;
  assert.deepEqual(schemaErrors(HANDOFF_SCHEMA, example, "example"), []);
});

void test("the shared golden release satisfies the pack schema, which stays closed around it", () => {
  const golden = JSON.parse(
    readFileSync("contracts/golden/improvement-release.handoff.json", "utf-8"),
  ) as Record<string, Record<string, unknown>>;
  assert.deepEqual(schemaErrors(HANDOFF_SCHEMA, golden, "golden"), []);
  const keyed = { ...golden, analytics: { ...golden.analytics, api_key: "x" } };
  assert.deepEqual(schemaErrors(HANDOFF_SCHEMA, keyed, "golden"), [
    "golden.analytics.api_key is not allowed",
  ]);
});

void test("a declared geography satisfies the pack schema, which refuses an invented field", () => {
  const golden = JSON.parse(
    readFileSync("contracts/golden/improvement-release.handoff.json", "utf-8"),
  ) as Record<string, unknown>;
  const geography = {
    schema: "l9.client-geography/v1",
    service_area_model: "local",
    countries: ["US"],
    primary_state: "NC",
    states_served: ["NC"],
    primary_city: { city: "Charlotte", state: "NC" },
    service_areas: [{ name: "Lake Wylie" }, { name: "Gastonia", state: "NC" }],
    physical_locations: [],
    source_refs: ["domain_spec:business_facts.service_areas"],
  };
  const errors = (changes: Record<string, unknown>) =>
    schemaErrors(HANDOFF_SCHEMA, { ...golden, geography: { ...geography, ...changes } }, "handoff");
  assert.deepEqual(errors({}), []);
  assert.deepEqual(errors({ office: "x" }), ["handoff.geography.office is not allowed"]);
  assert.equal(errors({ service_area_model: "nationwide" }).length, 1);
  assert.equal(errors({ states_served: ["Tennessee"] }).length, 1);
  assert.equal(errors({ physical_locations: [{ city: "{{ADDRESS}}", state: "NC" }] }).length, 1);
});

/** The handoff the emitter writes for a spec with these declarations. */
async function emittedHandoff(overrides: Parameters<typeof fixtureContext>[0]) {
  const ctx = fixtureContext(overrides);
  const outputRoot = mkdtempSync(join(tmpdir(), "handoff-output-"));
  try {
    await prepareSucceededRelease(ctx);
    const path = join(outputRoot, "handoff.yaml");
    await new HandoffEmitterStage(fetch, path, join(outputRoot, "ack.json")).run(ctx);
    const handoff = parse(readFileSync(path, "utf-8"));
    return { handoff, errors: schemaErrors(HANDOFF_SCHEMA, handoff, "handoff") };
  } finally {
    cleanupContext(ctx);
    rmSync(outputRoot, { recursive: true, force: true });
  }
}

void test("a state-based client's nine states reach SEO-Bot, and no office is invented", async () => {
  const states = ["TN", "KY", "VA", "NC", "GA", "AL", "MS", "AR", "MO"];
  const { handoff, errors } = await emittedHandoff({
    geography: { primary_state: "TN", states },
    business_facts: { service_area_model: "state_based" },
  });
  assert.deepEqual(errors, []);
  assert.equal(handoff.geography.service_area_model, "state_based");
  assert.deepEqual(handoff.geography.states_served, states);
  assert.deepEqual(handoff.geography.physical_locations, []);
  assert.equal(handoff.client.state, "TN");
});

void test("a city client's place and target pages reach SEO-Bot as declared", async () => {
  const base = fixtureContext();
  const [home, other] = base.domainSpec.routes;
  cleanupContext(base);
  const { handoff, errors } = await emittedHandoff({
    geography: { primary_state: "NC", states: ["NC"] },
    business_facts: {
      service_area_model: "local",
      locality: "Charlotte, NC",
      service_areas: ["Charlotte, NC", "Ballantyne"],
    },
    seo_contract: {
      ...base.domainSpec.seo_contract,
      target_keywords: ["roof repair", "roofers"],
      route_targets: [
        {
          cluster_name: "repair",
          intent: "commercial",
          keywords: ["Roof Repair"],
          target_page: other.slug,
        },
      ],
    },
  });
  assert.notEqual(home.slug, other.slug);
  assert.deepEqual(errors, []);
  assert.deepEqual(handoff.geography.primary_city, { city: "Charlotte", state: "NC" });
  assert.deepEqual(handoff.geography.service_areas, [
    { name: "Charlotte", state: "NC" },
    { name: "Ballantyne" },
  ]);
  assert.deepEqual(handoff.geography.physical_locations, []);
  assert.equal(handoff.client.city, "Charlotte");
  assert.deepEqual(handoff.seo.target_keywords, [
    { keyword: "roof repair", priority: "medium", target_page: other.slug },
    { keyword: "roofers", priority: "medium" },
  ]);
});

void test("without declared keywords no state is appended to what is tracked", async () => {
  const base = fixtureContext();
  cleanupContext(base);
  const { target_keywords: _none, ...contract } = base.domainSpec.seo_contract ?? {};
  const tracked = async (facts: Record<string, string[]>) =>
    (
      await emittedHandoff({
        geography: { primary_state: "US", states: ["US"] },
        business_facts: facts,
        seo_contract: contract as typeof base.domainSpec.seo_contract,
      })
    ).handoff;
  const offers = await tracked({ service_lines: ["AI strategy", "AI strategy", "Automation"] });
  assert.deepEqual(
    offers.seo.target_keywords.map((item: { keyword: string }) => item.keyword),
    ["AI strategy", "Automation"],
  );
  assert.equal(offers.client.state, undefined);
  const titles = await tracked({});
  assert.deepEqual(
    titles.seo.target_keywords.map((item: { keyword: string }) => item.keyword),
    base.domainSpec.routes.map((route) => route.title),
  );
});
