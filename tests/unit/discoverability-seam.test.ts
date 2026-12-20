// L9_META: layer=test, role=discoverability_seam, status=active, version=1.0.0
//
// Campaign 10: every publish path calls the discoverability validator. Two
// independent guards: (1) in every execution plan, any stage that mutates
// something outside the process after site-build runs only after the
// discoverability gate; (2) any source file that can publish site source or
// trigger a deployment is on the reviewed list below. Adding a publish path
// that bypasses the gate fails one of them.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import type { BuildContext, ExecutionMode } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  buildFactoryExecutionPlan,
  type FactoryExecutionPlan,
} from "../../src/pipeline/FactoryExecutionPlan.js";
import type { Stage } from "../../src/pipeline/PipelineRunner.js";
import { DiscoverabilityGateStage } from "../../src/stages/DiscoverabilityGateStage.js";
import { goodSiteFiles, jsonLd, page, writeSite } from "../helpers/discoverabilityFixtures.js";

const GATE = "discoverability-gate";
const REPO = join(import.meta.dirname, "..", "..");

/** Stages after site-build that mutate the outside world but do not follow the gate. */
function ungatedPublishers(stages: readonly Stage[]): string[] {
  const build = stages.findIndex((stage) => stage.name === "site-build");
  if (build < 0) return [];
  const gate = stages.findIndex((stage) => stage.name === GATE);
  return stages
    .slice(build + 1)
    .filter((stage) => stage.evidence?.externalMutation === true)
    .filter((stage) => gate < 0 || stages.indexOf(stage) < gate)
    .map((stage) => stage.name);
}

function plans(): Array<[string, FactoryExecutionPlan]> {
  const result: Array<[string, FactoryExecutionPlan]> = [];
  const saved = process.env.VERCEL_TOKEN;
  try {
    for (const token of [undefined, "test-token"]) {
      if (token) process.env.VERCEL_TOKEN = token;
      else delete process.env.VERCEL_TOKEN;
      for (const mode of ["plan", "local-proof", "publish-proof", "end-to-end"] as ExecutionMode[])
        for (const buildIntent of ["COPY", "REDESIGN_IMPROVE"] as const) {
          if (mode === "plan" && buildIntent === "REDESIGN_IMPROVE") continue;
          result.push([
            `${mode}/${buildIntent}/${token ? "token" : "no-token"}`,
            buildFactoryExecutionPlan({
              mode,
              buildIntent,
              specPath: "fixtures/ci-test-spec.yaml",
              realization: {
                mode: "semantic-compiler",
                requestPath: "semantic/sce-gdr-02/ci-test-client.v1.compile-request.yaml",
              },
            }),
          ]);
        }
    }
  } finally {
    if (saved === undefined) delete process.env.VERCEL_TOKEN;
    else process.env.VERCEL_TOKEN = saved;
  }
  return result;
}

test("in every plan, no stage that publishes or deploys runs before the discoverability gate", () => {
  for (const [label, plan] of plans()) {
    assert.deepEqual(ungatedPublishers(plan.stages), [], label);
    const names = plan.stages.map((stage) => stage.name);
    if (names.includes("client-source-publish") || names.includes("vercel-deploy")) {
      assert.ok(names.includes(GATE), `${label}: publishing plan has no gate`);
      assert.ok(plan.mandatoryStages.includes(GATE), `${label}: gate is not mandatory`);
    }
  }
});

test("the bypass guard fails a plan whose publish path skips the gate (phase 3 proof)", () => {
  const plan = buildFactoryExecutionPlan({
    mode: "end-to-end",
    specPath: "fixtures/ci-test-spec.yaml",
    realization: {
      mode: "semantic-compiler",
      requestPath: "semantic/sce-gdr-02/ci-test-client.v1.compile-request.yaml",
    },
  });
  const bypass = plan.stages.filter((stage) => stage.name !== GATE);
  assert.deepEqual(ungatedPublishers(bypass), [
    "client-source-publish",
    "vercel-deploy",
    "visual-qa",
    "handoff-emitter",
  ]);
  const moved = [...bypass];
  moved.splice(
    moved.findIndex((stage) => stage.name === "release-receipt"),
    0,
    new DiscoverabilityGateStage(),
  );
  assert.deepEqual(ungatedPublishers(moved), ["client-source-publish", "vercel-deploy"]);
});

