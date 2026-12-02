/** Types for infisical.mjs (the TypeScript live harness imports it). */
export function classifyError(error: unknown): { errorClass: string; status: string };
export function readProject(options: {
  clientId: string;
  clientSecret: string;
  projectId: string;
  environment: string;
  secretPath?: string;
}): Promise<Map<string, string>>;
export function probeAccess(
  identity: { clientId: string; clientSecret: string },
  projectId: string,
  environment: string,
): Promise<{ allowed: boolean; stage: string; errorClass: string; status: string; count?: number }>;
