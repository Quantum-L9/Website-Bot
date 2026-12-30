// L9_META: layer=build_sandbox, role=sandbox_runner, status=active, version=1.0.0
//
// Host side of the build sandbox (ADR-0023 §3; campaign-10 SANDBOX_SPIKE.md).
// Runs `astro check` / `astro build` for an assembled project inside the
// trusted image with the spike's isolation flags: no network, read-only root,
// uid 65534, no capabilities, no new privileges, pids/memory/CPU limits,
// noexec tmpfs mounts, no environment and no docker socket. The project is
// mounted read-only; the only output is a tar stream on stdout, capped here
// and extracted by copy-out.ts. The wall clock is enforced twice: by the
// entrypoint's own `timeout` and by `docker kill` from this process. A reaper
// removes sandbox containers a crashed factory left behind.

import { type ChildProcess, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const SANDBOX_CONTAINER_PREFIX = "wbsb-";
export const DEFAULT_SANDBOX_IMAGE = "website-bot-build-sandbox:local";
/** The committed lockfile the trusted image must be built from. */
export const SANDBOX_LOCKFILE = resolve(
  import.meta.dirname,
  "..",
  "..",
  "build-sandbox",
  "image",
  "package-lock.json",
);

/** The approved image source (OD-6): Dockerfile, entrypoint, package and lockfile. */
export const SANDBOX_IMAGE_SOURCE = resolve(
  import.meta.dirname,
  "..",
  "..",
  "build-sandbox",
  "image",
);
/** Image label carrying the digest of the source the image was built from. */
export const SANDBOX_SOURCE_LABEL = "website-bot.build-sandbox.source";
/** Wall-clock budget for building the image on demand. */
export const SANDBOX_IMAGE_BUILD_TIMEOUT_MS = 15 * 60_000;

/** sha256 over the image source tree: every file's relative path and bytes, in order. */
export function sandboxSourceDigest(root: string = SANDBOX_IMAGE_SOURCE): string {
  const hash = createHash("sha256");
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path, relativePath);
      else if (entry.isFile()) {
        hash.update(`${relativePath}\0`);
        hash.update(readFileSync(path));
        hash.update("\0");
      } else throw new Error(`build sandbox image source holds a non-file: ${relativePath}`);
    }
  };
  walk(root, "");
  return hash.digest("hex");
}

/**
 * An extra CA bundle for `npm ci` inside the image build, passed as a BuildKit
 * secret (never baked into the image). Only a path is read from the
 * environment; the file holds public certificates.
 */
export function sandboxBuildCaFile(env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const key of ["SITE_BUILD_SANDBOX_NPM_CA", "NODE_EXTRA_CA_CERTS"]) {
    const path = env[key]?.trim();
    if (path && existsSync(path)) return path;
  }
  return undefined;
}

export interface SandboxLimits {
  /** Host-side wall clock per step, in milliseconds. */
  timeoutMs: number;
  /** Largest stdout (the dist tar stream) accepted, in bytes. */
  maxOutputBytes: number;
  memory: string;
  cpus: string;
  pids: number;
  workTmpfs: string;
  tmpTmpfs: string;
}

export const DEFAULT_SANDBOX_LIMITS: SandboxLimits = {
  timeoutMs: 600_000,
  maxOutputBytes: 32 * 1024 * 1024,
  memory: "1g",
  cpus: "2",
  pids: 256,
  workTmpfs: "512m",
  tmpTmpfs: "256m",
};

export type SandboxMode = "check" | "build";

export interface SandboxStepResult {
  mode: SandboxMode;
  exitCode: number | null;
  timedOut: boolean;
  outputTruncated: boolean;
  stdout: Buffer;
  stderrTail: string;
  durationMs: number;
  container: string;
  dockerArgs: string[];
  /** The kernel killed the container for exceeding its memory limit. */
  oomKilled: boolean;
}

export type SpawnFn = (
  command: string,
  args: string[],
  options: { stdio: ["ignore", "pipe", "pipe"]; env: NodeJS.ProcessEnv },
) => ChildProcess;

const defaultSpawn: SpawnFn = (command, args, options) => spawn(command, args, options);

/** The docker CLI's own environment: never the factory's secrets. */
export function dockerEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const key of ["PATH", "HOME", "DOCKER_HOST", "DOCKER_CONFIG", "DOCKER_CONTEXT"])
    if (env[key] !== undefined) out[key] = env[key];
  // The image build mounts its CA as a BuildKit secret.
  out.DOCKER_BUILDKIT = "1";
  return out;
}

