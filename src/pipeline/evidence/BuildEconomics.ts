// L9_META: layer=pipeline, role=build_economics_evidence, status=active, version=1.2.0
//
// Per-build unit economics: cumulative spend by class, wall time and attempts
// per stage, persisted beside the build's evidence so it survives resumes. It
// is the single persisted spend ledger for a pipeline build (see SpendLedger);
// the process-local allowances in services/llm.ts and services/images remain
// in-call backstops, not a second record.
//
// SEO-Bot's own provider spend is a second, separately named source
// (`seo_bot`): the receipts SEO-Bot already publishes for the run
// (l9.seo-bot-provider-attempts/v1), copied in after every SEO-Bot leg. It is
// never folded into Website-Bot's `llm` class. `combined` is derived from both
// and says which figures are measured and which are unresolved; an amount that
// could not be read is reported as unresolved, never as zero.

export const BUILD_ECONOMICS_SCHEMA = "website-bot.build-economics/v1" as const;
export const BUILD_ECONOMICS_FILE = "build-economics.json";

export const SPEND_CLASSES = ["dataforseo", "llm", "images"] as const;
export type SpendClass = (typeof SPEND_CLASSES)[number];
export type SpendByClass = Record<SpendClass, number>;
/** Classes an admission can be refused for: Website-Bot's own plus SEO-Bot's leg. */
export type AdmissionClass = SpendClass | "seo_bot";

/**
 * provider_reported: the provider returned the billed usage (LLM).
 * cache_metadata: cost recorded by a fresh image generation in the asset cache.
 * upper_bound: Website-Bot has no billed figure (DataForSEO is billed inside
 * SEO-Bot), so the configured per-call reserve is charged in full.
 */
export type ChargeBasis = "provider_reported" | "cache_metadata" | "upper_bound";

export interface SpendCharge {
  spend_class: SpendClass;
  stage: string;
  run: number;
  amount_usd: number;
  basis: ChargeBasis;
  recorded_at: string;
}

export type EconomicsStageStatus = "running" | "completed" | "failed";

export interface StageEconomics {
  stage: string;
  status: EconomicsStageStatus;
  /** Real executions of the stage (fresh or re-executed), across all runs. */
  attempts: number;
  /** Times a completed stage was reused on resume instead of re-executed. */
  reuses: number;
  wall_time_ms: number;
  spend_usd: SpendByClass;
  spec_digest: string;
  input_digest?: string;
  last_error_code?: string;
  completed_at?: string;
}

export type EconomicsRunStatus = "running" | "success" | "partial" | "failed" | "budget_exceeded";

export interface RunEconomics {
  run: number;
  resumed: boolean;
  cap_usd: number;
  status: EconomicsRunStatus;
  started_at: string;
  completed_at?: string;
  wall_time_ms?: number;
  /** Stages whose checkpoints were reused on this run (resume only). */
  reused_stages: string[];
  /** Completed stages whose reuse was refused, and why (resume only). */
  refused_stages: Array<{ stage: string; reason: string }>;
  /** First stage this run actually executed. */
  resumed_from?: string;
}

export interface BudgetFailure {
  spend_class: AdmissionClass;
  stage: string;
  run: number;
  requested_usd: number;
  spent_class_usd: number;
  /** Combined measured spend (Website-Bot's own plus SEO-Bot's measured). */
  spent_total_usd: number;
  /** SEO-Bot's measured part of spent_total_usd. */
  spent_seo_bot_usd?: number;
  remaining_usd: number;
  cap_usd: number;
  recorded_at: string;
}

/* ── SEO-Bot provider spend (source "seo_bot") ─────────────────────────────── */

/** SEO-Bot's structured-content generation operation (draft and content repair). */
const CONTENT_GENERATION_OPERATION = "STRUCTURED_CONTENT_GENERATION";

export const SEO_BOT_PROVIDER_ATTEMPTS_SCHEMA = "l9.seo-bot-provider-attempts/v1" as const;
export const SEO_BOT_LEGS = [
  "competitive_landscape",
  "seo_content_blueprint",
  "structured_content",
] as const;
export type SeoBotLeg = (typeof SEO_BOT_LEGS)[number];

/** One SEO-Bot provider attempt, copied from SEO-Bot's receipt. */
export interface SeoBotAttempt {
  attempt_id: string;
  seo_run_id: string;
  /** Website-Bot pass (run number) in which this attempt was first read. */
  pass: number;
  /** The SEO-Bot leg after which it was first read. */
  observed_after: SeoBotLeg;
  operation: string;
  /**
   * SEO-Bot's purpose for the call, e.g. "[build-intelligence] structured-content:/revops".
   * A route's draft and its content repair share it. Absent on older records.
   */
  purpose?: string;
  provider: string;
  model: string;
  attempt: "initial" | "repair";
  transport_retry: number;
  dispatched: boolean;
  outcome: string;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  reasoning_tokens: number | null;
  /** Null: SEO-Bot could not price it (usage not reported). Never read as 0. */
  cost_usd: number | null;
  pricing_basis: string;
}

