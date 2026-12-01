// L9_META: layer=test, role=visual_qa_evidence, status=active, version=1.0.0
//
// Campaign 9 VQA-3: every visual QA run leaves visual-qa-report.json in the
// build's evidence directory, registered in the evidence index, with each
// route x viewport's verdict, reasons, defects, inconclusive cause, reply
// digest and length, and screenshot bytes and pixel size. Driven through the
// real pre-deploy stage and the real verifier with a fake browser and fake
// evaluator replies, as in tests/unit/vqa-2-judge-failure-modes.test.ts.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { type BuildContext, clientAssetRoot } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  buildVisualQaEvidence,
  VISUAL_QA_EVIDENCE_SCHEMA,
  validateVisualQaEvidence,
} from "../../src/pipeline/evidence/VisualQaEvidence.js";
import { PreDeployVisualQAStage } from "../../src/stages/PreDeployVisualQAStage.js";
import { loadVerifier, VISUAL_QA_VIEWPORTS } from "../../src/stages/VisualQAStage.js";
import {
  cleanupContext,
  fixtureAssemblyManifest,
  fixtureContext,
  persistFixtureBuildProof,
} from "../helpers/siteFactoryFixture.js";

process.env.L9_MEMORY_MODE ??= "disabled";

const PASS = JSON.stringify({ verdict: "pass", defects: [], summary: "Layout is clean." });
const CRITICAL = JSON.stringify({
  verdict: "fail",
  defects: [{ severity: "critical", description: "Hero text overflows its container." }],
  summary: "Critical overflow.",
});
const ADVISORY = { DEEPSEEK_API_KEY: "test-key" } as NodeJS.ProcessEnv;
const BLOCKING = { ...ADVISORY, WEBSITE_BOT_JUDGE_ENFORCEMENT: "blocking" } as NodeJS.ProcessEnv;

/** A PNG signature and IHDR naming `width` x `height`: enough for the size reader. */
function png(width: number, height: number): Buffer {
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "latin1");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return header;
}

async function localContext(reply: (call: number) => Promise<string>) {
  const ctx = fixtureContext();
  const assembly = fixtureAssemblyManifest(ctx);
  await ctx.evidenceStore.writeAssembly(assembly);
  await persistFixtureBuildProof(ctx, assembly.sourceDigest);
  let calls = 0;
  ctx.llm = {
    ...ctx.llm,
    validateLayout: async () => {
      calls += 1;
      return reply(calls);
    },
  } as BuildContext["llm"];
  return ctx;
}

/** The real verifier with a fake browser that writes a 390 x 5000 PNG for every capture. */
function verifier() {
  return async () => {
    const real = await loadVerifier();
    return {
      ...real,
      defaultDeps: () => ({
        env: { DEEPSEEK_API_KEY: "test-key" },
        fetch: async () => ({ ok: true, status: 200 }),
        async launchBrowser() {
          return {
            version: "fake-chromium",
            async open() {
              return {
                goto: async (url: string) => ({ status: 200, url }),
                screenshot: async (path: string) => writeFileSync(path, png(390, 5000)),
                close: async () => {},
              };
            },
            close: async () => {},
          };
        },
        now: () => new Date("2026-12-01T00:00:00.000Z"),
      }),
    };
  };
}

const stage = (env = ADVISORY) => new PreDeployVisualQAStage(verifier(), env, () => "vqa-3");

function cleanup(ctx: BuildContext): void {
  rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
  cleanupContext(ctx);
}

/** The indexed visual QA evidence, proven against its digest. */
async function indexed(ctx: BuildContext) {
  const reference = await ctx.evidenceStore.referenceFor("visual_qa");
  assert.ok(reference, "visual_qa evidence is registered in the evidence index");
  assert.equal(reference.relative_path, "visual-qa-report.json");
  assert.equal(reference.schema, VISUAL_QA_EVIDENCE_SCHEMA);
  assert.equal(await ctx.evidenceStore.verifyReference(reference), true);
  const stored = await ctx.evidenceStore.readVisualQa();
  assert.ok(stored);
  return stored.value;
}

void test("every route x viewport is recorded with its verdict, cause, reply and screenshot size", async () => {
  const ctx = await localContext(async (call) => {
    if (call === 2) return "not json at all";
    if (call === 3) throw new Error("DeepSeek request failed (TimeoutError)");
    return PASS;
  });
  try {
    await stage().run(ctx);
    const evidence = await indexed(ctx);
    const pairs = evidence.evaluations;
    assert.equal(pairs.length % VISUAL_QA_VIEWPORTS.length, 0);
    assert.ok(pairs.length >= VISUAL_QA_VIEWPORTS.length * 1);
    assert.equal(evidence.build_id, ctx.buildId);
    assert.match(evidence.target, /^local build /);
    // The verifier evaluates viewport by viewport; the record is route by route.
    const byVerdict = (verdict: string) => pairs.filter((pair) => pair.verdict === verdict);
    const first = byVerdict("ok")[0];
    const [second] = byVerdict("inconclusive");
    const [third] = byVerdict("error");
    assert.ok(first && second && third);
    assert.equal(byVerdict("inconclusive").length, 1);
    assert.equal(byVerdict("error").length, 1);
    assert.equal(first.inconclusive_cause, null);
    assert.deepEqual(first.reply, {
      sha256: createHash("sha256").update(PASS).digest("hex"),
      length: PASS.length,
    });
    assert.equal(second.inconclusive_cause?.code, "NOT_JSON");
    assert.equal(second.reply?.length, "not json at all".length);
    assert.equal(third.inconclusive_cause?.code, "PROVIDER_TIMEOUT");
    assert.equal(third.reply, null);
    assert.match(third.reasons.join("\n"), /TimeoutError/);
    for (const pair of pairs) {
      assert.equal(pair.screenshot?.width, 390);
      assert.equal(pair.screenshot?.height, 5000);
      assert.equal(pair.screenshot?.bytes, 33);
      assert.match(String(pair.screenshot?.sha256), /^[a-f0-9]{64}$/);
    }
    assert.equal(evidence.evaluation_reasons.NOT_JSON, 1);
    assert.equal(evidence.evaluation_reasons.PROVIDER_TIMEOUT, 1);
    assert.equal(evidence.verdicts.ok, pairs.length - 2);
  } finally {
    cleanup(ctx);
  }
});

