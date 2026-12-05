// L9_META: layer=test, role=preflight_publish_target_exactness, status=active, version=1.0.0
//
// Campaign 10 P-4: preflight names exactly what a publishing run is missing,
// item by item, never a summary like "no target".

import assert from "node:assert/strict";
import test from "node:test";
import type { DomainSpec } from "../../src/pipeline/BuildContext.js";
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
  for (const source of [
    "deploy.vercel_project_id",
    "deploy.vercel_deploy_hook",
    "CLIENT_VERCEL_PROJECT_ID",
    "CLIENT_VERCEL_DEPLOY_HOOK",
    "provision",
  ])
    assert.ok(project.detail.includes(source), `${source} in: ${project.detail}`);
});