export interface SeoBotLegFailure {
  leg: SeoBotLeg;
  code: string;
  operation: string | null;
  batch: string | null;
  pass: number;
}

export type SeoBotReadStatus = "measured" | "unresolved";

/** One attempt to read SEO-Bot's run evidence, and what it returned. */
export interface SeoBotEvidenceRead {
  pass: number;
  leg: SeoBotLeg;
  /** "before": the first leg of a resumed pass; "after": every leg, success or failure. */
  phase: "before" | "after";
  at: string;
  status: SeoBotReadStatus;
  seo_run_id?: string;
  /** Why the evidence could not be read (status unresolved only). */
  reason?: string;
  http_status?: number;
  attempts_reported?: number;
  new_attempts?: number;
  /**
   * Measured reads only: the document still held every attempt recorded
   * before it, so SEO-Bot's run ledger was not reset (restart or eviction)
   * and any earlier unresolved read of this run is covered by it.
   */
  covers_prior?: boolean;
  /**
   * An unresolved "before" read that SEO-Bot answered 404 while nothing sent
   * to it was left unread: every earlier pass measured and no leg pending
   * (AUD2-D4). SEO-Bot no longer holds the run (a restart or an eviction), and
   * no spend can be missing from the record, so this read does not make its
   * pass unknown. It stays in the record, with its reason.
   */
  evicted?: boolean;
}

/**
 * An SEO-Bot leg admitted while part of the build's SEO-Bot spend was unknown,
 * so the cap was checked against a figure that may be too low.
 */
export interface SeoBotAdmissionWarning {
  pass: number;
  leg: SeoBotLeg;
  at: string;
  /** Passes whose SEO-Bot spend was unresolved or not recorded at admission. */
  unresolved_passes: number[];
  unpriced_attempts: number;
  /** The reservation the leg was admitted against. */
  reserved_usd: number;
  /** Combined measured spend at admission (excludes the unknown part). */
  measured_spend_usd: number;
}

/**
 * One SEO-Bot leg admitted at its published per-leg worst case (P-7). The
 * ceiling sent with the leg is the build's cumulative admitted allowance.
 */
export interface SeoBotLegAdmission {
  pass: number;
  leg: SeoBotLeg;
  at: string;
  /** Routes the leg covers; null for a leg whose bound does not depend on them. */
  routes: number | null;
  /** That leg's worst case (config/seo-bot-spend-bounds.json). */
  reserved_usd: number;
  /** Sum of every per-leg reserve admitted for this build so far, this one included. */
  cumulative_usd: number;
  /** The x-l9-build-ceiling-usd sent: cumulative_usd truncated to 4 places. */
  ceiling_usd: string;
  /** SEO-Bot spend known at admission: max(measured evidence, latest counted_usd). */
  known_seo_bot_usd: number;
}

/** SEO-Bot's x-l9-build-spend (l9.build-spend-summary/v1) as returned after one leg. */
export interface SeoBotBuildSpendReport {
  pass: number;
  leg: SeoBotLeg;
  at: string;
  /** reported: a valid summary; absent: no header; invalid: unreadable (never counted). */
  status: "reported" | "absent" | "invalid";
  http_status: number;
  counted_usd?: number;
  ceiling_usd?: number | null;
  exhausted?: boolean;
  overshoots?: number;
  reason?: string;
}

export interface SeoBotSpendRecord {
  source: "seo_bot";
  evidence_schema: typeof SEO_BOT_PROVIDER_ATTEMPTS_SCHEMA;
  /** First pass recorded with SEO-Bot evidence; earlier passes predate it. */
  recorded_from_pass: number;
  seo_run_id?: string;
  attempts: SeoBotAttempt[];
  leg_failures: SeoBotLegFailure[];
  reads: SeoBotEvidenceRead[];
  /** Legs admitted while SEO-Bot spend was unknown; absent on older records. */
  admission_warnings?: SeoBotAdmissionWarning[];
  /** Per-leg admissions and the cumulative ceiling sent (P-7); absent on older records. */
  leg_admissions?: SeoBotLegAdmission[];
  /** SEO-Bot's build-spend summary after each leg (P-7); absent on older records. */
  build_spend?: SeoBotBuildSpendReport[];
  /**
   * The leg admitted and not yet read after it (AUD2-D4): set before the
   * request is sent, null once its after-read is recorded, whatever that
   * read's outcome. A leg left here was cut off before it could be read, so
   * its spend may be missing. Absent on records written before it existed,
   * which are never treated as fully read.
   */
  pending_leg?: { pass: number; leg: SeoBotLeg; at: string } | null;
}

