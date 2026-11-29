// L9_META: layer=test, role=client_site_env_policy_contract, status=active, version=1.0.0
//
// Campaign 8 RC7 / WB-5a: provisioning pushes only allow-listed client-site variables into
// a client's Vercel project. A bot secret is refused under any target key, PUBLIC_ names
// included, before any provider call. The Vercel API is a capturing fetch: no network.

import assert from "node:assert/strict";
import test from "node:test";
import { ProvisioningCoordinator } from "../../src/provisioning/ProvisioningCoordinator.js";
import type { ProvisioningRequest } from "../../src/provisioning/types.js";
import {
  assertClientSiteEnvironment,
  CLIENT_SITE_ENV_ALLOWLIST,
  ClientEnvironmentPolicyError,
  VercelProvisioner,
} from "../../src/provisioning/VercelProvisioner.js";
import { BOT_SECRET_NAMES, isBotSecretName } from "../../src/services/bot-secrets.js";

type EnvItem = ProvisioningRequest["vercel"]["environment"][number];

function item(key: string, source: string): EnvItem {
  return {
    key,
    valueRef: `env://${source}`,
    type: "encrypted",
    targets: ["production"],
  } as EnvItem;
}

const refused = (pattern: RegExp) => (error: unknown) =>
  error instanceof ClientEnvironmentPolicyError &&
  error.code === "CLIENT_ENV_NOT_ALLOWED" &&
  pattern.test(error.message);

void test("A1 a spec asking to push env://DEEPSEEK_API_KEY is refused under any target key", () => {
  for (const key of ["DEEPSEEK_API_KEY", "PUBLIC_SITE_URL", "PUBLIC_DEEPSEEK", "SITE_CONFIG"]) {
    assert.throws(
      () => assertClientSiteEnvironment([item(key, "DEEPSEEK_API_KEY")], {}),
      refused(/env:\/\/DEEPSEEK_API_KEY: a bot secret is never pushed/),
      key,
    );
  }
});

void test("A2 every catalogued bot secret, and every bot-plane prefix, is refused", () => {
  const sources = [
    ...BOT_SECRET_NAMES,
    "INFISICAL_CLIENT_SECRET",
    "INFISICAL_CLIENT_ID",
    "INFISICAL_PROJECT_ID",
    "GITHUB_ANYTHING",
    "VERCEL_TEAM_TOKEN",
    "SEO_BOT_URL",
    "CLIENT_API_KEY",
    "ACME_STRIPE_SECRET",
  ];
  for (const source of sources) {
    assert.ok(isBotSecretName(source), source);
    // Even an operator allow-list entry for the target key cannot admit a bot secret.
    assert.throws(
      () =>
        assertClientSiteEnvironment([item("PUBLIC_X", source)], {
          PROVISION_CLIENT_ENV_ALLOWLIST: "PUBLIC_X",
        }),
      refused(/bot secret/),
      source,
    );
  }
});

void test("A3 only allow-listed client-site variables are set; operators can name more", () => {
  for (const key of CLIENT_SITE_ENV_ALLOWLIST) {
    assert.doesNotThrow(() => assertClientSiteEnvironment([item(key, "ACME_SITE_URL")], {}));
  }
  assert.throws(
    () => assertClientSiteEnvironment([item("PUBLIC_BOOKING_URL", "ACME_BOOKING_URL")], {}),
    refused(/PUBLIC_BOOKING_URL: not an allow-listed client-site variable/),
  );
  assert.doesNotThrow(() =>
    assertClientSiteEnvironment([item("PUBLIC_BOOKING_URL", "ACME_BOOKING_URL")], {
      PROVISION_CLIENT_ENV_ALLOWLIST: "OTHER, PUBLIC_BOOKING_URL",
    }),
  );
});

void test("A4 a target key naming a bot credential is refused", () => {
  assert.throws(
    () => assertClientSiteEnvironment([item("VERCEL_TOKEN", "ACME_SITE_URL")], {}),
    refused(/target key names a bot credential/),
  );
  assert.throws(
    () =>
      assertClientSiteEnvironment([item("PUBLIC_API_KEY", "ACME_SITE_URL")], {
        PROVISION_CLIENT_ENV_ALLOWLIST: "PUBLIC_API_KEY",
      }),
    refused(/target key names a bot credential/),
  );
});

