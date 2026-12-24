// L9_META: layer=pipeline, role=canonical_execution_plan, status=active, version=1.0.0

import { readCompileRequest, unrealizableIntent } from "../realization/compileRequestSelection.js";
import { requireOldAddresses } from "../realization/redirects.js";
import { AccessibilityAuditStage } from "../stages/AccessibilityAuditStage.js";
import { ClientSourcePublishStage } from "../stages/ClientSourcePublishStage.js";
import { CompetitiveIntelligenceStage } from "../stages/CompetitiveIntelligenceStage.js";
import {
  CompilerRealizationStage,
  confinedCompileRequestPath,
} from "../stages/CompilerRealizationStage.js";
import { ContentGenerationStage } from "../stages/ContentGenerationStage.js";
import {
  DesignIntelligenceStage,
  type PresentationAuthoringInput,
} from "../stages/DesignIntelligenceStage.js";
import { DesignReferenceAcquisitionStage } from "../stages/DesignReferenceAcquisitionStage.js";
import { DiscoverabilityGateStage } from "../stages/DiscoverabilityGateStage.js";
import { DomainSpecLoaderStage } from "../stages/DomainSpecLoaderStage.js";
import { HandoffEmitterStage, seoBotOnboardingRecorded } from "../stages/HandoffEmitterStage.js";
import { ImageAssetPlanningStage, imagePlanningFor } from "../stages/ImageAssetPlanningStage.js";
import { ImageGenerationStage } from "../stages/ImageGenerationStage.js";
import { ImageValidationStage } from "../stages/ImageValidationStage.js";
import { LeadEndpointVerificationStage } from "../stages/LeadEndpointVerificationStage.js";
import { PerformanceBudgetStage } from "../stages/PerformanceBudgetStage.js";
import { PlaceholderScanStage } from "../stages/PlaceholderScanStage.js";
import { PostHogSnippetStage } from "../stages/PostHogSnippetStage.js";
import { PreDeployBlindJudgeStage } from "../stages/PreDeployBlindJudgeStage.js";
import { PreDeployVisualQAStage } from "../stages/PreDeployVisualQAStage.js";
import {
  type PresentationAuthoringSelection,
  PresentationAuthoringStage,
} from "../stages/PresentationAuthoringStage.js";
import { ProvisionClientStage } from "../stages/ProvisionClientStage.js";
import { RedesignContentAuthorityStage } from "../stages/RedesignContentAuthorityStage.js";
import { RedesignIntegrityReceiptStage } from "../stages/RedesignIntegrityReceiptStage.js";
import { RedesignSchemaSerializerStage } from "../stages/RedesignSchemaSerializerStage.js";
import { ReleaseReceiptFinalizerStage } from "../stages/ReleaseReceiptFinalizerStage.js";
import { ReleaseReceiptStage } from "../stages/ReleaseReceiptStage.js";
import { RenderedSiteValidationStage } from "../stages/RenderedSiteValidationStage.js";
import { SchemaGeneratorStage } from "../stages/SchemaGeneratorStage.js";
import { SEOBaselineStage } from "../stages/SEOBaselineStage.js";
import { SeoBuildIntelligencePreflightStage } from "../stages/SeoBuildIntelligencePreflightStage.js";
import { SiteBuildStage } from "../stages/SiteBuildStage.js";
import { SiteQualityCheckStage } from "../stages/SiteQualityCheckStage.js";
import { SourceSiteIngestionStage } from "../stages/SourceSiteIngestionStage.js";
import { StructuredContentProjectionStage } from "../stages/StructuredContentProjectionStage.js";
import { UnknownResolverStage } from "../stages/UnknownResolverStage.js";
import { VercelDeployStage } from "../stages/VercelDeployStage.js";
import { VisualQAStage } from "../stages/VisualQAStage.js";
import type { BuildContext, ExecutionMode } from "./BuildContext.js";
import { BuildError } from "./BuildError.js";
import type { BuildIntent } from "./BuildIntent.js";
import { PipelineRunner, type Stage } from "./PipelineRunner.js";

