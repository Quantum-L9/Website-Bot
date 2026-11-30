// L9_META: layer=source, role=tracked_file, status=active, version=2.0.0
//
// VisualQAStage drives scripts/verify-visual-qa.mjs and re-verifies the report
// it wrote. Reports here are produced by the verifier's own runVisualQa with
// an injected browser and evaluator, so stage and script are held to the same
// outcome rather than to hand-written JSON.

import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { assertJudgeReport, type JudgeReportV1 } from "@quantum-l9/bot-interop";
import { type BuildContext, clientAssetRoot } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { PreDeployVisualQAStage } from "../../src/stages/PreDeployVisualQAStage.js";
import {
  loadVerifier,
  VISUAL_QA_VIEWPORTS,
  VisualQAStage,
  type VisualQaExec,
} from "../../src/stages/VisualQAStage.js";
import { critiquePath } from "../../src/validation/judge-report.js";
import {
  cleanupContext,
  fixtureAssemblyManifest,
  fixtureContext,
  persistFixtureBuildProof,
  withEnv,
} from "../helpers/siteFactoryFixture.js";

const QA_SCRIPT = "scripts/verify-visual-qa.mjs";
const DEPLOY_URL = "https://preview.example.com";
const RUN_ID = "visual-qa-unit-run";

interface Invocation {
  url: string;
  pages: string[];
  viewports: Array<{ name: string; width: number; height: number }>;
  runId: string;
  reportPath: string;
  clientId: string;
}
interface QaModule {
  VIEWPORTS: Invocation["viewports"];
  runVisualQa(invocation: Invocation, deps: object): Promise<{ status: string }>;
}
const qa = (await import(new URL(`../../${QA_SCRIPT}`, import.meta.url).href)) as QaModule;

/** The evaluator's strict JSON result (src/services/llm.ts validateLayout). */
const PASS_VERDICT = JSON.stringify({ verdict: "pass", defects: [], summary: "Layout is clean." });
const CRITICAL_VERDICT = JSON.stringify({
  verdict: "fail",
  defects: [{ severity: "critical", description: "Hero text overflows its container." }],
  summary: "Critical overflow.",
});

/** A deployed site where every page renders and the evaluator reports `analysis`. */
function fakeDeps(analysis: string) {
  return {
    env: { DEEPSEEK_API_KEY: "test-key" },
    fetch: async () => ({ ok: true, status: 200 }),
    async launchBrowser() {
      return {
        version: "fake-chromium",
        async open() {
          return {
            goto: async (url: string) => ({ status: 200, url }),
            screenshot: async (path: string) => writeFileSync(path, `png:${path}`),
            close: async () => {},
          };
        },
        close: async () => {},
      };
    },
    loadEvaluator: async () => ({ validateLayout: async () => analysis }),
    now: () => new Date("2026-10-24T00:00:00.000Z"),
  };
}

/** Produce the verifier's real report for the invocation the stage will make. */
async function verifierReport(ctx: BuildContext, analysis: string): Promise<{ status: string }> {
  return qa.runVisualQa(
    {
      url: DEPLOY_URL,
      pages: ctx.domainSpec.routes.map((route) => route.slug),
      viewports: qa.VIEWPORTS,
      runId: RUN_ID,
      reportPath: resolve(clientAssetRoot(ctx), "visual-qa", RUN_ID, "report.json"),
      clientId: ctx.clientId,
    },
    fakeDeps(analysis),
  );
}

interface ExecCall {
  command: string;
  args: string[];
  options: { encoding: "utf-8"; timeout: number; stdio: "pipe" };
}

/** Records every invocation; a non-PASS verifier exits non-zero, which execFileSync throws. */
function recordingExec(behaviour: { exitZero?: boolean; output?: string } = {}) {
  const calls: ExecCall[] = [];
  const exec: VisualQaExec = (command, args, options) => {
    calls.push({ command, args, options });
    if (behaviour.exitZero === false) throw new Error("Command failed (exit 1)");
    return behaviour.output ?? "STATUS: PASS";
  };
  return { exec, calls };
}

function stubDeploymentUrl(ctx: BuildContext, deploymentUrl: string): void {
  ctx.evidenceStore.requireDeploymentEvidence = (async () => ({
    value: { deploymentUrl },
  })) as typeof ctx.evidenceStore.requireDeploymentEvidence;
}

