// L9_META: layer=stage, role=handoff_emitter, stage_index=16, status=active, version=5.0.0
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { type DiscoverabilitySiteSpecV1, sealWebsiteFactoryHandoff } from "@quantum-l9/bot-interop";
import { stringify } from "yaml";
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
const CONVENIENCE_OUTPUT_PATH = "contracts/website_factory_integration.yaml";
const CONVENIENCE_ACK_PATH = "contracts/website_factory_registration_ack.json";

function assertAcknowledgement(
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

export class HandoffEmitterStage implements Stage {
  name = "handoff-emitter";
  version = "5.1.0";
  evidence = {
    inputs: (_ctx: BuildContext) => [
      "assembly" as const,
      "build" as const,
      "publication" as const,
      "deployment" as const,
      "release" as const,
    ],
    outputs: (ctx: BuildContext) =>
      ctx.autoRegisterSeoBot
        ? ["handoff" as const, "registration_ack" as const]
        : ["handoff" as const],
    resumable: true,
    externalMutation: true,
  };

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly outputPath = CONVENIENCE_OUTPUT_PATH,
    private readonly ackPath = CONVENIENCE_ACK_PATH,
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
    if (!ctx.autoRegisterSeoBot) return true;
    const acknowledgement = await ctx.evidenceStore.readRegistrationAck();
    if (!acknowledgement) return false;
    try {
      assertAcknowledgement(acknowledgement, handoff);
      return true;
    } catch {
      return false;
    }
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
    const contract = this.buildContract(ctx, bundle, deployTarget);
    await this.persistHandoff(ctx, contract);
    await recordWebsiteRelease(
      contract,
      ctx.domainSpec.routes.map((route) => ({
        path: normalizeRouteSlug(route.slug),
        title: route.title,
      })),
    );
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

  private async loadReleaseBundle(
    ctx: BuildContext,
  ): Promise<Awaited<ReturnType<BuildContext["evidenceStore"]["loadValidatedReleaseBundle"]>>> {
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

  private buildContract(
    ctx: BuildContext,
    bundle: Awaited<ReturnType<BuildContext["evidenceStore"]["loadValidatedReleaseBundle"]>>,
    deployTarget: NonNullable<BuildContext["deployTarget"]>,
  ): WebsiteFactoryHandoffV3 {
    try {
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
      });
      // Campaign 10 P-3 (bot-interop 1.9.0): the handoff carries the site spec
      // the discoverability gate judged, from the same derivation, inside the
      // payload digest, so SEO-Bot's verifier judges the same spec and needs no
      // hand-written client config.
      const { integrity: _integrity, ...payload } = built;
      return sealWebsiteFactoryHandoff({
        ...payload,
        discoverability_site_spec: handoffSiteSpec(siteSpecFromDomainSpec(ctx.domainSpec)),
      });
    } catch (error) {
      throw new BuildError(
        "HANDOFF_EMIT_FAILED",
        `Canonical v3 handoff could not be built: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async persistHandoff(
    ctx: BuildContext,
    contract: WebsiteFactoryHandoffV3,
  ): Promise<void> {
    const handoffRecord = await ctx.evidenceStore.writeHandoff(contract);
    mkdirSync(dirname(this.outputPath), { recursive: true });
    const header = `# Convenience copy only. Authoritative evidence: ${ctx.evidenceStore.rootDir}/${handoffRecord.relativePath}\n`;
    writeFileSync(this.outputPath, `${header}${stringify(contract)}`, "utf-8");
    logger.info(
      { contractId: contract.contract_id, evidencePath: handoffRecord.relativePath },
      "Canonical v3 handoff persisted",
    );
  }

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
      throw new BuildError(
        "HANDOFF_EMIT_FAILED",
        "SEO_BOT_URL and SEO_BOT_API_KEY are required when auto-registration is enabled",
      );
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${seoBotUrl}/api/clients/register`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${seoBotKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": contract.contract_id,
        },
        body: JSON.stringify(contract),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      throw new BuildError(
        "HANDOFF_EMIT_FAILED",
        `SEO-Bot registration request failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const raw = await response.text();
    if (!response.ok)
      throw new BuildError(
        "HANDOFF_EMIT_FAILED",
        `SEO-Bot rejected canonical handoff (${response.status}): ${raw.slice(0, 2_000)}`,
      );

    let acknowledgement: SeoBotRegistrationAck;
    try {
      acknowledgement = JSON.parse(raw) as SeoBotRegistrationAck;
      assertAcknowledgement(acknowledgement, contract);
    } catch (error) {
      throw new BuildError(
        "HANDOFF_ACK_MISMATCH",
        `SEO-Bot acknowledgement validation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const ackRecord = await ctx.evidenceStore.writeRegistrationAck(acknowledgement);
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
