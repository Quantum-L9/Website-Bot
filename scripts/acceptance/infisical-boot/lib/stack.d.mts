/** Types for stack.mjs (the TypeScript live harness imports it). */
import type { Resources } from "./docker.mjs";
export const POSTGRES_IMAGE: string;
export const REDIS_IMAGE: string;
export const RELAY_IMAGE: string;
export const SEO_BOT_PORT: number;
export function dockerDaemonStatus(): Promise<
  { ok: true; version: string } | { ok: false; reason: string }
>;
export function waitFor(
  check: () => Promise<boolean>,
  timeoutMs: number,
  intervalMs?: number,
): Promise<boolean>;
export interface SeoBotStackOptions {
  prefix: string;
  resources: Resources;
  workdir: string;
  seoRepo: string;
  hostProxy?: string;
  caFile?: string;
  bootstrap: Record<string, string>;
  saveLog: (name: string, text: string) => void;
  notes: string[];
}
export class SeoBotStack {
  constructor(options: SeoBotStackOptions);
  network: string | undefined;
  image: string | undefined;
  server: string | undefined;
  egress: { env: Record<string, string>; mounts: string[] };
  setupNetwork(): Promise<void>;
  buildImage(sha: string): Promise<{ tag: string; ms: number }>;
  startDataServices(seoSecrets: Map<string, string>): Promise<void>;
  migrate(): Promise<void>;
  startServer(timeoutMs?: number): Promise<{ bootMs: number }>;
  healthy(): Promise<boolean>;
  logs(): Promise<string>;
}
