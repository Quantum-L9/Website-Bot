// L9_META: layer=test, role=live_local_proof_harness, status=active, version=1.0.0
//
// The pure parts of the live local-proof acceptance harness
// (scripts/acceptance/live-local-proof): argument parsing and refusals,
// outcome rendering from a build's own records, and the scrub wiring that
// every record write goes through. No Docker, no Infisical, no provider.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Scrubber } from "../../scripts/acceptance/infisical-boot/lib/scrub.mjs";
import {
  BOOTSTRAP_VARIABLES,
  buildSlot,
  capBelowBudget,
  HarnessArgsError,
  missingBootstrap,
  parseHarnessArgs,
  QAP_SPEC,
  specRequestsPaidResearch,
} from "../../scripts/acceptance/live-local-proof/args.js";
import {
  acceptance,
  type BuildOutcome,
  renderOutcome,
  type SeriesOutcome,
  writeScrubbed,
} from "../../scripts/acceptance/live-local-proof/outcome.js";
import {
  judgeSummary,
  readEconomics,
  readJudge,
  readSiteQuality,
  siteQualitySummary,
} from "../../scripts/acceptance/live-local-proof/records.js";
import { SpendLedger } from "../../src/pipeline/SpendLedger.js";

const REPO = join(import.meta.dirname, "..", "..");
const NOW = new Date("2026-12-01T19:00:00.000Z");

/* ── Arguments ───────────────────────────────────────────────────────────── */

void test("defaults: one QAP build at a 10 USD cap, no resume, no evidence dir", () => {
  const args = parseHarnessArgs([], {}, NOW);
  assert.deepEqual(args, {
    runs: 1,
    capUsd: 10,
    resumeOnce: false,
    dryRun: false,
    spec: QAP_SPEC,
    buildIdPrefix: "live-202612011900",
    firstNumber: 1,
  });
});

void test("parses the CTO's invocation and numbers builds and records from --first-number", () => {
  const args = parseHarnessArgs(
    [
      "--runs=2",
      "--cap-usd=10",
      "--resume-once",
      "--build-id-prefix=c9-live",
      "--first-number=8",
      "--evidence-dir=docs/evidence/campaign-9/20261201-live-{n}",
    ],
    { SEO_BOT_CHECKOUT: "/work/SEO-Bot" },
    NOW,
  );
  assert.equal(args.resumeOnce, true);
  assert.equal(args.seoBotCheckout, "/work/SEO-Bot");
  assert.deepEqual(buildSlot(args, 0), {
    number: 8,
    buildId: "c9-live-8",
    evidenceDir: "docs/evidence/campaign-9/20261201-live-8",
  });
  assert.deepEqual(buildSlot(args, 1), {
    number: 9,
    buildId: "c9-live-9",
    evidenceDir: "docs/evidence/campaign-9/20261201-live-9",
  });
});

void test("refuses any flag that names DataForSEO, and any unknown flag", () => {
  for (const flag of [
    "--dataforseo-reserve-usd=1",
    "--use-DataForSEO",
    "--market-research=requested",
  ]) {
    assert.throws(() => parseHarnessArgs([flag], {}, NOW), HarnessArgsError, flag);
  }
  assert.throws(() => parseHarnessArgs(["--dataforseo-reserve-usd=0"]), /never buys research/);
});

void test("refuses a bad run count, cap or evidence template", () => {
  assert.throws(() => parseHarnessArgs(["--runs=0"]), /--runs/);
  assert.throws(() => parseHarnessArgs(["--runs=11"]), /at most 10/);
  assert.throws(() => parseHarnessArgs(["--cap-usd=0"]), /--cap-usd/);
  assert.throws(() => parseHarnessArgs(["--cap-usd=ten"]), /--cap-usd/);
  assert.throws(
    () => parseHarnessArgs(["--runs=2", "--evidence-dir=docs/evidence/campaign-9/x"]),
    /\{n\}/,
  );
  assert.throws(() => parseHarnessArgs(["--build-id-prefix=C9 Live"]), /build-id-prefix/);
});

void test("bootstrap variables are reported by name only", () => {
  const missing = missingBootstrap({
    WEBSITE_BOT_INFISICAL_CLIENT_ID: "id-value",
    WEBSITE_BOT_INFISICAL_CLIENT_SECRET: "  ",
  });
  assert.deepEqual(missing, BOOTSTRAP_VARIABLES.slice(1));
  assert.equal(missing.join(" ").includes("id-value"), false);
});