function cleanup(ctx: BuildContext): void {
  rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
  cleanupContext(ctx);
}

const stage = (exec: VisualQaExec, script = QA_SCRIPT) =>
  new VisualQAStage(exec, script, () => RUN_ID);

void test("invokes the verifier without a shell for every spec route and viewport, then passes on a complete report", async () => {
  const ctx = fixtureContext();
  stubDeploymentUrl(ctx, `${DEPLOY_URL}/`);
  const { exec, calls } = recordingExec();
  try {
    assert.equal((await verifierReport(ctx, PASS_VERDICT)).status, "PASS");
    await withEnv({ LLM_PROVIDER_TIMEOUT_MS: undefined }, () => stage(exec).run(ctx));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].command, process.execPath);
    assert.deepEqual(calls[0].args, [
      QA_SCRIPT,
      "--url",
      DEPLOY_URL,
      "--pages",
      "/,/services,/contact",
      "--viewports",
      VISUAL_QA_VIEWPORTS.join(","),
      "--report",
      resolve(clientAssetRoot(ctx), "visual-qa", RUN_ID, "report.json"),
      "--run-id",
      RUN_ID,
      "--client-id",
      ctx.clientId,
    ]);
    // 120s overhead + 15 serial pairs x (45s navigation + 5s screenshot + 60s evaluator).
    assert.equal(calls[0].options.timeout, 1_770_000);
    assert.equal(calls[0].options.stdio, "pipe");
    assert.equal(calls[0].options.encoding, "utf-8");
    assert.equal(ctx.visualQaPassed, true);
    assert.equal(ctx.qualityEvidence.visualQa, "passed");
  } finally {
    cleanup(ctx);
  }
});

void test("the stage requires every viewport the verifier knows", () => {
  assert.deepEqual(
    VISUAL_QA_VIEWPORTS,
    qa.VIEWPORTS.map((viewport) => viewport.name),
  );
});

void test("an evaluator critical finding fails the gate hard", async () => {
  const ctx = fixtureContext();
  stubDeploymentUrl(ctx, DEPLOY_URL);
  const { exec } = recordingExec({ exitZero: false });
  try {
    assert.equal((await verifierReport(ctx, CRITICAL_VERDICT)).status, "FAIL");
    await withEnv({ WEBSITE_BOT_JUDGE_ENFORCEMENT: "blocking" }, () =>
      assert.rejects(
        () => stage(exec).run(ctx),
        (error: unknown) =>
          error instanceof BuildError &&
          error.code === "VISUAL_QA_FAILED" &&
          /critical defects/.test(error.message),
      ),
    );
    assert.equal(ctx.qualityEvidence.visualQa, "failed");
    assert.equal(ctx.visualQaPassed, false);
  } finally {
    cleanup(ctx);
  }
});

void test("clean verifier stdout without a report is not a pass", async () => {
  const ctx = fixtureContext();
  stubDeploymentUrl(ctx, DEPLOY_URL);
  const { exec } = recordingExec({ output: "Visual review complete: no defects found." });
  try {
    await stage(exec).run(ctx);
    assert.equal(ctx.qualityEvidence.visualQa, "failed");
    assert.equal(ctx.visualQaPassed, false);
  } finally {
    cleanup(ctx);
  }
});

void test("a verifier execution failure marks the gate failed without throwing", async () => {
  const ctx = fixtureContext();
  stubDeploymentUrl(ctx, DEPLOY_URL);
  const { exec } = recordingExec({ exitZero: false });
  try {
    await stage(exec).run(ctx);
    assert.equal(ctx.qualityEvidence.visualQa, "failed");
    assert.equal(ctx.visualQaPassed, false);
  } finally {
    cleanup(ctx);
  }
});

void test("an absent QA script fails the gate without invoking the verifier", async () => {
  const ctx = fixtureContext();
  const { exec, calls } = recordingExec();
  try {
    await stage(exec, "scripts/does-not-exist-visual-qa.mjs").run(ctx);
    assert.equal(ctx.qualityEvidence.visualQa, "failed");
    assert.equal(ctx.visualQaPassed, false);
    assert.equal(calls.length, 0);
  } finally {
    cleanup(ctx);
  }
});

