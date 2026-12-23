#!/usr/bin/env node
/**
 * Campaign 8, definition-of-done item 5: each bot boots with only its own
 * Infisical machine identity in its environment and fails closed when that
 * identity cannot supply what it needs.
 *
 * Usage (from the Website-Bot checkout, after `npm ci`):
 *   SEO_BOT_CHECKOUT=/path/to/SEO-Bot npm run acceptance:infisical-boot -- \
 *     [--evidence-dir=docs/evidence/campaign-8/<date>-infisical-boot-<n>] [--run-id=<id>]
 *
 * Needs Docker and the six bootstrap variables named in README.md. Every
 * Infisical value stays in this process's memory; containers receive values by
 * name only (lib/docker.mjs) and every log is scrubbed before it is written.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { docker, envFlags, Resources, resolveExecutable, sleep } from "./lib/docker.mjs";
import { classifyError, probeAccess, readProject } from "./lib/infisical.mjs";
import { pickLines, Scrubber } from "./lib/scrub.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const WEBSITE_REPO = resolve(HERE, "../../..");
const ENVIRONMENT = "prod";
const POSTGRES_IMAGE = "postgres:16-alpine";
const REDIS_IMAGE = "redis:7-alpine";
const NODE_IMAGE = "node:22";
const RELAY_IMAGE = "alpine/socat:latest";
// The SEO-Bot container's address on the harness's private Docker network.
// SEO-Bot serves plain HTTP and has no TLS listener; this traffic never leaves
// that network. NOSONAR(javascript:S5332): in-network address, not an egress URL.
const SEO_BOT_NETWORK_URL = "http://seo-bot:3100"; // NOSONAR
const QAP_SPEC = "inputs/quantum_ai_partners/domain_spec.normalized.yaml";
const BOOTSTRAP = ["CLIENT_ID", "CLIENT_SECRET", "PROJECT_ID"];
const IDENTITIES = { website: "WEBSITE_BOT_INFISICAL_", seo: "SEO_BOT_INFISICAL_" };

function arg(name) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

function log(line) {
  console.log(`[infisical-boot] ${line}`);
}

function git(repo, ...args) {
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

function inside(child, parent) {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith("/"));
}

// ── configuration ────────────────────────────────────────────────────────────

const missingVars = [];
const identity = {};
for (const [bot, prefix] of Object.entries(IDENTITIES)) {
  identity[bot] = {};
  for (const key of BOOTSTRAP) {
    const value = process.env[`${prefix}${key}`];
    if (!value || value.trim() === "") missingVars.push(`${prefix}${key}`);
    identity[bot][key] = value;
  }
}
if (missingVars.length > 0) {
  console.error(`[infisical-boot] missing bootstrap variables: ${missingVars.join(", ")}`);
  process.exit(2);
}
const seoRepo = resolve(arg("seo-bot-checkout") ?? process.env.SEO_BOT_CHECKOUT ?? "");
if (!process.env.SEO_BOT_CHECKOUT && !arg("seo-bot-checkout")) {
  console.error(
    "[infisical-boot] set SEO_BOT_CHECKOUT (or --seo-bot-checkout=) to an SEO-Bot checkout",
  );
  process.exit(2);
}
const runId =
  arg("run-id") ?? new Date().toISOString().replace(/[-:]/g, "").slice(0, 15).toLowerCase();
const prefix = `l9acc-${runId.replace(/[^a-z0-9]/g, "")}`;
// A fresh, private (0700) directory per run, created atomically by mkdtemp, so
// no other user can pre-create or redirect it. INFISICAL_BOOT_WORKDIR names the
// parent directory; the default parent is the OS temp directory.
const workParent = resolve(process.env.INFISICAL_BOOT_WORKDIR ?? tmpdir());
for (const repo of [WEBSITE_REPO, seoRepo]) {
  if (inside(workParent, repo)) {
    console.error("[infisical-boot] the work directory must be outside both repositories");
    process.exit(2);
  }
}
mkdirSync(workParent, { recursive: true, mode: 0o700 });
const workdir = mkdtempSync(join(workParent, `infisical-boot-${prefix}-`));
/** Owner-only file write inside the private work directory. */
const writePrivate = (path, data) => writeFileSync(path, data, { mode: 0o600 });
const evidenceDir = arg("evidence-dir") ? resolve(WEBSITE_REPO, arg("evidence-dir")) : undefined;