export interface FactoryExecutionPlanOptions {
  mode: ExecutionMode;
  /**
   * Transformation intent; REDESIGN_IMPROVE inserts the
   * seo-build-intelligence-preflight and competitive-intelligence stages.
   */
  buildIntent?: BuildIntent;
  specPath: string;
  skipStages?: string[];
  provision?: boolean;
  persistDeployBlock?: boolean;
  rollbackCreatedResources?: boolean;
  /**
   * The compiler-native realization selection (Campaign 11 L6 6c; legacy assembly retired by
   * M5-RET-ASM). CompilerRealizationStage is the only realization stage in every execution
   * mode, and a compiler failure fails the run: there is no fallback. A plan without a
   * selection is refused with LEGACY_REALIZATION_REFUSED; it never falls back to legacy
   * assembly (D-13, ADR-0024).
   */
  realization?: CompilerRealizationSelection;
  /**
   * Campaign 14: explicit, default-off selection of schema-constrained presentation authoring
   * (Campaign 11 L8, D-13). The run's design-intelligence stage authors the presentation spec, and
   * the run's compile request carries it in place of the committed one (authoredPresentationOf).
   * Accepted only with `realization`: an authored presentation feeds nothing but the compiler path.
   */
  presentationAuthoring?: PresentationAuthoringInput;
  /**
   * WB-CREATIVE-INTELLIGENCE-01: explicit, default-off selection of authoring from this run's own
   * accepted content, brand and references. The presentation-authoring stage runs after the
   * content is accepted and before any picture is planned, and image planning, the run's compile
   * request and a resume all read the spec it settles. Refused together with
   * `presentationAuthoring`: a build has one presentation author.
   */
  authorPresentation?: PresentationAuthoringSelection;
}

export interface CompilerRealizationSelection {
  mode: "semantic-compiler";
  /** The compile request pinning the five versioned inputs (seam-design.md section 5). */
  requestPath: string;
  /** Compiler checkout at the pinned sha; default $L9_SEMANTIC_COMPILER_ROOT (D-20 Q-2). */
  compilerRoot?: string;
}

export interface FactoryExecutionPlan {
  mode: ExecutionMode;
  stages: Stage[];
  mandatoryStages: string[];
  requiredEvidence: string[];
  skipStages: string[];
}

const MANDATORY: Record<ExecutionMode, string[]> = {
  plan: [
    "domain-spec-loader",
    "unknown-resolver",
    "design-intelligence",
    "content-generation",
    "schema-generator",
    "placeholder-scan",
    "compiler-realization",
    "posthog-snippet",
    "release-receipt",
  ],
  "local-proof": [
    "domain-spec-loader",
    "unknown-resolver",
    "design-intelligence",
    "content-generation",
    "schema-generator",
    "placeholder-scan",
    "compiler-realization",
    "posthog-snippet",
    "site-build",
    "rendered-site-validation",
    "site-quality-check",
    "pre-deploy-visual-qa",
    "discoverability-gate",
    "accessibility-audit",
    "performance-budget",
    "release-receipt",
  ],
  "publish-proof": [
    "domain-spec-loader",
    "unknown-resolver",
    "design-intelligence",
    "content-generation",
    "schema-generator",
    "placeholder-scan",
    "compiler-realization",
    "posthog-snippet",
    "site-build",
    "rendered-site-validation",
    "site-quality-check",
    "pre-deploy-visual-qa",
    "discoverability-gate",
    "accessibility-audit",
    "performance-budget",
    "pre-deploy-blind-judge",
    "client-source-publish",
    "release-receipt",
  ],
  "end-to-end": [
    "domain-spec-loader",
    "unknown-resolver",
    "design-intelligence",
    "content-generation",
    "schema-generator",
    "placeholder-scan",
    "compiler-realization",
    "posthog-snippet",
    "site-build",
    "rendered-site-validation",
    "site-quality-check",
    "pre-deploy-visual-qa",
    "discoverability-gate",
    "accessibility-audit",
    "performance-budget",
    "pre-deploy-blind-judge",
    "client-source-publish",
    "vercel-deploy",
    "release-receipt",
    "seo-baseline",
    "visual-qa",
    "release-receipt-finalizer",
    "handoff-emitter",
  ],
};
const REQUIRED_EVIDENCE: Record<ExecutionMode, string[]> = {
  plan: [],
  "local-proof": ["assembly", "build", "release"],
  "publish-proof": ["assembly", "build", "publication", "release"],
  "end-to-end": ["assembly", "build", "publication", "deployment", "release", "handoff"],
};

