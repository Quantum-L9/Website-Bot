/**
 * In-process Infisical reads for the acceptance harness, as a read-only
 * machine identity (Universal Auth). Values stay in memory: callers receive a
 * Map and must never print, log or write a value.
 *
 * SDK surface (checked against the Infisical Node SDK docs, @infisical/sdk 5):
 *   new InfisicalSDK({ siteUrl? })
 *   client.auth().universalAuth.login({ clientId, clientSecret })
 *   client.secrets().listSecrets({ environment, projectId, secretPath, expandSecretReferences })
 *     -> { secrets: [{ secretKey, secretValue }] }
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function sdk() {
  return require("@infisical/sdk");
}

function client() {
  const { InfisicalSDK } = sdk();
  const siteUrl = process.env.INFISICAL_SITE_URL;
  return new InfisicalSDK(siteUrl ? { siteUrl } : {});
}

/**
 * HTTP status digits and error class only. The SDK's message can echo request
 * URLs, so no message text leaves this function.
 */
export function classifyError(error) {
  const status =
    error?.statusCode ??
    error?.status ??
    error?.response?.status ??
    /\b([45]\d\d)\b/.exec(String(error?.message ?? ""))?.[1] ??
    "none";
  return { errorClass: error?.constructor?.name ?? "Error", status: String(status) };
}

/** Login then list every secret at `secretPath`; returns Map name -> value. */
export async function readProject({ clientId, clientSecret, projectId, environment, secretPath }) {
  const c = client();
  await c.auth().universalAuth.login({ clientId, clientSecret });
  const { secrets } = await c.secrets().listSecrets({
    environment,
    projectId,
    secretPath: secretPath ?? "/",
    expandSecretReferences: true,
  });
  return new Map(secrets.map((secret) => [secret.secretKey, secret.secretValue ?? ""]));
}

/**
 * Ask `identity` for `projectId`. Returns { allowed, stage, errorClass, status }
 * where stage names where the refusal happened (login or list).
 */
export async function probeAccess(identity, projectId, environment) {
  const c = client();
  try {
    await c.auth().universalAuth.login({
      clientId: identity.clientId,
      clientSecret: identity.clientSecret,
    });
  } catch (error) {
    return { allowed: false, stage: "login", ...classifyError(error) };
  }
  try {
    const { secrets } = await c.secrets().listSecrets({ environment, projectId, secretPath: "/" });
    return { allowed: true, stage: "list", count: secrets.length, errorClass: "", status: "200" };
  } catch (error) {
    return { allowed: false, stage: "list", ...classifyError(error) };
  }
}
