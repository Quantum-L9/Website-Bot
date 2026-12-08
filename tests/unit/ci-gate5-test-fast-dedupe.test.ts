// L9_META: layer=test, role=ci_gate5_test_fast_dedupe_guard, status=active, version=1.0.0
//
// CI-LAT-5 (campaign ci-core-analyze-01, lane WB-DEDUPE): on a pull request
// `make test-fast` already runs once, in the required "Analyze (central Core)"
// check (Core's org-ci.yml). Gate 5 in ci.yml ran the identical argv a second
// time on the same head, and build-and-validate.yml a third time. Gate 5 keeps
// the push run, because Core has no push trigger, and keeps everything else it
// does on a pull request: the real Astro build, browser validation, Playwright
// install, normalize-spec and the pipeline plan. build-and-validate.yml has no
// push trigger, so its copy is removed outright; its nightly and on-demand
// whole local suite stays. This test fails if a pull-request copy comes back,
// or if the dedupe drops a step that must still run on pull requests.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { parse } from "yaml";

interface Step {
  name?: string;
  if?: string;
  run?: string;
  uses?: string;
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

void test("Gate 5 runs make test-fast on push only, not on pull_request (CI-LAT-5)", () => {
  assert.equal(step("make test-fast").if?.trim(), "github.event_name == 'push'");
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

void test("build-and-validate.yml runs no make test-fast, keeps its scheduled local suite (CI-LAT-5)", () => {
  const bav = load("build-and-validate.yml");
  assert.ok(!("push" in bav.on), "no push trigger: Gate 5 in ci.yml owns the push run");
  const all = Object.values(bav.jobs).flatMap((job) => job.steps);
  assert.equal(
    all.filter((s) => s.run?.includes("make test-fast")).length,
    0,
    "make test-fast runs on pull_request only in Analyze (central Core)",
  );
  assert.equal(
    step("npm run site:test:local", all).if?.trim(),
    "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'",
  );
});
