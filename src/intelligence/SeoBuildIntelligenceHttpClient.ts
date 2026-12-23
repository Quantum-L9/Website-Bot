// L9_META: layer=intelligence, role=seo_bot_http_client, status=active, version=2.2.0

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertImprovementProposalV1,
  assertIntelligenceArtifactIntegrity,
  BOT_INTEROP_CONTRACT_DIGEST,
  boundedUntrustedText,
  type CompetitiveLandscapeArtifact,
  type ImprovementProposalV1,
  isUtcInstant,
  type SEOContentBlueprintArtifact,
  type StructuredContentPackageArtifact,
  WEBSITE_INTELLIGENCE_SCHEMAS,
  type WebsiteIntelligenceArtifact,
} from "@quantum-l9/bot-interop";
import { Agent, fetch as undiciFetch } from "undici";
import { stripTrailingSlashes } from "../lib/text-trim.mjs";
import { BuildError, type BuildErrorCode } from "../pipeline/BuildError.js";
import type { SeoBotLeg } from "../pipeline/evidence/BuildEconomics.js";
import { seoBotSpendLedgerFor } from "../pipeline/SpendLedger.js";
import type { ImprovementListing } from "./improvement-snapshot.js";
import {
  type CompetitiveLandscapeRequest,
  type SEOContentBlueprintRequest,
  SeoBotPreflightError,
  type SeoBotPreflightResult,
  type SeoBotProviderAttemptsDocument,
  type SeoBotProviderAttemptsRead,
  type SeoBuildIntelligencePort,
  type StructuredContentRequest,
} from "./SeoBuildIntelligencePort.js";

/**
 * HTTP transport for the SEO-Bot build-time intelligence seam
 * (l9.website-intelligence/v1).
 *
 * Security contract (agrees with SEO-Bot's machine-auth contract):
 * - `SEO_BOT_API_KEY` is the machine API credential for Website-Bot to
 *   SEO-Bot build-intelligence calls. It travels ONLY in the Authorization
 *   header of build-intelligence route requests.
 * - The operator dashboard key (OPERATOR_API_KEY) is NEVER used by this
 *   client — operator routes are for the human dashboard, not machine calls.
 * - Fail closed: constructing the client without a URL or key throws before
 *   any network traffic, so missing configuration surfaces in seconds
 *   instead of an empty-credential request failing twenty minutes in.
 *
 * Every response is re-validated against the sealed-artifact integrity
 * contract and against the leg that asked for it: artifact type, payload
 * schema, producer and the request's client and build.
 */
/**
 * Local dependency versions for preflight parity checks. Scoped package
 * package.jsons are located by walking up node_modules (their exports maps do
 * not expose "./package.json"), the same technique SEO-Bot's preflight uses.
 */
const moduleDir = dirname(fileURLToPath(import.meta.url));
function scopedPkgVersion(scope: string, name: string): string {
  let dir = moduleDir;
  for (;;) {
    const candidate = join(dir, "node_modules", scope, name, "package.json");
    if (existsSync(candidate)) {
      return (JSON.parse(readFileSync(candidate, "utf8")) as { version: string }).version;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(`cannot locate ${scope}/${name}/package.json above ${moduleDir}`);
    }
    dir = parent;
  }
}

/**
 * bot-interop compatibility between SEO-Bot's preflight snapshot and this
 * build. The package versions must be equal, and SEO-Bot must report the
 * contract digest (BOT_INTEROP_CONTRACT_DIGEST, the parity set digest) it was
 * built from, equal to this build's. A missing digest is not proof of the same
 * contract, so it is rejected like a different one: a peer on another contract
 * revision stops here instead of being refused mid-run.
 */
export function assertBotInteropCompatible(
  snapshot: Pick<SeoBotPreflightResult, "bot_interop_version"> & {
    bot_interop_contract_digest?: unknown;
  },
  local: { version: string; contractDigest: string },
): void {
  if (snapshot.bot_interop_version !== local.version) {
    throw new SeoBotPreflightError(
      "SEO_BOT_CAPABILITY_MISMATCH",
      `SEO-Bot bot-interop ${snapshot.bot_interop_version} is not compatible with Website-Bot ${local.version}`,
    );
  }
  const remote = snapshot.bot_interop_contract_digest;
  if (remote !== local.contractDigest) {
    throw new SeoBotPreflightError(
      "SEO_BOT_CAPABILITY_MISMATCH",
      typeof remote === "string"
        ? `SEO-Bot was built from bot-interop contract ${remote}; Website-Bot was built from ${local.contractDigest}`
        : `SEO-Bot reported no bot-interop contract digest; Website-Bot requires ${local.contractDigest}`,
    );
  }
}

/**
 * SEO-Bot's typed failure body (SEO-Bot src/api/build-intelligence.ts
 * `failLeg` / `classifyProducerError`), as Website-Bot records it. Field
 * names are SEO-Bot's except the truncation measurements, renamed so the
 * evidence sanitizer (which redacts any key containing "token") keeps them;
 * every count is in model tokens.
 */
export interface SeoBotFailureDetails {
  endpoint: string;
  http_status?: number;
  /** SEO-Bot's own error code, e.g. CONTENT_REQUIREMENT_UNSATISFIED. */
  seo_bot_code?: string;
  message?: string;
  operation?: string | null;
  batch?: string | null;
  attempt?: string | number | null;
  failed_requirements?: unknown[];
  unsupported_claims?: unknown[];
  run_id?: string;
  run_ref?: string;
  provider_attempts?: string;
  truncation?: {
    policy?: unknown;
    finish_reason?: unknown;
    output_cap?: unknown;
    output_used?: unknown;
    prompt_size?: unknown;
    reasoning_size?: unknown;
  };
  detail?: unknown;
  retryable: boolean;
  /** Artifact envelope field that broke the leg's contract, on a 2xx answer. */
  contract_field?: string;
  /** Requests sent for this call, when the client retried it (AUD2-F9): 2. */
  transport_attempts?: number;
  /** SEO-Bot's Retry-After, in milliseconds, when it sent one with a 429 or 503. */
  retry_after_ms?: number;
}

