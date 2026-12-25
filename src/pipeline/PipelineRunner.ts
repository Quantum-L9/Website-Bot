// L9_META: layer=pipeline, role=orchestration_engine, status=active, version=4.2.0
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type Database from "better-sqlite3";
import { createModuleLogger } from "../core/logger.js";
import { MissingAltTextError, resolveAltText } from "../services/images/ImageAltText.js";
import { memoryOutcome, withBuildMemoryOutcome } from "../services/memory.js";
import { budgetedLLM } from "./BudgetedLLM.js";
import { type BuildContext, clientAssetRoot, clientPersistentAssetRoot } from "./BuildContext.js";
import { getBuildDb, llmUsage, syncEvidenceIndexToDb } from "./BuildDB.js";
import { BuildError } from "./BuildError.js";
import type { EconomicsRunStatus } from "./evidence/BuildEconomics.js";
import {
  evidenceDigest,
  sanitizeEvidenceDetails,
  sanitizeEvidenceText,
} from "./evidence/EvidenceCanonicalizer.js";
import type { EvidenceKind, EvidenceReference } from "./evidence/EvidenceReference.js";
import {
  type ImageAssetManifest,
  type ResolvedImageAsset,
  variantExtension,
  variantStagedPath,
} from "./evidence/ImageAssetManifest.js";
import {
  REDESIGN_ARTIFACT_STAGES,
  supersedeStaleRedesignIntelligence,
} from "./evidence/RedesignIntelligenceArtifacts.js";
import type { StageFailureEvidence } from "./evidence/StageFailureEvidence.js";
import { admitPaidStage } from "./PaidStageAdmission.js";
import { checkpointDigest, checkpointIsValid, type StageCheckpoint } from "./StageCheckpoint.js";

const logger = createModuleLogger("pipeline:runner");

/**
 * Resolve the on-disk path for a persisted generated asset, preferring the
 * persistent prompt-hash cache, then the per-build copy, then the original.
 */
/** Alt text for a hydrated asset: recorded alt, operator slot alt, or section-derived. */
function hydratedAltText(ctx: BuildContext, asset: ImageAssetManifest["assets"][number]): string {
  const slot = { id: asset.slotId, placement: asset.placement };
  const slotAlt = ctx.domainSpec.assets?.imageSlots?.find(
    (candidate) => candidate.id === asset.slotId,
  )?.altText;
  try {
    return resolveAltText(slot, [asset.altText, slotAlt], {
      businessName: ctx.domainSpec.business_name,
      routes: ctx.domainSpec.routes,
    });
  } catch (error) {
    if (error instanceof MissingAltTextError)
      throw new BuildError("VALIDATION_FAILED", error.message);
    throw error;
  }
}

function resolveAssetAbsolutePath(
  asset: ImageAssetManifest["assets"][number],
  generatedRoot: string,
  buildGeneratedRoot: string,
): string {
  // ImageGenerationStage stages the optimised file as
  // `<promptHash>-<sha256[0:16]>.<ext>`; `<promptHash>.png` is the raw provider
  // output, whose bytes differ from the manifest's sha256.
  const extension = asset.outputPath.split(".").pop();
  const optimizedName = asset.promptHash
    ? `${asset.promptHash}-${asset.sha256.slice(0, 16)}.${extension}`
    : undefined;
  for (const root of [generatedRoot, buildGeneratedRoot]) {
    const candidate = optimizedName ? resolve(root, optimizedName) : undefined;
    if (candidate && existsSync(candidate)) return candidate;
  }
  const hashedPersistent = asset.promptHash
    ? resolve(generatedRoot, `${asset.promptHash}.png`)
    : undefined;
  const hashedBuild = asset.promptHash
    ? resolve(buildGeneratedRoot, `${asset.promptHash}.png`)
    : undefined;
  if (hashedPersistent && existsSync(hashedPersistent)) return hashedPersistent;
  if (hashedBuild && existsSync(hashedBuild)) return hashedBuild;
  const original = asset.originalPath;
  if (original && existsSync(original)) return original;
  return hashedPersistent ?? original ?? "";
}

/**
 * Context a resumable stage produces and consumes that is not itself evidence.
 * When the stage passes, the runner records the produced fields and a
 * fingerprint of the consumed ones beside its checkpoint. On resume the stage
 * is reused only when the fingerprint still matches (the copy, schemas,
 * tokens, blueprint and images it would assemble from are unchanged), and the
 * produced fields are restored so later stages see what an uninterrupted run
 * would have given them. Evidence-backed context (assembly, build proof,
 * publication, deployment, release) is restored from the evidence itself in
 * hydrateSkippedStage.
 */
const STAGE_CONTEXT: Record<
  string,
  { produces: ReadonlyArray<keyof BuildContext>; consumes: ReadonlyArray<keyof BuildContext> }
> = {
  "site-assembler": {
    produces: ["outputDir", "siteConfig", "deployTarget"],
    consumes: [
      "domainSpec",
      "buildIntent",
      "generatedContent",
      "generatedSchemas",
      "designTokens",
      "websiteBlueprint",
      "pageContentContract",
      "structuredContentPackage",
      "sourceSiteManifest",
      "imageAssetPlan",
      "resolvedImages",
      "leadCaptureVerification",
      "contactActionVerification",
    ],
  },
  // Campaign 11 L6 6c. The compile request file is not context; its digest is re-checked by the
  // stage's canResume against the stored realization record, so a changed pin recompiles. Like the
  // assembler it gives downstream stages siteConfig (gap G-02, D-23 Q3) and deployTarget (R-06);
  // a resume that left them unset failed image QA on the delivered logo (WB-1 reactivation).
  "compiler-realization": {
    produces: ["outputDir", "siteConfig", "deployTarget"],
    consumes: ["domainSpec", "buildIntent", "imageAssetPlan", "resolvedImages"],
  },
};