export interface SeoBotBreakdown {
  measured_usd: number;
  calls: number;
  unpriced: number;
}

/**
 * measured: the pass's last read succeeded. recovered: its last read failed,
 * but a later measured read of the same run still held every earlier attempt,
 * so the pass's spend is in the measured figure (attributed to the pass that
 * read it). unresolved / not_recorded: its spend is unknown.
 */
export type PassSeoBotStatus =
  | "measured"
  | "recovered"
  | "unresolved"
  | "not_called"
  | "not_recorded";

export interface CombinedPass {
  pass: number;
  resumed: boolean;
  status: EconomicsRunStatus;
  website_bot_usd: number;
  seo_bot_status: PassSeoBotStatus;
  seo_bot_measured_usd: number;
  seo_bot_reason?: string;
}

/**
 * The build's whole cost in one place. Derived on every write from `charges`
 * and `seo_bot`; a hand-edited figure fails validation.
 */
export interface CombinedEconomics {
  cap_usd: number;
  /** What the per-build cap is checked against before each paid call or leg. */
  cap_applies_to: "combined_measured";
  website_bot: { spend_usd: number; by_class: SpendByClass };
  seo_bot: {
    measured_usd: number;
    /** Dispatched provider calls. */
    calls: number;
    /** schema_repairs + content_regenerations. */
    repairs: number;
    /** Attempts SEO-Bot labelled "repair": its one bounded schema repair per call. */
    schema_repairs: number;
    /**
     * Second and later structured-content generations of the same route in the
     * run (transport retries excluded). SEO-Bot labels its bounded content
     * repair "initial" with the draft's purpose, so this is how it is counted.
     * A route generated again on a resume counts here too.
     */
    content_regenerations: number;
    attempts: number;
    unpriced_attempts: number;
    by_provider: Record<string, SeoBotBreakdown>;
    by_operation: Record<string, SeoBotBreakdown>;
  };
  total_measured_usd: number;
  passes: CombinedPass[];
  /** True only when every figure above is measured (nothing unresolved or unpriced). */
  complete: boolean;
  unresolved: string[];
  /**
   * "partial" when an SEO-Bot leg was admitted while part of the build's
   * SEO-Bot spend was unknown: the cap could not be fully enforced.
   */
  cap_enforcement: "full" | "partial";
  cap_warnings: string[];
}

/** Which improvement snapshot a build was started with (src/intelligence/improvement-snapshot.ts). */
export interface ImprovementSnapshotRecord {
  /** The file named at the start; the build reads its own copy. */
  path: string;
  digest: string;
}

export interface BuildEconomics {
  schema: typeof BUILD_ECONOMICS_SCHEMA;
  build_id: string;
  client_id: string;
  mode: string;
  build_intent: string;
  spec_path: string;
  spec_digest: string;
  /** The compile request the build realizes; absent on records written before the field. */
  compile_request?: string;
  /** The accepted proposals the build answers; absent when it was started without any. */
  improvement_snapshot?: ImprovementSnapshotRecord;
  currency: "USD";
  cap_usd: number;
  totals: {
    spend_usd: number;
    by_class: SpendByClass;
    wall_time_ms: number;
    runs: number;
    stage_attempts: number;
  };
  runs: RunEconomics[];
  stages: StageEconomics[];
  charges: SpendCharge[];
  budget_failure?: BudgetFailure;
  /** SEO-Bot's provider spend for this build; absent on records that predate it. */
  seo_bot?: SeoBotSpendRecord;
  /** Combined view over both bots; derived, written on every persist. */
  combined?: CombinedEconomics;
  created_at: string;
  updated_at: string;
}

export function zeroSpend(): SpendByClass {
  return { dataforseo: 0, llm: 0, images: 0 };
}

const SHA256 = /^[a-f0-9]{64}$/;

function nonNegative(value: unknown, path: string): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    throw new Error(`${path} must be a non-negative number`);
}

function spendByClass(value: unknown, path: string): void {
  if (!value || typeof value !== "object") throw new Error(`${path} must be an object`);
  // Exactly the spend classes: no missing class and no extra key. A set comparison, so the
  // result does not depend on how keys would sort.
  const keys = new Set(Object.keys(value));
  if (keys.size !== SPEND_CLASSES.length || !SPEND_CLASSES.every((key) => keys.has(key)))
    throw new Error(`${path} must carry exactly ${SPEND_CLASSES.join(", ")}`);
  for (const key of SPEND_CLASSES)
    nonNegative((value as Record<string, unknown>)[key], `${path}.${key}`);
}

