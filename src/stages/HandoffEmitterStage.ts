// L9_META: layer=stage, role=handoff_emitter, stage_index=16, status=active, version=5.0.0
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  assertImprovementResults,
  type DiscoverabilitySiteSpecV1,
  sealWebsiteFactoryHandoff,
} from "@quantum-l9/bot-interop";
import { stringify } from "yaml";
import {
  handoffAnalytics,
  handoffImprovementRefs,
  handoffRelease,
  siteMismatch,
} from "../contracts/HandoffImprovementLoop.js";
import {
  type SeoBotRegistrationAck,
  validateSeoBotRegistrationAck,
} from "../contracts/SeoBotRegistrationAck.js";
import {
  buildWebsiteFactoryHandoffV3,
  type WebsiteFactoryHandoffV3,
} from "../contracts/WebsiteFactoryHandoffV3.js";
import { createModuleLogger } from "../core/logger.js";
import {
  type DiscoverabilitySiteSpec,
  siteSpecFromDomainSpec,
} from "../discoverability/site-spec.js";
import { stripTrailingSlashes } from "../lib/text-trim.mjs";
import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import {
  type ImprovementOutcomes,
  readImprovementOutcomes,
  writeImprovementOutcomes,
} from "../pipeline/evidence/ImprovementOutcomes.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import type { StageCheckpoint } from "../pipeline/StageCheckpoint.js";
import { recordWebsiteRelease } from "../services/memory.js";
import { normalizeRouteSlug } from "../validation/validate-generated-site.js";

const logger = createModuleLogger("stage:handoff-emitter");

/** The gate's site spec in the bot-interop 1.9.0 handoff shape (l9.discoverability-site-spec/v1). */
function handoffSiteSpec(spec: DiscoverabilitySiteSpec): DiscoverabilitySiteSpecV1 {
  return {
    schema: spec.schema,
    origin: spec.origin,
    pages: spec.pages.map((page) => ({ ...page })),
    organization: { ...spec.organization },
    website: { ...spec.website },
    ...(spec.blocked_crawlers ? { blocked_crawlers: [...spec.blocked_crawlers] } : {}),
    ...(spec.aliases ? { aliases: [...spec.aliases] } : {}),
  };
}
type ReleaseBundle = Awaited<
  ReturnType<BuildContext["evidenceStore"]["loadValidatedReleaseBundle"]>
>;
const CONVENIENCE_OUTPUT_PATH = "contracts/website_factory_integration.yaml";
const CONVENIENCE_ACK_PATH = "contracts/website_factory_registration_ack.json";

/** The acknowledgement is of exactly this handoff; what it says of the proposals is not judged. */
function assertAcknowledgesHandoff(
  ack: SeoBotRegistrationAck,
  expected: WebsiteFactoryHandoffV3,
): void {
  validateSeoBotRegistrationAck(ack);
  if (ack.client_id !== expected.client.id)
    throw new Error("SEO-Bot acknowledged a different client");
  if (ack.contract_id !== expected.contract_id)
    throw new Error("SEO-Bot acknowledged a different contract_id");
  if (ack.contract_digest !== expected.integrity.payload_digest)
    throw new Error("SEO-Bot acknowledged a different contract digest");
  if (ack.release_receipt_id !== expected.proof.receipt_id)
    throw new Error("SEO-Bot acknowledged a different release receipt");
  if (ack.verified_repository !== expected.site.repository.full_name)
    throw new Error("SEO-Bot verified a different repository");
  if (ack.verified_branch !== expected.site.repository.branch)
    throw new Error("SEO-Bot verified a different branch");
  if (ack.verified_commit_sha !== expected.site.repository.commit_sha)
    throw new Error("SEO-Bot verified a different commit");
}

/** A complete acknowledgement also answers every proposal the handoff names. */
function assertAcknowledgement(
  ack: SeoBotRegistrationAck,
  expected: WebsiteFactoryHandoffV3,
): void {
  assertAcknowledgesHandoff(ack, expected);
  if (expected.improvement_refs)
    assertImprovementResults(ack.improvements, expected.improvement_refs);
}

