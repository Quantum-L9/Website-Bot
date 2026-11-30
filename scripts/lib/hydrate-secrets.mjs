// L9_META: layer=configuration, role=secrets_hydrate_helper, status=active, version=2.0.0
/**
 * Shared Infisical bootstrap hydration for Website-Bot entrypoints.
 * Caller-supplied process.env wins (loadSecrets overwrite:false).
 * Returns minimal provenance metadata only — never secret values.
 *
 * Fail-closed (campaign 8 RC7): when any INFISICAL_* bootstrap variable is set,
 * the bootstrap must be complete and the vault must answer; otherwise the entry
 * point stops with InfisicalHydrationError before it reads a secret. With no
 * bootstrap set, local behaviour is unchanged (process.env / .env.local only).
 * INFISICAL_SITE_URL must be https; SEO_BOT_URL must be https (loopback http is
 * allowed for a local SEO-Bot).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadSecrets } from "@quantum-l9/infisical-config";

/**
 * @typedef {'process_env_only' | 'infisical_hydrated' | 'infisical_unavailable'} SourceMode
 * @typedef {{ bootstrap_present: boolean, source_mode: SourceMode }} HydrateSecretsMetadata
 */

const BOOTSTRAP = ["INFISICAL_CLIENT_ID", "INFISICAL_CLIENT_SECRET", "INFISICAL_PROJECT_ID"];

/** @param {NodeJS.ProcessEnv} env */
function isSet(env, name) {
  return typeof env[name] === "string" && env[name].trim() !== "";
}

/**
 * @typedef {'partial_bootstrap' | 'vault_unreachable' | 'insecure_url'} HydrationFailure
 */

/** Typed failure: names Infisical (or the offending URL variable), never a value. */
export class InfisicalHydrationError extends Error {
  /**
   * @param {HydrationFailure} reason
   * @param {string} message
   */
  constructor(reason, message) {
    super(message);
    this.name = "InfisicalHydrationError";
    this.code = "INFISICAL_HYDRATION_FAILED";
    this.reason = reason;
  }
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * Validate a service URL: https, or (when allowLoopbackHttp) http to a loopback host.
 * @param {string} name
 * @param {string | undefined} raw
 * @param {{ allowLoopbackHttp: boolean }} policy
 */
export function assertSecureServiceUrl(name, raw, policy) {
  if (raw === undefined || raw.trim() === "") return;
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new InfisicalHydrationError("insecure_url", `${name} is not a valid URL`);
  }
  if (url.protocol === "https:") return;
  if (policy.allowLoopbackHttp && url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname))
    return;
  throw new InfisicalHydrationError(
    "insecure_url",
    `${name} must be an https:// URL${policy.allowLoopbackHttp ? " (http is allowed only for a loopback host)" : ""}`,
  );
}

/**
 * Names (never values) of variables this process received from Infisical. Shared with
 * src/services/secret-redaction.ts through a global symbol (this file is plain .mjs and
 * does not import the TypeScript graph), so evidence redaction knows which values to hide.
 */
const HYDRATED_REGISTRY = Symbol.for("website-bot.hydrated-secret-names");
globalThis[HYDRATED_REGISTRY] ??= new Set();
/** @type {Set<string>} */
const hydratedNames = globalThis[HYDRATED_REGISTRY];

/** @returns {string[]} */
export function hydratedSecretNames() {
  return [...hydratedNames].sort((left, right) => left.localeCompare(right));
}

/** Remove the bootstrap credential values from a message before it is surfaced. */
function scrub(message, env) {
  let out = message;
  for (const name of BOOTSTRAP) {
    const value = env[name]?.trim();
    if (value && value.length >= 4) out = out.split(value).join("[REDACTED]");
  }
  return out.slice(0, 300);
}

/**
 * Fail-soft local override (ADR-0009): load KEY=VALUE from .env.local without
 * overwriting vars already present in process.env. Never logs values.
 */
function loadDotEnvLocal() {
  const path = resolve(process.cwd(), ".env.local");
  if (!existsSync(path)) return;
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const eq = trimmed.indexOf("=");
    const key = trimmed.slice(0, eq).trim();
    if (!/^[A-Za-z_]\w*$/.test(key)) continue;
    if (process.env[key] !== undefined) continue;
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

/**
 * Hydrate process.env from Infisical when the INFISICAL_* bootstrap is present.
 * Fail-closed whenever any bootstrap variable is set (see module header).
 *
 * @param {import('@quantum-l9/infisical-config').LoadSecretsOptions} [options]
 * @param {{ loadSecrets?: typeof loadSecrets, env?: NodeJS.ProcessEnv }} [deps] test seam
 * @returns {Promise<HydrateSecretsMetadata>}
 */
export async function hydrateSecretsIfConfigured(options = {}, deps = {}) {
  const env = deps.env ?? process.env;
  const load = deps.loadSecrets ?? loadSecrets;
  if (env === process.env) loadDotEnvLocal();
  const setNames = BOOTSTRAP.filter((name) => isSet(env, name));
  const present = setNames.length === BOOTSTRAP.length;
  if (setNames.length > 0 && !present) {
    const missing = BOOTSTRAP.filter((name) => !setNames.includes(name));
    throw new InfisicalHydrationError(
      "partial_bootstrap",
      `Infisical bootstrap is incomplete: ${missing.join(", ")} not set (set all of ${BOOTSTRAP.join(", ")}, or none for local process.env only)`,
    );
  }
  if (present)
    assertSecureServiceUrl("INFISICAL_SITE_URL", env.INFISICAL_SITE_URL, {
      allowLoopbackHttp: false,
    });

  const before = new Map(Object.entries(env));
  let result;
  try {
    // Never overwrite caller-set vars on the boot path; a configured vault is required.
    result = await load({ ...options, overwrite: false, ...(present ? { required: true } : {}) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new InfisicalHydrationError(
      "vault_unreachable",
      `Infisical secret load failed (login or fetch): ${scrub(message, env)}`,
    );
  }
  if (present && !result.loaded) {
    throw new InfisicalHydrationError(
      "vault_unreachable",
      "Infisical secret load failed (login or fetch): no secrets were loaded",
    );
  }
  for (const [name, value] of Object.entries(env)) {
    if (before.get(name) !== value) hydratedNames.add(name);
  }

  // Service URLs may arrive from the vault, so they are checked after hydration.
  assertSecureServiceUrl("SEO_BOT_URL", env.SEO_BOT_URL, { allowLoopbackHttp: true });

  /** @type {SourceMode} */
  const source_mode = present ? "infisical_hydrated" : "process_env_only";
  return {
    bootstrap_present: present,
    source_mode,
  };
}