/** Fail-closed structural validation; a record that fails is treated as corrupt. */
export function validateBuildEconomics(value: unknown): asserts value is BuildEconomics {
  if (!value || typeof value !== "object") throw new Error("build economics must be an object");
  const record = value as Partial<BuildEconomics>;
  if (record.schema !== BUILD_ECONOMICS_SCHEMA) throw new Error("build economics schema drift");
  for (const key of ["build_id", "client_id", "mode", "build_intent", "spec_path"] as const)
    if (typeof record[key] !== "string" || record[key] === "")
      throw new Error(`build economics ${key} is invalid`);
  if (!SHA256.test(String(record.spec_digest)))
    throw new Error("build economics spec_digest is invalid");
  if (record.compile_request !== undefined && !String(record.compile_request).trim())
    throw new Error("build economics compile_request is empty");
  const snapshot = record.improvement_snapshot;
  if (
    snapshot !== undefined &&
    (typeof snapshot?.path !== "string" || !snapshot.path || !SHA256.test(String(snapshot.digest)))
  )
    throw new Error("build economics improvement_snapshot is invalid");
  if (record.currency !== "USD") throw new Error("build economics currency must be USD");
  nonNegative(record.cap_usd, "cap_usd");
  const totals = record.totals;
  if (!totals) throw new Error("build economics totals missing");
  nonNegative(totals.spend_usd, "totals.spend_usd");
  spendByClass(totals.by_class, "totals.by_class");
  nonNegative(totals.wall_time_ms, "totals.wall_time_ms");
  if (!Number.isInteger(totals.runs) || !Number.isInteger(totals.stage_attempts))
    throw new Error("build economics totals counters are invalid");
  if (
    !Array.isArray(record.runs) ||
    !Array.isArray(record.stages) ||
    !Array.isArray(record.charges)
  )
    throw new Error("build economics lists are invalid");
  for (const [i, stage] of record.stages.entries()) {
    if (!stage || typeof stage.stage !== "string" || stage.stage === "")
      throw new Error(`stages[${i}].stage is invalid`);
    if (!["running", "completed", "failed"].includes(stage.status))
      throw new Error(`stages[${i}].status is invalid`);
    spendByClass(stage.spend_usd, `stages[${i}].spend_usd`);
    if (!SHA256.test(String(stage.spec_digest)))
      throw new Error(`stages[${i}].spec_digest is invalid`);
  }
  for (const [i, charge] of record.charges.entries()) {
    if (!SPEND_CLASSES.includes(charge?.spend_class))
      throw new Error(`charges[${i}].spend_class is invalid`);
    nonNegative(charge.amount_usd, `charges[${i}].amount_usd`);
  }
  // Totals must be derivable from the charges: a hand-edited total is corrupt.
  const derived = zeroSpend();
  for (const charge of record.charges) derived[charge.spend_class] += charge.amount_usd;
  for (const key of SPEND_CLASSES)
    if (Math.abs(derived[key] - totals.by_class[key]) > 1e-6)
      throw new Error(`totals.by_class.${key} does not match recorded charges`);
  validateCombinedEconomics(record as BuildEconomics);
}

/* ── Combined view ─────────────────────────────────────────────────────────── */

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function addBreakdown(
  table: Record<string, SeoBotBreakdown>,
  key: string,
  attempt: SeoBotAttempt,
): void {
  const row = table[key] ?? { measured_usd: 0, calls: 0, unpriced: 0 };
  table[key] = row;
  if (attempt.dispatched) row.calls += 1;
  if (attempt.cost_usd === null) row.unpriced += 1;
  else row.measured_usd = round6(row.measured_usd + attempt.cost_usd);
}

/** The SEO-Bot status of one pass: the last evidence read of that pass decides. */
function passSeoBotStatus(
  record: Pick<BuildEconomics, "seo_bot">,
  pass: number,
): { status: PassSeoBotStatus; reason?: string } {
  const seo = record.seo_bot;
  if (!seo || pass < seo.recorded_from_pass)
    return {
      status: "not_recorded",
      reason: "pass predates SEO-Bot spend recording; its SEO-Bot cost is unknown",
    };
  let index = -1;
  seo.reads.forEach((read, position) => {
    // An evicted read (AUD2-D4) hides no spend, so it never decides the pass.
    if (read.pass === pass && read.evicted !== true) index = position;
  });
  const last = seo.reads[index];
  if (!last) return { status: "not_called" };
  if (last.status === "measured") return { status: "measured" };
  const recovery = seo.reads
    .slice(index + 1)
    .find((read) => read.status === "measured" && read.covers_prior === true);
  if (recovery)
    return {
      status: "recovered",
      reason: `last read unresolved (${last.reason ?? "no reason"}); recovered by a later measured read in pass ${recovery.pass} that still held every earlier attempt`,
    };
  return { status: "unresolved", reason: last.reason ?? "SEO-Bot evidence could not be read" };
}