/** Pause before the one retry of a transient SEO-Bot failure (AUD2-F9). */
export const SEO_BOT_RETRY_BACKOFF_MS = 2_000;
/** Longest Retry-After the client honours; a longer one is waited for this long only. */
export const SEO_BOT_RETRY_AFTER_CAP_MS = 30_000;

/** Retry-After as milliseconds (delta-seconds or an HTTP date), or undefined. */
function retryAfterMs(header: string | null | undefined, now = Date.now()): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1_000;
  const at = Date.parse(trimmed);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/**
 * The wait before retrying `error` once, or undefined when it is not retried.
 * Retried: a 429 or 503, and a 502 or 504 SEO-Bot itself wrote
 * (SEO_BOT_PROVIDER_FAILED, retryable); it answered, so no leg is still running.
 * Never retried: a timeout (SEO_BOT_TIMEOUT), or a 502 or 504 written by a
 * proxy in front of SEO-Bot — the paid leg may still be running or already
 * charged on SEO-Bot, so sending it again blind could buy it twice; content,
 * budget, auth and other refusals, an unreachable host, a parse failure, or
 * the build's own budget refusal.
 */
export function seoBotRetryDelayMs(error: unknown): number | undefined {
  if (!(error instanceof SeoBotIntelligenceError)) return undefined;
  if (error.code !== "SEO_BOT_PROVIDER_FAILED" || !error.retryable) return undefined;
  const asked = error.details.retry_after_ms;
  return asked === undefined
    ? SEO_BOT_RETRY_BACKOFF_MS
    : Math.min(Math.max(asked, SEO_BOT_RETRY_BACKOFF_MS), SEO_BOT_RETRY_AFTER_CAP_MS);
}

/** Timeout of a heavy build-intelligence call when the environment sets none. */
export const SEO_BOT_HEAVY_CALL_TIMEOUT_DEFAULT_MS = 1_800_000;
/** Longest delay a Node timer holds; a larger one fires after 1 ms or throws. */
export const SEO_BOT_HEAVY_CALL_TIMEOUT_MAX_MS = 2_147_483_647;

/**
 * The heavy-call timeout from SEO_BOT_HEAVY_CALL_TIMEOUT_MS. Unset or blank is
 * the default. Anything else must be a positive whole number of milliseconds
 * a timer can hold: a value that is not one is refused before any request,
 * never coerced (NaN, 0 and a value past the timer limit would abort a paid
 * call at once or throw inside the transport).
 */
export function seoBotHeavyCallTimeoutMs(
  raw: string | undefined = process.env.SEO_BOT_HEAVY_CALL_TIMEOUT_MS,
): number {
  if (raw === undefined || raw.trim() === "") return SEO_BOT_HEAVY_CALL_TIMEOUT_DEFAULT_MS;
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value <= 0 || value > SEO_BOT_HEAVY_CALL_TIMEOUT_MAX_MS)
    throw new BuildError(
      "VALIDATION_FAILED",
      `SEO_BOT_HEAVY_CALL_TIMEOUT_MS must be a positive whole number of milliseconds up to ${SEO_BOT_HEAVY_CALL_TIMEOUT_MAX_MS}, not ${JSON.stringify(raw)}`,
    );
  return value;
}

/** Longest SEO-Bot message kept in the error message; the typed fields carry the rest. */
const MESSAGE_LIMIT = 2_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * Classify an SEO-Bot HTTP status. Retryable: the provider or the transport
 * failed (429, 502, 503, 504). Not retryable: content (422), budget (402),
 * authentication, other refusals, and a 500 SEO-Bot did not classify.
 */
function classifyStatus(status: number): { code: BuildErrorCode; retryable: boolean } {
  if (status === 422) return { code: "SEO_BOT_CONTENT_REJECTED", retryable: false };
  if (status === 402) return { code: "SEO_BOT_BUDGET_EXHAUSTED", retryable: false };
  if (status === 401 || status === 403) return { code: "SEO_BOT_AUTH_FAILED", retryable: false };
  if (status === 429 || status === 502 || status === 503 || status === 504)
    return { code: "SEO_BOT_PROVIDER_FAILED", retryable: true };
  return { code: "SEO_BOT_REQUEST_REJECTED", retryable: false };
}

/**
 * A failed SEO-Bot build-intelligence request: a non-2xx answer with its
 * typed body parsed, or a network failure or timeout naming the endpoint.
 * It is a BuildError, so the runner records its own code, the SEO-Bot run id
 * and attempt path, and the retry classification in the failure evidence.
 */
export class SeoBotIntelligenceError extends BuildError {
  /** The parsed response body, when there was one. */
  readonly parsed: unknown;
  readonly status: number | undefined;
  readonly details: SeoBotFailureDetails;

  constructor(
    code: BuildErrorCode,
    message: string,
    details: SeoBotFailureDetails,
    parsed?: unknown,
  ) {
    super(code, message, false, { seo_bot: details, retryable: details.retryable });
    this.name = "SeoBotIntelligenceError";
    this.parsed = parsed;
    this.status = details.http_status;
    this.details = details;
  }

  get retryable(): boolean {
    return this.details.retryable;
  }

