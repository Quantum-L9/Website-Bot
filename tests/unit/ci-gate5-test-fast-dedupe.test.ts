// L9_META: layer=test, role=ci_gate5_test_fast_dedupe_guard, status=active, version=1.0.0
//
// Exactly one workflow job runs `make test-fast` on a pull request, and every
// job that runs a compiler-path suite gives it the verified pinned compiler.
// CI-LAT-5 (campaign ci-core-analyze-01) left the pull-request run to the
// "Analyze (central Core)" check; that check no longer reports on this
// repository, so Gate 5 in ci.yml owns the pull-request and the push run.
// build-and-validate.yml runs no second copy. On demand the whole local suite
// runs directly in Gate 5 and through the validation executor in
// build-and-validate.yml; nightly each of the two runs one half of its files.
// This test fails if a run or a file is lost or doubled, or if a step that runs
// these suites loses its compiler root.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { parse } from "yaml";

interface Step {
  name?: string;
  "continue-on-error"?: unknown;
  if?: string;
  run?: string;
  uses?: string;
  env?: Record<string, string>;
}

interface Workflow {
  on: Record<string, unknown>;
  jobs: Record<string, { steps: Step[]; "continue-on-error"?: unknown }>;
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

const ROOT = resolve(import.meta.dirname, "../..");
const RUNNER = ["scripts/run-site-factory-tests.mjs", "--scope=local", "--list"];

/** The files `npm run site:test:local` runs when the workflow sets this half. */
function suiteFiles(half?: string): string[] {
  const { SITE_TEST_HALF: _, ...env } = process.env;
  return execFileSync(process.execPath, RUNNER, {
    cwd: ROOT,
    encoding: "utf8",
    env: half === undefined ? env : { ...env, SITE_TEST_HALF: half },
    stdio: ["ignore", "pipe", "ignore"],
  })
    .trim()
    .split("\n");
}

/** Every local test file, read from disk and not from the runner. */
const everyFile = ["tests/integration/local", "tests/unit"]
  .flatMap((dir) =>
    readdirSync(resolve(ROOT, dir))
      .filter((name) => name.endsWith(".test.ts"))
      .map((name) => `${dir}/${name}`),
  )
  .sort();

/** What a step's SITE_TEST_HALF is on the schedule and on every other event. */
function half(from: Step | undefined): { schedule: string; otherwise: string } {
  const match = /^\$\{\{ github\.event_name == 'schedule' && '([^']*)' \|\| '([^']*)' \}\}$/.exec(
    from?.env?.SITE_TEST_HALF ?? "",
  );
  assert.ok(match, `${from?.name} sets SITE_TEST_HALF from the event`);
  return { schedule: match[1] ?? "", otherwise: match[2] ?? "" };
}

void test("the two nightly halves are the whole local suite, each file once, and both block", () => {
  const packageJson = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
  assert.equal(
    packageJson.scripts["site:test:local"],
    `node ${RUNNER.slice(0, 2).join(" ")}`,
    "the list below is the list the command runs",
  );
  const bav = load("build-and-validate.yml");
  const [executorJob, ...others] = Object.values(bav.jobs).filter((job) =>
    job.steps.some((s) => s.run?.includes("validation-executor/src/cli.ts run")),
  );
  assert.equal(others.length, 0);
  const executor = executorJob?.steps.find((s) =>
    s.run?.includes("validation-executor/src/cli.ts"),
  );
  const direct = step("npm run site:test:local");

  const nightly = [half(direct).schedule, half(executor).schedule].map((value) => {
    assert.match(value, /^[12]$/);
    return suiteFiles(value);
  });
  assert.deepEqual(nightly.flat().sort(), everyFile, "no file missing, none twice");
  // A file's half is a hash of its path, so the halves are not equal. Neither may fall below 40
  // percent of the files. With 279 files chance alone stays inside that in 999 of 1,000 cases,
  // and a half with 60 percent of the files, at the average time per file, still keeps its job
  // under 600 seconds. Past it the hash is broken or the split needs another look.
  for (const files of nightly)
    assert.ok(
      files.length >= 0.4 * everyFile.length,
      `a half has ${files.length} of ${everyFile.length} files`,
    );

  for (const from of [direct, executor, workflow.jobs.gate5, executorJob])
    assert.equal(from?.["continue-on-error"], undefined);
  // The step's exit status is its command's alone: nothing is chained or swallowed.
  assert.doesNotMatch(executor?.run ?? "", /[|;&]/);
});

void test("on demand, and when called without a half, both run the whole local suite", () => {
  const executor = Object.values(load("build-and-validate.yml").jobs)
    .flatMap((job) => job.steps)
    .find((s) => s.run?.includes("validation-executor/src/cli.ts run"));
  for (const from of [step("npm run site:test:local"), executor])
    assert.deepEqual(suiteFiles(half(from).otherwise).sort(), everyFile, from?.name);
  assert.deepEqual(suiteFiles().sort(), everyFile);
});

void test("a half that does not exist stops the suite instead of running something else", () => {
  const run = spawnSync(process.execPath, RUNNER, {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, SITE_TEST_HALF: "3" },
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /SITE_TEST_HALF must be 1 or 2/);
});

void test("the executor's report names the half it ran", async (t) => {
  const { WebsiteBotAdapter } = await import(
    "../../packages/validation-executor/src/adapters/WebsiteBotAdapter.js"
  );
  const before = process.env.SITE_TEST_HALF;
  t.after(() => {
    if (before === undefined) delete process.env.SITE_TEST_HALF;
    else process.env.SITE_TEST_HALF = before;
  });
  const suite = async () =>
    (await new WebsiteBotAdapter().discoverPreflightChecks("ci")).find(
      (check) => check.check_id === "site-test-local",
    );
  delete process.env.SITE_TEST_HALF;
  assert.equal((await suite())?.check_name, "Site-Factory Deterministic Local Tests");
  process.env.SITE_TEST_HALF = "2";
  const named = await suite();
  assert.match(named?.check_name ?? "", /\(half 2 of 2, not the whole suite\)$/);
  assert.equal(named?.blocking, true);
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
