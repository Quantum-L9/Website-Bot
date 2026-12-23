// L9_META: layer=test, role=preflight_publish_target_exactness, status=active, version=1.0.0
//
// Campaign 10 P-4: preflight names exactly what a publishing run is missing,
// item by item, never a summary like "no target".

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";
import type { DomainSpec } from "../../src/pipeline/BuildContext.js";
import { gitDeploymentWarnings } from "../../src/pipeline/deployHook.js";
import { checkPublish } from "../../src/preflight/checks.js";
import type { PreflightOptions } from "../../src/preflight/types.js";

function spec(extra: Partial<DomainSpec> = {}): DomainSpec {
  return { client_id: "example", business_name: "Example", ...extra } as unknown as DomainSpec;
}

function options(
  mode: PreflightOptions["mode"],
  env: Record<string, string> = {},
): PreflightOptions {
  return { mode, env } as unknown as PreflightOptions;
}

function result(checks: ReturnType<typeof checkPublish>, name: string) {
  const found = checks.find((check) => check.name === name);
  assert.ok(found, name);
  return found;
}

void test("P-4: no deploy and no provision block names both ways to supply a target", () => {
  const target = result(checkPublish(spec(), options("publish-proof")), "publish.target");
  assert.equal(target.status, "FAIL");
  assert.match(target.detail, /deploy\.github_repo/);
  assert.match(target.detail, /provision\.github\.owner/);
});

void test("P-4: an incomplete provision or deploy block names the exact missing field", () => {
  const provision = result(
    checkPublish(
      spec({ provision: { github: {}, vercel: {} } } as unknown as Partial<DomainSpec>),
      options("publish-proof"),
    ),
    "publish.target",
  );
  assert.equal(provision.status, "FAIL");
  assert.match(provision.detail, /provision\.github\.owner/);
  const deploy = result(
    checkPublish(
      spec({ deploy: { github_repo: " " } } as unknown as Partial<DomainSpec>),
      options("publish-proof"),
    ),
    "publish.target",
  );
  assert.equal(deploy.status, "FAIL");
  assert.match(deploy.detail, /deploy\.github_repo/);
});

void test("P-4: a complete provision block passes the target check", () => {
  const target = result(
    checkPublish(
      spec({
        provision: { github: { owner: "example-org" }, vercel: { project: "example-preview" } },
      } as unknown as Partial<DomainSpec>),
      options("publish-proof"),
    ),
    "publish.target",
  );
  assert.equal(target.status, "PASS");
});

void test("P-4: end-to-end without a Vercel project lists every accepted source", () => {
  const checks = checkPublish(
    spec({ deploy: { github_repo: "example-org/site" } } as unknown as Partial<DomainSpec>),
    options("end-to-end", { GITHUB_SITE_TOKEN: "t" }),
  );
  const project = result(checks, "vercel.project");
  assert.equal(project.status, "FAIL");
  for (const source of ["deploy.vercel_project_id", "CLIENT_VERCEL_PROJECT_ID", "provision"])
    assert.ok(project.detail.includes(source), `${source} in: ${project.detail}`);
});

void test("a deploy hook alone is refused; beside a project id it is a warning that names the setting", () => {
  const hook = "https://api.vercel.com/v1/integrations/deploy/prj_x/abc";
  const project = (deploy: object, env: Record<string, string> = {}) =>
    result(
      checkPublish(
        spec({
          deploy: { github_repo: "example-org/site", ...deploy },
        } as unknown as Partial<DomainSpec>),
        options("end-to-end", env),
      ),
      "vercel.project",
    );
  for (const alone of [
    project({ vercel_deploy_hook: hook }),
    project({}, { CLIENT_VERCEL_DEPLOY_HOOK: hook }),
  ]) {
    assert.equal(alone.status, "FAIL");
    assert.match(alone.detail, /without a Vercel project id/);
    assert.match(alone.remediation ?? "", /CLIENT_VERCEL_PROJECT_ID/);
  }
  const both = project({ vercel_project_id: "prj_x", vercel_deploy_hook: hook });
  assert.equal(both.status, "WARN");
  assert.match(both.detail, /git\.deploymentEnabled: false/);
  assert.doesNotMatch(both.detail, /integrations\/deploy/, "the hook URL is a secret");
  assert.equal(project({ vercel_project_id: "prj_x" }).status, "PASS");
  // An unset repository secret reaches the environment as an empty string.
  assert.equal(
    project({ vercel_project_id: "prj_x" }, { CLIENT_VERCEL_DEPLOY_HOOK: "" }).status,
    "PASS",
  );
});

