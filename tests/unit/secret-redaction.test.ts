// L9_META: layer=test, role=held_secret_redaction_contract, status=active, version=1.0.0
//
// Campaign 8 RC7 / WB-5a: a bare secret value in free text is redacted by the value the
// process holds, not only by key name or token shape. Fixture values only; none is real.

import assert from "node:assert/strict";
import test from "node:test";
import { hydrateSecretsIfConfigured } from "../../scripts/lib/hydrate-secrets.mjs";
import { sanitizeEvidenceText } from "../../src/pipeline/evidence/EvidenceCanonicalizer.js";
import {
  heldSecretValues,
  hydratedSecretNameRegistry,
  REDACTED,
  redactHeldSecrets,
  redactHeldSecretsDeep,
} from "../../src/services/secret-redaction.js";

// Deliberately shaped so the key-name/token-pattern canonicalizer does not catch it.
const BARE_KEY = "wb5afixturewb5afixturewb5afixture";

void test("R1 a bare bot-secret value in free text is redacted", () => {
  const env = { DEEPSEEK_API_KEY: BARE_KEY } as NodeJS.ProcessEnv;
  const text = `provider rejected credential ${BARE_KEY} for stage content-generation`;
  // The existing pattern-based sanitizer leaves it: this is the gap the helper closes.
  assert.ok(sanitizeEvidenceText(text).includes(BARE_KEY));
  const redacted = redactHeldSecrets(text, heldSecretValues({ env, hydratedNames: [] }));
  assert.equal(redacted, `provider rejected credential ${REDACTED} for stage content-generation`);
});

void test("R2 URL-encoded occurrences and every catalogued secret are redacted", () => {
  const env = {
    VERCEL_TOKEN: "vercel+token/fixture=value",
    INFISICAL_CLIENT_SECRET: "infisical-secret-fixture",
    SEO_BOT_API_KEY: "seo-bot-key-fixture",
  } as NodeJS.ProcessEnv;
  const values = heldSecretValues({ env, hydratedNames: [] });
  const text = `GET https://api.example/x?t=${encodeURIComponent("vercel+token/fixture=value")} infisical-secret-fixture seo-bot-key-fixture`;
  const out = redactHeldSecrets(text, values);
  for (const value of Object.values(env)) {
    assert.ok(!out.includes(String(value)), String(value));
    assert.ok(!out.includes(encodeURIComponent(String(value))));
  }
});

void test("R3 vault-hydrated values are redacted; public and short values are not", () => {
  const env = {
    CLIENT_CRM_WEBHOOK: "https://hooks.example/abc123secretpath",
    PUBLIC_SITE_URL: "https://acme.example",
    FEATURE_FLAG: "true",
    UNRELATED: "not-from-the-vault-value",
  } as NodeJS.ProcessEnv;
  const values = heldSecretValues({
    env,
    hydratedNames: ["CLIENT_CRM_WEBHOOK", "PUBLIC_SITE_URL", "FEATURE_FLAG"],
  });
  const text = `posted to https://hooks.example/abc123secretpath from https://acme.example (flag true) not-from-the-vault-value`;
  assert.equal(
    redactHeldSecrets(text, values),
    `posted to ${REDACTED} from https://acme.example (flag true) not-from-the-vault-value`,
  );
});

void test("R4 the hydrate helper feeds the redaction registry by name", async () => {
  const env = {
    INFISICAL_CLIENT_ID: "client-id-fixture",
    INFISICAL_CLIENT_SECRET: "client-secret-fixture",
    INFISICAL_PROJECT_ID: "project-fixture",
  } as NodeJS.ProcessEnv;
  await hydrateSecretsIfConfigured(
    {},
    {
      env,
      loadSecrets: async () => {
        env.WB5A_REDACTION_FIXTURE = "vault-only-value-fixture";
        return { loaded: true };
      },
    },
  );
  assert.ok(hydratedSecretNameRegistry().has("WB5A_REDACTION_FIXTURE"));
  const out = redactHeldSecrets("leaked vault-only-value-fixture here", heldSecretValues({ env }));
  assert.equal(out, `leaked ${REDACTED} here`);
});

void test("R5 deep redaction covers nested strings and keys without touching structure", () => {
  const env = { GEMINI_API_KEY: "gemini-key-fixture-123" } as NodeJS.ProcessEnv;
  const values = heldSecretValues({ env, hydratedNames: [] });
  const payload = {
    stage: "image-generation",
    attempts: [{ message: "key gemini-key-fixture-123 refused", status: 403 }],
    "gemini-key-fixture-123": true,
  };
  assert.deepEqual(redactHeldSecretsDeep(payload, values), {
    stage: "image-generation",
    attempts: [{ message: `key ${REDACTED} refused`, status: 403 }],
    [REDACTED]: true,
  });
  assert.equal(redactHeldSecretsDeep(payload, []), payload, "no held secrets: unchanged");
});

void test("R6 the longest value is redacted first, so a value containing another is fully hidden", () => {
  const env = {
    DEEPSEEK_API_KEY: "shared-prefix-fixture",
    GEMINI_API_KEY: "shared-prefix-fixture-extended",
  } as NodeJS.ProcessEnv;
  const out = redactHeldSecrets(
    "a shared-prefix-fixture-extended b",
    heldSecretValues({ env, hydratedNames: [] }),
  );
  assert.equal(out, `a ${REDACTED} b`);
});
