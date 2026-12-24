// L9_META: layer=script, role=campaign_cli, status=active, version=1.0.0
/**
 * npm run campaign -- --source=<url> --until=reviewable [--watch]
 * npm run campaign -- --campaign=<id> --until=reviewable
 * npm run campaign -- --realization=compiler --site-config=config/campaigns/<site>.json
 *     [--learn-from=.l9/campaigns/<site>/<campaign>[,...]]
 *     [--campaign=<id>] [--hypothesis=<mutation-id>[,<mutation-id>]] [--max-candidates=<n>]
 *     [--budget-usd=<n>]
 *
 * A site config with a `creative` block also makes competing designs and decides between them by
 * blind preference (ADR-0028). It buys authoring, pictures and judging, so it needs --budget-usd;
 * the cap covers the campaign across every resume.
 *
 * --realization=compiler runs every candidate through the pinned Semantic Compiler
 * (src/campaigns/compiler-deps.ts); without it the file-based deps read authored records.
 *
 * The runner converges on REVIEWABLE, EXHAUSTED, BLOCKED, NO_PROGRESS, or FATAL.
 * --watch prints progress events only and never changes runtime semantics.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { appendLearningEvent, loadLearningEvents } from "../src/campaigns/campaign-files.js";
import {
  atomicWriteManifest,
  buildCampaignManifest,
  campaignRootOf,
  loadCampaignManifest,
} from "../src/campaigns/campaign-manifest.js";
import {
  compilerCampaignDeps,
  loadSiteCampaignConfig,
  MEASURED_REPAIRS,
  type SiteCampaignConfig,
} from "../src/campaigns/compiler-deps.js";
import { compilerPipeline } from "../src/campaigns/compiler-pipeline.js";
import { creativeDirector } from "../src/campaigns/creative-direction.js";
import { buildLearningEvent } from "../src/campaigns/learning-event.js";
import { retrieveRelevantLearnings } from "../src/campaigns/learning-registry.js";
import { transferableLearnings } from "../src/campaigns/learning-transfer.js";
import { buildCandidateMutationPlan } from "../src/campaigns/mutation-plan.js";
import { buildQualityDeltaIndex } from "../src/campaigns/quality-delta-index.js";
import { assertCurrentRules, CAMPAIGN_RULES_VERSION } from "../src/campaigns/quality-dimensions.js";
import { reviewPackageFromFiles } from "../src/campaigns/review-package.js";
import { runCampaign } from "../src/campaigns/runner.js";
import {
  type CampaignDeps,
  type CandidateMutationPlan,
  NothingLeftToChangeError,
  type QualityDimensionResult,
  type RunnerOutcome,
} from "../src/campaigns/types.js";
import { ledgerBoundLLM } from "../src/pipeline/BudgetedLLM.js";
import { economicsPath, SpendLedger } from "../src/pipeline/SpendLedger.js";
import { createWebsiteFactoryLLM } from "../src/services/llm.js";
import {
  defaultCampaignId,
  optionalInt,
  parseCampaignArgs,
  requiredValue,
  siteSlugOf,
} from "./campaign-cli-args.js";
import { hydrateSecretsIfConfigured } from "./lib/hydrate-secrets.mjs";
import { clientIdentities } from "./validate-l9-boundaries.mjs";

// Infisical hydration runs before any secret is read; with a bootstrap set it fails
// closed (InfisicalHydrationError) when the vault cannot be reached (campaign 8 RC7).
await hydrateSecretsIfConfigured();

const CONTEXT_SIGNATURE_DEFAULT = {
  vertical: "local-service",
  market_model: "local_service",
  conversion_model: "lead_generation",
  consideration_level: "high",
  service_complexity: "medium",
  location_strategy: "multi_location",
  trust_dependency: "high",
  page_archetypes: ["homepage", "service", "location", "contact"],
  brand_maturity: "medium",
  baseline_quality: "low",
};

async function main(): Promise<void> {
  const args = parseCampaignArgs(process.argv.slice(2));
  const until = args.values.until ?? "reviewable";
  if (until !== "reviewable") throw new Error("only --until=reviewable is supported");
  const watch = args.flags.has("watch");
  const emit = (event: string) => {
    const stamp = new Date().toTimeString().slice(0, 8);
    console.log(`[${stamp}] ${event}`);
  };

  const baseRoot = args.values["campaign-root"] ?? join(process.cwd(), ".l9", "campaigns");
  if (args.values.realization === "compiler") {
    await runCompilerCampaign(args, baseRoot, watch ? emit : undefined);
    return;
  }
  if (args.values.realization !== undefined)
    throw new Error(`--realization must be compiler, got: ${args.values.realization}`);
  const maxCandidates = optionalInt(args, "max-candidates");
  const maxNoProgressRounds = optionalInt(args, "max-no-progress");

  const sourceUrl = args.values.source;
  const campaignId = args.values.campaign;
  if (sourceUrl && campaignId) throw new Error("pass either --source or --campaign, not both");
  const resolvedCampaignId =
    campaignId ?? defaultCampaignId(sourceUrl ?? requiredValue(args, "source"));
  const resolvedSite = campaignId
    ? findSiteForCampaign(baseRoot, campaignId)
    : siteSlugOf(sourceUrl ?? requiredValue(args, "source"));
  const resolvedSourceUrl =
    sourceUrl ??
    loadCampaignManifest(campaignRootOf(baseRoot, resolvedSite, resolvedCampaignId)).source_url;

  const campaignRoot = campaignRootOf(baseRoot, resolvedSite, resolvedCampaignId);
  mkdirSync(campaignRoot, { recursive: true });

  if (!existsSync(join(campaignRoot, "campaign-manifest.json"))) {
    if (!sourceUrl) throw new Error(`campaign ${resolvedCampaignId} not found under ${baseRoot}`);
    const manifest = buildCampaignManifest({
      campaign_id: resolvedCampaignId,
      source_url: resolvedSourceUrl,
      site_slug: resolvedSite,
      context_signature: CONTEXT_SIGNATURE_DEFAULT,
    });
    atomicWriteManifest(campaignRoot, manifest);
    if (watch) emit(`BASELINE created ${resolvedCampaignId}`);
  }

  const deps: CampaignDeps = fileBasedDeps(campaignRoot);
  const outcome = await runCampaign({
    campaignRoot,
    deps: { ...deps, watch: watch ? emit : undefined },
    until: "reviewable",
    maxCandidates,
    maxNoProgressRounds,
  });
  console.log(`CAMPAIGN ${resolvedCampaignId} -> ${outcome.terminal}`);
  announceReview(campaignRoot, outcome);
  if (outcome.campaign.last_error) console.log(outcome.campaign.last_error);
  if (outcome.escalation) {
    console.log(JSON.stringify(outcome.escalation, null, 2));
  }
}

/** The runner wrote the package before it called the campaign REVIEWABLE; this says where. */
function announceReview(campaignRoot: string, outcome: RunnerOutcome): void {
  if (outcome.terminal === "REVIEWABLE")
    console.log(`REVIEW ${join(campaignRoot, "review-package.md")}`);
}

