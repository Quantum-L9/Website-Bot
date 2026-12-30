// L9_META: layer=test, role=ci_gate5_test_fast_dedupe_guard, status=active, version=1.0.0
//
// Exactly one workflow job runs `make test-fast` on a pull request, and every
// job that runs a compiler-path suite gives it the verified pinned compiler.
// CI-LAT-5 (campaign ci-core-analyze-01) left the pull-request run to the
// "Analyze (central Core)" check; that check no longer reports on this
// repository, so Gate 5 in ci.yml owns the pull-request and the push run.
// build-and-validate.yml runs no second copy. The nightly and on-demand whole
// local suite runs directly in Gate 5 and through the validation executor in
// build-and-validate.yml. This test fails if a run is lost or doubled, or if a
// step that runs these suites loses its compiler root.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { parse } from "yaml";

interface Step {
  name?: string;
  if?: string;
  run?: string;
  uses?: string;
  env?: Record<string, string>;
}

interface Workflow {
  on: Record<string, unknown>;
  jobs: Record<string, { steps: Step[] }>;
}

function load(file: string): Workflow {
  return parse(
    readFileSync(resolve(import.meta.dirname, "../../.github/workflows", file), "utf8"),
  ) as Workflow;
}

const workflow = load("ci.yml");
const steps = workflow.jobs.gate5?.steps ?? [];

function step(run: string, from: Step[] = steps): Step {
  const found = from.find((s) => s.run?.trim() === run);
  assert.ok(found, `workflow has a step running \`${run}\``);
  return found;
}

void test("ci.yml still triggers on pull_request and push to main", () => {
  assert.ok("pull_request" in workflow.on, "pull_request trigger kept");
  assert.ok("push" in workflow.on, "push trigger kept");
});

void test("Gate 5 runs make test-fast on every pull request and push", () => {
  assert.equal(
    step("make test-fast").if?.trim(),
    "github.event_name == 'pull_request' || github.event_name == 'push'",
  );
});

void test("make test-fast includes the F02 build and browser assertions", () => {
  const makefile = readFileSync(resolve(import.meta.dirname, "../../Repo.mk"), "utf8");
  const recipe = /^repo-test-fast:[^\n]*\n((?:(?:\t[^\n]*)?\n)+)/m.exec(makefile)?.[1] ?? "";
  assert.match(recipe, /tests\/unit\/c11-f02-assertion-move\.test\.ts/);
});

void test("every step that runs a compiler-path suite receives the root an earlier step installed and verified", () => {
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, verbatim
  const COMPILER_ROOT = "${{ runner.temp }}/l9-semantic-compiler-engine";
  const runsSuites = /make test-fast|npm run site:test:local|validation-executor\/src\/cli\.ts run/;
  const installs = /install-semantic-compiler\.sh|make repo-c11-m2/;
  let checked = 0;
  for (const file of ["ci.yml", "build-and-validate.yml"])
    for (const job of Object.values(load(file).jobs)) {
      const installer = job.steps.findIndex((s) => installs.test(s.run ?? ""));
      for (const [index, suite] of job.steps.entries()) {
        if (!runsSuites.test(suite.run ?? "")) continue;
        checked += 1;
        assert.equal(suite.env?.L9_SEMANTIC_COMPILER_ROOT, COMPILER_ROOT, `${file}: ${suite.name}`);
        assert.ok(installer >= 0 && installer < index, `${file}: installed before ${suite.name}`);
        const install = job.steps[installer];
        assert.equal(install?.env?.L9_SEMANTIC_COMPILER_ROOT, COMPILER_ROOT);
        assert.ok(install?.env?.L9_SEMANTIC_COMPILER_TOKEN, `${file}: the installer can fetch`);
        // Installed on every event the suite runs on.
        assert.ok(install?.if === undefined || install.if === suite.if, `${file}: ${suite.name}`);
      }
    }
  assert.equal(checked, 3, "test-fast, the local suite and the validation executor");
});

void test("Gate 5 keeps its pull-request build, browser and plan steps unconditional", () => {
  for (const run of [
    "npm run normalize-spec:check",
    "npx --no-install playwright install --with-deps chromium",
    "npm run pipeline:plan",
  ]) {
    assert.equal(step(run).if, undefined, `\`${run}\` runs on every event`);
  }
});

void test("Gate 5 no longer runs the retired legacy-assembly validator (M5-RET-ASM, M5D-6)", () => {
  // Its pull-request assertions run in make test-fast (c11-f02-assertion-move, M5-F02A).
  const workflow = readFileSync(
    resolve(import.meta.dirname, "../../.github/workflows/ci.yml"),
    "utf8",
  );
  assert.doesNotMatch(workflow, /site:validate|validate-site-factory/);
});

void test("Gate 5 keeps the whole local suite on schedule and workflow_dispatch", () => {
  assert.equal(
    step("npm run site:test:local").if?.trim(),
    "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'",
  );
});

void test("build-and-validate.yml runs no make test-fast, and the whole local suite only through the scheduled executor (CI-LAT-5)", () => {
  const bav = load("build-and-validate.yml");
  assert.ok(!("push" in bav.on), "no push trigger: Gate 5 in ci.yml owns the push run");
  const all = Object.values(bav.jobs).flatMap((job) => job.steps);
  assert.equal(
    all.filter((s) => s.run?.includes("make test-fast")).length,
    0,
    "make test-fast runs on pull_request only in ci.yml Gate 5",
  );
  assert.equal(
    all.filter((s) => s.run?.includes("site:test:local")).length,
    0,
    "Gate 5 runs the local suite directly; a step here would repeat it",
  );
  const executor = all.filter((s) => s.run?.includes("validation-executor/src/cli.ts run"));
  assert.equal(executor.length, 1);
  assert.match(executor[0]?.run ?? "", /--profile ci /);
  assert.equal(
    executor[0]?.if?.trim(),
    "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'",
  );
});

void test("the executor's ci profile still runs the whole local suite, blocking", async () => {
  const { WebsiteBotAdapter } = await import(
    "../../packages/validation-executor/src/adapters/WebsiteBotAdapter.js"
  );
  const checks = await new WebsiteBotAdapter().discoverPreflightChecks("ci");
  const suite = checks.find((check) => check.command === "npm run site:test:local");
  assert.equal(suite?.blocking, true);
});

void test("no workflow calls a reusable workflow of the CI SDK", () => {
  // The SDK keeps its Biome workflow for itself since 2026-10-15; Core runs Biome here.
  const directory = resolve(import.meta.dirname, "../../.github/workflows");
  const callers = readdirSync(directory).filter((file) =>
    readFileSync(resolve(directory, file), "utf8").includes("l9-ci-sdk/.github/workflows/"),
  );
  assert.deepEqual(callers, []);
});
