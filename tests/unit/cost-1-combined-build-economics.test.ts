// L9_META: layer=test, role=combined_build_economics_contract, status=active, version=1.0.0
//
// Campaign 9 COST-1: one build-level cost report over both bots. After every
// SEO-Bot leg (success or typed failure), and before the first leg of a
// resumed pass, Website-Bot reads SEO-Bot's existing run evidence
// (l9.seo-bot-provider-attempts/v1) and records it as the separate source
// "seo_bot", never inside its own llm class. A failed or resumed pass adds to
// the record; unreadable evidence is unresolved with its reason, never zero;
// and the per-build cap is checked against the combined measured figure.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  SEO_BOT_PROVIDER_ATTEMPTS_PATH,
  SeoBuildIntelligenceHttpClient,
} from "../../src/intelligence/SeoBuildIntelligenceHttpClient.js";
import type { SeoBotProviderAttemptReceipt } from "../../src/intelligence/SeoBuildIntelligencePort.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  type BuildEconomics,
  deriveCombinedEconomics,
  formatEconomicsLine,
  formatEconomicsReport,
} from "../../src/pipeline/evidence/BuildEconomics.js";
import { specDigest } from "../../src/pipeline/ResumeTarget.js";
import {
  loadSeoBotSpendBounds,
  seoBotLegUpperBoundUsd,
} from "../../src/pipeline/SeoBotSpendBounds.js";
import {
  readBuildEconomics,
  SpendLedger,
  seoBotSpendLedgerFor,
} from "../../src/pipeline/SpendLedger.js";
import { makeLandscape, makeSeoBlueprint, makeSeoRoute } from "./redesign-fixtures.js";
import { issuedFor, legIdentityOf } from "./seo-bot-leg-fixtures.js";

const CLIENT = "cost-1-client";
const BLUEPRINT = "/api/build-intelligence/seo-content-blueprint";
const CONTENT = "/api/build-intelligence/structured-content";
const SEO_RUN = "seo-run:cost1";
const SPEC = specDigest({ spec: "cost-1" });
/**
 * A one-route PageContentContract stand-in: since P-7 a structured-content
 * leg is reserved per route, so the request must carry its route list.
 */
const ONE_ROUTE_CONTRACT = { payload: { routes: [{ route_id: "/", path: "/" }] } } as never;

let buildSeq = 0;
function buildId(): string {
  buildSeq += 1;
  return `cost-1-build-${process.pid}-${buildSeq}`;
}

function receipt(
  id: string,
  operation: string,
  cost: number | null,
  attempt: "initial" | "repair" = "initial",
): SeoBotProviderAttemptReceipt {
  return {
    attempt_id: id,
    operation,
    purpose: `[build-intelligence] ${operation}`,
    batch: null,
    attempt,
    transport_retry: 0,
    provider: "deepseek",
    model: "deepseek-v4-flash",
    policy: "json",
    temperature: 0,
    max_tokens: 4000,
    dispatched: true,
    duration_ms: 1200,
    finish_reason: "stop",
    prompt_tokens: 1000,
    completion_tokens: 500,
    reasoning_tokens: 0,
    cost_usd: cost,
    pricing_basis: "deepseek-peak-table",
    outcome: cost === null ? "TRANSPORT_ERROR" : "OK",
  };
}

/** SEO-Bot's provider-attempts document, with totals computed like SEO-Bot does. */
function attemptsDoc(
  build: string,
  attempts: SeoBotProviderAttemptReceipt[],
  legFailures: Array<{
    leg: string;
    code: string;
    operation: string | null;
    batch: string | null;
  }> = [],
): Record<string, unknown> {
  return {
    schema: "l9.seo-bot-provider-attempts/v1",
    run_id: SEO_RUN,
    client_id: CLIENT,
    build_id: build,
    produced_at: "2026-12-01T00:00:00.000Z",
    attempt_count: attempts.length,
    attempts,
    spend_usd: attempts.reduce((sum, entry) => sum + (entry.cost_usd ?? 0), 0),
    unpriced_attempt_count: attempts.filter((entry) => entry.cost_usd === null).length,
    leg_failures: legFailures,
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "x-l9-seo-run-id": SEO_RUN },
  });
}

