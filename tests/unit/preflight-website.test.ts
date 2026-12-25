// L9_META: layer=test, role=website_preflight, status=active, version=1.0.0
//
// Check-table logic for the `make website` front door, with fakes only: no
// filesystem beyond in-memory maps, no network, no secrets.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse, stringify } from "yaml";
import {
  SeoBotPreflightError,
  type SeoBotPreflightResult,
  type SeoBuildIntelligencePort,
} from "../../src/intelligence/SeoBuildIntelligencePort.js";
import {
  formatPreflightTable,
  parseWebsiteArgs,
  runWebsitePreflight,
} from "../../src/preflight/run.js";
import type {
  PreflightCheckResult,
  PreflightDeps,
  PreflightOptions,
  PreflightReport,
} from "../../src/preflight/types.js";
import { DEFAULT_L9_MEMORY_MODE } from "../../src/services/memory-credentials.js";

const SPEC_PATH = "specs/pilot.yaml";
const SEAM = { urlVar: "SEO_BOT_URL", keyVar: "SEO_BOT_API_KEY" } as const;

// The repository's own CI fixture is the valid baseline; each test mutates a copy.
const BASE_SPEC = parse(readFileSync("fixtures/ci-test-spec.yaml", "utf8")) as Record<
  string,
  unknown
>;

function specYaml(
  extra: {
    intent?: string;
    generation?: boolean;
    deploy?: Record<string, string>;
    images?: boolean;
  } = {},
) {
  const spec: Record<string, unknown> = structuredClone(BASE_SPEC);
  delete spec.deploy;
  delete spec.provision;
  delete spec.assets;
  if (extra.intent) spec.build_intent = extra.intent;
  if (extra.images || extra.generation !== undefined) {
    const assets: Record<string, unknown> = {};
    if (extra.images) assets.providedImages = [{ id: "logo", path: "assets/logo.jpg" }];
    if (extra.generation !== undefined) assets.generation = { enabled: extra.generation };
    spec.assets = assets;
  }
  if (extra.deploy) spec.deploy = extra.deploy;
  return stringify(spec);
}

const READY: SeoBotPreflightResult = {
  status: "ready",
  service: "seo-bot",
  version: "1.0.0",
  bot_interop_version: "1.0.0",
  llm_router_version: "2.0.0",
  capabilities: {
    competitive_landscape: true,
    seo_content_blueprint: true,
    structured_content: true,
  },
  configuration: { dataforseo_configured: true, llm_provider_configured: true },
};

function fakePort(
  behavior: SeoBotPreflightResult | SeoBotPreflightError,
): SeoBuildIntelligencePort {
  const unused = async () => {
    throw new Error("not used by preflight");
  };
  return {
    createCompetitiveLandscape: unused,
    createSEOContentBlueprint: unused,
    createStructuredContent: unused,
    preflight: async () => {
      if (behavior instanceof Error) throw behavior;
      return behavior;
    },
  };
}

interface FakeWorld {
  files?: Record<string, string>;
  unwritable?: string[];
  seo?: SeoBotPreflightResult | SeoBotPreflightError;
  seoCalls?: { url: string; key: string; timeoutMs: number }[];
  /** Launch error; undefined means Chromium launches. */
  browserError?: string;
  /** Memory probe error; undefined means reachable. */
  memoryError?: string;
  memoryProbes?: string[];
  /** Pixel sizes of provided images by path. */
  images?: Record<string, { width: number; height: number; mimeType?: string }>;
}

function fakeDeps(world: FakeWorld): PreflightDeps {
  const files = world.files ?? {};
  return {
    readText: (path) => {
      const text = files[path];
      if (text === undefined) throw new Error(`ENOENT ${path}`);
      return text;
    },
    exists: (path) =>
      path in files || Object.keys(files).some((file) => file.startsWith(`${path}/`)),
    writableError: (path) => (world.unwritable?.includes(path) ? "EACCES" : undefined),
    resolvePath: (path) => path,
    seoBotPort: (url, key, timeoutMs) => {
      world.seoCalls?.push({ url, key, timeoutMs });
      return fakePort(world.seo ?? READY);
    },
    launchBrowser: async () => world.browserError,
    probeMemory: async ({ baseUrl }) => {
      world.memoryProbes?.push(baseUrl);
      return world.memoryError;
    },
    inspectImage: async (path) => world.images?.[path],
  };
}

