// L9_META: layer=test, role=run_compile_request_prototype_keys, status=active, version=1.0.0
//
// Code-scanning Website-Bot #398: buildRunRequest copied the presentation-swapped request back with
// Object.assign, whose [[Set]] lets a parsed `__proto__` key replace the request's prototype. The
// request schema now refuses `__proto__`, `constructor` and `prototype` keys, typed, and the swap
// replaces the request instead of assigning into it. A clean request is built exactly as before.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import * as runCompileRequest from "../../src/realization/runCompileRequest.js";
import {
  buildRunRequest,
  type RunRequestTemplate,
} from "../../src/realization/runCompileRequest.js";
import {
  authoredPresentationOf,
  DesignIntelligenceStage,
} from "../../src/stages/DesignIntelligenceStage.js";
import { makeCtx, qapInput, replay } from "../fixtures/c11-authoring/m1.js";
import { QAP_SPEC, qapContentPackage } from "../fixtures/c11-compiler-realization/runInputs.js";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf-8");
const TEMPLATE = "semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml";
const template = () => parse(read(TEMPLATE)) as RunRequestTemplate;

const reserved = (key: string) => (error: unknown) =>
  error instanceof BuildError &&
  error.code === "COMPILER_REALIZATION_FAILED" &&
  error.message.includes(`reserved key "${key}"`);

/** A run context whose design-intelligence stage authored a presentation (the swap path). */
async function authoredRun(buildId: string): Promise<BuildContext> {
  const ctx = makeCtx(replay("valid.response.json").transport);
  await new DesignIntelligenceStage({ presentationAuthoring: qapInput() }).run(ctx);
  assert.ok(authoredPresentationOf(ctx), "the stage authored a presentation");
  // The authoring record is keyed by the context object, so the run context is that same object.
  Object.assign(ctx, {
    buildId,
    domainSpecPath: QAP_SPEC,
    domainSpec: (
      parse(read("semantic/quantumaipartners_com.semantic-spec.yaml")) as { body: unknown }
    ).body,
    structuredContentPackage: qapContentPackage(),
    generatedSchemas: new Map(),
    resolvedImages: new Map(),
  });
  return ctx;
}

const cleanup = (buildId: string) =>
  rmSync(join(ROOT, "build", "realization-inputs", "quantumaipartners_com", buildId), {
    recursive: true,
    force: true,
  });

test("the request schema refuses prototype keys anywhere, typed", () => {
  const { assertNoPrototypeKeys } = runCompileRequest as Partial<typeof runCompileRequest>;
  assert.equal(typeof assertNoPrototypeKeys, "function", "the request schema check is exported");
  if (!assertNoPrototypeKeys) return;
  for (const key of ["__proto__", "constructor", "prototype"]) {
    const nested = JSON.parse(`{"outputs":[{"meta":{"${key}":{"polluted":true}}}]}`) as unknown;
    assert.throws(() => assertNoPrototypeKeys(nested), reserved(key), key);
  }
  assert.doesNotThrow(() => assertNoPrototypeKeys(template()), "a committed request passes");
  assert.equal(({} as { polluted?: unknown }).polluted, undefined);
});

test("a parsed __proto__ key never reaches the run request's prototype", async () => {
  mkdirSync(join(ROOT, "build"), { recursive: true });
  const buildId = `sec-398-proto-${process.pid}`;
  const ctx = await authoredRun(buildId);
  const poisoned = template();
  poisoned.pollution = JSON.parse('{"__proto__":{"polluted":"yes"}}') as unknown;
  const topLevel = JSON.parse('{"__proto__":{"polluted":"yes"}}') as Record<string, unknown>;
  const poisonedTop = { ...template(), ...topLevel } as RunRequestTemplate;
  try {
    for (const candidate of [poisoned, poisonedTop]) {
      let result: { request: object } | undefined;
      assert.throws(() => {
        result = buildRunRequest(candidate, ctx, { workspaceRoot: ROOT, specPath: QAP_SPEC });
      }, reserved("__proto__"));
      assert.equal(result, undefined);
    }
    assert.equal(({} as { polluted?: unknown }).polluted, undefined, "Object.prototype untouched");
  } finally {
    cleanup(buildId);
  }
});

test("a clean request is still built on a plain object, with every committed key", async () => {
  mkdirSync(join(ROOT, "build"), { recursive: true });
  const buildId = `sec-398-clean-${process.pid}`;
  const ctx = await authoredRun(buildId);
  try {
    const committed = template();
    const { request } = buildRunRequest(committed, ctx, {
      workspaceRoot: ROOT,
      specPath: QAP_SPEC,
    });
    assert.equal(Object.getPrototypeOf(request), Object.prototype);
    assert.deepEqual(Object.keys(request).sort(), Object.keys(committed).sort());
    assert.ok(
      (request.semantic_inputs ?? []).some((input) =>
        input.ref.startsWith("website-bot.presentation-spec/"),
      ),
    );
    assert.deepEqual(committed, template(), "the template is not modified");
  } finally {
    cleanup(buildId);
  }
});