/** Refuses a not-ready answer that names another client, contract or digest. */
function assertAnswersHandoff(body: object, expected: WebsiteFactoryHandoffV3): void {
  const answer = body as Record<string, unknown>;
  const identity = {
    client_id: expected.client.id,
    contract_id: expected.contract_id,
    contract_digest: expected.integrity.payload_digest,
  };
  for (const [field, wanted] of Object.entries(identity))
    if (answer[field] !== undefined && answer[field] !== wanted)
      throw new Error(`SEO-Bot answered for another handoff: ${field} differs`);
}

/**
 * Onboarding-incomplete record, written beside the handoff evidence when the
 * site is released but SEO-Bot has not acknowledged it. It is never an
 * acknowledgement. It claims only what SEO-Bot answered: the client counts as
 * registered only when a 202 "stored, maintenance not ready" answer said
 * `registered: true`; in every other class SEO-Bot never accepted the handoff
 * and nothing is claimed. No answer reports surveillance, so none is recorded.
 */
export const SEO_BOT_REGISTRATION_STATE_FILE = "seo-bot-registration-state.json";
const REGISTRATION_STATE_SCHEMA = "website-bot.seo-bot-registration-state/v1";

export type SeoBotRegistrationPendingClass =
  | "registration_env_missing"
  | "transport_error"
  | "timeout"
  | "server_error"
  | "rate_limited"
  | "unauthorized"
  | "maintenance_not_ready"
  /**
   * SEO-Bot answered, and said nothing about the proposals the handoff names. It is a version from
   * before the improvement loop, or it holds another handoff of the same instant. Either way
   * nothing was recorded for them, so this is not a completed registration.
   */
  | "improvements_unanswered"
  /** SEO-Bot answered, and the answer is not an acknowledgement of this handoff. The run fails. */
  | "answer_invalid"
  /**
   * SEO-Bot rejected the handoff itself. The run fails. Recorded only over an earlier pending
   * record, whose reason it replaces: a build whose first answer is a rejection has none.
   */
  | "refused";

export interface SeoBotRegistrationPending {
  schema: typeof REGISTRATION_STATE_SCHEMA;
  /** "registered" only when SEO-Bot's own answer said so; the acknowledgement is pending either way. */
  registration: "pending" | "registered";
  onboarding: "incomplete";
  /** SEO-Bot's own answer, verbatim fields; absent when it never accepted the handoff. */
  seo_bot_response?: { registered: boolean; maintenance_ready: boolean };
  client_id: string;
  contract_id: string;
  contract_digest: string;
  reason: { class: SeoBotRegistrationPendingClass; http_status?: number; detail: string };
  attempts: number;
  recorded_at: string;
  retry: string;
}

type PendingReason = SeoBotRegistrationPending["reason"];
type SeoBotResponse = NonNullable<SeoBotRegistrationPending["seo_bot_response"]>;
type RegistrationAttempt = (
  | { acknowledgement: SeoBotRegistrationAck }
  | {
      pending: PendingReason;
      transient: boolean;
      response?: SeoBotResponse;
      /** The run fails with it, once the pending record says why. */
      failure?: BuildError;
    }
) & {
  /** SEO-Bot's checked answer about the proposals the handoff names. */
  improvements?: Omit<ImprovementOutcomes["answers"][number], "answered_at">;
};

const TRANSIENT_STATUS = new Set([429, 502, 503, 504]);
const RESPONSE_DETAIL_LIMIT = 2_000;

function registrationStatePath(ctx: BuildContext): string {
  return join(ctx.evidenceStore.rootDir, SEO_BOT_REGISTRATION_STATE_FILE);
}

/**
 * True when a build left SEO-Bot registration outstanding under `rootDir`. The
 * record is only written by a run that asked for registration, so a resume of
 * the build retries it without the operator repeating the flag. A damaged
 * record counts: the handoff stage registers again and replaces it.
 */
export function seoBotRegistrationOutstanding(rootDir: string): boolean {
  return existsSync(join(rootDir, SEO_BOT_REGISTRATION_STATE_FILE));
}

/** The recorded pending registration, when it describes exactly this handoff. */
export function readSeoBotRegistrationPending(
  ctx: BuildContext,
  handoff: WebsiteFactoryHandoffV3,
): SeoBotRegistrationPending | undefined {
  const path = registrationStatePath(ctx);
  if (!existsSync(path)) return undefined;
  let record: Partial<SeoBotRegistrationPending>;
  try {
    record = JSON.parse(readFileSync(path, "utf-8")) as Partial<SeoBotRegistrationPending>;
  } catch {
    return undefined;
  }
  if (
    record.schema !== REGISTRATION_STATE_SCHEMA ||
    (record.registration !== "pending" && record.registration !== "registered") ||
    record.client_id !== handoff.client.id ||
    record.contract_id !== handoff.contract_id ||
    record.contract_digest !== handoff.integrity.payload_digest ||
    !record.reason?.class
  )
    return undefined;
  return record as SeoBotRegistrationPending;
}