function options(
  overrides: Partial<PreflightOptions> & { env?: PreflightOptions["env"] } = {},
): PreflightOptions {
  return {
    mode: "local-proof",
    specPath: SPEC_PATH,
    buildCapUsd: 10,
    timeoutMs: 1_000,
    knownDeepSeekModels: ["deepseek-flash", "deepseek-pro"],
    defaultDeepSeekModel: "deepseek-flash",
    visionDeepSeekModels: ["deepseek-flash"],
    defaultDeepSeekVisionModel: "deepseek-flash",
    secretSource: { bootstrapPresent: false, sourceMode: "process_env_only" },
    seoBot: SEAM,
    ...overrides,
    // Memory optional per operator decision Q2; the memory test covers the
    // unset mode, which follows the runtime default.
    env: { DEEPSEEK_API_KEY: "sk-test", L9_MEMORY_MODE: "optional", ...overrides.env },
  };
}

function find(report: PreflightReport, name: string): PreflightCheckResult {
  const check = report.checks.find((candidate) => candidate.name === name);
  assert.ok(check, `check ${name} present`);
  return check;
}

test("a COPY local-proof spec with keys passes and skips inapplicable checks", async () => {
  const report = await runWebsitePreflight(
    options(),
    fakeDeps({ files: { [SPEC_PATH]: specYaml() } }),
  );
  assert.equal(report.ok, true, formatPreflightTable(report));
  assert.equal(find(report, "spec.load").status, "PASS");
  assert.equal(find(report, "seo_bot.preflight").status, "SKIP");
  assert.equal(find(report, "secret.GEMINI_API_KEY").status, "SKIP");
  assert.equal(find(report, "budget.spend_ledger").status, "SKIP");
  assert.equal(find(report, "publish.target").status, "SKIP");
});

test("every FAIL carries a remediation and the table says nothing was spent", async () => {
  const report = await runWebsitePreflight(
    options({ env: { DEEPSEEK_API_KEY: undefined } }),
    fakeDeps({ files: { [SPEC_PATH]: specYaml() } }),
  );
  assert.equal(report.ok, false);
  const failed = report.checks.filter((check) => check.status === "FAIL");
  assert.deepEqual(
    failed.map((check) => check.name),
    ["secret.DEEPSEEK_API_KEY"],
  );
  for (const check of failed) assert.ok(check.remediation && check.remediation.length > 0);
  const table = formatPreflightTable(report);
  assert.match(table, /FIX: Add DEEPSEEK_API_KEY to the Infisical project/);
  assert.match(table, /pipeline NOT started, nothing spent/);
});

test("secret values are never rendered in the table", async () => {
  const secret = "sk-super-secret-value";
  const report = await runWebsitePreflight(
    options({
      mode: "end-to-end",
      seoBot: { ...SEAM, url: "http://127.0.0.1:3100", apiKey: secret },
      env: {
        DEEPSEEK_API_KEY: secret,
        GITHUB_SITE_TOKEN: secret,
        VERCEL_TOKEN: secret,
      },
    }),
    fakeDeps({
      files: {
        [SPEC_PATH]: specYaml({
          intent: "REDESIGN_IMPROVE",
          deploy: { github_repo: "example/site", vercel_project_id: "prj_1" },
        }),
      },
    }),
  );
  assert.equal(report.ok, true, formatPreflightTable(report));
  assert.equal(formatPreflightTable(report).includes(secret), false);
});

test("an invalid or missing spec fails at spec.load and dependent checks skip", async () => {
  const missing = await runWebsitePreflight(options(), fakeDeps({ files: {} }));
  assert.equal(find(missing, "spec.load").status, "FAIL");
  assert.equal(find(missing, "spec.provided_images").status, "SKIP");

  const invalid = await runWebsitePreflight(
    options(),
    fakeDeps({ files: { [SPEC_PATH]: "client_id: x\n" } }),
  );
  assert.equal(find(invalid, "spec.load").status, "FAIL");
  assert.equal(invalid.ok, false);
});

