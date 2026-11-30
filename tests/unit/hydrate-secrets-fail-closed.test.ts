// L9_META: layer=test, role=secrets_hydration_contract, status=active, version=1.0.0
//
// Campaign 8 RC7 / WB-5a: every secret-reading entry point hydrates from Infisical first,
// and with a bootstrap set it fails closed with a typed error naming Infisical when the
// vault cannot be reached. No live Infisical call: the helper tests inject the loader,
// and the entry-point tests point the SDK at a closed loopback port.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertSecureServiceUrl,
  hydratedSecretNames,
  hydrateSecretsIfConfigured,
  InfisicalHydrationError,
} from "../../scripts/lib/hydrate-secrets.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const BOOTSTRAP = {
  INFISICAL_CLIENT_ID: "client-id-fixture",
  INFISICAL_CLIENT_SECRET: "client-secret-fixture-value",
  INFISICAL_PROJECT_ID: "project-fixture",
};

function isHydrationError(reason: string, pattern = /Infisical/) {
  return (error: unknown) =>
    error instanceof InfisicalHydrationError &&
    error.code === "INFISICAL_HYDRATION_FAILED" &&
    error.reason === reason &&
    pattern.test(error.message);
}

void test("H1 with no bootstrap set, local behaviour is unchanged", async () => {
  const env = { DEEPSEEK_API_KEY: "local" } as NodeJS.ProcessEnv;
  let calls = 0;
  const meta = await hydrateSecretsIfConfigured(
    {},
    {
      env,
      loadSecrets: async () => {
        calls++;
        return { loaded: false };
      },
    },
  );
  assert.deepEqual(meta, { bootstrap_present: false, source_mode: "process_env_only" });
  assert.equal(calls, 1);
  assert.equal(env.DEEPSEEK_API_KEY, "local");
});

void test("H2 a partial bootstrap fails closed before the vault is called", async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      hydrateSecretsIfConfigured(
        {},
        {
          env: { INFISICAL_CLIENT_ID: "x" } as NodeJS.ProcessEnv,
          loadSecrets: async () => {
            calls++;
            return { loaded: true };
          },
        },
      ),
    isHydrationError("partial_bootstrap", /INFISICAL_CLIENT_SECRET, INFISICAL_PROJECT_ID/),
  );
  assert.equal(calls, 0);
});

void test("H3 a login or fetch failure with the bootstrap set stops with a typed error", async () => {
  let required: unknown;
  await assert.rejects(
    () =>
      hydrateSecretsIfConfigured(
        {},
        {
          env: { ...BOOTSTRAP } as NodeJS.ProcessEnv,
          loadSecrets: async (options) => {
            required = options.required;
            throw new Error(`401 for client-secret-fixture-value at login`);
          },
        },
      ),
    (error: unknown) =>
      isHydrationError("vault_unreachable", /Infisical secret load failed/)(error) &&
      !(error as Error).message.includes("client-secret-fixture-value"),
  );
  assert.equal(required, true, "a configured vault is required");
  await assert.rejects(
    () =>
      hydrateSecretsIfConfigured(
        {},
        {
          env: { ...BOOTSTRAP } as NodeJS.ProcessEnv,
          loadSecrets: async () => ({ loaded: false }),
        },
      ),
    isHydrationError("vault_unreachable"),
  );
});

void test("H4 a successful load records the hydrated names, never their values", async () => {
  const env = { ...BOOTSTRAP, ALREADY_SET: "caller" } as NodeJS.ProcessEnv;
  const meta = await hydrateSecretsIfConfigured(
    {},
    {
      env,
      loadSecrets: async () => {
        env.WB5A_FIXTURE_SECRET = "vault-value";
        return { loaded: true };
      },
    },
  );
  assert.deepEqual(meta, { bootstrap_present: true, source_mode: "infisical_hydrated" });
  assert.ok(hydratedSecretNames().includes("WB5A_FIXTURE_SECRET"));
  assert.ok(!hydratedSecretNames().includes("ALREADY_SET"));
  assert.ok(!hydratedSecretNames().some((name) => name.includes("vault-value")));
});