function capWarningText(warning: SeoBotAdmissionWarning): string {
  const unknown: string[] = [];
  if (warning.unresolved_passes.length > 0)
    unknown.push(`SEO-Bot spend unresolved for pass ${warning.unresolved_passes.join(", ")}`);
  if (warning.unpriced_attempts > 0)
    unknown.push(`${warning.unpriced_attempts} unpriced SEO-Bot attempt(s)`);
  return `pass ${warning.pass}: ${warning.leg} admitted against $${warning.measured_spend_usd.toFixed(4)} measured + $${warning.reserved_usd.toFixed(4)} reserved while ${unknown.join(" and ")}`;
}

/** Derive the combined view from the record's charges, runs and SEO-Bot evidence. */
export function deriveCombinedEconomics(
  record: Pick<BuildEconomics, "cap_usd" | "charges" | "runs" | "seo_bot">,
): CombinedEconomics {
  const byClass = zeroSpend();
  for (const charge of record.charges) byClass[charge.spend_class] += charge.amount_usd;
  for (const key of SPEND_CLASSES) byClass[key] = round6(byClass[key]);
  const websiteUsd = round6(SPEND_CLASSES.reduce((sum, key) => sum + byClass[key], 0));

  const attempts = record.seo_bot?.attempts ?? [];
  const byProvider: Record<string, SeoBotBreakdown> = {};
  const byOperation: Record<string, SeoBotBreakdown> = {};
  let seoUsd = 0;
  let calls = 0;
  let schemaRepairs = 0;
  let unpriced = 0;
  const generationsByRoute = new Map<string, number>();
  for (const attempt of attempts) {
    addBreakdown(byProvider, attempt.provider, attempt);
    addBreakdown(byOperation, attempt.operation, attempt);
    if (attempt.dispatched) calls += 1;
    if (attempt.attempt === "repair") schemaRepairs += 1;
    if (
      attempt.operation === CONTENT_GENERATION_OPERATION &&
      attempt.attempt === "initial" &&
      attempt.transport_retry === 0 &&
      attempt.dispatched &&
      attempt.purpose
    ) {
      const key = `${attempt.seo_run_id}\u0000${attempt.purpose}`;
      generationsByRoute.set(key, (generationsByRoute.get(key) ?? 0) + 1);
    }
    if (attempt.cost_usd === null) unpriced += 1;
    else seoUsd += attempt.cost_usd;
  }
  seoUsd = round6(seoUsd);
  let contentRegenerations = 0;
  for (const count of generationsByRoute.values()) contentRegenerations += count - 1;

  const unresolved: string[] = [];
  const passes: CombinedPass[] = record.runs.map((run) => {
    const websitePass = round6(
      record.charges
        .filter((charge) => charge.run === run.run)
        .reduce((sum, charge) => sum + charge.amount_usd, 0),
    );
    const seoPass = round6(
      attempts
        .filter((attempt) => attempt.pass === run.run)
        .reduce((sum, attempt) => sum + (attempt.cost_usd ?? 0), 0),
    );
    const seo = passSeoBotStatus(record, run.run);
    if (seo.status === "unresolved" || seo.status === "not_recorded")
      unresolved.push(`pass ${run.run}: SEO-Bot spend ${seo.status} (${seo.reason})`);
    return {
      pass: run.run,
      resumed: run.resumed,
      status: run.status,
      website_bot_usd: websitePass,
      seo_bot_status: seo.status,
      seo_bot_measured_usd: seoPass,
      ...(seo.reason ? { seo_bot_reason: seo.reason } : {}),
    };
  });
  if (unpriced > 0)
    unresolved.push(
      `${unpriced} SEO-Bot provider attempt(s) carry no cost (usage not reported); measured_usd excludes them`,
    );

  return {
    cap_usd: record.cap_usd,
    cap_applies_to: "combined_measured",
    website_bot: { spend_usd: websiteUsd, by_class: byClass },
    seo_bot: {
      measured_usd: seoUsd,
      calls,
      repairs: schemaRepairs + contentRegenerations,
      schema_repairs: schemaRepairs,
      content_regenerations: contentRegenerations,
      attempts: attempts.length,
      unpriced_attempts: unpriced,
      by_provider: byProvider,
      by_operation: byOperation,
    },
    total_measured_usd: round6(websiteUsd + seoUsd),
    passes,
    complete: unresolved.length === 0,
    unresolved,
    cap_enforcement: (record.seo_bot?.admission_warnings ?? []).length > 0 ? "partial" : "full",
    cap_warnings: (record.seo_bot?.admission_warnings ?? []).map(capWarningText),
  };
}

