// L9_META: layer=test, role=discoverability_local_proof, status=active, version=1.0.0
//
// Campaign 10 P-2 (gap D-2): local-proof is gated too. The discoverability
// gate judges the built dist/ in local-proof exactly as in the publishing
// modes: mandatory, after the build and its quality checks, before the release
// receipt, failing closed.

import assert from "node:assert/strict";
import test from "node:test";
import { buildFactoryExecutionPlan } from "../../src/pipeline/FactoryExecutionPlan.js";

// These plans are only inspected. This request pins no SEO-Bot content package, so every intent
// can plan on it.
const REALIZATION = {
  mode: "semantic-compiler" as const,
  requestPath: "semantic/sce-gdr-01/supplementalinsurancepros_com.compile-request.yaml",
};

const GATE = "discoverability-gate";

void test("P-2: local-proof runs the discoverability gate on the built dist, mandatory", () => {
  for (const buildIntent of ["COPY", "REDESIGN_IMPROVE"] as const) {
    const plan = buildFactoryExecutionPlan({
      mode: "local-proof",
      buildIntent,
      specPath: "fixtures/ci-test-spec.yaml",
      realization: REALIZATION,
    });
    const names = plan.stages.map((stage) => stage.name);
    const gate = names.indexOf(GATE);
    assert.ok(gate >= 0, `${buildIntent}: local-proof has no discoverability gate`);
    assert.ok(plan.mandatoryStages.includes(GATE), `${buildIntent}: gate is not mandatory`);
    assert.ok(gate > names.indexOf("site-build"), `${buildIntent}: gate before the build`);
    assert.ok(gate > names.indexOf("site-quality-check"), `${buildIntent}: gate before quality`);
    assert.ok(gate < names.indexOf("release-receipt"), `${buildIntent}: gate after the receipt`);
    // local-proof still publishes nothing.
    assert.ok(!names.includes("client-source-publish"), buildIntent);
    assert.ok(!names.includes("vercel-deploy"), buildIntent);
  }
});