void test("dry-run stays NOT_RUN (skipped) without invoking the verifier", async () => {
  const ctx = fixtureContext();
  ctx.dryRun = true;
  const { exec, calls } = recordingExec();
  try {
    await stage(exec).run(ctx);
    assert.equal(ctx.qualityEvidence.visualQa, "skipped");
    assert.equal(ctx.visualQaPassed, false);
    assert.equal(calls.length, 0);
  } finally {
    cleanup(ctx);
  }
});

void test("a deployment without a URL fails the gate without invoking the verifier", async () => {
  const ctx = fixtureContext();
  stubDeploymentUrl(ctx, "");
  const { exec, calls } = recordingExec();
  try {
    await stage(exec).run(ctx);
    assert.equal(ctx.qualityEvidence.visualQa, "failed");
    assert.equal(calls.length, 0);
  } finally {
    cleanup(ctx);
  }
});

void test("the stage version moves past the release that passed on stdout", () => {
  // 3.1.0 marked PASS whenever stdout lacked "CRITICAL".
  assert.notEqual(new VisualQAStage().version, "3.1.0");
});

// ── Critique report (ADR-0021, Campaign 8 section 10a) ──────────────────────

const LOCATED_CRITICAL = JSON.stringify({
  verdict: "fail",
  defects: [
    {
      severity: "critical",
      description: "Hero text overflows its container.",
      criterion: "layout",
      section: "hero",
      region: "top, right edge",
      quoted_text: "Roofing you can trust",
      observed: "the headline runs past the right edge of the viewport",
      why: "a visitor cannot read the headline",
      confidence: 0.9,
      direction: "template_or_styling",
    },
    { severity: "minor", description: "Footer feels busy." },
  ],
  summary: "Critical overflow.",
});

function readVisualCritique(ctx: BuildContext): JudgeReportV1 {
  const value: unknown = JSON.parse(
    readFileSync(critiquePath(clientAssetRoot(ctx), "visual_qa"), "utf-8"),
  );
  assertJudgeReport(value);
  return value;
}

void test("critique: every defect of every screenshot is written with its location before the gate acts", async () => {
  const ctx = fixtureContext();
  stubDeploymentUrl(ctx, DEPLOY_URL);
  const { exec } = recordingExec({ exitZero: false });
  try {
    await verifierReport(ctx, LOCATED_CRITICAL);
    await withEnv({ WEBSITE_BOT_JUDGE_ENFORCEMENT: "blocking" }, () =>
      assert.rejects(() => stage(exec).run(ctx), BuildError),
    );
    const critique = readVisualCritique(ctx);
    assert.equal(critique.subject.build_id, ctx.buildId);
    assert.equal(critique.verdict.overall, "fail");
    // 3 routes x 5 viewports, one evaluation each, every one failing.
    assert.equal(critique.verdict.per_trial.length, 15);
    assert.equal(critique.findings.length, 30);
    const located = critique.findings.filter((finding) => finding.location?.quoted_span);
    assert.equal(located.length, 15);
    assert.match(located[0]?.location?.section ?? "", /^hero; region: top, right edge; viewport: /);
    assert.equal(located[0]?.location?.quoted_span, "Roofing you can trust");
    assert.equal(located[0]?.severity, "critical");
    assert.equal(located[0]?.confidence, 0.9);
    assert.equal(located[0]?.suggested_direction, "template");
    assert.equal(located[0]?.unsupported_opinion, false);
    // A defect the evaluator gave only a description for: located at its route,
    // its stand-in values named in the reason.
    const vague = critique.findings.find((finding) => finding.observed === "Footer feels busy.");
    assert.match(vague?.reason ?? "", /stated no confidence/);
    assert.equal(critique.disposition.changed_anything, true);
    assert.match(critique.disposition.change_note ?? "", /^run_stopped/);
    assert.equal(
      critique.subject.artifacts.filter((artifact) => artifact.artifact.startsWith("screenshot:"))
        .length,
      15,
    );
  } finally {
    cleanup(ctx);
  }
});

void test("critique: an unparseable evaluation is inconclusive and keeps what was received", async () => {
  const ctx = fixtureContext();
  stubDeploymentUrl(ctx, DEPLOY_URL);
  const { exec } = recordingExec({ exitZero: false });
  try {
    await verifierReport(ctx, "Looks fine to me!");
    await stage(exec).run(ctx);
    const critique = readVisualCritique(ctx);
    assert.equal(critique.verdict.overall, "inconclusive");
    const received = critique.not_assessed.filter((item) => /Looks fine to me!/.test(item.reason));
    assert.equal(received.length, 15);
  } finally {
    cleanup(ctx);
  }
});