  /** A non-2xx answer from SEO-Bot. */
  static fromResponse(
    endpoint: string,
    status: number,
    raw: string,
    runRef?: string,
    runIdHeader?: string | null,
    retryAfterHeader?: string | null,
  ): SeoBotIntelligenceError {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.slice(0, 1_000_000)) as unknown;
    } catch {
      parsed = undefined;
    }
    const body = isRecord(parsed) ? parsed : {};
    const { code, retryable: transient } = classifyStatus(status);
    const seoBotCode = optionalString(body.error);
    // A 502 or 504 with neither SEO-Bot's error code nor its run id was
    // written by a proxy that gave up on it: the leg may still be running.
    const answeredBySeoBot =
      seoBotCode !== undefined ||
      optionalString(body.run_id) !== undefined ||
      optionalString(runIdHeader) !== undefined;
    const retryable = transient && (answeredBySeoBot || (status !== 502 && status !== 504));
    const seoBotMessage = optionalString(body.message) ?? (parsed === undefined ? raw : undefined);
    const truncation =
      body.finish_reason !== undefined || body.max_tokens !== undefined
        ? {
            policy: body.policy,
            finish_reason: body.finish_reason,
            output_cap: body.max_tokens,
            output_used: body.completion_tokens,
            prompt_size: body.prompt_tokens,
            reasoning_size: body.reasoning_tokens,
          }
        : undefined;
    const details: SeoBotFailureDetails = {
      endpoint,
      http_status: status,
      ...(seoBotCode ? { seo_bot_code: seoBotCode } : {}),
      ...(seoBotMessage ? { message: seoBotMessage.slice(0, MESSAGE_LIMIT) } : {}),
      ...("operation" in body ? { operation: body.operation as string | null } : {}),
      ...("batch" in body ? { batch: body.batch as string | null } : {}),
      ...("attempt" in body ? { attempt: body.attempt as string | number | null } : {}),
      ...(Array.isArray(body.failed_requirements)
        ? { failed_requirements: body.failed_requirements }
        : {}),
      ...(Array.isArray(body.unsupported_claims)
        ? { unsupported_claims: body.unsupported_claims }
        : {}),
      ...((optionalString(body.run_id) ?? optionalString(runIdHeader))
        ? { run_id: optionalString(body.run_id) ?? optionalString(runIdHeader) }
        : {}),
      ...(runRef ? { run_ref: runRef } : {}),
      ...(optionalString(body.provider_attempts)
        ? { provider_attempts: optionalString(body.provider_attempts) }
        : {}),
      ...(truncation ? { truncation } : {}),
      ...(body.detail !== undefined ? { detail: body.detail } : {}),
      retryable,
    };
    const retryAfter = retryable ? retryAfterMs(retryAfterHeader) : undefined;
    if (retryAfter !== undefined) details.retry_after_ms = retryAfter;
    const where = [details.operation, details.batch, details.attempt]
      .filter((part) => part !== undefined && part !== null && part !== "")
      .join("/");
    const message =
      `SEO-Bot ${endpoint} failed (${status}${seoBotCode ? ` ${seoBotCode}` : ""})` +
      `${where ? ` at ${where}` : ""}${details.run_id ? ` [run ${details.run_id}]` : ""}` +
      `${retryable ? " (retryable)" : ""}: ${(seoBotMessage ?? "no message").slice(0, MESSAGE_LIMIT)}`;
    return new SeoBotIntelligenceError(code, message, details, parsed);
  }

  /** The request never got an answer: network failure or timeout. */
  static fromTransport(
    endpoint: string,
    error: unknown,
    timeoutMs: number,
    runRef?: string,
  ): SeoBotIntelligenceError {
    const name = error instanceof Error ? error.name : "";
    const cause = error instanceof Error ? (error.cause as Error | undefined) : undefined;
    const timedOut =
      name === "TimeoutError" || name === "AbortError" || cause?.name === "TimeoutError";
    const reason =
      error instanceof Error
        ? `${error.message}${cause?.message ? ` (${cause.message})` : ""}`
        : String(error);
    const details: SeoBotFailureDetails = {
      endpoint,
      message: reason.slice(0, MESSAGE_LIMIT),
      ...(runRef ? { run_ref: runRef } : {}),
      // A timeout is never re-sent by this client (see seoBotRetryDelayMs):
      // the paid leg may still be running on SEO-Bot. The flag records what
      // the client does, not whether the operator may resume the run.
      retryable: !timedOut,
    };
    return timedOut
      ? new SeoBotIntelligenceError(
          "SEO_BOT_TIMEOUT",
          `SEO-Bot ${endpoint} did not answer within ${timeoutMs}ms (not re-sent: the paid leg may still be running; check the SEO-Bot run, then resume the build): ${reason}`,
          details,
        )
      : new SeoBotIntelligenceError(
          "SEO_BOT_UNREACHABLE",
          `SEO-Bot ${endpoint} unreachable (retryable): ${reason}`,
          details,
        );
  }
}

/** What a build-intelligence leg must receive back, beyond a sound digest. */
interface ExpectedLegArtifact {
  endpoint: string;
  artifactType: WebsiteIntelligenceArtifact["artifact_type"];
  payloadSchema: string;
  clientId: string;
  buildId: string;
  runRef?: string;
}

/**
 * A sealed artifact proves only that its content matches its digest. This
 * proves it is the artifact the leg asked for: the leg's artifact type, that
 * type's payload schema, produced by SEO-Bot, for the request's client and
 * build. Run after the integrity check; the first violation is a typed
 * SEO_BOT_CAPABILITY_MISMATCH naming the field, never retried.
 */
function assertLegArtifactContract(artifact: unknown, expected: ExpectedLegArtifact): void {
  const envelope = isRecord(artifact) ? artifact : {};
  const payload = isRecord(envelope.payload) ? envelope.payload : {};
  const producer = isRecord(envelope.producer) ? envelope.producer : {};
  const checks: Array<[field: string, actual: unknown, wanted: string]> = [
    ["artifact_type", envelope.artifact_type, expected.artifactType],
    ["payload.schema", payload.schema, expected.payloadSchema],
    ["producer.repo", producer.repo, "SEO-Bot"],
    ["client_id", envelope.client_id, expected.clientId],
    ["build_id", envelope.build_id, expected.buildId],
  ];
  const broken = checks.find(([, actual, wanted]) => actual !== wanted);
  if (!broken) return;
  const [field, actual, wanted] = broken;
  const message =
    `artifact ${field} is ${JSON.stringify(actual) ?? "undefined"}, not ${JSON.stringify(wanted)}`.slice(
      0,
      MESSAGE_LIMIT,
    );
  throw new SeoBotIntelligenceError(
    "SEO_BOT_CAPABILITY_MISMATCH",
    `SEO-Bot ${expected.endpoint} answered with an artifact that is not the one requested: ${message}`,
    {
      endpoint: expected.endpoint,
      message,
      contract_field: field,
      ...(expected.runRef ? { run_ref: expected.runRef } : {}),
      retryable: false,
    },
  );
}

