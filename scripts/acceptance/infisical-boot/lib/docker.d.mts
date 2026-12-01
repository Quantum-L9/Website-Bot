/** Types for docker.mjs (the TypeScript live harness imports it). */
export interface DockerResult {
  code: number;
  signal: string | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  ms: number;
}
export function resolveExecutable(name: string, override?: string): string;
export function docker(
  args: string[],
  options?: { env?: Record<string, string>; timeoutMs?: number },
): Promise<DockerResult>;
export function envFlags(env: Record<string, string>): string[];
export const sleep: (ms: number) => Promise<void>;
export class Resources {
  constructor(prefix: string);
  prefix: string;
  containers: Set<string>;
  networks: Set<string>;
  volumes: Set<string>;
  container(name: string): string;
  network(name: string): string;
  teardown(): Promise<{ containers: string[]; networks: string[]; volumes: string[] }>;
  leftovers(): Promise<{ containers: string[]; networks: string[]; volumes: string[] }>;
}