void test("the evaluator is asked for each defect's location and evidence", async () => {
  const ctx = fixtureContext();
  const contexts: string[] = [];
  try {
    const deps = {
      ...fakeDeps(PASS_VERDICT),
      loadEvaluator: async () => ({
        validateLayout: async (_shots: string[], context: string) => {
          contexts.push(context);
          return PASS_VERDICT;
        },
      }),
    };
    await qa.runVisualQa(
      {
        url: DEPLOY_URL,
        pages: ["/"],
        viewports: qa.VIEWPORTS.slice(0, 1),
        runId: RUN_ID,
        reportPath: resolve(clientAssetRoot(ctx), "visual-qa", RUN_ID, "report.json"),
        clientId: ctx.clientId,
      },
      deps,
    );
    assert.equal(contexts.length, 1, "one evaluator call per screenshot, never a re-ask");
    for (const field of ["section", "region", "quoted_text", "observed", "confidence", "direction"])
      assert.match(contexts[0] ?? "", new RegExp(`"${field}"`));
  } finally {
    cleanup(ctx);
  }
});

// ── Pre-publish visual QA of the local build (ADR-0021 section 4) ────────────

const BLOCKING = { WEBSITE_BOT_JUDGE_ENFORCEMENT: "blocking" } as const;

/** A context with persisted build evidence and a fake budgeted adapter. */
async function localContext(validateLayout: (shots: string[], context: string) => Promise<string>) {
  const ctx = fixtureContext();
  const assembly = fixtureAssemblyManifest(ctx);
  await ctx.evidenceStore.writeAssembly(assembly);
  await persistFixtureBuildProof(ctx, assembly.sourceDigest);
  const calls: string[] = [];
  ctx.llm = {
    ...ctx.llm,
    validateLayout: async (shots: string[], context: string) => {
      calls.push(`${shots[0]}|${context}`);
      return validateLayout(shots, context);
    },
  } as BuildContext["llm"];
  return { ctx, calls };
}

/** The real verifier with an injected browser; the evaluator is the build's adapter. */
const localVerifier = async () => {
  const real = await loadVerifier();
  return {
    ...real,
    defaultDeps: () => {
      const fake = fakeDeps(PASS_VERDICT) as Record<string, unknown>;
      delete fake.loadEvaluator;
      return fake;
    },
  };
};

const localStage = (env: NodeJS.ProcessEnv = { DEEPSEEK_API_KEY: "test-key" }) =>
  new PreDeployVisualQAStage(localVerifier, env, () => "unit");

const PAIRS = 3 * VISUAL_QA_VIEWPORTS.length;

void test("advisory: a failing local verdict lets the run finish, with every finding located in the critique", async () => {
  const { ctx, calls } = await localContext(async () => LOCATED_CRITICAL);
  try {
    await localStage().run(ctx);
    assert.equal(ctx.qualityEvidence.visualQa, "failed");
    assert.equal(ctx.visualQaPassed, false);
    const critique = readVisualCritique(ctx);
    assert.equal(critique.verdict.overall, "fail");
    assert.match(critique.disposition.change_note ?? "", /^run_continued/);
    assert.equal(
      critique.producer.model.settings.target?.toString().startsWith("local build "),
      true,
    );
    assert.equal(critique.subject.artifacts[0]?.artifact, "site_build");
    assert.match(critique.subject.artifacts[0]?.digest ?? "", /^[0-9a-f]{64}$/);
    const located = critique.findings.filter((finding) => finding.location?.quoted_span);
    assert.equal(located.length, PAIRS);
    assert.match(located[0]?.location?.section ?? "", /^hero;/);
    assert.equal(calls.length, PAIRS, "one evaluator call per screenshot");
  } finally {
    cleanup(ctx);
  }
});

void test("advisory: an unparseable local verdict is inconclusive and the run finishes", async () => {
  const { ctx } = await localContext(async () => "I think it looks great");
  try {
    await localStage().run(ctx);
    const critique = readVisualCritique(ctx);
    assert.equal(critique.verdict.overall, "inconclusive");
    assert.match(critique.not_assessed.map((item) => item.reason).join(), /I think it looks great/);
  } finally {
    cleanup(ctx);
  }
});

