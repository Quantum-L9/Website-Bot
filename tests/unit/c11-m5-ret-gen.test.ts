// L9_META: layer=test, role=c11_m5_ret_gen, status=active, version=1.0.0
//
// Campaign 11 M5-RET-GEN (spec: docs/campaigns/campaign-11-sce-gdr-02/lanes/M5-RET-GEN-retire-generated-presentation.md;
// retirement plan entries M5-PRES, M5-SBS, M5-PREV). Direct LLM-to-Astro presentation is retired
// (ADR-0024). A request for it, by `presentation.mode` or by a `src/generated` body, fails closed
// with a typed PresentationModeError before anything builds, and never falls back to registry
// assembly or any other recorded mechanism.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import {
  declaredPresentationMode,
  PresentationModeError,
  presentationEvidence,
  presentationRequest,
  RETIRED_GENERATED_BODY_DIR,
  RETIRED_PRESENTATION_MODES,
} from "../../src/build-sandbox/presentation.js";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { SiteAssemblerStage } from "../../src/stages/SiteAssemblerStage.js";
import { type CommandRunner, SiteBuildStage } from "../../src/stages/SiteBuildStage.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

const ROOT = join(import.meta.dirname, "..", "..");

const typed =
  (code: string) =>
  (error: unknown): boolean =>
    error instanceof PresentationModeError &&
    error.code === code &&
    /never substituted/.test(error.message);

/** A runner and a sandbox that fail the test if anything is ever built. */
const NEVER_RUN: CommandRunner = {
  run(command, args) {
    throw new Error(`a refused presentation request must not run ${command} ${args.join(" ")}`);
  },
};
const NEVER_SANDBOX = (): never => {
  throw new Error("a refused presentation request must not reach the sandbox");
};

async function assembled(): Promise<BuildContext> {
  const ctx = fixtureContext();
  await new SiteAssemblerStage().run(ctx);
  return ctx;
}

async function refusedBuild(ctx: BuildContext, code: string): Promise<void> {
  await assert.rejects(
    new SiteBuildStage(NEVER_RUN, 60_000, NEVER_SANDBOX as never).run(ctx),
    (error: unknown) =>
      error instanceof BuildError &&
      error.code === "BUILD_FAILED" &&
      error.message.startsWith(`${code}: `) &&
      (error.context as { presentation_error?: string } | undefined)?.presentation_error === code,
  );
  assert.equal(ctx.buildProof, undefined, "a refused request leaves no build proof");
  assert.equal(ctx.distDir, undefined, "a refused request leaves no dist");
}

void test("M5-RET-GEN: presentation.mode generated is refused with a typed error, never a registry record", () => {
  const declaredMode = declaredPresentationMode({ presentation: { mode: "generated" } });
  for (const generatedBodyPresent of [false, true])
    for (const generatedBodyValid of [false, true])
      assert.throws(
        () => presentationEvidence({ declaredMode, generatedBodyPresent, generatedBodyValid }),
        typed("RETIRED_PRESENTATION_MODE"),
      );
});

void test("M5-RET-GEN: a declared presentation.mode registry is refused as well (M5-PRES-3, M5-SBS-4)", () => {
  assert.throws(
    () =>
      presentationEvidence({
        declaredMode: declaredPresentationMode({ presentation: { mode: "registry" } }),
        generatedBodyPresent: false,
      }),
    typed("RETIRED_PRESENTATION_MODE"),
  );
  assert.deepEqual([...RETIRED_PRESENTATION_MODES].sort(), ["generated", "registry"]);
});

void test("M5-RET-GEN: a generated body is refused whether or not it would have passed the retired validators", () => {
  for (const generatedBodyValid of [false, true])
    assert.throws(
      () =>
        presentationEvidence({
          declaredMode: null,
          generatedBodyPresent: true,
          generatedBodyValid,
        }),
      typed("RETIRED_GENERATED_BODY"),
    );
});

void test("M5-RET-GEN: any other presentation.mode is refused, typed", () => {
  for (const mode of ["preset", "compiled", "", 1, null])
    assert.throws(
      () => declaredPresentationMode({ presentation: { mode } }),
      (error: unknown) =>
        error instanceof PresentationModeError && error.code === "INVALID_PRESENTATION_MODE",
    );
});

void test("M5-RET-GEN: SiteBuildStage refuses presentation.mode generated before anything builds", async () => {
  const ctx = await assembled();
  try {
    (ctx.domainSpec as unknown as { presentation: unknown }).presentation = { mode: "generated" };
    await refusedBuild(ctx, "RETIRED_PRESENTATION_MODE");
  } finally {
    cleanupContext(ctx);
  }
});

void test("M5-RET-GEN: SiteBuildStage refuses a src/generated body before anything builds", async () => {
  const ctx = await assembled();
  try {
    mkdirSync(join(ctx.outputDir, RETIRED_GENERATED_BODY_DIR, "routes"), { recursive: true });
    writeFileSync(
      join(ctx.outputDir, RETIRED_GENERATED_BODY_DIR, "routes", "home.astro"),
      "<section><h2>x</h2></section>",
    );
    assert.equal(presentationRequest(ctx.outputDir, ctx.domainSpec).generatedBodyPresent, true);
    await refusedBuild(ctx, "RETIRED_GENERATED_BODY");
  } finally {
    cleanupContext(ctx);
  }
});

void test("M5-RET-GEN: the retired pre-validator, CSS allowlist and generated-body boundary are gone and nothing in src references them", () => {
  for (const retired of ["prevalidate.ts", "generated-css.ts"])
    assert.equal(existsSync(join(ROOT, "src", "build-sandbox", retired)), false, retired);
  assert.equal(existsSync(join(ROOT, "tests", "helpers", "presentationBoundaryAudit.ts")), false);
  // Code only: comments may name the retired mechanism they explain.
  const code = (path: string) =>
    readFileSync(path, "utf-8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  const offenders: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (
        /\.(ts|mts|mjs|js)$/.test(name) &&
        /prevalidate(\.js|Generated)|generated-css|presentationBoundary|generatedCssFindings/.test(
          code(path),
        )
      )
        offenders.push(relative(ROOT, path));
    }
  };
  walk(join(ROOT, "src"));
  assert.deepEqual(offenders, []);
  const stage = code(join(ROOT, "src", "stages", "SiteBuildStage.ts"));
  assert.doesNotMatch(
    stage,
    /presentationBoundary|"src", "generated"|presentation\.mode|declaredPresentationMode/,
  );
});