/**
 * Where SEO-Bot onboarding stands for the persisted handoff: a verified
 * acknowledgement of exactly that handoff, a recorded pending registration
 * for it, or nothing.
 */
export async function seoBotRegistrationState(
  ctx: BuildContext,
  handoff: WebsiteFactoryHandoffV3,
): Promise<"acknowledged" | "pending" | "missing"> {
  const acknowledgement = await ctx.evidenceStore.readRegistrationAck();
  if (acknowledgement) {
    try {
      assertAcknowledgement(acknowledgement, handoff);
      return "acknowledged";
    } catch {
      // An acknowledgement of another handoff proves nothing about this one.
    }
  }
  return readSeoBotRegistrationPending(ctx, handoff) ? "pending" : "missing";
}

/**
 * Terminal convergence's question: a released site converges with onboarding
 * incomplete, so the persisted handoff needs either SEO-Bot's verified
 * acknowledgement of it or a recorded pending registration for it.
 */
export async function seoBotOnboardingRecorded(ctx: BuildContext): Promise<boolean> {
  const handoff = await ctx.evidenceStore.readHandoff();
  return handoff !== undefined && (await seoBotRegistrationState(ctx, handoff)) !== "missing";
}

/** What became of the build's improvement proposals, for the CLI's closing summary. */
export async function seoBotImprovementOutcomes(
  ctx: BuildContext,
): Promise<ImprovementOutcomes | undefined> {
  const handoff = await ctx.evidenceStore.readHandoff();
  return handoff && readImprovementOutcomes(ctx.evidenceStore.rootDir, handoff);
}

/** The pending record of the persisted handoff, for the CLI's closing summary. */
export async function seoBotOnboardingPending(
  ctx: BuildContext,
): Promise<SeoBotRegistrationPending | undefined> {
  const handoff = await ctx.evidenceStore.readHandoff();
  // A verified acknowledgement always takes precedence over a leftover record.
  if (!handoff || (await seoBotRegistrationState(ctx, handoff)) !== "pending") return undefined;
  return readSeoBotRegistrationPending(ctx, handoff);
}

