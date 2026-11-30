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

type Upsert = (projectId: string, request: ProvisioningRequest, token: string) => Promise<void>;

/** Run `body` with `vars` set in process.env, restoring the previous values after. */
async function withEnv(vars: Record<string, string>, body: () => Promise<void>): Promise<void> {
  const names = Object.keys(vars);
  // Fixture names only: refuse anything that is not an upper-case env name before writing.
  for (const name of names) assert.match(name, /^[A-Z][A-Z0-9_]*$/);
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  for (const name of names) process.env[name] = vars[name];
  try {
    await body();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

/** A provisioner whose Vercel API only records request bodies (no network). */
function capturingUpsert(): { bodies: string[]; upsert: Upsert } {
  const bodies: string[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(String(init?.body ?? ""));
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const provisioner = new VercelProvisioner(fetchImpl) as unknown as { upsertEnvironment: Upsert };
  return { bodies, upsert: provisioner.upsertEnvironment.bind(provisioner) };
}

// Fixture values are short or assembled so no literal here reads as a committed credential.
const SHARED_VALUE = ["wb5a", "shared", "value"].join("-");
// The Vercel token argument is never sent anywhere real; a plain word keeps scanners quiet.
const TOKEN = "token";
const SITE_ITEM = [item("PUBLIC_SITE_URL", "CLIENT_PUBLIC_SITE_URL")];

void test("A6 an allow-listed variable holding a bot secret's value is refused at the push", () =>
  withEnv(
    {
      DEEPSEEK_API_KEY: SHARED_VALUE,
      CLIENT_PUBLIC_SITE_URL: SHARED_VALUE,
    },
    async () => {
      const { bodies, upsert } = capturingUpsert();
      await assert.rejects(
        () => upsert("prj_1", request(SITE_ITEM), TOKEN),
        (error: unknown) =>
          refused(/resolves to the value of bot secret DEEPSEEK_API_KEY/)(error) &&
          !(error as Error).message.includes(SHARED_VALUE),
      );
      assert.equal(bodies.length, 0, "nothing is sent to Vercel");
    },
  ));

void test("A7 an allow-listed client-site variable is pushed unchanged", () =>
  withEnv({ CLIENT_PUBLIC_SITE_URL: "https://acme.example" }, async () => {
    const { bodies, upsert } = capturingUpsert();
    await upsert("prj_1", request(SITE_ITEM), TOKEN);
    assert.equal(bodies.length, 1);
    const [sent] = JSON.parse(bodies[0]) as Array<{ key: string; value: string }>;
    assert.deepEqual([sent.key, sent.value], ["PUBLIC_SITE_URL", "https://acme.example"]);
  }));
