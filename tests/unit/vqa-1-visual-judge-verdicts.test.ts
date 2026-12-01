// L9_META: layer=test, role=visual_judge_verdict_reasons, status=active, version=1.0.0
//
// Campaign 9 VQA-1: the live visual judge ended most evaluations without a
// verdict. Every evaluation now records WHY it is not a clean verdict
// (truncated at N tokens, no verdict field, a defect with no severity, ...),
// per trial, in the verifier report, the section 10a critique and the shared
// judge report. A long valid reply is accepted; a reply cut off at the output
// cap is inconclusive with the truncation named (not an evaluation failure);
// a stated critical or major defect is not erased by a malformed sibling.
// The layout_validation profile pins temperature 0 and sets the output cap.
// All replies are recorded-shape fakes: no provider is called.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  createWebsiteFactoryLLM,
  type LlmTransport,
  TASK_PROFILES,
} from "../../src/services/llm.js";
import {
  loadLlmModelConfig,
  loadShippedLlmModelConfig,
  resolveProfile,
} from "../../src/services/llm-config.js";
import {
  VISUAL_QA_VIEWPORTS,
  type VisualQaRun,
  visualJudgeSettings,
  visualQaCritique,
} from "../../src/stages/VisualQAStage.js";
import { judgeEnforcement } from "../../src/validation/judge-enforcement.js";
import { toJudgeReport } from "../../src/validation/judge-report.js";

process.env.L9_MEMORY_MODE ??= "disabled";

interface Reason {
  code: string;
  detail: string;
}
interface Assessed {
  verdict: string;
  reason?: Reason;
}
interface Evaluation {
  page: string;
  viewport: string;
  verdict: string;
  reason?: Reason;
  error?: string;
}
interface Report {
  status: string;
  reasons: string[];
  prompt_version: string;
  evaluations: Evaluation[];
  evaluation_reasons: Record<string, number>;
}
interface QaModule {
  VIEWPORTS: Array<{ name: string; width: number; height: number }>;
  FINDINGS_REQUEST: string;
  FINDINGS_PROMPT_VERSION: string;
  MAX_DEFECTS_PER_SCREENSHOT: number;
  assessReply(analysis: unknown): Assessed;
  verdictFor(analysis: unknown): string;
  evaluatorFailure(error: unknown): Assessed;
  runVisualQa(invocation: object, deps: object): Promise<Report>;
}
const qa = (await import(
  new URL("../../scripts/verify-visual-qa.mjs", import.meta.url).href
)) as QaModule;

const words = (n: number, word = "spacing") => Array.from({ length: n }, () => word).join(" ");

/** A verbose but valid reply at the prompt's bound: 8 fully described defects and 4 passes. */
function longReply(verdict: "pass" | "fail", severities: string[]): string {
  return JSON.stringify({
    verdict,
    defects: severities.map((severity, index) => ({
      severity,
      description: `Defect ${index + 1}: ${words(22)}`,
      criterion: "layout",
      section: "services",
      region: "middle-left",
      quoted_text: words(12, "Book"),
      observed: words(24, "observed"),
      why: words(24, "because"),
      confidence: 0.8,
      direction: "template_or_styling",
    })),
    passes: Array.from({ length: 4 }, (_, index) => ({
      criterion: "copy_legibility",
      observed: `Check ${index + 1}: ${words(20, "readable")}`,
    })),
    summary: words(30, "summary"),
  });
}

const minor = { severity: "minor", description: "Footer spacing is tight." };
const major = { severity: "major", description: "One sentence repeats in three sections." };
const critical = { severity: "critical", description: "Navigation overlaps the hero." };
const result = (verdict: unknown, defects: unknown[]) =>
  JSON.stringify({ verdict, defects, summary: "x" });

void test("a long valid reply at the prompt's bound is accepted, not discarded", () => {
  const clean = longReply("pass", Array(8).fill("minor"));
  assert.ok(clean.length > 6_000, `the reply is verbose (${clean.length} characters)`);
  assert.deepEqual(qa.assessReply(clean), { verdict: "ok" });
  assert.deepEqual(qa.assessReply(longReply("fail", ["major", ...Array(7).fill("minor")])), {
    verdict: "major",
  });
  assert.deepEqual(qa.assessReply(longReply("fail", ["critical", ...Array(7).fill("minor")])), {
    verdict: "critical",
  });
});