/** Header SEO-Bot sets on every build-intelligence answer with the run it belongs to. */
export const SEO_BOT_RUN_ID_HEADER = "x-l9-seo-run-id";

/** SEO-Bot's provider-attempts route for a run named by (client_id, build_id). */
export const SEO_BOT_PROVIDER_ATTEMPTS_PATH =
  "/api/build-intelligence/run-evidence/provider-attempts";

const LEG_BY_PATH: Record<string, SeoBotLeg> = {
  "/api/build-intelligence/competitive-landscape": "competitive_landscape",
  "/api/build-intelligence/seo-content-blueprint": "seo_content_blueprint",
  "/api/build-intelligence/structured-content": "structured_content",
};

const RECEIPT_STRINGS = [
  "attempt_id",
  "operation",
  "purpose",
  "provider",
  "model",
  "policy",
  "pricing_basis",
  "outcome",
] as const;
const RECEIPT_NULLABLE_COUNTS = [
  "prompt_tokens",
  "completion_tokens",
  "reasoning_tokens",
  "duration_ms",
] as const;

function isCount(value: unknown): boolean {
  return Number.isInteger(value) && (value as number) >= 0;
}

/** The first violation in one provider-attempt receipt, or undefined. */
function receiptViolation(receipt: unknown, path: string): string | undefined {
  if (!isRecord(receipt)) return `${path} is not an object`;
  const missing = RECEIPT_STRINGS.find(
    (key) => typeof receipt[key] !== "string" || receipt[key] === "",
  );
  if (missing) return `${path}.${missing} is missing`;
  if (receipt.attempt !== "initial" && receipt.attempt !== "repair")
    return `${path}.attempt is invalid`;
  if (!isCount(receipt.transport_retry)) return `${path}.transport_retry is invalid`;
  if (typeof receipt.dispatched !== "boolean") return `${path}.dispatched is invalid`;
  const badCount = RECEIPT_NULLABLE_COUNTS.find(
    (key) => receipt[key] !== null && !isCount(receipt[key]),
  );
  if (badCount) return `${path}.${badCount} is invalid`;
  const cost = receipt.cost_usd;
  if (cost !== null && (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0))
    return `${path}.cost_usd is invalid`;
  return undefined;
}

function isLegFailure(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.values(LEG_BY_PATH).includes(value.leg as SeoBotLeg) &&
    typeof value.code === "string"
  );
}

/**
 * Check a provider-attempts document before any figure in it is used. The
 * totals are recomputed from the receipts, as SEO-Bot's own validator does;
 * returns the first violation, or undefined when the document is usable.
 */
export function providerAttemptsViolation(
  value: unknown,
  expected: { clientId: string; buildId: string },
): string | undefined {
  if (!isRecord(value)) return "document is not an object";
  if (value.schema !== "l9.seo-bot-provider-attempts/v1")
    return `schema is ${JSON.stringify(value.schema)}, not l9.seo-bot-provider-attempts/v1`;
  for (const key of ["run_id", "client_id", "build_id", "produced_at"])
    if (typeof value[key] !== "string" || value[key] === "") return `${key} is missing`;
  if (value.client_id !== expected.clientId || value.build_id !== expected.buildId)
    return `document belongs to ${String(value.client_id)}/${String(value.build_id)}`;
  if (!Array.isArray(value.attempts) || !Array.isArray(value.leg_failures))
    return "attempts or leg_failures is not a list";
  let spend = 0;
  let unpriced = 0;
  const ids = new Set<string>();
  for (const [i, receipt] of value.attempts.entries()) {
    const violation = receiptViolation(receipt, `attempts[${i}]`);
    if (violation) return violation;
    const { attempt_id: id, cost_usd: cost } = receipt as {
      attempt_id: string;
      cost_usd: number | null;
    };
    if (ids.has(id)) return `attempts[${i}].attempt_id is duplicated`;
    ids.add(id);
    if (cost === null) unpriced += 1;
    else spend += cost;
  }
  const failure = value.leg_failures.findIndex((entry) => !isLegFailure(entry));
  if (failure >= 0) return `leg_failures[${failure}] is invalid`;
  if (value.attempt_count !== value.attempts.length)
    return `attempt_count ${String(value.attempt_count)} != ${value.attempts.length} receipts`;
  if (typeof value.spend_usd !== "number" || Math.abs(value.spend_usd - spend) > 1e-9)
    return `spend_usd ${String(value.spend_usd)} != receipts sum ${spend}`;
  if (value.unpriced_attempt_count !== unpriced)
    return `unpriced_attempt_count ${String(value.unpriced_attempt_count)} != ${unpriced}`;
  return undefined;
}

/**
 * Campaign 10 P-7: build-economics headers on the SEO-Bot seam, by the names
 * SEO-Bot defines (#214, docs/campaign-10/BUILD_ECONOMICS_SPEC.md). The one
 * table every use reads, so a rename is one line. The build is identified by
 * the request body's client_id and build_id; there is no build-id header.
 */
export const SEO_BOT_BUILD_ECONOMICS_HEADERS = {
  /**
   * Request: the build's cumulative admitted SEO-Bot allowance in USD, decimal,
   * > 0, at most 4 places, non-decreasing across the build's legs.
   */
  buildCeilingUsd: "x-l9-build-ceiling-usd",
  /** Response: SEO-Bot's l9.build-spend-summary/v1 for the build, compact JSON. */
  buildSpend: "x-l9-build-spend",
} as const;

/** The ceiling header formatter, defined beside the bounds it formats. */
export { formatBuildCeilingUsd } from "../pipeline/SeoBotSpendBounds.js";