void test("a client that relies on Git deployments or SEO-Bot's hook is told which setting is off", () => {
  const warn = (options: Partial<Parameters<typeof gitDeploymentWarnings>[0]>) =>
    gitDeploymentWarnings({
      mode: "end-to-end",
      seoBotHookRef: false,
      vercelToken: true,
      ...options,
    });
  assert.deepEqual(warn({}), []);
  const [hook, ...rest] = warn({ seoBotHookRef: true });
  assert.deepEqual(rest, []);
  assert.match(hook ?? "", /seo_bot_vercel_deploy_hook_ref.*git\.deploymentEnabled: false/);
  assert.match(hook ?? "", /does not document whether/, "it claims neither outcome");
  const [git] = warn({ mode: "publish-proof", vercelToken: false });
  assert.match(git ?? "", /VERCEL_TOKEN is not set.*git\.deploymentEnabled: false/);
  assert.deepEqual(warn({ mode: "publish-proof" }), [], "with a token this run deploys it");
  for (const mode of ["plan", "local-proof"] as const)
    assert.deepEqual(warn({ mode, seoBotHookRef: true, vercelToken: false }), [], mode);
});

/** The CLI, stopped before its first stage: a COPY build cannot use this request, so no plan is built. */
function pipeline(mode: string, deploy: object, env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "deploy-hook-"));
  try {
    const base = parse(readFileSync("fixtures/ci-test-spec.yaml", "utf8")) as object;
    writeFileSync(join(dir, "spec.yaml"), stringify({ ...base, deploy }));
    const run = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "scripts/run-pipeline.ts",
        `--mode=${mode}`,
        `--spec=${join(dir, "spec.yaml")}`,
        `--evidence-dir=${join(dir, "evidence")}`,
        `--output-dir=${join(dir, "site")}`,
        "--compile-request=semantic/sce-gdr-02/ci-test-client.v1.compile-request.yaml",
      ],
      {
        encoding: "utf8",
        env: {
          PATH: process.env.PATH ?? "",
          HOME: dir,
          DEEPSEEK_API_KEY: "fake",
          L9_MEMORY_MODE: "disabled",
          ...env,
        },
      },
    );
    return { status: run.status, output: `${run.stdout}${run.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

void test("the pipeline refuses a hook without a project id, and warns, before its first stage", () => {
  const site = { github_repo: "example-org/site", github_repo_id: "1" };
  const vercel_deploy_hook = "https://api.vercel.com/v1/integrations/deploy/prj_x/abc";
  const alone = pipeline("end-to-end", { ...site, vercel_deploy_hook }, { VERCEL_TOKEN: "fake" });
  assert.notEqual(alone.status, 0);
  assert.match(alone.output, /\[deploy\] a deploy hook is set without a Vercel project id/);
  assert.doesNotMatch(alone.output, /BUILD_INTENT_REQUIRED|integrations\/deploy/);

  const told = pipeline(
    "publish-proof",
    {
      ...site,
      vercel_project_id: "prj_x",
      seo_bot_vercel_deploy_hook_ref: "env://SEO_BOT_SITE_VERCEL_DEPLOY_HOOK",
    },
    {},
  );
  assert.match(told.output, /\[deploy\] deploy\.seo_bot_vercel_deploy_hook_ref/);
  assert.match(told.output, /\[deploy\] VERCEL_TOKEN is not set/);
  assert.match(told.output, /BUILD_INTENT_REQUIRED/, "the warnings refuse nothing; this stops it");
});