test("provided image paths must exist", async () => {
  const absent = await runWebsitePreflight(
    options(),
    fakeDeps({ files: { [SPEC_PATH]: specYaml({ images: true }) } }),
  );
  const check = find(absent, "spec.provided_images");
  assert.equal(check.status, "FAIL");
  assert.match(check.detail, /logo -> assets\/logo\.jpg/);

  const present = await runWebsitePreflight(
    options(),
    fakeDeps({ files: { [SPEC_PATH]: specYaml({ images: true }), "assets/logo.jpg": "jpg" } }),
  );
  assert.equal(find(present, "spec.provided_images").status, "PASS");
});

test("a retired DeepSeek model fails before dispatch", async () => {
  const report = await runWebsitePreflight(
    options({ env: { DEEPSEEK_MODEL: "deepseek-chat-v1" } }),
    fakeDeps({ files: { [SPEC_PATH]: specYaml() } }),
  );
  const check = find(report, "llm.deepseek_model");
  assert.equal(check.status, "FAIL");
  assert.match(check.remediation ?? "", /deepseek-flash/);
});

test("the vision model must be a priced model that accepts images", async () => {
  const deps = () => fakeDeps({ files: { [SPEC_PATH]: specYaml() } });
  const byDefault = await runWebsitePreflight(options(), deps());
  assert.equal(find(byDefault, "llm.deepseek_vision_model").status, "PASS");
  for (const model of ["deepseek-pro", "deepseek-vision-typo"]) {
    const report = await runWebsitePreflight(
      options({ env: { DEEPSEEK_VISION_MODEL: model } }),
      deps(),
    );
    const check = find(report, "llm.deepseek_vision_model");
    assert.equal(check.status, "FAIL", model);
    assert.match(check.remediation ?? "", /DEEPSEEK_VISION_MODEL/);
  }
});

/** A spec whose assets declare image slots (and optionally generation off). */
function slotSpec(assets: Record<string, unknown>): string {
  const spec: Record<string, unknown> = structuredClone(BASE_SPEC);
  delete spec.deploy;
  delete spec.provision;
  spec.assets = assets;
  return stringify(spec);
}

const HERO_SLOT = { id: "hero", placement: "home.hero", required: true };

test("Gemini key is required exactly when the image planner would generate a slot", async () => {
  const run = (
    assets: Record<string, unknown>,
    env: PreflightOptions["env"] = {},
    images: FakeWorld["images"] = {},
  ) =>
    runWebsitePreflight(
      options({ env }),
      fakeDeps({ files: { [SPEC_PATH]: slotSpec(assets) }, images }),
    ).then((report) => find(report, "secret.GEMINI_API_KEY"));

  // A non-factual slot with no provided image is generated, required or optional.
  const needed = await run({ imageSlots: [HERO_SLOT] });
  assert.equal(needed.status, "FAIL");
  assert.match(needed.detail, /slot\(s\) hero have no provided image and would be generated/);
  assert.equal((await run({ imageSlots: [{ ...HERO_SLOT, required: false }] })).status, "FAIL");
  assert.equal((await run({ imageSlots: [HERO_SLOT] }, { GEMINI_API_KEY: "g" })).status, "PASS");

  // Nothing to generate: enabled generation alone, generation disabled, a
  // real-only slot, a factual slot, or a provided image the planner assigns.
  assert.equal((await run({ generation: { enabled: true } })).status, "SKIP");
  assert.equal(
    (await run({ generation: { enabled: false }, imageSlots: [HERO_SLOT] })).status,
    "SKIP",
  );
  assert.equal(
    (await run({ imageSlots: [{ ...HERO_SLOT, preferredSources: ["provided", "source-site"] }] }))
      .status,
    "SKIP",
  );
  assert.equal(
    (await run({ imageSlots: [{ id: "team", placement: "about:team", required: true }] })).status,
    "SKIP",
  );
  const photo = { width: 1600, height: 900, mimeType: "image/jpeg" };
  for (const providedImage of [
    { id: "hero-photo", path: "assets/hero.jpg", intendedPlacement: "home.hero" },
    { id: "hero", path: "assets/hero.jpg" },
  ])
    assert.equal(
      (
        await run(
          { imageSlots: [HERO_SLOT], providedImages: [providedImage] },
          {},
          { "assets/hero.jpg": photo },
        )
      ).status,
      "SKIP",
      `provided ${JSON.stringify(providedImage)} fills the slot`,
    );

  // Only an enabled source-site crawl can still supply it: reported, not failed.
  const crawl = await run({
    sourceSite: { url: "https://example.com", enabled: true },
    imageSlots: [HERO_SLOT],
  });
  assert.equal(crawl.status, "WARN");
  assert.match(crawl.detail, /needed unless the source site supplies slot\(s\) hero/);
  assert.equal(
    (await run({ sourceSite: { url: "https://example.com" }, imageSlots: [HERO_SLOT] })).status,
    "FAIL",
    "a source site that is not enabled is never crawled",
  );
});

