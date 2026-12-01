/**
 * The SEO-Bot stack the live harnesses boot, as a reusable module: a private
 * Docker network (with a relay for a loopback HTTPS proxy), SEO-Bot's image
 * built from a checkout's docker/Dockerfile, redis and postgres under the
 * aliases `redis` and `postgres`, migrations, and the server started with only
 * its Infisical bootstrap plus egress variables.
 *
 * The same technique as run.mjs (setupNetwork, buildSeoBotImage,
 * startDataServices, case 3a's server start), parameterised so another
 * harness can import it. run.mjs keeps its own copy unchanged.
 *
 * Secret handling is the lib/docker.mjs contract: values only by name
 * (`-e NAME`), never on argv or in a file; output captured in memory and
 * scrubbed by the caller before it is written.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { docker, envFlags, sleep } from "./docker.mjs";

export const POSTGRES_IMAGE = "postgres:16-alpine";
export const REDIS_IMAGE = "redis:7-alpine";
export const RELAY_IMAGE = "alpine/socat:latest";
export const SEO_BOT_PORT = 3100;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

/** Whether the Docker daemon answers; returns a one-line reason when it does not. */
export async function dockerDaemonStatus() {
  const info = await docker(["info", "--format", "{{.ServerVersion}}"], { timeoutMs: 20_000 });
  if (info.code === 0 && info.stdout.trim()) return { ok: true, version: info.stdout.trim() };
  const reason = (info.stderr || info.stdout || "no output").trim().split("\n")[0].slice(0, 200);
  return { ok: false, reason };
}

export async function waitFor(check, timeoutMs, intervalMs = 1_000) {
  const deadline = Date.now() + timeoutMs;
  // Polls one check at a time, by design: each probe must finish before the next.
  const poll = async () => {
    if (Date.now() >= deadline) return false;
    if (await check()) return true;
    await sleep(intervalMs);
    return poll();
  };
  return poll();
}

/**
 * One SEO-Bot stack. `options`:
 *   prefix, resources (lib/docker.mjs Resources), workdir (private, 0700),
 *   seoRepo, hostProxy?, caFile?, bootstrap (un-prefixed INFISICAL_* map),
 *   saveLog(name, text) (scrubs before writing), notes (string[]).
 */
export class SeoBotStack {
  constructor(options) {
    this.options = options;
    this.network = undefined;
    this.egress = { env: {}, mounts: [] };
    this.image = undefined;
    this.server = undefined;
  }

