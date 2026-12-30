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
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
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
import {
  type CreativeConfig,
  creativeConfigErrors,
  creativeDirector,
  critiqueOf,
} from "../../src/campaigns/creative-direction.js";
import { designNotes, humanPreferenceEvent } from "../../src/campaigns/design-learning.js";
import { transferDecision } from "../../src/campaigns/learning-transfer.js";
import { recordedJudge } from "../../src/campaigns/recorded-calls.js";
import { runCampaign } from "../../src/campaigns/runner.js";
import { siteExpectations } from "../../src/campaigns/site-expectations.js";
import { ledgerBoundLLM } from "../../src/pipeline/BudgetedLLM.js";
import { SpendLedger } from "../../src/pipeline/SpendLedger.js";
import type { ImageGenerator } from "../../src/services/images/ImageGenerator.js";
import { createWebsiteFactoryLLM } from "../../src/services/llm.js";
import {
  holdsVerdict,
  type JudgeInvocation,
  type JudgeReport,
  orientedReason,
} from "../../src/validation/blind-judge.js";
import { DEFAULT_RENDER_VIEWPORTS, screenshotName } from "../../src/validation/rendered-site.js";
import { completeReports } from "../helpers/campaignReports.js";
import { realPng } from "../helpers/realImage.js";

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

const SECOND = DIRECTIONS[1] as (typeof DIRECTIONS)[number];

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
        short_reason: `${answer}: IMAGE A is timid`,
        candidate_findings: [
          { dimension: "typography", severity: "major", observed: "the type is timid" },
        ],
      },
    ],
    aggregate: {
      decisive: 1,
      candidate_wins: answer === "win" ? 1 : 0,
      win_rate: null,
      wilson_lower_bound: answer === "win" ? 0.6 : null,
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
  /** The author places a generated picture on the home page. */
  pictures?: boolean;
  /** The accepted content itself fails a gate, whatever the design. */
  thinContent?: boolean;
  /** The package registry is out of reach for this candidate's first build. */
  offline?: string;
  /** The image provider dies on this call, once. */
  pictureFails?: number;
}

/** Pictures are cached per client, for every build of it: none a test made may stay there. */
function dropFakePictures(): void {
  const cache = join(ROOT, "build", "assets", BASE.site, "_cache", "generated");
  if (!existsSync(cache)) return;
  for (const name of readdirSync(cache).filter((file) => file.endsWith(".json"))) {
    const { model } = JSON.parse(readFileSync(join(cache, name), "utf8")) as { model?: string };
    if (model !== "fake") continue;
    const fingerprint = name.slice(0, -".json".length);
    for (const file of readdirSync(cache).filter((entry) => entry.startsWith(fingerprint)))
      rmSync(join(cache, file));
  }
}

