// L9_META: layer=service, role=held_secret_redaction, status=active, version=1.0.0
//
// Value-based redaction (campaign 8 RC7, lane WB-5a). The evidence canonicalizer redacts
// by key name and token shape; a bare key in free text ("auth failed for 4f9c...") has
// neither. This helper redacts the actual values the process holds: every variable named
// in the bot-secret catalog, and every variable hydrated from Infisical (names recorded by
// scripts/lib/hydrate-secrets.mjs) except configuration such as *_ID or *_URL. It never
// logs, returns or stores a value.

import { isCredentialName } from "./bot-secrets.js";

export const REDACTED = "[REDACTED]";

/**
 * Names hydrated from Infisical in this process. The hydrate helper is plain .mjs run
 * outside the TypeScript graph, so the two share one registry through a global symbol
 * instead of an import.
 */
const HYDRATED_REGISTRY = Symbol.for("website-bot.hydrated-secret-names");

export function hydratedSecretNameRegistry(): Set<string> {
  const global = globalThis as unknown as Record<symbol, Set<string> | undefined>;
  global[HYDRATED_REGISTRY] ??= new Set<string>();
  return global[HYDRATED_REGISTRY];
}

/**
 * Shorter values are not redacted by value: flags and small numbers ("true", "8080")
 * would erase ordinary text. Real credentials are far longer.
 */
export const MIN_SECRET_VALUE_LENGTH = 8;

export interface HeldSecretOptions {
  env?: NodeJS.ProcessEnv;
  /** Names hydrated from the vault; defaults to the shared registry. */
  hydratedNames?: Iterable<string>;
}

/**
 * Vault-hydrated names that are configuration, not secrets: public site values and
 * identifiers, endpoints and modes that evidence legitimately records.
 */
const PUBLIC_PREFIX = /^PUBLIC_/;
const CONFIG_SUFFIX = /_(?:ID|URL|HOST|PATH|ENV|MODE|REGION|NAME)$/;

function isNonSecretConfig(name: string): boolean {
  const upper = name.toUpperCase();
  return PUBLIC_PREFIX.test(upper) || CONFIG_SUFFIX.test(upper);
}

function isHeldSecretName(name: string, hydrated: ReadonlySet<string>): boolean {
  if (isCredentialName(name)) return true;
  return hydrated.has(name) && !isNonSecretConfig(name);
}

/** The secret values this process holds, longest first. Never logged or persisted. */
export function heldSecretValues(options: HeldSecretOptions = {}): string[] {
  const env = options.env ?? process.env;
  const hydrated = new Set(options.hydratedNames ?? hydratedSecretNameRegistry());
  const values = new Set<string>();
  for (const [name, raw] of Object.entries(env)) {
    if (typeof raw !== "string" || !isHeldSecretName(name, hydrated)) continue;
    const value = raw.trim();
    if (value.length < MIN_SECRET_VALUE_LENGTH) continue;
    values.add(value);
    // The same value commonly appears URL-encoded (query strings, error URLs).
    const encoded = encodeURIComponent(value);
    if (encoded !== value) values.add(encoded);
  }
  return [...values].sort((left, right) => right.length - left.length);
}

/** Replace every occurrence of a held secret value in free text. */
export function redactHeldSecrets(
  text: string,
  values: readonly string[] = heldSecretValues(),
): string {
  let out = text;
  for (const value of values) {
    if (out.includes(value)) out = out.split(value).join(REDACTED);
  }
  return out;
}

/** Deep variant for evidence payloads: strings anywhere (keys included) are redacted. */
export function redactHeldSecretsDeep<T>(
  value: T,
  values: readonly string[] = heldSecretValues(),
): T {
  if (values.length === 0) return value;
  const walk = (node: unknown): unknown => {
    if (typeof node === "string") return redactHeldSecrets(node, values);
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object") {
      return Object.fromEntries(
        Object.entries(node as Record<string, unknown>).map(([key, child]) => [
          redactHeldSecrets(key, values),
          walk(child),
        ]),
      );
    }
    return node;
  };
  return walk(value) as T;
}
