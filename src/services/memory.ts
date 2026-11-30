// L9_META: layer=service, role=governed_memory_adapter, status=active, version=2.0.0

import { AsyncLocalStorage } from "node:async_hooks";
import type { WebsiteFactoryHandoffV3 } from "@quantum-l9/bot-interop";
import {
  GraphitiMemoryClient,
  type MemoryClass,
  renderHydration,
  type WriteReceipt,
} from "@quantum-l9/graphiti-memory-client";
import { createModuleLogger } from "../core/logger.js";
import { BuildError } from "../pipeline/BuildError.js";
import {
  type MemoryMode,
  resolveMemoryCredentials,
  resolveMemoryMode,
} from "./memory-credentials.js";

const logger = createModuleLogger("service:memory");

/**
 * What governed memory did for this process: its mode, whether it was usable,
 * and each operation's result. Memory is optional for the build path, so an
 * outage is not a failure; it is this record, which the pipeline writes into
 * the build's evidence (memory-outcome.json).
 */
export interface MemoryOutcome {
  schema: "website-bot.memory-outcome/v1";
  mode: MemoryMode;
  /** disabled: off by mode; unconfigured: no credential; unavailable: an operation failed. */
  state: "disabled" | "unconfigured" | "available" | "unavailable" | "unused";
  endpoint?: string;
  operations: Array<{ operation: string; ok: boolean; error?: string; at: string }>;
}

let client: GraphitiMemoryClient | null | undefined;
let endpoint: string | undefined;
/** What resolving the client found; re-applied to every build's outcome. */
let clientState: "disabled" | "unconfigured" | "configured" | undefined;
/** Outcome for code running outside any build scope (a script, a test). */
let processOutcome: MemoryOutcome | undefined;
/**
 * One outcome per build: the pipeline runs each build inside
 * withBuildMemoryOutcome, so builds that share a process (sequential or
 * concurrent) never record into each other's evidence.
 */
const buildOutcome = new AsyncLocalStorage<MemoryOutcome>();
const MAX_RECORDED_OPERATIONS = 200;

function mode() {
  return resolveMemoryMode();
}

function freshOutcome(): MemoryOutcome {
  return { schema: "website-bot.memory-outcome/v1", mode: mode(), state: "unused", operations: [] };
}

function currentOutcome(): MemoryOutcome {
  const scoped = buildOutcome.getStore();
  if (scoped) return scoped;
  processOutcome ??= freshOutcome();
  return processOutcome;
}

function note(operation: string, ok: boolean, error?: string): void {
  const record = currentOutcome();
  if (record.operations.length < MAX_RECORDED_OPERATIONS)
    record.operations.push({
      operation,
      ok,
      ...(error ? { error: error.slice(0, 500) } : {}),
      at: new Date().toISOString(),
    });
  if (!ok) record.state = "unavailable";
  else if (record.state === "unused") record.state = "available";
}

/** Carry what resolving the client found into the current build's outcome. */
function applyClientState(record: MemoryOutcome): void {
  if (endpoint) record.endpoint = endpoint;
  if (record.state !== "unused") return;
  if (clientState === "disabled" || clientState === "unconfigured") record.state = clientState;
}

function getClient(): GraphitiMemoryClient | null {
  const record = currentOutcome();
  if (client !== undefined) {
    applyClientState(record);
    return client;
  }
  let credentials: ReturnType<typeof resolveMemoryCredentials>;
  try {
    // Required mode with no credential throws a typed MEMORY_UNAVAILABLE here.
    credentials = resolveMemoryCredentials();
  } catch (error) {
    note("resolve-credentials", false, error instanceof Error ? error.message : String(error));
    record.state = "unconfigured";
    throw error;
  }
  if (!credentials) {
    clientState = mode() === "disabled" ? "disabled" : "unconfigured";
    if (clientState === "unconfigured")
      logger.warn(
        "Governed memory is not configured; continuing without hydration or promotion (recorded in memory-outcome.json)",
      );
    client = null;
    applyClientState(record);
    return client;
  }
  clientState = "configured";
  endpoint = credentials.baseUrl;
  client = new GraphitiMemoryClient(credentials);
  applyClientState(record);
  return client;
}

async function guarded<T>(
  operation: string,
  fn: (memory: GraphitiMemoryClient) => Promise<T>,
): Promise<T | undefined> {
  const memory = getClient();
  if (!memory) return undefined;
  try {
    const result = await fn(memory);
    note(operation, true);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    note(operation, false, message);
    if (mode() === "required")
      throw new BuildError(
        "MEMORY_UNAVAILABLE",
        `Governed memory ${operation} at ${endpoint ?? "the configured endpoint"} failed and L9_MEMORY_MODE=required: ${message}`,
        false,
        { memory: { mode: "required", endpoint, operation, reason: "operation_failed" } },
      );
    logger.warn(
      { operation, endpoint, error: message },
      "Governed memory operation failed; continuing (L9_MEMORY_MODE is not required)",
    );
    return undefined;
  }
}

/** Run one build with its own memory outcome (see buildOutcome). */
export function withBuildMemoryOutcome<T>(fn: () => Promise<T>): Promise<T> {
  return buildOutcome.run(freshOutcome(), fn);
}

/** The current build's memory outcome so far, or this process's outside a build. */
export function memoryOutcome(): MemoryOutcome {
  const record = currentOutcome();
  if (record.state === "unused" && record.mode === "disabled") record.state = "disabled";
  return { ...record, operations: [...record.operations] };
}

/** Forget the cached client and the process outcome (a test, or a reconfigured process). */
export function resetGovernedMemory(): void {
  client = undefined;
  endpoint = undefined;
  clientState = undefined;
  processOutcome = undefined;
}

export async function hydrateWebsiteContext(
  clientId: string,
  taskType: string,
  task: string,
  topics: string[] = [],
  memoryClasses?: MemoryClass[],
): Promise<string> {
  const result = await guarded("hydrate", (memory) =>
    memory.hydrate({
      clientId,
      taskType,
      task,
      topics,
      memoryClasses,
      tokenBudget: Number(process.env.L9_MEMORY_TOKEN_BUDGET ?? 1_200),
      maxRecords: Number(process.env.L9_MEMORY_MAX_RECORDS ?? 40),
    }),
  );
  return result ? renderHydration(result) : "";
}

export async function recordWebsiteRelease(
  contract: WebsiteFactoryHandoffV3,
  routes: Array<{ path: string; title: string }>,
): Promise<WriteReceipt | undefined> {
  return guarded("write-release", (memory) =>
    memory.writeSemanticFact({
      clientId: contract.client.id,
      sourceId: `website-release:${contract.proof.receipt_id}`,
      idempotencyKey: `website-release:${contract.proof.receipt_id}`,
      content: JSON.stringify({
        kind: "website_release",
        domain: contract.client.domain,
        repository: contract.site.repository.full_name,
        branch: contract.site.repository.branch,
        commit_sha: contract.site.repository.commit_sha,
        deployment_url: contract.site.deployment.deployment_url,
        source_digest: contract.proof.source_digest,
        dist_digest: contract.proof.dist_digest,
        routes,
      }),
      subject: contract.client.domain,
      predicate: "deployed_release_commit",
      object: contract.site.repository.commit_sha,
      tags: ["website-bot", "release", "deployment", "content-inventory"],
    }),
  );
}
