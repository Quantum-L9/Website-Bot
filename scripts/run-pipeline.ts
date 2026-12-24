// L9_META: layer=cli, role=pipeline_entry, status=active, version=4.0.0
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { posthogProjectId } from "../src/contracts/HandoffImprovementLoop.js";
import {
  admitImprovementSnapshot,
  keepImprovementSnapshot,
  resumeImprovementSnapshot,
} from "../src/intelligence/improvement-snapshot.js";
import {
  type BuildContext,
  type ExecutionMode,
  makeBuildId,
} from "../src/pipeline/BuildContext.js";
import { parseBuildIntent, requireRedesignIntent } from "../src/pipeline/BuildIntent.js";
import { deployHookFinding, gitDeploymentWarnings } from "../src/pipeline/deployHook.js";
import { formatEconomicsLine } from "../src/pipeline/evidence/BuildEconomics.js";
import { FileEvidenceStore } from "../src/pipeline/evidence/FileEvidenceStore.js";
import { describeImprovementOutcomes } from "../src/pipeline/evidence/ImprovementOutcomes.js";
import { MemoryEvidenceStore } from "../src/pipeline/evidence/MemoryEvidenceStore.js";
import { redesignIntelligenceDir } from "../src/pipeline/evidence/RedesignIntelligenceArtifacts.js";
import {
  buildFactoryExecutionPlan,
  executeFactoryPlan,
} from "../src/pipeline/FactoryExecutionPlan.js";
import {
  parseResumeArgument,
  type ResumeTarget,
  resolveResumeTarget,
  resumeCommand,
  specDigest,
} from "../src/pipeline/ResumeTarget.js";
import { SpendLedger } from "../src/pipeline/SpendLedger.js";
import { validateDomainSpec } from "../src/pipeline/validateDomainSpec.js";
import {
  readCompileRequest,
  selectCompileRequest,
  unrealizableIntent,
} from "../src/realization/compileRequestSelection.js";
import { refuseLegacyRealization } from "../src/realization/rollback.js";
import { createWebsiteFactoryLLM } from "../src/services/llm.js";
import {
  seoBotImprovementOutcomes,
  seoBotOnboardingPending,
  seoBotRegistrationOutstanding,
} from "../src/stages/HandoffEmitterStage.js";
import {
  recordAuthoringSelection,
  recordedAuthoringSelection,
} from "../src/stages/PresentationAuthoringStage.js";
import { hydrateSecretsIfConfigured } from "./lib/hydrate-secrets.mjs";
import { writeSafeHavenRuntimeEvidence } from "./lib/safehaven-golden-runtime-evidence.js";

