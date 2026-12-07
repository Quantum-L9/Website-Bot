// L9_META: layer=test, role=isolated_preview_harness, status=active, version=1.0.0
//
// Campaign 10 P-4: a fresh spec can enter publish-proof and end-to-end with
// research enabled, against an isolated preview target, through the existing
// deploy and provision configuration. The plan is pure; run.ts is driven with
// a stub process runner. Nothing here deploys, provisions or calls a provider.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";
import {
  IsolatedPreviewRefusal,
  planIsolatedPreview,
} from "../../scripts/acceptance/isolated-preview/plan.js";
import { runIsolatedPreview } from "../../scripts/acceptance/isolated-preview/run.js";

const PROTECTED = { WEBSITE_BOT_PROTECTED_VERCEL_PROJECTS: "prj_live_client,live-client-site" };

function specText(extra: Record<string, unknown> = {}): string {
  return stringify({
    client_id: "example_client",
    business_name: "Example Client",
    build_intent: "REDESIGN_IMPROVE",
    market_research: "requested",
    seo_contract: { site_url: "https://www.example-client.com" },
    provision: { github: { owner: "example-org" }, vercel: { project: "example-client-preview" } },
    assets: { sourceSite: { enabled: true, url: "https://www.example-client.com" } },
    routes: [{ slug: "/", title: "Home", components: ["hero"] }],
    ...extra,
  });
}

function plan(overrides: Partial<Parameters<typeof planIsolatedPreview>[0]> = {}) {
  return planIsolatedPreview({
    specText: specText(),
    specPath: "inputs/example/spec.yaml",
    mode: "end-to-end",
    workRoot: "/work",
    buildIdPrefix: "c10-preview",
    now: new Date("2026-12-05T01:02:03.000Z"),
    random: "a1b2",
    env: { ...PROTECTED },
    ...overrides,
  });
}

function refusals(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof IsolatedPreviewRefusal, String(error));
    return error.reasons;
  }
  assert.fail("expected a refusal");
}

void test("P-4: a new build id and isolated directories on every run", () => {
  const first = plan();
  const second = plan({ now: new Date("2026-12-05T01:02:04.000Z"), random: "c3d4" });
  assert.equal(first.buildId, "c10-preview-20261205010203-a1b2");
  assert.notEqual(first.buildId, second.buildId);
  assert.equal(first.runDir, join("/work", first.buildId));
  for (const dir of [first.specOut, first.outputDir, first.evidenceDir])
    assert.ok(dir.startsWith(`${first.runDir}/`), dir);
  assert.notEqual(first.runDir, second.runDir);
});

void test("P-4: research stays as written; source-site ingestion is disabled for the run", () => {
  const result = plan();
  assert.equal(result.spec.market_research, "requested");
  const assets = result.spec.assets as { sourceSite: { enabled: boolean } };
  assert.equal(assets.sourceSite.enabled, false);
  assert.ok(result.changes.some((change) => /sourceSite\.enabled/.test(change)));
  assert.ok(!result.changes.some((change) => /market_research/.test(change)));
});

void test("P-4: the target is a preview through the spec's provision block, never production", () => {
  const result = plan();
  assert.equal(result.env.VERCEL_TARGET, "preview");
  assert.equal(result.env.WEBSITE_BOT_ALLOW_PRODUCTION, "false");
  const provision = result.spec.provision as { persist_deploy_block: boolean };
  assert.equal(provision.persist_deploy_block, false);
  assert.deepEqual(result.args, [
    `--spec=${result.specOut}`,
    "--mode=end-to-end",
    `--build-id=${result.buildId}`,
    `--output-dir=${result.outputDir}`,
    `--evidence-dir=${result.evidenceDir}`,
    "--redesign",
    "--provision",
    "--no-persist-provision",
  ]);
});