type Answer = (path: string, init?: RequestInit) => Response | Promise<Response>;

/** The fixture blueprint, issued for the request's client and build as SEO-Bot does. */
const blueprintFor = (landscape: ReturnType<typeof makeLandscape>, init?: RequestInit) =>
  issuedFor(makeSeoBlueprint(landscape, [makeSeoRoute("/", "/")]), legIdentityOf(init));

function seoBot(answer: Answer, seen: string[]): SeoBuildIntelligenceHttpClient {
  const fake = async (url: string | URL | Request, init?: RequestInit) => {
    const parsed = new URL(String(url));
    seen.push(`${init?.method ?? "GET"} ${parsed.pathname}`);
    return answer(parsed.pathname, init);
  };
  return new SeoBuildIntelligenceHttpClient(
    "https://seo-bot.example",
    "machine-key-123",
    fake as typeof fetch,
    fake as typeof fetch,
    // AUD2-F9's retry backoff, without the wait.
    async () => {},
  );
}

function open(rootDir: string, build: string, resume: boolean, capUsd?: number): SpendLedger {
  return SpendLedger.open({
    buildId: build,
    clientId: CLIENT,
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    specPath: "spec.yaml",
    specDigest: SPEC,
    rootDir,
    resume,
    ...(capUsd === undefined ? {} : { capUsd }),
  });
}

function blueprintRequest(build: string) {
  return { client_id: CLIENT, build_id: build, routes: [], business_facts: [] };
}

const CONTENT_REJECTED = {
  error: "CONTENT_REQUIREMENT_UNSATISFIED",
  message: "route /services left a required slot unsatisfied",
  run_id: SEO_RUN,
  provider_attempts: `/api/build-intelligence/run-evidence/${SEO_RUN}/provider-attempts`,
};