interface StageContextSnapshot {
  schema: "website-bot.stage-context/v1";
  buildId: string;
  stage: string;
  outputDigest: string;
  inputFingerprint: string;
  context: Partial<Record<keyof BuildContext, unknown>>;
}

/** Maps become sorted entry lists so a fingerprint is order- and type-stable. */
function fingerprintValue(value: unknown): unknown {
  if (value instanceof Map)
    return [...value.entries()]
      .map(([key, entry]) => [String(key), fingerprintValue(entry)] as const)
      .sort(([left], [right]) => left.localeCompare(right));
  if (Array.isArray(value)) return value.map(fingerprintValue);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, fingerprintValue(entry)]),
    );
  return value;
}

function contextFingerprint(ctx: BuildContext, fields: ReadonlyArray<keyof BuildContext>): string {
  return evidenceDigest(
    Object.fromEntries(fields.map((field) => [field, fingerprintValue(ctx[field]) ?? null])),
  );
}

/** A throw from a stage's own canResume, as distinct from the runner's verdict on its answer. */
class ResumeCheckFailure extends Error {
  constructor(override readonly cause: unknown) {
    super("stage resume check failed");
  }
}

async function checkResume(answer: Promise<boolean>): Promise<boolean> {
  return answer.catch((error: unknown) => {
    throw new ResumeCheckFailure(error);
  });
}

/** The HTTP status of a failed provider answer, when the error carries one (SEO-Bot). */
function providerStatusOf(error: BuildError | null): { providerStatus?: number } {
  const seoBot = error?.context?.seo_bot as { http_status?: unknown } | undefined;
  return typeof seoBot?.http_status === "number" ? { providerStatus: seoBot.http_status } : {};
}

export interface StageEvidenceDeclaration {
  inputs(ctx: BuildContext): EvidenceKind[];
  outputs(ctx: BuildContext): EvidenceKind[];
  resumable: boolean;
  externalMutation: boolean;
}

export interface StageRunResult {
  externalId?: string;
}

export interface Stage {
  name: string;
  version?: string;
  evidence?: StageEvidenceDeclaration;
  canResume?(ctx: BuildContext, checkpoint: StageCheckpoint): Promise<boolean>;
  run(ctx: BuildContext): Promise<void | StageRunResult>;
}

export class PipelineRunner {
  private readonly stages: Stage[] = [];
  private readonly skipSet: Set<string>;
  private reusing = false;
  /**
   * While reusing, the evidence each kind held when the next stage originally
   * ran: the outputs of the reused prefix, in order. A completed stage's
   * inputs are compared against this view, not against the live index, so a
   * later stage that rewrote a kind (site-build rewrites assembly) does not
   * look like a changed input to the stage before it.
   */
  private reuseView = new Map<EvidenceKind, EvidenceReference>();

  private readonly mandatory: Set<string>;

  /**
   * @param mandatoryStages stages whose failure ends the run whatever the
   *   error's `recoverable` flag says (the plan's mandatory set). Only a
   *   recoverable failure of a stage outside it lets the run continue, as
   *   "partial".
   */
  constructor(skipStages: string[] = [], mandatoryStages: readonly string[] = []) {
    this.skipSet = new Set(skipStages);
    this.mandatory = new Set(mandatoryStages);
  }

  register(stage: Stage): this {
    this.stages.push(stage);
    return this;
  }

  async run(ctx: BuildContext): Promise<void> {
    // Each build records its own memory outcome, even when builds share a process.
    return withBuildMemoryOutcome(() => this.runBuild(ctx));
  }

  private async runBuild(ctx: BuildContext): Promise<void> {
    const { db, sqlite } = getBuildDb();
    let finalStatus: "success" | "failed" | "partial" = "success";
    let errorCode: string | undefined;
    let errorMessage: string | undefined;
    const ledger = ctx.spendLedger;
    let economicsStatus: EconomicsRunStatus = "failed";
    // Strict resume applies while the run is still inside the prefix of stages
    // the build already completed; the first stage that cannot be reused is the
    // resume frontier and everything from it on executes normally.
    this.reusing = Boolean(ledger && ctx.resume);
    // The run's resume intent, captured once. Refusing a checkpoint below ends
    // checkpoint reuse (ctx.resume); it does not unbuy sealed intelligence.
    ctx.resumeIntent = ctx.resume;
    this.reuseView = new Map();

    try {
      if (ledger) {
        ledger.beginRun(ctx.resume);
        ctx.llm = budgetedLLM(ctx.llm, ledger);
      }
      await this.recordBuildStart(ctx, sqlite);
      await this.supersedeStaleIntelligence(ctx);
      await this.restoreOutputDir(ctx);

      for (const stage of this.stages) {
        if (this.skipSet.has(stage.name)) {
          await this.recordSkip(ctx, sqlite, stage.name, "CLI flag");
          continue;
        }
        const checkpoint = this.reusing
          ? await this.readCheckpointStrict(ctx, stage.name)
          : await ctx.evidenceStore.readCheckpoint(stage.name);
        const result = await this.runStage(ctx, sqlite, stage, checkpoint);
        if (result.status !== "failed") continue;
        const { recoverable, code, message } = result.failed;
        // Recoverable never means "continue past a mandatory stage": a run
        // that kept going would buy content, publish or deploy on the output
        // of a stage that failed, and fail only at terminal convergence.
        if (!recoverable || this.mandatory.has(stage.name)) {
          finalStatus = "failed";
          errorCode = code ?? "UNKNOWN";
          errorMessage = recoverable
            ? `${message} (mandatory stage ${stage.name} failed; the run stops here)`
            : message;
          break;
        }
        finalStatus = "partial";
      }

      await this.recordBuildFinish(ctx, db, sqlite, finalStatus, errorCode, errorMessage);
      economicsStatus =
        errorCode === "BUDGET_EXCEEDED"
          ? "budget_exceeded"
          : finalStatus === "failed"
            ? "failed"
            : finalStatus;
    } finally {
      ledger?.finishRun(economicsStatus);
      this.recordMemoryOutcome(ctx);
      sqlite.close();
    }

    if (finalStatus === "failed")
      throw new BuildError(errorCode as never, errorMessage ?? "Pipeline failed");
    logger.info(
      { buildId: ctx.buildId, status: finalStatus, evidenceRoot: ctx.evidenceStore.rootDir },
      "Pipeline complete",
    );
  }

