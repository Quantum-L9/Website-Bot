// L9_META: layer=script, role=live_local_proof_harness, status=active, version=1.0.0
//
// Hand-run acceptance harness for Campaign 9 definition-of-done item 5
// ("Repeatable"): boots SEO-Bot from its own Infisical identity once, runs N
// live local-proof builds of the QAP spec back to back through Website-Bot's
// front door (scripts/preflight-website.ts), optionally resumes a failed build
// once, and writes each build's outcome.md from the build's own records.
//
//   npm run acceptance:live-local-proof -- --runs=2 --cap-usd=10 \
//     [--resume-once] [--evidence-dir=docs/evidence/campaign-9/<date>-live-{n}] \
//     [--build-id-prefix=c9-live] [--first-number=8] [--dry-run]
//
// It spends real money (DeepSeek, both bots) unless --dry-run. It never buys
// DataForSEO research. Secret handling: scripts/acceptance/infisical-boot/README.md
// and this directory's README.md.

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { selectCompileRequest } from "../../../src/realization/compileRequestSelection.js";
import { Resources, resolveExecutable } from "../infisical-boot/lib/docker.mjs";
import { classifyError, readProject } from "../infisical-boot/lib/infisical.mjs";
import { pickLines, Scrubber } from "../infisical-boot/lib/scrub.mjs";
import { dockerDaemonStatus, SEO_BOT_PORT, SeoBotStack } from "../infisical-boot/lib/stack.mjs";
import {
  BOOTSTRAP_VARIABLES,
  buildSlot,
  capBelowBudget,
  type HarnessArgs,
  HarnessArgsError,
  missingBootstrap,
  parseHarnessArgs,
  specRequestsPaidResearch,
} from "./args.js";
import {
  acceptance,
  type BuildOutcome,
  type PassRecord,
  renderOutcome,
  type SeriesOutcome,
  writeScrubbed,
} from "./outcome.js";
import { JUDGES, judgeReportPath, readEconomics, readJudge, readSiteQuality } from "./records.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const WEBSITE_REPO = resolve(HERE, "../../..");
const ENVIRONMENT = "prod";
const BUILD_TIMEOUT_MS = 45 * 60_000;
const CLIENT_ID_FALLBACK = "quantumaipartners_com";
// biome-ignore lint/suspicious/noControlCharactersInRegex: strips ANSI colour codes from pino output
const ANSI = /\u001b\[[0-9;]*m/g;
const FAILURE_PATTERNS = [
  /Pipeline FAILED/,
  /Stage FAILED/,
  /^\s*(error|code|stage|failure|message):/i,
  /\b[A-Z][A-Z0-9]+_[A-Z0-9_]{3,}\b/,
  /\bFAIL\b/,
  /refused|refuses/i,
];

function log(line: string): void {
  console.log(`[live-local-proof] ${line}`);
}

function git(repo: string, ...args: string[]): string {
  try {
    return execFileSync(
      resolveExecutable("git", process.env.INFISICAL_BOOT_GIT),
      ["-C", repo, ...args],
      {
        encoding: "utf8",
      },
    ).trim();
  } catch {
    return "unknown";
  }
}

function inside(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith("/"));
}

/** Porcelain status lines of `repo`, untrimmed (a leading space is part of the status). */
function porcelain(repo: string): string[] | undefined {
  try {
    return execFileSync(
      resolveExecutable("git", process.env.INFISICAL_BOOT_GIT),
      ["-C", repo, "status", "--porcelain"],
      { encoding: "utf8" },
    )
      .split("\n")
      .filter((line) => line.length > 0);
  } catch {
    return undefined;
  }
}

/** Uncommitted paths in `repo`, excluding `allowedPrefixes`; a failed status is itself a finding. */
function dirtyPaths(repo: string, allowedPrefixes: string[] = []): string[] {
  const lines = porcelain(repo);
  if (lines === undefined) return ["<git status failed>"];
  return lines
    .map((line) => line.slice(3))
    .filter((path) => !allowedPrefixes.some((prefix) => path.startsWith(prefix)));
}

