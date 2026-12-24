// L9_META: layer=test, role=compile_request_selection, status=active, version=1.0.0
//
// Legacy assembly is retired (M5-RET-ASM), so every build names the compile request it realizes.
// These tests pin how one is selected, what is refused before anything is paid for, and that
// every entry point in the repository that starts a build names one (PR 456, F-456-11, F-456-12).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { resumeCommand } from "../../src/pipeline/ResumeTarget.js";
import { readBuildEconomics, SpendLedger } from "../../src/pipeline/SpendLedger.js";
import {
  COMPILE_REQUEST_DIR,
  committedCompileRequests,
  readCompileRequest,
  selectCompileRequest,
  unrealizableIntent,
  unreleasableRequest,
} from "../../src/realization/compileRequestSelection.js";

const ROOT = process.cwd();
const CI_REQUEST = `${COMPILE_REQUEST_DIR}/ci-test-client.v1.compile-request.yaml`;
const REPLAY_REQUEST = `${COMPILE_REQUEST_DIR}/replay-plumbing.v1.compile-request.yaml`;
const refusal =
  (code: string, message: RegExp) =>
  (error: unknown): boolean =>
    error instanceof BuildError && error.code === code && message.test(error.message);

test("a client's only committed request is selected; several or none are refused, never guessed", () => {
  assert.equal(selectCompileRequest({ clientId: "replay-plumbing" }), REPLAY_REQUEST);
  assert.equal(committedCompileRequests("quantumaipartners_com").length, 3);
  assert.throws(
    () => selectCompileRequest({ clientId: "quantumaipartners_com" }),
    refusal("VALIDATION_FAILED", /3 compile requests.*--compile-request.*\.v1\..*\.v2\..*\.v3\./),
  );
  assert.throws(
    () => selectCompileRequest({ clientId: "supplementalinsurancepros_com" }),
    refusal("LEGACY_REALIZATION_REFUSED", /has no compile request under semantic\/sce-gdr-02/),
  );
});

test("an explicit request must exist, be a compile request and name the client", () => {
  const select = (requested: string) => () =>
    selectCompileRequest({ clientId: "ci-test-client", requested });
  assert.equal(select(CI_REQUEST)(), CI_REQUEST);
  assert.throws(select(REPLAY_REQUEST), refusal("VALIDATION_FAILED", /not client ci-test-client/));
  assert.throws(
    select(`${COMPILE_REQUEST_DIR}/absent.compile-request.yaml`),
    refusal("VALIDATION_FAILED", /does not exist/),
  );
  assert.throws(
    select("fixtures/ci-test-spec.yaml"),
    refusal("VALIDATION_FAILED", /is not a compile request/),
  );
  assert.throws(select("../outside.yaml"), refusal("VALIDATION_FAILED", /escapes the repository/));
});

test("a site is published from the current template family only; an older tree still builds for a proof", () => {
  const older = "semantic/sce-gdr-01/quantumaipartners_com.compile-request.yaml";
  const clientId = "quantumaipartners_com";
  assert.equal(selectCompileRequest({ clientId, requested: older }), older);
  assert.throws(
    () => selectCompileRequest({ clientId, requested: older, release: true }),
    refusal("VALIDATION_FAILED", /cannot be released: it is built from templates\/sce-gdr-01\//),
  );
  for (const name of readdirSync(COMPILE_REQUEST_DIR).filter((file) =>
    file.includes(".compile-request."),
  ))
    assert.equal(
      unreleasableRequest(readCompileRequest(`${COMPILE_REQUEST_DIR}/${name}`)),
      undefined,
      name,
    );
});

test("only an intent that produces the SEO-Bot content package realizes a request that pins it", () => {
  const request = readCompileRequest(CI_REQUEST);
  assert.equal(unrealizableIntent("REDESIGN_IMPROVE", request), undefined);
  for (const intent of ["COPY", undefined] as const)
    assert.match(unrealizableIntent(intent, request) ?? "", /build_intent: REDESIGN_IMPROVE/);
  assert.equal(
    unrealizableIntent(
      "COPY",
      readCompileRequest("semantic/sce-gdr-01/supplementalinsurancepros_com.compile-request.yaml"),
    ),
    undefined,
  );
});

function cli(script: string, args: string[], env: Record<string, string> = {}) {
  const child = spawnSync(process.execPath, ["--import", "tsx", script, ...args], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      L9_MEMORY_MODE: "disabled",
      DEEPSEEK_API_KEY: "test-not-a-key",
      INFISICAL_CLIENT_ID: "",
      INFISICAL_CLIENT_SECRET: "",
      INFISICAL_PROJECT_ID: "",
      ...env,
    },
  });
  return { code: child.status, output: `${child.stdout}${child.stderr}` };
}