void test("H5 INFISICAL_SITE_URL must be https and SEO_BOT_URL https or loopback http", async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      hydrateSecretsIfConfigured(
        {},
        {
          env: { ...BOOTSTRAP, INFISICAL_SITE_URL: "http://vault.example" } as NodeJS.ProcessEnv,
          loadSecrets: async () => {
            calls++;
            return { loaded: true };
          },
        },
      ),
    isHydrationError("insecure_url", /INFISICAL_SITE_URL must be an https/),
  );
  assert.equal(calls, 0);
  assert.throws(
    () =>
      assertSecureServiceUrl("INFISICAL_SITE_URL", "http://127.0.0.1:8080", {
        allowLoopbackHttp: false,
      }),
    isHydrationError("insecure_url", /INFISICAL_SITE_URL/),
  );
  const seo = { allowLoopbackHttp: true };
  assert.doesNotThrow(() => assertSecureServiceUrl("SEO_BOT_URL", "https://seo.example", seo));
  assert.doesNotThrow(() => assertSecureServiceUrl("SEO_BOT_URL", "http://127.0.0.1:3000", seo));
  assert.doesNotThrow(() => assertSecureServiceUrl("SEO_BOT_URL", "http://localhost:3000", seo));
  for (const bad of ["http://seo.example", "ftp://seo.example", "not a url"]) {
    assert.throws(
      () => assertSecureServiceUrl("SEO_BOT_URL", bad, seo),
      isHydrationError("insecure_url", /SEO_BOT_URL/),
      bad,
    );
  }
  // A vault-supplied SEO_BOT_URL is checked after hydration.
  const env = { ...BOOTSTRAP } as NodeJS.ProcessEnv;
  await assert.rejects(
    () =>
      hydrateSecretsIfConfigured(
        {},
        {
          env,
          loadSecrets: async () => {
            env.SEO_BOT_URL = "http://seo.example";
            return { loaded: true };
          },
        },
      ),
    isHydrationError("insecure_url", /SEO_BOT_URL/),
  );
});

// Every owned entry point that reads secrets. Each must stop on hydration before it reads
// anything else: with no spec, no flags and no other variables, a script that read its own
// inputs first would fail with a different message.
const ENTRY_POINTS: Array<{ script: string; args: string[] }> = [
  { script: "scripts/provision-client.ts", args: [] },
  { script: "scripts/generate-spec.ts", args: [] },
  { script: "scripts/campaign.ts", args: [] },
  { script: "scripts/run-disposable-site-factory-e2e.ts", args: [] },
  { script: "scripts/recursive/recursive-cli.ts", args: ["status"] },
  { script: "scripts/verify-secrets-live.mjs", args: [] },
  { script: "scripts/verify-launch-env.mjs", args: [] },
  { script: "scripts/verify-deploy-secrets.mjs", args: [] },
];

function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    L9_MEMORY_MODE: "disabled",
  };
  // Loopback only: no proxy may carry the probe off the machine.
  env.NO_PROXY = "127.0.0.1,localhost";
  env.no_proxy = env.NO_PROXY;
  return { ...env, ...extra };
}

interface RunResult {
  status: number | null;
  output: string;
}

/** Run one entry point to completion (async, so the slow vault probes run in parallel). */
function run(script: string, args: string[], env: NodeJS.ProcessEnv): Promise<RunResult> {
  const runner = script.endsWith(".ts") ? ["--import", "tsx", script] : [script];
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [...runner, ...args], { cwd: REPO_ROOT, env });
    let output = "";
    child.stdout.on("data", (chunk) => (output += String(chunk)));
    child.stderr.on("data", (chunk) => (output += String(chunk)));
    const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
    child.on("close", (status) => {
      clearTimeout(timer);
      resolveRun({ status, output });
    });
  });
}

void test("H6 every entry point fails closed on an unreachable vault", {
  concurrency: true,
}, async (t) => {
  // The vault is a closed loopback port: the SDK's own login retries make each probe
  // take seconds, so the entry points run concurrently.
  await Promise.all(
    ENTRY_POINTS.map(({ script, args }) =>
      t.test(script, async () => {
        const { status, output } = await run(
          script,
          args,
          childEnv({ ...BOOTSTRAP, INFISICAL_SITE_URL: "https://127.0.0.1:1" }),
        );
        assert.notEqual(status, 0, `${script} must exit non-zero:\n${output.slice(0, 2000)}`);
        assert.match(
          output,
          /InfisicalHydrationError|Infisical secret load failed/,
          output.slice(0, 2000),
        );
        assert.doesNotMatch(output, /client-secret-fixture-value/);
      }),
    ),
  );
});

void test("H7 every entry point fails closed on a partial bootstrap", {
  concurrency: true,
}, async (t) => {
  await Promise.all(
    ENTRY_POINTS.map(({ script, args }) =>
      t.test(script, async () => {
        const { status, output } = await run(
          script,
          args,
          childEnv({ INFISICAL_CLIENT_ID: "client-id-fixture" }),
        );
        assert.notEqual(status, 0, output.slice(0, 2000));
        assert.match(output, /Infisical bootstrap is incomplete/, output.slice(0, 2000));
      }),
    ),
  );
});