test("REDESIGN maps each SEO-Bot failure code to its remediation", async () => {
  const seoBot = { ...SEAM, url: "http://127.0.0.1:3100", apiKey: "k" };
  const files = { [SPEC_PATH]: specYaml({ intent: "REDESIGN_IMPROVE" }) };

  const calls: FakeWorld["seoCalls"] = [];
  const ok = await runWebsitePreflight(
    options({ seoBot, timeoutMs: 1234 }),
    fakeDeps({ files, seoCalls: calls }),
  );
  assert.equal(find(ok, "seo_bot.preflight").status, "PASS");
  assert.deepEqual(calls, [{ url: "http://127.0.0.1:3100", key: "k", timeoutMs: 1234 }]);

  const cases: [SeoBotPreflightError["code"], RegExp][] = [
    ["SEO_BOT_AUTH_FAILED", /Seam key is stale/],
    ["SEO_BOT_UNREACHABLE", /Start SEO-Bot/],
    ["SEO_BOT_CAPABILITY_MISMATCH", /DataForSEO/],
  ];
  for (const [code, remediation] of cases) {
    const report = await runWebsitePreflight(
      options({ seoBot }),
      fakeDeps({ files, seo: new SeoBotPreflightError(code, `simulated ${code}`) }),
    );
    const check = find(report, "seo_bot.preflight");
    assert.equal(check.status, "FAIL");
    assert.match(check.detail, new RegExp(code));
    assert.match(check.remediation ?? "", remediation);
  }

  const unconfigured = await runWebsitePreflight(options(), fakeDeps({ files }));
  assert.match(find(unconfigured, "seo_bot.preflight").detail, /SEO_BOT_URL not set/);
});

test("LLM build allowance above the per-build cap fails", async () => {
  const files = { [SPEC_PATH]: specYaml() };
  const over = await runWebsitePreflight(
    options({ env: { LLM_BUILD_BUDGET_USD: "25" } }),
    fakeDeps({ files }),
  );
  assert.equal(find(over, "budget.llm_build_budget").status, "FAIL");
  const raised = await runWebsitePreflight(
    options({ buildCapUsd: 30, env: { LLM_BUILD_BUDGET_USD: "25" } }),
    fakeDeps({ files }),
  );
  assert.equal(find(raised, "budget.llm_build_budget").status, "PASS");
  const junk = await runWebsitePreflight(
    options({ env: { LLM_BUILD_BUDGET_USD: "abc" } }),
    fakeDeps({ files }),
  );
  assert.equal(find(junk, "budget.llm_build_budget").status, "FAIL");
});