  /**
   * Resume intent outlives a refused checkpoint, so sealed intelligence is
   * reused by its own lineage. That must not reach a stage whose own version
   * changed since it completed: its output is recomputed. Decided once, before
   * any stage runs, because the SEO-Bot preflight and the spend admission ask
   * what later stages will reuse. An unreadable checkpoint is left for the
   * strict check of the stage that owns it.
   */
  private async supersedeStaleIntelligence(ctx: BuildContext): Promise<void> {
    if (!ctx.resume || ctx.dryRun || ctx.buildIntent !== "REDESIGN_IMPROVE") return;
    const changed = new Set<string>();
    for (const stage of this.stages) {
      if (!REDESIGN_ARTIFACT_STAGES.includes(stage.name)) continue;
      const checkpoint = await ctx.evidenceStore.readCheckpoint(stage.name).catch(() => undefined);
      if (checkpoint?.status === "passed" && checkpoint.stageVersion !== stage.version)
        changed.add(stage.name);
    }
    supersedeStaleRedesignIntelligence(ctx, changed);
  }

  /**
   * A resumed build keeps building into the directory it built into, even when
   * the resume names no --output-dir and the assembler is not reused (it then
   * re-assembles in place instead of into the default directory).
   */
  private async restoreOutputDir(ctx: BuildContext): Promise<void> {
    if (!ctx.resume || ctx.dryRun || ctx.outputDir.trim()) return;
    try {
      const recorded = (await ctx.evidenceStore.readAssembly())?.value.outputDir;
      if (recorded) ctx.outputDir = recorded;
    } catch (error) {
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        "Could not read the build's recorded output directory; the assembler decides it",
      );
    }
  }

  /**
   * Provisioning persists a deploy block into the spec file after the resume
   * digest was taken. Record the digest of the spec as the pipeline left it,
   * so a resume of this build accepts that write; any other edit is still a
   * changed input (SpendLedger.open, RESUME_INPUT_CHANGED).
   */
  private acceptPipelineSpecRewrite(ctx: BuildContext, stageName: string): void {
    if (ctx.dryRun || !ctx.spendLedger) return;
    const spec = ctx.provisioningReceipt?.spec as {
      persisted?: boolean;
      writtenSpecDigest?: string;
    };
    if (stageName !== "provision-client" || !spec?.persisted || !spec.writtenSpecDigest) return;
    ctx.spendLedger.acceptSpecRewrite(stageName, spec.writtenSpecDigest);
  }

  /**
   * Memory is optional for the build path: what it did (disabled,
   * unconfigured, available, unavailable, and each operation) is evidence of
   * the run, never a reason the run failed unless L9_MEMORY_MODE=required.
   */
  private recordMemoryOutcome(ctx: BuildContext): void {
    if (ctx.dryRun) return;
    try {
      const path = join(ctx.evidenceStore.rootDir, "memory-outcome.json");
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(
        path,
        `${JSON.stringify({ ...memoryOutcome(), buildId: ctx.buildId }, null, 2)}\n`,
        { encoding: "utf-8", mode: 0o600 },
      );
    } catch (error) {
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        "Could not record the memory outcome",
      );
    }
  }

  private async recordBuildStart(ctx: BuildContext, sqlite: Database.Database): Promise<void> {
    if (ctx.dryRun) return;
    sqlite
      .prepare(`
      INSERT INTO builds (id, client_id, status, started_at, dry_run, error_code, error_msg)
      VALUES (?, ?, 'running', ?, 0, NULL, NULL)
      ON CONFLICT(id) DO UPDATE SET status='running', completed_at=NULL, error_code=NULL, error_msg=NULL
    `)
      .run(ctx.buildId, ctx.clientId, ctx.startedAt.toISOString());
    syncEvidenceIndexToDb(sqlite, await ctx.evidenceStore.readIndex(), ctx.evidenceStore.rootDir);
  }

  private async recordBuildFinish(
    ctx: BuildContext,
    db: ReturnType<typeof getBuildDb>["db"],
    sqlite: Database.Database,
    finalStatus: "success" | "failed" | "partial",
    errorCode: string | undefined,
    errorMessage: string | undefined,
  ): Promise<void> {
    if (ctx.dryRun) return;
    for (const record of ctx.llm.flushUsage()) {
      db.insert(llmUsage)
        .values({
          buildId: ctx.buildId,
          stage: record.stage,
          taskType: record.taskType,
          model: record.model,
          inputTokens: record.inputTokens,
          outputTokens: record.outputTokens,
          costUsd: record.costUsd,
          recordedAt: record.recordedAt,
        })
        .run();
    }
    sqlite
      .prepare(`
      UPDATE builds SET status=?, completed_at=?, deploy_url=?, error_code=?, error_msg=? WHERE id=?
    `)
      .run(
        finalStatus,
        new Date().toISOString(),
        ctx.deploymentUrl ?? null,
        errorCode ?? null,
        errorMessage ?? null,
        ctx.buildId,
      );
  }

  private async runStage(
    ctx: BuildContext,
    sqlite: Database.Database,
    stage: Stage,
    checkpoint: StageCheckpoint | undefined,
  ): Promise<
    | { status: "ok" | "skipped" }
    | { status: "failed"; failed: { recoverable: boolean; code?: string; message: string } }
  > {
    const inputEvidence = await this.requireEvidence(
      ctx,
      stage.evidence?.inputs(ctx) ?? [],
      stage.name,
      "input",
    );
    if (this.reusing)
      await this.assessReuse(ctx, stage, checkpoint, this.expectedInputs(inputEvidence));
    // A stage whose own resume check throws has failed: the throw is recorded
    // below like one from run(), and the build is finished as failed. Its
    // passed checkpoint stays: the check could not say whether the completed
    // work still holds (a provider was unreachable, a retry was refused), so
    // the next resume asks again instead of doing that work a second time.
    let resumeCheck: ResumeCheckFailure | undefined;
    const resumed = await this.resumeStage(ctx, stage, checkpoint).catch((error: unknown) => {
      if (!(error instanceof ResumeCheckFailure)) throw error;
      resumeCheck = error;
      return false;
    });
    if (resumed && checkpoint && this.contextStillHolds(ctx, stage, checkpoint)) {
      try {
        await this.hydrateSkippedStage(ctx, stage, checkpoint);
      } catch (error) {
        if (error instanceof BuildError) throw error;
        throw new BuildError(
          "CHECKPOINT_INVALID",
          `Cannot resume ${ctx.buildId}: the context ${stage.name} produced cannot be restored (${error instanceof Error ? error.message : String(error)})`,
        );
      }
      for (const reference of checkpoint.outputEvidence)
        this.reuseView.set(reference.kind, reference);
      // A resume check that failed earlier and holds now is no longer the
      // build's active failure; nothing else would clear it for a reused stage.
      if ((await ctx.evidenceStore.readIndex()).failed_stage === stage.name)
        ctx.evidenceIndex = await ctx.evidenceStore.transitionStageSucceeded(stage.name);
      await this.recordSkip(ctx, sqlite, stage.name, "validated evidence checkpoint");
      ctx.spendLedger?.noteReuse(stage.name);
      return { status: "skipped" };
    }

    const attempt = (checkpoint?.attempt ?? 0) + 1;
    const startedAt = new Date();
    const runRow = !ctx.dryRun
      ? sqlite
          .prepare(
            `INSERT INTO stage_runs (build_id, stage_name, status, ran_at) VALUES (?, ?, 'running', ?)`,
          )
          .run(ctx.buildId, stage.name, startedAt.toISOString()).lastInsertRowid
      : undefined;
    const startedMs = Date.now();
    logger.info({ stage: stage.name, version: stage.version, attempt }, "Stage start");

    const ledger = ctx.spendLedger;
    const denialBefore = ledger?.lastDenial;
    let settle: () => void = () => {};
    ledger?.beginStage(stage.name);

    try {
      if (resumeCheck) throw resumeCheck.cause;
      if (ledger) settle = admitPaidStage(ctx, ledger, stage.name);
      let stageResult: StageRunResult | undefined;
      try {
        stageResult = (await stage.run(ctx)) as StageRunResult | undefined;
      } finally {
        settle();
      }
      await this.completeStage(ctx, sqlite, stage, {
        attempt,
        startedAt,
        startedMs,
        runRow,
        inputEvidence,
        externalId: stageResult?.externalId,
      });
      ledger?.endStage(stage.name, {
        ok: true,
        durationMs: Date.now() - startedMs,
        inputDigest: checkpointDigest(inputEvidence),
      });
      return { status: "ok" };
    } catch (caught) {
      const durationMs = Date.now() - startedMs;
      // A stage may re-wrap the ledger's denial in its own error; the budget
      // event is still the cause, so the failure is re-typed BUDGET_EXCEEDED.
      const denial = ledger?.lastDenial;
      const error =
        ledger &&
        denial &&
        denial !== denialBefore &&
        denial.stage === stage.name &&
        !(caught instanceof BuildError && caught.code === "BUDGET_EXCEEDED")
          ? ledger.budgetError(denial)
          : caught;
      const buildError = error instanceof BuildError ? error : null;
      ledger?.endStage(stage.name, {
        ok: false,
        durationMs,
        errorCode: buildError?.code ?? "UNKNOWN",
      });
      const message = error instanceof Error ? error.message : String(error);
      ctx.stageResults.set(stage.name, { ok: false, error: message });
      await this.persistFailure(
        ctx,
        stage,
        buildError,
        message,
        inputEvidence,
        startedAt,
        attempt,
        {
          keepCheckpoint: resumeCheck !== undefined,
        },
      );
      if (!ctx.dryRun) {
        sqlite
          .prepare(`UPDATE stage_runs SET status='failed', duration_ms=?, error_msg=? WHERE id=?`)
          .run(durationMs, message, runRow);
        ctx.evidenceIndex = await ctx.evidenceStore.readIndex();
        syncEvidenceIndexToDb(sqlite, ctx.evidenceIndex, ctx.evidenceStore.rootDir);
      }
      logger.error({ stage: stage.name, durationMs, error: message }, "Stage FAILED");
      return {
        status: "failed",
        failed: {
          recoverable: buildError?.recoverable ?? false,
          code: buildError?.code,
          message,
        },
      };
    }
  }

  private async completeStage(
    ctx: BuildContext,
    sqlite: Database.Database,
    stage: Stage,
    run: {
      attempt: number;
      startedAt: Date;
      startedMs: number;
      runRow: number | bigint | undefined;
      inputEvidence: EvidenceReference[];
      externalId?: string;
    },
  ): Promise<void> {
    const outputEvidence = await this.requireEvidence(
      ctx,
      stage.evidence?.outputs(ctx) ?? [],
      stage.name,
      "output",
    );
    await this.ensureCheckpoint(
      ctx,
      stage,
      run.attempt,
      run.startedAt,
      run.inputEvidence,
      outputEvidence,
      run.externalId,
    );
    this.writeStageContext(ctx, stage.name, checkpointDigest(outputEvidence));
    this.acceptPipelineSpecRewrite(ctx, stage.name);
    const durationMs = Date.now() - run.startedMs;
    ctx.stageResults.set(stage.name, { ok: true });
    if (!ctx.dryRun) {
      ctx.evidenceIndex = await ctx.evidenceStore.transitionStageSucceeded(stage.name);
      if (stage.name === "terminal-convergence") {
        // The stage's own checks have passed and its success (which clears
        // any prior active failure) is now recorded — only then may the
        // evidence chain converge.
        ctx.evidenceIndex = await ctx.evidenceStore.transitionRunConverged();
      }
      sqlite
        .prepare(`UPDATE stage_runs SET status='ok', duration_ms=? WHERE id=?`)
        .run(durationMs, run.runRow);
      syncEvidenceIndexToDb(sqlite, ctx.evidenceIndex, ctx.evidenceStore.rootDir);
    }
    logger.info(
      { stage: stage.name, durationMs, evidenceRevision: ctx.evidenceIndex.revision },
      "Stage OK",
    );
  }

  /** Read a checkpoint while reusing completed stages; unreadable is corrupt, never "absent". */
  private async readCheckpointStrict(
    ctx: BuildContext,
    stageName: string,
  ): Promise<StageCheckpoint | undefined> {
    try {
      return await ctx.evidenceStore.readCheckpoint(stageName);
    } catch (error) {
      throw new BuildError(
        "CHECKPOINT_INVALID",
        `Cannot resume ${ctx.buildId}: checkpoint for ${stageName} is corrupt (${error instanceof Error ? error.message : String(error)})`,
      );
    }
  }

  /**
   * Strict-resume gate for one stage inside the completed prefix. Fails closed
   * when a stage the build completed has a missing or corrupt checkpoint; ends
   * the reusable prefix (the resume frontier) at the first stage that never
   * completed or whose reuse must be refused because its version, spec or
   * input digest changed — that stage and every later one execute again.
   */
  private async assessReuse(
    ctx: BuildContext,
    stage: Stage,
    checkpoint: StageCheckpoint | undefined,
    inputEvidence: EvidenceReference[],
  ): Promise<void> {
    const ledger = ctx.spendLedger;
    if (!ledger) return;
    const recorded = ledger.stageRecord(stage.name);
    const recordedComplete = recorded?.status === "completed";
    if (checkpoint?.status !== "passed") {
      if (recordedComplete)
        throw new BuildError(
          "CHECKPOINT_INVALID",
          `Cannot resume ${ctx.buildId}: ${stage.name} is recorded completed but its checkpoint is ${checkpoint ? `"${checkpoint.status}"` : "missing"}`,
        );
      this.reusing = false;
      ledger.noteFrontier(stage.name);
      logger.info({ stage: stage.name, buildId: ctx.buildId }, "Resume frontier");
      return;
    }
    if (!(await checkpointIsValid(ctx, checkpoint)))
      throw new BuildError(
        "CHECKPOINT_INVALID",
        `Cannot resume ${ctx.buildId}: checkpoint for completed stage ${stage.name} failed identity or evidence-digest verification`,
      );
    const refuse = (reason: string): void => {
      ledger.noteRefusal(stage.name, reason);
      this.reusing = false;
      ctx.resume = false;
      logger.warn({ stage: stage.name, reason }, "Resume refused for stage; re-executing");
    };
    // Reuse is keyed on the declared version (config/stage-version-manifest.json
    // keeps it honest): a checkpoint with no recorded version, or one recorded
    // by a stage that then declared one, is never matched.
    // Sealed intelligence bought under another spec is not this spec's to reuse.
    if (recorded && recorded.spec_digest !== ledger.specDigest) ctx.resumeIntent = false;
    if (checkpoint.stageVersion !== stage.version)
      return refuse(
        `stage version changed ${checkpoint.stageVersion ?? "unrecorded"} -> ${stage.version ?? "undeclared"}`,
      );
    if (recorded && recorded.spec_digest !== ledger.specDigest)
      return refuse(
        `spec digest changed ${recorded.spec_digest.slice(0, 12)} -> ${ledger.specDigest.slice(0, 12)}`,
      );
    const currentInputDigest = checkpointDigest(inputEvidence);
    if (currentInputDigest !== checkpoint.inputDigest) {
      const before = new Map(checkpoint.inputEvidence.map((ref) => [ref.kind, ref.sha256]));
      const changed = inputEvidence
        .filter((ref) => before.get(ref.kind) !== ref.sha256)
        .map((ref) => ref.kind);
      const dropped = checkpoint.inputEvidence
        .filter((ref) => !inputEvidence.some((current) => current.kind === ref.kind))
        .map((ref) => ref.kind);
      return refuse(
        `dependency digest changed (${[...changed, ...dropped].join(", ") || "input set"}): ${checkpoint.inputDigest.slice(0, 12)} -> ${currentInputDigest.slice(0, 12)}`,
      );
    }
  }

  private async requireEvidence(
    ctx: BuildContext,
    kinds: EvidenceKind[],
    stageName: string,
    direction: "input" | "output",
  ): Promise<EvidenceReference[]> {
    if (ctx.dryRun) return [];
    const references: EvidenceReference[] = [];
    for (const kind of kinds) {
      const reference = await ctx.evidenceStore.referenceFor(kind);
      if (!reference)
        throw new BuildError(
          "EVIDENCE_REFERENCE_MISSING",
          `${stageName} requires ${direction} ${kind} evidence`,
        );
      if (!(await ctx.evidenceStore.verifyReference(reference))) {
        throw new BuildError(
          "EVIDENCE_DIGEST_MISMATCH",
          `${stageName} ${direction} ${kind} evidence is missing or corrupt`,
        );
      }
      references.push(reference);
    }
    return references;
  }

  private async resumeStage(
    ctx: BuildContext,
    stage: Stage,
    checkpoint?: StageCheckpoint,
  ): Promise<boolean> {
    if (!ctx.resume || !stage.evidence?.resumable || !checkpoint) return false;
    if (!(await checkpointIsValid(ctx, checkpoint))) return false;
    if (checkpoint.stageVersion !== stage.version) return false;
    if (stage.evidence.externalMutation) {
      if (!stage.canResume || !(await checkResume(stage.canResume(ctx, checkpoint)))) {
        throw new BuildError(
          "EVIDENCE_RESUME_CONFLICT",
          `External state re-verification failed for ${stage.name}`,
        );
      }
    } else if (stage.canResume && !(await checkResume(stage.canResume(ctx, checkpoint)))) {
      // A local stage may decline a checkpoint whose inputs it cannot prove
      // unchanged; it simply re-runs.
      return false;
    }
    await this.adoptResumedOutputs(ctx, stage, checkpoint);
    return true;
  }

  /**
   * An external stage's canResume may complete evidence it had recorded as unresolved
   * (vercel-deploy probes again). The checkpoint then follows the current revision of its own
   * outputs, so the stages after it see a changed input instead of reusing work done on the
   * superseded record.
   */
  private async adoptResumedOutputs(
    ctx: BuildContext,
    stage: Stage,
    checkpoint: StageCheckpoint,
  ): Promise<void> {
    if (ctx.dryRun || !stage.evidence?.externalMutation) return;
    const outputEvidence: EvidenceReference[] = [];
    for (const reference of checkpoint.outputEvidence)
      outputEvidence.push((await ctx.evidenceStore.referenceFor(reference.kind)) ?? reference);
    const outputDigest = checkpointDigest(outputEvidence);
    if (outputDigest === checkpoint.outputDigest) return;
    checkpoint.outputEvidence = outputEvidence;
    checkpoint.outputDigest = outputDigest;
    await ctx.evidenceStore.writeCheckpoint(checkpoint);
    // Without a ledger no later stage compares input digests, so reuse ends here.
    if (!this.reusing) ctx.resume = false;
  }

  /** The inputs a reused stage originally saw: the reuse view, else the live record. */
  private expectedInputs(current: EvidenceReference[]): EvidenceReference[] {
    return current.map((reference) => this.reuseView.get(reference.kind) ?? reference);
  }

  /**
   * Restore the context a reused stage produced. Evidence-backed fields come
   * from the latest verified evidence of their kind; non-evidence context from
   * the runner's snapshot (STAGE_CONTEXT), which must belong to this build and
   * to the exact outputs the checkpoint names.
   */
  private async hydrateSkippedStage(
    ctx: BuildContext,
    stage: Stage,
    checkpoint: StageCheckpoint,
  ): Promise<void> {
    this.restoreStageContext(ctx, stage.name, checkpoint);
    switch (stage.name) {
      case "source-site-ingestion": {
        const stored = await ctx.evidenceStore.readSourceSite();
        if (stored) ctx.sourceSiteManifest = stored.value;
        return;
      }
      case "image-asset-planning": {
        const stored = await ctx.evidenceStore.readImagePlan();
        if (stored) ctx.imageAssetPlan = stored.value;
        return;
      }
      case "image-generation":
        await this.hydrateImageGeneration(ctx);
        return;
      case "site-assembler": {
        const stored = await ctx.evidenceStore.readAssembly();
        if (stored) {
          ctx.assemblyManifest = stored.value;
          if (stored.value.outputDir) ctx.outputDir = stored.value.outputDir;
        }
        return;
      }
      case "compiler-realization": {
        const stored = await ctx.evidenceStore.readAssembly();
        if (stored) {
          ctx.assemblyManifest = stored.value;
          if (stored.value.outputDir) ctx.outputDir = stored.value.outputDir;
        }
        const realization = await ctx.evidenceStore.readRealization();
        if (realization) ctx.realizationEvidence = realization.value;
        return;
      }
      case "site-build": {
        const assembly = await ctx.evidenceStore.readAssembly();
        if (assembly) ctx.assemblyManifest = assembly.value;
        const build = await ctx.evidenceStore.readBuild();
        if (build) {
          ctx.buildProof = build.value;
          ctx.distDir = build.value.distDir;
          ctx.outputDir = build.value.sourceDir;
        }
        return;
      }
      case "rendered-site-validation": {
        const reportPath = resolve(ctx.evidenceStore.rootDir, "rendered-site-validation.json");
        if (existsSync(reportPath)) ctx.renderedSiteValidationPath = reportPath;
        return;
      }
      case "client-source-publish": {
        const publication = await ctx.evidenceStore.readPublication();
        if (publication) ctx.publicationEvidence = publication.value;
        return;
      }
      case "vercel-deploy": {
        const publication = await ctx.evidenceStore.readPublication();
        if (publication) ctx.publicationEvidence = publication.value;
        const deployment = await ctx.evidenceStore.readDeployment();
        if (deployment) {
          ctx.deploymentEvidence = deployment.value;
          ctx.deploymentUrl = deployment.value.deploymentUrl;
        }
        return;
      }
      case "release-receipt":
      case "release-receipt-finalizer": {
        const receipt = await ctx.evidenceStore.readReleaseReceipt();
        if (receipt) ctx.releaseReceipt = receipt.value;
        return;
      }
    }
  }

  private stageContextPath(ctx: BuildContext, stageName: string): string {
    return join(ctx.evidenceStore.rootDir, "checkpoints", `${stageName}.context.json`);
  }

  private writeStageContext(ctx: BuildContext, stageName: string, outputDigest: string): void {
    const declared = STAGE_CONTEXT[stageName];
    if (ctx.dryRun || !declared) return;
    const context: StageContextSnapshot["context"] = {};
    for (const field of declared.produces)
      if (ctx[field] !== undefined) context[field] = ctx[field];
    const snapshot: StageContextSnapshot = {
      schema: "website-bot.stage-context/v1",
      buildId: ctx.buildId,
      stage: stageName,
      outputDigest,
      inputFingerprint: contextFingerprint(ctx, declared.consumes),
      context,
    };
    const path = this.stageContextPath(ctx, stageName);
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
    try {
      writeFileSync(
        temporary,
        `${JSON.stringify({ ...snapshot, digest: evidenceDigest(snapshot) }, null, 2)}\n`,
        { encoding: "utf-8", mode: 0o600 },
      );
      renameSync(temporary, path);
    } finally {
      rmSync(temporary, { force: true });
    }
  }

  /**
   * The recorded context of a stage, or undefined when none was recorded (a
   * checkpoint from before the runner kept one). A record that exists but is
   * unreadable, altered, or bound to other outputs fails closed.
   */
  private readStageContext(
    ctx: BuildContext,
    stageName: string,
    checkpoint: StageCheckpoint,
  ): StageContextSnapshot | undefined {
    const path = this.stageContextPath(ctx, stageName);
    if (!existsSync(path)) return undefined;
    const invalid = (reason: string): BuildError =>
      new BuildError(
        "CHECKPOINT_INVALID",
        `Cannot resume ${ctx.buildId}: recorded context for ${stageName} ${reason}`,
      );
    let parsed: StageContextSnapshot & { digest?: string };
    try {
      parsed = JSON.parse(readFileSync(path, "utf-8")) as StageContextSnapshot & {
        digest?: string;
      };
    } catch (error) {
      throw invalid(`is unreadable (${error instanceof Error ? error.message : String(error)})`);
    }
    const { digest, ...snapshot } = parsed;
    if (
      snapshot.schema !== "website-bot.stage-context/v1" ||
      digest !== evidenceDigest(snapshot) ||
      snapshot.buildId !== ctx.buildId ||
      snapshot.stage !== stageName ||
      snapshot.outputDigest !== checkpoint.outputDigest
    )
      throw invalid("does not match its checkpoint");
    return snapshot;
  }

  /**
   * For a stage that declares non-evidence context: reuse only when its
   * recorded context exists and what it consumed is unchanged. A change ends
   * the reusable prefix here, exactly like a changed evidence digest.
   */
  private contextStillHolds(ctx: BuildContext, stage: Stage, checkpoint: StageCheckpoint): boolean {
    const declared = STAGE_CONTEXT[stage.name];
    if (!declared) return true;
    const snapshot = this.readStageContext(ctx, stage.name, checkpoint);
    const reason = !snapshot
      ? "no recorded context for the checkpoint"
      : snapshot.inputFingerprint !== contextFingerprint(ctx, declared.consumes)
        ? "the copy, schemas, tokens, blueprint, images or lead capture it assembles from changed"
        : undefined;
    if (!reason) return true;
    if (this.reusing) {
      ctx.spendLedger?.noteRefusal(stage.name, reason);
      this.reusing = false;
    }
    ctx.resume = false;
    logger.warn({ stage: stage.name, reason }, "Resume refused for stage; re-executing");
    return false;
  }

  /** Restore what a reused stage put on the context (contextStillHolds proved it current). */
  private restoreStageContext(
    ctx: BuildContext,
    stageName: string,
    checkpoint: StageCheckpoint,
  ): void {
    const declared = STAGE_CONTEXT[stageName];
    if (!declared) return;
    const snapshot = this.readStageContext(ctx, stageName, checkpoint);
    if (!snapshot)
      throw new BuildError(
        "CHECKPOINT_INVALID",
        `Cannot resume ${ctx.buildId}: recorded context for ${stageName} is missing`,
      );
    for (const field of declared.produces)
      if (field in snapshot.context)
        (ctx as unknown as Record<string, unknown>)[field] = snapshot.context[field];
  }

  private async hydrateImageGeneration(ctx: BuildContext): Promise<void> {
    const stored = await ctx.evidenceStore.readImageAssets();
    if (!stored) return;
    ctx.imageAssetManifest = stored.value;
    ctx.resolvedImages ??= new Map();
    const generatedRoot = resolve(clientPersistentAssetRoot(ctx), "generated");
    const buildGeneratedRoot = resolve(clientAssetRoot(ctx), "generated");
    for (const asset of stored.value.assets) {
      const outputFileName = basename(asset.outputPath);
      const absolutePath = resolveAssetAbsolutePath(asset, generatedRoot, buildGeneratedRoot);
      const resolved: ResolvedImageAsset = {
        slotId: asset.slotId,
        placement: asset.placement,
        source: asset.source,
        absolutePath,
        outputFileName,
        // The manifest records the alt that shipped; a manifest from before it
        // did falls back to the operator's slot alt, then to the alt derived
        // from the section — never the slot id (ImageAltText).
        altText: hydratedAltText(ctx, asset),
        mimeType: asset.mimeType,
        width: asset.width,
        height: asset.height,
        byteLength: asset.byteLength,
        sha256: asset.sha256,
        sourceUrl: asset.sourceUrl,
        originalPath: asset.originalPath,
        promptHash: asset.promptHash,
        model: asset.model,
        estimatedCostUsd: asset.estimatedCostUsd,
        disposition: asset.disposition,
        provenanceWarnings: asset.provenanceWarnings,
        // Variants are reused only when every staged rendition is still beside the file.
        ...(asset.spansScreen ? { spansScreen: true } : {}),
        ...(asset.variants?.length &&
        asset.variants.every((variant) =>
          existsSync(variantStagedPath(absolutePath, variant.width, variantExtension(variant))),
        )
          ? { variants: asset.variants }
          : {}),
      };
      ctx.resolvedImages.set(asset.placement, resolved);
    }
  }

  private async ensureCheckpoint(
    ctx: BuildContext,
    stage: Stage,
    attempt: number,
    startedAt: Date,
    inputs: EvidenceReference[],
    outputs: EvidenceReference[],
    externalId?: string,
  ): Promise<void> {
    if (ctx.dryRun) return;
    await ctx.evidenceStore.writeCheckpoint({
      schema: "website-bot.stage-checkpoint/v2",
      buildId: ctx.buildId,
      clientId: ctx.clientId,
      stage: stage.name,
      stageVersion: stage.version,
      attempt,
      inputEvidence: inputs,
      outputEvidence: outputs,
      inputDigest: checkpointDigest(inputs),
      outputDigest: checkpointDigest(outputs),
      ...(externalId ? { externalId } : {}),
      status: "passed",
      startedAt: startedAt.toISOString(),
      completedAt: new Date().toISOString(),
    });
  }

  private async persistFailure(
    ctx: BuildContext,
    stage: Stage,
    error: BuildError | null,
    message: string,
    inputEvidence: EvidenceReference[],
    startedAt: Date,
    attempt: number,
    options: { keepCheckpoint: boolean },
  ): Promise<void> {
    if (ctx.dryRun) return;
    const failure: StageFailureEvidence = {
      schema: "website-bot.stage-failure/v2",
      buildId: ctx.buildId,
      clientId: ctx.clientId,
      stage: stage.name,
      attempt,
      code: error?.code ?? "UNKNOWN",
      message: sanitizeEvidenceText(message),
      recoverable: error?.recoverable ?? false,
      inputEvidence,
      ...providerStatusOf(error),
      sanitizedDetails: error?.context
        ? (sanitizeEvidenceDetails(error.context) as Record<string, unknown>)
        : undefined,
      failedAt: new Date().toISOString(),
    };
    const failureRecord = await ctx.evidenceStore.writeFailure(failure);
    if (options.keepCheckpoint) return;
    const outputEvidence = [
      {
        kind: failureRecord.kind,
        schema: failureRecord.schema,
        logical_id: failureRecord.logicalId,
        relative_path: failureRecord.relativePath,
        sha256: failureRecord.sha256,
      },
    ];
    await ctx.evidenceStore.writeCheckpoint({
      schema: "website-bot.stage-checkpoint/v2",
      buildId: ctx.buildId,
      clientId: ctx.clientId,
      stage: stage.name,
      stageVersion: stage.version,
      attempt,
      inputEvidence,
      outputEvidence,
      inputDigest: checkpointDigest(inputEvidence),
      outputDigest: checkpointDigest(outputEvidence),
      status: "failed",
      startedAt: startedAt.toISOString(),
      completedAt: new Date().toISOString(),
    });
  }

  private async recordSkip(
    ctx: BuildContext,
    sqlite: Database.Database,
    stageName: string,
    reason: string,
  ): Promise<void> {
    ctx.stageResults.set(stageName, { ok: true, skipped: true });
    if (!ctx.dryRun) {
      sqlite
        .prepare(`
        INSERT INTO stage_runs (build_id, stage_name, status, error_msg, ran_at)
        VALUES (?, ?, 'skipped', ?, ?)
      `)
        .run(ctx.buildId, stageName, reason, new Date().toISOString());
    }
  }
}