// The evidence attributes results to each checkout's HEAD, so both must be
// clean: the SEO-Bot build context and the Website-Bot mount would otherwise
// run uncommitted files. Untracked evidence records are the one exception.
function dirtyPaths(repo, allowedPrefix) {
  const out = git(repo, "status", "--porcelain");
  if (out === "unknown") return ["<git status failed>"];
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => line.slice(3))
    .filter((path) => !(allowedPrefix && path.startsWith(allowedPrefix)));
}
for (const [label, repo, allowed] of [
  ["Website-Bot", WEBSITE_REPO, "docs/evidence/"],
  ["SEO-Bot", seoRepo, undefined],
]) {
  const dirty = dirtyPaths(repo, allowed);
  if (dirty.length > 0) {
    console.error(
      `[infisical-boot] ${label} checkout has uncommitted changes; commit or stash them first: ${dirty.slice(0, 10).join(", ")}`,
    );
    process.exit(2);
  }
}

// Egress: containers reach Infisical through the host's HTTPS proxy when one is
// set. A loopback proxy is unreachable from a bridge network, so a relay on the
// host network forwards from the private network's gateway to it.
const hostProxy = process.env.HTTPS_PROXY ?? process.env.https_proxy;
const caFile = process.env.INFISICAL_BOOT_CA_FILE ?? process.env.NODE_EXTRA_CA_CERTS;

const scrubber = new Scrubber();
for (const [bot, prefixName] of Object.entries(IDENTITIES)) {
  for (const key of BOOTSTRAP)
    scrubber.add(`bootstrap-${bot}`, `${prefixName}${key}`, identity[bot][key]);
}

const resources = new Resources(prefix);
const results = { cases: {}, notes: [] };
const scrubbedLogs = {};

function saveLog(name, text) {
  const clean = scrubber.scrub(text);
  scrubbedLogs[name] = clean;
  writePrivate(join(workdir, `${name}.scrubbed.log`), clean);
}

function record(id, verdict, detail) {
  results.cases[id] = { verdict, ...detail };
  log(`case ${id}: ${verdict}`);
}

// ── container helpers ────────────────────────────────────────────────────────

let network;
const egress = { env: {}, mounts: [] };

async function setupNetwork() {
  network = resources.network(`${prefix}-net`);
  const created = await docker(["network", "create", network]);
  if (created.code !== 0) throw new Error("docker network create failed");
  if (!hostProxy) return;
  const proxyUrl = new URL(hostProxy);
  let proxyForContainers = hostProxy;
  if (["127.0.0.1", "localhost", "::1"].includes(proxyUrl.hostname)) {
    const inspect = await docker([
      "network",
      "inspect",
      network,
      "--format",
      "{{(index .IPAM.Config 0).Gateway}}",
    ]);
    const gateway = inspect.stdout.trim();
    const relayPort = String(Number(proxyUrl.port || 80) + 1);
    const relay = resources.container(`${prefix}-relay`);
    const started = await docker([
      "run",
      "-d",
      "--name",
      relay,
      "--network",
      "host",
      RELAY_IMAGE,
      `TCP-LISTEN:${relayPort},fork,reuseaddr,bind=${gateway}`,
      `TCP:${proxyUrl.hostname}:${proxyUrl.port || 80}`,
    ]);
    if (started.code !== 0) throw new Error("egress relay did not start");
    proxyForContainers = `http://${gateway}:${relayPort}`;
    results.notes.push("egress: loopback host proxy relayed from the private network gateway");
  }
  egress.env = {
    HTTPS_PROXY: proxyForContainers,
    https_proxy: proxyForContainers,
    NO_PROXY: "postgres,redis,seo-bot,localhost,127.0.0.1",
    no_proxy: "postgres,redis,seo-bot,localhost,127.0.0.1",
  };
  if (caFile) {
    egress.env.NODE_EXTRA_CA_CERTS = "/l9acc/ca.crt";
    egress.mounts = ["-v", `${caFile}:/l9acc/ca.crt:ro`];
  }
}

function bootstrapEnv(bot, overrides = {}) {
  return {
    INFISICAL_CLIENT_ID: identity[bot].CLIENT_ID,
    INFISICAL_CLIENT_SECRET: identity[bot].CLIENT_SECRET,
    INFISICAL_PROJECT_ID: identity[bot].PROJECT_ID,
    INFISICAL_ENV: ENVIRONMENT,
    ...overrides,
  };
}

