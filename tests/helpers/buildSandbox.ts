// L9_META: layer=test, role=build_sandbox_test_support, status=active, version=1.0.0
//
// One rule for every test that needs the build sandbox (ADR-0023 §3):
// - the image is built on demand from the in-repo source, exactly as a
//   production build does (DockerSandbox.ensureImage), never assumed present;
// - a test is skipped only where no Docker daemon is reachable at all, and
//   never under CI: a CI runner without Docker fails these tests rather than
//   passing them by skipping.
import { execFileSync } from "node:child_process";
import { DEFAULT_SANDBOX_IMAGE, DockerSandbox } from "../../src/build-sandbox/runner.js";

export const SANDBOX_IMAGE = process.env.SITE_BUILD_SANDBOX_IMAGE?.trim() || DEFAULT_SANDBOX_IMAGE;

/** A skip reason, or undefined when the sandbox tests must run. */
export function sandboxSkipReason(): string | undefined {
  try {
    execFileSync("docker", ["info", "--format", "{{.ServerVersion}}"], { stdio: "ignore" });
    return undefined;
  } catch {
    if (process.env.CI === "true") return undefined;
    return "no Docker daemon is reachable on this host (outside CI): the build sandbox cannot run";
  }
}

/** Builds the default image from its in-repo source when absent or stale. */
export async function ensureSandboxImage(): Promise<void> {
  await new DockerSandbox(SANDBOX_IMAGE).ensureImage();
}
