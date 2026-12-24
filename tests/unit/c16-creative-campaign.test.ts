// L9_META: layer=test, role=c16_creative_campaign, status=active, version=1.0.0
//
// Campaign 16 (ADR-0028): competing creative directions, decided by blind preference.
//  - every direction is authored through the real stages and measured before any judge is asked;
//  - a candidate is promoted only when the judge prefers it; a worse one, a tie and a comparison
//    that could not be made never are;
//  - the leader is REVIEWABLE only when it also passes the benchmark, and what the judge said
//    against it goes back to the author once;
//  - a campaign stopped in the middle buys nothing twice.
// The compiler, the browser and the judge's eye are doubles. No network, no spend.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import {
  atomicWriteManifest,
  buildCampaignManifest,
} from "../../src/campaigns/campaign-manifest.js";
import {
  type CandidatePipeline,
  compilerCampaignDeps,
  loadSiteCampaignConfig,
  type SiteCampaignConfig,
} from "../../src/campaigns/compiler-deps.js";
import { type CreativeConfig, creativeDirector } from "../../src/campaigns/creative-direction.js";
import { designNotes, humanPreferenceEvent } from "../../src/campaigns/design-learning.js";
import { transferDecision } from "../../src/campaigns/learning-transfer.js";
import { runCampaign } from "../../src/campaigns/runner.js";
import { siteExpectations } from "../../src/campaigns/site-expectations.js";
import { SpendLedger } from "../../src/pipeline/SpendLedger.js";
import type { JudgeInvocation, JudgeReport } from "../../src/validation/blind-judge.js";
import { DEFAULT_RENDER_VIEWPORTS, screenshotName } from "../../src/validation/rendered-site.js";
import { completeReports } from "../helpers/campaignReports.js";

process.env.L9_MEMORY_MODE = "disabled";
const { FIXTURES, makeCtx } = await import("../fixtures/c11-authoring/m1.js");

const ROOT = process.cwd();
const BASE = loadSiteCampaignConfig(ROOT, "config/campaigns/quantumaipartners_com.v3.json");
const ROUTES = siteExpectations(ROOT, BASE.compile_request).routes;
const CREATIVE: CreativeConfig = {
  domain_spec: "inputs/quantum_ai_partners/domain_spec.normalized.yaml",
  directions: 2,
  revisions: 1,
  pages: ["/", "/how-it-works"],
};
const DIRECTIONS = ["ledger-room", "night-signal"].map((id) => ({
  id,
  statement: `The ${id} idea belongs to this business because its records become a working picture; one quiet device carries it on every page.`,
}));

type Answer = "win" | "lose" | "tie" | "unasked";

function judgeReport(invocation: JudgeInvocation, answer: Answer): JudgeReport {
  const status = { win: "PASS", lose: "FAIL", tie: "INCONCLUSIVE", unasked: "BLOCKED" } as const;
  const preference = {
    win: "CANDIDATE",
    lose: "BASELINE",
    tie: "TIE",
    unasked: "INVALID",
  } as const;
  return {
    schema: "website-bot.blind-judge-report/v1",
    run_id: invocation.runId,
    status: status[answer],
    reasons: answer === "win" ? [] : [answer === "unasked" ? "EVALUATION_FAILED" : "NOT_PREFERRED"],
    candidate: "candidate",
    baseline: "baseline",
    pairs: 1,
    trials: [
      {
        pair: "/::desktop_1440",
        trial: 1,
        candidate_side: "A",
        raw_preference: "A",
        candidate_preference: preference[answer],
        candidate_delta: {},
        candidate_critical_defects: [],
        short_reason: `${answer}: the type is timid`,
      },
    ],
    aggregate: {
      decisive: 1,
      candidate_wins: answer === "win" ? 1 : 0,
      win_rate: null,
      wilson_lower_bound: null,
      mean_delta: {},
    },
    instruction_sha256: null,
    errors: answer === "unasked" ? ["provider timeout"] : [],
  } as unknown as JudgeReport;
}

interface Script {
  /** What the judge says of a comparison, by "<challenger> vs <other>". */
  verdicts: Record<string, Answer>;
  /** Candidates on which a check fails. */
  broken?: string[];
}

