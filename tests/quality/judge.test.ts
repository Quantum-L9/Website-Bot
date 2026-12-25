// L9_META: layer=test, role=site_quality_blind_judge, status=active, version=1.0.0
//
// scripts/quality/judge.ts with an injected capture and evaluator: no paid API
// is called. Absent keys are NOT_RUN, unusable output is BLOCKED, and only a
// decisive, blind, candidate-preferred result is a PASS.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { assertJudgeReport } from "@quantum-l9/bot-interop";
import {
  aggregate,
  blindJudgeCritique,
  CaptureHttpError,
  DIMENSIONS,
  type JudgeDeps,
  type JudgeInvocation,
  normalizeTrial,
  orientations,
  parseJudgeArgs,
  runJudge,
  wilsonLowerBound,
} from "../../scripts/quality/judge.js";
import { toJudgeReport } from "../../src/validation/judge-report.js";

const work = mkdtempSync(join(tmpdir(), "wb-quality-judge-"));
test.after(() => rmSync(work, { recursive: true, force: true }));

function verdict(preference: "A" | "B" | "TIE", score: number, defectsA: string[] = ["NONE"]) {
  return JSON.stringify({
    preference,
    confidence: 0.8,
    dimensions: Object.fromEntries(DIMENSIONS.map((dimension) => [dimension, score])),
    critical_defects_a: defectsA,
    critical_defects_b: ["NONE"],
    short_reason: "synthetic",
  });
}

function invocation(name: string): JudgeInvocation {
  return {
    candidate: { url: "https://candidate.example" },
    baseline: { url: "https://baseline.example" },
    pages: ["/", "/contact"],
    viewports: ["desktop_1440", "iphone_14"],
    trials: 3,
    runId: name,
    clientId: "judge-fixture",
    reportPath: join(work, name, "report.json"),
  };
}

/** The judge sees images [A, B]; `prefers` picks which file it prefers. */
function deps(prefers: (images: string[]) => string, env = { DEEPSEEK_API_KEY: "k" }) {
  const calls: Array<{ prompt: string; images: string[] }> = [];
  const captured: string[] = [];
  const value: JudgeDeps & { calls: typeof calls; captured: string[] } = {
    env,
    calls,
    captured,
    capture: async (url, _viewport, file) => {
      captured.push(url);
      writeFileSync(file, url);
    },
    loadJudge: async () => ({
      judge: async (_instruction, prompt, images) => {
        calls.push({ prompt, images });
        return prefers(images);
      },
    }),
  };
  return value;
}

const candidateIsA = (images: string[]) => basename(images[0] ?? "").startsWith("candidate");

test("absent evaluator credentials are NOT_RUN: nothing captured, nothing judged", async () => {
  const fake = deps(() => verdict("A", 1), {} as { DEEPSEEK_API_KEY: string });
  const report = await runJudge(invocation("no-key"), fake);
  assert.equal(report.status, "NOT_RUN");
  assert.deepEqual(report.reasons, ["MISSING_EVALUATOR_CREDENTIALS"]);
  assert.equal(fake.captured.length, 0);
  assert.equal(fake.calls.length, 0);
});

test("a judge that always prefers the candidate PASSES, blind to which side it is", async () => {
  const fake = deps((images) =>
    verdict(candidateIsA(images) ? "A" : "B", candidateIsA(images) ? -2 : 2),
  );
  const report = await runJudge(invocation("candidate-wins"), fake);
  assert.equal(report.status, "PASS", report.reasons.join(","));
  assert.equal(report.trials.length, 12);
  assert.equal(report.aggregate.candidate_wins, 12);
  assert.ok((report.aggregate.wilson_lower_bound ?? 0) > 0.5);
  assert.equal(report.aggregate.mean_delta.visual_hierarchy, 2);
  // Both orientations were used, and no prompt names a side.
  assert.ok(report.trials.some((trial) => trial.candidate_side === "A"));
  assert.ok(report.trials.some((trial) => trial.candidate_side === "B"));
  for (const call of fake.calls) assert.doesNotMatch(call.prompt, /candidate|baseline/i);
});

test("a judge that prefers the baseline FAILS (the 2/30 golden outcome)", async () => {
  const report = await runJudge(
    invocation("baseline-wins"),
    deps((images) => verdict(candidateIsA(images) ? "B" : "A", candidateIsA(images) ? 2 : -2)),
  );
  assert.equal(report.status, "FAIL");
  assert.ok(report.reasons.includes("CANDIDATE_NOT_PREFERRED"));
  assert.equal(report.aggregate.candidate_wins, 0);
});