void test("every inconclusive reply carries its exact reason", () => {
  const cases: Array<[unknown, string, RegExp]> = [
    [JSON.stringify({ defects: [], summary: "x" }), "NO_VERDICT", /no verdict field/],
    [result("approve", []), "UNKNOWN_VERDICT", /"approve" is not pass, fail or blocked/],
    [JSON.stringify({ verdict: "pass", summary: "x" }), "DEFECTS_NOT_LIST", /no defects list/],
    [
      '{"verdict":"pass","defects":[{"severity":"mi',
      "NOT_JSON",
      /reply of 44 characters is not JSON/,
    ],
    ["", "EMPTY_REPLY", /no text/],
    [
      '{"verdict":"fail","verdict":"pass","defects":[],"summary":"x"}',
      "DUPLICATE_KEYS",
      /repeats a key/,
    ],
    ["[]", "NOT_OBJECT", /not a JSON object/],
    [result("blocked", []), "BLOCKED", /answered blocked/],
    [result("pass", [critical]), "CONTRADICTORY_VERDICT", /"pass" names a critical defect/],
    [result("fail", [minor]), "CONTRADICTORY_VERDICT", /"fail" names no critical or major/],
  ];
  for (const [reply, code, detail] of cases) {
    const assessed = qa.assessReply(reply);
    assert.equal(assessed.verdict, "inconclusive", String(reply));
    assert.equal(assessed.reason?.code, code, String(reply));
    assert.match(String(assessed.reason?.detail), detail, String(reply));
    assert.equal(qa.verdictFor(reply), "inconclusive");
  }
});

void test("a missing or unrecognised severity is recorded as such, never guessed", () => {
  const missing = qa.assessReply(
    result("pass", [minor, { description: "Hero image is cropped." }]),
  );
  assert.deepEqual(missing, {
    verdict: "inconclusive",
    reason: { code: "DEFECT_UNUSABLE", detail: "defects[1] states no severity" },
  });
  const info = qa.assessReply(result("pass", [{ severity: "info", description: "Note." }]));
  assert.equal(info.reason?.code, "DEFECT_UNUSABLE");
  assert.match(
    String(info.reason?.detail),
    /defects\[0\] severity "info" is not critical, major or minor/,
  );
  const blank = qa.assessReply(result("pass", [{ severity: "minor", description: " " }]));
  assert.match(String(blank.reason?.detail), /defects\[0\] has no description/);
  // A reply whose only defects have no severity cannot approve and cannot fail.
  assert.equal(
    qa.assessReply(result("fail", [{ description: "Something is off." }])).reason?.code,
    "DEFECT_UNUSABLE",
  );
});

void test("a stated critical or major defect is not erased by a malformed sibling", () => {
  const unstated = { description: "The CTA colour is unusual." };
  assert.equal(qa.verdictFor(result("fail", [critical, unstated])), "critical");
  assert.equal(qa.verdictFor(result("pass", [major, unstated])), "major");
  assert.equal(
    qa.verdictFor(result("fail", [major, { severity: "info", description: "x" }])),
    "major",
  );
  // ...but a "pass" over a critical defect stays contradictory, and "blocked" stays blocked.
  assert.equal(qa.verdictFor(result("pass", [critical, unstated])), "inconclusive");
  assert.equal(qa.verdictFor(result("blocked", [major])), "inconclusive");
});

void test("a reply cut off at the output cap is inconclusive with the truncation named", () => {
  const truncated = new BuildError(
    "LLM_CALL_FAILED",
    "DeepSeek response for visual-qa rejected: finish_reason=length",
    false,
    { finish_reason: "length", output_tokens: 3000, max_tokens: 3000 },
  );
  assert.deepEqual(qa.evaluatorFailure(truncated), {
    verdict: "inconclusive",
    reason: {
      code: "TRUNCATED",
      detail: "the reply was cut off after 3000 output tokens (cap 3000), finish_reason=length",
    },
  });
  // From the message alone (an adapter that carries no context), still named.
  assert.equal(
    qa.evaluatorFailure(new Error("DeepSeek response for visual-qa rejected: finish_reason=length"))
      .reason?.code,
    "TRUNCATED",
  );
  const filtered = qa.evaluatorFailure(
    new Error("DeepSeek response for visual-qa rejected: finish_reason=content_filter"),
  );
  assert.equal(filtered.verdict, "error");
  assert.equal(filtered.reason?.code, "PROVIDER_REJECTED");
  const transport = qa.evaluatorFailure(
    new Error("DeepSeek request for visual-qa failed: ECONNRESET"),
  );
  assert.deepEqual(transport, {
    verdict: "error",
    reason: {
      code: "EVALUATOR_ERROR",
      detail: "DeepSeek request for visual-qa failed: ECONNRESET",
    },
  });
});