/** The exact `docker run` arguments for one untrusted step. */
/** Container labels the reaper reads: who started it and when it must be gone. */
export const SANDBOX_OWNER_LABEL = "website-bot.sandbox.owner";
export const SANDBOX_DEADLINE_LABEL = "website-bot.sandbox.deadline";
/** Grace after a step's own time limit before its container counts as abandoned. */
const REAP_GRACE_MS = 120_000;

/** This process, as recorded on the containers it starts: `<hostname>:<pid>`. */
export function sandboxOwner(): string {
  return `${hostname()}:${process.pid}`;
}

function ownerAlive(owner: string): boolean {
  const separator = owner.lastIndexOf(":");
  const host = owner.slice(0, separator);
  const pid = Number(owner.slice(separator + 1));
  // A process on another host cannot be probed: only its deadline decides.
  if (host !== hostname() || !Number.isInteger(pid) || pid <= 0) return host !== hostname();
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Whether the reaper may remove a sandbox container: its owner process is gone,
 * or it outlived its deadline. A container another live build is running is
 * never removed (concurrent builds share one daemon).
 */
export function sandboxContainerAbandoned(
  owner: string,
  deadline: string,
  now: number = Date.now(),
): boolean {
  const expires = Number(deadline);
  if (!owner || !Number.isFinite(expires)) return true;
  if (now > expires) return true;
  return !ownerAlive(owner);
}

export function sandboxDockerArgs(options: {
  container: string;
  image: string;
  projectDir: string;
  mode: SandboxMode;
  limits: SandboxLimits;
  owner?: string;
  deadline?: number;
}): string[] {
  const { container, image, projectDir, mode, limits } = options;
  const owner = options.owner ?? sandboxOwner();
  const deadline = options.deadline ?? Date.now() + limits.timeoutMs + REAP_GRACE_MS;
  if (!/^[A-Za-z0-9][A-Za-z0-9_.@:/-]*$/.test(image)) throw new Error(`bad sandbox image ${image}`);
  const seconds = Math.max(1, Math.ceil(limits.timeoutMs / 1000));
  // No --rm: the runner reads the container's exit state (out-of-memory kill
  // or not) before removing it, and the reaper removes any it left behind.
  return [
    "run",
    "--name",
    container,
    "--label",
    `${SANDBOX_OWNER_LABEL}=${owner}`,
    "--label",
    `${SANDBOX_DEADLINE_LABEL}=${deadline}`,
    "--network",
    "none",
    "--read-only",
    "--user",
    "65534:65534",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--pids-limit",
    String(limits.pids),
    "--memory",
    limits.memory,
    "--memory-swap",
    limits.memory,
    "--cpus",
    limits.cpus,
    "--ulimit",
    "nofile=1024:1024",
    "--ipc",
    "private",
    "--init",
    "--hostname",
    "sandbox",
    "--log-driver",
    "none",
    "--tmpfs",
    `/work:rw,noexec,nosuid,nodev,size=${limits.workTmpfs},uid=65534,gid=65534,mode=0700`,
    "--tmpfs",
    `/tmp:rw,noexec,nosuid,nodev,size=${limits.tmpTmpfs},mode=1777`,
    "--mount",
    `type=bind,src=${resolve(projectDir)},dst=/trusted,readonly`,
    image,
    mode,
    String(seconds),
  ];
}

export function sandboxContainerName(): string {
  return `${SANDBOX_CONTAINER_PREFIX}${process.pid}-${randomBytes(4).toString("hex")}`;
}

function collect(
  child: ChildProcess,
  maxOutputBytes: number,
  onOverflow: () => void,
): Promise<{ stdout: Buffer; stderrTail: string; exitCode: number | null; truncated: boolean }> {
  return new Promise((resolvePromise, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let truncated = false;
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      if (truncated) return;
      size += chunk.length;
      if (size > maxOutputBytes) {
        truncated = true;
        onOverflow();
        return;
      }
      chunks.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-8_000);
    });
    child.once("error", reject);
    child.once("close", (code) =>
      resolvePromise({
        stdout: Buffer.concat(chunks),
        stderrTail: stderr,
        exitCode: code,
        truncated,
      }),
    );
  });
}

export class DockerSandbox {
  constructor(
    readonly image: string = process.env.SITE_BUILD_SANDBOX_IMAGE?.trim() || DEFAULT_SANDBOX_IMAGE,
    readonly limits: SandboxLimits = DEFAULT_SANDBOX_LIMITS,
    private readonly spawnImpl: SpawnFn = defaultSpawn,
    private readonly env: NodeJS.ProcessEnv = dockerEnvironment(),
  ) {}