test("a candidate critical defect FAILS even when preferred", async () => {
  const report = await runJudge(
    invocation("critical"),
    deps((images) =>
      candidateIsA(images)
        ? verdict("A", -1, ["BROKEN_IMAGE"])
        : JSON.stringify({ ...JSON.parse(verdict("B", 1)), critical_defects_b: ["BROKEN_IMAGE"] }),
    ),
  );
  assert.equal(report.status, "FAIL");
  assert.ok(report.reasons.includes("CANDIDATE_CRITICAL_DEFECT"));
});

test("unparseable judge output is BLOCKED, never PASS", async () => {
  const report = await runJudge(
    invocation("prose"),
    deps(() => "Image B looks better overall."),
  );
  assert.equal(report.status, "BLOCKED");
  assert.ok(report.reasons.includes("VERDICT_INVALID"));
});

test("an evaluator error is BLOCKED", async () => {
  const fake = deps(() => {
    throw new Error("DeepSeek 503");
  });
  const report = await runJudge(invocation("eval-error"), fake);
  assert.equal(report.status, "BLOCKED");
  assert.ok(report.reasons.includes("EVALUATION_FAILED"));
});

test("a missing baseline screenshot is BLOCKED", async () => {
  const inv = { ...invocation("shots"), baseline: { screenshots: join(work, "no-shots") } };
  const report = await runJudge(
    inv,
    deps(() => verdict("A", 0)),
  );
  assert.equal(report.status, "BLOCKED");
  assert.ok(report.reasons.includes("CAPTURE_FAILED"));
});

test("normalization maps B-relative scores to candidate-relative", () => {
  const asB = normalizeTrial(verdict("B", 2), "B");
  assert.equal(asB.candidate_preference, "CANDIDATE");
  assert.equal(asB.candidate_delta.visual_hierarchy, 2);
  const asA = normalizeTrial(verdict("B", 2), "A");
  assert.equal(asA.candidate_preference, "BASELINE");
  assert.equal(asA.candidate_delta.visual_hierarchy, -2);
  assert.equal(
    normalizeTrial(`\`\`\`json\n${verdict("TIE", 0)}\n\`\`\``, "A").candidate_preference,
    "TIE",
  );
  assert.equal(
    normalizeTrial(JSON.stringify({ preference: "A" }), "A").candidate_preference,
    "INVALID",
  );
});

test("orientation: trial 2 reverses trial 1 and the sequence is seeded", () => {
  const sides = orientations("run:/::desktop_1440", 3);
  assert.notEqual(sides[0], sides[1]);
  assert.deepEqual(orientations("run:/::desktop_1440", 3), sides);
});

test("Wilson lower bound and aggregation", () => {
  assert.equal(wilsonLowerBound(0, 0), 0);
  assert.ok(wilsonLowerBound(2, 30) < 0.05);
  assert.ok(wilsonLowerBound(30, 30) > 0.88);
  assert.equal(aggregate([]).win_rate, null);
});

test("argument parsing requires a candidate, a baseline and pages", () => {
  assert.throws(() => parseJudgeArgs(["--baseline-url", "https://b", "--pages", "/"]), /candidate/);
  assert.throws(() => parseJudgeArgs(["--candidate-url", "https://c", "--pages", "/"]), /baseline/);
  assert.throws(
    () => parseJudgeArgs(["--candidate-url", "https://c", "--baseline-url", "https://b"]),
    /--pages/,
  );
  const parsed = parseJudgeArgs([
    "--candidate-dist",
    "build/x",
    "--baseline-screenshots",
    "shots",
    "--pages",
    "/,contact",
  ]);
  assert.deepEqual(parsed.pages, ["/", "/contact"]);
  assert.deepEqual(parsed.viewports, ["desktop_1440", "iphone_14"]);
  assert.equal(parsed.trials, 3);
});

// ── Critique report (ADR-0021, Campaign 8 section 10a) ──────────────────────