void test("P-4: refuses a protected project, a deploy hook and any production setting", () => {
  assert.match(
    refusals(() =>
      plan({
        specText: specText({
          provision: { github: { owner: "o" }, vercel: { project: "live-client-site" } },
        }),
      }),
    ).join("\n"),
    /protected Vercel project live-client-site/,
  );
  assert.match(
    refusals(() =>
      plan({
        specText: specText({
          provision: undefined,
          deploy: { github_repo: "o/r", vercel_project_id: "prj_live_client" },
        }),
      }),
    ).join("\n"),
    /protected Vercel project prj_live_client/,
  );
  assert.match(
    refusals(() =>
      plan({
        specText: specText({
          provision: undefined,
          deploy: { github_repo: "o/r", vercel_deploy_hook: "https://api.vercel.com/hook" },
        }),
      }),
    ).join("\n"),
    /deploy hook/,
  );
  assert.match(
    refusals(() => plan({ env: { ...PROTECTED, VERCEL_TARGET: "production" } })).join("\n"),
    /VERCEL_TARGET/,
  );
  assert.match(
    refusals(() => plan({ env: { ...PROTECTED, WEBSITE_BOT_ALLOW_PRODUCTION: "true" } })).join(
      "\n",
    ),
    /WEBSITE_BOT_ALLOW_PRODUCTION/,
  );
  assert.match(
    refusals(() =>
      plan({ env: { ...PROTECTED, CLIENT_VERCEL_PROJECT_ID: "prj_live_client" } }),
    ).join("\n"),
    /protected Vercel project prj_live_client/,
  );
});

void test("P-4: names exactly what is missing instead of guessing a target", () => {
  const reasons = refusals(() =>
    plan({ specText: specText({ provision: undefined }), env: {} }),
  ).join("\n");
  assert.match(reasons, /deploy\.github_repo/);
  assert.match(reasons, /provision\.github\.owner/);
  assert.match(reasons, /WEBSITE_BOT_PROTECTED_VERCEL_PROJECTS/);
});

void test("P-4: dry run (the default) runs preflight only, in the isolated run directory", async () => {
  const root = mkdtempSync(join(tmpdir(), "isolated-preview-"));
  try {
    const specPath = join(root, "spec.yaml");
    writeFileSync(specPath, specText());
    const calls: Array<{ args: string[]; env: Record<string, string | undefined> }> = [];
    const result = await runIsolatedPreview(
      [`--spec=${specPath}`, "--mode=publish-proof", `--work-root=${join(root, "runs")}`],
      { ...PROTECTED },
      {
        spawn: (args, env) => {
          calls.push({ args, env });
          return 0;
        },
        log: () => {},
      },
    );
    assert.equal(result.exitCode, 0);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].args.includes("--preflight-only"));
    assert.equal(calls[0].env.VERCEL_TARGET, "preview");
    assert.ok(existsSync(result.plan.specOut));
    const written = parse(readFileSync(result.plan.specOut, "utf-8")) as {
      assets: { sourceSite: { enabled: boolean } };
      market_research: string;
    };
    assert.equal(written.assets.sourceSite.enabled, false);
    assert.equal(written.market_research, "requested");
    // A second run never reuses the first run's directory.
    const again = await runIsolatedPreview(
      [`--spec=${specPath}`, "--mode=publish-proof", `--work-root=${join(root, "runs")}`],
      { ...PROTECTED },
      { spawn: () => 0, log: () => {} },
    );
    assert.notEqual(again.plan.runDir, result.plan.runDir);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("P-4 (Codex #407): the effective provisioning project is checked, defaults included", () => {
  // No vercel.project: provisioning uses the repository name as the project.
  assert.match(
    refusals(() =>
      plan({
        specText: specText({
          provision: { github: { owner: "o", repository: "live-client-site" }, vercel: {} },
        }),
      }),
    ).join("\n"),
    /protected Vercel project live-client-site/,
  );
  // No repository either: the default is <client_id slug>-site.
  assert.match(
    refusals(() =>
      plan({
        specText: specText({ provision: { github: { owner: "o" } } }),
        env: { WEBSITE_BOT_PROTECTED_VERCEL_PROJECTS: "example-client-site" },
      }),
    ).join("\n"),
    /protected Vercel project example-client-site/,
  );
});
