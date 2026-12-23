// L9_META: layer=pipeline, role=build_spend_ledger, status=active, version=1.3.0
//
// One persisted spend ledger per build, enforced across resumes. Every paid
// call or paid stage is admitted against the remaining cap BEFORE it starts;
// a denial is a typed BUDGET_EXCEEDED failure naming the class and amounts.
// Admission never interrupts a call that is already in flight.
//
// The cap is checked against the build's combined measured spend: Website-Bot's
// own charges plus the SEO-Bot provider spend read from SEO-Bot's run evidence
// after every SEO-Bot leg (see recordSeoBotEvidence). SEO-Bot spend that could
// not be read is recorded as unresolved, never as zero, and cannot be counted.
//
// P-7 (SEO-Bot #214): each SEO-Bot leg is admitted at SEO-Bot's published
// worst case for that leg (config/seo-bot-spend-bounds.json), against the
// combined spend with SEO-Bot's part taken as the larger of the measured run
// evidence and the counted_usd SEO-Bot last returned in x-l9-build-spend. The
// leg then carries x-l9-build-ceiling-usd: the CUMULATIVE admitted SEO-Bot
// allowance of the build (every admitted per-leg reserve, this one included,
// persisted across resumes), truncated to 4 places, so it never decreases.

import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type {
  SeoBotProviderAttemptsDocument,
  SeoBotProviderAttemptsRead,
} from "../intelligence/SeoBuildIntelligencePort.js";
import { BuildError } from "./BuildError.js";
import {
  type AdmissionClass,
  BUILD_ECONOMICS_FILE,
  BUILD_ECONOMICS_SCHEMA,
  type BudgetFailure,
  type BuildEconomics,
  type ChargeBasis,
  deriveCombinedEconomics,
  type EconomicsRunStatus,
  type ImprovementSnapshotRecord,
  type RunEconomics,
  SEO_BOT_PROVIDER_ATTEMPTS_SCHEMA,
  type SeoBotBuildSpendReport,
  type SeoBotEvidenceRead,
  type SeoBotLeg,
  type SeoBotLegAdmission,
  type SeoBotSpendRecord,
  SPEND_CLASSES,
  type SpendClass,
  type StageEconomics,
  seoBotMeasuredUsd,
  unknownSeoBotPasses,
  validateBuildEconomics,
  zeroSpend,
} from "./evidence/BuildEconomics.js";
import {
  formatBuildCeilingUsd,
  loadSeoBotSpendBounds,
  type SeoBotSpendBounds,
  seoBotLegUpperBoundUsd,
} from "./SeoBotSpendBounds.js";

export const DEFAULT_BUILD_CAP_USD = 10;

/** Reserve admitted before a paid call whose exact cost is unknown up front. */
export interface SpendReserves {
  /** Minimum remaining budget required before each LLM dispatch. */
  llm: number;
  /** Charged per SEO-Bot paid stage execution (DataForSEO is billed inside SEO-Bot). */
  dataforseo: number;
  /** Reserved before image generation when the spec sets no generation budget. */
  images: number;
}

export const DEFAULT_SPEND_RESERVES: SpendReserves = {
  llm: 0.05,
  // SEO-Bot's own per-call DataForSEO class cap (observed: "$1.988 + reserve
  // $0.05 exceeds $2"). Charged in full because no billed figure is returned.
  dataforseo: 2,
  images: 0.05,
};

/** The l9.build-spend-summary/v1 schema SEO-Bot returns in x-l9-build-spend. */
export const SEO_BOT_BUILD_SPEND_SUMMARY_SCHEMA = "l9.build-spend-summary/v1" as const;

export interface SpendLedgerIdentity {
  buildId: string;
  clientId: string;
  mode: string;
  buildIntent: string;
  specPath: string;
  specDigest: string;
  /** The compile request the build realizes; a resume without one reuses the recorded request. */
  compileRequest?: string;
  /** The proposals a new build answers. A resume keeps the recorded ones and ignores this. */
  improvementSnapshot?: ImprovementSnapshotRecord;
}

export interface OpenSpendLedgerOptions extends SpendLedgerIdentity {
  /** Directory holding build-economics.json; undefined keeps the ledger in memory. */
  rootDir?: string;
  /** Explicit cap for this run; on resume, omitted keeps the persisted cap. */
  capUsd?: number;
  resume: boolean;
  reserves?: Partial<SpendReserves>;
  /** SEO-Bot's per-leg bounds; omitted loads config/seo-bot-spend-bounds.json. */
  seoBotBounds?: SeoBotSpendBounds;
  now?: () => Date;
}