test("spend ledger: unwritable directory, exhausted cap, and healthy remaining budget", async () => {
  const ledger = "/opt/qap/spend-ledger.json";
  const env = { SPEND_LEDGER_PATH: ledger };

  const eacces = await runWebsitePreflight(
    options({ env }),
    fakeDeps({ files: { [SPEC_PATH]: specYaml() }, unwritable: ["/opt/qap"] }),
  );
  const denied = find(eacces, "budget.spend_ledger");
  assert.equal(denied.status, "FAIL");
  assert.match(denied.detail, /EACCES/);
  assert.match(denied.remediation ?? "", /\/opt\/qap/);

  const exhausted = await runWebsitePreflight(
    options({ env }),
    fakeDeps({ files: { [SPEC_PATH]: specYaml(), [ledger]: '{"cap_usd": 50, "spent_usd": 45}' } }),
  );
  assert.equal(find(exhausted, "budget.spend_ledger").status, "FAIL");
  assert.match(find(exhausted, "budget.spend_ledger").detail, /remaining budget \$5\.00/);

  const healthy = await runWebsitePreflight(
    options({ env }),
    fakeDeps({ files: { [SPEC_PATH]: specYaml(), [ledger]: '{"cap_usd": 50, "spent_usd": 10}' } }),
  );
  assert.equal(find(healthy, "budget.spend_ledger").status, "PASS");

  const corrupt = await runWebsitePreflight(
    options({ env }),
    fakeDeps({ files: { [SPEC_PATH]: specYaml(), [ledger]: "{" } }),
  );
  assert.equal(find(corrupt, "budget.spend_ledger").status, "FAIL");

  const capOnly = await runWebsitePreflight(
    options({ env: { ...env, SPEND_CAP_USD: "5" } }),
    fakeDeps({ files: { [SPEC_PATH]: specYaml() } }),
  );
  assert.equal(find(capOnly, "budget.spend_ledger").status, "FAIL");
});

test("publish modes require a target, the publish token and (end-to-end) Vercel", async () => {
  const deploy = {
    github_repo: "example/site",
    publish_credential_ref: "env://CLIENT_GH_TOKEN",
  };
  const files = { [SPEC_PATH]: specYaml({ deploy }) };

  const publishNoToken = await runWebsitePreflight(
    options({ mode: "publish-proof" }),
    fakeDeps({ files }),
  );
  const token = find(publishNoToken, "secret.github_publish_token");
  assert.equal(token.status, "FAIL");
  assert.match(token.detail, /CLIENT_GH_TOKEN not set/);
  assert.equal(
    publishNoToken.checks.some((check) => check.name === "secret.VERCEL_TOKEN"),
    false,
  );

  const publishOk = await runWebsitePreflight(
    options({ mode: "publish-proof", env: { CLIENT_GH_TOKEN: "t" } }),
    fakeDeps({ files }),
  );
  assert.equal(publishOk.ok, true, formatPreflightTable(publishOk));

  const e2e = await runWebsitePreflight(
    options({ mode: "end-to-end", env: { CLIENT_GH_TOKEN: "t" } }),
    fakeDeps({ files }),
  );
  assert.equal(find(e2e, "secret.VERCEL_TOKEN").status, "FAIL");
  assert.equal(find(e2e, "vercel.project").status, "FAIL");

  const noTarget = await runWebsitePreflight(
    options({ mode: "publish-proof", env: { GITHUB_SITE_TOKEN: "t" } }),
    fakeDeps({ files: { [SPEC_PATH]: specYaml() } }),
  );
  assert.equal(find(noTarget, "publish.target").status, "FAIL");
});

test("Infisical bootstrap that failed to hydrate is reported", async () => {
  const report = await runWebsitePreflight(
    options({ secretSource: { bootstrapPresent: true, sourceMode: "infisical_unavailable" } }),
    fakeDeps({ files: { [SPEC_PATH]: specYaml() } }),
  );
  assert.equal(find(report, "secrets.source").status, "FAIL");
});

test("argument parsing: defaults, validation, passthrough", () => {
  const parsed = parseWebsiteArgs(["--spec=a.yaml", "--build-id=b1", "--preflight-only"], {});
  assert.equal(parsed.mode, "local-proof");
  assert.equal(parsed.buildCapUsd, 10);
  assert.equal(parsed.timeoutMs, 5_000);
  assert.equal(parsed.preflightOnly, true);
  assert.deepEqual(parsed.passthrough, ["--build-id=b1"]);

  assert.equal(
    parseWebsiteArgs(["--spec=a", "--mode=end-to-end"], { WEBSITE_BUILD_CAP_USD: "4" }).buildCapUsd,
    4,
  );
  assert.throws(() => parseWebsiteArgs([], {}), /--spec=<path> is required/);
  assert.throws(() => parseWebsiteArgs(["--spec=a", "--mode=plan"], {}), /--mode must be one of/);
  assert.throws(() => parseWebsiteArgs(["--spec=a", "--build-cap-usd=0"], {}), /positive/);
});