/* ── Preconditions (shared by --dry-run and a real run) ───────────────────── */

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function bootstrapCheck(): Check {
  const missing = missingBootstrap(process.env);
  if (missing.length > 0)
    return { name: "bootstrap variables", ok: false, detail: `missing: ${missing.join(", ")}` };
  return {
    name: "bootstrap variables",
    ok: true,
    detail: `all ${BOOTSTRAP_VARIABLES.length} present (names only)`,
  };
}

async function dockerCheck(): Promise<Check> {
  const name = "Docker daemon";
  try {
    const status = await dockerDaemonStatus();
    if (status.ok) return { name, ok: true, detail: `reachable (server ${status.version})` };
    return {
      name,
      ok: false,
      detail: `not reachable: ${status.reason}. Start the daemon (after a container resume it is often down) and run again`,
    };
  } catch (error) {
    return { name, ok: false, detail: errorText(error) };
  }
}

function seoCheckoutCheck(args: HarnessArgs): Check {
  const name = "SEO-Bot checkout";
  if (!args.seoBotCheckout)
    return { name, ok: false, detail: "set SEO_BOT_CHECKOUT or --seo-bot-checkout=" };
  const repo = resolve(args.seoBotCheckout);
  const head = git(repo, "rev-parse", "HEAD");
  const dirty = head === "unknown" ? ["<not a git checkout>"] : dirtyPaths(repo);
  if (dirty.length > 0)
    return { name, ok: false, detail: `uncommitted changes: ${dirty.slice(0, 8).join(", ")}` };
  if (!existsSync(join(repo, "docker/Dockerfile")))
    return { name, ok: false, detail: "no docker/Dockerfile" };
  return { name, ok: true, detail: `clean at ${head.slice(0, 12)}` };
}

function websiteCheckoutCheck(): Check {
  const name = "Website-Bot checkout";
  const dirty = dirtyPaths(WEBSITE_REPO, ["docs/evidence/"]);
  if (dirty.length > 0)
    return { name, ok: false, detail: `uncommitted changes: ${dirty.slice(0, 8).join(", ")}` };
  return {
    name,
    ok: true,
    detail: `clean at ${git(WEBSITE_REPO, "rev-parse", "--short=12", "HEAD")}`,
  };
}

function researchCheck(args: HarnessArgs): Check {
  const name = "no paid research";
  let text: string;
  try {
    text = readFileSync(resolve(WEBSITE_REPO, args.spec), "utf-8");
  } catch (error) {
    return {
      name,
      ok: false,
      detail: `spec unreadable: ${(error as NodeJS.ErrnoException).code ?? String(error)}`,
    };
  }
  if (specRequestsPaidResearch(text))
    return {
      name,
      ok: false,
      detail: `${args.spec} sets market_research: requested; this harness never buys DataForSEO research`,
    };
  return {
    name,
    ok: true,
    detail: `${args.spec} does not request market research; no DataForSEO flag given`,
  };
}