/** Passes whose SEO-Bot spend is unknown right now (unresolved or not recorded). */
export function unknownSeoBotPasses(record: Pick<BuildEconomics, "runs" | "seo_bot">): {
  unresolved: number[];
  notRecorded: number[];
} {
  const unresolved: number[] = [];
  const notRecorded: number[] = [];
  for (const run of record.runs) {
    const status = passSeoBotStatus(record, run.run).status;
    if (status === "unresolved") unresolved.push(run.run);
    if (status === "not_recorded") notRecorded.push(run.run);
  }
  return { unresolved, notRecorded };
}

/**
 * SEO-Bot's MEASURED spend: the sum of priced attempts. Unpriced attempts and
 * unresolved reads are not in it (their amount is unknown, not zero); the cap
 * check that uses it records an admission warning whenever that is the case.
 */
export function seoBotMeasuredUsd(record: Pick<BuildEconomics, "seo_bot">): number {
  return round6(
    (record.seo_bot?.attempts ?? []).reduce((sum, attempt) => sum + (attempt.cost_usd ?? 0), 0),
  );
}

/** The end-of-run line: the combined total, both bots, and what is not measured. */
export function formatEconomicsLine(record: BuildEconomics): string {
  const combined = deriveCombinedEconomics(record);
  const seo = combined.seo_bot;
  const open = combined.passes.filter(
    (pass) => pass.seo_bot_status === "unresolved" || pass.seo_bot_status === "not_recorded",
  );
  const openPasses = open.map((pass) => pass.pass).join(", ");
  // An unknown amount is never printed as a figure: with nothing measured the
  // SEO-Bot part is only "UNRESOLVED", not "$0.0000".
  const measured = `$${seo.measured_usd.toFixed(4)} SEO-Bot`;
  let seoText = measured;
  if (open.length > 0 && seo.attempts > 0)
    seoText = `${measured} measured + UNRESOLVED for pass ${openPasses}`;
  else if (open.length > 0) seoText = `SEO-Bot UNRESOLVED for pass ${openPasses}`;
  const unpriced = seo.unpriced_attempts > 0 ? `, ${seo.unpriced_attempts} unpriced` : "";
  const qualifier = combined.complete ? "total" : "measured total (incomplete)";
  const classes = combined.website_bot.by_class;
  const enforcement =
    combined.cap_enforcement === "partial"
      ? `; CAP NOT FULLY ENFORCED: ${combined.cap_warnings.length} SEO-Bot leg(s) admitted while SEO-Bot spend was unknown`
      : "";
  return (
    `Build economics: $${combined.total_measured_usd.toFixed(4)} ${qualifier} ` +
    `($${combined.website_bot.spend_usd.toFixed(4)} Website-Bot, ${seoText}, ` +
    `${seo.calls} calls, ${seo.repairs} repairs${unpriced}) of cap $${record.cap_usd.toFixed(2)} ` +
    `[cap applies to combined measured spend${enforcement}; Website-Bot dataforseo $${classes.dataforseo.toFixed(4)}, ` +
    `llm $${classes.llm.toFixed(4)}, images $${classes.images.toFixed(4)}]`
  );
}

function usd(value: number): string {
  return `$${value.toFixed(4)}`;
}

/**
 * The full report for one record, as the hand-run reader prints it. Works on
 * records that predate SEO-Bot recording: their passes read "not_recorded".
 */
export function formatEconomicsReport(record: BuildEconomics): string {
  const combined = deriveCombinedEconomics(record);
  const lines = [
    `Build ${record.client_id}/${record.build_id} (${record.mode}, ${record.build_intent})`,
    formatEconomicsLine(record),
    `Cap: $${record.cap_usd.toFixed(2)}, checked against combined measured spend before every Website-Bot LLM call, paid stage and SEO-Bot leg`,
    "",
    "Website-Bot (own ledger, by class):",
  ];
  for (const key of SPEND_CLASSES)
    lines.push(`  ${key.padEnd(12)} ${usd(combined.website_bot.by_class[key])}`);
  lines.push(`  ${"total".padEnd(12)} ${usd(combined.website_bot.spend_usd)}`, "");
  const seo = combined.seo_bot;
  lines.push(
    `SEO-Bot (${record.seo_bot?.seo_run_id ?? "run id not read"}; source ${SEO_BOT_PROVIDER_ATTEMPTS_SCHEMA}):`,
    seo.attempts > 0
      ? `  measured ${usd(seo.measured_usd)} over ${seo.attempts} attempt(s): ${seo.calls} dispatched call(s), ${seo.repairs} repair(s) (${seo.schema_repairs} schema, ${seo.content_regenerations} content regeneration), ${seo.unpriced_attempts} unpriced`
      : "  no SEO-Bot provider attempt has been read (see Passes for whether that is measured or unresolved)",
  );
  lines.push(
    ...breakdownLines("provider", seo.by_provider),
    ...breakdownLines("operation", seo.by_operation),
  );
  for (const failure of record.seo_bot?.leg_failures ?? []) lines.push(legFailureLine(failure));
  lines.push("", "Passes:");
  for (const pass of combined.passes) lines.push(passLine(pass));
  lines.push("");
  if (combined.complete) lines.push("Every figure above is measured.");
  else
    lines.push(
      "NOT MEASURED (the total above excludes these):",
      ...combined.unresolved.map((entry) => `  - ${entry}`),
    );
  if (combined.cap_enforcement === "partial")
    lines.push(
      "",
      "CAP NOT FULLY ENFORCED (legs admitted while SEO-Bot spend was unknown):",
      ...combined.cap_warnings.map((entry) => `  - ${entry}`),
    );
  return lines.join("\n");
}

