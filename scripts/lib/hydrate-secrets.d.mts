export type SourceMode = "process_env_only" | "infisical_hydrated" | "infisical_unavailable";

export interface HydrateSecretsMetadata {
  bootstrap_present: boolean;
  source_mode: SourceMode;
}

export type HydrationFailure = "partial_bootstrap" | "vault_unreachable" | "insecure_url";

export class InfisicalHydrationError extends Error {
  readonly code: "INFISICAL_HYDRATION_FAILED";
  readonly reason: HydrationFailure;
  constructor(reason: HydrationFailure, message: string);
}

export function assertSecureServiceUrl(
  name: string,
  raw: string | undefined,
  policy: { allowLoopbackHttp: boolean },
): void;

/** Names (never values) of variables this process received from Infisical. */
export function hydratedSecretNames(): string[];

export function hydrateSecretsIfConfigured(
  options?: Record<string, unknown>,
  deps?: {
    loadSecrets?: (options: Record<string, unknown>) => Promise<{ loaded: boolean }>;
    env?: NodeJS.ProcessEnv;
  },
): Promise<HydrateSecretsMetadata>;