/** The pipeline would refuse the build only after the stack is up; name the request first. */
function compileRequestCheck(args: HarnessArgs): Check {
  const name = "compile request";
  try {
    const spec = parseYaml(readFileSync(resolve(WEBSITE_REPO, args.spec), "utf-8")) as {
      client_id: string;
    };
    const detail = selectCompileRequest({
      clientId: spec.client_id,
      requested: args.compileRequest,
      workspaceRoot: WEBSITE_REPO,
    });
    args.compileRequest = detail;
    return { name, ok: true, detail };
  } catch (error) {
    return { name, ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

function budgetCheck(args: HarnessArgs, budget: ConfiguredBudget): Check {
  const refusal = capBelowBudget(args.capUsd, budget.value);
  if (refusal) return { name: "cap and budget", ok: false, detail: refusal };
  return {
    name: "cap and budget",
    ok: true,
    detail: `--cap-usd=${args.capUsd} >= LLM_BUILD_BUDGET_USD (${budget.value ?? "default 10"}, ${budget.source})`,
  };
}

function evidenceCheck(args: HarnessArgs): Check {
  const name = "evidence records";
  const existing = Array.from({ length: args.runs }, (_, index) => buildSlot(args, index))
    .map((slot) => slot.evidenceDir)
    .filter(
      (dir): dir is string =>
        dir !== undefined && existsSync(join(resolve(WEBSITE_REPO, dir), "outcome.md")),
    );
  if (existing.length > 0)
    return {
      name,
      ok: false,
      detail: `already exist (records are never edited after the fact): ${existing.join(", ")}`,
    };
  const where = args.evidenceDir
    ? "no record would be overwritten"
    : "no --evidence-dir: records stay in the work directory";
  return { name, ok: true, detail: where };
}

async function preconditions(args: HarnessArgs, budget: ConfiguredBudget): Promise<Check[]> {
  return [
    bootstrapCheck(),
    await dockerCheck(),
    seoCheckoutCheck(args),
    websiteCheckoutCheck(),
    researchCheck(args),
    compileRequestCheck(args),
    budgetCheck(args, budget),
    evidenceCheck(args),
  ];
}

function printChecks(checks: Check[]): void {
  for (const check of checks) log(`${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}`);
}

function printPlan(args: HarnessArgs): void {
  log(
    `plan: boot SEO-Bot once from ${args.seoBotCheckout ?? "<SEO_BOT_CHECKOUT>"} (docker/Dockerfile), redis and postgres, migrations, /health on 127.0.0.1:${SEO_BOT_PORT}`,
  );
  const onFailure = args.resumeOnce ? "; on failure, resume once" : "";
  for (let index = 0; index < args.runs; index++) {
    const slot = buildSlot(args, index);
    const record = slot.evidenceDir
      ? `${slot.evidenceDir}/outcome.md`
      : "in the work directory only";
    log(
      `plan: build ${index + 1}/${args.runs} ${slot.buildId}: preflight-website --spec=${args.spec} --compile-request=${args.compileRequest ?? "<none>"} --mode=local-proof --redesign --build-cap-usd=${args.capUsd} --budget-usd=${args.capUsd}${onFailure}; record ${record}`,
    );
  }
  log("plan: tear everything down and verify nothing named with the run prefix remains");
}

/* ── One build pass ───────────────────────────────────────────────────────── */

const CHILD_BASICS = [
  "PATH",
  "HOME",
  "TMPDIR",
  "LANG",
  "PLAYWRIGHT_BROWSERS_PATH",
  "L9_SEMANTIC_COMPILER_ROOT",
  "npm_config_cache",
  "NPM_CONFIG_CACHE",
  "npm_config_registry",
  "NPM_CONFIG_REGISTRY",
];

function childEnv(
  website: Identity,
  hostProxy: string | undefined,
  caFile: string | undefined,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of CHILD_BASICS) if (process.env[name]) env[name] = process.env[name];
  if (hostProxy) {
    env.HTTPS_PROXY = hostProxy;
    env.https_proxy = hostProxy;
  }
  if (caFile) env.NODE_EXTRA_CA_CERTS = caFile;
  env.NO_PROXY = "localhost,127.0.0.1";
  env.no_proxy = "localhost,127.0.0.1";
  env.INFISICAL_CLIENT_ID = website.CLIENT_ID;
  env.INFISICAL_CLIENT_SECRET = website.CLIENT_SECRET;
  env.INFISICAL_PROJECT_ID = website.PROJECT_ID;
  env.INFISICAL_ENV = ENVIRONMENT;
  env.INFISICAL_REQUIRED = "true";
  return env;
}

interface PassRun {
  code: number | null;
  output: string;
  ms: number;
}

/** Run preflight-website as a child; output stays in memory; progress lines are printed scrubbed. */
function runPass(argv: string[], env: NodeJS.ProcessEnv, scrubber: Scrubber): Promise<PassRun> {
  return new Promise((resolvePromise, reject) => {
    const started = Date.now();
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "scripts/preflight-website.ts", ...argv],
      {
        cwd: WEBSITE_REPO,
        env,
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      },
    );
    let output = "";
    let pending = "";
    const onData = (chunk: Buffer) => {
      const text = chunk.toString("utf-8").replace(ANSI, "");
      output += text;
      pending += text;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines)
        if (/Stage OK|Stage FAILED|Pipeline (complete|FAILED)|\b(PASS|FAIL)\b/.test(line))
          log(`  ${scrubber.scrub(line).trim().slice(0, 200)}`);
    };
    const killTree = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        // already gone
      }
    };
    const timer = setTimeout(killTree, BUILD_TIMEOUT_MS);
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      killTree();
      resolvePromise({ code, output, ms: Date.now() - started });
    });
  });
}