/** A visual QA run over one route and four viewports, each answered by `replies` in order. */
async function runWith(
  dir: string,
  replies: Array<() => Promise<unknown>>,
): Promise<{ report: Report; run: VisualQaRun }> {
  const viewports = qa.VIEWPORTS.slice(0, replies.length);
  const invocation = {
    url: "https://preview.example.com",
    pages: ["/"],
    viewports,
    runId: "vqa-1",
    reportPath: join(dir, "vqa-1", "report.json"),
    clientId: "vqa-1-client",
  };
  let call = 0;
  const deps = {
    env: { DEEPSEEK_API_KEY: "test-key" },
    fetch: async () => ({ ok: true, status: 200 }),
    launchBrowser: async () => ({
      version: "fake-chromium",
      async open() {
        return {
          goto: async (url: string) => ({ status: 200, url }),
          screenshot: async (path: string) => writeFileSync(path, `png:${path}`),
          close: async () => {},
        };
      },
      close: async () => {},
    }),
    loadEvaluator: async () => ({
      validateLayout: async () => {
        const reply = replies[call];
        call += 1;
        if (!reply) throw new Error("no reply scripted");
        return reply();
      },
    }),
    now: () => new Date("2026-12-01T00:00:00.000Z"),
  };
  const report = await qa.runVisualQa(invocation, deps);
  const run: VisualQaRun = {
    runId: invocation.runId,
    url: invocation.url,
    pages: invocation.pages,
    viewports: viewports.map((viewport) => viewport.name),
    reportPath: invocation.reportPath,
    exitedZero: report.status === "PASS",
  };
  return { report, run };
}

const TRUNCATED = () =>
  Promise.reject(
    new BuildError(
      "LLM_CALL_FAILED",
      "DeepSeek response for visual-qa rejected: finish_reason=length",
      false,
      { finish_reason: "length", output_tokens: 3000, max_tokens: 3000 },
    ),
  );