void test("the QAP spec requests no paid research; a spec that does is refused", () => {
  assert.equal(specRequestsPaidResearch(readFileSync(join(REPO, QAP_SPEC), "utf-8")), false);
  assert.equal(specRequestsPaidResearch("business_name: X\nmarket_research: requested\n"), true);
  assert.equal(
    specRequestsPaidResearch("business_name: X\nmarket_research: not_requested\n"),
    false,
  );
});

void test("a cap below the configured LLM budget is refused before anything starts", () => {
  assert.equal(capBelowBudget(10, undefined), undefined);
  assert.equal(capBelowBudget(10, "10"), undefined);
  assert.match(capBelowBudget(5, undefined) ?? "", /below LLM_BUILD_BUDGET_USD=10/);
  assert.match(capBelowBudget(10, "12") ?? "", /below LLM_BUILD_BUDGET_USD=12/);
});

/* ── Records and rendering ────────────────────────────────────────────────── */

// A registered value the scrubber must remove. Deliberately not shaped like a
// credential: a token-shaped fixture would be (rightly) flagged by gitleaks.
const REGISTERED_VALUE = ["hydrated", "fixture", "value", "for", "scrub", "tests"].join("-");

function economicsFixture(dir: string, failed: boolean): void {
  const ledger = SpendLedger.open({
    buildId: "c9-live-8",
    clientId: "quantumaipartners_com",
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    specPath: QAP_SPEC,
    specDigest: "a".repeat(64),
    rootDir: dir,
    resume: false,
    capUsd: 10,
  });
  ledger.beginRun(false);
  for (const stage of ["domain-spec-loader", "design-intelligence"]) {
    ledger.beginStage(stage);
    ledger.endStage(stage, { ok: true, durationMs: 1200 });
  }
  ledger.beginStage("redesign-content-authority");
  ledger.endStage(
    "redesign-content-authority",
    failed
      ? { ok: false, durationMs: 900, errorCode: "CONTENT_REQUIREMENT_UNSATISFIED" }
      : { ok: true, durationMs: 900 },
  );
  ledger.finishRun(failed ? "failed" : "success");
}

function siteQualityFixture(dir: string): void {
  const finding = (rule: string, severity: string) => ({
    check: rule,
    rule,
    severity,
    page: "/",
    detail: "detail",
    location: {},
    observed: "observed",
    reason: "reason",
    direction: "content",
  });
  writeFileSync(
    join(dir, "site-quality-report.json"),
    JSON.stringify({
      schema: "website-bot.site-quality-report/v1",
      status: "PASS",
      target: "dist",
      business_name: "Quantum AI Partners",
      pages: [],
      summary: { pages: 5, fail: 0, warn: 3, by_check: {} },
      findings: [
        finding("near-duplicate", "warn"),
        finding("near-duplicate", "warn"),
        finding("duplicate", "warn"),
      ],
      errors: [],
    }),
  );
}

function judgeFixture(path: string): void {
  const trial = (id: string, verdict: string, detail?: string) => ({
    trial_id: id,
    route: "/",
    viewport: "iphone_14",
    trial: 1,
    verdict,
    ...(detail ? { detail } : {}),
  });
  writeFileSync(
    path,
    JSON.stringify({
      schema: "website-bot.judge-critique/v1",
      producer: { judge: "visual_qa", enforcement: { mode: "advisory" }, trials_per_pair: 1 },
      verdict: {
        overall: "inconclusive",
        per_trial: [
          trial("t1", "pass"),
          trial("t2", "inconclusive", "EVALUATION_FAILED: the model replied with prose"),
          trial("t3", "inconclusive", "INCOMPLETE_COVERAGE"),
          trial("t4", "inconclusive", "EVALUATION_FAILED"),
        ],
        computation: "worst of trials",
        reasons: [
          "EVALUATION_INCONCLUSIVE: 3 of 4 trials",
          `model text quoting ${REGISTERED_VALUE}`,
        ],
      },
      findings: [
        { severity: "major", supported: true, observed: `MODEL OBSERVED TEXT ${REGISTERED_VALUE}` },
        { severity: "minor", supported: false, observed: "another observation" },
      ],
      uncertainty: { trial_disagreement: [], not_assessed: [{ what: "x", why: "y" }], notes: [] },
      passes: [],
      received: [{ trial_id: "t2", excerpt: `RAW MODEL EXCERPT ${REGISTERED_VALUE}` }],
      disposition: { effect: "run_continued" },
    }),
  );
}