/* ── main ─────────────────────────────────────────────────────────────────── */

interface Identity {
  CLIENT_ID: string;
  CLIENT_SECRET: string;
  PROJECT_ID: string;
}

interface ConfiguredBudget {
  value: string | undefined;
  source: string;
}

function identityFor(prefix: "WEBSITE_BOT_INFISICAL_" | "SEO_BOT_INFISICAL_"): Identity {
  return {
    CLIENT_ID: process.env[`${prefix}CLIENT_ID`] ?? "",
    CLIENT_SECRET: process.env[`${prefix}CLIENT_SECRET`] ?? "",
    PROJECT_ID: process.env[`${prefix}PROJECT_ID`] ?? "",
  };
}

function readIdentity(identity: Identity): Promise<Map<string, string>> {
  return readProject({
    clientId: identity.CLIENT_ID,
    clientSecret: identity.CLIENT_SECRET,
    projectId: identity.PROJECT_ID,
    environment: ENVIRONMENT,
  });
}

/**
 * The configured LLM budget: the website-bot project's value when it can be
 * read (also in a dry run, when the identity is present), else this
 * environment's, else the default. Registers the project's values with the
 * scrubber. Returns undefined budget source when the read failed.
 */
async function configuredBudget(
  website: Identity,
  scrubber: Scrubber,
): Promise<{ budget: ConfiguredBudget; webSecrets?: Map<string, string>; readFailed: boolean }> {
  const fromEnv = process.env.LLM_BUILD_BUDGET_USD;
  const fallback: ConfiguredBudget = {
    value: fromEnv,
    source: fromEnv === undefined ? "default" : "from this environment",
  };
  if (missingBootstrap(process.env).length > 0) return { budget: fallback, readFailed: false };
  try {
    const webSecrets = await readIdentity(website);
    scrubber.addMap("website-bot-runtime", webSecrets);
    const fromProject = webSecrets.get("LLM_BUILD_BUDGET_USD");
    const budget =
      fromProject === undefined
        ? fallback
        : { value: fromProject, source: "from website-bot-runtime" };
    return { budget, webSecrets, readFailed: false };
  } catch (error) {
    const { errorClass, status } = classifyError(error);
    log(`FAIL website-bot-runtime read: ${errorClass} status ${status}`);
    return { budget: fallback, readFailed: true };
  }
}

/** Everything one real run holds while the stack is up. */
interface RunContext {
  args: HarnessArgs;
  scrubber: Scrubber;
  website: Identity;
  seo: Identity;
  webSecrets?: Map<string, string>;
  seoRepo: string;
  workdir: string;
  prefix: string;
  hostProxy?: string;
  caFile?: string;
  resources: Resources;
  notes: string[];
  revisions: BuildOutcome["revisions"];
  series: SeriesOutcome;
  outcomes: Array<{ build: BuildOutcome; evidenceDir?: string }>;
  writePrivate: (path: string, data: string) => void;
  saveLog: (name: string, text: string) => void;
}