export class TerminalConvergenceStage implements Stage {
  name = "terminal-convergence";
  version = "1.0.0";
  evidence = {
    inputs: (_ctx: BuildContext) => [],
    outputs: (_ctx: BuildContext) => [],
    resumable: false,
    externalMutation: false,
  };
  constructor(
    private readonly mode: ExecutionMode,
    private readonly mandatory: string[],
    private readonly requiredEvidence: string[],
  ) {}
  async run(ctx: BuildContext): Promise<void> {
    this.requireMandatoryConvergence(ctx);
    if (this.mode === "plan") return;
    await this.requireBaseEvidence(ctx);
    // Conditional visual-asset evidence, additive to the base gates: a site with
    // image slots must have persisted its delivered manifest, and an enabled source
    // site must have persisted its crawl evidence.
    await this.requireVisualAssetEvidence(ctx);
    if (this.mode === "end-to-end") await this.requireEndToEndEvidence(ctx);
    // The chain-status transition happens in PipelineRunner AFTER this stage's
    // success is recorded (transitionStageSucceeded clears the prior active
    // failure); calling transitionRunConverged here dead-ended every resume.
  }

  private requireMandatoryConvergence(ctx: BuildContext): void {
    for (const stage of this.mandatory) {
      const result = ctx.stageResults.get(stage);
      // A skipped mandatory stage can only come from a resume whose checkpoint was
      // re-verified against on-disk evidence (checkpointIsValid) — user --skip of
      // mandatory stages is rejected at plan build. Skipped-with-valid-checkpoint
      // therefore IS convergence; failing here made every resume after a
      // downstream stage failure unusable.
      if (!result?.ok)
        throw new BuildError(
          "RELEASE_EVIDENCE_INCOMPLETE",
          `Mandatory stage did not converge: ${stage}`,
        );
    }
  }

  private async requireBaseEvidence(ctx: BuildContext): Promise<void> {
    for (const kind of this.requiredEvidence) {
      if (!(await ctx.evidenceStore.referenceFor(kind as never)))
        throw new BuildError(
          "EVIDENCE_REFERENCE_MISSING",
          `Terminal convergence requires ${kind} evidence`,
        );
    }
  }

  private async requireVisualAssetEvidence(ctx: BuildContext): Promise<void> {
    const assets = ctx.domainSpec.assets;
    if (
      (assets?.imageSlots ?? []).length > 0 &&
      !(await ctx.evidenceStore.referenceFor("image_assets"))
    ) {
      throw new BuildError(
        "EVIDENCE_REFERENCE_MISSING",
        "Terminal convergence requires image_assets evidence for a site with image slots",
      );
    }
    if (
      assets?.sourceSite?.enabled === true &&
      !(await ctx.evidenceStore.referenceFor("source_site"))
    ) {
      throw new BuildError(
        "EVIDENCE_REFERENCE_MISSING",
        "Terminal convergence requires source_site evidence when source-site ingestion is enabled",
      );
    }
  }