// Load the operator-provisioned .env.local (gitignored) into process.env
// before hydration so a local run can supply the Infisical bootstrap without
// manual `export` ceremony. Real environment variables always win; values are
// never logged. Absent file is a no-op.
try {
  for (const line of readFileSync(resolve(process.cwd(), ".env.local"), "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
} catch {
  // .env.local is optional; fail-soft like the Infisical hydration below.
}

// Hydrate process.env from Infisical when INFISICAL_* bootstrap is present.
// Fail-soft locally; CI supplies INFISICAL_CLIENT_ID/_SECRET/_PROJECT_ID.
await hydrateSecretsIfConfigured();

const arguments_ = process.argv.slice(2);
const argValue = (name: string): string | undefined =>
  arguments_.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
// --resume <buildId> (also --resume=<id>, legacy --resume --build-id=<id>):
// reload the build's spec, mode and intent from its persisted economics record
// and continue from the first stage the build did not complete.
const resumeBuildId = parseResumeArgument(arguments_);
const resume = resumeBuildId !== undefined;
const evidenceDir = argValue("evidence-dir");
const resumeTarget: ResumeTarget | undefined = resumeBuildId
  ? resolveResumeTarget({ buildId: resumeBuildId, evidenceDir })
  : undefined;
const explicitMode = argValue("mode") ?? resumeTarget?.economics.mode;
const dryRunFlag = arguments_.includes("--dry-run");
const validModes: ExecutionMode[] = ["plan", "local-proof", "publish-proof", "end-to-end"];
if (explicitMode && !validModes.includes(explicitMode as ExecutionMode))
  throw new Error(`--mode must be one of ${validModes.join(", ")}`);
if (dryRunFlag && explicitMode && explicitMode !== "plan")
  throw new Error("--dry-run cannot be combined with a non-plan --mode");
const mode: ExecutionMode = dryRunFlag
  ? "plan"
  : ((explicitMode as ExecutionMode | undefined) ?? "end-to-end");
const dryRun = mode === "plan";
if (resume && dryRun) throw new Error("--resume cannot be used in plan mode");
const explicitBuildId = resumeBuildId ?? argValue("build-id");
// Per-build spend cap (USD, all classes). On resume, omitted keeps the cap the
// build was started with; an explicit value is a deliberate re-cap.
const budgetArg = argValue("budget-usd") ?? process.env.BUILD_BUDGET_USD;
const budgetUsd = budgetArg === undefined || budgetArg === "" ? undefined : Number(budgetArg);
if (budgetUsd !== undefined && (!Number.isFinite(budgetUsd) || budgetUsd <= 0))
  throw new Error("--budget-usd must be a positive number");
const dataforseoReserveArg = argValue("dataforseo-reserve-usd");
const dataforseoReserve =
  dataforseoReserveArg === undefined ? undefined : Number(dataforseoReserveArg);
if (
  dataforseoReserve !== undefined &&
  (!Number.isFinite(dataforseoReserve) || dataforseoReserve < 0)
)
  throw new Error("--dataforseo-reserve-usd must be a non-negative number");
// A build that left registration pending retries it on resume; the operator
// does not have to repeat the flag the build was started with.
const autoRegisterSeoBot =
  arguments_.includes("--auto-register-seo-bot") ||
  (resumeTarget !== undefined && seoBotRegistrationOutstanding(resumeTarget.rootDir));
const explicitSpec = argValue("spec") ?? resumeTarget?.economics.spec_path;
const specPath = explicitSpec ?? "examples/supplemental-insurance-pros/domain_spec.normalized.yaml";
const skipArg = argValue("skip");
const skipStages = skipArg
  ? skipArg
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
  : [];
const requestedOutputDir = argValue("output-dir") ?? process.env.SITE_OUTPUT_DIR ?? "";
const provisionRequested = arguments_.includes("--provision");
const noPersistProvision = arguments_.includes("--no-persist-provision");
const noRollbackProvision = arguments_.includes("--no-rollback-provision");
// Campaign 11 L6 6c: --compile-request=<path> selects the compiler realization, the only one
// there is (M5-RET-ASM). A resume reuses the request the build was started with, from its
// economics record; a compiler-realized build whose record names none (it predates the field)
// resumes only when the operator names it (I05).
const compileRequest = argValue("compile-request") ?? resumeTarget?.economics.compile_request;
if (
  !compileRequest &&
  resumeTarget &&
  existsSync(join(resumeTarget.rootDir, "realization-evidence.json"))
)
  refuseLegacyRealization(
    `resume of compiler-realized build ${resumeTarget.buildId} without --compile-request`,
  );
// --improvements=<file>: the accepted SEO-Bot proposals this release answers, as imported by
// scripts/import-improvements.ts. They change nothing in the build; the handoff names them. The
// workflows pass an empty value when none are given.
if (arguments_.includes("--improvements"))
  throw new Error("--improvements needs its file in one argument: --improvements=<file>");
const improvementsFile = argValue("improvements")?.trim() || undefined;
// --author-presentation: author this site's presentation from its own accepted content, brand and
// references, instead of realizing the committed one (src/stages/PresentationAuthoringStage.ts).
// Off by default. --presentation-spec=<file> uses a spec already authored and accepted, and calls
// no provider. A resume goes on the way the build was started: its evidence says which.
const acceptedPresentation = argValue("presentation-spec")?.trim() || undefined;
const authoringRequested = arguments_.includes("--author-presentation") || acceptedPresentation;
const authorPresentation = resumeTarget
  ? recordedAuthoringSelection(resumeTarget.rootDir)
  : authoringRequested
    ? { ...(acceptedPresentation ? { acceptedSpec: acceptedPresentation } : {}) }
    : undefined;
if (resumeTarget && authoringRequested && !authorPresentation)
  throw new Error(
    `build ${resumeTarget.buildId} was started without --author-presentation; start a new build to author its presentation`,
  );

// Campaign 7 R2: --redesign marks this invocation as a redesign product
// surface. On that surface a missing/COPY intent fails closed
// (BUILD_INTENT_REQUIRED) instead of resolving to the legacy COPY default.
const redesignSurface =
  arguments_.includes("--redesign") || resumeTarget?.economics.build_intent === "REDESIGN_IMPROVE";

// Safe Haven Golden evidence export. Entirely opt-in and all-or-none: ordinary
// COPY and REDESIGN runs never emit Golden-specific evidence, and a partially
// specified Golden export is a configuration error rather than a silent skip.
const goldenArgumentNames = [
  "golden-case",
  "golden-oracle",
  "golden-identity",
  "golden-runtime-out",
  "golden-seo-llm-audit",
] as const;
const goldenArguments = Object.fromEntries(
  goldenArgumentNames.map((name) => [name, argValue(name)]),
) as Record<(typeof goldenArgumentNames)[number], string | undefined>;
const goldenRequested = goldenArgumentNames.some((name) => goldenArguments[name] !== undefined);
if (goldenRequested) {
  const missing = (
    ["golden-case", "golden-oracle", "golden-identity", "golden-runtime-out"] as const
  ).filter((name) => !goldenArguments[name]?.trim());
  if (missing.length > 0)
    throw new Error(
      `Golden export requires all of --golden-case, --golden-oracle, --golden-identity, --golden-runtime-out (missing: ${missing.join(", ")})`,
    );
  if (!redesignSurface) throw new Error("Golden export requires --redesign");
  if (dryRunFlag) throw new Error("Golden export cannot be combined with --dry-run");
  if (mode !== "end-to-end")
    throw new Error(`Golden export requires --mode=end-to-end (got ${mode})`);
  if (!explicitSpec) throw new Error("Golden export requires an explicit --spec");
  if (process.env.GOLDEN_CALIBRATION_MODE)
    throw new Error("Golden export refuses to run while GOLDEN_CALIBRATION_MODE is set");
}

const parsedSpec: unknown = parse(readFileSync(specPath, "utf-8"));
const bootstrapSpec = validateDomainSpec(parsedSpec, specPath);
if (process.env.CLIENT_ID && process.env.CLIENT_ID !== bootstrapSpec.client_id) {
  throw new Error(
    `CLIENT_ID (${process.env.CLIENT_ID}) does not match spec client_id (${bootstrapSpec.client_id})`,
  );
}
const clientId = bootstrapSpec.client_id;
// Another client's request is refused before anything is recorded or paid for.
if (compileRequest) selectCompileRequest({ clientId, requested: compileRequest });
// So are proposals that are not this client's, not this site's, altered or out of date. A resume
// keeps the ones the build was started with.
const improvementSnapshot = resumeTarget
  ? resumeImprovementSnapshot({
      buildId: resumeTarget.buildId,
      rootDir: resumeTarget.rootDir,
      recorded: resumeTarget.economics.improvement_snapshot,
      requested: improvementsFile,
    })
  : improvementsFile
    ? admitImprovementSnapshot({
        file: improvementsFile,
        clientId,
        siteUrl: bootstrapSpec.seo_contract?.site_url,
        now: new Date(),
      })
    : undefined;
// The handoff reports the PostHog project after the release; a wrong value is refused now.
posthogProjectId();
const buildId = explicitBuildId ?? makeBuildId(clientId);
const evidenceStore = dryRun
  ? new MemoryEvidenceStore(clientId, buildId, mode)
  : new FileEvidenceStore({
      clientId,
      buildId,
      mode,
      rootDir: resumeTarget?.rootDir ?? (evidenceDir ? resolve(evidenceDir) : undefined),
    });
const evidenceIndex = await evidenceStore.initialize();
if (authorPresentation && !resumeTarget && !dryRun)
  recordAuthoringSelection(evidenceStore.rootDir, authorPresentation);

if (!explicitSpec) console.warn(`[spec] no --spec provided; defaulting to ${specPath}`);
if (dryRun)
  console.log(
    "[PLAN MODE] No generated files, runtime evidence files, or external mutations will be performed",
  );
const buildIntent = redesignSurface
  ? requireRedesignIntent(bootstrapSpec.build_intent, "run-pipeline --redesign")
  : parseBuildIntent(bootstrapSpec.build_intent);
// A plan proves topology and pins, not buildability: say so when no building mode would accept it.
const planOnly =
  dryRun && compileRequest
    ? unrealizableIntent(buildIntent, readCompileRequest(compileRequest))
    : undefined;
if (planOnly) console.warn(`[PLAN MODE] This plan cannot be built: ${planOnly}`);
const spendLedger = dryRun
  ? undefined
  : SpendLedger.open({
      buildId,
      clientId,
      mode,
      buildIntent,
      specPath,
      specDigest: specDigest(parsedSpec),
      compileRequest,
      ...(improvementSnapshot && improvementsFile
        ? {
            improvementSnapshot: {
              path: improvementsFile,
              digest: improvementSnapshot.integrity.payload_digest,
            },
          }
        : {}),
      rootDir: evidenceStore.rootDir,
      capUsd: budgetUsd,
      resume,
      reserves: dataforseoReserve === undefined ? undefined : { dataforseo: dataforseoReserve },
    });
// After the ledger opened: it refuses a build id that already ran, whose copy must stay as it is.
if (improvementSnapshot && !resume && !dryRun)
  keepImprovementSnapshot(evidenceStore.rootDir, improvementSnapshot);
if (improvementSnapshot)
  console.log(
    `Improvement proposals: ${improvementSnapshot.proposals.length}${mode === "end-to-end" ? "" : ` (checked; ${mode} emits no handoff, so SEO-Bot is not told)`}`,
  );
if (resume)
  console.log(
    `[RESUME MODE] Build ${buildId}: reusing verified checkpoints; spent $${spendLedger?.spentUsd.toFixed(4)} of cap $${spendLedger?.capUsd.toFixed(2)}`,
  );
// The LLM adapter's own allowance is sized to what remains of the build cap,
// so its in-call reservation check can never authorize spend the ledger lacks.
const llmEnv = { ...process.env };
if (spendLedger) {
  const configured = Number(process.env.LLM_BUILD_BUDGET_USD);
  const remaining = Math.max(spendLedger.remainingUsd, 0.000001);
  llmEnv.LLM_BUILD_BUDGET_USD = String(
    Number.isFinite(configured) && configured > 0 ? Math.min(configured, remaining) : remaining,
  );
}

const ctx: BuildContext = {
  buildId,
  clientId,
  domainSpec: bootstrapSpec,
  dryRun,
  mode,
  autoRegisterSeoBot,
  buildIntent,
  llm: createWebsiteFactoryLLM(clientId, { env: llmEnv }),
  outputDir: requestedOutputDir,
  evidenceStore,
  evidenceIndex,
  resume,
  spendLedger,
  improvementSnapshot,
  qualityEvidence: { seoBaseline: "pending", visualQa: "pending" },
  generatedContent: new Map(),
  generatedSchemas: new Map(),
  visualQaPassed: false,
  stageResults: new Map(),
  startedAt: new Date(),
};

if (bootstrapSpec.deploy?.github_repo) {
  ctx.deployTarget = {
    githubRepo: bootstrapSpec.deploy.github_repo,
    githubRepoId: bootstrapSpec.deploy.github_repo_id,
    sourceBranch: bootstrapSpec.deploy.source_branch ?? "main",
    publishCredentialRef: bootstrapSpec.deploy.publish_credential_ref ?? "env://GITHUB_SITE_TOKEN",
    vercelProjectId: bootstrapSpec.deploy.vercel_project_id,
    vercelDeployHook: bootstrapSpec.deploy.vercel_deploy_hook,
    seoBotGithubCredentialRef:
      bootstrapSpec.deploy.seo_bot_github_credential_ref ?? "env://SEO_BOT_SITE_GITHUB_TOKEN",
    seoBotVercelDeployHookRef: bootstrapSpec.deploy.seo_bot_vercel_deploy_hook_ref,
  };
}

if (goldenRequested) {
  const buildIntentIsRedesign = ctx.buildIntent === "REDESIGN_IMPROVE";
  if (!buildIntentIsRedesign)
    throw new Error(
      `Golden export requires build_intent REDESIGN_IMPROVE (spec resolved to ${ctx.buildIntent})`,
    );
  ctx.goldenRun = {
    casePath: goldenArguments["golden-case"] as string,
    oraclePath: goldenArguments["golden-oracle"] as string,
    identityManifestPath: goldenArguments["golden-identity"] as string,
    runtimeEvidenceOutputPath: goldenArguments["golden-runtime-out"] as string,
    seoLlmAuditPath: goldenArguments["golden-seo-llm-audit"],
  };
}

const shouldProvision =
  provisionRequested ||
  ((mode === "publish-proof" || mode === "end-to-end") &&
    !bootstrapSpec.deploy &&
    bootstrapSpec.provision?.enabled !== false &&
    bootstrapSpec.provision !== undefined);
if (mode === "end-to-end" || (mode === "publish-proof" && process.env.VERCEL_TOKEN)) {
  // Same resolution as resolveDeployTarget, said here because the stage itself runs after the paid
  // stages and the publication.
  const hook = deployHookFinding({
    hook: Boolean(
      bootstrapSpec.deploy?.vercel_deploy_hook ?? process.env.CLIENT_VERCEL_DEPLOY_HOOK?.trim(),
    ),
    projectId:
      shouldProvision ||
      Boolean(
        bootstrapSpec.deploy?.vercel_project_id ?? process.env.CLIENT_VERCEL_PROJECT_ID?.trim(),
      ),
  });
  if (hook?.status === "refused") throw new Error(`[deploy] ${hook.detail}. ${hook.remediation}`);
  if (hook) console.warn(`[deploy] ${hook.detail}. ${hook.remediation}`);
}
for (const warning of gitDeploymentWarnings({
  mode,
  seoBotHookRef: Boolean(
    bootstrapSpec.deploy?.seo_bot_vercel_deploy_hook_ref ??
      (shouldProvision
        ? bootstrapSpec.provision?.maintenance?.vercel_deploy_hook_ref
        : undefined) ??
      process.env.SEO_BOT_SITE_VERCEL_HOOK_REF?.trim(),
  ),
  vercelToken: Boolean(process.env.VERCEL_TOKEN),
}))
  console.warn(`[deploy] ${warning}`);
const plan = buildFactoryExecutionPlan({
  mode,
  specPath,
  skipStages,
  buildIntent: ctx.buildIntent,
  provision: shouldProvision,
  persistDeployBlock: !noPersistProvision,
  rollbackCreatedResources: !noRollbackProvision,
  ...(authorPresentation ? { authorPresentation } : {}),
  ...(compileRequest
    ? { realization: { mode: "semantic-compiler" as const, requestPath: compileRequest } }
    : {}),
});

/** What became of the proposals this build was started with, once there is a handoff. */
async function printImprovementOutcomes(): Promise<void> {
  const improvements = dryRun ? undefined : await seoBotImprovementOutcomes(ctx);
  if (!improvements) return;
  const pending = (await seoBotOnboardingPending(ctx))?.reason;
  const registration = { requested: ctx.autoRegisterSeoBot, pending };
  for (const line of describeImprovementOutcomes(improvements, registration)) console.log(line);
}

try {
  await executeFactoryPlan(ctx, plan);
  // Golden runtime evidence is derived from the completed BuildContext BEFORE
  // any success is announced. A failure here means the run cannot certify, so
  // the CLI exits non-zero and prints no Golden-ready message.
  if (ctx.goldenRun) {
    const evidence = await writeSafeHavenRuntimeEvidence(ctx, {
      casePath: ctx.goldenRun.casePath,
      oraclePath: ctx.goldenRun.oraclePath,
      identityManifestPath: ctx.goldenRun.identityManifestPath,
      seoLlmAuditPath: ctx.goldenRun.seoLlmAuditPath,
      outputPath: ctx.goldenRun.runtimeEvidenceOutputPath,
    });
    console.log(`Golden runtime evidence: ${ctx.goldenRun.runtimeEvidenceOutputPath}`);
    for (const unresolved of evidence.unresolved_external_dependencies)
      console.warn(
        `[golden] UNRESOLVED ${unresolved.field} (owner: ${unresolved.owner}) — ${unresolved.reason}`,
      );
  }
  console.log(`Pipeline complete. Build: ${ctx.buildId}. Mode: ${mode}`);
  const onboarding = !dryRun && ctx.autoRegisterSeoBot ? await seoBotOnboardingPending(ctx) : null;
  if (onboarding)
    console.log(
      `SEO-Bot onboarding: INCOMPLETE (${onboarding.registration}, reason: ${onboarding.reason.class}). The site is released; resume this build to retry registration.`,
    );
  await printImprovementOutcomes();
  if (ctx.outputDir) console.log(`Generated source: ${ctx.outputDir}`);
  if (!dryRun) console.log(`Evidence root: ${ctx.evidenceStore.rootDir}`);
  if (!dryRun && ctx.buildIntent === "REDESIGN_IMPROVE")
    console.log(`Redesign intelligence artifacts: ${redesignIntelligenceDir(ctx)}`);
  if (ctx.renderedSiteValidationPath)
    console.log(`Rendered-site validation: ${ctx.renderedSiteValidationPath}`);
  const buildProof = await ctx.evidenceStore.readBuild();
  const publication = await ctx.evidenceStore.readPublication();
  const deployment = await ctx.evidenceStore.readDeployment();
  const receipt = await ctx.evidenceStore.readReleaseReceipt();
  if (buildProof) console.log(`Local proof: ${buildProof.value.sourceDigest}`);
  if (publication) console.log(`Published commit: ${publication.value.commitSha}`);
  if (deployment) console.log(`Deployment: ${deployment.value.deploymentUrl}`);
  if (receipt) console.log(`Receipt: ${receipt.value.receipt_id} (${receipt.value.status})`);
} catch (error) {
  console.error(`Pipeline FAILED: ${error instanceof Error ? error.message : String(error)}`);
  if (!dryRun)
    console.error(
      `Resume after fixing the cause: ${resumeCommand({ buildId, evidenceDir, compileRequest, autoRegisterSeoBot, arguments_ })}`,
    );
  process.exitCode = 1;
  // A run that failed at the registration still says what became of its proposals.
  await printImprovementOutcomes().catch(() => undefined);
} finally {
  if (spendLedger) {
    console.log(
      `${formatEconomicsLine(spendLedger.snapshot)} at ${ctx.evidenceStore.rootDir}/build-economics.json`,
    );
  }
}