function breakdownLines(title: string, rows: Record<string, SeoBotBreakdown>): string[] {
  const keys = Object.keys(rows).sort((left, right) => left.localeCompare(right));
  if (keys.length === 0) return [];
  return [
    `  by ${title}:`,
    ...keys.map((key) => {
      const row = rows[key] as SeoBotBreakdown;
      const unpriced = row.unpriced > 0 ? `, ${row.unpriced} unpriced` : "";
      return `    ${key.padEnd(32)} ${usd(row.measured_usd)}  ${row.calls} call(s)${unpriced}`;
    }),
  ];
}

function legFailureLine(failure: SeoBotLegFailure): string {
  const at = failure.operation ? ` at ${failure.operation}` : "";
  const batch = failure.batch ? `/${failure.batch}` : "";
  return `  leg failure (pass ${failure.pass}): ${failure.leg} ${failure.code}${at}${batch}`;
}

function passLine(pass: CombinedPass): string {
  const resumed = pass.resumed ? " (resume)" : "";
  const measured =
    pass.seo_bot_status === "measured" || pass.seo_bot_measured_usd > 0
      ? ` ${usd(pass.seo_bot_measured_usd)} first read in this pass`
      : "";
  const reason = pass.seo_bot_reason ? ` — ${pass.seo_bot_reason}` : "";
  return `  pass ${pass.pass}${resumed} ${pass.status}: Website-Bot ${usd(pass.website_bot_usd)}; SEO-Bot ${pass.seo_bot_status}${measured}${reason}`;
}

/* ── Validation of the SEO-Bot source and the combined view ────────────────── */

const LEGS = new Set<string>(SEO_BOT_LEGS);

function nullableCount(value: unknown, path: string): void {
  if (value === null) return;
  if (!Number.isInteger(value) || (value as number) < 0)
    throw new Error(`${path} must be a non-negative integer or null`);
}

function validateSeoBot(seo: unknown): void {
  if (!seo || typeof seo !== "object") throw new Error("seo_bot must be an object");
  const record = seo as Partial<SeoBotSpendRecord>;
  if (record.source !== "seo_bot") throw new Error("seo_bot.source must be seo_bot");
  if (record.evidence_schema !== SEO_BOT_PROVIDER_ATTEMPTS_SCHEMA)
    throw new Error("seo_bot.evidence_schema drift");
  if (!Number.isInteger(record.recorded_from_pass) || (record.recorded_from_pass as number) < 1)
    throw new Error("seo_bot.recorded_from_pass is invalid");
  if (
    !Array.isArray(record.attempts) ||
    !Array.isArray(record.leg_failures) ||
    !Array.isArray(record.reads)
  )
    throw new Error("seo_bot lists are invalid");
  const ids = new Set<string>();
  for (const [i, attempt] of record.attempts.entries()) {
    const path = `seo_bot.attempts[${i}]`;
    validateSeoBotAttempt(attempt, path);
    if (ids.has(attempt.attempt_id)) throw new Error(`${path}.attempt_id is duplicated`);
    ids.add(attempt.attempt_id);
  }
  for (const [i, read] of record.reads.entries()) validateSeoBotRead(read, `seo_bot.reads[${i}]`);
  if (record.admission_warnings !== undefined && !Array.isArray(record.admission_warnings))
    throw new Error("seo_bot.admission_warnings must be a list");
  for (const [i, warning] of (record.admission_warnings ?? []).entries()) {
    const path = `seo_bot.admission_warnings[${i}]`;
    if (!LEGS.has(warning?.leg)) throw new Error(`${path}.leg is invalid`);
    nonNegative(warning.reserved_usd, `${path}.reserved_usd`);
    nonNegative(warning.measured_spend_usd, `${path}.measured_spend_usd`);
    if (!Array.isArray(warning.unresolved_passes))
      throw new Error(`${path}.unresolved_passes is invalid`);
  }
  validateLegAdmissions(record.leg_admissions);
  validateBuildSpendReports(record.build_spend);
  const pending = record.pending_leg;
  if (
    pending !== undefined &&
    pending !== null &&
    (!LEGS.has(pending.leg) || !Number.isInteger(pending.pass) || typeof pending.at !== "string")
  )
    throw new Error("seo_bot.pending_leg is invalid");
}