function campaign(name: string, script: Script, creative: CreativeConfig = CREATIVE) {
  mkdirSync(join(ROOT, "build"), { recursive: true });
  const campaignRoot = mkdtempSync(join(ROOT, "build", `c16-${name}-`));
  const config: SiteCampaignConfig = { ...BASE, creative };
  const campaignId = `c16-${name}`;
  atomicWriteManifest(
    campaignRoot,
    buildCampaignManifest({
      campaign_id: campaignId,
      source_url: `compiler:${config.compile_request}`,
      site_slug: config.site,
      context_signature: config.context_signature,
    }),
  );
  const calls = { directions: 0, author: [] as string[], judged: [] as string[] };
  const events: string[] = [];
  const compiles: string[] = [];
  const candidateOf = (path: string) => /candidates\/(C\d+)/.exec(path)?.[1] ?? "?";
  const pipeline: CandidatePipeline = {
    identity: "fake-compiler@0",
    async compile(requestPath) {
      const id = candidateOf(requestPath);
      compiles.push(id);
      const request = parse(readFileSync(join(ROOT, requestPath), "utf8"));
      mkdirSync(join(ROOT, request.output_root), { recursive: true });
      return {
        status: "succeeded",
        output_digest: `sha256:${id}`,
        receipt_digest: "sha256:r",
        files: 1,
      };
    },
    async build(_realized, workDir) {
      mkdirSync(join(workDir, "dist"), { recursive: true });
      return { dist: join(workDir, "dist") };
    },
    async evaluate(dist, evidenceDir) {
      mkdirSync(join(evidenceDir, "screenshots"), { recursive: true });
      for (const route of ROUTES)
        for (const { name: viewport } of DEFAULT_RENDER_VIEWPORTS)
          writeFileSync(join(evidenceDir, "screenshots", screenshotName(route, viewport)), "png");
      const reports = completeReports(ROUTES);
      if (!script.broken?.includes(candidateOf(dist))) return reports;
      return { ...reports, siteQuality: null };
    },
  };
  // The real provider client over a transport that answers what each kind of call asks.
  const { llm } = makeCtx(async (_url, init) => {
    const body = JSON.parse(String(init.body)) as { messages: Array<{ content: string }> };
    const envelope = JSON.parse(readFileSync(join(FIXTURES, "valid.response.json"), "utf8"));
    const message = envelope.choices[0].message;
    if (body.messages[0]?.content.includes("creative director of a design studio")) {
      calls.directions += 1;
      message.content = JSON.stringify({ directions: DIRECTIONS });
    } else {
      calls.author.push(body.messages.at(-1)?.content ?? "");
      message.content = message.content.replaceAll("authored-replay", "v3");
    }
    return new Response(JSON.stringify(envelope), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  const make = () => {
    const spendRoot = join(campaignRoot, "spend");
    const director = creativeDirector({
      root: ROOT,
      campaignRoot,
      campaignId,
      config: creative,
      compileRequest: config.compile_request,
      llm,
      ledger: SpendLedger.open({
        buildId: campaignId,
        clientId: "quantumaipartners_com",
        mode: "campaign",
        buildIntent: "CREATIVE_CAMPAIGN",
        specPath: creative.domain_spec,
        specDigest: "0".repeat(64),
        rootDir: spendRoot,
        capUsd: 1,
        resume: existsSync(join(spendRoot, "build-economics.json")),
      }),
      judgeRunner: async (invocation) => {
        const challenger = candidateOf(String(invocation.candidate.dist));
        const other = invocation.baseline.dist
          ? candidateOf(invocation.baseline.dist)
          : (invocation.runId.split("-").at(-1) ?? "");
        const pair = `${challenger} vs ${other}`;
        calls.judged.push(pair);
        const answer = script.verdicts[pair];
        assert.ok(answer, `no verdict scripted for ${pair}`);
        const report = judgeReport(invocation, answer);
        mkdirSync(join(String(invocation.reportPath), ".."), { recursive: true });
        writeFileSync(String(invocation.reportPath), JSON.stringify(report));
        return report;
      },
    });
    return compilerCampaignDeps({
      root: ROOT,
      campaignRoot,
      config,
      pipeline,
      creative: director,
      watch: (event) => events.push(event),
    });
  };
  const run = async (maxCandidates = 5) => {
    const deps = make();
    const outcome = await runCampaign({
      campaignRoot,
      deps: { ...deps, watch: (event) => events.push(event) },
      until: "reviewable",
      maxCandidates,
    });
    deps.settle();
    return outcome;
  };
  const learned = () =>
    JSON.parse(readFileSync(join(campaignRoot, "campaign-learning.json"), "utf8")) as Array<{
      hypothesis: string;
      outcome: string;
    }>;
  return {
    campaignRoot,
    calls,
    events,
    compiles,
    run,
    learned,
    dispose: () => rmSync(campaignRoot, { recursive: true, force: true }),
  };
}

void test("the preferred direction leads, the worse one is rejected, and a qualified leader is reviewable", async () => {
  const c = campaign("wins", {
    verdicts: { "C1 vs C0": "win", "C2 vs C1": "lose", "C1 vs floor": "win", "C1 vs bar": "win" },
  });
  try {
    const outcome = await c.run();
    assert.equal(outcome.terminal, "REVIEWABLE", c.events.join("\n"));
    assert.equal(outcome.campaign.champion?.candidate_id, "C1");
    assert.equal(c.calls.directions, 1, "directions are proposed once");
    assert.equal(c.calls.author.length, 2, "one author per direction");
    assert.match(c.calls.author[0] ?? "", /ledger-room/);
    assert.match(c.calls.author[1] ?? "", /night-signal/);
    assert.ok(
      c.events.some((event) => /^REJECT C2 .*blind preference over C1 not shown/.test(event)),
      c.events.join("\n"),
    );
    // The candidate ships the typefaces its own spec sets, not the starting version's.
    const request = readFileSync(
      join(c.campaignRoot, "candidates/C1/compile-request.yaml"),
      "utf8",
    );
    assert.match(request, /space-grotesk/i);
    assert.deepEqual(
      c.learned().map((event) => event.outcome),
      ["CONFIRMED_FOR_CAMPAIGN", "REJECTED"],
    );
    assert.match(c.learned()[0]?.hypothesis ?? "", /^creative-direction:ledger-room .*Reviewers:/);
  } finally {
    c.dispose();
  }
});

void test("a sound version nobody prefers is never promoted, however many gates it passes", async () => {
  const c = campaign("plain", {
    verdicts: { "C1 vs C0": "tie", "C2 vs C0": "lose", "C3 vs C0": "tie" },
  });
  try {
    const outcome = await c.run();
    assert.equal(outcome.terminal, "EXHAUSTED");
    assert.equal(outcome.campaign.champion, null);
    assert.equal(c.calls.author.length, 3, "one revision, as the config allows");
    assert.match(c.calls.author[2] ?? "", /the type is timid/, "the critique goes to the author");
    assert.ok(!c.calls.judged.some((pair) => /floor|bar/.test(pair)), "nothing to qualify");
  } finally {
    c.dispose();
  }
});

void test("a leader the benchmark refuses is revised from its critique, and stays unreviewable if that fails", async () => {
  const c = campaign("bar", {
    verdicts: {
      "C1 vs C0": "win",
      "C2 vs C1": "lose",
      "C1 vs floor": "lose",
      "C3 vs C1": "lose",
    },
  });
  try {
    const outcome = await c.run();
    assert.equal(outcome.terminal, "EXHAUSTED", c.events.join("\n"));
    assert.equal(outcome.campaign.champion?.candidate_id, "C1", "the best version is kept");
    assert.match(c.calls.author[2] ?? "", /the type is timid/);
    assert.ok(
      c.events.some((event) => /aesthetic qualification/.test(event)),
      c.events.join("\n"),
    );
  } finally {
    c.dispose();
  }
});

void test("a version that is no longer fully measured is refused before a judge is paid", async () => {
  const c = campaign(
    "broken",
    { verdicts: { "C2 vs C0": "win", "C2 vs floor": "win", "C2 vs bar": "win" }, broken: ["C1"] },
    { ...CREATIVE, revisions: 0 },
  );
  try {
    const outcome = await c.run();
    assert.equal(outcome.campaign.champion?.candidate_id, "C2");
    assert.ok(!c.calls.judged.includes("C1 vs C0"));
    assert.ok(c.events.some((event) => /^REJECT C1 .*no longer measured/.test(event)));
  } finally {
    c.dispose();
  }
});

void test("a comparison that could not be made stops the campaign; resumed, it buys no design twice", async () => {
  const script: Script = {
    verdicts: {
      "C1 vs C0": "win",
      "C2 vs C1": "unasked",
      "C1 vs floor": "win",
      "C1 vs bar": "win",
    },
  };
  const c = campaign("resume", script);
  try {
    const stopped = await c.run();
    assert.equal(stopped.terminal, "BLOCKED");
    assert.ok(c.events.some((event) => /C2 against C1 could not be judged/.test(event)));
    const bought = c.calls.author.length;
    assert.equal(bought, 2);
    script.verdicts["C2 vs C1"] = "win";
    script.verdicts["C2 vs floor"] = "win";
    script.verdicts["C2 vs bar"] = "win";
    const outcome = await c.run();
    assert.equal(outcome.terminal, "REVIEWABLE", c.events.join("\n"));
    assert.equal(outcome.campaign.champion?.candidate_id, "C2");
    assert.equal(c.calls.author.length, bought, "no design is authored again");
    assert.equal(c.calls.directions, 1, "no direction is proposed again");
    assert.deepEqual([...new Set(c.compiles)], c.compiles, "no candidate is compiled again");
  } finally {
    c.dispose();
  }
});

void test("a person's choice is told to this client's next author first, and to no other client's", () => {
  const manifest = buildCampaignManifest({
    campaign_id: "earlier",
    source_url: "compiler:x",
    site_slug: BASE.site,
    context_signature: BASE.context_signature,
  });
  const choice = { manifest, vertical: "b2b-services", preferred: "C2", over: "C1" };
  const event = humanPreferenceEvent({ ...choice, reasons: ["the headline finally has scale"] });
  assert.deepEqual(designNotes([event]), [
    "A person preferred this: the headline finally has scale",
  ]);
  assert.equal(transferDecision(event, BASE.site, [], BASE.site).transferred, true);
  assert.equal(transferDecision(event, "another_com", [], BASE.site).transferred, false);
  assert.equal(transferDecision(event, BASE.site, []).transferred, false, "unknown source");
  assert.throws(() => humanPreferenceEvent({ ...choice, reasons: [" "] }), /without a reason/);
  assert.throws(
    () => humanPreferenceEvent({ ...choice, over: "C2", reasons: ["x"] }),
    /two different/,
  );
});