void test("each evaluation records its reason in the report, the critique and the judge report", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vqa-1-"));
  try {
    const { report, run } = await runWith(dir, [
      async () => longReply("pass", Array(8).fill("minor")),
      TRUNCATED,
      async () => JSON.stringify({ defects: [], summary: "looks fine" }),
      async () => result("pass", [minor, { description: "Hero image is cropped." }]),
    ]);
    assert.equal(report.prompt_version, "visual-qa-findings/v2");
    assert.deepEqual(
      report.evaluations.map((evaluation) => [evaluation.verdict, evaluation.reason?.code]),
      [
        ["ok", undefined],
        ["inconclusive", "TRUNCATED"],
        ["inconclusive", "NO_VERDICT"],
        ["inconclusive", "DEFECT_UNUSABLE"],
      ],
    );
    assert.deepEqual(report.evaluation_reasons, {
      DEFECT_UNUSABLE: 1,
      NO_VERDICT: 1,
      TRUNCATED: 1,
    });
    assert.ok(report.reasons.includes("EVALUATION_INCONCLUSIVE"));
    assert.ok(
      !report.reasons.includes("EVALUATION_FAILED"),
      "a truncated reply is not a failed evaluation",
    );
    assert.equal(report.status, "BLOCKED", "what counts as a pass is unchanged");

    const critique = visualQaCritique(report, run, {
      buildId: "vqa-1-build",
      clientId: "vqa-1-client",
      writtenTo: join(dir, "critique.json"),
      enforcement: judgeEnforcement({}),
      effect: "run_continued",
      target: run.url,
      env: {},
    });
    const details = critique.verdict.per_trial.map((trial) => trial.detail);
    assert.deepEqual(details, [
      "evaluator verdict ok",
      "evaluator verdict inconclusive: TRUNCATED: the reply was cut off after 3000 output tokens (cap 3000), finish_reason=length",
      "evaluator verdict inconclusive: NO_VERDICT: the reply has no verdict field",
      "evaluator verdict inconclusive: DEFECT_UNUSABLE: defects[1] states no severity",
    ]);
    assert.deepEqual(
      critique.received.map((item) => item.error),
      [
        "TRUNCATED: the reply was cut off after 3000 output tokens (cap 3000), finish_reason=length",
        "NO_VERDICT: the reply has no verdict field",
        "DEFECT_UNUSABLE: defects[1] states no severity",
      ],
    );
    assert.equal(critique.producer.settings.temperature, 0);
    assert.equal(critique.producer.settings.max_output_tokens, 4000);
    assert.ok(
      critique.uncertainty.notes.some((note) => note.startsWith("temperature pinned at 0")),
    );
    assert.ok(
      !critique.uncertainty.notes.includes(
        "temperature is not pinned, so a repeat run may disagree",
      ),
    );

    // The shared judge report carries the same per-trial reason in not_assessed.
    const shared = toJudgeReport(critique);
    const reasons = shared.not_assessed.map((item) => item.reason).join("\n");
    assert.match(reasons, /TRUNCATED: the reply was cut off after 3000 output tokens \(cap 3000\)/);
    assert.match(reasons, /NO_VERDICT: the reply has no verdict field/);
    assert.match(reasons, /DEFECT_UNUSABLE: defects\[1\] states no severity/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("the layout_validation profile pins temperature 0 and caps output at 4000 tokens", async () => {
  const config = loadLlmModelConfig({
    env: {},
    profileNames: TASK_PROFILES,
    shipped: loadShippedLlmModelConfig(TASK_PROFILES),
  });
  const profile = resolveProfile(config, "layout_validation");
  assert.equal(profile.parameters.temperature, 0);
  assert.equal(profile.maxOutputTokens, 4000);
  // No other profile changed: none sets an output cap.
  for (const name of TASK_PROFILES.filter((name) => name !== "layout_validation"))
    assert.equal(resolveProfile(config, name).maxOutputTokens, undefined, name);
  assert.deepEqual(visualJudgeSettings({}), {
    temperature: 0,
    max_output_tokens: 4000,
    pinned: true,
  });
  assert.deepEqual(VISUAL_QA_VIEWPORTS.length, 5);

  // The adapter sends them, and a reply cut off at the cap carries what it used.
  const dir = mkdtempSync(join(tmpdir(), "vqa-1-adapter-"));
  try {
    const shot = join(dir, "shot.png");
    writeFileSync(shot, "png");
    const bodies: Array<Record<string, unknown>> = [];
    const transport: LlmTransport = async (_url, init) => {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          id: "req-1",
          model: "deepseek-flash",
          choices: [
            { finish_reason: "length", message: { role: "assistant", content: '{"verdict":"pa' } },
          ],
          usage: { prompt_tokens: 1200, completion_tokens: 4000 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const llm = createWebsiteFactoryLLM("vqa-1", {
      env: { DEEPSEEK_API_KEY: "ds-key" } as NodeJS.ProcessEnv,
      transport,
    });
    await assert.rejects(
      llm.validateLayout([shot], `Page: /. ${qa.FINDINGS_REQUEST}`),
      (error: unknown) =>
        error instanceof BuildError &&
        error.code === "LLM_CALL_FAILED" &&
        /finish_reason=length/.test(error.message) &&
        JSON.stringify(error.context) ===
          JSON.stringify({ finish_reason: "length", output_tokens: 4000, max_tokens: 4000 }),
    );
    assert.equal(bodies[0]?.max_tokens, 4000);
    assert.equal(bodies[0]?.temperature, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("the findings request bounds the reply and keeps the replay match phrases", () => {
  assert.equal(qa.FINDINGS_PROMPT_VERSION, "visual-qa-findings/v2");
  assert.equal(qa.MAX_DEFECTS_PER_SCREENSHOT, 8);
  assert.match(qa.FINDINGS_REQUEST, /^For every defect also give these fields/);
  assert.match(qa.FINDINGS_REQUEST, /at most 8 defects, most severe first/);
  assert.match(
    qa.FINDINGS_REQUEST,
    /every defect must state "severity" as exactly "critical", "major" or "minor"/,
  );
});

void test("a profile output cap outside its bounds is a configuration error", () => {
  const dir = mkdtempSync(join(tmpdir(), "vqa-1-overlay-"));
  try {
    for (const cap of [0, 1.5, 9000]) {
      const overlay = join(dir, `overlay-${cap}.json`);
      writeFileSync(
        overlay,
        JSON.stringify({ profiles: { layout_validation: { max_output_tokens: cap } } }),
      );
      assert.throws(
        () =>
          loadLlmModelConfig({
            env: { LLM_PROFILES_FILE: overlay },
            profileNames: TASK_PROFILES,
            shipped: loadShippedLlmModelConfig(TASK_PROFILES),
          }),
        /max_output_tokens must be an integer in \[1, 8192\]/,
        String(cap),
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
