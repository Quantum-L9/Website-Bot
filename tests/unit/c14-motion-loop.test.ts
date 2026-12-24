// L9_META: layer=test, role=c14_motion_learning_loop, status=active, version=1.0.0
//
// Campaign 14 PR 6: motion in the learning loop, and the authoring seam.
//  - A motion-probe finding becomes an observed finding of the "motion" evaluator, in an existing
//    quality dimension, repaired in presentation semantics.
//  - Each motion check has a bounded mutation that changes only a scene's closed tokens, and every
//    candidate it makes still validates.
//  - A presentation this run authored replaces the committed one in the run's compile request.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { validatePresentationSpec } from "../../scripts/generate-presentation-envelope.js";
import {
  mutationById,
  mutationsFor,
  type SpecObject,
} from "../../src/campaigns/presentation-mutations.js";
import { observeCandidate } from "../../src/campaigns/site-quality-dimensions.js";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import {
  buildRunRequest,
  type RunRequestTemplate,
} from "../../src/realization/runCompileRequest.js";
import {
  authoredPresentationOf,
  DesignIntelligenceStage,
} from "../../src/stages/DesignIntelligenceStage.js";
import { MOTION_CHECK_IDS } from "../../src/validation/motion-probe.js";
import { makeCtx, qapInput, replay } from "../fixtures/c11-authoring/m1.js";
import { QAP_SPEC, qapContentPackage } from "../fixtures/c11-compiler-realization/runInputs.js";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf-8");
const schema = JSON.parse(read("schemas/presentation-spec.schema.json")) as Record<string, unknown>;
const plumbing = () =>
  parse(
    read("semantic/sce-gdr-02/presentation/replay-plumbing.v1.presentation.yaml"),
  ) as SpecObject;

test("a motion finding is an observed finding of the motion evaluator, repaired in presentation", () => {
  const observation = observeCandidate({
    candidate_id: "c",
    expected: { routes: ["/"] },
    layout: null,
    siteQuality: null,
    evidence: null,
    motion: {
      status: "FAIL",
      errors: [],
      routes: [{ route: "/", viewport: { name: "desktop" } }],
      findings: [
        {
          check: "motion-covers-cta",
          route: "/",
          viewport: "desktop",
          section_index: 2,
          capability: "layered-parallax",
          message: "covered",
        },
      ],
    },
  });
  assert.equal(observation.ran.motion, true);
  assert.deepEqual(
    observation.findings.map((f) => [f.source, f.check, f.dimension, f.layer]),
    [["motion", "motion-covers-cta", "conversion.primary_cta", "PRESENTATION"]],
  );
  assert.equal(
    observeCandidate({
      candidate_id: "c",
      expected: { routes: ["/"] },
      layout: null,
      siteQuality: null,
      evidence: null,
    }).ran.motion,
    false,
    "a candidate measured before the probe existed did not run it",
  );
});

test("every motion mutation changes only scene tokens, and every candidate still validates", () => {
  for (const id of ["scene-intensity-step-down", "parallax-to-reveal", "scene-to-static"]) {
    const result = mutationById(id).apply(plumbing());
    assert.ok(result, `${id} applies to Replay Plumbing`);
    assert.ok(
      result.changed.every((path) => /\.scene(\.|$)/.test(path)),
      `${id}: ${result.changed}`,
    );
    assert.deepEqual(validatePresentationSpec(result.spec, schema), [], id);
  }
  const lowered = mutationById("scene-intensity-step-down").apply(plumbing());
  const twice = lowered && mutationById("scene-intensity-step-down").apply(lowered.spec);
  const thrice = twice && mutationById("scene-intensity-step-down").apply(twice.spec);
  assert.equal(thrice, null, "intensity stops at its lowest step");
  const stat = mutationById("scene-to-static").apply(plumbing());
  assert.equal(stat && mutationById("scene-to-static").apply(stat.spec), null);
});

test("the catalog proposes a motion mutation for the motion checks it can repair", () => {
  assert.deepEqual(
    mutationsFor("motion-covers-cta").map((m) => m.id),
    ["scene-intensity-step-down"],
  );
  assert.deepEqual(
    mutationsFor("motion-static-plane").map((m) => m.id),
    ["parallax-to-reveal"],
  );
  assert.deepEqual(
    mutationsFor("motion-incomplete").map((m) => m.id),
    ["scene-to-static"],
  );
  assert.ok(MOTION_CHECK_IDS.length >= 7);
});

test("a presentation this run authored replaces the committed one in the run's compile request", async () => {
  const ctx = makeCtx(replay("valid.response.json").transport);
  await new DesignIntelligenceStage({ presentationAuthoring: qapInput() }).run(ctx);
  const authored = authoredPresentationOf(ctx);
  assert.ok(authored, "the stage authored a presentation");
  mkdirSync(join(ROOT, "build"), { recursive: true });
  const scratch = mkdtempSync(join(ROOT, "build", "c14-seam-"));
  const run = {
    ...ctx,
    buildId: `c14-seam-${process.pid}`,
    domainSpecPath: QAP_SPEC,
    domainSpec: (
      parse(read("semantic/quantumaipartners_com.semantic-spec.yaml")) as {
        body: BuildContext["domainSpec"];
      }
    ).body,
    structuredContentPackage: qapContentPackage(),
    generatedSchemas: new Map(),
    resolvedImages: new Map(),
  } as unknown as BuildContext;
  // The authoring record is keyed by the context object; the run context is that same object.
  Object.assign(ctx, run);
  try {
    const template = parse(
      read("semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml"),
    ) as RunRequestTemplate;
    const { request, inputsDir } = buildRunRequest(template, ctx, {
      workspaceRoot: ROOT,
      specPath: QAP_SPEC,
    });
    const presentation = (request.semantic_inputs ?? []).filter((input) =>
      input.ref.startsWith("website-bot.presentation-spec/"),
    );
    assert.deepEqual(
      presentation.map((input) => [input.ref, input.path]),
      [
        [
          `website-bot.presentation-spec/${authored.specId}`,
          `${inputsDir}/presentation.semantic-spec.yaml`,
        ],
      ],
    );
    assert.equal(read(String(presentation[0]?.path)), authored.envelope);
    const committedRefs = JSON.stringify(request).match(
      /.{60}presentation-spec\/quantumaipartners_com\.v1(?![\w.-]).{20}/g,
    );
    assert.equal(committedRefs, null, `no binding reads the committed spec: ${committedRefs}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    rmSync(
      join(ROOT, "build", "realization-inputs", "quantumaipartners_com", `c14-seam-${process.pid}`),
      {
        recursive: true,
        force: true,
      },
    );
  }
});