  private async requireEndToEndEvidence(ctx: BuildContext): Promise<void> {
    await ctx.evidenceStore.loadValidatedReleaseBundle({
      requireStatus: "succeeded",
      requireMode: "end-to-end",
    });
    if (!(await ctx.evidenceStore.readHandoff()))
      throw new BuildError(
        "RELEASE_EVIDENCE_INCOMPLETE",
        "End-to-end convergence requires persisted handoff evidence",
      );
    if (ctx.autoRegisterSeoBot && !(await seoBotOnboardingRecorded(ctx)))
      throw new BuildError(
        "RELEASE_EVIDENCE_INCOMPLETE",
        "Auto-registration requires a verified SEO-Bot acknowledgement or a recorded pending registration",
      );
  }
}

/**
 * Campaign 7: under REDESIGN_IMPROVE the legacy content/schema authorities
 * are replaced (not merely asked to "do less") and the redesign intelligence
 * stages become mandatory — skipping them or falling back to the COPY
 * topology cannot satisfy redesign convergence.
 */
const REDESIGN_ADDED_MANDATORY = [
  "seo-build-intelligence-preflight",
  "design-reference-acquisition",
  "competitive-intelligence",
  "redesign-content-authority",
  "structured-content-projection",
  "redesign-schema-serializer",
  "redesign-integrity-receipt",
] as const;
const REDESIGN_REPLACED_LEGACY: Record<string, string> = {
  "content-generation": "structured-content-projection",
  "schema-generator": "redesign-schema-serializer",
};

/**
 * The mandatory stages of a mode. compiler-realization holds the one realization slot in every
 * mode; the retired legacy assembler is in none (M5-RET-ASM). The realization argument is kept
 * for callers that pass their selection; it no longer changes the list.
 */
export function mandatoryStagesFor(
  mode: ExecutionMode,
  buildIntent?: BuildIntent,
  _realization?: CompilerRealizationSelection,
): string[] {
  const base = MANDATORY[mode];
  if (buildIntent !== "REDESIGN_IMPROVE") return [...base];
  const replaced = base.map((stage) => REDESIGN_REPLACED_LEGACY[stage] ?? stage);
  return [...new Set([...replaced, ...REDESIGN_ADDED_MANDATORY])];
}

/**
 * Every building mode converges only with the realization record of an actual compiler run
 * (I09); legacy assembly evidence alone never suffices. The realization argument no longer
 * changes the list.
 */
export function requiredEvidenceFor(
  mode: ExecutionMode,
  _realization?: CompilerRealizationSelection,
): string[] {
  const base = REQUIRED_EVIDENCE[mode];
  return base.length > 0 ? [...base, "realization"] : [...base];
}

export { confinedCompileRequestPath };

/**
 * The realization selection, or the one typed refusal: with legacy assembly retired there is
 * nothing to fall back to (D-13, ADR-0024 Decision 5).
 */
function requireRealization(options: FactoryExecutionPlanOptions): CompilerRealizationSelection {
  const realization = options.realization;
  if (realization?.mode === "semantic-compiler" && realization.requestPath?.trim()) {
    const requestPath = confinedCompileRequestPath(realization.requestPath);
    // A building mode pays for content before it realizes, so a request that is missing or that
    // this intent can never realize is refused here. Plan mode builds and pays for nothing.
    if (options.mode !== "plan") {
      const reason = unrealizableIntent(options.buildIntent, readCompileRequest(requestPath));
      if (reason) throw new BuildError("BUILD_INTENT_REQUIRED", `${options.mode}: ${reason}`);
    }
    return { ...realization, requestPath };
  }
  throw new BuildError(
    "LEGACY_REALIZATION_REFUSED",
    `${options.mode}: no compiler realization selected (pass --compile-request); legacy assembly is retired and realizes no website (D-13)`,
  );
}

