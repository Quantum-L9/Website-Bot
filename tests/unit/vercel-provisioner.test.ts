// L9_META: layer=source, role=tracked_file, status=active, version=1.1.0

import assert from "node:assert/strict";
import test from "node:test";
import type { FetchLike } from "../../src/provisioning/http.js";
import type {
  GitHubProvisioningResult,
  ProvisioningRequest,
} from "../../src/provisioning/types.js";
import {
  VercelProvisioner,
  VercelProvisioningError,
} from "../../src/provisioning/VercelProvisioner.js";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function headerOf(init: RequestInit | undefined, name: string): string | undefined {
  const headers = (init?.headers ?? {}) as Record<string, string>;
  return headers[name];
}

/** Vercel's answer to the policy PATCH: the project, carrying the policy it was sent. */
function policyApplied(init: RequestInit | undefined): Response {
  const { deploymentPolicy } = JSON.parse(String(init?.body)) as { deploymentPolicy: unknown };
  return json(200, { id: "prj_1", name: "acme-site", deploymentPolicy });
}

const repository: GitHubProvisioningResult = {
  provider: "github",
  created: true,
  repositoryId: "42",
  fullName: "Quantum-L9/acme-site",
  sourceBranch: "main",
  htmlUrl: "https://github.com/Quantum-L9/acme-site",
};

function request(): ProvisioningRequest {
  return {
    clientId: "acme",
    businessName: "Acme",
    specPath: "input.yaml",
    planOnly: false,
    persistDeployBlock: true,
    rollbackCreatedResources: true,
    github: {
      owner: "Quantum-L9",
      repository: "acme-site",
      visibility: "private",
      description: "Acme",
      sourceBranch: "main",
      publishCredentialRef: "env://GITHUB_SITE_TOKEN",
    },
    vercel: {
      project: "acme-site",
      environment: [
        {
          key: "PUBLIC_SITE_URL",
          valueRef: "env://ACME_SITE_URL",
          type: "encrypted",
          targets: ["production"],
        },
      ],
    },
    maintenance: { githubCredentialRef: "env://SEO_BOT_SITE_GITHUB_TOKEN" },
  };
}

void test("creates and links an Astro project, then upserts declared environment keys", async () => {
  process.env.ACME_SITE_URL = "https://acme.example";
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body as string | undefined });
    if (url.includes("/v9/projects/acme-site") && method === "GET")
      return json(404, { error: { message: "not found" } });
    if (url.endsWith("/v11/projects") && method === "POST")
      return json(201, {
        id: "prj_1",
        name: "acme-site",
        link: {
          type: "github",
          org: "Quantum-L9",
          repo: "acme-site",
          repoId: 42,
          productionBranch: "main",
        },
      });
    if (url.includes("/v10/projects/prj_1/env?upsert=true") && method === "POST")
      return json(201, { created: [], failed: [] });
    return json(500, { error: { message: `unexpected ${method} ${url}` } });
  };
  try {
    const result = await new VercelProvisioner(fetchImpl).provision(
      request(),
      repository,
      "vercel-token",
    );
    assert.equal(result.created, true);
    assert.deepEqual(result.environmentKeys, ["PUBLIC_SITE_URL"]);
    const create = calls.find((call) => call.url.endsWith("/v11/projects"));
    assert.deepEqual(JSON.parse(create?.body ?? "{}").gitRepository, {
      type: "github",
      repo: "Quantum-L9/acme-site",
    });
    const envCall = calls.find((call) => call.url.includes("/env?upsert=true"));
    assert.equal(JSON.parse(envCall?.body ?? "[]")[0].value, "https://acme.example");
    assert.equal(JSON.stringify(result).includes("https://acme.example"), false);
  } finally {
    delete process.env.ACME_SITE_URL;
  }
});