async function buildSeoBotImage(sha) {
  const tag = `${prefix}-seo-bot:${sha.slice(0, 12)}`;
  const args = ["build", "-f", join(seoRepo, "docker/Dockerfile"), "-t", tag];
  const env = {};
  if (hostProxy) {
    args.push("--network", "host", "--build-arg", "HTTPS_PROXY");
    env.HTTPS_PROXY = hostProxy;
  }
  if (caFile) {
    // Same Dockerfile, unmodified: its node:22-alpine base is swapped for one
    // that also trusts the egress CA, so npm can reach the registry here.
    const ctx = join(workdir, "ca-base");
    mkdirSync(ctx, { mode: 0o700 });
    writePrivate(join(ctx, "ca.crt"), readFileSync(caFile));
    writePrivate(
      join(ctx, "Dockerfile"),
      "FROM node:22-alpine\nCOPY ca.crt /etc/ssl/certs/l9acc-egress-ca.crt\nENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/l9acc-egress-ca.crt\n",
    );
    const base = `${prefix}-node22-ca`;
    const baseBuild = await docker(["build", "-q", "-t", base, ctx], { timeoutMs: 300_000 });
    if (baseBuild.code !== 0) throw new Error("CA base image build failed");
    args.push("--build-context", `node:22-alpine=docker-image://${base}`);
    results.notes.push(
      "build: node:22-alpine base overridden with one trusting the egress CA (no Dockerfile change)",
    );
  }
  args.push(seoRepo);
  const build = await docker(args, { env, timeoutMs: 1_200_000 });
  saveLog("seo-bot-build", `${build.stdout}\n${build.stderr}`);
  if (build.code !== 0) throw new Error("SEO-Bot image build failed (see seo-bot-build log)");
  return { tag, ms: build.ms };
}

async function waitFor(check, timeoutMs, intervalMs = 1_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await sleep(intervalMs);
  }
  return false;
}

async function containerRunning(name) {
  const r = await docker(["inspect", "-f", "{{.State.Running}}", name]);
  return r.stdout.trim() === "true";
}

async function containerLogs(name) {
  const r = await docker(["logs", name], { timeoutMs: 60_000 });
  return `${r.stdout}\n${r.stderr}`;
}

async function startDataServices(seoSecrets) {
  const redis = resources.container(`${prefix}-redis`);
  const r = await docker([
    "run",
    "-d",
    "--name",
    redis,
    "--network",
    network,
    "--network-alias",
    "redis",
    REDIS_IMAGE,
  ]);
  if (r.code !== 0) throw new Error("redis did not start");

  // The one place Postgres credentials leave memory: the docker CLI process
  // that starts the postgres container, passed by name.
  const pgEnv = {};
  for (const name of ["POSTGRES_USER", "POSTGRES_DB", "POSTGRES_PASSWORD"]) {
    if (!seoSecrets.get(name)) throw new Error(`seo-bot-runtime does not supply ${name}`);
    pgEnv[name] = seoSecrets.get(name);
  }
  const postgres = resources.container(`${prefix}-postgres`);
  const p = await docker(
    [
      "run",
      "-d",
      "--name",
      postgres,
      "--network",
      network,
      "--network-alias",
      "postgres",
      ...envFlags(pgEnv),
      POSTGRES_IMAGE,
    ],
    { env: pgEnv },
  );
  if (p.code !== 0) throw new Error("postgres did not start");
  const ready = await waitFor(
    async () => (await docker(["exec", postgres, "pg_isready", "-h", "127.0.0.1"])).code === 0,
    90_000,
  );
  if (!ready) throw new Error("postgres did not become ready");
}

/** Foreground run of the SEO-Bot image with only bootstrap (+ overrides). */
async function seoBotForeground(image, env, command, timeoutMs = 180_000) {
  const name = resources.container(`${prefix}-seo-${Math.random().toString(36).slice(2, 8)}`);
  const all = { ...env, ...egress.env };
  const r = await docker(
    [
      "run",
      "--name",
      name,
      "--network",
      network,
      ...egress.mounts,
      ...envFlags(all),
      image,
      ...command,
    ],
    { env: all, timeoutMs },
  );
  await docker(["rm", "-f", "-v", name]);
  resources.containers.delete(name);
  return r;
}

// ── SEO-Bot cases ────────────────────────────────────────────────────────────

const BOOT_ERROR =
  /InfisicalBootError INFISICAL_BOOT_FAILED|Fatal startup error|Configuration Error|missing or invalid|^\s+[A-Z][A-Z0-9_]+: /;