/**
 * Routes a leg covers, for its per-leg bound: the blueprint's requested
 * routes, or the routes of the PageContentContract sent for structured
 * content. The landscape's bound ignores routes (null). Unreadable is a
 * refusal before dispatch, never a guess.
 */
function legRouteCount(leg: SeoBotLeg, body: Record<string, unknown>): number | null {
  if (leg === "competitive_landscape") return null;
  const routes =
    leg === "seo_content_blueprint"
      ? body.routes
      : (body.page_content_contract as { payload?: { routes?: unknown } } | undefined)?.payload
          ?.routes;
  if (!Array.isArray(routes))
    throw new BuildError(
      "VALIDATION_FAILED",
      `SEO-Bot ${leg} request carries no route list, so its worst case cannot be reserved`,
    );
  return routes.length;
}

/** The accepted proposals of one client that wait for a release (SEO-Bot ADR-0022). */
export const SEO_BOT_IMPROVEMENT_PROPOSALS_PATH = "/api/build-intelligence/improvement-proposals";
const IMPROVEMENT_PAGE_SIZE = 100;
/** Far more than an operator accepts between two releases; a list that never ends stops here. */
const IMPROVEMENT_MAX_PAGES = 50;

/** One page of the list, checked against the client that asked and this build's contract. */
function improvementPage(raw: string, clientId: string) {
  const invalid = (reason: string) =>
    new BuildError("INTELLIGENCE_PARSE_FAILED", `SEO-Bot's proposal list is not usable: ${reason}`);
  let page: unknown;
  try {
    page = JSON.parse(raw);
  } catch {
    throw invalid("it is not JSON");
  }
  if (!isRecord(page)) throw invalid("it is not an object");
  // First: another contract explains every other difference.
  if (page.contract_digest !== BOT_INTEROP_CONTRACT_DIGEST)
    throw new BuildError(
      "SEO_BOT_CAPABILITY_MISMATCH",
      `SEO-Bot lists proposals under bot-interop contract ${typeof page.contract_digest === "string" ? boundedUntrustedText(page.contract_digest, 64).text : "(none reported)"}, and Website-Bot was built from ${BOT_INTEROP_CONTRACT_DIGEST}; deploy both bots from the same contract`,
    );
  if (page.client_id !== clientId) throw invalid("it is for another client");
  if (!isUtcInstant(page.listed_at)) throw invalid("listed_at is not a UTC timestamp");
  if (!Array.isArray(page.proposals)) throw invalid("it holds no list of proposals");
  const { next_cursor: next } = page;
  if (next !== undefined && (typeof next !== "string" || !next))
    throw invalid("next_cursor is not a cursor");
  for (const proposal of page.proposals) {
    try {
      assertImprovementProposalV1(proposal);
    } catch (error) {
      throw invalid((error as Error).message);
    }
    if (proposal.client_id !== clientId)
      throw invalid(`proposal ${proposal.proposal_id} belongs to another client`);
  }
  return { listedAt: page.listed_at, proposals: page.proposals as ImprovementProposalV1[], next };
}

/** Why SEO-Bot did not list proposals, in words an operator can act on. */
function improvementListRefusal(status: number, raw: string, clientId: string): BuildError {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    // A proxy page or an empty body: the status says enough.
  }
  const code = isRecord(body) ? body.code : undefined;
  if (status === 401 || status === 403)
    return new BuildError(
      "SEO_BOT_AUTH_FAILED",
      `SEO-Bot refused SEO_BOT_API_KEY for the proposal list (${status})`,
    );
  if (status === 404)
    return new BuildError(
      "SEO_BOT_REQUEST_REJECTED",
      code === "unknown_client"
        ? `SEO-Bot has no client ${JSON.stringify(clientId)}; a client is known after its first registered release`
        : "SEO-Bot has no proposal list: it runs a version from before the improvement loop",
    );
  const error = isRecord(body) && typeof body.error === "string" ? body.error : "";
  return new BuildError(
    status === 429 || status >= 500 ? "SEO_BOT_UNREACHABLE" : "SEO_BOT_REQUEST_REJECTED",
    `SEO-Bot did not list the proposals (${status})${error ? `: ${boundedUntrustedText(error, 300).text.replace(/\s+/g, " ")}` : ""}`,
  );
}