const ADVISORY = {
  mode: "advisory",
  source: "default",
  env_name: "WEBSITE_BOT_JUDGE_ENFORCEMENT",
} as const;
const critiqueOf = (report: Awaited<ReturnType<typeof runJudge>>) =>
  blindJudgeCritique(report, {
    buildId: "build-1",
    clientId: "judge-fixture",
    enforcement: ADVISORY,
    writtenTo: join(work, "critique.json"),
    effect: "run_continued",
    buildDigest: "a".repeat(64),
    env: {},
  });

/** A baseline-preferring verdict that also names located findings on both images. */
function baselineWinsWithFindings(images: string[]): string {
  const candidateSide = candidateIsA(images) ? "A" : "B";
  const baselineSide = candidateSide === "A" ? "B" : "A";
  return JSON.stringify({
    ...JSON.parse(verdict(baselineSide, candidateSide === "A" ? 2 : -2)),
    findings: [
      {
        image: candidateSide,
        dimension: "conversion_clarity",
        section: "hero",
        region: "top, right of the headline",
        quoted_text: "Get a quote",
        observed: "the only call to action is grey on grey",
        why: "the primary action is hard to see",
        severity: "major",
        confidence: 0.7,
        direction: "template_or_styling",
      },
      { image: candidateSide, dimension: "brand_coherence", observed: "", severity: "minor" },
      { image: baselineSide, dimension: "visual_hierarchy", observed: "about the other site" },
    ],
    passes: [{ image: candidateSide, dimension: "mobile_usability", observed: "no overflow" }],
  });
}

test("critique: every failing trial has located findings for the candidate only", async () => {
  const fake = deps(baselineWinsWithFindings);
  const report = await runJudge(invocation("critique-fail"), fake);
  const critique = critiqueOf(report);
  assert.equal(critique.verdict.overall, "fail");
  assert.equal(critique.verdict.per_trial.length, 12);
  assert.ok(critique.verdict.per_trial.every((trial) => trial.verdict === "fail"));
  for (const trial of critique.verdict.per_trial)
    assert.ok(
      critique.findings.some((finding) => finding.trial_id === trial.trial_id),
      `${trial.trial_id} has findings`,
    );
  // The judge's own located findings: section and quoted text, one per trial.
  const located = critique.findings.filter((finding) => finding.location.section);
  assert.equal(located.length, 12, "one located finding per trial");
  assert.ok(located.every((finding) => finding.supported));
  const first = located[0];
  assert.equal(first?.criterion, "conversion_clarity");
  assert.equal(first?.location.section, "hero");
  assert.equal(first?.location.quoted_text, "Get a quote");
  assert.match(first?.location.screenshot ?? "", /candidate/);
  assert.equal(first?.severity, "major");
  assert.equal(first?.confidence, 0.7);
  assert.equal(first?.suggested_direction, "template_or_styling");
  // A finding without location or evidence is kept, flagged, never counted as located.
  const opinion = critique.findings.find((finding) => finding.criterion === "brand_coherence");
  assert.equal(opinion?.supported, false);
  assert.match(opinion?.unsupported_reason ?? "", /no evidence/);
  // Nothing the judge said about the baseline image is a finding about this build.
  assert.ok(critique.findings.every((finding) => finding.observed !== "about the other site"));
  // Lost dimensions become findings, located at their route and evidenced by the score.
  assert.ok(
    critique.findings.some(
      (finding) =>
        finding.criterion === "visual_hierarchy" &&
        finding.supported &&
        /scored -2/.test(finding.observed),
    ),
  );
  assert.ok(critique.passes.some((pass) => pass.criterion === "mobile_usability"));
  assert.equal(critique.subject.build_id, "build-1");
  assert.equal(
    critique.subject.artifacts.filter((artifact) => artifact.kind === "screenshot").length,
    4,
  );
  assert.ok(critique.subject.artifacts.every((artifact) => artifact.sha256 !== null));
  assert.match(critique.verdict.computation, /0\/12 decisive trials won/);
  assert.equal(critique.producer.enforcement.mode, "advisory");
  // What is written is the shared l9.judge-report/v1, valid against its validator.
  const shared = toJudgeReport(critique);
  assertJudgeReport(shared);
  assert.equal(shared.producer.judge_id, "website-bot.blind-judge");
  assert.equal(shared.verdict.per_trial.length, 12);
  assert.equal(
    shared.findings.find((f) => f.criterion === "brand_coherence")?.unsupported_opinion,
    true,
  );
  assert.equal(
    shared.findings.find((f) => f.criterion === "conversion_clarity")?.location?.quoted_span,
    "Get a quote",
  );
  // The findings request never names a side.
  for (const call of fake.calls) assert.match(call.prompt, /"findings"/);
});