function prepareRun(
  args: HarnessArgs,
  scrubber: Scrubber,
  website: Identity,
  seo: Identity,
  webSecrets: Map<string, string> | undefined,
): RunContext | undefined {
  const seoRepo = resolve(args.seoBotCheckout as string);
  const workParent = resolve(process.env.INFISICAL_BOOT_WORKDIR ?? tmpdir());
  if (inside(workParent, WEBSITE_REPO) || inside(workParent, seoRepo)) {
    console.error("[live-local-proof] the work directory must be outside both repositories");
    return undefined;
  }
  mkdirSync(workParent, { recursive: true, mode: 0o700 });
  const runStamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15).toLowerCase();
  const prefix = `l9live-${runStamp.replace(/[^a-z0-9]/g, "")}`;
  const workdir = mkdtempSync(join(workParent, `live-local-proof-${prefix}-`));
  const writePrivate = (path: string, data: string) => writeFileSync(path, data, { mode: 0o600 });
  const hostProxy = process.env.HTTPS_PROXY ?? process.env.https_proxy;
  const caFile = process.env.INFISICAL_BOOT_CA_FILE ?? process.env.NODE_EXTRA_CA_CERTS;
  return {
    args,
    scrubber,
    website,
    seo,
    ...(webSecrets ? { webSecrets } : {}),
    seoRepo,
    workdir,
    prefix,
    ...(hostProxy ? { hostProxy } : {}),
    ...(caFile ? { caFile } : {}),
    resources: new Resources(prefix),
    notes: [],
    revisions: {
      websiteBot: git(WEBSITE_REPO, "rev-parse", "--short=12", "HEAD"),
      seoBot: git(seoRepo, "rev-parse", "--short=12", "HEAD"),
      seoBotOriginMain: git(seoRepo, "rev-parse", "--short=12", "origin/main"),
    },
    series: { requested: args.runs, builds: [] },
    outcomes: [],
    writePrivate,
    saveLog: (name, text) =>
      writePrivate(join(workdir, `${name}.scrubbed.log`), scrubber.scrub(text)),
  };
}

/** Boot the SEO-Bot stack once: network, image, data services, migrations, healthy server. */
async function bootStack(ctx: RunContext): Promise<SeoBotStack> {
  const seoSecrets = await readIdentity(ctx.seo);
  ctx.scrubber.addMap("seo-bot-runtime", seoSecrets);
  ctx.notes.push(
    `seo-bot-runtime supplies ${seoSecrets.size} names; website-bot-runtime supplies ${ctx.webSecrets?.size ?? 0} names (values never written)`,
  );
  const stack = new SeoBotStack({
    prefix: ctx.prefix,
    resources: ctx.resources,
    workdir: ctx.workdir,
    seoRepo: ctx.seoRepo,
    ...(ctx.hostProxy ? { hostProxy: ctx.hostProxy } : {}),
    ...(ctx.caFile ? { caFile: ctx.caFile } : {}),
    bootstrap: {
      INFISICAL_CLIENT_ID: ctx.seo.CLIENT_ID,
      INFISICAL_CLIENT_SECRET: ctx.seo.CLIENT_SECRET,
      INFISICAL_PROJECT_ID: ctx.seo.PROJECT_ID,
      INFISICAL_ENV: ENVIRONMENT,
    },
    saveLog: ctx.saveLog,
    notes: ctx.notes,
  });
  await stack.setupNetwork();
  log("building SEO-Bot image");
  const image = await stack.buildImage(git(ctx.seoRepo, "rev-parse", "HEAD"));
  ctx.notes.push(`SEO-Bot image built in ${Math.round(image.ms / 1000)} s`);
  await stack.startDataServices(seoSecrets);
  await stack.migrate();
  const boot = await stack.startServer();
  ctx.notes.push(
    `SEO-Bot healthy on /health ${Math.round(boot.bootMs / 1000)} s after start; one stack served every build in this series`,
  );
  log("SEO-Bot healthy");
  return stack;
}