function build(dir: string, judgePath: string, failed: boolean): BuildOutcome {
  return {
    number: 8,
    buildId: "c9-live-8",
    capUsd: 10,
    spec: QAP_SPEC,
    revisions: {
      websiteBot: "5ae9e04c1234",
      seoBot: "c85c267abcd0",
      seoBotOriginMain: "c85c267abcd0",
    },
    passes: [
      {
        kind: "initial",
        startedAt: "2026-12-01T19:09:00.000Z",
        finishedAt: "2026-12-01T19:15:00.000Z",
        exitCode: failed ? 1 : 0,
        wallMs: 335_000,
        failureLines: failed
          ? [`Pipeline FAILED: CONTENT_REQUIREMENT_UNSATISFIED key ${REGISTERED_VALUE}`]
          : [],
      },
    ],
    completed: !failed,
    economics: readEconomics(dir),
    siteQuality: readSiteQuality(dir),
    judges: [
      {
        judge: "visual_qa",
        path: "build/assets/q/c9-live-8/judge-reports/visual_qa.json",
        critique: readJudge(judgePath),
      },
      {
        judge: "blind_judge",
        path: "build/assets/q/c9-live-8/judge-reports/blind_judge.json",
        critique: readJudge(join(dir, "absent.json")),
      },
    ],
    notes: ["teardown verified: nothing named `l9live-x*` remains"],
  };
}