test("the gate cannot be skipped in a publishing mode", () => {
  for (const mode of ["publish-proof", "end-to-end"] as const)
    assert.throws(
      () =>
        buildFactoryExecutionPlan({
          mode,
          specPath: "fixtures/ci-test-spec.yaml",
          skipStages: [GATE],
          realization: {
            mode: "semantic-compiler",
            requestPath: "semantic/sce-gdr-02/ci-test-client.v1.compile-request.yaml",
          },
        }),
      /Cannot skip mandatory/,
    );
});

// Source files that publish site source or trigger a deployment. A new file
// here must be reached only through a stage that follows the gate.
const PUBLICATION_PRIMITIVE =
  /\/v\d+\/deployments(\$\{|["`?])|integrations\/deploy\/|git\/(refs|commits|trees|blobs)/;
const REVIEWED_PUBLISHERS: Record<string, string> = {
  "src/stages/ClientSourcePublishStage.ts": "client-source-publish: follows the gate in every plan",
  "src/stages/VercelDeployStage.ts": "vercel-deploy: follows the gate in every plan",
  "src/provisioning/GitHubProvisioner.ts":
    "provisioning: seeds an empty client repository before any site exists; publishes no site",
  "src/services/hashing.ts": "comment only: describes comparing against remote git/trees",
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : sourceFiles(path);
    return /\.(ts|mts|mjs|js)$/.test(name) ? [path] : [];
  });
}

test("every source file that can publish or deploy is a reviewed, gated path", () => {
  const found = ["src", "scripts"]
    .flatMap((dir) => sourceFiles(join(REPO, dir)))
    .filter((path) => PUBLICATION_PRIMITIVE.test(readFileSync(path, "utf-8")))
    .map((path) => relative(REPO, path))
    .sort();
  assert.deepEqual(found, Object.keys(REVIEWED_PUBLISHERS).sort());
});

function gateContext(distDir: string, rootDir: string): BuildContext {
  return {
    dryRun: false,
    domainSpec: {
      business_name: "Example Client",
      seo_contract: { site_url: "https://www.example-client.com" },
      routes: [
        { slug: "/", title: "Home", components: [] },
        { slug: "/services", title: "Services", components: [] },
        { slug: "/contact", title: "Contact", components: [] },
        { slug: "/thank-you", title: "Thanks", components: [], noindex: true },
      ],
    },
    evidenceStore: {
      rootDir,
      readBuild: () => Promise.resolve({ value: { distDir } }),
    },
  } as unknown as BuildContext;
}

test("the gate stage fails closed on a violation and passes a discoverable build", async () => {
  const evidence = writeSite({});
  // The DomainSpec declares name and URL only, so the JSON-LD states no email.
  const facts = { jsonld: jsonLd({ email: undefined }) };
  const files = {
    ...goodSiteFiles(),
    "index.html": page("/", facts),
    "services/index.html": page("/services/", facts),
    "contact/index.html": page("/contact/", facts),
  };
  const good = writeSite(files);
  await new DiscoverabilityGateStage().run(gateContext(good, evidence));

  const broken = writeSite({
    ...files,
    "contact/index.html": page("/contact/", { ...facts, robots: "noindex" }),
  });
  await assert.rejects(
    () => new DiscoverabilityGateStage().run(gateContext(broken, evidence)),
    (error: unknown) =>
      error instanceof BuildError &&
      error.code === "DISCOVERABILITY_FAILED" &&
      /page\.indexing_directives \/contact\//.test(error.message),
  );
  const report = JSON.parse(
    readFileSync(join(evidence, "discoverability-report.json"), "utf-8"),
  ) as { status: string };
  assert.equal(report.status, "FAIL");
});