/** One build: the initial pass, and with --resume-once one resume; then its records. */
async function runBuild(
  ctx: RunContext,
  stack: SeoBotStack,
  env: NodeJS.ProcessEnv,
  index: number,
): Promise<boolean> {
  const { args } = ctx;
  const slot = buildSlot(args, index);
  const buildDir = join(ctx.workdir, slot.buildId);
  const evidenceDir = join(buildDir, "evidence");
  const outputDir = join(buildDir, "site");
  mkdirSync(buildDir, { recursive: true, mode: 0o700 });
  const common = [
    `--spec=${args.spec}`,
    `--compile-request=${args.compileRequest}`,
    "--mode=local-proof",
    "--redesign",
    `--build-cap-usd=${args.capUsd}`,
    `--budget-usd=${args.capUsd}`,
    `--evidence-dir=${evidenceDir}`,
    `--output-dir=${outputDir}`,
  ];
  const passes: PassRecord[] = [];
  const runOne = async (kind: PassRecord["kind"], extra: string[]): Promise<boolean> => {
    log(`${slot.buildId}: ${kind} pass`);
    const startedAt = new Date().toISOString();
    const pass = await runPass([...common, ...extra], env, ctx.scrubber);
    ctx.saveLog(`${slot.buildId}-${kind}`, pass.output);
    const failed = pass.code !== 0;
    passes.push({
      kind,
      startedAt,
      finishedAt: new Date().toISOString(),
      exitCode: pass.code,
      wallMs: pass.ms,
      failureLines: failed
        ? pickLines(ctx.scrubber, pass.output.replace(ANSI, ""), FAILURE_PATTERNS, 25)
        : [],
    });
    return !failed;
  };
  let completed = await runOne("initial", [`--build-id=${slot.buildId}`]);
  let resumed = false;
  if (!completed && args.resumeOnce && (await stack.healthy())) {
    resumed = true;
    completed = await runOne("resume", [`--resume=${slot.buildId}`]);
  }
  const economics = readEconomics(evidenceDir);
  const clientId = economics.state === "read" ? economics.value.client_id : CLIENT_ID_FALLBACK;
  const build: BuildOutcome = {
    number: slot.number,
    buildId: slot.buildId,
    capUsd: args.capUsd,
    spec: args.spec,
    revisions: ctx.revisions,
    passes,
    completed,
    economics,
    siteQuality: readSiteQuality(evidenceDir),
    judges: JUDGES.map((judge) => {
      const path = judgeReportPath(WEBSITE_REPO, clientId, slot.buildId, judge);
      return { judge, path: relative(WEBSITE_REPO, path), critique: readJudge(path) };
    }),
    notes: [],
  };
  ctx.outcomes.push({ build, ...(slot.evidenceDir ? { evidenceDir: slot.evidenceDir } : {}) });
  ctx.series.builds.push({ buildId: slot.buildId, completed, resumed });
  const resumedNote = resumed ? " (resumed once)" : "";
  log(`${slot.buildId}: ${completed ? "completed" : "failed"}${resumedNote}`);
  if (!completed && index < args.runs - 1) {
    const after = resumed ? " after its one resume" : "";
    ctx.series.stoppedEarly = `${slot.buildId} failed${after}; no further build was started`;
  }
  return completed;
}

/** Run every build against one stack; a build that still fails stops the series. */
async function runSeries(ctx: RunContext): Promise<void> {
  const stack = await bootStack(ctx);
  const env = childEnv(ctx.website, ctx.hostProxy, ctx.caFile);
  for (let index = 0; index < ctx.args.runs; index++) {
    if (!(await stack.healthy())) {
      ctx.series.stoppedEarly = `SEO-Bot stopped reporting healthy before ${buildSlot(ctx.args, index).buildId}`;
      return;
    }
    if (!(await runBuild(ctx, stack, env, index))) return;
  }
}

/** Records are written after teardown, so each carries the series' acceptance statement. */
function writeRecords(ctx: RunContext, harnessError: string | undefined): void {
  for (const { build, evidenceDir } of ctx.outcomes) {
    build.notes = [...ctx.notes];
    const markdown = renderOutcome(build, ctx.series);
    writeScrubbed(join(ctx.workdir, `${build.buildId}.outcome.md`), markdown, ctx.scrubber);
    if (evidenceDir) {
      writeScrubbed(join(resolve(WEBSITE_REPO, evidenceDir), "outcome.md"), markdown, ctx.scrubber);
      log(`evidence written to ${evidenceDir}/outcome.md`);
    }
  }
  ctx.writePrivate(
    join(ctx.workdir, "series.scrubbed.json"),
    ctx.scrubber.scrub(
      JSON.stringify({ series: ctx.series, harnessError, notes: ctx.notes }, null, 2),
    ),
  );
}