export function buildFactoryExecutionPlan(
  options: FactoryExecutionPlanOptions,
): FactoryExecutionPlan {
  const realization = requireRealization(options);
  const redesign = options.buildIntent === "REDESIGN_IMPROVE";
  const skips = [...new Set(options.skipStages ?? [])];
  const mandatory = mandatoryStagesFor(options.mode, options.buildIntent, options.realization);
  const requiredEvidence = requiredEvidenceFor(options.mode, options.realization);
  if (options.authorPresentation) {
    if (options.presentationAuthoring)
      throw new BuildError(
        "VALIDATION_FAILED",
        "a build has one presentation author: select authorPresentation or presentationAuthoring, not both",
      );
    if (!redesign)
      throw new BuildError(
        "BUILD_INTENT_REQUIRED",
        "authorPresentation needs the run's accepted structured content package; set build_intent: REDESIGN_IMPROVE",
      );
    mandatory.push("presentation-authoring");
  }
  const illegal = skips.filter((stage) => mandatory.includes(stage));
  if (illegal.length)
    throw new BuildError(
      "VALIDATION_FAILED",
      `Cannot skip mandatory ${options.mode} stages: ${illegal.join(", ")}`,
    );
  if (options.presentationAuthoring && !options.realization)
    throw new BuildError(
      "VALIDATION_FAILED",
      "presentationAuthoring requires the compiler realization path (realization); an authored presentation feeds nothing else",
    );
  const stages: Stage[] = [new DomainSpecLoaderStage(options.specPath)];
  if (options.provision)
    stages.push(
      new ProvisionClientStage(options.specPath, {
        persistDeployBlock: options.persistDeployBlock ?? true,
        rollbackCreatedResources: options.rollbackCreatedResources ?? true,
      }),
    );
  stages.push(new UnknownResolverStage());
  if (redesign) {
    // competitive-intelligence stays in the plan so the research decision is
    // executed and recorded. It buys a landscape only when the spec sets
    // market_research: requested. Otherwise it records first-party authority
    // and does not call DataForSEO. The preflight remains because later
    // content stages still call SEO-Bot; it is not a back door into a
    // landscape purchase. Client-supplied design references are acquired
    // before that decision.
    stages.push(
      new SeoBuildIntelligencePreflightStage(),
      new DesignReferenceAcquisitionStage(),
      new CompetitiveIntelligenceStage(),
    );
  }
  stages.push(
    // Which old addresses a redesign would lose is known once the crawl is done, so an undecided
    // one is refused here, before design, content or images are bought.
    new SourceSiteIngestionStage((ctx) =>
      requireOldAddresses(ctx, readCompileRequest(realization.requestPath)),
    ),
    new DesignIntelligenceStage(
      options.presentationAuthoring ? { presentationAuthoring: options.presentationAuthoring } : {},
    ),
  );
  if (redesign) {
    // Redesign content/schema authority chain: legacy ContentGenerationStage
    // and SchemaGeneratorStage are ABSENT from this plan, not downgraded.
    stages.push(
      new RedesignContentAuthorityStage(),
      new StructuredContentProjectionStage(),
      new RedesignSchemaSerializerStage(),
    );
  } else {
    stages.push(new ContentGenerationStage(), new SchemaGeneratorStage());
  }
  if (options.authorPresentation)
    stages.push(
      new PresentationAuthoringStage({
        ...options.authorPresentation,
        specPath: options.specPath,
      }),
    );
  stages.push(
    new ImageAssetPlanningStage(imagePlanningFor(options.realization)),
    new ImageGenerationStage(),
    new PlaceholderScanStage(),
    // Lead capture is proven before assembly: its passing evidence is the only source
    // of the primary CTA and contact action (R-02, a pinned compile input).
    new LeadEndpointVerificationStage(),
    new CompilerRealizationStage({
      requestPath: realization.requestPath,
      compilerRoot: realization.compilerRoot,
      specPath: options.specPath,
    }),
    new ImageValidationStage(),
    new PostHogSnippetStage(),
  );
  // The production build is not terminal success: every route is rendered in a
  // real browser and validated, and the rendered copy must pass the factory's
  // quality checker (readiness level client_build_quality_check), before any
  // receipt or publication.
  if (options.mode !== "plan")
    stages.push(
      new SiteBuildStage(),
      new RenderedSiteValidationStage(),
      new SiteQualityCheckStage(),
      // Visual QA judges the local build before anything is published, so its
      // findings exist before anything is live (ADR-0021).
      new PreDeployVisualQAStage(),
    );
  // The blind judge gates every mode that publishes or deploys: it runs on the
  // built candidate before anything leaves the process (readiness level
  // blind_judge_vs_baseline). local-proof records that level as NOT_RUN.
  //
  // Discoverability (Campaign 10) is a mandatory acceptance obligation of every
  // public site: the gate judges the built dist/ against the check contract
  // before the first stage that leaves the process. It is the single seam;
  // tests/unit/discoverability-seam.test.ts fails if a publishing stage is
  // added that does not follow it.
  //
  // Campaign 10 P-2: local-proof is gated too (gap D-2). It publishes nothing,
  // but its verdict is the local proof that the built site is discoverable, so
  // the gate judges the same built dist/ and fails closed there as well.
  // Campaign 15 L6: the performance budgets (ADR-0025) are measured on the same built dist/, after
  // the gate and before anything leaves the process, so a blocking breach is never published. The
  // accessibility audit stands in the same place for the same reason.
  if (options.mode === "local-proof")
    stages.push(
      new DiscoverabilityGateStage(),
      new AccessibilityAuditStage(),
      new PerformanceBudgetStage(),
    );
  if (options.mode === "publish-proof" || options.mode === "end-to-end")
    stages.push(
      new DiscoverabilityGateStage(),
      new AccessibilityAuditStage(),
      new PerformanceBudgetStage(),
      new PreDeployBlindJudgeStage(),
      new ClientSourcePublishStage(),
    );
  // publish-proof reaches a Vercel PREVIEW when credentials are present, so the
  // receipt can bind real deployment evidence; VercelDeployStage itself refuses
  // production without WEBSITE_BOT_ALLOW_PRODUCTION=true. Without a token the
  // stage is absent and the receipt names vercel_deployment as missing.
  if (
    options.mode === "end-to-end" ||
    (options.mode === "publish-proof" && process.env.VERCEL_TOKEN)
  )
    stages.push(new VercelDeployStage());
  stages.push(new ReleaseReceiptStage());
  if (options.mode === "end-to-end") stages.push(new SEOBaselineStage(), new VisualQAStage());
  // The redesign integrity gate must veto BEFORE success is recorded and before
  // anything leaves the process. ReleaseReceiptFinalizerStage writes
  // status: "succeeded" and HandoffEmitterStage performs the external POST to
  // SEO-Bot, so a gate placed after them can only reject a run that has already
  // been published. It stays outside the end-to-end guard because
  // REDESIGN_ADDED_MANDATORY makes redesign-integrity-receipt mandatory in every
  // mode — folding it inside would make requireMandatoryConvergence throw on
  // plan, local-proof and publish-proof redesign runs.
  if (redesign) stages.push(new RedesignIntegrityReceiptStage());
  if (options.mode === "end-to-end")
    stages.push(new ReleaseReceiptFinalizerStage(), new HandoffEmitterStage());
  stages.push(new TerminalConvergenceStage(options.mode, mandatory, requiredEvidence));
  return {
    mode: options.mode,
    stages,
    mandatoryStages: [...mandatory, "terminal-convergence"],
    requiredEvidence,
    skipStages: skips,
  };
}

export async function executeFactoryPlan(
  ctx: BuildContext,
  plan: FactoryExecutionPlan,
): Promise<void> {
  const runner = new PipelineRunner(plan.skipStages, plan.mandatoryStages);
  for (const stage of plan.stages) runner.register(stage);
  await runner.run(ctx);
}