test("headless Chromium that cannot launch fails preflight with the install command", async () => {
  const report = await runWebsitePreflight(
    options(),
    fakeDeps({ files: { [SPEC_PATH]: specYaml() }, browserError: "Executable doesn't exist" }),
  );
  const check = find(report, "browser.chromium");
  assert.equal(check.status, "FAIL");
  assert.match(check.remediation ?? "", /playwright install --with-deps chromium/);
  assert.equal(report.ok, false);
});

test("memory is reported, not failed, unless its mode resolves to required", async () => {
  const run = (env: PreflightOptions["env"], world: FakeWorld = {}) =>
    runWebsitePreflight(
      options({ env }),
      fakeDeps({ files: { [SPEC_PATH]: specYaml() }, ...world }),
    );

  const noToken = await run({});
  assert.equal(find(noToken, "memory.reachability").status, "WARN");
  assert.equal(noToken.ok, true, formatPreflightTable(noToken));

  const probes: string[] = [];
  const down = await run(
    { L9_MEMORY_TOKEN: "t", L9_MEMORY_URL: "http://memory.invalid:8100" },
    { memoryError: "ECONNREFUSED", memoryProbes: probes },
  );
  assert.equal(find(down, "memory.reachability").status, "WARN");
  assert.match(
    find(down, "memory.reachability").detail,
    /unreachable: ECONNREFUSED; memory is optional/,
  );
  assert.deepEqual(probes, ["http://memory.invalid:8100"]);
  assert.equal(down.ok, true);

  const required = await run(
    { L9_MEMORY_MODE: "required", L9_MEMORY_TOKEN: "t" },
    { memoryError: "ECONNREFUSED" },
  );
  assert.equal(find(required, "memory.reachability").status, "FAIL");
  assert.equal(required.ok, false);
  assert.equal(
    find(await run({ L9_MEMORY_MODE: "required" }), "memory.reachability").status,
    "FAIL",
  );

  // An unset mode follows the runtime default the pipeline itself resolves.
  const unset = find(await run({ L9_MEMORY_MODE: undefined }), "memory.reachability");
  assert.equal(unset.status, DEFAULT_L9_MEMORY_MODE === "required" ? "FAIL" : "WARN");

  assert.equal(find(await run({ L9_MEMORY_TOKEN: "t" }), "memory.reachability").status, "PASS");
  assert.equal(
    find(await run({ L9_MEMORY_MODE: "disabled" }), "memory.reachability").status,
    "SKIP",
  );
});

test("judge enforcement is read with the judges' resolver and gates a production target", async () => {
  const run = (env: PreflightOptions["env"], mode: PreflightOptions["mode"] = "local-proof") =>
    runWebsitePreflight(
      options({ env, mode }),
      fakeDeps({ files: { [SPEC_PATH]: specYaml() } }),
    ).then((report) => find(report, "judge.enforcement"));

  const byDefault = await run({});
  assert.equal(byDefault.status, "PASS");
  assert.match(byDefault.detail, /advisory \(default\)/);
  assert.equal((await run({ WEBSITE_BOT_JUDGE_ENFORCEMENT: "blocking" })).status, "PASS");

  const invalid = await run({ WEBSITE_BOT_JUDGE_ENFORCEMENT: "strict" });
  assert.equal(invalid.status, "FAIL");
  assert.match(invalid.detail, /must be advisory or blocking/);
  const both = await run({
    WEBSITE_BOT_JUDGE_ENFORCEMENT: "advisory",
    WEBSITE_BOT_BLIND_JUDGE_WAIVER: "pilot",
  });
  assert.equal(both.status, "FAIL");

  const waiver = await run({ WEBSITE_BOT_BLIND_JUDGE_WAIVER: "pilot client approved" });
  assert.equal(waiver.status, "WARN");
  assert.match(waiver.detail, /deprecated/);

  // Production: allowed and blocking, or it fails before any spend.
  const production = { VERCEL_TARGET: "production" };
  const unblocked = await run(
    { ...production, WEBSITE_BOT_ALLOW_PRODUCTION: "true" },
    "end-to-end",
  );
  assert.equal(unblocked.status, "FAIL");
  assert.match(unblocked.detail, /WEBSITE_BOT_JUDGE_ENFORCEMENT=blocking/);
  const unallowed = await run(
    { ...production, WEBSITE_BOT_JUDGE_ENFORCEMENT: "blocking" },
    "end-to-end",
  );
  assert.equal(unallowed.status, "FAIL");
  assert.match(unallowed.detail, /WEBSITE_BOT_ALLOW_PRODUCTION=true/);
  const ready = await run(
    {
      ...production,
      WEBSITE_BOT_ALLOW_PRODUCTION: "true",
      WEBSITE_BOT_JUDGE_ENFORCEMENT: "blocking",
    },
    "end-to-end",
  );
  assert.equal(ready.status, "PASS");
  assert.match(ready.detail, /still needs passing blind-judge and visual-QA verdicts/);
  // A preview target in end-to-end is not production.
  assert.equal((await run({}, "end-to-end")).status, "PASS");
});

