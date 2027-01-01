// L9_META: layer=test, role=e2e_replay_harness, status=active, version=1.0.0
//
// The shared way an e2e replay test runs the real pipeline: a child process
// with the replay preload, given only the runner's non-credential environment
// (PATH, proxies, CA bundles, Playwright and Docker settings) plus what the test
// adds. Both replay tests use it, so the two cannot drift apart.
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";

export const REPO = resolve(import.meta.dirname, "..", "..");
export const PRELOAD = join(REPO, "tests", "e2e-replay", "replay-preload.mjs");

/** Environment variables passed through from the runner; nothing credential-bearing. */
export const PASSTHROUGH = [
  "PATH",
  "HOME",
  "TMPDIR",
  "LANG",
  // Playwright looks for its browsers here unless PLAYWRIGHT_BROWSERS_PATH names them.
  "XDG_CACHE_HOME",
  "PLAYWRIGHT_BROWSERS_PATH",
  "L9_SEMANTIC_COMPILER_ROOT",
  "DOCKER_HOST",
  "SITE_BUILD_SANDBOX_IMAGE",
  "SITE_BUILD_SANDBOX_NPM_CA",
  "npm_config_cache",
  "NPM_CONFIG_CACHE",
  "npm_config_registry",
  "NPM_CONFIG_REGISTRY",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "NO_PROXY",
  "https_proxy",
  "http_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
];

/** The runner's passthrough environment. */
export function passthroughEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of PASSTHROUGH) if (process.env[name]) env[name] = process.env[name];
  return env;
}

/** Runs scripts/run-pipeline.ts under the replay preload; resolves with its exit code and output. */
export function runPipeline(
  env: NodeJS.ProcessEnv,
  args: string[],
): Promise<{ code: number | null; output: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "--import", PRELOAD, "scripts/run-pipeline.ts", ...args],
      { cwd: REPO, env, stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf-8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf-8");
    });
    child.on("error", reject);
    child.on("close", (code) => resolvePromise({ code, output }));
  });
}