export class SeoBuildIntelligenceHttpClient implements SeoBuildIntelligencePort {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
    // Heavy calls need the npm-undici transport (own Agent; Node's built-in
    // fetch cannot accept an npm-undici dispatcher). Injectable so tests can
    // observe heavy calls with a mock.
    private readonly heavyFetchImpl: (
      input: string | Request | URL,
      init?: RequestInit,
    ) => Promise<Response> = undiciFetch as typeof fetch,
    // The pause before a retry; injectable so tests do not wait.
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((done) => setTimeout(done, ms)),
  ) {
    if (!this.baseUrl.trim()) {
      throw new Error("SEO_BOT_URL is required for the SEO-Bot intelligence seam (fail-closed)");
    }
    if (!this.apiKey.trim()) {
      throw new Error(
        "SEO_BOT_API_KEY is required for the SEO-Bot intelligence seam (fail-closed); " +
          "the operator dashboard key is never used by this client",
      );
    }
  }

  /**
   * A build-intelligence leg, with the build's spend ledger (when one is open
   * for this client and build) admitting it against the combined measured
   * spend before it is sent and reading SEO-Bot's provider attempts after it
   * answers, success or failure. Without an open ledger this is the plain call.
   */
  private async post<T>(
    path: string,
    body: { run_ref?: string; client_id?: unknown; build_id?: unknown } & Record<string, unknown>,
  ): Promise<T> {
    try {
      return await this.postOnce<T>(path, body);
    } catch (error) {
      // AUD2-F9: one transient answer (429, 502, 503, 504) no longer ends the
      // run. The call is sent once more after a bounded backoff, through the
      // spend ledger again, so the cap still admits it and its spend is read;
      // a second failure is final and says it was retried. A timeout is not
      // such an answer and is final at once (see seoBotRetryDelayMs).
      const delay = seoBotRetryDelayMs(error);
      if (delay === undefined) throw error;
      await this.sleep(delay);
      try {
        return await this.postOnce<T>(path, body);
      } catch (second) {
        if (second instanceof SeoBotIntelligenceError) {
          second.details.transport_attempts = 2;
          second.message = `${second.message} [after one retry: ${(error as Error).message.slice(0, 300)}]`;
        }
        throw second;
      }
    }
  }

  private async postOnce<T>(
    path: string,
    body: { run_ref?: string; client_id?: unknown; build_id?: unknown } & Record<string, unknown>,
  ): Promise<T> {
    const leg = LEG_BY_PATH[path];
    const clientId = typeof body.client_id === "string" ? body.client_id : undefined;
    const buildId = typeof body.build_id === "string" ? body.build_id : undefined;
    const ledger = leg && clientId && buildId ? seoBotSpendLedgerFor(clientId, buildId) : undefined;
    if (!ledger || !leg || !clientId || !buildId) return this.send<T>(path, body);
    const read = () => this.readProviderAttempts(clientId, buildId);
    const routes = legRouteCount(leg, body);
    // P-7: admitted at the leg's worst case; the ceiling sent is the build's
    // cumulative admitted SEO-Bot allowance (never lower than one sent before).
    const admission = await ledger.beforeSeoBotLeg(leg, read, routes);
    const economics = { [SEO_BOT_BUILD_ECONOMICS_HEADERS.buildCeilingUsd]: admission.ceiling_usd };
    const onResponse = (response: Response) =>
      ledger.recordSeoBotBuildSpend(
        leg,
        response.status,
        response.headers.get(SEO_BOT_BUILD_ECONOMICS_HEADERS.buildSpend),
      );
    try {
      return await this.send<T>(path, body, economics, onResponse);
    } finally {
      await ledger.afterSeoBotLeg(leg, read);
    }
  }

  /**
   * SEO-Bot's provider attempts for the run of (clientId, buildId), from the
   * existing machine-authenticated run-evidence route. Never throws: anything
   * other than a valid document is "unavailable" with the reason.
   */
  async readProviderAttempts(
    clientId: string,
    buildId: string,
  ): Promise<SeoBotProviderAttemptsRead> {
    const query = new URLSearchParams({ client_id: clientId, build_id: buildId });
    const path = `${SEO_BOT_PROVIDER_ATTEMPTS_PATH}?${query.toString()}`;
    let response: Response;
    let raw: string;
    try {
      response = await this.fetchImpl(`${stripTrailingSlashes(this.baseUrl)}${path}`, {
        headers: { Authorization: `Bearer ${this.apiKey}` },
        signal: AbortSignal.timeout(30_000),
      });
      raw = await response.text();
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      return {
        status: "unavailable",
        reason: `SEO-Bot provider-attempts unreachable: ${cause}`.slice(0, MESSAGE_LIMIT),
      };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      parsed = undefined;
    }
    if (!response.ok) {
      const body = isRecord(parsed) ? parsed : {};
      const code = optionalString(body.error);
      const message = optionalString(body.message);
      const parts = [`SEO-Bot provider-attempts answered ${response.status}`];
      if (code) parts.push(` ${code}`);
      if (message) parts.push(`: ${message}`);
      return {
        status: "unavailable",
        http_status: response.status,
        reason: parts.join("").slice(0, MESSAGE_LIMIT),
      };
    }
    const violation = providerAttemptsViolation(parsed, { clientId, buildId });
    if (violation)
      return {
        status: "unavailable",
        http_status: response.status,
        reason: `SEO-Bot provider-attempts document rejected: ${violation}`.slice(0, MESSAGE_LIMIT),
      };
    return { status: "ok", document: parsed as SeoBotProviderAttemptsDocument };
  }

  private async send<T>(
    path: string,
    body: { run_ref?: string } & Record<string, unknown>,
    extraHeaders: Record<string, string> = {},
    onResponse?: (response: Response) => void,
  ): Promise<T> {
    // The two heavyweight endpoints generate content for the whole contract
    // in one request (blueprint: 8 batched strategy calls; structured
    // content: prose for all 29 routes). Both take minutes — the legacy
    // generator measured 327s for the same contract — so a blanket 120s cap
    // aborts them mid-generation. Lightweight endpoints keep 120s.
    // The structured-content endpoint also runs the per-route bounded
    // repair loop server-side; a repair-heavy contract legitimately exceeds
    // 15 minutes (golden run #59: the stage reached 1210s and the 900s cap
    // aborted the request while the server was still repairing).
    const heavy =
      path.includes("structured-content") ||
      path.includes("seo-content-blueprint") ||
      // The landscape call embeds live SERP queries whose own timeout is now
      // 90s; several queries can push the endpoint past the 120s light cap
      // (golden run #37).
      path.includes("competitive-landscape");
    const timeoutMs = heavy ? seoBotHeavyCallTimeoutMs() : 120_000;
    // undici's default headersTimeout (300s) kills a request that is still
    // waiting for response headers while the server computes — the heavy
    // endpoints respond after ~5 minutes. The heavy calls therefore use the
    // npm-undici fetch with its OWN Agent: Node's built-in fetch cannot
    // accept an npm-undici dispatcher (separate module instances; passing
    // one fails instantly with "fetch failed" — golden run #13).
    const url = `${stripTrailingSlashes(this.baseUrl)}${path}`;
    const init: RequestInit = {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        ...extraHeaders,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    };
    // The cast bridges npm-undici's Agent to the undici-types Dispatcher
    // bundled with @types/node — same API, separate type lineages. The
    // heavy transport is npm-undici fetch, which accepts its own Agent.
    let response: Response;
    let raw: string;
    try {
      response = heavy
        ? await this.heavyFetchImpl(url, {
            ...init,
            dispatcher: new Agent({ headersTimeout: timeoutMs }),
          } as unknown as RequestInit)
        : await this.fetchImpl(url, init);
      raw = await response.text();
    } catch (error) {
      throw SeoBotIntelligenceError.fromTransport(path, error, timeoutMs, body.run_ref);
    }
    // Whatever the status, SEO-Bot may have spent: record its build-spend summary.
    onResponse?.(response);
    if (!response.ok) {
      throw SeoBotIntelligenceError.fromResponse(
        path,
        response.status,
        raw,
        body.run_ref,
        response.headers.get(SEO_BOT_RUN_ID_HEADER),
        response.headers.get("retry-after"),
      );
    }
    try {
      return JSON.parse(raw) as T;
    } catch (error) {
      throw new BuildError(
        "INTELLIGENCE_PARSE_FAILED",
        `SEO-Bot ${path} answered ${response.status} with an unreadable body: ${(error as Error).message}`,
        false,
        { seo_bot: { endpoint: path, http_status: response.status, run_ref: body.run_ref } },
      );
    }
  }

  private async get(path: string): Promise<Response> {
    try {
      return await this.fetchImpl(`${stripTrailingSlashes(this.baseUrl)}${path}`, {
        headers: { Authorization: `Bearer ${this.apiKey}` },
        signal: AbortSignal.timeout(120_000),
      });
    } catch (error) {
      throw new SeoBotPreflightError(
        "SEO_BOT_UNREACHABLE",
        `SEO-Bot ${path} unreachable: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Every accepted proposal of one client that waits for a release. Reads only; it is free of
   * charge and nothing is retried, so an unavailable SEO-Bot is an error at once. Either the whole
   * list is returned or it throws: a list cut short would look like proposals withdrawn.
   */
  async listImprovementProposals(clientId: string): Promise<ImprovementListing> {
    const proposals = new Map<string, ImprovementProposalV1>();
    let listedAt: string | undefined;
    let cursor: string | undefined;
    const cursors = new Set<string>();
    for (let page = 1; page <= IMPROVEMENT_MAX_PAGES; page += 1) {
      const query = new URLSearchParams({
        client_id: clientId,
        limit: String(IMPROVEMENT_PAGE_SIZE),
        ...(cursor ? { cursor } : {}),
      });
      let response: Response;
      let raw: string;
      try {
        response = await this.fetchImpl(
          `${stripTrailingSlashes(this.baseUrl)}${SEO_BOT_IMPROVEMENT_PROPOSALS_PATH}?${query}`,
          {
            headers: { Authorization: `Bearer ${this.apiKey}` },
            signal: AbortSignal.timeout(30_000),
          },
        );
        raw = await response.text();
      } catch (error) {
        throw new BuildError(
          "SEO_BOT_UNREACHABLE",
          `SEO-Bot could not be reached for the proposal list: ${(error as Error).message}`,
        );
      }
      if (!response.ok) throw improvementListRefusal(response.status, raw, clientId);
      const listed = improvementPage(raw, clientId);
      // The first page's time: the age of the list is the age of its oldest part.
      listedAt ??= listed.listedAt;
      // A proposal seen again moved while the pages were read; the later one is current.
      for (const proposal of listed.proposals) proposals.set(proposal.proposal_id, proposal);
      if (listed.next === undefined)
        return {
          client_id: clientId,
          listed_at: listedAt,
          contract_digest: BOT_INTEROP_CONTRACT_DIGEST,
          proposals: [...proposals.values()],
        };
      if (cursors.has(listed.next)) break;
      cursors.add(listed.next);
      cursor = listed.next;
    }
    throw new BuildError(
      "INTELLIGENCE_PARSE_FAILED",
      `SEO-Bot's proposal list does not end (${proposals.size} proposals read)`,
    );
  }

  /**
   * Authenticated REDESIGN preflight: the public health route proves the
   * network, the machine-authenticated build-intelligence preflight route
   * proves auth, SEO-Bot's own readiness verdict, capabilities, provider
   * configuration, and bot-interop compatibility (package version and
   * contract digest). Every failure maps to one of the SeoBotPreflightError
   * codes and fails closed before any expensive pipeline work.
   */
  async preflight(options?: { requireMarketResearch?: boolean }): Promise<SeoBotPreflightResult> {
    const requireMarketResearch = options?.requireMarketResearch !== false;
    // 1. Network reachability — the public health route.
    const health = await this.get("/health");
    if (!health.ok) {
      throw new SeoBotPreflightError(
        "SEO_BOT_UNREACHABLE",
        `SEO-Bot health check failed (${health.status})`,
      );
    }

    // 2. Machine-authenticated readiness snapshot. 401/403 means the machine
    //    credential is wrong — distinct from the service being unreachable.
    const snapshotResponse = await this.get("/api/build-intelligence/preflight");
    if (!snapshotResponse.ok) {
      const code =
        snapshotResponse.status === 401 || snapshotResponse.status === 403
          ? "SEO_BOT_AUTH_FAILED"
          : "SEO_BOT_UNREACHABLE";
      throw new SeoBotPreflightError(code, `SEO-Bot preflight failed (${snapshotResponse.status})`);
    }
    let snapshot: SeoBotPreflightResult;
    try {
      snapshot = (await snapshotResponse.json()) as SeoBotPreflightResult;
    } catch (error) {
      throw new SeoBotPreflightError(
        "SEO_BOT_CAPABILITY_MISMATCH",
        `SEO-Bot preflight returned an unreadable payload: ${(error as Error).message}`,
      );
    }

    // 3. Producer verdict. `status` is SEO-Bot's own fold of every runtime
    //    check it ran; the field checks below re-verify only the subset this
    //    client has fields for. A producer that reports itself not ready
    //    (a FAIL or UNKNOWN check this client cannot see) is never admitted on
    //    the strength of that subset (L2-S3-001).
    const marketResearchChecks = new Set([
      "dataforseo_configured",
      "competitive_landscape_capability",
    ]);
    if (snapshot.status !== "ready") {
      const checks = snapshot.checks ?? [];
      const blocking = checks.filter(
        (check) =>
          check.status !== "PASS" &&
          (requireMarketResearch || !marketResearchChecks.has(check.name)),
      );
      const onlyMarketResearchUnavailable =
        !requireMarketResearch && checks.length > 0 && blocking.length === 0;
      if (!onlyMarketResearchUnavailable) {
        const failed = blocking.map((check) => `${check.name}=${check.status}`);
        throw new SeoBotPreflightError(
          "SEO_BOT_CAPABILITY_MISMATCH",
          `SEO-Bot reports readiness ${JSON.stringify(snapshot.status)}, not "ready"` +
            (failed.length > 0 ? ` (${failed.join(", ")})` : ""),
        );
      }
    }

    // 4. Required API capabilities + provider configuration.
    const capabilities = snapshot.capabilities ?? ({} as SeoBotPreflightResult["capabilities"]);
    const missingCapabilities = [
      requireMarketResearch && !capabilities.competitive_landscape && "competitive_landscape",
      !capabilities.seo_content_blueprint && "seo_content_blueprint",
      !capabilities.structured_content && "structured_content",
    ].filter((name): name is string => typeof name === "string");
    if (missingCapabilities.length > 0) {
      throw new SeoBotPreflightError(
        "SEO_BOT_CAPABILITY_MISMATCH",
        `SEO-Bot is missing required capabilities: ${missingCapabilities.join(", ")}`,
      );
    }
    const configuration = snapshot.configuration ?? ({} as SeoBotPreflightResult["configuration"]);
    if (
      (requireMarketResearch && !configuration.dataforseo_configured) ||
      !configuration.llm_provider_configured
    ) {
      throw new SeoBotPreflightError(
        "SEO_BOT_CAPABILITY_MISMATCH",
        "SEO-Bot provider configuration is incomplete (DataForSEO or LLM provider not configured)",
      );
    }

    // 5. bot-interop compatibility — same schema line, same contract revision.
    assertBotInteropCompatible(snapshot, {
      version: scopedPkgVersion("@quantum-l9", "bot-interop"),
      contractDigest: BOT_INTEROP_CONTRACT_DIGEST,
    });

    return snapshot;
  }

  async createCompetitiveLandscape(
    request: CompetitiveLandscapeRequest,
  ): Promise<CompetitiveLandscapeArtifact> {
    // C10 F-003: SEO-Bot derives research queries from `research_context`
    // (l9.research-context/v1). With neither declared seeds nor a context,
    // SEO-Bot would research nothing the client stated: refuse before any
    // request instead of buying an unseeded landscape. Route titles are never
    // turned into seeds.
    const seeds = request.seed_queries ?? [];
    if (!request.research_context && seeds.length === 0) {
      throw new BuildError(
        "COMPETITIVE_INTELLIGENCE_REQUIRED",
        "competitive research needs seo_contract.target_keywords or business_facts.service_lines (the research context's offers); route titles are never used as seeds",
      );
    }
    // With a research context no seed_queries are sent and no intent is
    // assigned: SEO-Bot derives both (CTO decision 2026-12-04). Only the
    // legacy path, where no context can be built, sends the operator's
    // declared keywords in the API's {query, intent} shape.
    const endpoint = "/api/build-intelligence/competitive-landscape";
    const runRef = request.run_ref ?? request.build_id;
    const artifact = await this.post<CompetitiveLandscapeArtifact>(endpoint, {
      client_id: request.client_id,
      build_id: request.build_id,
      run_ref: runRef,
      market: request.market,
      ...(request.research_context
        ? {}
        : { seed_queries: seeds.map((query) => ({ query, intent: "commercial" })) }),
      desired_donor_count: request.desired_donor_count,
      // C10 F-006: the client's own domains (bare hosts; SEO-Bot
      // canonicalizes each). Optional on SEO-Bot's request; omitted when empty.
      ...(request.operator_exclusions.length > 0
        ? { operator_exclusions: request.operator_exclusions }
        : {}),
      ...(request.research_context ? { research_context: request.research_context } : {}),
    });
    assertIntelligenceArtifactIntegrity(artifact);
    assertLegArtifactContract(artifact, {
      endpoint,
      artifactType: "competitive_landscape",
      payloadSchema: WEBSITE_INTELLIGENCE_SCHEMAS.competitiveLandscape,
      clientId: request.client_id,
      buildId: request.build_id,
      runRef,
    });
    return artifact;
  }

  async createSEOContentBlueprint(
    request: SEOContentBlueprintRequest,
  ): Promise<SEOContentBlueprintArtifact> {
    const endpoint = "/api/build-intelligence/seo-content-blueprint";
    const runRef = request.run_ref ?? request.build_id;
    const artifact = await this.post<SEOContentBlueprintArtifact>(endpoint, {
      ...request,
      run_ref: runRef,
    });
    assertIntelligenceArtifactIntegrity(artifact);
    assertLegArtifactContract(artifact, {
      endpoint,
      artifactType: "seo_content_blueprint",
      payloadSchema: WEBSITE_INTELLIGENCE_SCHEMAS.seoContentBlueprint,
      clientId: request.client_id,
      buildId: request.build_id,
      runRef,
    });
    return artifact;
  }

  async createStructuredContent(
    request: StructuredContentRequest,
  ): Promise<StructuredContentPackageArtifact> {
    const endpoint = "/api/build-intelligence/structured-content";
    const runRef = request.run_ref ?? request.build_id;
    const artifact = await this.post<StructuredContentPackageArtifact>(endpoint, {
      ...request,
      run_ref: runRef,
    });
    assertIntelligenceArtifactIntegrity(artifact);
    assertLegArtifactContract(artifact, {
      endpoint,
      artifactType: "structured_content_package",
      payloadSchema: WEBSITE_INTELLIGENCE_SCHEMAS.structuredContentPackage,
      clientId: request.client_id,
      buildId: request.build_id,
      runRef,
    });
    return artifact;
  }
}