test("analytics is required for a production deployment and reported for every other publishing run", async () => {
  const run = (env: Record<string, string | undefined>, mode: PreflightOptions["mode"]) =>
    runWebsitePreflight(
      options({ env, mode }),
      fakeDeps({ files: { [SPEC_PATH]: specYaml() } }),
    ).then((report) => find(report, "analytics.posthog"));
  const production = { VERCEL_TARGET: "production" };

  const refused = await run(production, "end-to-end");
  assert.equal(refused.status, "FAIL");
  assert.match(refused.detail, /missing: PUBLIC_POSTHOG_KEY .*production deployment/);
  assert.match(refused.remediation ?? "", /Add PUBLIC_POSTHOG_KEY/);
  // An unset repository secret reaches the environment as an empty string.
  assert.equal((await run({ ...production, PUBLIC_POSTHOG_KEY: "" }, "end-to-end")).status, "FAIL");
  const personal = await run(
    { ...production, POSTHOG_KEY: "personal-looking-value" },
    "end-to-end",
  );
  assert.equal(personal.status, "FAIL");
  assert.match(personal.detail, /POSTHOG_KEY is set but is not a public project key/);
  assert.doesNotMatch(personal.detail, /personal-looking-value/);

  const key = "fixture-public-project-key";
  const ready = await run(
    { ...production, PUBLIC_POSTHOG_KEY: key, PUBLIC_POSTHOG_PROJECT_ID: "4711" },
    "end-to-end",
  );
  assert.equal(ready.status, "PASS");
  assert.doesNotMatch(ready.detail, new RegExp(key));

  const preview = await run({}, "end-to-end");
  assert.equal(preview.status, "WARN");
  assert.match(preview.detail, /ships without analytics/);
  assert.equal((await run({}, "publish-proof")).status, "WARN");
  assert.equal((await run({}, "local-proof")).status, "SKIP");
  assert.equal((await run({ POSTHOG_REQUIRED: "true" }, "end-to-end")).status, "FAIL");
  assert.equal(
    (await run({ PUBLIC_POSTHOG_KEY: key, POSTHOG_HOST: "http://insecure" }, "local-proof")).status,
    "FAIL",
  );
  assert.equal((await run({ PUBLIC_POSTHOG_KEY: "short" }, "local-proof")).status, "FAIL");

  // Without the project number a production site is built and its visits are read by nobody: said,
  // not refused. An unset workflow variable is an empty string.
  for (const id of [undefined, ""]) {
    const unread = await run(
      { ...production, PUBLIC_POSTHOG_KEY: key, PUBLIC_POSTHOG_PROJECT_ID: id },
      "end-to-end",
    );
    assert.equal(unread.status, "WARN");
    assert.match(unread.detail, /PUBLIC_POSTHOG_PROJECT_ID is not set/);
    assert.doesNotMatch(unread.detail, new RegExp(key));
  }
  assert.equal((await run({ PUBLIC_POSTHOG_KEY: key }, "end-to-end")).status, "PASS", "a preview");
  const wrongId = await run(
    { ...production, PUBLIC_POSTHOG_KEY: key, PUBLIC_POSTHOG_PROJECT_ID: "phc_a-key" },
    "end-to-end",
  );
  assert.equal(wrongId.status, "FAIL");
  assert.match(wrongId.detail, /PUBLIC_POSTHOG_PROJECT_ID must be the numeric/);
  assert.doesNotMatch(wrongId.detail, /phc_a-key/);
});