void test("authenticates and pins the Astro build contract on project creation and env upsert", async () => {
  process.env.ACME_SITE_URL = "https://acme.example";
  let createInit: RequestInit | undefined;
  let envInit: RequestInit | undefined;
  const fetchImpl: FetchLike = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.includes("/v9/projects/acme-site") && method === "GET")
      return json(404, { error: { message: "not found" } });
    if (url.endsWith("/v11/projects") && method === "POST") {
      createInit = init;
      return json(201, {
        id: "prj_1",
        name: "acme-site",
        link: {
          type: "github",
          org: "Quantum-L9",
          repo: "acme-site",
          repoId: 42,
          productionBranch: "main",
        },
      });
    }
    if (url.includes("/v10/projects/prj_1/env?upsert=true") && method === "POST") {
      envInit = init;
      return json(201, { created: [], failed: [] });
    }
    return json(500, { error: { message: `unexpected ${method} ${url}` } });
  };
  try {
    await new VercelProvisioner(fetchImpl).provision(request(), repository, "vercel-token");

    // Transport auth on both mutating calls.
    assert.equal(headerOf(createInit, "Authorization"), "Bearer vercel-token");
    assert.equal(headerOf(createInit, "Content-Type"), "application/json");
    assert.equal(headerOf(envInit, "Authorization"), "Bearer vercel-token");

    // Build contract — framework and the exact install/build/output commands.
    const createBody = JSON.parse(String(createInit?.body)) as Record<string, unknown>;
    assert.equal(createBody.framework, "astro");
    assert.equal(createBody.installCommand, "npm ci");
    assert.equal(createBody.buildCommand, "npm run build");
    assert.equal(createBody.outputDirectory, "dist");

    // Environment entries carry the authored type and targets.
    const envBody = JSON.parse(String(envInit?.body)) as Array<{
      key: string;
      type: string;
      target: string[];
    }>;
    assert.equal(envBody[0].key, "PUBLIC_SITE_URL");
    assert.equal(envBody[0].type, "encrypted");
    assert.deepEqual(envBody[0].target, ["production"]);
  } finally {
    delete process.env.ACME_SITE_URL;
  }
});

void test("rejects an existing project linked to another repository", async () => {
  const fetchImpl: FetchLike = async () =>
    json(200, {
      id: "prj_wrong",
      name: "acme-site",
      link: {
        type: "github",
        org: "Quantum-L9",
        repo: "other-site",
        repoId: 99,
        productionBranch: "main",
      },
    });
  await assert.rejects(
    new VercelProvisioner(fetchImpl).provision(
      { ...request(), vercel: { project: "acme-site", environment: [] } },
      repository,
      "token",
    ),
    /linked to Quantum-L9\/other-site/,
  );
});

void test("exposes a newly created project for compensation when environment convergence fails", async () => {
  process.env.ACME_SITE_URL = "https://acme.example";
  const fetchImpl: FetchLike = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.includes("/v9/projects/acme-site") && method === "GET")
      return json(404, { error: { message: "not found" } });
    if (url.endsWith("/v11/projects"))
      return json(201, {
        id: "prj_created",
        name: "acme-site",
        link: {
          type: "github",
          org: "Quantum-L9",
          repo: "acme-site",
          repoId: 42,
          productionBranch: "main",
        },
      });
    return json(500, { error: { message: "env write failed" } });
  };
  try {
    await assert.rejects(
      new VercelProvisioner(fetchImpl).provision(request(), repository, "token"),
      (error: unknown) =>
        error instanceof VercelProvisioningError && error.result?.created === true,
    );
  } finally {
    delete process.env.ACME_SITE_URL;
  }
});

const LINKED = {
  id: "prj_1",
  name: "acme-site",
  link: {
    type: "github",
    org: "Quantum-L9",
    repo: "acme-site",
    repoId: 42,
    productionBranch: "main",
  },
};
const PRODUCTION = { type: "system", target: "production" };
const PREVIEW = { type: "system", target: "preview" };

const FULL_TEAM = { id: "team_1", limited: false };
const UNVERIFIED =
  /^Provisioning did not disable Vercel's automatic Git deployments to production: .*Unless the site's vercel\.json sets git\.deploymentEnabled to false \(not checked here\), a push to main can deploy/;