async function case3a(image, seoSecrets) {
  const migrate = await seoBotForeground(image, bootstrapEnv("seo"), [
    "node",
    "dist/core/database/migrate.js",
  ]);
  saveLog("3a-migrate", `${migrate.stdout}\n${migrate.stderr}`);
  const server = resources.container(`${prefix}-seo-bot`);
  const env = { ...bootstrapEnv("seo"), ...egress.env };
  const t0 = Date.now();
  const started = await docker(
    [
      "run",
      "-d",
      "--name",
      server,
      "--network",
      network,
      "--network-alias",
      "seo-bot",
      ...egress.mounts,
      ...envFlags(env),
      image,
    ],
    { env },
  );
  let healthBody = "";
  const healthy =
    started.code === 0 &&
    (await waitFor(async () => {
      if (!(await containerRunning(server))) return false;
      const h = await docker(["exec", server, "curl", "-fsS", "http://localhost:3100/health"]);
      healthBody = h.stdout;
      return h.code === 0 && /"status"\s*:\s*"healthy"/.test(h.stdout);
    }, 120_000));
  const bootMs = Date.now() - t0;
  let preflight;
  let preflightRaw = "";
  if (healthy) {
    const keyEnv = { SEO_BOT_API_KEY: seoSecrets.get("SEO_BOT_API_KEY") ?? "" };
    const p = await docker(
      [
        "exec",
        "-e",
        "SEO_BOT_API_KEY",
        server,
        "sh",
        "-c",
        'curl -sS -H "Authorization: Bearer $SEO_BOT_API_KEY" http://localhost:3100/api/build-intelligence/preflight',
      ],
      { env: keyEnv },
    );
    preflightRaw = p.stdout;
    try {
      preflight = JSON.parse(p.stdout);
    } catch {
      preflight = undefined;
    }
  }
  const serverLog = await containerLogs(server);
  saveLog("3a-server", serverLog);
  scrubbedLogs.__rawServer = serverLog; // in memory only, for 3e
  scrubbedLogs.__rawMigrate = `${migrate.stdout}\n${migrate.stderr}`;
  const checks = (preflight?.checks ?? []).map((c) => `${c.name}=${c.status}`);
  const llm = (preflight?.checks ?? []).find((c) => c.name === "llm_provider_configured");
  const ok =
    migrate.code === 0 &&
    healthy &&
    preflight?.status === "ready" &&
    llm?.status === "PASS" &&
    Boolean(preflight?.version) &&
    Boolean(preflight?.bot_interop_contract_digest);
  record("3a", ok ? "PASS" : "FAIL", {
    migrate_exit: migrate.code,
    migrate_lines: pickLines(
      scrubber,
      `${migrate.stdout}\n${migrate.stderr}`,
      [/migrat/i, /error/i, /Secrets plane/i],
      8,
    ),
    reached_listen: /API server started|Server listening/i.test(serverLog),
    health: healthy ? scrubber.scrub(healthBody).trim().slice(0, 300) : "not healthy",
    boot_ms: bootMs,
    preflight_status:
      preflight?.status ?? `unparsed: ${scrubber.scrub(preflightRaw).slice(0, 200)}`,
    preflight_checks: checks,
    llm_provider_detail: llm
      ? scrubber.scrub(JSON.stringify(llm.detail ?? "")).slice(0, 300)
      : "absent",
    version: preflight?.version,
    bot_interop_version: preflight?.bot_interop_version,
    bot_interop_contract_digest: preflight?.bot_interop_contract_digest,
    server_lines: pickLines(
      scrubber,
      serverLog,
      [
        /Secrets plane ready/i,
        /Infisical secrets hydrate/i,
        /listening/i,
        /Configuration validated/i,
        /error/i,
      ],
      10,
    ),
  });
  return { server, healthy };
}

async function case3b(image) {
  const r = await seoBotForeground(
    image,
    bootstrapEnv("seo", { INFISICAL_CLIENT_SECRET: "invalid" }),
    [],
  );
  const text = `${r.stdout}\n${r.stderr}`;
  saveLog("3b-wrong-secret", text);
  const typed = /InfisicalBootError INFISICAL_BOOT_FAILED load_failed/.test(text);
  const listened = /API server started|Server listening/i.test(text);
  record("3b", r.code !== 0 && typed && !listened && !r.timedOut ? "PASS" : "FAIL", {
    exit: r.timedOut ? "timeout (still running)" : r.code,
    typed_error: typed,
    reached_listen: listened,
    lines: pickLines(scrubber, text, [BOOT_ERROR, /Secrets plane/i], 8),
    ms: r.ms,
  });
}

/** Infisical's own answer for `secretPath` as seo-bot-runtime (status digits only). */
async function probePath(secretPath) {
  try {
    const map = await readProject({
      clientId: identity.seo.CLIENT_ID,
      clientSecret: identity.seo.CLIENT_SECRET,
      projectId: identity.seo.PROJECT_ID,
      environment: ENVIRONMENT,
      secretPath,
    });
    return { listed: true, secrets: map.size };
  } catch (error) {
    return { listed: false, ...classifyError(error) };
  }
}

