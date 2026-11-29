/**
 * Docker CLI driver for the Infisical boot acceptance harness.
 *
 * Secret handling: the docker CLI never inherits this process's environment.
 * It receives a minimal base environment plus exactly the named values a call
 * declares, and containers get them with `-e NAME` (value taken from the CLI's
 * environment, never from argv). Output is captured in memory only; callers
 * scrub it before anything is written to disk or printed.
 */
import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { isAbsolute, join } from "node:path";

/** Fixed system directories searched for executables; PATH is never consulted. */
const EXECUTABLE_DIRS = ["/usr/local/bin", "/usr/bin", "/bin", "/opt/homebrew/bin"];

/**
 * Absolute path of `name`, from an absolute `override` or the fixed
 * directories above. Throws when neither yields an executable.
 */
export function resolveExecutable(name, override) {
  const candidates = override ? [override] : EXECUTABLE_DIRS.map((dir) => join(dir, name));
  for (const candidate of candidates) {
    if (!isAbsolute(candidate)) continue;
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // try the next directory
    }
  }
  throw new Error(
    `${name} not found in ${override ? "the configured override" : EXECUTABLE_DIRS.join(", ")}`,
  );
}

let dockerBinary;
function dockerPath() {
  dockerBinary ??= resolveExecutable("docker", process.env.INFISICAL_BOOT_DOCKER);
  return dockerBinary;
}

const BASE_ENV_KEYS = [
  "PATH",
  "HOME",
  "TMPDIR",
  "DOCKER_HOST",
  "DOCKER_CONFIG",
  "DOCKER_CERT_PATH",
  "DOCKER_TLS_VERIFY",
  "DOCKER_CONTEXT",
  "DOCKER_BUILDKIT",
  "BUILDX_CONFIG",
];

function baseEnv() {
  const env = {};
  for (const key of BASE_ENV_KEYS) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return env;
}

/**
 * Run `docker <args>`. `env` holds values the call passes by name (`-e NAME`
 * in args). Resolves with the exit code and captured output; never rejects
 * on a non-zero exit.
 */
export function docker(args, { env = {}, timeoutMs = 120_000 } = {}) {
  return new Promise((resolvePromise) => {
    const started = Date.now();
    const child = spawn(dockerPath(), args, {
      env: { ...baseEnv(), ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolvePromise({
        code: code ?? -1,
        signal,
        timedOut,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
        ms: Date.now() - started,
      });
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolvePromise({
        code: -1,
        signal: null,
        timedOut,
        stdout: "",
        stderr: `docker spawn failed: ${error.code ?? "error"}`,
        ms: Date.now() - started,
      });
    });
  });
}

/** `-e NAME` flags for every key of `env`. */
export function envFlags(env) {
  return Object.keys(env).flatMap((name) => ["-e", name]);
}

export const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

/**
 * Tracks everything the harness creates so teardown removes it on success,
 * failure or interrupt.
 */
export class Resources {
  constructor(prefix) {
    this.prefix = prefix;
    this.containers = new Set();
    this.networks = new Set();
    this.volumes = new Set();
  }

  container(name) {
    this.containers.add(name);
    return name;
  }

  network(name) {
    this.networks.add(name);
    return name;
  }

  async teardown() {
    // Containers first (they hold the network), then volumes and networks.
    await Promise.all([...this.containers].map((name) => docker(["rm", "-f", "-v", name])));
    await Promise.all([...this.volumes].map((name) => docker(["volume", "rm", "-f", name])));
    await Promise.all([...this.networks].map((name) => docker(["network", "rm", name])));
    return this.leftovers();
  }

  /** Names of anything with this run's prefix that still exists. */
  async leftovers() {
    const filter = `name=${this.prefix}`;
    const lists = await Promise.all([
      docker(["ps", "-a", "--filter", filter, "--format", "{{.Names}}"]),
      docker(["network", "ls", "--filter", filter, "--format", "{{.Name}}"]),
      docker(["volume", "ls", "--filter", filter, "--format", "{{.Name}}"]),
    ]);
    return {
      containers: lines(lists[0].stdout),
      networks: lines(lists[1].stdout),
      volumes: lines(lists[2].stdout),
    };
  }
}

function lines(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}