interface PolicyWorld {
  project?: unknown;
  teamId?: string;
  /** Answers GET /v2/teams/team_1. */
  team?: () => Response;
  patch?: (init: RequestInit | undefined) => Response;
}

/** Provision against an existing project; returns the result, the PATCH bodies and the waits. */
async function provisionWithPolicy(world: PolicyWorld) {
  const patches: Array<{ deploymentPolicy: { [field: string]: unknown } }> = [];
  const waits: number[] = [];
  let teamReads = 0;
  const fetchImpl: FetchLike = async (input, init) => {
    if (String(input).endsWith("/v2/teams/team_1")) {
      teamReads += 1;
      return (world.team ?? (() => json(200, FULL_TEAM)))();
    }
    if ((init?.method ?? "GET") !== "PATCH")
      return json(200, { ...LINKED, deploymentPolicy: world.project });
    patches.push(JSON.parse(String(init?.body)));
    return (world.patch ?? policyApplied)(init);
  };
  const result = await new VercelProvisioner(fetchImpl, async (milliseconds) => {
    waits.push(milliseconds);
  }).provision(
    {
      ...request(),
      vercel: {
        project: "acme-site",
        environment: [],
        ...("teamId" in world ? { teamId: world.teamId } : { teamId: "team_1" }),
      },
    },
    repository,
    "token",
  );
  return { result, patches, waits, teamReads };
}

void test("takes only Git pushes away from production when neither project nor team has a rule", async () => {
  const { result, patches } = await provisionWithPolicy({ project: null });
  assert.equal(patches.length, 1);
  assert.deepEqual(patches[0], {
    deploymentPolicy: {
      deploymentSources: [
        {
          enabled: true,
          environments: [PRODUCTION],
          // VercelDeployStage deploys with a token (rest-api) or a project deploy hook.
          sources: ["cli", "deploy-hook", "integration", "rest-api", "v0"],
        },
      ],
    },
  });
  assert.equal(result.gitProductionDeployments, "blocked");
  assert.equal(result.gitPolicyDetail, undefined);
});

void test("an inherited team rule is never replaced, and one that blocks Git already is enough", async () => {
  const team = (rule: object) => () =>
    json(200, { ...FULL_TEAM, deploymentPolicy: { deploymentSources: [rule] } });
  const strict = await provisionWithPolicy({
    team: team({ enabled: true, environments: [PRODUCTION], sources: ["rest-api"] }),
  });
  assert.deepEqual(strict.patches, []);
  assert.equal(strict.result.gitProductionDeployments, "blocked");

  for (const rule of [
    { enabled: true, environments: [PRODUCTION], sources: ["git", "rest-api"] },
    { enabled: true, environments: [PREVIEW], sources: ["git"] },
    { enabled: false, environments: [PRODUCTION], sources: ["rest-api"] },
  ]) {
    const { result, patches } = await provisionWithPolicy({ team: team(rule) });
    assert.deepEqual(patches, [], JSON.stringify(rule));
    assert.equal(result.gitProductionDeployments, "not_blocked");
    assert.match(result.gitPolicyDetail ?? "", UNVERIFIED);
    assert.match(result.gitPolicyDetail ?? "", /the team has Deployment Sources rules/);
  }
});

void test("a team with only Git source rules keeps them: nothing is written on the project", async () => {
  const { result, patches } = await provisionWithPolicy({
    team: () =>
      json(200, {
        ...FULL_TEAM,
        deploymentPolicy: { gitSources: [{ enabled: true, environments: [PRODUCTION] }] },
      }),
  });
  assert.deepEqual(patches, []);
  assert.match(result.gitPolicyDetail ?? "", /the team has Deployment Sources rules/);
});

void test("a policy in a shape this code does not know never aborts provisioning", async () => {
  for (const rule of [{ enabled: true, sources: ["git"] }, "git"]) {
    const { result, patches } = await provisionWithPolicy({
      project: { deploymentSources: [rule] },
    });
    assert.deepEqual(patches, []);
    assert.equal(result.gitProductionDeployments, "not_blocked");
    assert.match(result.gitPolicyDetail ?? "", UNVERIFIED);
  }
});