void test("records are read and reduced: stages, site-quality counts by rule, judge counts and reason codes", () => {
  const dir = mkdtempSync(join(tmpdir(), "live-local-proof-records-"));
  try {
    economicsFixture(dir, false);
    siteQualityFixture(dir);
    const judgePath = join(dir, "visual_qa.json");
    judgeFixture(judgePath);

    const economics = readEconomics(dir);
    assert.equal(economics.state, "read");
    const quality = readSiteQuality(dir);
    assert.equal(quality.state, "read");
    if (quality.state === "read")
      assert.deepEqual(siteQualitySummary(quality.value).byRuleAndSeverity, [
        { rule: "duplicate", severity: "warn", count: 1 },
        { rule: "near-duplicate", severity: "warn", count: 2 },
      ]);
    const critique = readJudge(judgePath);
    assert.equal(critique.state, "read");
    if (critique.state === "read") {
      const summary = judgeSummary(critique.value);
      assert.deepEqual(summary.perTrial, { pass: 1, inconclusive: 3 });
      assert.deepEqual(summary.perEvaluationReasons, {
        EVALUATION_FAILED: 2,
        INCOMPLETE_COVERAGE: 1,
      });
      assert.deepEqual(summary.findingsBySeverity, { major: 1, minor: 1 });
      assert.equal(summary.unsupportedFindings, 1);
      // Codes only: the free-text reason is counted, never quoted.
      assert.deepEqual(summary.reasons, ["EVALUATION_INCONCLUSIVE", "UNCODED_REASON"]);
      assert.equal(summary.enforcement, "advisory");
    }
    assert.equal(readJudge(join(dir, "absent.json")).state, "absent");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("a completed build renders the README fields, the cost report and acceptance MET", () => {
  const dir = mkdtempSync(join(tmpdir(), "live-local-proof-render-"));
  try {
    economicsFixture(dir, false);
    siteQualityFixture(dir);
    const judgePath = join(dir, "visual_qa.json");
    judgeFixture(judgePath);
    const series: SeriesOutcome = {
      requested: 1,
      builds: [{ buildId: "c9-live-8", completed: true, resumed: false }],
    };
    const markdown = renderOutcome(build(dir, judgePath, false), series);
    for (const field of [
      "Run",
      "Purpose",
      "Revisions",
      "Mode and input",
      "Result",
      "Failure",
      "Measurements",
      "Gates",
      "Judge reports",
      "Follow-up",
    ])
      assert.match(markdown, new RegExp(`^\\| ${field} \\|`, "m"), field);
    assert.match(
      markdown,
      /\| Result \| \*\*completed\*\*; furthest completed stage `redesign-content-authority` \|/,
    );
    assert.match(markdown, /Website-Bot `5ae9e04c1234`; SEO-Bot `c85c267abcd0`/);
    assert.match(markdown, /no DataForSEO/);
    assert.match(markdown, /3 stage attempts over 1 pass\(es\)/);
    assert.match(
      markdown,
      /Build quantumaipartners_com\/c9-live-8 \(local-proof, REDESIGN_IMPROVE\)/,
    );
    assert.match(
      markdown,
      /rendered-site quality checker PASS: 0 failure\(s\), 3 warning\(s\) over 5 page\(s\)/,
    );
    assert.match(markdown, /\| near-duplicate \| warn \| 2 \|/);
    assert.match(markdown, /\| Trials \| 4: inconclusive 3, pass 1 \|/);
    assert.match(
      markdown,
      /\| Per-evaluation reasons \| EVALUATION_FAILED 2, INCOMPLETE_COVERAGE 1 \|/,
    );
    assert.match(
      markdown,
      /visual_qa: inconclusive \(advisory, run_continued\); blind_judge: no report \(judge not run\)/,
    );
    assert.match(markdown, /MET: 1 consecutive completed build\(s\) with no resume/);
    // No model output reaches the record.
    for (const text of [
      "MODEL OBSERVED TEXT",
      "RAW MODEL EXCERPT",
      "model text quoting",
      "the model replied",
    ])
      assert.equal(markdown.includes(text), false, text);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("a failed build renders its stage, failure lines and acceptance NOT MET", () => {
  const dir = mkdtempSync(join(tmpdir(), "live-local-proof-failed-"));
  try {
    economicsFixture(dir, true);
    const judgePath = join(dir, "visual_qa.json");
    const series: SeriesOutcome = {
      requested: 2,
      builds: [{ buildId: "c9-live-8", completed: false, resumed: true }],
      stoppedEarly: "c9-live-8 failed after its one resume; no further build was started",
    };
    const outcome = build(dir, judgePath, true);
    const [initial] = outcome.passes;
    if (!initial) throw new Error("fixture has an initial pass");
    outcome.passes.push({ ...initial, kind: "resume" });
    const markdown = renderOutcome(outcome, series);
    assert.match(
      markdown,
      /\| Result \| failed \(resumed once, still failed\); furthest completed stage `design-intelligence` \|/,
    );
    assert.match(
      markdown,
      /stage `redesign-content-authority` failed \(CONTENT_REQUIREMENT_UNSATISFIED\)/,
    );
    assert.match(markdown, /## Failure/);
    assert.match(markdown, /site-quality report: not written by this build/);
    assert.match(
      markdown,
      /NOT MET: target 2 consecutive completed build\(s\) with no resume; 1 attempted, 0 completed without resume; series stopped: c9-live-8 failed after its one resume/,
    );
    assert.deepEqual(
      acceptance({
        requested: 2,
        builds: [
          { buildId: "a", completed: true, resumed: false },
          { buildId: "b", completed: true, resumed: true },
        ],
      }).met,
      false,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ── Scrub wiring ────────────────────────────────────────────────────────── */

void test("every record write is scrubbed first, and refused if a secret value would remain", () => {
  const dir = mkdtempSync(join(tmpdir(), "live-local-proof-scrub-"));
  try {
    economicsFixture(dir, true);
    const scrubber = new Scrubber();
    scrubber.add("bootstrap-website", "WEBSITE_BOT_INFISICAL_CLIENT_SECRET", REGISTERED_VALUE);
    const markdown = renderOutcome(build(dir, join(dir, "none.json"), true), {
      requested: 1,
      builds: [{ buildId: "c9-live-8", completed: false, resumed: false }],
    });
    assert.equal(
      markdown.includes(REGISTERED_VALUE),
      true,
      "the fixture's failure line carries the value",
    );
    const path = join(dir, "out", "outcome.md");
    const written = writeScrubbed(path, markdown, scrubber);
    const onDisk = readFileSync(path, "utf-8");
    assert.equal(onDisk, written);
    assert.equal(onDisk.includes(REGISTERED_VALUE), false);
    assert.match(onDisk, /\[scrubbed:bootstrap-website:WEBSITE_BOT_INFISICAL_CLIENT_SECRET\]/);

    // A scrubber that fails to remove a value: nothing is written.
    const broken = {
      scrub: (text: unknown) => String(text),
      leakReport: scrubber.leakReport.bind(scrubber),
    };
    const refused = join(dir, "refused", "outcome.md");
    assert.throws(
      () => writeScrubbed(refused, markdown, broken),
      /refused to write .*1 secret value\(s\) remain/,
    );
    assert.throws(() => readFileSync(refused, "utf-8"), /ENOENT/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