function campaign(name: string, script: Script, creative: CreativeConfig = CREATIVE) {
  dropFakePictures();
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
  const calls = {
    directions: 0,
    brief: "",
    author: [] as string[],
    judged: [] as string[],
    pictures: 0,
  };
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
      if (script.offline && candidateOf(workDir) === script.offline) {
        script.offline = undefined;
        return { error: "npm install --prefer-offline failed: ENOTFOUND" };
      }
      mkdirSync(join(workDir, "dist"), { recursive: true });
      return { dist: join(workDir, "dist") };
    },
    async evaluate(dist, evidenceDir) {
      mkdirSync(join(evidenceDir, "screenshots"), { recursive: true });
      for (const route of ROUTES)
        for (const { name: viewport } of DEFAULT_RENDER_VIEWPORTS)
          writeFileSync(join(evidenceDir, "screenshots", screenshotName(route, viewport)), "png");
      const reports = completeReports(ROUTES);
      if (script.thinContent && reports.siteQuality)
        reports.siteQuality = {
          ...reports.siteQuality,
          status: "FAIL",
          findings: [
            {
              check: "word-count-floor",
              severity: "fail",
              detail: "main content has 80 words; floor is 200",
              location: { route: "/", selector: "main" },
              direction: "content",
            },
          ],
        } as unknown as typeof reports.siteQuality;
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
      calls.brief = body.messages.at(-1)?.content ?? "";
      message.content = JSON.stringify({ directions: DIRECTIONS });
    } else {
      calls.author.push(body.messages.at(-1)?.content ?? "");
      const spec = JSON.parse(message.content.replaceAll("authored-replay", "v3"));
      if (script.pictures)
        spec.routes[0].sections[1].image = { role: "service", treatment: "beside" };
      message.content = JSON.stringify(spec);
    }
    return new Response(JSON.stringify(envelope), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  const imageGenerator: ImageGenerator = {
    costPerImageUsd: 0.03,
    async generate() {
      calls.pictures += 1;
      if (calls.pictures === script.pictureFails) throw new Error("provider went away");
      return {
        bytes: realPng(1344, 768, [calls.pictures * 20, 40, 90]),
        mimeType: "image/png",
        model: "fake",
      };
    },
  };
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
      imageGenerator,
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
    make,
    spent: () =>
      (
        JSON.parse(readFileSync(join(campaignRoot, "spend", "build-economics.json"), "utf8")) as {
          totals: { by_class: { images: number } };
        }
      ).totals.by_class.images,
    dispose: () => {
      rmSync(campaignRoot, { recursive: true, force: true });
      dropFakePictures();
    },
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
    const { standing_design: standing } = JSON.parse(c.calls.brief);
    assert.equal(standing.colours.ground, "#FBF8F3", "the director sees the design to beat");
    assert.match(standing.home[0], /^introduce, /);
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

void test("a new campaign goes on from an earlier design, with what was said against it", async () => {
  const first = campaign(
    "earlier",
    { verdicts: { "C1 vs C0": "lose", "C2 vs C0": "lose" } },
    {
      ...CREATIVE,
      revisions: 0,
    },
  );
  const continues = [
    { campaign: basename(first.campaignRoot), candidate: "C2", note: "a pale ground to read on" },
  ];
  const second = campaign(
    "later",
    { verdicts: { "C1 vs C0": "lose" } },
    {
      ...CREATIVE,
      directions: 1,
      revisions: 0,
      continues,
    },
  );
  try {
    await first.run();
    await second.run();
    assert.equal(second.calls.directions, 0, "an idea already bought is not proposed again");
    assert.equal(second.calls.author.length, 1);
    const asked = second.calls.author[0] ?? "";
    assert.match(asked, /night-signal/);
    assert.match(asked, /prior_spec/);
    assert.match(asked, /the type is timid/);
    assert.match(asked, /The operator asks for: a pale ground to read on/);
    assert.throws(
      () =>
        campaign(
          "nowhere",
          { verdicts: {} },
          {
            ...CREATIVE,
            continues: [{ campaign: basename(first.campaignRoot), candidate: "C9" }],
          },
        ).make(),
      /holds no authored design C9/,
    );
    assert.deepEqual(creativeConfigErrors({ ...CREATIVE, continues }), []);
    const [entry] = continues;
    assert.match(
      creativeConfigErrors({ ...CREATIVE, continues: [{ ...entry, note: " " }] } as never).join(),
      /must say something/,
    );
    assert.equal(
      creativeConfigErrors({ ...CREATIVE, continues: [{ campaign: "../x", candidate: "C1" }] })
        .length,
      1,
    );
  } finally {
    first.dispose();
    second.dispose();
  }
});

void test("a design the judge preferred is measured again as it stands, without a paid reply", async () => {
  const config = { ...CREATIVE, revisions: 0 };
  const verdicts = { "C1 vs C0": "win", "C2 vs C1": "lose" } as const;
  const first = campaign("liked", { verdicts }, config);
  const continues = [{ campaign: basename(first.campaignRoot), candidate: "C1" }];
  const second = campaign(
    "again",
    { verdicts: { "C1 vs C0": "lose" } },
    { ...config, directions: 1, continues },
  );
  try {
    await first.run();
    await second.run();
    assert.equal(second.calls.author.length, 0);
    assert.ok(second.calls.judged.includes("C1 vs C0"), "it is judged again like any other");
    const routes = (root: string) =>
      readFileSync(join(root, "candidates/C1/presentation.yaml"), "utf8").split("\nroutes:")[1];
    assert.equal(routes(second.campaignRoot), routes(first.campaignRoot));
  } finally {
    first.dispose();
    second.dispose();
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
    assert.doesNotMatch(
      c.calls.author[2] ?? "",
      /reviewers did not prefer this page/,
      "a reason given against the benchmark is about another business's pages",
    );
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
    assert.ok(c.events.some((event) => /^REJECT C1 .*hard gate not measured/.test(event)));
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

void test("a design's pictures are bought one by one and pinned; an interruption buys only what is missing", async () => {
  const verdicts: Script["verdicts"] = {
    "C1 vs C0": "win",
    "C1 vs floor": "win",
    "C1 vs bar": "win",
  };
  const c = campaign(
    "pictures",
    { verdicts, pictures: true, pictureFails: 1 },
    { ...CREATIVE, directions: 1, revisions: 0, image_budget_usd_per_candidate: 0.3 },
  );
  DIRECTIONS.length = 1;
  try {
    assert.equal((await c.run()).terminal, "BLOCKED", "a design is not judged without its picture");
    assert.ok(
      c.events.some((event) => /^BLOCKED .*provider went away/.test(event)),
      "the provider's own reason is given",
    );
    assert.equal(c.calls.judged.length, 0);
    const outcome = await c.run();
    assert.equal(outcome.terminal, "REVIEWABLE", c.events.join("\n"));
    assert.equal(c.calls.author.length, 1, "the design itself was kept");
    assert.equal(c.calls.pictures, 2);
    assert.equal(c.spent(), 0.03);
    const request = parse(
      readFileSync(join(c.campaignRoot, "candidates/C1/compile-request.yaml"), "utf8"),
    ) as {
      semantic_inputs: Array<{ ref: string; path: string }>;
      outputs: Array<{ path: string }>;
    };
    const input = request.semantic_inputs.find((entry) => entry.ref.includes("delivered-images"));
    const delivered = JSON.parse(readFileSync(join(ROOT, input?.path ?? ""), "utf8")) as {
      images: Array<{ placement: string; src: string }>;
    };
    const picture = delivered.images.find((image) => image.placement === "/:service");
    assert.ok(picture, "the picture the design places is delivered to the compiler");
    assert.ok(request.outputs.some((output) => `public${picture.src}` === output.path));
  } finally {
    DIRECTIONS.push(SECOND);
    c.dispose();
  }
});

void test("a design that places more pictures than it may buy is refused, and the campaign goes on", async () => {
  const c = campaign(
    "overbought",
    { verdicts: {}, pictures: true },
    { ...CREATIVE, revisions: 0, image_budget_usd_per_candidate: 0.01 },
  );
  try {
    const outcome = await c.run();
    assert.equal(outcome.terminal, "EXHAUSTED", c.events.join("\n"));
    assert.equal(c.calls.pictures, 0);
    assert.equal(c.calls.author.length, 2, "the next direction is still tried");
    await c.run();
    assert.equal(c.calls.author.length, 2, "a refused design is not bought again");
  } finally {
    c.dispose();
  }
});

void test("a campaign resumed on other inputs is refused; more revisions are a budget, not an input", () => {
  const c = campaign("inputs", { verdicts: {} });
  const director = (config: CreativeConfig) =>
    creativeDirector({
      root: ROOT,
      campaignRoot: c.campaignRoot,
      campaignId: "c16-inputs",
      config,
      compileRequest: BASE.compile_request,
      llm: { strategize: async () => assert.fail("nothing is asked") },
      ledger: {} as SpendLedger,
    });
  try {
    director(CREATIVE);
    director({ ...CREATIVE, revisions: 4 });
    assert.throws(() => director({ ...CREATIVE, pages: ["/"] }), /start a new campaign/);
  } finally {
    c.dispose();
  }
});

void test("a call may only cost what the ledger has left, pictures included", async () => {
  const dir = mkdtempSync(join(tmpdir(), "c16-cap-"));
  const allowances: number[] = [];
  const ledger = SpendLedger.open({
    buildId: "cap",
    clientId: "x",
    mode: "campaign",
    buildIntent: "CREATIVE_CAMPAIGN",
    specPath: "x",
    specDigest: "0".repeat(64),
    rootDir: dir,
    capUsd: 1,
    resume: false,
  });
  const llm = ledgerBoundLLM(
    ledger,
    (env) => {
      allowances.push(Number(env.LLM_BUILD_BUDGET_USD));
      return { strategize: async () => "ok", flushUsage: () => [] } as never;
    },
    { LLM_BUILD_BUDGET_USD: "10" },
  );
  const task = { type: "strategic_reasoning", complexity: "high" } as never;
  try {
    await llm.strategize(task, "s", "u");
    ledger.charge("images", 0.6, "provider_reported", "image-generation");
    await llm.strategize(task, "s", "u");
    assert.deepEqual(allowances, [1, 0.4]);
    ledger.charge("images", 0.4, "provider_reported", "image-generation");
    await assert.rejects(llm.strategize(task, "s", "u"), /budget exceeded/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("a judge's verdict is asked for once; a reply without one is not kept", async () => {
  const dir = mkdtempSync(join(tmpdir(), "c16-replies-"));
  const replies = ["cut o", "verdict"];
  let asked = 0;
  const judge = () =>
    recordedJudge(dir, { judge: async () => replies[asked++] ?? assert.fail() }, ["a", "b"], (r) =>
      r.startsWith("verdict"),
    );
  try {
    assert.equal(await judge().judge("i", "p", [], "/#1"), "cut o");
    assert.equal(await judge().judge("i", "p", [], "/#1"), "verdict", "asked again on a resume");
    assert.equal(await judge().judge("i", "p", [], "/#1"), "verdict");
    assert.equal(asked, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("a reason says the same whichever side the candidate was shown on", () => {
  const reason = (candidate_side: "A" | "B", short_reason: string) =>
    orientedReason({ candidate_side, short_reason });
  const said = "IMAGE A has a clear headline; IMAGE B hides it.";
  assert.equal(reason("A", said), "this site has a clear headline; the other site hides it.");
  assert.equal(reason("B", said), "the other site has a clear headline; this site hides it.");
  assert.equal(reason("A", "A has a clear headline, B hides it."), undefined);
  assert.equal(
    reason("A", "A calm page with a clear headline."),
    "A calm page with a clear headline.",
  );
  assert.equal(
    reason("B", "The hero of the page a visitor lands on gives the page a premium feel."),
    "The hero of the page a visitor lands on gives the page a premium feel.",
  );
  assert.equal(
    reason("B", "Website A shows real work; the other is generic."),
    "the other site shows real work; the other is generic.",
  );
  for (const said of [
    "A uses larger type than its rival.",
    "A: stronger hero.",
    "The first image has the stronger hero.",
    "I would publish A today.",
  ])
    assert.equal(reason("A", said), undefined, said);
});

void test("only numbers and defect lists on both sides make a verdict", () => {
  const verdict = (over: object) =>
    JSON.stringify({
      preference: "A",
      dimensions: { typography: 1 },
      critical_defects_a: [],
      critical_defects_b: ["NONE"],
      ...over,
    });
  const holds = (over: object) => holdsVerdict(verdict(over), ["typography"]);
  assert.ok(holds({}));
  assert.ok(!holds({ dimensions: { typography: null } }));
  assert.ok(!holds({ dimensions: { typography: "" } }));
  assert.ok(!holds({ critical_defects_a: undefined }));
  assert.ok(!holds({ critical_defects_b: "BROKEN_IMAGE" }));
});

void test("a benchmark's own pages are never advice for this site", () => {
  const report = judgeReport({ runId: "r" } as JudgeInvocation, "lose");
  const [trial] = report.trials;
  assert.ok(trial);
  trial.candidate_findings = [
    {
      dimension: "composition",
      severity: "major",
      observed: "IMAGE A repeats one card.",
      why: "IMAGE B shows a real plant floor.",
    },
  ];
  assert.deepEqual(
    critiqueOf(report).map(({ finding }) => finding),
    ["desktop_1440: composition: this site repeats one card."],
  );
});

void test("content that fails a gate stops the campaign before a design is bought", async () => {
  const c = campaign("thin", { verdicts: {}, thinContent: true });
  try {
    const outcome = await c.run();
    assert.equal(outcome.terminal, "BLOCKED");
    assert.match(
      String(outcome.campaign.last_error),
      /own content fails content\.requirement_coverage.*floor is 200/,
    );
    assert.deepEqual([c.calls.directions, c.calls.author.length], [0, 0]);
  } finally {
    c.dispose();
  }
});

void test("a registry out of reach refuses no design; the campaign goes on from it", async () => {
  const c = campaign("offline", {
    verdicts: { "C1 vs C0": "win", "C2 vs C1": "lose", "C1 vs bar": "win", "C1 vs floor": "win" },
    offline: "C1",
  });
  try {
    assert.equal((await c.run()).terminal, "BLOCKED");
    const bought = c.calls.author.length;
    assert.equal((await c.run()).campaign.champion?.candidate_id, "C1");
    assert.equal(bought, 1);
    assert.equal(c.calls.author.length, 2, "only the second direction was still to be bought");
  } finally {
    c.dispose();
  }
});

void test("a call whose bill never came, or that was cut off by a kill, counts against the cap", async () => {
  const dir = mkdtempSync(join(tmpdir(), "c16-unbilled-"));
  const inFlight = join(dir, "in-flight.json");
  const ledger = SpendLedger.open({
    buildId: "unbilled",
    clientId: "x",
    mode: "campaign",
    buildIntent: "CREATIVE_CAMPAIGN",
    specPath: "x",
    specDigest: "0".repeat(64),
    rootDir: dir,
    capUsd: 0.2,
    resume: false,
  });
  let sent = 0;
  let duringCall = 0;
  const bound = () =>
    ledgerBoundLLM(
      ledger,
      (env, onDispatch) =>
        createWebsiteFactoryLLM("c", {
          env,
          onDispatch,
          transport: async () => {
            sent += 1;
            duringCall = JSON.parse(readFileSync(inFlight, "utf8")).reserved_usd;
            throw new DOMException("timed out", "TimeoutError");
          },
        }),
      { DEEPSEEK_API_KEY: "k", LLM_BUILD_BUDGET_USD: "1" },
      inFlight,
    );
  const task = {
    type: "strategic_reasoning",
    complexity: "high",
    expectedOutputTokens: 4_000,
  } as never;
  try {
    await assert.rejects(bound().strategize(task, "s", "u"), /TimeoutError/);
    assert.ok(duringCall > 0);
    assert.ok(Math.abs(ledger.spentUsd - duringCall) < 1e-6);
    // "wx" fails if the file is still there.
    writeFileSync(inFlight, JSON.stringify({ reserved_usd: 0.01 }), { flag: "wx" });
    bound();
    assert.ok(Math.abs(ledger.spentUsd - duringCall - 0.01) < 1e-6);
    const refused = () => bound().strategize(task, "s", "u");
    for (let call = 0; call < 200; call += 1) await assert.rejects(refused());
    assert.ok(ledger.spentUsd <= 0.2);
    assert.ok(sent < 200, "the cap stops the calls");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