  private async docker(
    args: string[],
    timeoutMs = 60_000,
  ): Promise<{ code: number | null; stdout: string; stderr: string }> {
    const child = this.spawnImpl("docker", args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: this.env,
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    timer.unref();
    try {
      const result = await collect(child, 4 * 1024 * 1024, () => child.kill("SIGKILL"));
      return {
        code: result.exitCode,
        stdout: result.stdout.toString("utf8"),
        stderr: result.stderrTail,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /** True when a Docker daemon answers (the CLI alone is not enough). */
  async daemonReachable(): Promise<boolean> {
    try {
      const info = await this.docker(["info", "--format", "{{.ServerVersion}}"], 20_000);
      return info.code === 0 && info.stdout.trim() !== "";
    } catch {
      return false;
    }
  }

  private async sourceLabel(): Promise<string | undefined> {
    const inspect = await this.docker([
      "image",
      "inspect",
      "--format",
      `{{index .Config.Labels "${SANDBOX_SOURCE_LABEL}"}}`,
      this.image,
    ]);
    return inspect.code === 0 ? inspect.stdout.trim() : undefined;
  }

  /**
   * Makes the trusted image present and current. The default local tag is
   * built on demand from the approved in-repo source (OD-6): pinned base
   * digest, `npm ci` from the committed lockfile, no registry push, no
   * secrets. An image whose source label differs from the current source is
   * rebuilt, never trusted. An explicitly configured image is the operator's
   * and is only checked, never built.
   */
  async ensureImage(): Promise<"present" | "built"> {
    const digest = sandboxSourceDigest();
    if ((await this.sourceLabel()) === digest) return "present";
    if (this.image !== DEFAULT_SANDBOX_IMAGE) {
      if ((await this.sourceLabel()) !== undefined) return "present";
      throw new Error(
        `build sandbox image ${this.image} is not available; only ${DEFAULT_SANDBOX_IMAGE} is built on demand`,
      );
    }
    const lock = join(tmpdir(), "website-bot-build-sandbox.build.lock");
    const deadline = Date.now() + SANDBOX_IMAGE_BUILD_TIMEOUT_MS;
    for (;;) {
      try {
        mkdirSync(lock);
        break;
      } catch {
        if (Date.now() > deadline)
          throw new Error(`timed out waiting for another build of ${this.image}`);
        try {
          if (Date.now() - statSync(lock).mtimeMs > SANDBOX_IMAGE_BUILD_TIMEOUT_MS)
            rmSync(lock, { recursive: true, force: true });
        } catch {
          // The holder released it between the two calls.
        }
        await new Promise((done) => setTimeout(done, 2_000));
      }
    }
    try {
      if ((await this.sourceLabel()) === digest) return "present";
      const ca = sandboxBuildCaFile();
      const build = await this.docker(
        [
          "build",
          "--label",
          `${SANDBOX_SOURCE_LABEL}=${digest}`,
          "--tag",
          this.image,
          ...(ca ? ["--secret", `id=npm_ca,src=${ca}`] : []),
          SANDBOX_IMAGE_SOURCE,
        ],
        SANDBOX_IMAGE_BUILD_TIMEOUT_MS,
      );
      if (build.code !== 0)
        throw new Error(
          `building the build sandbox image ${this.image} failed: ${build.stderr.trim().slice(-1_500)}`,
        );
      if ((await this.sourceLabel()) !== digest)
        throw new Error(`the built image ${this.image} does not carry the current source label`);
      return "built";
    } finally {
      rmSync(lock, { recursive: true, force: true });
    }
  }

  /** The image id, the sha256 of the lockfile it was built from, and its npm and Node versions. */
  async identity(): Promise<{
    imageId: string;
    lockfileSha256: string;
    npmVersion: string;
    nodeVersion: string;
  }> {
    await this.ensureImage();
    const inspect = await this.docker(["image", "inspect", "--format", "{{.Id}}", this.image]);
    if (inspect.code !== 0)
      throw new Error(
        `build sandbox image ${this.image} is not available: ${inspect.stderr.trim()}`,
      );
    const lock = await this.docker([
      "run",
      "--rm",
      "--network",
      "none",
      "--read-only",
      "--cap-drop",
      "ALL",
      "--entrypoint",
      "sha256sum",
      this.image,
      "/opt/shell/package-lock.json",
    ]);
    const lockfileSha256 = lock.stdout.trim().split(/\s+/)[0] ?? "";
    if (lock.code !== 0 || !/^[a-f0-9]{64}$/.test(lockfileSha256))
      throw new Error(`cannot read the build sandbox lockfile digest: ${lock.stderr.trim()}`);
    const versions = await this.docker([
      "run",
      "--rm",
      "--network",
      "none",
      "--read-only",
      "--cap-drop",
      "ALL",
      "--entrypoint",
      "node",
      this.image,
      "-p",
      "`${require('/usr/local/lib/node_modules/npm/package.json').version} ${process.versions.node}`",
    ]);
    const [npmVersion = "", nodeVersion = ""] =
      versions.code === 0 ? versions.stdout.trim().split(" ") : [];
    if (!/^\d+\.\d+\.\d+/.test(npmVersion) || !/^\d+\.\d+\.\d+$/.test(nodeVersion))
      throw new Error(
        `cannot read the build sandbox npm and Node versions: ${versions.stderr.trim()}`,
      );
    return { imageId: inspect.stdout.trim(), lockfileSha256, npmVersion, nodeVersion };
  }

  /** Removes sandbox containers a crashed or abandoned run left behind. */
  async reap(now: number = Date.now()): Promise<number> {
    const listed = await this.docker([
      "ps",
      "-a",
      "--filter",
      `name=^${SANDBOX_CONTAINER_PREFIX}`,
      "--format",
      `{{.ID}}\t{{.Label "${SANDBOX_OWNER_LABEL}"}}\t{{.Label "${SANDBOX_DEADLINE_LABEL}"}}`,
    ]);
    const ids = listed.stdout
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("\t"))
      .filter(([, owner = "", deadline = ""]) => sandboxContainerAbandoned(owner, deadline, now))
      .map(([id = ""]) => id)
      .filter(Boolean);
    if (ids.length > 0) await this.docker(["rm", "-f", ...ids]);
    return ids.length;
  }

  async run(projectDir: string, mode: SandboxMode): Promise<SandboxStepResult> {
    const container = sandboxContainerName();
    const dockerArgs = sandboxDockerArgs({
      container,
      image: this.image,
      projectDir,
      mode,
      limits: this.limits,
    });
    const started = Date.now();
    const child = this.spawnImpl("docker", dockerArgs, {
      stdio: ["ignore", "pipe", "pipe"],
      env: this.env,
    });
    let timedOut = false;
    const kill = () => {
      // Killing the CLI alone does not stop the container: kill it by name.
      void this.docker(["kill", container], 30_000).catch(() => undefined);
      child.kill("SIGKILL");
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, this.limits.timeoutMs + 5_000);
    timer.unref();
    try {
      const result = await collect(child, this.limits.maxOutputBytes, kill);
      const state = await this.docker(
        ["inspect", "--format", "{{.State.OOMKilled}}", container],
        30_000,
      ).catch(() => undefined);
      return {
        mode,
        exitCode: result.exitCode,
        timedOut,
        outputTruncated: result.truncated,
        stdout: result.stdout,
        stderrTail: result.stderrTail,
        durationMs: Date.now() - started,
        container,
        dockerArgs,
        oomKilled: state?.code === 0 && state.stdout.trim() === "true",
      };
    } finally {
      clearTimeout(timer);
      await this.docker(["rm", "--force", container], 30_000).catch(() => undefined);
    }
  }
}

/** Top-level project entries never mounted into the sandbox. */
export const STAGING_EXCLUDED: ReadonlySet<string> = new Set([
  "node_modules",
  "dist",
  ".astro",
  ".l9",
  ".git",
]);

/**
 * A read-only snapshot of the assembled project for the sandbox: regular
 * files and directories only, world-readable so uid 65534 can read it, and
 * never the factory's live directory. Links and special files are refused.
 */
export function stageProject(projectDir: string): { dir: string; dispose: () => void } {
  const root = mkdtempSync(join(tmpdir(), "wbsb-project-"));
  const dispose = () => rmSync(root, { recursive: true, force: true });
  try {
    const copy = (from: string, to: string, top: boolean) => {
      for (const name of readdirSync(from)) {
        if (top && STAGING_EXCLUDED.has(name)) continue;
        const source = join(from, name);
        const target = join(to, name);
        const stat = lstatSync(source);
        if (stat.isSymbolicLink()) throw new Error(`project contains a symbolic link: ${source}`);
        if (stat.isDirectory()) {
          mkdirSync(target, { mode: 0o755 });
          chmodSync(target, 0o755);
          copy(source, target, false);
        } else if (stat.isFile()) {
          copyFileSync(source, target);
          chmodSync(target, 0o644);
        } else throw new Error(`project contains a special file: ${source}`);
      }
    };
    chmodSync(root, 0o755);
    copy(resolve(projectDir), root, true);
    return { dir: root, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

export function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}