void test("a team policy that cannot be read or proven complete means nothing is written", async () => {
  for (const world of [
    { teamId: undefined },
    { team: () => json(200, { id: "team_1", limited: true }) },
    { team: () => json(200, { id: "team_1" }) },
    { team: () => json(403, { error: { message: "no team access" } }) },
  ] satisfies PolicyWorld[]) {
    const { result, patches } = await provisionWithPolicy(world);
    assert.deepEqual(patches, []);
    assert.equal(result.gitProductionDeployments, "not_blocked");
    assert.match(result.gitPolicyDetail ?? "", UNVERIFIED);
  }
});

void test("a project's own rules only lose Git; a paused rule and an existing Git block are left alone", async () => {
  const gitSources = [{ enabled: true, environments: [PREVIEW], sources: [] }];
  const { patches, teamReads } = await provisionWithPolicy({
    project: {
      gitSources,
      deploymentSources: [
        { enabled: true, environments: [PRODUCTION, PREVIEW], sources: ["git", "rest-api"] },
      ],
    },
  });
  assert.equal(teamReads, 0, "removing a source from the project's own rule needs no team read");
  assert.deepEqual(patches[0]?.deploymentPolicy, {
    gitSources,
    deploymentSources: [
      { enabled: true, environments: [PREVIEW], sources: ["git", "rest-api"] },
      { enabled: true, environments: [PRODUCTION], sources: ["rest-api"] },
    ],
  });

  const rule = { environments: [PRODUCTION], sources: ["rest-api"] };
  const blocked = await provisionWithPolicy({
    project: { deploymentSources: [{ enabled: true, ...rule }] },
  });
  assert.deepEqual(blocked.patches, []);
  assert.equal(blocked.result.gitProductionDeployments, "blocked");

  const paused = await provisionWithPolicy({
    project: { deploymentSources: [{ enabled: false, ...rule }] },
  });
  assert.deepEqual(paused.patches, []);
  assert.match(paused.result.gitPolicyDetail ?? "", /paused Deployment Sources rule/);
});

void test("no answer to the advisory policy call aborts provisioning; only transient ones are retried", async () => {
  for (const status of [400, 401, 402, 403, 404, 409, 422]) {
    const { result, patches } = await provisionWithPolicy({
      patch: () => json(status, { error: { message: "requires an Owner" } }),
    });
    assert.equal(patches.length, 1, String(status));
    assert.equal(result.gitProductionDeployments, "not_blocked");
    assert.match(result.gitPolicyDetail ?? "", UNVERIFIED);
    assert.match(result.gitPolicyDetail ?? "", new RegExp(`${status}.*requires an Owner`));
  }
  for (const status of [429, 503]) {
    const { result, patches, waits } = await provisionWithPolicy({
      patch: () => json(status, { error: { message: "try later" } }),
    });
    assert.equal(patches.length, 3, String(status));
    assert.deepEqual(waits, [500, 1_000]);
    assert.equal(result.gitProductionDeployments, "not_blocked");
  }

  let calls = 0;
  const recovered = await provisionWithPolicy({
    patch: (init) => {
      calls += 1;
      return calls === 1
        ? new Response("{}", { status: 429, headers: { "retry-after": "2" } })
        : policyApplied(init);
    },
  });
  assert.deepEqual(recovered.waits, [2_000]);

  const patient = await provisionWithPolicy({
    patch: () => new Response("{}", { status: 429, headers: { "retry-after": "86400" } }),
  });
  assert.deepEqual(patient.waits, [30_000, 30_000], "Vercel cannot stall provisioning for a day");
  assert.equal(recovered.result.gitProductionDeployments, "blocked");

  const ignored = await provisionWithPolicy({ patch: () => json(200, LINKED) });
  assert.equal(ignored.result.gitProductionDeployments, "not_blocked");
});

void test("an authentication failure of a call provisioning needs stays fatal", async () => {
  await assert.rejects(
    new VercelProvisioner(async () => json(401, { error: { message: "bad token" } })).provision(
      request(),
      repository,
      "token",
    ),
    /401.*bad token/,
  );
});