/** A campaign whose candidates are compiled, built and measured (Campaign 12). */
function optionalUsd(args: ReturnType<typeof parseCampaignArgs>, name: string): number | undefined {
  const raw = args.values[name];
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`--${name} must be a positive amount`);
  return value;
}

/** The campaign's one spend record. A resumed campaign goes on from what it already spent. */
function openCampaignLedger(
  root: string,
  campaignRoot: string,
  campaignId: string,
  config: SiteCampaignConfig,
  capUsd: number | undefined,
): SpendLedger {
  const specPath = config.creative?.domain_spec ?? "";
  const bytes = readFileSync(join(root, specPath));
  const clientId = String((parseYaml(bytes.toString("utf8")) as { client_id?: string }).client_id);
  const rootDir = join(campaignRoot, "spend");
  const resume = existsSync(economicsPath(rootDir));
  if (!resume && capUsd === undefined)
    throw new Error("a creative campaign buys provider calls; name its cap with --budget-usd");
  const ledger = SpendLedger.open({
    buildId: campaignId,
    clientId,
    mode: "campaign",
    buildIntent: "CREATIVE_CAMPAIGN",
    specPath,
    specDigest: createHash("sha256").update(bytes).digest("hex"),
    rootDir,
    capUsd,
    resume,
  });
  ledger.beginRun(resume);
  return ledger;
}