  async setupNetwork() {
    const { prefix, resources, hostProxy, caFile, notes } = this.options;
    this.network = resources.network(`${prefix}-net`);
    const created = await docker(["network", "create", this.network]);
    if (created.code !== 0) throw new Error("docker network create failed");
    if (!hostProxy) return;
    const proxyUrl = new URL(hostProxy);
    let proxyForContainers = hostProxy;
    if (LOOPBACK.has(proxyUrl.hostname)) {
      const inspect = await docker([
        "network",
        "inspect",
        this.network,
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
      notes.push("egress: loopback host proxy relayed from the private network gateway");
    }
    const noProxy = "postgres,redis,seo-bot,localhost,127.0.0.1";
    this.egress.env = {
      HTTPS_PROXY: proxyForContainers,
      https_proxy: proxyForContainers,
      NO_PROXY: noProxy,
      no_proxy: noProxy,
    };
    if (caFile) {
      this.egress.env.NODE_EXTRA_CA_CERTS = "/l9acc/ca.crt";
      this.egress.mounts = ["-v", `${caFile}:/l9acc/ca.crt:ro`];
    }
  }

  async buildImage(sha) {
    const { prefix, seoRepo, hostProxy, caFile, workdir, saveLog, notes } = this.options;
    const tag = `${prefix}-seo-bot:${sha.slice(0, 12)}`;
    const args = ["build", "-f", join(seoRepo, "docker/Dockerfile"), "-t", tag];
    const env = {};
    if (hostProxy) {
      args.push("--network", "host", "--build-arg", "HTTPS_PROXY");
      env.HTTPS_PROXY = hostProxy;
    }
    if (caFile) {
      // Same Dockerfile, unmodified: its node:22-alpine base is swapped for one
      // that also trusts the egress CA, so npm can reach the registry.
      const ctx = join(workdir, "ca-base");
      mkdirSync(ctx, { recursive: true, mode: 0o700 });
      writeFileSync(join(ctx, "ca.crt"), readFileSync(caFile), { mode: 0o600 });
      writeFileSync(
        join(ctx, "Dockerfile"),
        "FROM node:22-alpine\nCOPY ca.crt /etc/ssl/certs/l9acc-egress-ca.crt\nENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/l9acc-egress-ca.crt\n",
        { mode: 0o600 },
      );
      const base = `${prefix}-node22-ca`;
      const baseBuild = await docker(["build", "-q", "-t", base, ctx], { timeoutMs: 300_000 });
      if (baseBuild.code !== 0) throw new Error("CA base image build failed");
      args.push("--build-context", `node:22-alpine=docker-image://${base}`);
      notes.push("build: node:22-alpine base overridden with one trusting the egress CA");
    }
    args.push(seoRepo);
    const build = await docker(args, { env, timeoutMs: 1_200_000 });
    saveLog("seo-bot-build", `${build.stdout}\n${build.stderr}`);
    if (build.code !== 0) throw new Error("SEO-Bot image build failed (see seo-bot-build log)");
    this.image = tag;
    return { tag, ms: build.ms };
  }

  /** redis and postgres; postgres credentials are passed by name to that one docker run. */
  async startDataServices(seoSecrets) {
    const { prefix, resources } = this.options;
    const redis = resources.container(`${prefix}-redis`);
    const r = await docker([
      "run",
      "-d",
      "--name",
      redis,
      "--network",
      this.network,
      "--network-alias",
      "redis",
      REDIS_IMAGE,
    ]);
    if (r.code !== 0) throw new Error("redis did not start");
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
        this.network,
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

  /** node dist/core/database/migrate.js in a one-off container, bootstrap only. */
  async migrate() {
    const { prefix, resources, bootstrap, saveLog } = this.options;
    const name = resources.container(`${prefix}-migrate`);
    const env = { ...bootstrap, ...this.egress.env };
    const run = await docker(
      [
        "run",
        "--name",
        name,
        "--network",
        this.network,
        ...this.egress.mounts,
        ...envFlags(env),
        this.image,
        "node",
        "dist/core/database/migrate.js",
      ],
      { env, timeoutMs: 180_000 },
    );
    saveLog("seo-bot-migrate", `${run.stdout}\n${run.stderr}`);
    await docker(["rm", "-f", "-v", name]);
    resources.containers.delete(name);
    if (run.code !== 0) throw new Error(`SEO-Bot migrations exited ${run.code}`);
  }

  /**
   * Start the server detached with only the bootstrap plus egress variables,
   * published on 127.0.0.1:3100, and wait until /health reports healthy
   * (never a marker file). Throws with the scrubbed log saved when it does not.
   */
  async startServer(timeoutMs = 180_000) {
    const { prefix, resources, bootstrap, saveLog } = this.options;
    this.server = resources.container(`${prefix}-seo-bot`);
    const env = { ...bootstrap, ...this.egress.env };
    const started = await docker(
      [
        "run",
        "-d",
        "--name",
        this.server,
        "--network",
        this.network,
        "--network-alias",
        "seo-bot",
        "-p",
        `127.0.0.1:${SEO_BOT_PORT}:${SEO_BOT_PORT}`,
        ...this.egress.mounts,
        ...envFlags(env),
        this.image,
      ],
      { env },
    );
    if (started.code !== 0) throw new Error("SEO-Bot server container did not start");
    const t0 = Date.now();
    const healthy = await waitFor(() => this.healthy(), timeoutMs);
    if (!healthy) {
      saveLog("seo-bot-server", await this.logs());
      throw new Error("SEO-Bot did not report healthy on /health (see seo-bot-server log)");
    }
    return { bootMs: Date.now() - t0 };
  }

  /** One /health probe inside the server container. */
  async healthy() {
    if (!this.server) return false;
    const running = await docker(["inspect", "-f", "{{.State.Running}}", this.server]);
    if (running.stdout.trim() !== "true") return false;
    const h = await docker([
      "exec",
      this.server,
      "curl",
      "-fsS",
      `http://localhost:${SEO_BOT_PORT}/health`,
    ]);
    return h.code === 0 && /"status"\s*:\s*"healthy"/.test(h.stdout);
  }

  async logs() {
    if (!this.server) return "";
    const r = await docker(["logs", this.server], { timeoutMs: 60_000 });
    return `${r.stdout}\n${r.stderr}`;
  }
}