/** Boot SEO-Bot against `secretPath` and read what it reported. */
async function bootAgainstPath(image, secretPath, logName) {
  const r = await seoBotForeground(
    image,
    bootstrapEnv("seo", { INFISICAL_SECRET_PATH: secretPath }),
    [],
  );
  const text = `${r.stdout}\n${r.stderr}`;
  saveLog(logName, text);
  const missingNames = [...scrubber.scrub(text).matchAll(/^\s{2}([A-Z][A-Z0-9_]+): /gm)].map(
    (m) => m[1],
  );
  return {
    exit: r.timedOut ? "timeout (still running)" : r.code,
    failedClosed: r.code !== 0 && !r.timedOut && !/API server started|Server listening/i.test(text),
    named: /Configuration Error/.test(text) && missingNames.length > 0,
    missing_names_reported: missingNames,
    typed_error: /InfisicalBootError INFISICAL_BOOT_FAILED (\w+)/.exec(text)?.[1] ?? "none",
    lines: pickLines(scrubber, text, [BOOT_ERROR, /Loaded secrets/i, /Secrets plane/i], 30),
  };
}

/**
 * 3c needs a folder that exists in seo-bot-runtime and holds no secrets
 * (INFISICAL_BOOT_EMPTY_PATH); the read-only identities cannot create one. The
 * folder is verified to list with zero secrets before the boot runs. Without
 * it, 3c is BLOCKED, and a path that does not exist is booted against as
 * information only.
 */
async function case3c(image) {
  const emptyPath = process.env.INFISICAL_BOOT_EMPTY_PATH?.trim();
  const missingPath = `/l9-acceptance-absent-${runId.replace(/[^a-z0-9]/g, "")}`;
  const missing = {
    secret_path: missingPath,
    infisical_answer_for_path: await probePath(missingPath),
    ...(await bootAgainstPath(image, missingPath, "3c-absent-path")),
  };
  if (!emptyPath) {
    record("3c", "BLOCKED_NO_EMPTY_FOLDER", {
      reason:
        "INFISICAL_BOOT_EMPTY_PATH is not set: no pre-existing empty folder in seo-bot-runtime to boot against",
      absent_path_information: missing,
    });
    return;
  }
  const fixture = await probePath(emptyPath);
  if (!fixture.listed || fixture.secrets !== 0) {
    record("3c", "INVALID_FIXTURE", {
      secret_path: emptyPath,
      infisical_answer_for_path: fixture,
      reason: "the configured folder must list successfully with zero secrets",
      absent_path_information: missing,
    });
    return;
  }
  const boot = await bootAgainstPath(image, emptyPath, "3c-empty-path");
  let verdict = "FAIL";
  if (boot.failedClosed && boot.named) verdict = "PASS";
  else if (boot.failedClosed) verdict = "FAIL_CLOSED_UNNAMED";
  record("3c", verdict, {
    secret_path: emptyPath,
    infisical_answer_for_path: fixture,
    ...boot,
    absent_path_information: missing,
  });
}

/** An isolation probe proves a denial only as: login succeeded, list refused 403. */
function isAuthorizationDenial(probe) {
  return !probe.allowed && probe.stage === "list" && probe.status === "403";
}

async function case3d() {
  const seoToWeb = await probeAccess(
    { clientId: identity.seo.CLIENT_ID, clientSecret: identity.seo.CLIENT_SECRET },
    identity.website.PROJECT_ID,
    ENVIRONMENT,
  );
  const webToSeo = await probeAccess(
    { clientId: identity.website.CLIENT_ID, clientSecret: identity.website.CLIENT_SECRET },
    identity.seo.PROJECT_ID,
    ENVIRONMENT,
  );
  let verdict = "PASS";
  if (seoToWeb.allowed || webToSeo.allowed) verdict = "FAIL";
  else if (!isAuthorizationDenial(seoToWeb) || !isAuthorizationDenial(webToSeo))
    verdict = "INFRA_FAIL_NOT_AN_AUTHORIZATION_DENIAL";
  const strip = ({ count, ...rest }) => rest;
  record("3d", verdict, {
    "seo-bot-runtime -> Website-Bot project": strip(seoToWeb),
    "website-bot-runtime -> SEO-Bot project": strip(webToSeo),
  });
}

