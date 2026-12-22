// L9_META: layer=source, role=tracked_file, status=active, version=1.0.0

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  BUILD_ISOLATION_ENV,
  type CommandResult,
  type CommandRunner,
  SiteBuildStage,
} from "../../src/stages/SiteBuildStage.js";
import { distPathForRoute } from "../../src/validation/validate-generated-site.js";
import { realizeCompilerPathFixture } from "../helpers/compilerPathFixture.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

class FakeRunner implements CommandRunner {
  commands: string[][] = [];
  constructor(private readonly routes: string[]) {}
  async run(command: string, args: string[], options: { cwd: string }): Promise<CommandResult> {
    this.commands.push([command, ...args]);
    if (command === "npm" && args[0] === "run" && args[1] === "build") {
      for (const route of this.routes) {
        const path = join(options.cwd, "dist", distPathForRoute(route));
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, "<!doctype html><title>fixture</title>", "utf-8");
      }
      writeFileSync(join(options.cwd, "dist", "sitemap-index.xml"), "<sitemapindex/>", "utf-8");
    }
    return {
      stdout: command === "npm" && args[0] === "--version" ? "10.9.2\n" : "",
      stderr: "",
      durationMs: 1,
    };
  }
}

/** Runs `body` on an assembled fixture with SITE_BUILD_ISOLATION set (or unset), then restores it. */
async function withAssembledFixture(
  isolation: string | undefined,
  body: (ctx: ReturnType<typeof fixtureContext>, runner: FakeRunner) => Promise<void>,
): Promise<void> {
  const ctx = fixtureContext();
  const runner = new FakeRunner(ctx.domainSpec.routes.map((route) => route.slug));
  const previous = process.env[BUILD_ISOLATION_ENV];
  if (isolation === undefined) delete process.env[BUILD_ISOLATION_ENV];
  else process.env[BUILD_ISOLATION_ENV] = isolation;
  try {
    await realizeCompilerPathFixture(ctx);
    await body(ctx, runner);
  } finally {
    if (previous === undefined) delete process.env[BUILD_ISOLATION_ENV];
    else process.env[BUILD_ISOLATION_ENV] = previous;
    cleanupContext(ctx);
  }
}

// The factory's own npm runs only when SITE_BUILD_ISOLATION=host is explicit (ADR-0023 §3).
void test("host isolation: requires check and build before producing immutable local proof", () =>
  withAssembledFixture("host", async (ctx, runner) => {
    await new SiteBuildStage(runner).run(ctx);
    assert.deepEqual(
      runner.commands.slice(0, 3).map((command) => command.slice(0, 3)),
      [
        ["npm", "install", "--no-audit"],
        ["npm", "run", "check"],
        ["npm", "run", "build"],
      ],
    );
    assert.equal(ctx.buildProof?.status, "passed");
    assert.equal(ctx.buildProof?.sourceDigest, ctx.assemblyManifest?.sourceDigest);
    assert.match(ctx.buildProof?.distDigest ?? "", /^[0-9a-f]{64}$/);
  }));

void test("default isolation never runs the factory's own npm", () =>
  withAssembledFixture(undefined, async (ctx, runner) => {
    await assert.rejects(
      new SiteBuildStage(runner, 60_000, () => {
        throw new Error("sandbox requested");
      }).run(ctx),
      /sandbox requested/,
      "a default build must go to the sandbox",
    );
    assert.deepEqual(runner.commands, [], "no host npm command ran");
    assert.equal(ctx.buildProof, undefined);
  }));