test("critique: an unparseable verdict is inconclusive and keeps what was received", async () => {
  const report = await runJudge(
    invocation("critique-prose"),
    deps(() => "Image B looks better overall."),
  );
  const critique = critiqueOf(report);
  assert.equal(critique.verdict.overall, "inconclusive");
  assert.ok(critique.verdict.per_trial.every((trial) => trial.verdict === "inconclusive"));
  assert.equal(critique.received.length, 12);
  assert.equal(critique.received[0]?.excerpt, "Image B looks better overall.");
  const shared = toJudgeReport(critique);
  assertJudgeReport(shared);
  assert.match(
    shared.not_assessed.map((item) => item.reason).join(),
    /Image B looks better overall/,
  );
});

test("critique: an errored call is inconclusive with its error, and no call is repeated", async () => {
  const fake = deps(() => {
    throw new Error("DeepSeek 503");
  });
  const report = await runJudge(invocation("critique-error"), fake);
  const critique = critiqueOf(report);
  assert.equal(critique.verdict.overall, "inconclusive");
  assert.equal(critique.verdict.per_trial.length, 12);
  assert.match(critique.received[0]?.error ?? "", /DeepSeek 503/);
  assertJudgeReport(toJudgeReport(critique));
  // ADR-0020: one call per trial, never a re-ask. ADR-0028 clause 12: the third failed call ends the
  // run, which can reach no verdict any more; the nine trials left are not asked for.
  assert.equal(fake.calls.length, 3);
});

test("critique: a judge that did not run is not_run, with nothing received", async () => {
  const report = await runJudge(
    invocation("critique-no-key"),
    deps(() => verdict("A", 1), {} as { DEEPSEEK_API_KEY: string }),
  );
  assert.equal(critiqueOf(report).verdict.overall, "not_run");
});

// ── Baseline mapping and ties (ADR-0021 section 5) ───────────────────────────

test("a candidate route the baseline does not have is judged against the baseline home page", async () => {
  const fake = deps((images) =>
    verdict(candidateIsA(images) ? "A" : "B", candidateIsA(images) ? -2 : 2),
  );
  const capture = fake.capture;
  fake.capture = async (url, viewport, file) => {
    if (url === "https://baseline.example/contact") throw new CaptureHttpError(url, 404);
    await capture(url, viewport, file);
  };
  const report = await runJudge(invocation("baseline-404"), fake);
  assert.equal(report.status, "PASS", report.reasons.join(","));
  assert.equal(report.trials.length, 12, "every pair was judged");
  const contact = report.captures?.find((capture) => capture.pair === "/contact::desktop_1440");
  assert.equal(contact?.baseline.route, "/");
  assert.equal(contact?.baseline.source, "https://baseline.example/");
  assert.match(contact?.baseline.mapped ?? "", /no \/contact \(HTTP 404\)/);
  // The baseline home page is captured for "/" and again in place of the
  // missing /contact, at both viewports (exact URL match).
  assert.equal(fake.captured.filter((url) => url === "https://baseline.example/").length, 4);
  const critique = critiqueOf(report);
  assert.ok(
    critique.uncertainty.notes.some((note) => /judged against the baseline home page/.test(note)),
  );
});

test("a baseline that fails for another reason still blocks: only a missing route is mapped", async () => {
  const fake = deps(() => verdict("A", 0));
  const capture = fake.capture;
  fake.capture = async (url, viewport, file) => {
    if (new URL(url).hostname === "baseline.example") throw new CaptureHttpError(url, 503);
    await capture(url, viewport, file);
  };
  const report = await runJudge(invocation("baseline-503"), fake);
  assert.equal(report.status, "BLOCKED");
  assert.ok(report.reasons.includes("CAPTURE_FAILED"));
});

test("a run whose trials are all ties is INCONCLUSIVE, not FAIL", async () => {
  const report = await runJudge(
    invocation("all-ties"),
    deps(() => verdict("TIE", 0)),
  );
  assert.equal(report.status, "INCONCLUSIVE");
  assert.ok(report.reasons.includes("NO_DECISIVE_TRIALS"));
  assert.equal(critiqueOf(report).verdict.overall, "inconclusive");
});