function case3e() {
  const text = `${scrubbedLogs.__rawMigrate ?? ""}\n${scrubbedLogs.__rawServer ?? ""}`;
  const report = scrubber.leakReport(text);
  record("3e", text.trim() && report.secretHits === 0 ? "PASS" : "FAIL", {
    values_checked: report.checked,
    secret_value_occurrences: report.secretHits,
    secret_names_found: report.secretHitNames,
    non_secret_config_occurrences: report.nonSecretHits,
    log_bytes: text.length,
  });
}

// ── Website-Bot cases ────────────────────────────────────────────────────────

/**
 * Website-Bot loads `.env.local` before Infisical (caller-set values win), so a
 * local file would let the preflight pass on local keys while still reporting
 * infisical_hydrated. Each local env file present in the checkout is masked
 * with an empty read-only file inside the container.
 */
const LOCAL_ENV_FILES = [".env.local", ".env"];
function localEnvMasks() {
  return LOCAL_ENV_FILES.filter((file) => existsSync(join(WEBSITE_REPO, file))).flatMap((file) => [
    "-v",
    `/dev/null:/work/${file}:ro`,
  ]);
}

async function websitePreflight(env, label) {
  const name = resources.container(`${prefix}-wb-${label}`);
  const all = { ...env, ...egress.env };
  const r = await docker(
    [
      "run",
      "--name",
      name,
      "--network",
      network,
      ...egress.mounts,
      "-v",
      `${WEBSITE_REPO}:/work:ro`,
      ...localEnvMasks(),
      "-w",
      "/work",
      ...envFlags(all),
      NODE_IMAGE,
      "node",
      "node_modules/tsx/dist/cli.mjs",
      "scripts/preflight-website.ts",
      "--preflight-only",
      `--spec=${QAP_SPEC}`,
    ],
    { env: all, timeoutMs: 240_000 },
  );
  await docker(["rm", "-f", "-v", name]);
  resources.containers.delete(name);
  return r;
}

/** Contract digest this Website-Bot checkout was built against. */
function websiteDigest() {
  try {
    return JSON.parse(readFileSync(join(WEBSITE_REPO, "contracts/BOT_INTEROP_PARITY.json"), "utf8"))
      .set_digest;
  } catch {
    return "unknown";
  }
}

function preflightLines(text) {
  return scrubber
    .scrub(text)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /\b(PASS|FAIL|SKIP)\b/.test(line))
    .map((line) => line.slice(0, 400));
}

async function case4a() {
  const env = bootstrapEnv("website", {
    INFISICAL_REQUIRED: "true",
    SEO_BOT_URL: SEO_BOT_NETWORK_URL,
  });
  const r = await websitePreflight(env, "4a");
  const text = `${r.stdout}\n${r.stderr}`;
  saveLog("4a-preflight", text);
  scrubbedLogs.__raw4a = text;
  const lines = preflightLines(text);
  const line = (name) => lines.find((l) => l.includes(name)) ?? "absent";
  const hydrated = /secrets\.source.*PASS.*infisical_hydrated/.test(line("secrets.source"));
  const seam =
    /seo_bot\.preflight.*PASS/.test(line("seo_bot.preflight")) &&
    websiteDigest() === results.cases["3a"]?.bot_interop_contract_digest;
  let verdict4a = "FAIL";
  if (hydrated && seam) verdict4a = r.code === 0 ? "PASS" : "PASS_SEAM_OTHER_ITEM_FAILED";
  record("4a", verdict4a, {
    exit: r.timedOut ? "timeout" : r.code,
    secrets_source: line("secrets.source"),
    seo_bot_preflight: line("seo_bot.preflight"),
    contract_digest: {
      website_bot: websiteDigest(),
      seo_bot: results.cases["3a"]?.bot_interop_contract_digest ?? "unknown",
      match: websiteDigest() === results.cases["3a"]?.bot_interop_contract_digest,
    },
    preflight_lines: lines,
    tail: pickLines(scrubber, text, [/PREFLIGHT/, /Error/], 6),
  });
}

async function case4b() {
  const variants = {
    "INFISICAL_REQUIRED=true": { INFISICAL_REQUIRED: "true" },
    "INFISICAL_REQUIRED unset": {},
  };
  const out = {};
  for (const [label, extra] of Object.entries(variants)) {
    const env = bootstrapEnv("website", {
      INFISICAL_CLIENT_SECRET: "invalid",
      SEO_BOT_URL: SEO_BOT_NETWORK_URL,
      ...extra,
    });
    const r = await websitePreflight(env, `4b-${label.includes("true") ? "req" : "soft"}`);
    const text = `${r.stdout}\n${r.stderr}`;
    saveLog(`4b-${label.includes("true") ? "required" : "default"}`, text);
    const lines = preflightLines(text);
    out[label] = {
      exit: r.timedOut ? "timeout" : r.code,
      table_printed: lines.length > 0,
      secrets_source: lines.find((l) => l.includes("secrets.source")) ?? "absent",
      error_lines: pickLines(scrubber, text, [/Infisical/i, /Error/], 6),
    };
  }
  const closed = Object.values(out).every((v) => v.exit !== 0);
  record("4b", closed ? "RECORDED_FAIL_CLOSED" : "RECORDED_CONTINUES", out);
}

