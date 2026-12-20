// L9_META: layer=test, role=c14_authoring_seam, status=active, version=1.0.0
//
// Campaign 14 PR 8: the authoring seam.
//  - The factory plan selects schema-constrained authoring only when a run asks, and only on the
//    compiler realization path (D-13 stays default-off).
//  - The authoring request lists every registered capability, so the author is told what it may
//    name, and names no implementation.
// Recorded provider replies only: no network, no spend (D-03).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { authoringCapabilities } from "../../scripts/generate-presentation-envelope.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { buildFactoryExecutionPlan } from "../../src/pipeline/FactoryExecutionPlan.js";
import {
  authoredPresentationOf,
  authorPresentationSpec,
  DesignIntelligenceStage,
} from "../../src/stages/DesignIntelligenceStage.js";
import { makeCtx, qapInput, replay } from "../fixtures/c11-authoring/m1.js";

const ROOT = join(import.meta.dirname, "..", "..");
const REGISTRY = JSON.parse(readFileSync(join(ROOT, "capabilities/registry.json"), "utf8")) as {
  capabilities: Record<string, { slot: string; accepts: string[]; motion_kinds?: string[] }>;
};
const REALIZATION = {
  mode: "semantic-compiler" as const,
  requestPath: "semantic/sce-gdr-02/ci-test-client.v1.compile-request.yaml",
};

function designStage(plan: { stages: { name: string }[] }): DesignIntelligenceStage {
  const stage = plan.stages.find((s) => s.name === "design-intelligence");
  assert.ok(stage instanceof DesignIntelligenceStage, "the plan has a design-intelligence stage");
  return stage;
}

test("the plan's design-intelligence stage authors nothing unless the run selects authoring", async () => {
  const plan = buildFactoryExecutionPlan({
    mode: "plan",
    specPath: "fixtures/ci-test-spec.yaml",
    realization: REALIZATION,
  });
  const { transport, requests } = replay();
  const ctx = makeCtx(transport);
  await designStage(plan).run(ctx);
  assert.equal(requests.length, 0, "no provider call without the selection");
  assert.equal(authoredPresentationOf(ctx), undefined);
});

test("a run that selects authoring on the compiler path authors through the plan's own stage", async () => {
  const plan = buildFactoryExecutionPlan({
    mode: "plan",
    specPath: "fixtures/ci-test-spec.yaml",
    realization: REALIZATION,
    presentationAuthoring: qapInput(),
  });
  const { transport, requests } = replay("valid.response.json");
  const ctx = makeCtx(transport);
  await designStage(plan).run(ctx);
  assert.equal(requests.length, 1, "one recorded authoring call");
  const authored = authoredPresentationOf(ctx);
  assert.ok(authored, "the plan's stage recorded the authored presentation");
  assert.equal(authored.specId, "quantumaipartners_com.authored-replay");
});

test("authoring without the compiler realization path is refused at plan time", () => {
  assert.throws(
    () =>
      buildFactoryExecutionPlan({
        mode: "plan",
        specPath: "fixtures/ci-test-spec.yaml",
        presentationAuthoring: qapInput(),
      }),
    // Refused either by the authoring guard or, once legacy assembly is retired (M5-RET-ASM), by
    // the plan's own realization requirement, which comes first. Either way nothing is authored.
    (error: unknown) =>
      error instanceof BuildError &&
      ((error.code === "VALIDATION_FAILED" &&
        /requires the compiler realization path/.test(error.message)) ||
        error.code === "LEGACY_REALIZATION_REFUSED"),
  );
});

test("the authoring request lists every registered capability and what it accepts, never an implementation", async () => {
  const { transport, requests } = replay("valid.response.json");
  await authorPresentationSpec(makeCtx(transport), qapInput());
  const body = requests[0] as { messages: Array<{ role: string; content: string }> };
  const user = JSON.parse(body.messages.find((m) => m.role === "user")?.content ?? "{}") as {
    capabilities?: Array<{ id: string; slot: string; accepts: string[]; motion_kinds?: string[] }>;
  };
  assert.ok(Array.isArray(user.capabilities), "the request carries the capability list");
  assert.deepEqual(user.capabilities, authoringCapabilities());
  const ids = Object.keys(REGISTRY.capabilities).sort();
  assert.deepEqual(
    user.capabilities.map((c) => c.id),
    ids,
    "every registered capability, in id order",
  );
  for (const capability of user.capabilities) {
    const entry = REGISTRY.capabilities[capability.id];
    assert.ok(entry);
    assert.equal(capability.slot, entry.slot);
    assert.deepEqual(capability.accepts, entry.accepts);
    assert.deepEqual(capability.motion_kinds, entry.motion_kinds);
  }
  assert.doesNotMatch(
    JSON.stringify(user.capabilities),
    /template|\.astro|component|qualification/i,
    "no implementation path reaches the author",
  );
});
