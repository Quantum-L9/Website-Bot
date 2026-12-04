// L9_META: layer=source, role=tracked_file, status=active, version=1.0.0

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { SiteAssemblerStage } from "../../src/stages/SiteAssemblerStage.js";
import {
  BUILD_ISOLATION_ENV,
  type CommandResult,
  type CommandRunner,
  SiteBuildStage,
} from "../../src/stages/SiteBuildStage.js";
import { distPathForRoute } from "../../src/validation/validate-generated-site.js";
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

void test("host isolation: requires check and build before producing immutable local proof", async () => {
  const ctx = fixtureContext();
  const runner = new FakeRunner(ctx.domainSpec.routes.map((route) => route.slug));
  const previous = process.env[BUILD_ISOLATION_ENV];
  // The factory's own npm runs only when SITE_BUILD_ISOLATION=host is explicit (ADR-0023 §3).
  process.env[BUILD_ISOLATION_ENV] = "host";
  try {
    await new SiteAssemblerStage().run(ctx);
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
  } finally {
    if (previous === undefined) delete process.env[BUILD_ISOLATION_ENV];
    else process.env[BUILD_ISOLATION_ENV] = previous;
    cleanupContext(ctx);
  }
});

void test("default isolation never runs the factory's own npm", async () => {
  const ctx = fixtureContext();
  const runner = new FakeRunner(ctx.domainSpec.routes.map((route) => route.slug));
  const previous = process.env[BUILD_ISOLATION_ENV];
  delete process.env[BUILD_ISOLATION_ENV];
  try {
    await new SiteAssemblerStage().run(ctx);
    await new SiteBuildStage(runner, 60_000, () => {
      throw new Error("sandbox requested");
    })
      .run(ctx)
      .then(
        () => assert.fail("a default build must go to the sandbox"),
        (error: unknown) => assert.match(String(error), /sandbox requested/),
      );
    assert.deepEqual(runner.commands, [], "no host npm command ran");
    assert.equal(ctx.buildProof, undefined);
  } finally {
    if (previous !== undefined) process.env[BUILD_ISOLATION_ENV] = previous;
    cleanupContext(ctx);
  }
});
