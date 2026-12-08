// L9_META: layer=test, role=ci_gate5_test_fast_dedupe_guard, status=active, version=1.0.0
//
// CI-LAT-5 (campaign ci-core-analyze-01, lane WB-DEDUPE): on a pull request
// `make test-fast` already runs once, in the required "Analyze (central Core)"
// check (Core's org-ci.yml). Gate 5 in ci.yml ran the identical argv a second
// time on the same head. Gate 5 keeps the push run, because Core has no push
// trigger, and keeps everything else it does on a pull request: the real Astro
// build, browser validation, Playwright install, normalize-spec and the
// pipeline plan. This test fails if the pull-request copy comes back, or if the
// dedupe drops a step that must still run on pull requests.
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

const workflow = parse(
  readFileSync(resolve(import.meta.dirname, "../../.github/workflows/ci.yml"), "utf8"),
) as Workflow;
const steps = workflow.jobs.gate5?.steps ?? [];

function step(run: string): Step {
  const found = steps.find((s) => s.run?.trim() === run);
  assert.ok(found, `Gate 5 has a step running \`${run}\``);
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
    "npm run site:validate:build",
  ]) {
    assert.equal(step(run).if, undefined, `\`${run}\` runs on every event`);
  }
});

void test("Gate 5 keeps the whole local suite on schedule and workflow_dispatch", () => {
  assert.equal(
    step("npm run site:test:local").if?.trim(),
    "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'",
  );
});