function request(environment: EnvItem[], planOnly = false): ProvisioningRequest {
  return {
    clientId: "acme",
    specPath: "examples/provisioning/domain-spec.provisioning.example.yaml",
    planOnly,
    persistDeployBlock: false,
    rollbackCreatedResources: false,
    github: {
      owner: "acme",
      repository: "acme-site",
      visibility: "private",
      sourceBranch: "main",
      publishCredentialRef: "env://GITHUB_SITE_TOKEN",
    },
    vercel: { project: "acme-site", environment },
    maintenance: { githubCredentialRef: "env://SEO_BOT_SITE_GITHUB_TOKEN" },
  } as unknown as ProvisioningRequest;
}

void test("A5 the coordinator refuses before any plan, receipt or provider call", async () => {
  let providerCalls = 0;
  const counting = {
    provision: async () => {
      providerCalls++;
      throw new Error("must not be reached");
    },
  };
  const coordinator = new ProvisioningCoordinator(
    counting as never,
    counting as never,
    counting as never,
  );
  for (const planOnly of [true, false]) {
    await assert.rejects(
      () => coordinator.provision(request([item("PUBLIC_SITE_URL", "DEEPSEEK_API_KEY")], planOnly)),
      refused(/DEEPSEEK_API_KEY/),
    );
  }
  assert.equal(providerCalls, 0);
});

void test("A6 an allow-listed variable holding a bot secret's value is refused at the push", async () => {
  const saved = { key: process.env.DEEPSEEK_API_KEY, site: process.env.CLIENT_PUBLIC_SITE_URL };
  process.env.DEEPSEEK_API_KEY = "sk-wb5a-fixture-not-a-key";
  process.env.CLIENT_PUBLIC_SITE_URL = "sk-wb5a-fixture-not-a-key";
  const bodies: string[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(String(init?.body ?? ""));
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const provisioner = new VercelProvisioner(fetchImpl) as unknown as {
      upsertEnvironment(
        projectId: string,
        request: ProvisioningRequest,
        token: string,
      ): Promise<void>;
    };
    await assert.rejects(
      () =>
        provisioner.upsertEnvironment(
          "prj_1",
          request([item("PUBLIC_SITE_URL", "CLIENT_PUBLIC_SITE_URL")]),
          "vercel-token-fixture",
        ),
      (error: unknown) =>
        refused(/resolves to the value of bot secret DEEPSEEK_API_KEY/)(error) &&
        !(error as Error).message.includes("sk-wb5a-fixture-not-a-key"),
    );
    assert.equal(bodies.length, 0, "nothing is sent to Vercel");
  } finally {
    if (saved.key === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = saved.key;
    if (saved.site === undefined) delete process.env.CLIENT_PUBLIC_SITE_URL;
    else process.env.CLIENT_PUBLIC_SITE_URL = saved.site;
  }
});

void test("A7 an allow-listed client-site variable is pushed unchanged", async () => {
  const saved = process.env.CLIENT_PUBLIC_SITE_URL;
  process.env.CLIENT_PUBLIC_SITE_URL = "https://acme.example";
  const bodies: string[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(String(init?.body ?? ""));
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const provisioner = new VercelProvisioner(fetchImpl) as unknown as {
      upsertEnvironment(
        projectId: string,
        request: ProvisioningRequest,
        token: string,
      ): Promise<void>;
    };
    await provisioner.upsertEnvironment(
      "prj_1",
      request([item("PUBLIC_SITE_URL", "CLIENT_PUBLIC_SITE_URL")]),
      "vercel-token-fixture",
    );
    assert.equal(bodies.length, 1);
    const [sent] = JSON.parse(bodies[0]) as Array<{ key: string; value: string }>;
    assert.deepEqual([sent.key, sent.value], ["PUBLIC_SITE_URL", "https://acme.example"]);
  } finally {
    if (saved === undefined) delete process.env.CLIENT_PUBLIC_SITE_URL;
    else process.env.CLIENT_PUBLIC_SITE_URL = saved;
  }
});