test("the real CLI refuses an unrealizable build in local-proof before any stage runs", () => {
  const dir = mkdtempSync(join(tmpdir(), "wb-456-cli-"));
  try {
    const run = (name: string, args: string[]) =>
      cli("scripts/run-pipeline.ts", [
        "--mode=local-proof",
        `--build-id=${name}`,
        `--evidence-dir=${join(dir, name)}`,
        ...args,
      ]);
    const copy = run("copy", [
      "--spec=fixtures/ci-test-spec.yaml",
      `--compile-request=${CI_REQUEST}`,
    ]);
    const foreign = run("foreign", [
      "--spec=fixtures/ci-test-spec.yaml",
      `--compile-request=${REPLAY_REQUEST}`,
    ]);
    const older = cli("scripts/run-pipeline.ts", [
      "--mode=publish-proof",
      "--build-id=older",
      `--evidence-dir=${join(dir, "older")}`,
      "--spec=examples/supplemental-insurance-pros/domain_spec.normalized.yaml",
      "--compile-request=semantic/sce-gdr-01/supplementalinsurancepros_com.compile-request.yaml",
    ]);
    const absent = run("absent", ["--spec=fixtures/replay/replay-spec.yaml"]);
    for (const [result, reason] of [
      [copy, /BUILD_INTENT_REQUIRED/],
      [foreign, /not client ci-test-client/],
      [absent, /LEGACY_REALIZATION_REFUSED/],
      [older, /cannot be released/],
    ] as const) {
      assert.notEqual(result.code, 0, result.output);
      assert.match(result.output, reason);
      assert.doesNotMatch(result.output, /Stage start/, "no stage ran, so nothing was paid for");
    }
    // Nothing was recorded either, so the same build id can start once the cause is fixed.
    assert.equal(readBuildEconomics(join(dir, "copy")), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a confirmation route without a lead form action is refused by the real CLI", () => {
  const dir = mkdtempSync(join(tmpdir(), "wb-456-inquiry-"));
  try {
    const spec = join(dir, "spec.yaml");
    writeFileSync(
      spec,
      readFileSync("fixtures/ci-test-spec.yaml", "utf8")
        .replace(/\n {2}lead_form_action:.*\n/, "\n")
        .replace("      - contact-form\n", "")
        .replace(
          "seo_contract:\n",
          "  - slug: /thank-you\n    title: Thank you\n    components:\n      - confirmation\nseo_contract:\n",
        ),
    );
    const plan = (path: string) =>
      cli("scripts/run-pipeline.ts", [
        "--mode=plan",
        `--spec=${path}`,
        `--compile-request=${CI_REQUEST}`,
      ]);
    const refused = plan(spec);
    assert.notEqual(refused.code, 0);
    assert.match(refused.output, /pretend-inquiry: domainSpec\.routes\[3\] \(\/thank-you\)/);
    // Control: the same client without the confirmation route plans to the end.
    const control = plan("fixtures/ci-test-spec.yaml");
    assert.equal(control.code, 0, control.output);
    assert.match(control.output, /\[PLAN MODE\] This plan cannot be built: a COPY build/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the build's compile request is recorded with it and survives a resume that names none", () => {
  const rootDir = mkdtempSync(join(tmpdir(), "wb-456-ledger-"));
  const identity = {
    buildId: "b-1",
    clientId: "replay-plumbing",
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    specPath: "fixtures/replay/replay-spec.yaml",
    specDigest: "0".repeat(64),
    rootDir,
  };
  try {
    SpendLedger.open({ ...identity, compileRequest: REPLAY_REQUEST, resume: false }).beginRun(
      false,
    );
    assert.equal(readBuildEconomics(rootDir)?.compile_request, REPLAY_REQUEST);
    SpendLedger.open({ ...identity, resume: true }).beginRun(true);
    assert.equal(readBuildEconomics(rootDir)?.compile_request, REPLAY_REQUEST);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("the printed resume command and evidence:resume carry the build's compile request", () => {
  const dir = mkdtempSync(join(tmpdir(), "wb-456-resume-"));
  try {
    // No SEO-Bot is configured, so the build fails at its unpaid preflight after it was recorded.
    const failed = cli("scripts/run-pipeline.ts", [
      "--mode=local-proof",
      "--redesign",
      "--spec=fixtures/replay/replay-spec.yaml",
      `--compile-request=${REPLAY_REQUEST}`,
      "--build-id=resume-1",
      `--evidence-dir=${dir}`,
      "--auto-register-seo-bot",
    ]);
    assert.notEqual(failed.code, 0);
    assert.ok(
      failed.output.includes(
        `npm run pipeline -- --resume resume-1 --evidence-dir=${dir} --compile-request=${REPLAY_REQUEST} --auto-register-seo-bot`,
      ),
      failed.output.slice(-2000),
    );
    // evidence:resume names neither the spec nor the request; both come from the build's record.
    const resumed = cli("scripts/evidence.ts", [
      "resume",
      "--client-id=replay-plumbing",
      "--build-id=resume-1",
      "--mode=local-proof",
      "--from=auto",
      `--evidence-dir=${dir}`,
    ]);
    assert.match(resumed.output, /RESUME MODE\] Build resume-1/);
    assert.doesNotMatch(resumed.output, /LEGACY_REALIZATION_REFUSED/);
    assert.match(resumed.output, /SEO_BOT_URL is required/, "it reached the stage that failed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the printed resume command repeats every flag the build's record does not hold", () => {
  const command = resumeCommand({
    buildId: "b-1",
    evidenceDir: "/tmp/e",
    compileRequest: REPLAY_REQUEST,
    autoRegisterSeoBot: true,
    arguments_: [
      "--mode=end-to-end",
      "--redesign",
      "--spec=s.yaml",
      "--build-id=b-1",
      "--budget-usd=5",
      "--improvements=semantic/improvements/x.json",
      "--auto-register-seo-bot",
      "--provision",
      "--no-persist-provision",
      "--skip=seo-baseline",
      "--output-dir=/tmp/my site",
    ],
  });
  assert.equal(
    command,
    `npm run pipeline -- --resume b-1 --evidence-dir=/tmp/e --compile-request=${REPLAY_REQUEST} --auto-register-seo-bot --provision --no-persist-provision --skip=seo-baseline '--output-dir=/tmp/my site'`,
  );
  // A resume that took the registration from the build's record passes it on.
  assert.equal(
    resumeCommand({ buildId: "b-1", autoRegisterSeoBot: true, arguments_: ["--resume", "b-1"] }),
    "npm run pipeline -- --resume b-1 --auto-register-seo-bot",
  );
  assert.equal(
    resumeCommand({ buildId: "b-1", autoRegisterSeoBot: false, arguments_: [] }),
    "npm run pipeline -- --resume b-1",
  );
});

test("the workflow selector prints and exports the request, and refuses a client without one", () => {
  const dir = mkdtempSync(join(tmpdir(), "wb-456-select-"));
  try {
    mkdirSync(dir, { recursive: true });
    const githubEnv = join(dir, "env");
    const select = (spec: string) =>
      cli("scripts/select-compile-request.ts", [`--spec=${spec}`, "--compile-request="], {
        GITHUB_ENV: githubEnv,
      });
    const chosen = select("fixtures/replay/replay-spec.yaml");
    assert.equal(chosen.code, 0, chosen.output);
    assert.equal(chosen.output.trim(), REPLAY_REQUEST);
    assert.equal(
      readFileSync(githubEnv, "utf8"),
      `COMPILE_REQUEST=${REPLAY_REQUEST}\nSPEC_CLIENT_ID=replay-plumbing\n`,
    );
    const none = select("examples/supplemental-insurance-pros/domain_spec.normalized.yaml");
    assert.equal(none.code, 1);
    assert.match(none.output, /compile request refused: .*has no compile request/);
    const copy = select("fixtures/ci-test-spec.yaml");
    assert.equal(copy.code, 1);
    assert.match(copy.output, /build_intent: REDESIGN_IMPROVE/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------------- every entry point ---------------- */

interface Step {
  run?: string;
  env?: Record<string, string>;
}
const BUILDS_A_SITE = /run-pipeline\.ts|pipeline:(?:local-proof|publish-proof|end-to-end)\b/;
const INSTALL = "bash scripts/c11/install-semantic-compiler.sh";

test("every workflow step that builds a site names a compile request and has the pinned compiler", () => {
  const dir = join(ROOT, ".github/workflows");
  const starting: string[] = [];
  for (const file of readdirSync(dir)) {
    const { jobs } = parse(readFileSync(join(dir, file), "utf8")) as {
      jobs: Record<string, { steps?: Step[] }>;
    };
    for (const { steps = [] } of Object.values(jobs ?? {}))
      for (const [index, step] of steps.entries()) {
        if (!BUILDS_A_SITE.test(step.run ?? "")) continue;
        starting.push(file);
        assert.match(step.run ?? "", /--compile-request="\$\{?COMPILE_REQUEST\}?"/, file);
        assert.ok(step.env?.L9_SEMANTIC_COMPILER_ROOT, `${file}: compiler root`);
        const before = steps.slice(0, index);
        assert.ok(
          before.some((earlier) => earlier.run?.includes("scripts/select-compile-request.ts")),
          `${file}: selects the request first`,
        );
        const install = before.find((earlier) => earlier.run?.trim() === INSTALL);
        assert.equal(
          install?.env?.L9_SEMANTIC_COMPILER_ROOT,
          step.env?.L9_SEMANTIC_COMPILER_ROOT,
          `${file}: installs the compiler the build uses`,
        );
      }
  }
  assert.deepEqual(starting.sort(), [
    "build-site.yml",
    "deploy-to-vercel.yml",
    "provision-and-build-client.yml",
    "site-factory-local-proof.yml",
  ]);
});

test("every workflow that builds a site takes an optional improvement snapshot and passes it on", () => {
  for (const file of [
    "build-site.yml",
    "deploy-to-vercel.yml",
    "provision-and-build-client.yml",
    "site-factory-local-proof.yml",
  ]) {
    const workflow = parse(readFileSync(join(ROOT, ".github/workflows", file), "utf8")) as {
      on: {
        workflow_dispatch: { inputs: Record<string, { required?: boolean; default?: string }> };
      };
      jobs: Record<string, { steps?: Step[] }>;
    };
    const input = workflow.on.workflow_dispatch.inputs.improvements;
    assert.equal(input?.required, false, file);
    assert.equal(input?.default, "", file);
    const build = Object.values(workflow.jobs)
      .flatMap(({ steps = [] }) => steps)
      .find((step) => BUILDS_A_SITE.test(step.run ?? ""));
    // Through the environment, so the value is never part of the script.
    assert.match(build?.run ?? "", /--improvements="\$\{?IMPROVEMENTS\}?"/, file);
    assert.match(build?.env?.IMPROVEMENTS ?? "", /inputs\.improvements/, file);
  }
});

test("every script that spawns the pipeline passes a compile request", () => {
  const spawning: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (/\.(?:ts|mjs|sh)$/.test(entry.name)) {
        const source = readFileSync(join(ROOT, path), "utf8");
        const spawns = [
          /^\s*"scripts\/run-pipeline\.ts",/m,
          /tsx scripts\/run-pipeline\.ts/,
          /"scripts\/run-pipeline\.ts", \.\.\./,
        ];
        if (spawns.some((pattern) => pattern.test(source))) {
          spawning.push(path);
          assert.match(source, /--compile-request=/, path);
        }
      }
    }
  };
  walk("scripts");
  for (const known of [
    "scripts/evidence.ts",
    "scripts/golden-safehaven/run-golden-e2e.sh",
    "scripts/preflight-website.ts",
    "scripts/quality/build-replay-site.ts",
    "scripts/quality/capture-qap-gallery.ts",
    "scripts/quality/record-replay-qap.ts",
    "scripts/recursive/recursive-cli.ts",
  ])
    assert.ok(spawning.includes(known), `${known} is scanned`);
});
