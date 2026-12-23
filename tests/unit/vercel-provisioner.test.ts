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
    if (url.endsWith("/v9/projects/prj_1") && method === "PATCH") return policyApplied(init);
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
    if (url.endsWith("/v9/projects/prj_1") && method === "PATCH") return policyApplied(init);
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
    if (method === "PATCH") return policyApplied(init);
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

/** Provision against an existing project carrying `policy`; returns the result and the PATCH bodies. */
async function provisionWithPolicy(
  policy: unknown,
  answer: (init: RequestInit | undefined) => Response = policyApplied,
) {
  const patches: Array<{ deploymentPolicy: { [field: string]: unknown } }> = [];
  const fetchImpl: FetchLike = async (_input, init) => {
    if ((init?.method ?? "GET") !== "PATCH")
      return json(200, { ...LINKED, deploymentPolicy: policy });
    patches.push(JSON.parse(String(init?.body)));
    return answer(init);
  };
  const result = await new VercelProvisioner(fetchImpl).provision(
    { ...request(), vercel: { project: "acme-site", environment: [] } },
    repository,
    "token",
  );
  return { result, patches };
}

void test("takes only Git pushes away from production: the API and deploy-hook triggers stay allowed", async () => {
  const { result, patches } = await provisionWithPolicy(null);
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

void test("keeps the project's other deployment rules and leaves an existing Git block alone", async () => {
  const gitSources = [{ enabled: true, environments: [PREVIEW], sources: [] }];
  const { patches } = await provisionWithPolicy({
    gitSources,
    deploymentSources: [
      { enabled: true, environments: [PRODUCTION, PREVIEW], sources: ["git", "rest-api"] },
    ],
  });
  assert.deepEqual(patches[0]?.deploymentPolicy, {
    gitSources,
    deploymentSources: [
      { enabled: true, environments: [PREVIEW], sources: ["git", "rest-api"] },
      { enabled: true, environments: [PRODUCTION], sources: ["rest-api"] },
    ],
  });

  const blocked = await provisionWithPolicy({
    deploymentSources: [{ enabled: true, environments: [PRODUCTION], sources: ["rest-api"] }],
  });
  assert.deepEqual(blocked.patches, []);
  assert.equal(blocked.result.gitProductionDeployments, "blocked");
});

void test("a plan or token without deployment policies is recorded, and any other failure is refused", async () => {
  const { result } = await provisionWithPolicy(null, () =>
    json(403, { error: { message: "requires an Owner" } }),
  );
  assert.equal(result.gitProductionDeployments, "not_blocked");
  assert.match(result.gitPolicyDetail ?? "", /403.*requires an Owner/);

  const ignored = await provisionWithPolicy(null, () => json(200, LINKED));
  assert.equal(ignored.result.gitProductionDeployments, "not_blocked");

  await assert.rejects(
    provisionWithPolicy(null, () => json(500, { error: { message: "unavailable" } })),
    VercelProvisioningError,
  );
});