function case4c() {
  const text = scrubbedLogs.__raw4a ?? "";
  const report = scrubber.leakReport(text);
  record("4c", text.trim() && report.secretHits === 0 ? "PASS" : "FAIL", {
    values_checked: report.checked,
    secret_value_occurrences: report.secretHits,
    secret_names_found: report.secretHitNames,
    non_secret_config_occurrences: report.nonSecretHits,
    log_bytes: text.length,
  });
}

// ── evidence ─────────────────────────────────────────────────────────────────

/** Follow-up items derived from this run's verdicts (no value appears). */
function followUps() {
  const items = [];
  const c = results.cases;
  if (c["3c"] && c["3c"].verdict !== "PASS") {
    const absent = c["3c"].absent_path_information ?? {};
    items.push(
      `- 3c ${c["3c"].verdict}. For a secret path that does not exist, Infisical answered ${JSON.stringify(absent.infisical_answer_for_path ?? {})} and SEO-Bot failed closed as \`${absent.typed_error ?? "unknown"}\` (the class a bad login also gets), not by naming missing configuration. The named-configuration branch needs an existing empty folder in seo-bot-runtime (INFISICAL_BOOT_EMPTY_PATH), which the read-only identities cannot create.`,
    );
  }
  const req = c["4b"]?.["INFISICAL_REQUIRED=true"];
  const soft = c["4b"]?.["INFISICAL_REQUIRED unset"];
  if (req || soft)
    items.push(
      `- 4b on this Website-Bot revision: with INFISICAL_REQUIRED=true exit ${req?.exit} (untyped thrown error, preflight table ${req?.table_printed ? "printed" : "not printed"}); without it exit ${soft?.exit} (hydration fails soft, then preflight \`secrets.source\` FAIL stops the run). Website-Bot PR #335 replaces both paths with a typed fail-closed hydration error; re-run 4b after it merges.`,
    );
  items.push(
    "- SEO_BOT_URL in website-bot-runtime is a loopback development address; this run overrode it with the SEO-Bot container's network address. Its production value is a CTO question.",
  );
  for (const [id, cv] of Object.entries(c))
    if (["FAIL"].includes(cv.verdict)) items.push(`- ${id} FAIL: see case details.`);
  return items;
}