let teardown: (() => Promise<void>) | undefined;

function installTeardown(ctx: RunContext): void {
  let tornDown = false;
  teardown = async () => {
    if (tornDown) return;
    tornDown = true;
    const left = await ctx.resources.teardown();
    const clean = left.containers.length + left.networks.length + left.volumes.length === 0;
    const leftovers = JSON.stringify(left);
    ctx.notes.push(
      clean
        ? `teardown verified: nothing named \`${ctx.prefix}*\` remains`
        : `TEARDOWN LEFTOVERS: ${leftovers}`,
    );
    log(clean ? "teardown verified clean" : `teardown left resources: ${leftovers}`);
  };
}

function parseOrExit(): HarnessArgs | undefined {
  try {
    return parseHarnessArgs(process.argv.slice(2), process.env);
  } catch (error) {
    if (!(error instanceof HarnessArgsError)) throw error;
    console.error(`[live-local-proof] ${error.message}`);
    return undefined;
  }
}

function bootstrapScrubber(website: Identity, seo: Identity): Scrubber {
  const scrubber = new Scrubber();
  for (const [bot, prefix, identity] of [
    ["website", "WEBSITE_BOT_INFISICAL_", website],
    ["seo", "SEO_BOT_INFISICAL_", seo],
  ] as const)
    for (const key of ["CLIENT_ID", "CLIENT_SECRET", "PROJECT_ID"] as const)
      scrubber.add(`bootstrap-${bot}`, `${prefix}${key}`, identity[key]);
  return scrubber;
}

function finishDryRun(args: HarnessArgs, allOk: boolean): number {
  printPlan(args);
  const outcome = allOk ? "every precondition holds" : "a precondition failed (above)";
  log(`dry run: ${outcome}; nothing was spent`);
  return allOk ? 0 : 1;
}

/** Boot, build, tear down, then write the records. Exit 0 only when the target was met. */
async function executeRun(ctx: RunContext): Promise<number> {
  installTeardown(ctx);
  log(`work directory ${ctx.workdir}`);
  let harnessError: string | undefined;
  try {
    await runSeries(ctx);
  } catch (error) {
    harnessError = ctx.scrubber.scrub(errorText(error));
    ctx.series.stoppedEarly = `harness error: ${harnessError}`;
    log(`harness error: ${harnessError}`);
  } finally {
    await teardown?.();
  }
  writeRecords(ctx, harnessError);
  const met = acceptance(ctx.series).met;
  log(
    met
      ? `acceptance target MET: ${ctx.args.runs} consecutive completed build(s), no resume`
      : "acceptance target NOT MET (see the records)",
  );
  if (harnessError) return 1;
  return met ? 0 : 1;
}

async function main(): Promise<number> {
  const args = parseOrExit();
  if (!args) return 2;
  const website = identityFor("WEBSITE_BOT_INFISICAL_");
  const seo = identityFor("SEO_BOT_INFISICAL_");
  const scrubber = bootstrapScrubber(website, seo);
  const { budget, webSecrets, readFailed } = await configuredBudget(website, scrubber);
  if (readFailed && !args.dryRun) return 2;
  const checks = await preconditions(args, budget);
  printChecks(checks);
  const allOk = checks.every((check) => check.ok);
  if (args.dryRun) return finishDryRun(args, allOk);
  if (!allOk) return 2;
  const ctx = prepareRun(args, scrubber, website, seo, webSecrets);
  if (!ctx) return 2;
  return executeRun(ctx);
}

let interrupted = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (interrupted) return;
    interrupted = true;
    log(`${signal}: tearing down`);
    void (teardown?.() ?? Promise.resolve()).finally(() => process.exit(130));
  });
}

process.exitCode = await main();