void test("a blocking critical verdict stops the run after the evidence is written", async () => {
  const ctx = await localContext(async (call) => (call === 1 ? CRITICAL : PASS));
  try {
    await assert.rejects(
      stage(BLOCKING).run(ctx),
      (error: unknown) => error instanceof BuildError && error.code === "VISUAL_QA_FAILED",
    );
    const evidence = await indexed(ctx);
    assert.equal(evidence.evaluations[0]?.verdict, "critical");
    assert.deepEqual(evidence.evaluations[0]?.defects, [
      { severity: "critical", description: "Hero text overflows its container." },
    ]);
  } finally {
    cleanup(ctx);
  }
});

void test("a budget refusal mid-stage still leaves the evidence of the evaluations made", async () => {
  const ctx = await localContext(async (call) => {
    // Once the cap is reached it refuses every later call too.
    if (call >= 2) throw new BuildError("BUDGET_EXCEEDED", "the build's cap refused the call");
    return PASS;
  });
  try {
    await assert.rejects(
      stage().run(ctx),
      (error: unknown) => error instanceof BuildError && error.code === "BUDGET_EXCEEDED",
    );
    const evidence = await indexed(ctx);
    const verdicts = evidence.evaluations.map((pair) => pair.verdict);
    assert.equal(verdicts.filter((verdict) => verdict === "ok").length, 1);
    assert.equal(
      evidence.evaluations.filter((pair) => pair.inconclusive_cause?.code === "BUDGET_REFUSED")
        .length,
      evidence.evaluations.length - 1,
    );
  } finally {
    cleanup(ctx);
  }
});

void test("an unreadable or partial report is recorded pair by pair, never dropped", () => {
  const dir = mkdtempSync(join(tmpdir(), "vqa-3-"));
  try {
    const base = {
      buildId: "b",
      clientId: "c",
      runId: "r",
      target: "https://example.test",
      reportPath: resolve(dir, "report.json"),
      pages: ["/", "/about"],
      viewports: ["desktop_1920", "iphone_14"],
    };
    const unreadable = buildVisualQaEvidence({ ...base, report: undefined });
    validateVisualQaEvidence(unreadable);
    assert.equal(unreadable.status, "UNREADABLE");
    assert.equal(unreadable.evaluations.length, 4);
    for (const pair of unreadable.evaluations) {
      assert.equal(pair.verdict, "not_run");
      assert.deepEqual(pair.reasons, ["the verifier wrote no readable report"]);
    }

    const missing = resolve(dir, "missing.png");
    const partial = buildVisualQaEvidence({
      ...base,
      report: {
        status: "BLOCKED",
        prompt_version: "visual-qa-findings/v2",
        captures: [
          {
            page: "/",
            viewport: "desktop_1920",
            status: "captured",
            screenshot: { path: missing, sha256: "a".repeat(64) },
          },
          { page: "/", viewport: "iphone_14", status: "failed", http_status: 0, error: "boom" },
        ],
        evaluations: [
          {
            page: "/",
            viewport: "desktop_1920",
            verdict: "inconclusive",
            analysis: '{"verdict":"pass","defects":[{"description":" "}]}',
            reason: { code: "DEFECT_UNUSABLE", detail: "defects[0] states no severity" },
          },
        ],
      },
    });
    validateVisualQaEvidence(partial);
    const [shot, failed, absent] = partial.evaluations;
    assert.equal(shot?.inconclusive_cause?.code, "DEFECT_UNUSABLE");
    assert.deepEqual(shot?.defects, [{ severity: "unstated", description: "unstated" }]);
    // A screenshot file that is gone is recorded with unknown size, never guessed.
    assert.deepEqual(shot?.screenshot, {
      sha256: "a".repeat(64),
      bytes: null,
      width: null,
      height: null,
    });
    assert.equal(failed?.verdict, "not_run");
    assert.match(failed?.reasons[0] ?? "", /capture failed \(HTTP 0\): boom/);
    assert.equal(absent?.route, "/about");
    assert.deepEqual(absent?.reasons, ["the verifier report has no capture for this pair"]);
    assert.equal(existsSync(missing), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("validation refuses an inconclusive pair with no reason", () => {
  const evidence = buildVisualQaEvidence({
    buildId: "b",
    clientId: "c",
    runId: "r",
    target: "t",
    reportPath: "/r.json",
    pages: ["/"],
    viewports: ["ipad"],
    report: { status: "BLOCKED", captures: [], evaluations: [] },
  });
  const broken = structuredClone(evidence);
  const pair = broken.evaluations[0];
  assert.ok(pair);
  pair.verdict = "inconclusive";
  pair.reasons = [];
  assert.throws(() => validateVisualQaEvidence(broken), /inconclusive with no recorded reason/);
});