const EPSILON = 1e-9;

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

export function economicsPath(rootDir: string): string {
  return join(rootDir, BUILD_ECONOMICS_FILE);
}

/** Read and validate a persisted economics record; corrupt is a hard failure. */
export function readBuildEconomics(rootDir: string): BuildEconomics | undefined {
  const path = economicsPath(rootDir);
  if (!existsSync(path)) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf-8"));
    validateBuildEconomics(parsed);
  } catch (error) {
    throw new BuildError(
      "CHECKPOINT_INVALID",
      `Build economics record ${path} is corrupt: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parsed;
}

export class SpendLedger {
  private readonly reserves: SpendReserves;
  private readonly seoBotBounds: SeoBotSpendBounds;
  private readonly now: () => Date;
  private runStartedMs = 0;
  private activeStage: string | undefined;
  private denial: BudgetFailure | undefined;

  private constructor(
    private record: BuildEconomics,
    private readonly rootDir: string | undefined,
    reserves: SpendReserves,
    seoBotBounds: SeoBotSpendBounds,
    now: () => Date,
  ) {
    this.reserves = reserves;
    this.seoBotBounds = seoBotBounds;
    this.now = now;
  }

  static open(options: OpenSpendLedgerOptions): SpendLedger {
    const now = options.now ?? (() => new Date());
    const reserves = { ...DEFAULT_SPEND_RESERVES, ...options.reserves };
    for (const [key, value] of Object.entries(reserves))
      if (!Number.isFinite(value) || value < 0)
        throw new BuildError("VALIDATION_FAILED", `spend reserve ${key} must be non-negative`);
    if (options.capUsd !== undefined && (!Number.isFinite(options.capUsd) || options.capUsd <= 0))
      throw new BuildError("VALIDATION_FAILED", "build budget cap must be a positive number");
    const seoBotBounds = options.seoBotBounds ?? loadSeoBotSpendBounds();
    const existing = options.rootDir ? readBuildEconomics(options.rootDir) : undefined;
    if (options.resume) {
      if (!existing)
        throw new BuildError(
          "RESUME_STATE_MISSING",
          `Cannot resume ${options.buildId}: no ${BUILD_ECONOMICS_FILE} under ${options.rootDir ?? "(memory)"}; start a new build`,
        );
      SpendLedger.assertSameBuild(existing, options);
      // A record written before SEO-Bot spend was recorded starts recording
      // from the next pass; the passes before it stay "not_recorded".
      existing.seo_bot ??= emptySeoBotRecord((existing.runs.at(-1)?.run ?? 0) + 1);
      if (options.compileRequest) existing.compile_request = options.compileRequest;
      const ledger = new SpendLedger(existing, options.rootDir, reserves, seoBotBounds, now);
      if (options.capUsd !== undefined) ledger.record.cap_usd = options.capUsd;
      return ledger;
    }
    if (existing)
      throw new BuildError(
        "EVIDENCE_RESUME_CONFLICT",
        `Build ${options.buildId} already has spend history; resume it with --resume ${options.buildId} or start a new build id`,
      );
    const timestamp = now().toISOString();
    const record: BuildEconomics = {
      schema: BUILD_ECONOMICS_SCHEMA,
      build_id: options.buildId,
      client_id: options.clientId,
      mode: options.mode,
      build_intent: options.buildIntent,
      spec_path: options.specPath,
      spec_digest: options.specDigest,
      ...(options.compileRequest ? { compile_request: options.compileRequest } : {}),
      ...(options.improvementSnapshot ? { improvement_snapshot: options.improvementSnapshot } : {}),
      currency: "USD",
      cap_usd: options.capUsd ?? DEFAULT_BUILD_CAP_USD,
      totals: { spend_usd: 0, by_class: zeroSpend(), wall_time_ms: 0, runs: 0, stage_attempts: 0 },
      runs: [],
      stages: [],
      charges: [],
      seo_bot: emptySeoBotRecord(1),
      created_at: timestamp,
      updated_at: timestamp,
    };
    return new SpendLedger(record, options.rootDir, reserves, seoBotBounds, now);
  }

  private static assertSameBuild(existing: BuildEconomics, options: SpendLedgerIdentity): void {
    if (existing.build_id !== options.buildId || existing.client_id !== options.clientId)
      throw new BuildError(
        "EVIDENCE_IDENTITY_MISMATCH",
        `Economics record belongs to ${existing.client_id}/${existing.build_id}, not ${options.clientId}/${options.buildId}`,
      );
    if (existing.mode !== options.mode)
      throw new BuildError(
        "RESUME_INPUT_CHANGED",
        `Cannot resume ${options.buildId}: mode changed ${existing.mode} -> ${options.mode}`,
      );
    if (existing.build_intent !== options.buildIntent)
      throw new BuildError(
        "RESUME_INPUT_CHANGED",
        `Cannot resume ${options.buildId}: build intent changed ${existing.build_intent} -> ${options.buildIntent}`,
      );
    if (
      existing.spec_digest !== options.specDigest &&
      !SpendLedger.isPipelineRewrite(existing, options)
    ) {
      const bound = existing.stages
        .filter((stage) => stage.status === "completed")
        .map((stage) => stage.stage);
      throw new BuildError(
        "RESUME_INPUT_CHANGED",
        `Cannot resume ${options.buildId}: spec digest changed ${existing.spec_digest.slice(0, 12)} -> ${options.specDigest.slice(0, 12)}; completed stages bound to the old spec: ${bound.join(", ") || "(none)"}`,
        false,
        { previous_spec_digest: existing.spec_digest, current_spec_digest: options.specDigest },
      );
    }
  }

  get snapshot(): BuildEconomics {
    return structuredClone(this.record);
  }

  get capUsd(): number {
    return this.record.cap_usd;
  }

  /**
   * True when the spec's current digest is one this build's own pipeline
   * produced by rewriting the spec (provisioning persists a deploy block), as
   * recorded in spec-rewrites.json. Any other change is a changed input.
   */
  private static isPipelineRewrite(
    existing: BuildEconomics,
    options: SpendLedgerIdentity & { rootDir?: string },
  ): boolean {
    if (!options.rootDir) return false;
    const record = readSpecRewrites(options.rootDir);
    return Boolean(
      record &&
        record.build_id === existing.build_id &&
        record.original_spec_digest === existing.spec_digest &&
        record.rewrites.some((rewrite) => rewrite.spec_digest === options.specDigest),
    );
  }

  /**
   * Record that a stage of this build rewrote the spec file, leaving it at
   * `specDigest`. The build stays bound to its original spec digest; a resume
   * may present either.
   */
  acceptSpecRewrite(stage: string, specDigest: string): void {
    if (!this.rootDir) return;
    if (!/^[a-f0-9]{64}$/.test(specDigest))
      throw new BuildError("VALIDATION_FAILED", `spec rewrite digest for ${stage} is invalid`);
    const existing = readSpecRewrites(this.rootDir);
    const record: SpecRewrites = existing ?? {
      schema: SPEC_REWRITES_SCHEMA,
      build_id: this.record.build_id,
      original_spec_digest: this.record.spec_digest,
      rewrites: [],
    };
    if (!record.rewrites.some((rewrite) => rewrite.spec_digest === specDigest))
      record.rewrites.push({ stage, spec_digest: specDigest, at: this.now().toISOString() });
    const path = join(this.rootDir, SPEC_REWRITES_FILE);
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, "utf-8");
    renameSync(temporary, path);
  }

  get specDigest(): string {
    return this.record.spec_digest;
  }

  get buildId(): string {
    return this.record.build_id;
  }

  get clientId(): string {
    return this.record.client_id;
  }

  /** Combined measured spend: Website-Bot's own plus SEO-Bot's measured spend. */
  get spentUsd(): number {
    return round(this.record.totals.spend_usd + this.seoBotSpentUsd);
  }

  /** Website-Bot's own spend (the `totals` of the record). */
  get websiteBotSpentUsd(): number {
    return this.record.totals.spend_usd;
  }

  /** SEO-Bot spend measured from its run evidence; unresolved amounts are not in it. */
  get seoBotSpentUsd(): number {
    return seoBotMeasuredUsd(this.record);
  }

  /**
   * SEO-Bot spend known now: the larger of the measured run evidence and the
   * counted_usd SEO-Bot last returned in x-l9-build-spend (P-7 reconciliation).
   */
  get seoBotKnownSpendUsd(): number {
    const reported = (this.record.seo_bot?.build_spend ?? []).filter(
      (entry) => entry.status === "reported",
    );
    const counted = reported.at(-1)?.counted_usd ?? 0;
    return round(Math.max(this.seoBotSpentUsd, counted));
  }

  /** Sum of every per-leg SEO-Bot reserve admitted for this build, across passes. */
  get seoBotAdmittedUsd(): number {
    return this.record.seo_bot?.leg_admissions?.at(-1)?.cumulative_usd ?? 0;
  }

  /** The SEO-Bot bound of `leg` for `routes` routes (config/seo-bot-spend-bounds.json). */
  seoBotLegReserveUsd(leg: SeoBotLeg, routes: number | null): number {
    return seoBotLegUpperBoundUsd(this.seoBotBounds, leg, routes ?? 0);
  }

  get remainingUsd(): number {
    return round(Math.max(0, this.record.cap_usd - this.spentUsd));
  }

  get reserve(): Readonly<SpendReserves> {
    return this.reserves;
  }

  get currentStage(): string | undefined {
    return this.activeStage;
  }

  get currentRun(): number {
    return this.record.runs.at(-1)?.run ?? 0;
  }

  /** The most recent admission denial, if any (survives a stage re-wrapping the error). */
  get lastDenial(): BudgetFailure | undefined {
    return this.denial;
  }

  stageRecord(stage: string): StageEconomics | undefined {
    return this.record.stages.find((entry) => entry.stage === stage);
  }

  beginRun(resumed: boolean): void {
    this.runStartedMs = Date.now();
    this.denial = undefined;
    const run: RunEconomics = {
      run: this.currentRun + 1,
      resumed,
      cap_usd: this.record.cap_usd,
      status: "running",
      started_at: this.now().toISOString(),
      reused_stages: [],
      refused_stages: [],
    };
    this.record.runs.push(run);
    // SEO-Bot legs of this build are routed to this ledger while the pass runs.
    bindSeoBotLedger(this);
    this.record.totals.runs = this.record.runs.length;
    this.persist();
  }

  noteReuse(stage: string): void {
    const run = this.requireRun();
    run.reused_stages.push(stage);
    const entry = this.stageRecord(stage);
    if (entry) entry.reuses += 1;
    this.persist();
  }

  noteRefusal(stage: string, reason: string): void {
    const run = this.requireRun();
    run.refused_stages.push({ stage, reason });
    run.resumed_from ??= stage;
    this.persist();
  }

  /** The first stage of a resumed run that the build had not completed. */
  noteFrontier(stage: string): void {
    this.requireRun().resumed_from ??= stage;
    this.persist();
  }

  beginStage(stage: string): void {
    this.activeStage = stage;
    const entry = this.ensureStage(stage);
    entry.status = "running";
    entry.attempts += 1;
    this.record.totals.stage_attempts += 1;
    this.persist();
  }

  endStage(
    stage: string,
    outcome: { ok: boolean; durationMs: number; inputDigest?: string; errorCode?: string },
  ): void {
    const entry = this.ensureStage(stage);
    entry.wall_time_ms += Math.max(0, outcome.durationMs);
    entry.spec_digest = this.record.spec_digest;
    if (outcome.ok) {
      entry.status = "completed";
      entry.completed_at = this.now().toISOString();
      if (outcome.inputDigest) entry.input_digest = outcome.inputDigest;
      delete entry.last_error_code;
    } else {
      entry.status = "failed";
      entry.last_error_code = outcome.errorCode ?? "UNKNOWN";
      delete entry.completed_at;
    }
    this.activeStage = undefined;
    this.persist();
  }

  /**
   * Admit a paid call/stage of `amountUsd` for `spendClass`. Denial throws a
   * non-recoverable BUDGET_EXCEEDED before any money is committed.
   */
  admit(
    spendClass: AdmissionClass,
    amountUsd: number,
    stage = this.activeStage ?? "pipeline",
  ): void {
    // Admission counts SEO-Bot's spend at the larger of its measured evidence
    // and what SEO-Bot last reported counting for this build (P-7).
    const seoBot = this.seoBotKnownSpendUsd;
    const spent = round(this.record.totals.spend_usd + seoBot);
    const remaining = this.record.cap_usd - spent;
    if (amountUsd <= remaining + EPSILON && remaining > EPSILON) return;
    this.denial = {
      spend_class: spendClass,
      stage,
      run: this.currentRun,
      requested_usd: round(amountUsd),
      spent_class_usd: round(
        spendClass === "seo_bot" ? seoBot : this.record.totals.by_class[spendClass],
      ),
      spent_total_usd: round(spent),
      ...(seoBot > 0 ? { spent_seo_bot_usd: seoBot } : {}),
      remaining_usd: round(Math.max(0, remaining)),
      cap_usd: this.record.cap_usd,
      recorded_at: this.now().toISOString(),
    };
    this.record.budget_failure = this.denial;
    this.persist();
    throw this.budgetError(this.denial);
  }

  budgetError(denial: BudgetFailure): BuildError {
    const seoBot =
      denial.spent_seo_bot_usd === undefined
        ? ""
        : ` (SEO-Bot $${denial.spent_seo_bot_usd.toFixed(4)} measured)`;
    return new BuildError(
      "BUDGET_EXCEEDED",
      `Build budget exceeded at ${denial.stage}: class ${denial.spend_class} spent $${denial.spent_class_usd.toFixed(4)} + requested $${denial.requested_usd.toFixed(4)}; build spent $${denial.spent_total_usd.toFixed(4)}${seoBot} of cap $${denial.cap_usd.toFixed(4)} (remaining $${denial.remaining_usd.toFixed(4)})`,
      false,
      { ...denial },
    );
  }

  charge(
    spendClass: SpendClass,
    amountUsd: number,
    basis: ChargeBasis,
    stage = this.activeStage ?? "pipeline",
  ): void {
    if (!Number.isFinite(amountUsd) || amountUsd < 0)
      throw new BuildError("VALIDATION_FAILED", `invalid ${spendClass} charge ${amountUsd}`);
    if (amountUsd === 0) return;
    this.record.charges.push({
      spend_class: spendClass,
      stage,
      run: this.currentRun,
      amount_usd: amountUsd,
      basis,
      recorded_at: this.now().toISOString(),
    });
    this.ensureStage(stage).spend_usd[spendClass] += amountUsd;
    this.persist();
  }

  /**
   * Before an SEO-Bot leg is requested, admit it at SEO-Bot's published worst
   * case for that leg (config/seo-bot-spend-bounds.json; `routes` is the
   * number of routes the leg covers, null where the bound ignores it) against
   * the combined spend, SEO-Bot's part taken at the larger of its measured
   * evidence and the counted_usd it last reported.
   *
   * The evidence is read once first when the build's SEO-Bot spend may be
   * stale: on the first leg of a resumed pass, or whenever an earlier read of
   * this build is unresolved. If spend is still unknown after that read
   * (unresolved or not-recorded passes, or unpriced attempts), the leg is not
   * refused for it — an evidence outage must not stop a build — but the
   * admission is recorded as a warning: the cap could not be fully enforced.
   *
   * Throws BUDGET_EXCEEDED before the request is sent, and records nothing
   * else for the refused leg. Returns the admission, whose ceiling_usd is the
   * x-l9-build-ceiling-usd to send: the build's cumulative admitted allowance.
   */
  async beforeSeoBotLeg(
    leg: SeoBotLeg,
    read: () => Promise<SeoBotProviderAttemptsRead>,
    routes: number | null = null,
  ): Promise<SeoBotLegAdmission> {
    const pass = this.currentRun;
    const seo = this.seoBotRecord();
    const run = this.record.runs.at(-1);
    const firstLegOfResume = run?.resumed && !seo.reads.some((entry) => entry.pass === pass);
    const before = unknownSeoBotPasses(this.record);
    // Nothing sent to SEO-Bot is unread: no pass is unknown and no leg was cut
    // off before its after-read. A 404 now only says SEO-Bot forgot the run.
    const fullyRead =
      seo.pending_leg === null && before.unresolved.length === 0 && before.notRecorded.length === 0;
    if (firstLegOfResume || before.unresolved.length > 0)
      await this.recordSeoBotEvidence(leg, "before", read, { evictable: fullyRead });
    const reserved = this.seoBotLegReserveUsd(leg, routes);
    this.admit("seo_bot", reserved);
    const admission = this.recordLegAdmission(leg, routes, reserved);
    this.markPending(leg);
    this.warnIfSpendUnknown(leg, reserved);
    return admission;
  }

  /** Record an admission warning when part of the build's SEO-Bot spend is unknown. */
  private warnIfSpendUnknown(leg: SeoBotLeg, reserved: number): void {
    const seo = this.seoBotRecord();
    const unknown = unknownSeoBotPasses(this.record);
    const unresolvedPasses = [...unknown.notRecorded, ...unknown.unresolved].sort((a, b) => a - b);
    const unpriced = seo.attempts.filter((attempt) => attempt.cost_usd === null).length;
    if (unresolvedPasses.length === 0 && unpriced === 0) return;
    seo.admission_warnings ??= [];
    seo.admission_warnings.push({
      pass: this.currentRun,
      leg,
      at: this.now().toISOString(),
      unresolved_passes: unresolvedPasses,
      unpriced_attempts: unpriced,
      reserved_usd: reserved,
      measured_spend_usd: this.spentUsd,
    });
    this.persist();
  }

  /**
   * Add an admitted leg's reserve to the build's cumulative SEO-Bot allowance
   * and fix the ceiling it is sent with: truncated to 4 places, never lower
   * than a ceiling sent earlier in the build.
   */
  private recordLegAdmission(
    leg: SeoBotLeg,
    routes: number | null,
    reserved: number,
  ): SeoBotLegAdmission {
    const seo = this.seoBotRecord();
    const previous = seo.leg_admissions?.at(-1);
    const cumulative = round((previous?.cumulative_usd ?? 0) + reserved);
    const ceiling = formatBuildCeilingUsd(cumulative);
    if (previous && Number(ceiling) < Number(previous.ceiling_usd))
      throw new BuildError(
        "VALIDATION_FAILED",
        `SEO-Bot build ceiling would fall from ${previous.ceiling_usd} to ${ceiling}`,
      );
    const admission: SeoBotLegAdmission = {
      pass: this.currentRun,
      leg,
      at: this.now().toISOString(),
      routes,
      reserved_usd: reserved,
      cumulative_usd: cumulative,
      ceiling_usd: ceiling,
      known_seo_bot_usd: this.seoBotKnownSpendUsd,
    };
    seo.leg_admissions ??= [];
    seo.leg_admissions.push(admission);
    this.persist();
    return admission;
  }

  /**
   * Record SEO-Bot's x-l9-build-spend (l9.build-spend-summary/v1) returned
   * with a leg's response, whatever its status. A missing or unreadable
   * summary is recorded as such and never counted.
   */
  recordSeoBotBuildSpend(leg: SeoBotLeg, httpStatus: number, header: string | null): void {
    const entry: SeoBotBuildSpendReport = {
      pass: this.currentRun,
      leg,
      at: this.now().toISOString(),
      status: "absent",
      http_status: httpStatus,
    };
    if (header !== null) Object.assign(entry, parseBuildSpendSummary(header, this));
    const seo = this.seoBotRecord();
    seo.build_spend ??= [];
    seo.build_spend.push(entry);
    this.persist();
  }

  /** Mark `leg` as sent and not yet read after (AUD2-D4); called once it is admitted. */
  private markPending(leg: SeoBotLeg): void {
    this.seoBotRecord().pending_leg = { pass: this.currentRun, leg, at: this.now().toISOString() };
    this.persist();
  }

  /**
   * After an SEO-Bot leg, whatever its outcome: read the run's provider
   * attempts and add the ones not yet recorded. Never throws; a read that
   * fails is recorded as unresolved with its reason.
   */
  async afterSeoBotLeg(
    leg: SeoBotLeg,
    read: () => Promise<SeoBotProviderAttemptsRead>,
  ): Promise<void> {
    try {
      await this.recordSeoBotEvidence(leg, "after", read);
      // The leg has been read after, whatever the read found: it is no longer pending.
      this.seoBotRecord().pending_leg = null;
      this.persist();
    } catch {
      // recordSeoBotEvidence records every read failure itself; a failure here
      // is a persistence failure, which must not replace the leg's own outcome.
    }
  }

  /** Read SEO-Bot's run evidence once and merge it into the record. */
  async recordSeoBotEvidence(
    leg: SeoBotLeg,
    phase: SeoBotEvidenceRead["phase"],
    read: () => Promise<SeoBotProviderAttemptsRead>,
    options: { evictable?: boolean } = {},
  ): Promise<void> {
    let result: SeoBotProviderAttemptsRead;
    try {
      result = await read();
    } catch (error) {
      result = {
        status: "unavailable",
        reason: `evidence read threw: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    const entry: SeoBotEvidenceRead = {
      pass: this.currentRun,
      leg,
      phase,
      at: this.now().toISOString(),
      status: result.status === "ok" ? "measured" : "unresolved",
    };
    if (result.status === "ok") {
      // Before merging: did SEO-Bot's ledger for this run keep every attempt
      // already recorded? Only then does this read cover earlier unresolved ones.
      const held = new Set(result.document.attempts.map((receipt) => receipt.attempt_id));
      entry.covers_prior = this.seoBotRecord()
        .attempts.filter((attempt) => attempt.seo_run_id === result.document.run_id)
        .every((attempt) => held.has(attempt.attempt_id));
      const added = this.mergeSeoBotDocument(leg, result.document);
      entry.seo_run_id = result.document.run_id;
      entry.attempts_reported = result.document.attempts.length;
      entry.new_attempts = added;
    } else {
      entry.reason = result.reason;
      if (result.http_status !== undefined) entry.http_status = result.http_status;
      if (options.evictable && phase === "before" && result.http_status === 404)
        entry.evicted = true;
    }
    this.seoBotRecord().reads.push(entry);
    this.persist();
  }

  private mergeSeoBotDocument(leg: SeoBotLeg, document: SeoBotProviderAttemptsDocument): number {
    const seo = this.seoBotRecord();
    const pass = this.currentRun;
    seo.seo_run_id = document.run_id;
    const seen = new Set(seo.attempts.map((attempt) => attempt.attempt_id));
    let added = 0;
    for (const receipt of document.attempts) {
      if (seen.has(receipt.attempt_id)) continue;
      seen.add(receipt.attempt_id);
      added += 1;
      seo.attempts.push({
        attempt_id: receipt.attempt_id,
        seo_run_id: document.run_id,
        pass,
        observed_after: leg,
        operation: receipt.operation,
        purpose: receipt.purpose,
        provider: receipt.provider,
        model: receipt.model,
        attempt: receipt.attempt,
        transport_retry: receipt.transport_retry,
        dispatched: receipt.dispatched,
        outcome: receipt.outcome,
        prompt_tokens: receipt.prompt_tokens,
        completion_tokens: receipt.completion_tokens,
        reasoning_tokens: receipt.reasoning_tokens,
        cost_usd: receipt.cost_usd,
        pricing_basis: receipt.pricing_basis,
      });
    }
    // Leg failures carry no id: SEO-Bot's list is cumulative for the run, so a
    // failure is new when the document holds more of that kind than recorded.
    const key = (failure: {
      leg: string;
      code: string;
      operation: string | null;
      batch: string | null;
    }) =>
      `${failure.leg}\u0000${failure.code}\u0000${failure.operation ?? ""}\u0000${failure.batch ?? ""}`;
    const recorded = new Map<string, number>();
    for (const failure of seo.leg_failures)
      recorded.set(key(failure), (recorded.get(key(failure)) ?? 0) + 1);
    const reported = new Map<string, number>();
    for (const failure of document.leg_failures) {
      const k = key(failure);
      reported.set(k, (reported.get(k) ?? 0) + 1);
      if ((reported.get(k) ?? 0) > (recorded.get(k) ?? 0))
        seo.leg_failures.push({
          leg: failure.leg,
          code: failure.code,
          operation: failure.operation,
          batch: failure.batch,
          pass,
        });
    }
    return added;
  }

  private seoBotRecord(): SeoBotSpendRecord {
    this.record.seo_bot ??= emptySeoBotRecord(Math.max(1, this.currentRun));
    return this.record.seo_bot;
  }

  finishRun(status: EconomicsRunStatus): void {
    const run = this.requireRun();
    const elapsed = Date.now() - this.runStartedMs;
    run.status = status;
    run.completed_at = this.now().toISOString();
    run.wall_time_ms = elapsed;
    this.record.totals.wall_time_ms += elapsed;
    releaseSeoBotSpendLedger(this);
    this.persist();
  }

  private requireRun(): RunEconomics {
    const run = this.record.runs.at(-1);
    if (!run) throw new BuildError("VALIDATION_FAILED", "spend ledger run was not started");
    return run;
  }

  private ensureStage(stage: string): StageEconomics {
    let entry = this.stageRecord(stage);
    if (!entry) {
      entry = {
        stage,
        status: "running",
        attempts: 0,
        reuses: 0,
        wall_time_ms: 0,
        spend_usd: zeroSpend(),
        spec_digest: this.record.spec_digest,
      };
      this.record.stages.push(entry);
    }
    return entry;
  }

  private persist(): void {
    this.record.updated_at = this.now().toISOString();
    // Totals are always re-derived from the charge list so rounding never drifts.
    const byClass = zeroSpend();
    for (const charge of this.record.charges) byClass[charge.spend_class] += charge.amount_usd;
    for (const key of SPEND_CLASSES) byClass[key] = round(byClass[key]);
    this.record.totals.by_class = byClass;
    this.record.totals.spend_usd = round(SPEND_CLASSES.reduce((sum, key) => sum + byClass[key], 0));
    this.record.combined = deriveCombinedEconomics(this.record);
    validateBuildEconomics(this.record);
    if (!this.rootDir) return;
    const path = economicsPath(this.rootDir);
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.tmp`;
    const fd = openSync(temporary, "w", 0o600);
    try {
      writeFileSync(fd, `${JSON.stringify(this.record, null, 2)}\n`, "utf-8");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      renameSync(temporary, path);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}

/** Read one x-l9-build-spend value; anything but a usable summary of this build is invalid. */
function parseBuildSpendSummary(
  header: string,
  ledger: SpendLedger,
): Pick<
  SeoBotBuildSpendReport,
  "status" | "counted_usd" | "ceiling_usd" | "exhausted" | "overshoots" | "reason"
> {
  let summary: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(header);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return { status: "invalid", reason: "x-l9-build-spend is not a JSON object" };
    summary = parsed as Record<string, unknown>;
  } catch (error) {
    return {
      status: "invalid",
      reason: `x-l9-build-spend is not JSON: ${(error as Error).message}`,
    };
  }
  if (summary.schema !== SEO_BOT_BUILD_SPEND_SUMMARY_SCHEMA)
    return { status: "invalid", reason: `schema is not ${SEO_BOT_BUILD_SPEND_SUMMARY_SCHEMA}` };
  if (summary.client_id !== ledger.clientId || summary.build_id !== ledger.buildId)
    return { status: "invalid", reason: "summary belongs to another build" };
  const counted = summary.counted_usd;
  if (typeof counted !== "number" || !Number.isFinite(counted) || counted < 0)
    return { status: "invalid", reason: "counted_usd is not a non-negative number" };
  const ceiling = summary.ceiling_usd;
  return {
    status: "reported",
    counted_usd: round(counted),
    ceiling_usd: typeof ceiling === "number" && Number.isFinite(ceiling) ? ceiling : null,
    exhausted: summary.exhausted === true,
    overshoots: Array.isArray(summary.overshoots) ? summary.overshoots.length : 0,
  };
}

function emptySeoBotRecord(fromPass: number): SeoBotSpendRecord {
  return {
    source: "seo_bot",
    evidence_schema: SEO_BOT_PROVIDER_ATTEMPTS_SCHEMA,
    recorded_from_pass: fromPass,
    attempts: [],
    leg_failures: [],
    reads: [],
    admission_warnings: [],
    pending_leg: null,
  };
}

/*
 * The SEO-Bot HTTP client finds the build's ledger by (client_id, build_id),
 * the identity every SEO-Bot leg request already carries, so the existing
 * stages need no new wiring. The most recently opened ledger for a build wins.
 */
const seoBotLedgers = new Map<string, SpendLedger>();

function seoBotLedgerKey(clientId: string, buildId: string): string {
  return `${clientId}\u0000${buildId}`;
}

function bindSeoBotLedger(ledger: SpendLedger): void {
  seoBotLedgers.set(seoBotLedgerKey(ledger.clientId, ledger.buildId), ledger);
}

/** The open spend ledger of a build, if this process opened one. */
export function seoBotSpendLedgerFor(clientId: string, buildId: string): SpendLedger | undefined {
  return seoBotLedgers.get(seoBotLedgerKey(clientId, buildId));
}

/** Stop routing a build's SEO-Bot evidence to this ledger. */
export function releaseSeoBotSpendLedger(ledger: SpendLedger): void {
  const key = seoBotLedgerKey(ledger.clientId, ledger.buildId);
  if (seoBotLedgers.get(key) === ledger) seoBotLedgers.delete(key);
}

export const SPEC_REWRITES_FILE = "spec-rewrites.json";
const SPEC_REWRITES_SCHEMA = "website-bot.spec-rewrites/v1";

/** Spec rewrites a build's own stages made (see SpendLedger.acceptSpecRewrite). */
export interface SpecRewrites {
  schema: typeof SPEC_REWRITES_SCHEMA;
  build_id: string;
  original_spec_digest: string;
  rewrites: Array<{ stage: string; spec_digest: string; at: string }>;
}

function readSpecRewrites(rootDir: string): SpecRewrites | undefined {
  const path = join(rootDir, SPEC_REWRITES_FILE);
  if (!existsSync(path)) return undefined;
  let value: Partial<SpecRewrites>;
  try {
    value = JSON.parse(readFileSync(path, "utf-8")) as Partial<SpecRewrites>;
  } catch (error) {
    throw new BuildError(
      "RESUME_STATE_MISSING",
      `${path} is unreadable: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (
    value.schema !== SPEC_REWRITES_SCHEMA ||
    typeof value.build_id !== "string" ||
    typeof value.original_spec_digest !== "string" ||
    !Array.isArray(value.rewrites)
  )
    throw new BuildError("RESUME_STATE_MISSING", `${path} is not a ${SPEC_REWRITES_SCHEMA} record`);
  return value as SpecRewrites;
}