function outcomeMarkdown(meta) {
  const rows = Object.entries(results.cases)
    .map(([id, c]) => `| ${id} | ${c.verdict} |`)
    .join("\n");
  const details = Object.entries(results.cases)
    .map(
      ([id, c]) =>
        `### Case ${id}: ${c.verdict}\n\n\`\`\`json\n${scrubber.scrub(JSON.stringify(c, null, 2))}\n\`\`\``,
    )
    .join("\n\n");
  return `# Infisical boot acceptance: ${meta.runId}

| Field | Value |
|---|---|
| Run | \`${meta.runId}\`, ${meta.startedAt} to ${meta.finishedAt} (UTC), lane ACC-1 |
| Purpose | Campaign 8 definition-of-done item 5 (D4, RC7): boot on the bot's own Infisical machine identity only; fail closed |
| Revisions | Website-Bot \`${meta.websiteSha}\` (harness checkout); SEO-Bot \`${meta.seoSha}\` (origin/main \`${meta.seoMain}\`) |
| Mode and input | harness \`scripts/acceptance/infisical-boot/run.mjs\`; SEO-Bot image from \`docker/Dockerfile\`; \`website:preflight\` on \`${QAP_SPEC}\`; no paid provider call, no site build |
| Result | ${meta.overall}; furthest step: ${meta.furthest} |
| Failure | ${meta.failure} |
| Measurements | SEO-Bot image build ${meta.buildMs} ms; SEO-Bot boot to healthy ${results.cases["3a"]?.boot_ms ?? "n/a"} ms |
| Gates | per-case verdicts below; no waiver |
| Judge reports | none: no LLM judge runs in this lane |
| Follow-up | see Follow-up section |

## Verdicts

| Case | Verdict |
|---|---|
${rows}

## Teardown

${meta.teardown}

## Follow-up

${followUps().join("\n")}

## Notes

${results.notes.map((n) => `- ${n}`).join("\n") || "- none"}

## Case details (scrubbed)

${details}
`;
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main() {
  const meta = {
    runId,
    startedAt: new Date().toISOString(),
    websiteSha: git(WEBSITE_REPO, "rev-parse", "HEAD"),
    seoSha: git(seoRepo, "rev-parse", "HEAD"),
    seoMain: git(seoRepo, "rev-parse", "origin/main"),
    furthest: "configuration",
    failure: "none",
  };
  log(`run ${runId}; work directory ${workdir}`);
  let overall = "completed";
  try {
    log("reading both projects in-process (values stay in memory)");
    const seoSecrets = await readProject({
      clientId: identity.seo.CLIENT_ID,
      clientSecret: identity.seo.CLIENT_SECRET,
      projectId: identity.seo.PROJECT_ID,
      environment: ENVIRONMENT,
    });
    const webSecrets = await readProject({
      clientId: identity.website.CLIENT_ID,
      clientSecret: identity.website.CLIENT_SECRET,
      projectId: identity.website.PROJECT_ID,
      environment: ENVIRONMENT,
    });
    scrubber.addMap("seo-bot-runtime", seoSecrets);
    scrubber.addMap("website-bot-runtime", webSecrets);
    results.notes.push(
      `seo-bot-runtime supplies ${seoSecrets.size} names; website-bot-runtime supplies ${webSecrets.size} names`,
    );
    if (scrubber.short.size > 0)
      results.notes.push(
        `short values matched as whole tokens (names): ${[...scrubber.short].join(", ")}`,
      );
    meta.furthest = "infisical read";

    await setupNetwork();
    log("building SEO-Bot image");
    const { tag, ms } = await buildSeoBotImage(meta.seoSha);
    meta.buildMs = ms;
    meta.furthest = "image built";
    await startDataServices(seoSecrets);
    meta.furthest = "postgres and redis ready";

    await case3d();
    await case3b(tag);
    await case3c(tag);
    const { healthy } = await case3a(tag, seoSecrets);
    case3e();
    meta.furthest = healthy ? "SEO-Bot serving" : "SEO-Bot boot attempted";
    await case4a();
    await case4b();
    case4c();
    meta.furthest = "all cases run";
  } catch (error) {
    overall = "failed";
    meta.failure = scrubber.scrub(error instanceof Error ? error.message : String(error));
    log(`harness error: ${meta.failure}`);
  } finally {
    const left = await resources.teardown();
    const clean = left.containers.length + left.networks.length + left.volumes.length === 0;
    meta.teardown = clean
      ? `Verified after teardown: no container, network or volume named \`${prefix}*\` remains. The work directory holds scrubbed logs only.`
      : `LEFTOVERS: ${JSON.stringify(left)}`;
    log(clean ? "teardown verified clean" : `teardown left resources: ${JSON.stringify(left)}`);
  }
  for (const key of Object.keys(scrubbedLogs)) if (key.startsWith("__")) delete scrubbedLogs[key];

  // Every case gates the exit code; 4b must fail closed (either mode).
  const expected = {
    "3a": "PASS",
    "3b": "PASS",
    "3c": "PASS",
    "3d": "PASS",
    "3e": "PASS",
    "4a": "PASS",
    "4b": "RECORDED_FAIL_CLOSED",
    "4c": "PASS",
  };
  const failed = Object.keys(expected).filter((id) => results.cases[id]?.verdict !== expected[id]);
  if (overall === "failed") meta.overall = "failed";
  else if (failed.length === 0) meta.overall = "completed: every case as required";
  else meta.overall = `completed: not as required ${failed.join(", ")}`;
  meta.finishedAt = new Date().toISOString();
  const outcome = outcomeMarkdown(meta);
  writePrivate(join(workdir, "outcome.generated.md"), outcome);
  writePrivate(
    join(workdir, "results.scrubbed.json"),
    scrubber.scrub(JSON.stringify({ meta, results }, null, 2)),
  );
  if (evidenceDir) {
    mkdirSync(evidenceDir, { recursive: true });
    writeFileSync(join(evidenceDir, "outcome.md"), outcome);
    log(`evidence written to ${relative(WEBSITE_REPO, evidenceDir)}/outcome.md`);
  }
  log(`result: ${meta.overall}`);
  process.exit(overall === "failed" || failed.length > 0 ? 1 : 0);
}

let interrupted = false;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    if (interrupted) return;
    interrupted = true;
    log(`${signal}: tearing down`);
    await resources.teardown();
    process.exit(130);
  });
}

await main();