test("the end-to-end workflows check analytics before the compiler and the pipeline run", () => {
  for (const workflow of ["build-site", "deploy-to-vercel", "provision-and-build-client"]) {
    const { jobs } = parse(readFileSync(`.github/workflows/${workflow}.yml`, "utf8")) as {
      jobs: Record<string, { steps: Array<{ run?: string; if?: string; env?: object }> }>;
    };
    const steps = Object.values(jobs).flatMap((job) => job.steps);
    const at = (pattern: RegExp) => steps.findIndex((step) => pattern.test(step.run ?? ""));
    const check = at(/scripts\/check-analytics\.ts/);
    const pipeline = at(/run-pipeline\.ts|pipeline:end-to-end/);
    assert.ok(check >= 0 && check < at(/install-semantic-compiler/) && check < pipeline, workflow);
    assert.equal(steps[check]?.if, steps[pipeline]?.if, `${workflow}: same condition as the build`);
    // The setting the check names works as a repository secret in every one of them.
    for (const index of [check, pipeline])
      assert.match(
        Object.values(steps[index]?.env ?? {}).join("\n"),
        /secrets\.PUBLIC_POSTHOG_KEY\b/,
        `${workflow}: PUBLIC_POSTHOG_KEY reaches step ${index}`,
      );
    // Same settings as the pipeline step, so both resolve one target and one key.
    const pipelineEnv = Object.entries(steps[pipeline]?.env ?? {});
    for (const entry of Object.entries(steps[check]?.env ?? {}))
      assert.ok(
        pipelineEnv.some(([name, value]) => name === entry[0] && value === entry[1]),
        `${workflow}: ${entry[0]}`,
      );
  }
});

test("preflight on a bare host lists every missing dependency in one run", async () => {
  // No browser, no DeepSeek or Gemini key, no SEO-Bot settings, memory
  // explicitly required: a loadable redesign spec that would generate a
  // required image. Every one of them is listed by the same run.
  const spec: Record<string, unknown> = structuredClone(BASE_SPEC);
  delete spec.deploy;
  delete spec.provision;
  spec.build_intent = "REDESIGN_IMPROVE";
  spec.assets = { imageSlots: [HERO_SLOT] };
  const report = await runWebsitePreflight(
    options({ env: { DEEPSEEK_API_KEY: undefined, L9_MEMORY_MODE: "required" } }),
    fakeDeps({ files: { [SPEC_PATH]: stringify(spec) }, browserError: "no chromium" }),
  );
  const failed = report.checks
    .filter((check) => check.status === "FAIL")
    .map((check) => check.name);
  assert.deepEqual(
    failed.sort(),
    [
      "browser.chromium",
      "memory.reachability",
      "secret.DEEPSEEK_API_KEY",
      "secret.GEMINI_API_KEY",
      "seo_bot.preflight",
    ].sort(),
    formatPreflightTable(report),
  );
  assert.equal(report.ok, false);
  for (const check of report.checks.filter((candidate) => candidate.status === "FAIL"))
    assert.ok(check.remediation, `${check.name} has a remediation`);
});

test("a spec the mode cannot build fails spec.load with the named error", async () => {
  const spec: Record<string, unknown> = structuredClone(BASE_SPEC);
  delete spec.deploy;
  delete spec.provision;
  const contract = { ...(spec.seo_contract as Record<string, unknown>) };
  delete contract.site_url;
  spec.seo_contract = contract;
  const report = await runWebsitePreflight(
    options(),
    fakeDeps({ files: { [SPEC_PATH]: stringify(spec) } }),
  );
  assert.equal(find(report, "spec.load").status, "FAIL");
  assert.match(find(report, "spec.load").detail, /missing-site-url: local-proof mode/);
  // The dependency checks still ran in the same pass.
  assert.equal(find(report, "browser.chromium").status, "PASS");
  assert.equal(find(report, "secret.DEEPSEEK_API_KEY").status, "PASS");
});
