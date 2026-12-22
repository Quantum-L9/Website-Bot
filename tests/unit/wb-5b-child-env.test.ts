// L9_META: layer=test, role=child_process_environment_allowlist, status=active, version=1.0.0
//
// Campaign 8 WB-5b (RC7): the generated site's build tooling must not receive
// the factory's hydrated secrets. SiteBuildStage spawned npm/astro with the
// whole process.env; it now passes only CHILD_PROCESS_ENV_ALLOWLIST.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { CHILD_PROCESS_ENV_ALLOWLIST, childProcessEnv } from "../../src/pipeline/child-env.js";
import type { CommandResult, CommandRunner } from "../../src/stages/SiteBuildStage.js";
import { BUILD_ISOLATION_ENV, SiteBuildStage } from "../../src/stages/SiteBuildStage.js";
import { distPathForRoute } from "../../src/validation/validate-generated-site.js";
import { realizeCompilerPathFixture } from "../helpers/compilerPathFixture.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

/**
 * Secret-shaped variables a factory process holds once secrets are hydrated.
 * The values are placeholders derived from the names: what is tested is that
 * the names do not reach the child, so no value here resembles a credential.
 */
const SECRET_NAMES = [
  "DEEPSEEK_API_KEY",
  "GEMINI_API_KEY",
  "SEO_BOT_API_KEY",
  "VERCEL_TOKEN",
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "INFISICAL_CLIENT_SECRET",
  "L9_MEMORY_TOKEN",
  "NPM_TOKEN",
  "npm_config__authToken",
  "NODE_OPTIONS",
  "CLIENT_DB_PASSWORD",
] as const;
const SECRETS: Record<string, string> = Object.fromEntries(
  SECRET_NAMES.map((name) => [name, `placeholder-${name.toLowerCase()}`]),
);

const looksSecret = (name: string) =>
  /(KEY|TOKEN|SECRET|PASSWORD|AUTH|CREDENTIAL|PRIVATE)/i.test(name);

void test("WB-5b: no allow-listed name is secret-shaped", () => {
  assert.deepEqual(CHILD_PROCESS_ENV_ALLOWLIST.filter(looksSecret), []);
  assert.ok(!CHILD_PROCESS_ENV_ALLOWLIST.includes("NODE_OPTIONS" as never), "no code injection");
});

void test("WB-5b: childProcessEnv drops every secret and keeps the allow-listed basics", () => {
  const env = childProcessEnv(
    { CI: "true" },
    { ...SECRETS, PATH: "/usr/bin", HOME: "/home/factory", HTTPS_PROXY: "http://proxy:3128" },
  );
  for (const name of Object.keys(SECRETS)) assert.equal(env[name], undefined, `${name} not passed`);
  assert.deepEqual(env, {
    PATH: "/usr/bin",
    HOME: "/home/factory",
    HTTPS_PROXY: "http://proxy:3128",
    CI: "true",
  });
});

void test("WB-5b: a fixed value wins over the factory's own value", () => {
  assert.equal(childProcessEnv({ PATH: "/opt/bin" }, { PATH: "/usr/bin" }).PATH, "/opt/bin");
});

class CapturingRunner implements CommandRunner {
  readonly envs: NodeJS.ProcessEnv[] = [];
  constructor(private readonly routes: string[]) {}
  async run(
    command: string,
    args: string[],
    options: { cwd: string; env: NodeJS.ProcessEnv },
  ): Promise<CommandResult> {
    this.envs.push(options.env);
    if (command === "npm" && args[0] === "run" && args[1] === "build") {
      for (const route of this.routes) {
        const path = join(options.cwd, "dist", distPathForRoute(route));
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, "<!doctype html><title>fixture</title>", "utf-8");
      }
      writeFileSync(join(options.cwd, "dist", "sitemap-index.xml"), "<sitemapindex/>", "utf-8");
    }
    const stdout = command === "npm" && args[0] === "--version" ? "10.9.2\n" : "";
    return { stdout, stderr: "", durationMs: 1 };
  }
}

// The factory's own npm/astro run only under explicit host isolation (ADR-0023
// §3); the sandbox, the default since Campaign 10, never calls the runner. The
// secret obligation is about that host path, so the test pins it.
void test("WB-5b: the generated site's npm/astro commands receive no factory secret", async () => {
  const saved = Object.fromEntries(
    [...Object.keys(SECRETS), BUILD_ISOLATION_ENV].map((name) => [name, process.env[name]]),
  );
  for (const [name, value] of Object.entries(SECRETS)) process.env[name] = value;
  process.env[BUILD_ISOLATION_ENV] = "host";
  const ctx = fixtureContext();
  const runner = new CapturingRunner(ctx.domainSpec.routes.map((route) => route.slug));
  try {
    await realizeCompilerPathFixture(ctx);
    await new SiteBuildStage(runner).run(ctx);
    assert.equal(runner.envs.length, 4, "install, check, build and npm --version");
    for (const env of runner.envs) {
      for (const name of Object.keys(SECRETS))
        assert.equal(env[name], undefined, `${name} reached the build`);
      for (const name of Object.keys(env))
        assert.ok(
          (CHILD_PROCESS_ENV_ALLOWLIST as readonly string[]).includes(name) ||
            name === "CI" ||
            name === "ASTRO_TELEMETRY_DISABLED",
          `${name} is not allow-listed`,
        );
      assert.equal(env.CI, "true");
      assert.equal(env.ASTRO_TELEMETRY_DISABLED, "1");
    }
    assert.equal(ctx.buildProof?.status, "passed");
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    cleanupContext(ctx);
  }
});
