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

async function preconditions(
  args: HarnessArgs,
  configuredBudget: string | undefined,
  budgetSource: string,
): Promise<Check[]> {
  const checks: Check[] = [];
  const missing = missingBootstrap(process.env);
  checks.push({
    name: "bootstrap variables",
    ok: missing.length === 0,
    detail:
      missing.length === 0
        ? `all ${BOOTSTRAP_VARIABLES.length} present (names only)`
        : `missing: ${missing.join(", ")}`,
  });

  let daemon: Check;
  try {
    const status = await dockerDaemonStatus();
    daemon = status.ok
      ? { name: "Docker daemon", ok: true, detail: `reachable (server ${status.version})` }
      : {
          name: "Docker daemon",
          ok: false,
          detail: `not reachable: ${status.reason}. Start the daemon (after a container resume it is often down) and run again`,
        };
  } catch (error) {
    daemon = {
      name: "Docker daemon",
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
  checks.push(daemon);

  if (!args.seoBotCheckout) {
    checks.push({
      name: "SEO-Bot checkout",
      ok: false,
      detail: "set SEO_BOT_CHECKOUT or --seo-bot-checkout=",
    });
  } else {
    const repo = resolve(args.seoBotCheckout);
    const head = git(repo, "rev-parse", "HEAD");
    const dirty = head === "unknown" ? ["<not a git checkout>"] : dirtyPaths(repo);
    checks.push({
      name: "SEO-Bot checkout",
      ok: dirty.length === 0 && existsSync(join(repo, "docker/Dockerfile")),
      detail:
        dirty.length > 0
          ? `uncommitted changes: ${dirty.slice(0, 8).join(", ")}`
          : existsSync(join(repo, "docker/Dockerfile"))
            ? `clean at ${head.slice(0, 12)}`
            : "no docker/Dockerfile",
    });
  }
  const websiteDirty = dirtyPaths(WEBSITE_REPO, ["docs/evidence/"]);
  checks.push({
    name: "Website-Bot checkout",
    ok: websiteDirty.length === 0,
    detail:
      websiteDirty.length === 0
        ? `clean at ${git(WEBSITE_REPO, "rev-parse", "--short=12", "HEAD")}`
        : `uncommitted changes: ${websiteDirty.slice(0, 8).join(", ")}`,
  });

  const specPath = resolve(WEBSITE_REPO, args.spec);
  let specCheck: Check;
  try {
    specCheck = specRequestsPaidResearch(readFileSync(specPath, "utf-8"))
      ? {
          name: "no paid research",
          ok: false,
          detail: `${args.spec} sets market_research: requested; this harness never buys DataForSEO research`,
        }
      : {
          name: "no paid research",
          ok: true,
          detail: `${args.spec} does not request market research; no DataForSEO flag given`,
        };
  } catch (error) {
    specCheck = {
      name: "no paid research",
      ok: false,
      detail: `spec unreadable: ${(error as NodeJS.ErrnoException).code ?? String(error)}`,
    };
  }
  checks.push(specCheck);

  const capRefusal = capBelowBudget(args.capUsd, configuredBudget);
  checks.push({
    name: "cap and budget",
    ok: capRefusal === undefined,
    detail:
      capRefusal ??
      `--cap-usd=${args.capUsd} >= LLM_BUILD_BUDGET_USD (${configuredBudget ?? "default 10"}, ${budgetSource})`,
  });

  const existing = Array.from({ length: args.runs }, (_, index) => buildSlot(args, index))
    .filter(
      (slot) =>
        slot.evidenceDir && existsSync(join(resolve(WEBSITE_REPO, slot.evidenceDir), "outcome.md")),
    )
    .map((slot) => slot.evidenceDir);
  checks.push({
    name: "evidence records",
    ok: existing.length === 0,
    detail:
      existing.length === 0
        ? args.evidenceDir
          ? "no record would be overwritten"
          : "no --evidence-dir: records stay in the work directory"
        : `already exist (records are never edited after the fact): ${existing.join(", ")}`,
  });
  return checks;
}

function printChecks(checks: Check[]): void {
  for (const check of checks) log(`${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}`);
}

function printPlan(args: HarnessArgs): void {
  log(
    `plan: boot SEO-Bot once from ${args.seoBotCheckout ?? "<SEO_BOT_CHECKOUT>"} (docker/Dockerfile), redis and postgres, migrations, /health on 127.0.0.1:${SEO_BOT_PORT}`,
  );
  for (let index = 0; index < args.runs; index++) {
    const slot = buildSlot(args, index);
    log(
      `plan: build ${index + 1}/${args.runs} ${slot.buildId}: preflight-website --spec=${args.spec} --mode=local-proof --redesign --build-cap-usd=${args.capUsd} --budget-usd=${args.capUsd}` +
        `${args.resumeOnce ? "; on failure, resume once" : ""}; record ${slot.evidenceDir ? `${slot.evidenceDir}/outcome.md` : "in the work directory only"}`,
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
  "npm_config_cache",
  "NPM_CONFIG_CACHE",
  "npm_config_registry",
  "NPM_CONFIG_REGISTRY",
];

function childEnv(
  website: Record<string, string>,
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

let teardown: (() => Promise<void>) | undefined;

async function main(): Promise<number> {
  let args: HarnessArgs;
  try {
    args = parseHarnessArgs(process.argv.slice(2), process.env);
  } catch (error) {
    if (error instanceof HarnessArgsError) {
      console.error(`[live-local-proof] ${error.message}`);
      return 2;
    }
    throw error;
  }

  const identity = {
    website: {
      CLIENT_ID: process.env.WEBSITE_BOT_INFISICAL_CLIENT_ID ?? "",
      CLIENT_SECRET: process.env.WEBSITE_BOT_INFISICAL_CLIENT_SECRET ?? "",
      PROJECT_ID: process.env.WEBSITE_BOT_INFISICAL_PROJECT_ID ?? "",
    },
    seo: {
      CLIENT_ID: process.env.SEO_BOT_INFISICAL_CLIENT_ID ?? "",
      CLIENT_SECRET: process.env.SEO_BOT_INFISICAL_CLIENT_SECRET ?? "",
      PROJECT_ID: process.env.SEO_BOT_INFISICAL_PROJECT_ID ?? "",
    },
  };
  const scrubber = new Scrubber();
  for (const [bot, prefix] of [
    ["website", "WEBSITE_BOT_INFISICAL_"],
    ["seo", "SEO_BOT_INFISICAL_"],
  ] as const)
    for (const key of ["CLIENT_ID", "CLIENT_SECRET", "PROJECT_ID"] as const)
      scrubber.add(`bootstrap-${bot}`, `${prefix}${key}`, identity[bot][key]);

  // The configured LLM budget: the website-bot project's value when it can be read
  // (dry-run reads it only when the identity is present), else the environment, else the default.
  let webSecrets: Map<string, string> | undefined;
  let budgetSource =
    process.env.LLM_BUILD_BUDGET_USD !== undefined ? "from this environment" : "default";
  if (missingBootstrap(process.env).length === 0) {
    try {
      webSecrets = await readProject({
        clientId: identity.website.CLIENT_ID,
        clientSecret: identity.website.CLIENT_SECRET,
        projectId: identity.website.PROJECT_ID,
        environment: ENVIRONMENT,
      });
      scrubber.addMap("website-bot-runtime", webSecrets);
      if (webSecrets.has("LLM_BUILD_BUDGET_USD")) budgetSource = "from website-bot-runtime";
    } catch (error) {
      const { errorClass, status } = classifyError(error);
      log(`FAIL website-bot-runtime read: ${errorClass} status ${status}`);
      if (!args.dryRun) return 2;
    }
  }
  const configuredBudget =
    webSecrets?.get("LLM_BUILD_BUDGET_USD") ?? process.env.LLM_BUILD_BUDGET_USD;

  const checks = await preconditions(args, configuredBudget, budgetSource);
  printChecks(checks);
  if (args.dryRun) {
    printPlan(args);
    const ok = checks.every((check) => check.ok);
    log(
      ok
        ? "dry run: every precondition holds; nothing was spent"
        : "dry run: a precondition failed (above); nothing was spent",
    );
    return ok ? 0 : 1;
  }
  if (!checks.every((check) => check.ok)) return 2;

  const seoRepo = resolve(args.seoBotCheckout as string);
  const workParent = resolve(process.env.INFISICAL_BOOT_WORKDIR ?? tmpdir());
  if (inside(workParent, WEBSITE_REPO) || inside(workParent, seoRepo)) {
    console.error("[live-local-proof] the work directory must be outside both repositories");
    return 2;
  }
  mkdirSync(workParent, { recursive: true, mode: 0o700 });
  const runStamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15).toLowerCase();
  const prefix = `l9live-${runStamp.replace(/[^a-z0-9]/g, "")}`;
  const workdir = mkdtempSync(join(workParent, `live-local-proof-${prefix}-`));
  const writePrivate = (path: string, data: string) => writeFileSync(path, data, { mode: 0o600 });
  const notes: string[] = [];
  const saveLog = (name: string, text: string) =>
    writePrivate(join(workdir, `${name}.scrubbed.log`), scrubber.scrub(text));
  const hostProxy = process.env.HTTPS_PROXY ?? process.env.https_proxy;
  const caFile = process.env.INFISICAL_BOOT_CA_FILE ?? process.env.NODE_EXTRA_CA_CERTS;
  const resources = new Resources(prefix);
  const revisions = {
    websiteBot: git(WEBSITE_REPO, "rev-parse", "--short=12", "HEAD"),
    seoBot: git(seoRepo, "rev-parse", "--short=12", "HEAD"),
    seoBotOriginMain: git(seoRepo, "rev-parse", "--short=12", "origin/main"),
  };
  const series: SeriesOutcome = { requested: args.runs, builds: [] };
  const outcomes: Array<{ build: BuildOutcome; evidenceDir?: string }> = [];
  let tornDown = false;
  teardown = async () => {
    if (tornDown) return;
    tornDown = true;
    const left = await resources.teardown();
    const clean = left.containers.length + left.networks.length + left.volumes.length === 0;
    notes.push(
      clean
        ? `teardown verified: nothing named \`${prefix}*\` remains`
        : `TEARDOWN LEFTOVERS: ${JSON.stringify(left)}`,
    );
    log(clean ? "teardown verified clean" : `teardown left resources: ${JSON.stringify(left)}`);
  };

  log(`work directory ${workdir}`);
  let harnessError: string | undefined;
  try {
    const seoSecrets = await readProject({
      clientId: identity.seo.CLIENT_ID,
      clientSecret: identity.seo.CLIENT_SECRET,
      projectId: identity.seo.PROJECT_ID,
      environment: ENVIRONMENT,
    });
    scrubber.addMap("seo-bot-runtime", seoSecrets);
    notes.push(
      `seo-bot-runtime supplies ${seoSecrets.size} names; website-bot-runtime supplies ${webSecrets?.size ?? 0} names (values never written)`,
    );

    const stack = new SeoBotStack({
      prefix,
      resources,
      workdir,
      seoRepo,
      ...(hostProxy ? { hostProxy } : {}),
      ...(caFile ? { caFile } : {}),
      bootstrap: {
        INFISICAL_CLIENT_ID: identity.seo.CLIENT_ID,
        INFISICAL_CLIENT_SECRET: identity.seo.CLIENT_SECRET,
        INFISICAL_PROJECT_ID: identity.seo.PROJECT_ID,
        INFISICAL_ENV: ENVIRONMENT,
      },
      saveLog,
      notes,
    });
    await stack.setupNetwork();
    log("building SEO-Bot image");
    const image = await stack.buildImage(git(seoRepo, "rev-parse", "HEAD"));
    notes.push(`SEO-Bot image built in ${Math.round(image.ms / 1000)} s`);
    await stack.startDataServices(seoSecrets);
    await stack.migrate();
    const boot = await stack.startServer();
    notes.push(
      `SEO-Bot healthy on /health ${Math.round(boot.bootMs / 1000)} s after start; one stack served every build in this series`,
    );
    log("SEO-Bot healthy");

    const env = childEnv(identity.website, hostProxy, caFile);
    for (let index = 0; index < args.runs; index++) {
      const slot = buildSlot(args, index);
      if (!(await stack.healthy())) {
        series.stoppedEarly = `SEO-Bot stopped reporting healthy before ${slot.buildId}`;
        break;
      }
      const buildDir = join(workdir, slot.buildId);
      const evidenceDir = join(buildDir, "evidence");
      const outputDir = join(buildDir, "site");
      mkdirSync(buildDir, { recursive: true, mode: 0o700 });
      const common = [
        `--spec=${args.spec}`,
        "--mode=local-proof",
        "--redesign",
        `--build-cap-usd=${args.capUsd}`,
        `--budget-usd=${args.capUsd}`,
        `--evidence-dir=${evidenceDir}`,
        `--output-dir=${outputDir}`,
      ];
      const passes: PassRecord[] = [];
      const runOne = async (kind: PassRecord["kind"], extra: string[]) => {
        log(`${slot.buildId}: ${kind} pass`);
        const startedAt = new Date().toISOString();
        const pass = await runPass([...common, ...extra], env, scrubber);
        saveLog(`${slot.buildId}-${kind}`, pass.output);
        passes.push({
          kind,
          startedAt,
          finishedAt: new Date().toISOString(),
          exitCode: pass.code,
          wallMs: pass.ms,
          failureLines:
            pass.code === 0
              ? []
              : pickLines(scrubber, pass.output.replace(ANSI, ""), FAILURE_PATTERNS, 25),
        });
        return pass.code === 0;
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
        revisions,
        passes,
        completed,
        economics,
        siteQuality: readSiteQuality(evidenceDir),
        judges: JUDGES.map((judge) => {
          const path = judgeReportPath(WEBSITE_REPO, clientId, slot.buildId, judge);
          return { judge, path: relative(WEBSITE_REPO, path), critique: readJudge(path) };
        }),
        notes: [...notes],
      };
      outcomes.push({ build, ...(slot.evidenceDir ? { evidenceDir: slot.evidenceDir } : {}) });
      series.builds.push({ buildId: slot.buildId, completed, resumed });
      log(
        `${slot.buildId}: ${completed ? "completed" : "failed"}${resumed ? " (resumed once)" : ""}`,
      );
      if (!completed) {
        if (index < args.runs - 1)
          series.stoppedEarly = `${slot.buildId} failed${resumed ? " after its one resume" : ""}; no further build was started`;
        break;
      }
    }
  } catch (error) {
    harnessError = scrubber.scrub(error instanceof Error ? error.message : String(error));
    series.stoppedEarly = `harness error: ${harnessError}`;
    log(`harness error: ${harnessError}`);
  } finally {
    await teardown?.();
  }

  // Records are written after teardown, so each carries the series' acceptance statement.
  for (const { build, evidenceDir } of outcomes) {
    build.notes = [...notes];
    const markdown = renderOutcome(build, series);
    writeScrubbed(join(workdir, `${build.buildId}.outcome.md`), markdown, scrubber);
    if (evidenceDir) {
      writeScrubbed(join(resolve(WEBSITE_REPO, evidenceDir), "outcome.md"), markdown, scrubber);
      log(`evidence written to ${evidenceDir}/outcome.md`);
    }
  }
  writePrivate(
    join(workdir, "series.scrubbed.json"),
    scrubber.scrub(JSON.stringify({ series, harnessError, notes }, null, 2)),
  );
  const met =
    series.builds.length === args.runs &&
    series.builds.every((build) => build.completed && !build.resumed);
  log(
    met
      ? `acceptance target MET: ${args.runs} consecutive completed build(s), no resume`
      : "acceptance target NOT MET (see the records)",
  );
  return harnessError ? 1 : met ? 0 : 1;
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