void test("a build with a failed pass and a resumed pass reports both passes and both bots", async () => {
  const root = mkdtempSync(join(tmpdir(), "cost-1-two-pass-"));
  const build = buildId();
  try {
    // Pass 1: the blueprint leg fails in SEO-Bot (422) after an initial call
    // and a schema repair; Website-Bot spent $0.02 on its own LLM.
    const pass1Attempts = [
      receipt("a1", "SEO_CONTENT_BLUEPRINT", 0.01),
      receipt("a2", "SEO_CONTENT_BLUEPRINT", 0.012, "repair"),
    ];
    const failure = {
      leg: "seo_content_blueprint",
      code: "CONTENT_REQUIREMENT_UNSATISFIED",
      operation: "SEO_CONTENT_BLUEPRINT",
      batch: null,
    };
    const seen1: string[] = [];
    const client1 = seoBot(
      (path) =>
        path === BLUEPRINT
          ? json(422, CONTENT_REJECTED)
          : json(200, attemptsDoc(build, pass1Attempts, [failure])),
      seen1,
    );
    const ledger1 = open(root, build, false);
    ledger1.beginRun(false);
    ledger1.beginStage("redesign-content-authority");
    ledger1.charge("llm", 0.02, "provider_reported");
    await assert.rejects(
      client1.createSEOContentBlueprint(blueprintRequest(build)),
      (error: unknown) => error instanceof BuildError && error.code === "SEO_BOT_CONTENT_REJECTED",
      "the leg's own typed failure is what the caller sees",
    );
    assert.deepEqual(seen1, [`POST ${BLUEPRINT}`, `GET ${SEO_BOT_PROVIDER_ATTEMPTS_PATH}`]);
    ledger1.endStage("redesign-content-authority", {
      ok: false,
      durationMs: 1,
      errorCode: "SEO_BOT_CONTENT_REJECTED",
    });
    ledger1.finishRun("failed");
    assert.equal(seoBotSpendLedgerFor(CLIENT, build), undefined, "released when the pass ends");

    // Pass 2 (resume): SEO-Bot's ledger for the run still holds pass 1's
    // attempts and now adds this pass's blueprint call; Website-Bot spends $0.03.
    const pass2Attempts = [...pass1Attempts, receipt("b1", "SEO_CONTENT_BLUEPRINT", 0.015)];
    const landscape = makeLandscape();
    const seen2: string[] = [];
    let blueprintCalled = false;
    const client2 = seoBot((path, init) => {
      if (path === BLUEPRINT) {
        blueprintCalled = true;
        return json(200, blueprintFor(landscape, init));
      }
      return json(
        200,
        attemptsDoc(build, blueprintCalled ? pass2Attempts : pass1Attempts, [failure]),
      );
    }, seen2);
    const ledger2 = open(root, build, true);
    ledger2.beginRun(true);
    ledger2.beginStage("redesign-content-authority");
    ledger2.charge("llm", 0.03, "provider_reported");
    await client2.createSEOContentBlueprint(blueprintRequest(build));
    assert.deepEqual(
      seen2,
      [
        `GET ${SEO_BOT_PROVIDER_ATTEMPTS_PATH}`,
        `POST ${BLUEPRINT}`,
        `GET ${SEO_BOT_PROVIDER_ATTEMPTS_PATH}`,
      ],
      "a resumed pass reads the run's evidence before its first leg, and after every leg",
    );
    ledger2.endStage("redesign-content-authority", { ok: true, durationMs: 1 });
    ledger2.finishRun("success");

    const record = readBuildEconomics(root) as BuildEconomics;
    assert.ok(record.combined, "the persisted record carries the combined view");
    const combined = record.combined;
    assert.deepEqual(combined, deriveCombinedEconomics(record));
    assert.equal(combined.cap_applies_to, "combined_measured");
    assert.equal(combined.website_bot.spend_usd, 0.05);
    assert.equal(combined.website_bot.by_class.llm, 0.05, "Website-Bot's llm class is its own");
    assert.equal(combined.seo_bot.measured_usd, 0.037);
    assert.equal(combined.total_measured_usd, 0.087);
    assert.equal(
      combined.seo_bot.attempts,
      3,
      "attempts re-reported on resume are not counted twice",
    );
    assert.equal(combined.seo_bot.calls, 3);
    assert.equal(combined.seo_bot.repairs, 1);
    assert.deepEqual(combined.seo_bot.by_provider, {
      deepseek: { measured_usd: 0.037, calls: 3, unpriced: 0 },
    });
    assert.deepEqual(Object.keys(combined.seo_bot.by_operation), ["SEO_CONTENT_BLUEPRINT"]);
    assert.deepEqual(
      combined.passes.map((pass) => [
        pass.pass,
        pass.resumed,
        pass.status,
        pass.website_bot_usd,
        pass.seo_bot_status,
        pass.seo_bot_measured_usd,
      ]),
      [
        [1, false, "failed", 0.02, "measured", 0.022],
        [2, true, "success", 0.03, "measured", 0.015],
      ],
    );
    assert.equal(combined.complete, true);
    assert.equal(record.seo_bot?.leg_failures.length, 1, "a re-reported leg failure is kept once");
    assert.equal(record.seo_bot?.leg_failures[0]?.pass, 1);
    assert.equal(record.totals.spend_usd, 0.05, "totals stay Website-Bot's own ledger");

    const line = formatEconomicsLine(record);
    assert.match(
      line,
      /^Build economics: \$0\.0870 total \(\$0\.0500 Website-Bot, \$0\.0370 SEO-Bot, 3 calls, 1 repairs\) of cap \$10\.00/,
    );
    const report = formatEconomicsReport(record);
    assert.match(report, /pass 1 failed: Website-Bot \$0\.0200; SEO-Bot measured \$0\.0220/);
    assert.match(report, /pass 2 \(resume\) success: Website-Bot \$0\.0300; SEO-Bot measured/);
    assert.match(
      report,
      /leg failure \(pass 1\): seo_content_blueprint CONTENT_REQUIREMENT_UNSATISFIED/,
    );
    assert.match(report, /Every figure above is measured\./);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("unreadable SEO-Bot evidence is recorded as unresolved with its reason, never as zero", async (t) => {
  const cases: Array<[string, Answer, RegExp]> = [
    [
      "404 from the run-evidence route",
      () => json(404, { error: "RUN_EVIDENCE_NOT_FOUND", message: "no evidence" }),
      /answered 404 RUN_EVIDENCE_NOT_FOUND/,
    ],
    [
      "a document whose spend contradicts its receipts",
      (path) => {
        const document = attemptsDoc(path, [receipt("x1", "SEO_CONTENT_BLUEPRINT", 0.01)]);
        return json(200, { ...document, spend_usd: 0 });
      },
      /document rejected/,
    ],
    [
      "a transport failure",
      () => {
        throw new TypeError("fetch failed");
      },
      /unreachable: fetch failed/,
    ],
  ];
  for (const [label, evidence, reason] of cases)
    await t.test(label, async () => {
      const root = mkdtempSync(join(tmpdir(), "cost-1-unresolved-"));
      const build = buildId();
      try {
        const client = seoBot(
          (path) =>
            path === BLUEPRINT
              ? json(502, { error: "DEEPSEEK_OUTPUT_TRUNCATED", message: "cut" })
              : evidence(build),
          [],
        );
        const ledger = open(root, build, false);
        ledger.beginRun(false);
        ledger.beginStage("redesign-content-authority");
        await assert.rejects(
          client.createSEOContentBlueprint(blueprintRequest(build)),
          (error: unknown) =>
            error instanceof BuildError && error.code === "SEO_BOT_PROVIDER_FAILED",
          "an evidence-read failure never replaces the leg's own failure",
        );
        ledger.finishRun("failed");
        const record = readBuildEconomics(root) as BuildEconomics;
        const read = record.seo_bot?.reads.at(-1);
        assert.equal(read?.status, "unresolved");
        assert.match(String(read?.reason), reason);
        const pass = record.combined?.passes[0];
        assert.equal(pass?.seo_bot_status, "unresolved");
        assert.match(String(pass?.seo_bot_reason), reason);
        assert.equal(record.combined?.complete, false);
        assert.ok(
          record.combined?.unresolved.some((entry) =>
            entry.startsWith("pass 1: SEO-Bot spend unresolved"),
          ),
        );
        assert.match(formatEconomicsLine(record), /measured total \(incomplete\)/);
        assert.match(formatEconomicsLine(record), /, SEO-Bot UNRESOLVED for pass 1,/);
        assert.doesNotMatch(
          formatEconomicsLine(record),
          /\$0\.0000 SEO-Bot/,
          "an unknown SEO-Bot amount is never printed as zero",
        );
        assert.match(formatEconomicsReport(record), /NOT MEASURED/);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
});

void test("an unpriced SEO-Bot attempt keeps the report incomplete instead of counting as zero", async () => {
  const root = mkdtempSync(join(tmpdir(), "cost-1-unpriced-"));
  const build = buildId();
  try {
    const attempts = [
      receipt("u1", "STRUCTURED_CONTENT_GENERATION", 0.02),
      receipt("u2", "STRUCTURED_CONTENT_GENERATION", null),
    ];
    const client = seoBot(
      (path) =>
        path === CONTENT
          ? json(502, { error: "TRANSPORT_ERROR", message: "reset" })
          : json(200, attemptsDoc(build, attempts)),
      [],
    );
    const ledger = open(root, build, false);
    ledger.beginRun(false);
    await assert.rejects(
      client.createStructuredContent({
        client_id: CLIENT,
        build_id: build,
        page_content_contract: ONE_ROUTE_CONTRACT,
      }),
    );
    ledger.finishRun("failed");
    const combined = (readBuildEconomics(root) as BuildEconomics).combined;
    assert.equal(combined?.seo_bot.measured_usd, 0.02);
    assert.equal(combined?.seo_bot.unpriced_attempts, 1);
    assert.equal(combined?.passes[0]?.seo_bot_status, "measured");
    assert.equal(combined?.complete, false);
    assert.match(
      String(combined?.unresolved.join("\n")),
      /1 SEO-Bot provider attempt\(s\) carry no cost/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("the cap check trips on the combined measured figure before the next SEO-Bot leg", async () => {
  const root = mkdtempSync(join(tmpdir(), "cost-1-cap-"));
  const build = buildId();
  try {
    const landscape = makeLandscape();
    const seen: string[] = [];
    const client = seoBot(
      (path, init) =>
        path === BLUEPRINT
          ? json(200, blueprintFor(landscape, init))
          : json(200, attemptsDoc(build, [receipt("c1", "SEO_CONTENT_BLUEPRINT", 1.2)])),
      seen,
    );
    const ledger = open(root, build, false, 2);
    const reserve = ledger.seoBotLegReserveUsd("structured_content", 1);
    assert.equal(
      reserve,
      seoBotLegUpperBoundUsd(loadSeoBotSpendBounds(), "structured_content", 1),
      "the SEO-Bot leg reservation is derived from config/seo-bot-spend-bounds.json",
    );
    assert.equal(reserve, 1.477935, "one route: 8 generation + 24 judge dispatches (SEO-Bot #214)");
    ledger.beginRun(false);
    ledger.beginStage("redesign-content-authority");
    ledger.charge("llm", 0.03, "provider_reported");
    // Website-Bot's own spend alone ($0.03 of $2.00) would admit the next leg.
    assert.equal(ledger.websiteBotSpentUsd, 0.03);
    await client.createSEOContentBlueprint(blueprintRequest(build));
    assert.equal(ledger.seoBotSpentUsd, 1.2);
    assert.equal(ledger.spentUsd, 1.23);
    assert.equal(ledger.remainingUsd, 0.77);
    await assert.rejects(
      client.createStructuredContent({
        client_id: CLIENT,
        build_id: build,
        page_content_contract: ONE_ROUTE_CONTRACT,
      }),
      (error: unknown) =>
        error instanceof BuildError &&
        error.code === "BUDGET_EXCEEDED" &&
        /class seo_bot spent \$1\.2000 \+ requested \$1\.4779; build spent \$1\.2300 \(SEO-Bot \$1\.2000 measured\) of cap \$2\.0000/.test(
          error.message,
        ),
    );
    assert.ok(!seen.includes(`POST ${CONTENT}`), "the refused leg was never sent");
    // The same combined figure bounds Website-Bot's own LLM admissions.
    assert.throws(
      () => ledger.admit("llm", 1),
      (error: unknown) => error instanceof BuildError && error.code === "BUDGET_EXCEEDED",
    );
    ledger.finishRun("budget_exceeded");
    const record = readBuildEconomics(root) as BuildEconomics;
    assert.equal(record.budget_failure?.spend_class, "llm");
    assert.equal(record.budget_failure?.spent_total_usd, 1.23);
    assert.equal(record.budget_failure?.spent_seo_bot_usd, 1.2);
    assert.equal(record.combined?.cap_enforcement, "full", "every figure was known at admission");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("an unresolved read is re-read before the next leg; if still unresolved the leg is admitted with a warning", async () => {
  const root = mkdtempSync(join(tmpdir(), "cost-1-unresolved-admit-"));
  const build = buildId();
  try {
    const landscape = makeLandscape();
    const seen: string[] = [];
    const client = seoBot(
      (path, init) =>
        path === BLUEPRINT
          ? json(200, blueprintFor(landscape, init))
          : path === CONTENT
            ? json(502, { error: "TRANSPORT_ERROR", message: "reset" })
            : json(503, { error: "UNAVAILABLE", message: "evidence store down" }),
      seen,
    );
    const ledger = open(root, build, false);
    ledger.beginRun(false);
    ledger.beginStage("redesign-content-authority");
    await client.createSEOContentBlueprint(blueprintRequest(build));
    await assert.rejects(
      client.createStructuredContent({
        client_id: CLIENT,
        build_id: build,
        page_content_contract: ONE_ROUTE_CONTRACT,
      }),
      (error: unknown) => error instanceof BuildError && error.code === "SEO_BOT_PROVIDER_FAILED",
      "an evidence outage does not stop the build: the leg itself was sent",
    );
    assert.deepEqual(
      seen,
      [
        `POST ${BLUEPRINT}`,
        `GET ${SEO_BOT_PROVIDER_ATTEMPTS_PATH}`,
        `GET ${SEO_BOT_PROVIDER_ATTEMPTS_PATH}`,
        `POST ${CONTENT}`,
        `GET ${SEO_BOT_PROVIDER_ATTEMPTS_PATH}`,
        // AUD2-F9: the 502 is retried once, through the ledger again.
        `GET ${SEO_BOT_PROVIDER_ATTEMPTS_PATH}`,
        `POST ${CONTENT}`,
        `GET ${SEO_BOT_PROVIDER_ATTEMPTS_PATH}`,
      ],
      "the unresolved read is re-read once before the next leg is admitted",
    );
    ledger.finishRun("failed");
    const record = readBuildEconomics(root) as BuildEconomics;
    assert.deepEqual(
      record.seo_bot?.reads.map((read) => [read.leg, read.phase, read.status]),
      [
        ["seo_content_blueprint", "after", "unresolved"],
        ["structured_content", "before", "unresolved"],
        ["structured_content", "after", "unresolved"],
        // The retried request is admitted through the ledger like the first.
        ["structured_content", "before", "unresolved"],
        ["structured_content", "after", "unresolved"],
      ],
    );
    const warnings = record.seo_bot?.admission_warnings ?? [];
    assert.equal(warnings.length, 2);
    assert.deepEqual(warnings[0]?.unresolved_passes, [1]);
    assert.equal(warnings[0]?.leg, "structured_content");
    assert.equal(warnings[0]?.reserved_usd, ledger.seoBotLegReserveUsd("structured_content", 1));
    assert.equal(record.combined?.cap_enforcement, "partial");
    assert.match(String(record.combined?.cap_warnings[0]), /SEO-Bot spend unresolved for pass 1/);
    assert.match(
      formatEconomicsLine(record),
      /CAP NOT FULLY ENFORCED: 2 SEO-Bot leg\(s\) admitted/,
    );
    assert.match(formatEconomicsReport(record), /CAP NOT FULLY ENFORCED/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("a re-read that recovers the unresolved evidence admits the next leg without a warning", async () => {
  const root = mkdtempSync(join(tmpdir(), "cost-1-recovered-"));
  const build = buildId();
  try {
    const landscape = makeLandscape();
    let evidenceReads = 0;
    const client = seoBot((path, init) => {
      if (path === BLUEPRINT) return json(200, blueprintFor(landscape, init));
      if (path === CONTENT) return json(502, { error: "TRANSPORT_ERROR", message: "reset" });
      evidenceReads += 1;
      return evidenceReads === 1
        ? json(503, { error: "UNAVAILABLE", message: "evidence store down" })
        : json(200, attemptsDoc(build, [receipt("r1", "SEO_CONTENT_BLUEPRINT", 0.04)]));
    }, []);
    const ledger = open(root, build, false);
    ledger.beginRun(false);
    await client.createSEOContentBlueprint(blueprintRequest(build));
    await assert.rejects(
      client.createStructuredContent({
        client_id: CLIENT,
        build_id: build,
        page_content_contract: ONE_ROUTE_CONTRACT,
      }),
    );
    ledger.finishRun("failed");
    const record = readBuildEconomics(root) as BuildEconomics;
    assert.equal(record.seo_bot?.reads[1]?.covers_prior, true);
    assert.deepEqual(record.seo_bot?.admission_warnings, []);
    assert.equal(record.combined?.cap_enforcement, "full");
    assert.equal(record.combined?.passes[0]?.seo_bot_status, "measured");
    assert.equal(record.combined?.seo_bot.measured_usd, 0.04);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("an unresolved pass is recovered by a later read of the same run that still holds its attempts", async () => {
  const root = mkdtempSync(join(tmpdir(), "cost-1-recovered-pass-"));
  const build = buildId();
  try {
    const attempts = [receipt("p1", "SEO_CONTENT_BLUEPRINT", 0.02)];
    const failing = seoBot(
      (path) =>
        path === BLUEPRINT
          ? json(422, CONTENT_REJECTED)
          : json(404, { error: "RUN_EVIDENCE_NOT_FOUND", message: "no evidence" }),
      [],
    );
    const first = open(root, build, false);
    first.beginRun(false);
    await assert.rejects(failing.createSEOContentBlueprint(blueprintRequest(build)));
    first.finishRun("failed");
    // Pass 2 reads SEO-Bot's ledger for the run, which still holds pass 1's attempts.
    const landscape = makeLandscape();
    const healthy = seoBot(
      (path, init) =>
        path === BLUEPRINT
          ? json(200, blueprintFor(landscape, init))
          : json(200, attemptsDoc(build, attempts)),
      [],
    );
    const second = open(root, build, true);
    second.beginRun(true);
    await healthy.createSEOContentBlueprint(blueprintRequest(build));
    second.finishRun("success");
    const record = readBuildEconomics(root) as BuildEconomics;
    assert.deepEqual(
      record.combined?.passes.map((pass) => pass.seo_bot_status),
      ["recovered", "measured"],
    );
    assert.match(
      String(record.combined?.passes[0]?.seo_bot_reason),
      /recovered by a later measured read in pass 2/,
    );
    assert.equal(record.combined?.complete, true);
    assert.equal(record.combined?.seo_bot.measured_usd, 0.02);
    // The resumed pass's first leg re-read while pass 1 was still unresolved, so
    // that admission happened with every figure known: no warning.
    assert.equal(record.combined?.cap_enforcement, "full");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("a record written before SEO-Bot recording reports its earlier passes as not recorded", () => {
  const root = mkdtempSync(join(tmpdir(), "cost-1-legacy-"));
  const build = buildId();
  try {
    const ledger = open(root, build, false);
    ledger.beginRun(false);
    ledger.finishRun("failed");
    const legacy = readBuildEconomics(root) as BuildEconomics;
    delete legacy.seo_bot;
    delete legacy.combined;
    writeFileSync(join(root, "build-economics.json"), JSON.stringify(legacy));
    const before = deriveCombinedEconomics(legacy);
    assert.equal(before.passes[0]?.seo_bot_status, "not_recorded");
    assert.equal(before.complete, false);

    const resumed = open(root, build, true);
    resumed.beginRun(true);
    resumed.finishRun("success");
    const record = readBuildEconomics(root) as BuildEconomics;
    assert.equal(record.seo_bot?.recorded_from_pass, 2);
    assert.deepEqual(
      record.combined?.passes.map((pass) => pass.seo_bot_status),
      ["not_recorded", "not_called"],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("a hand-edited combined figure is rejected as corrupt", () => {
  const root = mkdtempSync(join(tmpdir(), "cost-1-tamper-"));
  const build = buildId();
  try {
    const ledger = open(root, build, false);
    ledger.beginRun(false);
    ledger.finishRun("success");
    const record = readBuildEconomics(root) as BuildEconomics;
    (record.combined as NonNullable<BuildEconomics["combined"]>).total_measured_usd = 0;
    (record.combined as NonNullable<BuildEconomics["combined"]>).seo_bot.measured_usd = 1;
    writeFileSync(join(root, "build-economics.json"), JSON.stringify(record));
    assert.throws(
      () => readBuildEconomics(root),
      (error: unknown) => error instanceof BuildError && error.code === "CHECKPOINT_INVALID",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("with no open pass for the build, an SEO-Bot leg makes no evidence read", async () => {
  const seen: string[] = [];
  const client = seoBot(() => json(500, { error: "X" }), seen);
  await client.createSEOContentBlueprint(blueprintRequest(buildId())).catch(() => undefined);
  assert.deepEqual(seen, [`POST ${BLUEPRINT}`]);
});
