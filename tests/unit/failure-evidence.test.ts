// L9_META: layer=source, role=tracked_file, status=active, version=1.0.0

import assert from "node:assert/strict";
import test from "node:test";
import {
  sanitizeEvidenceDetails,
  sanitizeEvidenceText,
} from "../../src/pipeline/evidence/EvidenceCanonicalizer.js";
import { recordToReference } from "../../src/pipeline/evidence/EvidenceReference.js";
import { checkpointDigest } from "../../src/pipeline/StageCheckpoint.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

// A token-shaped fixture assembled at run time, so no token-shaped literal is committed.
const FIXTURE_TOKEN = `ghp_${"A1b2C3d4E5f6".repeat(3)}`;

void test("sanitizes provider failures and persists failed evidence/checkpoint state", async () => {
  const ctx = fixtureContext();
  try {
    const message = sanitizeEvidenceText(`provider rejected token ${FIXTURE_TOKEN}`);
    const details = sanitizeEvidenceDetails({
      authorization: `Bearer ${FIXTURE_TOKEN}`,
      safe: "kept",
    }) as Record<string, unknown>;
    const failureRecord = await ctx.evidenceStore.writeFailure({
      schema: "website-bot.stage-failure/v2",
      buildId: ctx.buildId,
      clientId: ctx.clientId,
      stage: "credential-bound-stage",
      attempt: 1,
      code: "SOURCE_PUBLISH_FAILED",
      message,
      recoverable: false,
      inputEvidence: [],
      sanitizedDetails: details,
      failedAt: "2026-07-20T00:00:01.000Z",
    });
    const outputEvidence = [recordToReference(failureRecord)];
    await ctx.evidenceStore.writeCheckpoint({
      schema: "website-bot.stage-checkpoint/v2",
      buildId: ctx.buildId,
      clientId: ctx.clientId,
      stage: "credential-bound-stage",
      stageVersion: "1.0.0",
      attempt: 1,
      inputEvidence: [],
      outputEvidence,
      inputDigest: checkpointDigest([]),
      outputDigest: checkpointDigest(outputEvidence),
      status: "failed",
      startedAt: "2026-07-20T00:00:00.000Z",
      completedAt: "2026-07-20T00:00:01.000Z",
    });

    const failure = await ctx.evidenceStore.readFailure();
    assert.ok(failure);
    assert.ok(!failure.value.message.includes(FIXTURE_TOKEN), "the token is redacted");
    assert.match(failure.value.message, /\[REDACTED\]/);
    assert.equal(failure.value.sanitizedDetails?.authorization, "[REDACTED]");
    assert.equal(failure.value.sanitizedDetails?.safe, "kept");
    assert.equal(
      (await ctx.evidenceStore.readCheckpoint("credential-bound-stage"))?.status,
      "failed",
    );
    assert.equal((await ctx.evidenceStore.readIndex()).chain_status, "failed");
  } finally {
    cleanupContext(ctx);
  }
});