async function runCompilerCampaign(
  args: ReturnType<typeof parseCampaignArgs>,
  baseRoot: string,
  watch: ((event: string) => void) | undefined,
): Promise<void> {
  const root = process.cwd();
  const config = loadSiteCampaignConfig(root, requiredValue(args, "site-config"));
  const campaignId = args.values.campaign ?? `${config.site}-compiler`;
  const campaignRoot = campaignRootOf(baseRoot, config.site, campaignId);
  mkdirSync(campaignRoot, { recursive: true });
  if (!existsSync(join(campaignRoot, "campaign-manifest.json"))) {
    atomicWriteManifest(
      campaignRoot,
      buildCampaignManifest({
        campaign_id: campaignId,
        source_url: `compiler:${config.compile_request}`,
        site_slug: config.site,
        context_signature: config.context_signature,
      }),
    );
    watch?.(`BASELINE created ${campaignId}`);
  }
  const started = Date.now();
  // --learn-from: other campaigns' roots whose generic learnings order this run's mutations.
  const sources = (args.values["learn-from"] ?? "").split(",").filter(Boolean);
  const targetClient = (
    parseYaml(readFileSync(join(root, config.semantic_spec), "utf8")) as {
      body?: { client_id?: string };
    }
  ).body?.client_id;
  if (sources.length > 0 && !targetClient)
    throw new Error(`${config.semantic_spec} names no client_id; learnings cannot be checked`);
  const transfer =
    sources.length > 0
      ? transferableLearnings({
          sources: sources.map((source) => join(root, source)),
          targetClient: targetClient as string,
          identities: clientIdentities(root),
        })
      : { learnings: [], decisions: [] };
  if (sources.length > 0) {
    writeFileSync(
      join(campaignRoot, "learning-transfer.json"),
      `${JSON.stringify({ schema: "website-bot.learning-transfer/v1", sources, target_client: targetClient, decisions: transfer.decisions }, null, 2)}\n`,
    );
    watch?.(
      `TRANSFER ${transfer.learnings.length} of ${transfer.decisions.length} learnings from ${sources.join(", ")}`,
    );
  }
  const spend = config.creative
    ? openCampaignLedger(root, campaignRoot, campaignId, config, optionalUsd(args, "budget-usd"))
    : undefined;
  const creative =
    config.creative && spend
      ? creativeDirector({
          root,
          campaignRoot,
          campaignId,
          config: config.creative,
          compileRequest: config.compile_request,
          llm: ledgerBoundLLM(
            spend,
            (env, onDispatch) => createWebsiteFactoryLLM(spend.clientId, { env, onDispatch }),
            process.env,
            join(campaignRoot, "spend", "in-flight.json"),
          ),
          ledger: spend,
        })
      : undefined;
  const deps = compilerCampaignDeps({
    root,
    campaignRoot,
    config,
    pipeline: compilerPipeline({ root, config }),
    creative,
    forcedMutations: args.values.hypothesis?.split(",").filter(Boolean),
    externalLearnings: () => transfer.learnings,
    watch,
  });
  const outcome = await runCampaign({
    campaignRoot,
    deps: { ...deps, watch },
    until: "reviewable",
    // Every direction and every revision is one build, beside the measured repairs.
    maxCandidates:
      optionalInt(args, "max-candidates") ??
      (config.creative
        ? config.creative.directions + config.creative.revisions + MEASURED_REPAIRS
        : undefined),
    // Repairs that help nothing must leave room for the revisions, which come after them.
    maxNoProgressRounds:
      optionalInt(args, "max-no-progress") ?? (config.creative ? MEASURED_REPAIRS + 1 : undefined),
  });
  deps.settle();
  announceReview(campaignRoot, outcome);
  const summary = {
    campaign_id: campaignId,
    rules_version: CAMPAIGN_RULES_VERSION,
    terminal: outcome.terminal,
    champion: outcome.campaign.champion?.candidate_id ?? null,
    candidates: outcome.campaign.attempts.total_candidates,
    last_error: outcome.campaign.last_error,
    compiled: deps.compiled,
    reused: deps.reused,
    ...(spend ? { spent_usd: spend.spentUsd, budget_usd: spend.capUsd } : {}),
    wall_seconds: Math.round((Date.now() - started) / 1000),
  };
  writeFileSync(join(campaignRoot, "run-summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`CAMPAIGN ${campaignId} -> ${outcome.terminal}`);
  console.log(JSON.stringify(summary, null, 2));
}

function findSiteForCampaign(baseRoot: string, campaignId: string): string {
  if (!existsSync(baseRoot)) throw new Error(`no campaign root at ${baseRoot}`);
  for (const site of readdirSync(baseRoot)) {
    if (existsSync(join(baseRoot, site, campaignId, "campaign-manifest.json"))) return site;
  }
  throw new Error(`campaign ${campaignId} not found under ${baseRoot}`);
}

function fileBasedDeps(campaignRoot: string): CampaignDeps {
  const manifestPath = join(campaignRoot, "campaign-manifest.json");
  const campaignId = () => {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { campaign_id: string };
    return manifest.campaign_id;
  };
  const deps: CampaignDeps = {
    async evaluateCandidate(candidateId) {
      const path = join(campaignRoot, "candidates", candidateId, "quality-delta.json");
      if (!existsSync(path)) {
        throw new Error(`no quality-delta.json for candidate ${candidateId} at ${path}`);
      }
      const parsed = JSON.parse(readFileSync(path, "utf8")) as {
        campaign_id: string;
        candidate_id: string;
        rules_version?: string;
        results: QualityDimensionResult[];
      };
      assertCurrentRules(parsed, path);
      return buildQualityDeltaIndex({
        campaign_id: parsed.campaign_id,
        candidate_id: parsed.candidate_id,
        results: parsed.results,
      });
    },
    async retrieveLearnings(query) {
      const events = loadLearningEvents(campaignRoot);
      const result = retrieveRelevantLearnings(events, {
        layer: query.layer,
        dimension: query.fingerprint.primary_dimension,
        vertical: query.context.vertical,
        archetype: query.fingerprint.location.page_archetype,
        component: query.fingerprint.location.component,
        fingerprint: query.fingerprint,
        context: query.context,
      });
      return [
        ...result.confirmed.map((item) => item.event),
        ...result.anti_patterns.map((item) => item.event),
      ];
    },
    async proposeMutation({ campaign, failure }) {
      const plans = loadHypothesisPlans(campaignRoot);
      const candidates = plans
        .filter((plan) => plan.mutation.layer === failure.suspected_layer)
        .sort((a, b) => b.confidence_before - a.confidence_before);
      if (candidates.length === 0) {
        throw new NothingLeftToChangeError(
          `no hypothesis for layer ${failure.suspected_layer} in ${campaignRoot}/hypotheses; ` +
            "author a CandidateMutationPlan record and run again to try one",
        );
      }
      const plan = candidates[0];
      const nextNumber = campaign.attempts.total_candidates + 1;
      return buildCandidateMutationPlan({
        candidate_id: `C${nextNumber}`,
        parent_candidate_id: campaign.champion?.candidate_id ?? null,
        layer: plan.mutation.layer,
        target_paths: plan.mutation.target_paths,
        forbidden_paths: plan.mutation.forbidden_paths,
        unchanged_contract: plan.mutation.unchanged_contract,
        primary_dimension: plan.hypothesis.primary_dimension,
        guardrail_dimensions: plan.hypothesis.guardrail_dimensions,
        expected_causal_path: plan.expected_causal_path,
        expected_effects: plan.expected_effects as Record<string, string>,
        confidence_before: plan.confidence_before,
        inherited_artifacts: plan.inherited_artifacts,
        experimental_control: plan.experimental_control,
        mutation_signature: plan.mutation_signature,
      });
    },
    async buildIncrementally(plan) {
      const dir = join(campaignRoot, "candidates", plan.candidate_id);
      mkdirSync(join(dir, "artifacts"), { recursive: true });
      writeFileSync(join(dir, "mutation-plan.json"), `${JSON.stringify(plan, null, 2)}\n`, "utf8");
      const buildRef = {
        artifact_type: "CandidateBuild",
        artifact_id: `CandidateBuild:${plan.candidate_id}`,
        payload_digest: plan.integrity.payload_digest,
      } as const;
      return { buildRef };
    },
    async runCheapestAdequateTests(plan) {
      const path = join(campaignRoot, "candidates", plan.candidate_id, "quality-delta.json");
      if (!existsSync(path)) {
        const event = buildLearningEvent({
          learning_id: `LE-${plan.candidate_id}-probe`,
          campaign_id: campaignId(),
          candidate_id: plan.candidate_id,
          parent_candidate_id: plan.parent_candidate_id,
          context: {
            vertical: "unknown",
            page_archetype: "homepage",
            component: plan.mutation_signature.component,
            viewport: "mobile",
            quality_dimension: plan.hypothesis.primary_dimension,
          },
          hypothesis: `mutation ${plan.mutation_signature.operation_class} on ${plan.hypothesis.primary_dimension}`,
          mutation_ref: null,
          before: { quality_result: null },
          after: { quality_result: null },
          side_effects: {},
          outcome: "INCONCLUSIVE",
          scope_recommendation: "RUN_LOCAL",
        });
        appendLearningEvent(campaignRoot, event);
        return { viable: false };
      }
      const parsed = JSON.parse(readFileSync(path, "utf8")) as {
        results: QualityDimensionResult[];
      };
      const viable = parsed.results.some(
        (result) => result.status === "PASS" && result.verdict_vs_baseline === "IMPROVED",
      );
      return { viable };
    },
    // An authored record says a check passed; only its own measurements and screenshots can be
    // handed to a person. A campaign without them is not REVIEWABLE.
    async reviewPackage(candidateId) {
      return reviewPackageFromFiles(campaignRoot, await deps.evaluateCandidate(candidateId));
    },
  };
  return deps;
}

/** CandidateMutationPlan records authored under hypotheses/ (planning-time inputs). */
function loadHypothesisPlans(campaignRoot: string): CandidateMutationPlan[] {
  const dir = join(campaignRoot, "hypotheses");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")) as CandidateMutationPlan)
    .filter((plan) => plan?.schema === "website-bot.candidate-mutation-plan/v1");
}

await main().catch((error) => {
  console.error(`CAMPAIGN ERROR: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