void test("advisory: an errored evaluator call is inconclusive, the run finishes, and no call repeats", async () => {
  const { ctx, calls } = await localContext(async () => {
    throw new Error("DeepSeek 503");
  });
  try {
    await localStage().run(ctx);
    const critique = readVisualCritique(ctx);
    assert.equal(critique.verdict.overall, "inconclusive");
    assert.match(critique.not_assessed.map((item) => item.reason).join(), /DeepSeek 503/);
    assert.equal(calls.length, PAIRS);
  } finally {
    cleanup(ctx);
  }
});

void test("blocking: a failing local verdict stops the run with its cause", async () => {
  const { ctx } = await localContext(async () => LOCATED_CRITICAL);
  try {
    await assert.rejects(
      () => localStage({ DEEPSEEK_API_KEY: "test-key", ...BLOCKING }).run(ctx),
      (error: unknown) =>
        error instanceof BuildError &&
        error.code === "VISUAL_QA_FAILED" &&
        /blocking judge enforcement: the evaluator reported critical defects/.test(error.message),
    );
    assert.match(readVisualCritique(ctx).disposition.change_note ?? "", /^run_stopped/);
  } finally {
    cleanup(ctx);
  }
});

void test("a budget refusal inside the local evaluation is the build's decision, not a verdict", async () => {
  const { ctx } = await localContext(async () => {
    throw new BuildError("BUDGET_EXCEEDED", "cap reached");
  });
  try {
    await assert.rejects(
      () => localStage().run(ctx),
      (error: unknown) => error instanceof BuildError && error.code === "BUDGET_EXCEEDED",
    );
  } finally {
    cleanup(ctx);
  }
});

void test("after a local evaluation the deployed check asks the model nothing and probes reachability", async () => {
  const { ctx, calls } = await localContext(async () => PASS_VERDICT);
  stubDeploymentUrl(ctx, DEPLOY_URL);
  const { exec, calls: execCalls } = recordingExec();
  const probed: string[] = [];
  try {
    await localStage().run(ctx);
    assert.equal(ctx.qualityEvidence.visualQa, "passed");
    const before = calls.length;
    await new VisualQAStage(
      exec,
      QA_SCRIPT,
      () => RUN_ID,
      async (url) => {
        probed.push(String(url));
        return new Response("<html><body>Roofing</body></html>", { status: 200 });
      },
    ).run(ctx);
    assert.equal(calls.length, before, "no provider call repeats after deployment");
    assert.equal(execCalls.length, 0, "the verifier is not run against the deployment");
    assert.deepEqual(probed, [`${DEPLOY_URL}/`, `${DEPLOY_URL}/services`, `${DEPLOY_URL}/contact`]);
    assert.equal(ctx.qualityEvidence.visualQa, "passed");
  } finally {
    cleanup(ctx);
  }
});

void test("a deployment-protection login wall is its own condition: advisory continues, blocking refuses", async () => {
  const wall = async () =>
    new Response("<html><body>Log in to Vercel</body></html>", { status: 200 });
  for (const [env, refused] of [
    [{}, false],
    [BLOCKING, true],
  ] as const) {
    const ctx = fixtureContext();
    ctx.qualityEvidence.visualQa = "passed";
    stubDeploymentUrl(ctx, DEPLOY_URL);
    try {
      const run = () =>
        new VisualQAStage(recordingExec().exec, QA_SCRIPT, () => RUN_ID, wall, env).run(ctx);
      if (refused)
        await assert.rejects(
          run,
          (error: unknown) =>
            error instanceof BuildError && error.context?.condition === "AUTH_WALL",
        );
      else await run();
    } finally {
      cleanup(ctx);
    }
  }
});

void test("an unreachable deployed route fails in either mode (deterministic, not a judge)", async () => {
  const ctx = fixtureContext();
  ctx.qualityEvidence.visualQa = "passed";
  stubDeploymentUrl(ctx, DEPLOY_URL);
  try {
    await assert.rejects(
      () =>
        new VisualQAStage(
          recordingExec().exec,
          QA_SCRIPT,
          () => RUN_ID,
          async () => new Response("not found", { status: 404 }),
          {},
        ).run(ctx),
      (error: unknown) =>
        error instanceof BuildError &&
        /not reachable: \/ http_error \(HTTP 404/.test(error.message),
    );
  } finally {
    cleanup(ctx);
  }
});