export class HandoffEmitterStage implements Stage {
  name = "handoff-emitter";
  version = "5.5.0";
  /** Set only when this run stored a verified acknowledgement. */
  private acknowledged = false;
  evidence = {
    inputs: (_ctx: BuildContext) => [
      "assembly" as const,
      "build" as const,
      "publication" as const,
      "deployment" as const,
      "release" as const,
    ],
    outputs: (ctx: BuildContext) =>
      // A pending registration writes no acknowledgement, so none is declared.
      ctx.autoRegisterSeoBot && this.acknowledged
        ? ["handoff" as const, "registration_ack" as const]
        : ["handoff" as const],
    resumable: true,
    externalMutation: true,
  };

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly outputPath = CONVENIENCE_OUTPUT_PATH,
    private readonly ackPath = CONVENIENCE_ACK_PATH,
    private readonly retryDelayMs = 1_500,
  ) {}

  async canResume(ctx: BuildContext, _checkpoint: StageCheckpoint): Promise<boolean> {
    const handoff = await ctx.evidenceStore.readHandoff();
    if (!handoff) return false;
    const bundle = await ctx.evidenceStore.loadValidatedReleaseBundle({
      requireStatus: "succeeded",
      requireMode: "end-to-end",
    });
    if (
      handoff.proof.receipt_id !== bundle.releaseReceipt.receipt_id ||
      handoff.site.repository.commit_sha !== bundle.publicationEvidence?.commitSha
    )
      return false;
    if (!ctx.autoRegisterSeoBot || ctx.dryRun) return true;
    // The handoff stands as persisted. Registration is retried here, and only
    // it, unless SEO-Bot's acknowledgement of exactly this handoff is stored;
    // a pending record that is damaged or gone is no reason not to. A
    // registration still pending stays recorded as onboarding incomplete.
    if ((await seoBotRegistrationState(ctx, handoff)) === "acknowledged")
      rmSync(registrationStatePath(ctx), { force: true });
    else {
      await ctx.evidenceStore.retireRegistrationAck();
      await this.registerSeoBot(ctx, handoff);
    }
    return true;
  }

  async run(ctx: BuildContext): Promise<void> {
    if (ctx.dryRun) {
      logger.info(
        { path: this.outputPath },
        "[dry-run] Would emit a canonical v3 handoff from persisted release evidence",
      );
      return;
    }
    const deployTarget = this.assertEmitAllowed(ctx);
    const bundle = await this.loadReleaseBundle(ctx);
    const contract = await this.resolveContract(ctx, bundle, deployTarget);
    this.recordImprovements(ctx, bundle, contract);
    await recordWebsiteRelease(
      contract,
      ctx.domainSpec.routes.map((route) => ({
        path: normalizeRouteSlug(route.slug),
        title: route.title,
      })),
    );
    // A re-run of a build SEO-Bot already acknowledged posts nothing: the
    // stored acknowledgement binds this handoff's digest, so the handoff is the
    // persisted one, unchanged. Re-posting could only be answered 409 once
    // SEO-Bot holds a newer release, failing a run that holds a valid ack.
    const acknowledged = (await seoBotRegistrationState(ctx, contract)) === "acknowledged";
    // An acknowledgement of an earlier handoff is not this one's.
    if (!acknowledged) await ctx.evidenceStore.retireRegistrationAck();
    if (ctx.autoRegisterSeoBot && acknowledged) {
      this.acknowledged = true;
      rmSync(registrationStatePath(ctx), { force: true });
      logger.info(
        { clientId: contract.client.id, contractId: contract.contract_id },
        "Stored SEO-Bot acknowledgement verifies against the reused handoff; registration not re-posted",
      );
      return;
    }
    await this.registerSeoBot(ctx, contract);
  }

  private assertEmitAllowed(ctx: BuildContext): NonNullable<BuildContext["deployTarget"]> {
    if (ctx.mode !== "end-to-end" || !ctx.deployTarget) {
      throw new BuildError(
        "HANDOFF_EMIT_FAILED",
        "Canonical v3 handoff requires end-to-end mode and a deploy target",
      );
    }
    return ctx.deployTarget;
  }

  private async loadReleaseBundle(ctx: BuildContext): Promise<ReleaseBundle> {
    try {
      return await ctx.evidenceStore.loadValidatedReleaseBundle({
        requireStatus: "succeeded",
        requireMode: "end-to-end",
      });
    } catch (error) {
      throw new BuildError(
        "EVIDENCE_CHAIN_INVALID",
        `Handoff release bundle validation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * The handoff to register. A re-run whose identity inputs are unchanged
   * reuses the persisted sealed handoff (same digest, same emitted_at) so the
   * contract_id never names two digests; anything else is sealed afresh.
   */
  private async resolveContract(
    ctx: BuildContext,
    bundle: ReleaseBundle,
    deployTarget: NonNullable<BuildContext["deployTarget"]>,
  ): Promise<WebsiteFactoryHandoffV3> {
    let existing: WebsiteFactoryHandoffV3 | undefined;
    try {
      existing = await ctx.evidenceStore.readHandoff();
    } catch {
      existing = undefined;
    }
    if (existing) {
      const rebuilt = this.buildContract(ctx, bundle, deployTarget, existing.emitted_at);
      if (rebuilt.integrity.payload_digest === existing.integrity.payload_digest) {
        const reference = await ctx.evidenceStore.referenceFor("handoff");
        if (reference) {
          this.writeConvenienceHandoff(ctx, existing, reference.relative_path);
          logger.info(
            { contractId: existing.contract_id },
            "Persisted canonical v3 handoff reused; identity inputs unchanged",
          );
          return existing;
        }
      }
    }
    const contract = this.buildContract(ctx, bundle, deployTarget);
    await this.persistHandoff(ctx, contract);
    return contract;
  }

  private buildContract(
    ctx: BuildContext,
    bundle: ReleaseBundle,
    deployTarget: NonNullable<BuildContext["deployTarget"]>,
    emittedAt?: string,
  ): WebsiteFactoryHandoffV3 {
    try {
      const siteSpec = siteSpecFromDomainSpec(ctx.domainSpec);
      const built = buildWebsiteFactoryHandoffV3({
        domainSpec: ctx.domainSpec,
        clientId: ctx.clientId,
        buildId: ctx.buildId,
        releaseBundle: bundle,
        deployTarget,
        qualitySummary: {
          seoBaseline: bundle.releaseReceipt.qa.seo_baseline,
          visualQa: bundle.releaseReceipt.qa.visual_qa,
        },
        ...(emittedAt ? { emittedAt } : {}),
      });
      // Campaign 10 P-3 (bot-interop 1.9.0): the handoff carries the site spec
      // the discoverability gate judged, from the same derivation, inside the
      // payload digest, so SEO-Bot's verifier judges the same spec and needs no
      // hand-written client config.
      const { integrity: _integrity, ...payload } = built;
      return sealWebsiteFactoryHandoff({
        ...payload,
        discoverability_site_spec: handoffSiteSpec(siteSpec),
        ...this.improvementLoop(ctx, bundle),
      });
    } catch (error) {
      throw new BuildError(
        "HANDOFF_EMIT_FAILED",
        `Canonical v3 handoff could not be built: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** The release, the proposals it contains and its analytics: each only as the evidence allows. */
  private improvementLoop(
    ctx: BuildContext,
    bundle: ReleaseBundle,
  ): Pick<WebsiteFactoryHandoffV3, "release" | "improvement_refs" | "analytics"> {
    const { release, improvements } = this.releaseAndImprovements(ctx, bundle);
    const analytics = handoffAnalytics();
    return {
      ...("release" in release ? release : {}),
      ...(improvements && "refs" in improvements ? { improvement_refs: improvements.refs } : {}),
      ...(analytics ? { analytics } : {}),
    };
  }

  private releaseAndImprovements(ctx: BuildContext, bundle: ReleaseBundle) {
    const { buildProof, deploymentEvidence } = bundle;
    if (!buildProof || !deploymentEvidence)
      throw new Error("v3 handoff requires build and deployment evidence");
    const release = handoffRelease(ctx.evidenceStore.rootDir, buildProof, deploymentEvidence);
    return {
      release,
      improvements:
        ctx.improvementSnapshot &&
        handoffImprovementRefs(ctx.improvementSnapshot, release, deploymentEvidence),
    };
  }

  /** Says, and keeps beside the handoff, what it tells SEO-Bot about the build's proposals. */
  private recordImprovements(
    ctx: BuildContext,
    bundle: ReleaseBundle,
    contract: WebsiteFactoryHandoffV3,
  ): void {
    const { release, improvements } = this.releaseAndImprovements(ctx, bundle);
    if ("omitted" in release)
      logger.warn(
        { contractId: contract.contract_id, reason: release.omitted },
        "The handoff carries no release: SEO-Bot cannot tell which pages this release changed",
      );
    else if (bundle.deploymentEvidence?.target !== release.release.target)
      logger.warn(
        {
          contractId: contract.contract_id,
          requested: bundle.deploymentEvidence?.target,
          reported: bundle.deploymentEvidence?.reportedTarget,
        },
        "Vercel reported another target than the one asked for; the handoff says what it reported",
      );
    const snapshot = ctx.improvementSnapshot;
    if (!snapshot || !improvements) return;
    const proposals = snapshot.proposals.map((proposal) => proposal.proposal_id);
    if ("omitted" in improvements) {
      logger.warn(
        { contractId: contract.contract_id, proposals, reason: improvements.omitted },
        "The handoff names none of the build's improvement proposals",
      );
      writeImprovementOutcomes(ctx.evidenceStore.rootDir, contract, {
        not_sent: { proposals, reason: improvements.omitted },
      });
      return;
    }
    const mismatch = siteMismatch(snapshot, contract.client.domain, bundle.deploymentEvidence);
    if (mismatch) logger.warn({ contractId: contract.contract_id, proposals }, mismatch);
    writeImprovementOutcomes(ctx.evidenceStore.rootDir, contract, {
      warnings: mismatch ? [mismatch] : [],
    });
  }

  private async persistHandoff(
    ctx: BuildContext,
    contract: WebsiteFactoryHandoffV3,
  ): Promise<void> {
    const handoffRecord = await ctx.evidenceStore.writeHandoff(contract);
    this.writeConvenienceHandoff(ctx, contract, handoffRecord.relativePath);
    logger.info(
      { contractId: contract.contract_id, evidencePath: handoffRecord.relativePath },
      "Canonical v3 handoff persisted",
    );
  }

  private writeConvenienceHandoff(
    ctx: BuildContext,
    contract: WebsiteFactoryHandoffV3,
    relativePath: string,
  ): void {
    mkdirSync(dirname(this.outputPath), { recursive: true });
    const header = `# Convenience copy only. Authoritative evidence: ${ctx.evidenceStore.rootDir}/${relativePath}\n`;
    writeFileSync(this.outputPath, `${header}${stringify(contract)}`, "utf-8");
  }

  /**
   * Register the persisted handoff. The site is already released, so an
   * unreachable, unauthorized or not-yet-ready SEO-Bot leaves onboarding
   * recorded as incomplete and the run intact. A handoff SEO-Bot rejects as
   * invalid, or an acknowledgement of anything else, still fails.
   */
  private async registerSeoBot(
    ctx: BuildContext,
    contract: WebsiteFactoryHandoffV3,
  ): Promise<void> {
    if (!ctx.autoRegisterSeoBot) {
      logger.info(
        "SEO-Bot auto-registration disabled; handoff evidence emitted without activation",
      );
      return;
    }

    const rawSeoBotUrl = process.env.SEO_BOT_URL;
    const seoBotUrl = rawSeoBotUrl === undefined ? undefined : stripTrailingSlashes(rawSeoBotUrl);
    const seoBotKey = process.env.SEO_BOT_API_KEY;
    if (!seoBotUrl || !seoBotKey) {
      this.recordPending(
        ctx,
        contract,
        {
          class: "registration_env_missing",
          detail: "SEO_BOT_URL and SEO_BOT_API_KEY are required when auto-registration is enabled",
        },
        0,
      );
      return;
    }

    // At most one retry, and only for a failure that can clear by itself.
    let attempts = 1;
    let outcome = await this.postRegistration(seoBotUrl, seoBotKey, contract);
    if ("pending" in outcome && outcome.transient) {
      await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
      attempts = 2;
      outcome = await this.postRegistration(seoBotUrl, seoBotKey, contract);
    }
    if (outcome.improvements)
      writeImprovementOutcomes(ctx.evidenceStore.rootDir, contract, {
        answer: { answered_at: new Date().toISOString(), ...outcome.improvements },
      });
    if ("pending" in outcome) {
      if (
        outcome.pending.class !== "refused" ||
        seoBotRegistrationOutstanding(ctx.evidenceStore.rootDir)
      )
        this.recordPending(ctx, contract, outcome.pending, attempts, outcome.response);
      if (outcome.failure) throw outcome.failure;
      return;
    }
    await this.persistAcknowledgement(ctx, outcome.acknowledgement);
  }

  /**
   * One POST. Returns an acknowledgement or a pending reason, with the failure to throw when SEO-Bot
   * rejects the handoff or its answer cannot be used. After an unusable answer SEO-Bot may have
   * stored the handoff, so a resume has to register it again.
   */
  private async postRegistration(
    seoBotUrl: string,
    seoBotKey: string,
    contract: WebsiteFactoryHandoffV3,
  ): Promise<RegistrationAttempt> {
    // The key never reaches a message, a log line or the pending record.
    const safe = (text: string): string =>
      text.split(seoBotKey).join("[redacted]").slice(0, RESPONSE_DETAIL_LIMIT);
    let status: number;
    let ok: boolean;
    let raw: string;
    try {
      const response = await this.fetchImpl(`${seoBotUrl}/api/clients/register`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${seoBotKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": contract.contract_id,
        },
        body: JSON.stringify(contract),
        signal: AbortSignal.timeout(20_000),
      });
      status = response.status;
      ok = response.ok;
      raw = await response.text();
    } catch (error) {
      const timedOut =
        error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      const message = error instanceof Error ? error.message : String(error);
      return {
        pending: {
          class: timedOut ? "timeout" : "transport_error",
          detail: safe(`SEO-Bot registration request failed: ${message}`),
        },
        transient: !timedOut,
      };
    }

    const httpPending = (pendingClass: SeoBotRegistrationPendingClass): RegistrationAttempt => ({
      pending: {
        class: pendingClass,
        http_status: status,
        detail: safe(`SEO-Bot answered ${status}: ${raw}`),
      },
      transient: TRANSIENT_STATUS.has(status),
    });
    if (status === 429) return httpPending("rate_limited");
    if (status >= 500) return httpPending("server_error");
    if (status === 401 || status === 403) return httpPending("unauthorized");
    if (!ok)
      return {
        ...httpPending("refused"),
        failure: new BuildError(
          "HANDOFF_EMIT_FAILED",
          safe(`SEO-Bot rejected canonical handoff (${status}): ${raw}`),
        ),
      };

    try {
      const body = JSON.parse(raw) as {
        maintenance_ready?: unknown;
        registered?: unknown;
        improvements?: unknown;
      };
      // SEO-Bot's documented "stored, maintenance not ready" answer is not an
      // acknowledgement and is never recorded as one. Whether the client is
      // registered is taken from that answer and from nothing else.
      const notReady = status === 202 && body?.maintenance_ready === false;
      if (notReady) assertAnswersHandoff(body, contract);
      else assertAcknowledgesHandoff(body as SeoBotRegistrationAck, contract);
      const response = {
        registered: body.registered === true,
        maintenance_ready: body.maintenance_ready === true,
      };

      const refs = contract.improvement_refs ?? [];
      const { improvements } = body;
      if (refs.length > 0 && improvements === undefined)
        return { ...httpPending("improvements_unanswered"), response };
      let answered: Pick<RegistrationAttempt, "improvements"> = {};
      if (improvements !== undefined) {
        assertImprovementResults(improvements, refs);
        if (refs.length > 0) answered = { improvements: { http_status: status, improvements } };
      }
      return notReady
        ? { ...httpPending("maintenance_not_ready"), response, ...answered }
        : { acknowledgement: body as SeoBotRegistrationAck, ...answered };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ...httpPending("answer_invalid"),
        failure: new BuildError(
          "HANDOFF_ACK_MISMATCH",
          safe(`SEO-Bot acknowledgement validation failed: ${message}`),
        ),
      };
    }
  }

  private recordPending(
    ctx: BuildContext,
    contract: WebsiteFactoryHandoffV3,
    reason: PendingReason,
    attempts: number,
    /** SEO-Bot's own answer; undefined when it never accepted the handoff. */
    response?: SeoBotResponse,
  ): void {
    // Without a word on the proposals the registration itself is still open.
    const registered = response?.registered && reason.class !== "improvements_unanswered";
    const record: SeoBotRegistrationPending = {
      schema: REGISTRATION_STATE_SCHEMA,
      registration: registered ? "registered" : "pending",
      onboarding: "incomplete",
      ...(response ? { seo_bot_response: response } : {}),
      client_id: contract.client.id,
      contract_id: contract.contract_id,
      contract_digest: contract.integrity.payload_digest,
      reason,
      attempts,
      recorded_at: new Date().toISOString(),
      retry:
        "Resume this build once the cause is fixed; only SEO-Bot registration is retried, with the same handoff.",
    };
    const path = registrationStatePath(ctx);
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, "utf-8");
    renameSync(temporary, path);
    logger.warn(
      {
        contractId: contract.contract_id,
        reasonClass: reason.class,
        httpStatus: reason.http_status,
        attempts,
        statePath: path,
      },
      registered
        ? "SEO-Bot onboarding incomplete: SEO-Bot answered registered, maintenance not ready; no acknowledgement yet"
        : "SEO-Bot onboarding incomplete: registration pending, no acknowledgement",
    );
  }

  private async persistAcknowledgement(
    ctx: BuildContext,
    acknowledgement: SeoBotRegistrationAck,
  ): Promise<void> {
    const ackRecord = await ctx.evidenceStore.writeRegistrationAck(acknowledgement);
    this.acknowledged = true;
    rmSync(registrationStatePath(ctx), { force: true });
    mkdirSync(dirname(this.ackPath), { recursive: true });
    const authoritativeEvidence = `${ctx.evidenceStore.rootDir}/${ackRecord.relativePath}`;
    writeFileSync(
      this.ackPath,
      `${JSON.stringify({ authoritative_evidence: authoritativeEvidence, ...acknowledgement }, null, 2)}\n`,
      "utf-8",
    );
    logger.info(
      {
        clientId: acknowledgement.client_id,
        contractId: acknowledgement.contract_id,
        commitSha: acknowledgement.verified_commit_sha,
      },
      "SEO-Bot maintenance readiness confirmed",
    );
  }
}