const CEILING_TEXT = /^\d+(\.\d{1,4})?$/;

function validateLegAdmissions(admissions: SeoBotLegAdmission[] | undefined): void {
  if (admissions === undefined) return;
  if (!Array.isArray(admissions)) throw new Error("seo_bot.leg_admissions must be a list");
  let cumulative = 0;
  for (const [i, entry] of admissions.entries()) {
    const path = `seo_bot.leg_admissions[${i}]`;
    if (!LEGS.has(entry?.leg)) throw new Error(`${path}.leg is invalid`);
    if (entry.routes !== null) nullableCount(entry.routes, `${path}.routes`);
    nonNegative(entry.reserved_usd, `${path}.reserved_usd`);
    nonNegative(entry.cumulative_usd, `${path}.cumulative_usd`);
    nonNegative(entry.known_seo_bot_usd, `${path}.known_seo_bot_usd`);
    // The cumulative allowance never falls: it only ever adds an admitted reserve.
    if (entry.cumulative_usd + 1e-9 < cumulative)
      throw new Error(`${path}.cumulative_usd fell below an earlier admission`);
    cumulative = entry.cumulative_usd;
    if (typeof entry.ceiling_usd !== "string" || !CEILING_TEXT.test(entry.ceiling_usd))
      throw new Error(`${path}.ceiling_usd is not a decimal with at most 4 places`);
  }
}

function validateBuildSpendReports(reports: SeoBotBuildSpendReport[] | undefined): void {
  if (reports === undefined) return;
  if (!Array.isArray(reports)) throw new Error("seo_bot.build_spend must be a list");
  for (const [i, entry] of reports.entries()) {
    const path = `seo_bot.build_spend[${i}]`;
    if (!LEGS.has(entry?.leg)) throw new Error(`${path}.leg is invalid`);
    if (!["reported", "absent", "invalid"].includes(entry.status))
      throw new Error(`${path}.status is invalid`);
    if (entry.status === "reported") nonNegative(entry.counted_usd, `${path}.counted_usd`);
    else if (entry.counted_usd !== undefined)
      throw new Error(`${path} counts spend from an ${entry.status} summary`);
    if (entry.status === "invalid" && (typeof entry.reason !== "string" || entry.reason === ""))
      throw new Error(`${path} is invalid without a reason`);
  }
}

function validateSeoBotAttempt(attempt: SeoBotAttempt, path: string): void {
  for (const key of ["attempt_id", "seo_run_id", "operation", "provider", "model"] as const)
    if (typeof attempt?.[key] !== "string" || attempt[key] === "")
      throw new Error(`${path}.${key} is invalid`);
  if (!Number.isInteger(attempt.pass) || attempt.pass < 1)
    throw new Error(`${path}.pass is invalid`);
  if (!LEGS.has(attempt.observed_after)) throw new Error(`${path}.observed_after is invalid`);
  if (attempt.attempt !== "initial" && attempt.attempt !== "repair")
    throw new Error(`${path}.attempt is invalid`);
  if (attempt.cost_usd !== null) nonNegative(attempt.cost_usd, `${path}.cost_usd`);
  nullableCount(attempt.prompt_tokens, `${path}.prompt_tokens`);
  nullableCount(attempt.completion_tokens, `${path}.completion_tokens`);
  nullableCount(attempt.reasoning_tokens, `${path}.reasoning_tokens`);
}

function validateSeoBotRead(read: SeoBotEvidenceRead, path: string): void {
  if (!LEGS.has(read?.leg)) throw new Error(`${path}.leg is invalid`);
  if (read.status !== "measured" && read.status !== "unresolved")
    throw new Error(`${path}.status is invalid`);
  if (read.status === "unresolved" && (typeof read.reason !== "string" || read.reason === ""))
    throw new Error(`${path} is unresolved without a reason`);
  if (read.covers_prior !== undefined && typeof read.covers_prior !== "boolean")
    throw new Error(`${path}.covers_prior is invalid`);
  if (read.evicted !== undefined) {
    if (read.evicted !== true) throw new Error(`${path}.evicted is invalid`);
    if (read.status !== "unresolved" || read.phase !== "before" || read.http_status !== 404)
      throw new Error(`${path}.evicted applies only to an unresolved before-read answered 404`);
  }
}

/** Validate the optional SEO-Bot source and require `combined` to equal its derivation. */
export function validateCombinedEconomics(record: BuildEconomics): void {
  if (record.seo_bot !== undefined) validateSeoBot(record.seo_bot);
  if (record.combined === undefined) return;
  if (JSON.stringify(record.combined) !== JSON.stringify(deriveCombinedEconomics(record)))
    throw new Error("combined does not match the recorded charges and SEO-Bot evidence");
}
