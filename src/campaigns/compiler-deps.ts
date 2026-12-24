// L9_META: layer=campaign, role=compiler_campaign_deps, status=active, version=1.0.0
/**
 * Compiler-backed CampaignDeps (Campaign 12): the learning-plane runner
 * (src/campaigns/runner.ts) driving real candidates on the compiler path.
 *
 *   propose   one bounded presentation mutation (presentation-mutations.ts) of the champion's
 *             spec, chosen from the champion's measured findings and the campaign's learnings
 *   build     the candidate spec -> envelope (scripts/generate-presentation-envelope.ts) ->
 *             a copy of the site's compile request with only the presentation input repinned
 *             -> the pinned Semantic Compiler -> verifyRealizedTree -> astro build
 *   evaluate  rendered-layout probe + site-quality + the c11 evidence harness on the built
 *             dist, normalized by site-quality-dimensions.ts and compared with C0 and the
 *             champion
 *
 * Website-Bot never edits the realized tree: every candidate byte is the compiler's. Each
 * candidate's build is recorded under candidates/<Cn>/ with the digest of its inputs, so an
 * interrupted campaign resumes without recompiling a finished candidate. The proposals
 * ledger makes a repeated proposal after an interruption return the same candidate.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parse, stringify } from "yaml";
import { renderPresentationEnvelope } from "../../scripts/generate-presentation-envelope.js";
import { BuildError } from "../pipeline/BuildError.js";
import type { RunRequestTemplate } from "../realization/runCompileRequest.js";
import type { AcceptanceFinding } from "../stages/DesignIntelligenceStage.js";
import type { PageAcceptanceRow } from "../validation/page-acceptance.js";
import type { RenderedLayoutReport } from "../validation/rendered-layout/checks.js";
import type { SiteQualityReport } from "../validation/site-quality/checks.js";
import { appendLearningEvent, loadLearningEvents } from "./campaign-files.js";
import {
  type BuiltCandidate,
  type CreativeConfig,
  type CreativeDirector,
  type CreativeIdea,
  creativeConfigErrors,
  critiqueOf,
  verdictReasons,
} from "./creative-direction.js";
import { CREATIVE_DIMENSION, CREATIVE_PREFIX, designNotes } from "./design-learning.js";
import { buildLearningEvent } from "./learning-event.js";
import { retrieveRelevantLearnings } from "./learning-registry.js";
import { buildCandidateMutationPlan } from "./mutation-plan.js";
import {
  mutationById,
  mutationsFor,
  type PresentationMutation,
  type SpecObject,
} from "./presentation-mutations.js";
import { buildQualityDeltaIndex } from "./quality-delta-index.js";
import {
  CAMPAIGN_RULES_VERSION,
  HARD_GATE_DIMENSIONS,
  isHardGateDimension,
} from "./quality-dimensions.js";
import { type ReviewPackage, reviewPackageFromFiles } from "./review-package.js";
import { siteExpectations } from "./site-expectations.js";
import {
  type CandidateObservation,
  dimensionResultsFor,
  type EvidenceLike,
  type MotionLike,
  type ObservedFinding,
  observeCandidate as observe,
} from "./site-quality-dimensions.js";
import {
  type CampaignDeps,
  type CampaignManifest,
  type CandidateMutationPlan,
  type ContextSignature,
  type FailureFingerprint,
  type LearningEvent,
  NothingLeftToChangeError,
  type QualityDeltaIndex,
  type QualityDimension,
  type QualityDimensionResult,
} from "./types.js";

export const SITE_CAMPAIGN_CONFIG_SCHEMA = "website-bot.site-campaign-config/v1" as const;
export const BASELINE_CANDIDATE = "C0";
const PRESENTATION_REF_PREFIX = "website-bot.presentation-spec/";

/** config/campaigns/<site>.json: what a compiler-path campaign improves, and how it is judged. */
export interface SiteCampaignConfig {
  schema: typeof SITE_CAMPAIGN_CONFIG_SCHEMA;
  site: string;
  business_name: string;
  /** Repository-relative compile request the baseline realizes (its presentation is swapped). */
  compile_request: string;
  /** Repository-relative presentation spec the baseline starts from. */
  presentation_source: string;
  /** Repository-relative DomainSpec envelope the evidence harness expects. */
  semantic_spec: string;
  context_signature: ContextSignature;
  /** Competing creative directions, decided by blind preference (ADR-0028). */
  creative?: CreativeConfig;
}

export function loadSiteCampaignConfig(root: string, path: string): SiteCampaignConfig {
  const config = JSON.parse(readFileSync(resolve(root, path), "utf8")) as SiteCampaignConfig;
  const missing = (
    ["site", "business_name", "compile_request", "presentation_source", "semantic_spec"] as const
  ).filter((key) => typeof config[key] !== "string" || config[key] === "");
  if (config.schema !== SITE_CAMPAIGN_CONFIG_SCHEMA)
    throw new Error(`${path}: schema must be ${SITE_CAMPAIGN_CONFIG_SCHEMA}`);
  if (missing.length > 0) throw new Error(`${path}: missing ${missing.join(", ")}`);
  if (!config.context_signature) throw new Error(`${path}: missing context_signature`);
  const creative = config.creative ? creativeConfigErrors(config.creative) : [];
  if (creative.length > 0) throw new Error(`${path}: creative: ${creative.join("; ")}`);
  return config;
}

/* ----------------------------------------------------------------- pipeline seam */

export type CompileStep =
  | { status: "succeeded"; output_digest: string; receipt_digest: string; files: number }
  | { status: "refused"; detail: string };

export interface EvaluatedReports {
  layout: RenderedLayoutReport | null;
  siteQuality: SiteQualityReport | null;
  evidence: EvidenceLike | null;
  /** Campaign 14: the motion qualification probe. */
  motion?: MotionLike | null;
  /** The call to action, heading and copy checks (src/validation/page-acceptance.ts). */
  acceptance?: { rows: PageAcceptanceRow[]; errors: string[] } | null;
}

/**
 * The three heavy steps of a candidate, injectable so the deps are unit-testable without a
 * compiler or a browser. defaultPipeline (compiler-pipeline.ts) is the real implementation.
 */
export interface CandidatePipeline {
  /** Compile `requestPath` (repository-relative), writing the tree at its output_root. */
  compile(requestPath: string): Promise<CompileStep>;
  /** Install and `astro build` a realized tree; the dist directory, or an error. */
  build(realizedDir: string, workDir: string): Promise<{ dist: string } | { error: string }>;
  /** Run every evaluator on a built dist, against what the candidate's request requires. */
  evaluate(dist: string, evidenceDir: string, requestPath: string): Promise<EvaluatedReports>;
  /** Compiler identity bound into each candidate's input digest. */
  identity: string;
}

/* ----------------------------------------------------------------- files */

const sha256 = (bytes: Uint8Array | string): string =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

function writeAtomic(path: string, data: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.tmp-${process.pid}`;
  writeFileSync(temp, data);
  renameSync(temp, path);
}

const writeJson = (path: string, value: unknown): void =>
  writeAtomic(path, `${JSON.stringify(value, null, 2)}\n`);

const readJson = <T>(path: string): T | null =>
  existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : null;

export interface CandidateBuildReceipt {
  schema: "website-bot.campaign-candidate-build/v1";
  candidate_id: string;
  input_digest: string;
  spec_sha256: string;
  request_sha256: string;
  status: "built" | "compile-refused" | "build-failed" | "authoring-refused";
  output_digest: string | null;
  receipt_digest: string | null;
  files: number;
  dist: string | null;
  detail: string | null;
  /** The observation this build was measured with; null when it was not measured. */
  observation_sha256: string | null;
}

export interface Proposal {
  candidate_id: string;
  parent_candidate_id: string;
  mutation_id: string;
  primary_dimension: QualityDimension;
  changed: string[];
  failure: { check: string; route: string; viewport: string; selector: string } | null;
  settled: "PROMOTED" | "REJECTED" | null;
  /** The idea a creative candidate is authored from; absent on a catalog mutation. */
  idea?: CreativeIdea;
}

interface ProposalLedger {
  schema: "website-bot.campaign-proposals/v1";
  proposals: Proposal[];
}

/** Builds a creative campaign keeps for measured repairs; past them a critique goes first. */
export const MEASURED_REPAIRS = 2;

/** An authored spec the gates refused, as against a provider fault or a spent budget. */
function isAuthoringRefusal(error: unknown): boolean {
  return (
    error instanceof BuildError &&
    error.code === "DESIGN_REASONING_FAILED" &&
    error.context?.failure_class !== "provider_failure"
  );
}

/* ----------------------------------------------------------------- deps */

export interface CompilerDepsOptions {
  /** Repository root: compile requests and their paths are relative to it. */
  root: string;
  /** Campaign root; must be inside `root`. */
  campaignRoot: string;
  config: SiteCampaignConfig;
  pipeline: CandidatePipeline;
  /** Operator-named mutations, proposed first and in order (e.g. the rejection witness). */
  forcedMutations?: string[];
  /** Learnings from other campaigns, retrieved together with this campaign's own. */
  externalLearnings?: () => LearningEvent[];
  watch?: (event: string) => void;
  /** Supplies competing ideas and blind comparisons, for a config with a `creative` block. */
  creative?: CreativeDirector;
}

export interface CompilerDeps extends CampaignDeps {
  /** Records the outcome of every proposal the runner has decided. */
  settle(): void;
  /** Builds the baseline once and returns its observation. */
  baseline(): Promise<CandidateObservation>;
  /** What a person needs to review a candidate, from its own measurements and screenshots. */
  reviewPackage(candidateId: string): Promise<ReviewPackage>;
  /** Candidates whose build this process reused from an earlier run's receipt. */
  reused: string[];
  /** Candidates this process compiled. */
  compiled: string[];
}

export function compilerCampaignDeps(options: CompilerDepsOptions): CompilerDeps {
  const { root, config, pipeline } = options;
  const campaignRoot = resolve(options.campaignRoot);
  const relRoot = relative(root, campaignRoot);
  if (relRoot.startsWith("..") || isAbsolute(relRoot))
    throw new Error(`campaign root ${campaignRoot} must be inside the repository ${root}`);
  const forced = [...(options.forcedMutations ?? [])];
  const reused: string[] = [];
  const compiled: string[] = [];
  const candidateDir = (id: string) => join(campaignRoot, "candidates", id);
  const candidateRel = (id: string) => relative(root, candidateDir(id)).split("\\").join("/");
  const ledgerPath = join(campaignRoot, "proposals.json");
  const manifestPath = join(campaignRoot, "campaign-manifest.json");

  const observationPath = (id: string): string => join(candidateDir(id), "observation.json");
  const observationOf = (id: string): CandidateObservation | null =>
    readJson<CandidateObservation>(observationPath(id));
  const observationDigest = (id: string): string | null =>
    existsSync(observationPath(id)) ? sha256(readFileSync(observationPath(id))) : null;

  const loadManifest = (): CampaignManifest => {
    const manifest = readJson<CampaignManifest>(manifestPath);
    if (!manifest) throw new Error(`no campaign manifest at ${manifestPath}`);
    return manifest;
  };
  const loadLedger = (): ProposalLedger =>
    readJson<ProposalLedger>(ledgerPath) ?? {
      schema: "website-bot.campaign-proposals/v1",
      proposals: [],
    };
  const saveLedger = (ledger: ProposalLedger) => writeJson(ledgerPath, ledger);

  const specPath = (id: string) => join(candidateDir(id), "presentation.yaml");
  const specOf = (id: string): SpecObject => {
    const path = specPath(id);
    if (!existsSync(path)) throw new Error(`candidate ${id} has no presentation spec at ${path}`);
    return parse(readFileSync(path, "utf8")) as SpecObject;
  };

  const { creative } = options;
  const proposalOf = (id: string): Proposal | undefined =>
    loadLedger().proposals.find((proposal) => proposal.candidate_id === id);
  /** The authored candidate whose pictures `id` ships: itself, or the one it was changed from. */
  const authoredOrigin = (id: string): string | null => {
    const proposal = proposalOf(id);
    if (!proposal) return null;
    return proposal.idea ? id : authoredOrigin(proposal.parent_candidate_id);
  };
  /** The variant the site's compile request pins, so an authored spec takes its place. */
  const pinnedVariant = (): string => {
    const base = specOf(BASELINE_CANDIDATE);
    const [client, id] = [String(base.client_id), String(base.spec_id)];
    if (!id.startsWith(`${client}.`)) throw new Error(`spec_id ${id} is not <client_id>.<variant>`);
    return id.slice(client.length + 1);
  };

  const refusalPath = (id: string) => join(candidateDir(id), "authoring-refused.json");

  /**
   * Authors a creative candidate that has no spec yet. A spec the gates refuse is this candidate's
   * result, kept so it is not bought again; a fault or a spent budget stops the campaign instead.
   */
  const authorIfNeeded = async (id: string): Promise<string | null> => {
    const idea = proposalOf(id)?.idea;
    if (!idea || !creative || existsSync(specPath(id))) return null;
    const refused = readJson<{ detail: string }>(refusalPath(id));
    if (refused) return refused.detail;
    options.watch?.(
      `AUTHOR ${id} (${idea.directive.id}${idea.revises ? `, revising ${idea.revises}` : ""})`,
    );
    try {
      writeAtomic(specPath(id), await creative.author(id, idea, pinnedVariant()));
      return null;
    } catch (error) {
      if (!isAuthoringRefusal(error)) throw error;
      const detail = (error as Error).message;
      writeJson(refusalPath(id), { detail, errors: (error as BuildError).context?.errors ?? [] });
      return detail;
    }
  };

  /** Writes the candidate's envelope and compile request; returns the request path. */
  const writeRequest = async (id: string): Promise<{ requestRel: string; specBytes: Buffer }> => {
    const dir = candidateDir(id);
    const rel = candidateRel(id);
    const specBytes = readFileSync(specPath(id));
    const envelope = renderPresentationEnvelope({
      sourceBytes: specBytes,
      sourcePath: `${rel}/presentation.yaml`,
      schemaBytes: readFileSync(join(root, "schemas/presentation-spec.schema.json")),
    });
    writeAtomic(join(dir, "presentation.semantic-spec.yaml"), envelope);
    const base = parse(readFileSync(join(root, config.compile_request), "utf8")) as {
      semantic_inputs: Array<Record<string, unknown> & { ref: string }>;
    } & Record<string, unknown>;
    const pinned = base.semantic_inputs.filter((input) =>
      input.ref.startsWith(PRESENTATION_REF_PREFIX),
    );
    if (pinned.length !== 1)
      throw new Error(`${config.compile_request} must pin exactly one presentation input`);
    const spec = parse(specBytes.toString("utf8")) as { spec_id?: string };
    if (`${PRESENTATION_REF_PREFIX}${spec.spec_id}` !== pinned[0]?.ref)
      throw new Error(
        `candidate ${id} spec_id ${spec.spec_id} does not match the pinned ${pinned[0]?.ref}`,
      );
    let request = {
      ...base,
      semantic_inputs: base.semantic_inputs.map((input) =>
        input.ref === pinned[0]?.ref
          ? {
              ...input,
              path: `${rel}/presentation.semantic-spec.yaml`,
              revision: sha256(specBytes),
              digest: sha256(envelope),
            }
          : input,
      ),
      output_root: `${rel}/realized`,
    };
    const origin = authoredOrigin(id);
    if (origin && creative)
      request = creative.dress(
        request as unknown as RunRequestTemplate,
        id,
        origin,
        spec as Record<string, unknown>,
      ) as unknown as typeof request;
    const requestRel = `${rel}/compile-request.yaml`;
    writeAtomic(join(root, requestRel), stringify(request, { lineWidth: 0 }));
    return { requestRel, specBytes };
  };

  const receiptPath = (id: string): string => join(candidateDir(id), "build-receipt.json");

  /**
   * Compiles, builds and evaluates a candidate, unless an earlier run already did with exactly these
   * inputs: the receipt has to name their digest, and the observation beside it has to be the one
   * that build wrote.
   */
  const realizeNow = async (id: string): Promise<CandidateBuildReceipt> => {
    const dir = candidateDir(id);
    const refusal = await authorIfNeeded(id);
    if (refusal) {
      const none = {
        output_digest: null,
        receipt_digest: null,
        files: 0,
        dist: null,
        observation_sha256: null,
      };
      return {
        schema: "website-bot.campaign-candidate-build/v1",
        candidate_id: id,
        input_digest: sha256(refusal),
        spec_sha256: "",
        request_sha256: "",
        status: "authoring-refused",
        detail: refusal,
        ...none,
      };
    }
    const { requestRel, specBytes } = await writeRequest(id);
    const requestBytes = readFileSync(join(root, requestRel));
    const inputDigest = sha256(
      // The rules decide what is measured and how it is filed, so an observation taken under other
      // rules is not reused: the candidate is built and measured again.
      [sha256(specBytes), sha256(requestBytes), pipeline.identity, CAMPAIGN_RULES_VERSION].join(
        "\n",
      ),
    );
    const prior = readJson<CandidateBuildReceipt>(receiptPath(id));
    // Only deterministic outcomes are reused: a compile refusal, or a finished build with
    // its observation. A failed build may be transient (npm install needs the registry),
    // so it is built again.
    const reusable =
      prior?.status === "compile-refused" ||
      (prior?.status === "built" &&
        prior.observation_sha256 !== null &&
        prior.observation_sha256 === observationDigest(id));
    if (prior && prior.input_digest === inputDigest && reusable) {
      reused.push(id);
      options.watch?.(`REUSE ${id} (inputs ${inputDigest.slice(7, 19)} already built)`);
      return prior;
    }
    compiled.push(id);
    const receipt: CandidateBuildReceipt = {
      schema: "website-bot.campaign-candidate-build/v1",
      candidate_id: id,
      input_digest: inputDigest,
      spec_sha256: sha256(specBytes),
      request_sha256: sha256(requestBytes),
      status: "compile-refused",
      output_digest: null,
      receipt_digest: null,
      files: 0,
      dist: null,
      detail: null,
      observation_sha256: null,
    };
    const compile = await pipeline.compile(requestRel);
    if (compile.status !== "succeeded") {
      receipt.detail = compile.detail;
      writeJson(receiptPath(id), receipt);
      return receipt;
    }
    receipt.output_digest = compile.output_digest;
    receipt.receipt_digest = compile.receipt_digest;
    receipt.files = compile.files;
    const built = await pipeline.build(join(dir, "realized"), join(dir, "work"));
    if ("error" in built) {
      receipt.status = "build-failed";
      receipt.detail = built.error;
      writeJson(receiptPath(id), receipt);
      return receipt;
    }
    const reports = await pipeline.evaluate(built.dist, join(dir, "evidence"), requestRel);
    const observation = observe({
      candidate_id: id,
      expected: { routes: siteExpectations(root, requestRel).routes },
      ...reports,
    });
    writeJson(observationPath(id), observation);
    receipt.observation_sha256 = observationDigest(id);
    receipt.status = "built";
    receipt.dist = relative(root, built.dist).split("\\").join("/");
    writeJson(receiptPath(id), receipt);
    return receipt;
  };

  /**
   * Each candidate is checked against its input digest once per process, before anything it measured
   * is used; its inputs do not change after that.
   */
  const settled = new Map<string, Promise<CandidateBuildReceipt>>();
  const realize = (id: string): Promise<CandidateBuildReceipt> => {
    const known = settled.get(id);
    if (known) return known;
    const started = realizeNow(id).catch((error: unknown) => {
      settled.delete(id);
      throw error;
    });
    settled.set(id, started);
    return started;
  };

  let baselineObservation: CandidateObservation | null = null;
  const baseline = async (): Promise<CandidateObservation> => {
    if (baselineObservation) return baselineObservation;
    if (!existsSync(specPath(BASELINE_CANDIDATE)))
      writeAtomic(
        specPath(BASELINE_CANDIDATE),
        readFileSync(join(root, config.presentation_source)),
      );
    const receipt = await realize(BASELINE_CANDIDATE);
    const observation = observationOf(BASELINE_CANDIDATE);
    if (receipt.status !== "built" || !observation)
      throw new Error(
        `baseline ${BASELINE_CANDIDATE} did not build (${receipt.status}: ${receipt.detail ?? "no observation"})`,
      );
    baselineObservation = observation;
    return observation;
  };

  const championId = (): string => loadManifest().champion?.candidate_id ?? BASELINE_CANDIDATE;

  const learnings = (): LearningEvent[] => [
    ...loadLearningEvents(campaignRoot),
    ...(options.externalLearnings?.() ?? []),
  ];

  /**
   * Mutation ids a learning confirmed for a dimension; they are proposed first. A REJECTED
   * or CONTRADICTED learning is recorded but changes no proposal: a rejection for "no gain
   * over the champion" is champion-relative, not evidence against the mutation.
   */
  const confirmedMutations = (dimension: QualityDimension): Set<string> => {
    const confirmed = new Set<string>();
    for (const event of learnings()) {
      if (event.context.quality_dimension !== dimension) continue;
      const id = /^presentation-mutation:(\S+)/.exec(event.hypothesis)?.[1];
      if (id && event.outcome === "CONFIRMED_FOR_CAMPAIGN") confirmed.add(id);
    }
    return confirmed;
  };

  /** Untried catalog mutations that apply to the champion for one finding, best first. */
  const applicable = (
    champion: string,
    finding: ObservedFinding,
  ): Array<{ mutation: PresentationMutation; changed: string[]; spec: SpecObject }> => {
    const tried = new Set(
      loadLedger()
        .proposals.filter((proposal) => proposal.parent_candidate_id === champion)
        .map((proposal) => proposal.mutation_id),
    );
    const confirmed = confirmedMutations(finding.dimension);
    const spec = specOf(champion);
    return mutationsFor(finding.check)
      .filter((mutation) => !tried.has(mutation.id))
      .sort((a, b) => Number(confirmed.has(b.id)) - Number(confirmed.has(a.id)))
      .flatMap((mutation) => {
        const result = mutation.apply(spec);
        return result ? [{ mutation, changed: result.changed, spec: result.spec }] : [];
      });
  };

  const fingerprint = (finding: ObservedFinding): FailureFingerprint => ({
    primary_dimension: finding.dimension,
    dimensions: {},
    location: {
      page_archetype: finding.route,
      component: `${finding.check} ${finding.selector}`.trim(),
      viewport: finding.viewport,
    },
    structural_state: {},
    suspected_layer: finding.layer,
  });

  /** What failed on a measured candidate, as findings an author can answer. */
  const measuredFindings = (id: string): AcceptanceFinding[] => {
    const failing = new Set(
      (readJson<QualityDeltaIndex>(join(candidateDir(id), "quality-delta.json"))?.results ?? [])
        .filter((result) => result.status === "FAIL")
        .map((result) => result.dimension),
    );
    return (observationOf(id)?.findings ?? [])
      .filter((finding) => failing.has(finding.dimension))
      .slice(0, 16)
      .map((finding) => ({
        source: "auditor" as const,
        route: finding.route,
        finding:
          `${finding.viewport}: ${finding.check} ${finding.selector}: ${finding.detail}`.slice(
            0,
            400,
          ),
      }));
  };

  const builtCandidate = async (id: string): Promise<BuiltCandidate> => {
    const receipt = await realize(id);
    if (receipt.status !== "built" || !receipt.dist || !receipt.output_digest)
      throw new Error(`candidate ${id} is not built`);
    return { id, dist: receipt.dist, outputDigest: receipt.output_digest };
  };

  /**
   * The next idea to author, or null when there is none:
   *   1. a direction nobody has tried;
   *   2. a direction that failed a check, once its critique has not been answered yet and no
   *      authored version leads: a good idea is not lost to a repairable fault;
   *   3. the leading version, when it is sound but the benchmark does not let it through.
   */
  const nextIdea = async (champion: string): Promise<CreativeIdea | null> => {
    if (!creative || !config.creative) return null;
    const { proposals } = loadLedger();
    const authored = proposals.filter((proposal) => proposal.idea);
    const directives = await creative.directions(designNotes(learnings()));
    const untried = directives.find(
      (directive) =>
        !authored.some(({ idea }) => idea && !idea.revises && idea.directive.id === directive.id),
    );
    if (untried) return { directive: untried };
    const revised = authored.map(({ idea }) => idea?.revises).filter(Boolean);
    const answered = new Set(revised);
    if (revised.length >= config.creative.revisions) return null;
    const leads = authoredOrigin(champion);
    if (!leads) {
      const repairable = authored
        .filter(({ candidate_id: id }) => !answered.has(id) && existsSync(specPath(id)))
        .map((proposal) => {
          const id = proposal.candidate_id;
          const lost = creative.comparisonOf(id, proposal.parent_candidate_id);
          return {
            proposal,
            findings: [...measuredFindings(id), ...(lost ? critiqueOf(lost, true) : [])],
          };
        })
        .filter(({ findings }) => findings.length > 0)
        .sort((a, b) => a.findings.length - b.findings.length)[0];
      const idea = repairable?.proposal.idea;
      return repairable && idea
        ? {
            directive: idea.directive,
            revises: repairable.proposal.candidate_id,
            findings: repairable.findings,
          }
        : null;
    }
    const idea = proposalOf(leads)?.idea;
    if (!idea) return null;
    const index = await evaluateCandidate(champion);
    if (index.aggregate.hard_gate_failures.length > 0) return null;
    const verdict = await creative.qualify(await builtCandidate(champion));
    if (verdict.qualified) return null;
    const findings = [
      ...measuredFindings(champion),
      ...verdict.reports.flatMap((report) => critiqueOf(report)),
    ];
    return findings.length > 0
      ? { directive: idea.directive, revises: champion, findings: findings.slice(0, 20) }
      : null;
  };

  /** An idea as the runner's unit of work, so a creative round is an ordinary round. */
  let chosenIdea: CreativeIdea | null = null;
  const ideaFingerprint = (idea: CreativeIdea): FailureFingerprint => ({
    primary_dimension: CREATIVE_DIMENSION,
    dimensions: {},
    location: {
      page_archetype: "*",
      component: `${CREATIVE_PREFIX}${idea.directive.id}${idea.revises ? `~${idea.revises}` : ""}`,
      viewport: "all",
    },
    structural_state: {},
    suspected_layer: "PRESENTATION",
  });

  const selectFailure = async (index: QualityDeltaIndex): Promise<FailureFingerprint | null> => {
    if (!creative) return measuredFailure(index).failure;
    // Every design is held to the same accepted content. What is wrong with that content fails every
    // one of them, so no design is paid for until it is put right.
    const start = await evaluateCandidate("C0");
    const inherited = start.results.filter(
      (result) =>
        isHardGateDimension(result.dimension) &&
        result.status === "FAIL" &&
        (result.responsible_layer === "CONTENT" || result.dimension === "business.fact_accuracy"),
    );
    if (inherited.length > 0) {
      const failing = new Set(inherited.map((result) => result.dimension));
      const said = (observationOf("C0")?.findings ?? [])
        .filter((finding) => failing.has(finding.dimension))
        .slice(0, 5)
        .map((finding) => `${finding.route}: ${finding.detail}`);
      throw new Error(
        `the site's own content fails ${[...failing].join(", ")}, and so would every design: ${said.join("; ")}`,
      );
    }
    settle();
    const pending = loadLedger().proposals.find(
      (proposal, at) =>
        proposal.idea &&
        proposal.settled === null &&
        at >= loadManifest().attempts.total_candidates &&
        proposal.parent_candidate_id === index.candidate_id,
    );
    // Order: every direction, then what the checks found on the leader, then its critique.
    const { proposals } = loadLedger();
    const tried = proposals.filter((proposal) => proposal.idea && !proposal.idea.revises).length;
    const repairs = proposals.filter((proposal) => !proposal.idea).length;
    const measured = measuredFailure(index);
    // Tuning the starting version is left for when no idea is left to improve on it.
    const authoredLeads = authoredOrigin(index.candidate_id) !== null;
    if (
      !pending &&
      authoredLeads &&
      tried >= (config.creative?.directions ?? 0) &&
      repairs < MEASURED_REPAIRS &&
      measured.actionable
    )
      return measured.failure;
    chosenIdea = pending?.idea ?? (await nextIdea(index.candidate_id));
    return chosenIdea ? ideaFingerprint(chosenIdea) : measured.failure;
  };

  const measuredFailure = (
    index: QualityDeltaIndex,
  ): { failure: FailureFingerprint | null; actionable: boolean } => {
    const observation = observationOf(index.candidate_id);
    if (!observation) return { failure: null, actionable: false };
    const failing = new Set(
      index.results.filter((result) => result.status === "FAIL").map((result) => result.dimension),
    );
    const ordered = observation.findings
      .filter((finding) => failing.has(finding.dimension))
      .sort(
        (a, b) =>
          Number(isHardGateDimension(b.dimension)) - Number(isHardGateDimension(a.dimension)) ||
          Number(b.severity === "fail") - Number(a.severity === "fail"),
      );
    const actionable = ordered.find(
      (finding) => applicable(index.candidate_id, finding).length > 0,
    );
    const chosen = actionable ?? ordered[0];
    return {
      failure: chosen ? fingerprint(chosen) : null,
      actionable: actionable !== undefined,
    };
  };

  const targetResult = (
    candidateId: string,
    dimension: QualityDimension,
  ): QualityDimensionResult | undefined =>
    readJson<QualityDeltaIndex>(
      join(candidateDir(candidateId), "quality-delta.json"),
    )?.results.find((result) => result.dimension === dimension);

  /** What a proposal claimed and, for a design, what the reviewers said of it. */
  const hypothesisOf = (proposal: Proposal): string => {
    const { idea, mutation_id, primary_dimension, candidate_id, parent_candidate_id } = proposal;
    if (!idea) return `presentation-mutation:${mutation_id} on ${primary_dimension}`;
    const report = creative?.comparisonOf(candidate_id, parent_candidate_id) ?? null;
    const said = report ? verdictReasons(report) : [];
    const failed = measuredFindings(candidate_id).slice(0, 3);
    const because = said.length > 0 ? said : failed.map((finding) => finding.finding);
    return `${mutation_id} on ${primary_dimension}: ${idea.directive.statement}${because.length > 0 ? ` ${said.length > 0 ? "Reviewers" : "Checks"}: ${because.join(" / ")}` : ""}`;
  };

  const settle = (): void => {
    const manifest = readJson<CampaignManifest>(manifestPath);
    if (!manifest) return;
    const ledger = loadLedger();
    let changed = false;
    ledger.proposals.forEach((proposal, index) => {
      if (proposal.settled || index >= manifest.attempts.total_candidates) return;
      const promoted =
        manifest.champion?.candidate_id === proposal.candidate_id ||
        ledger.proposals.some((later) => later.parent_candidate_id === proposal.candidate_id);
      proposal.settled = promoted ? "PROMOTED" : "REJECTED";
      changed = true;
      const failure = proposal.failure;
      appendLearningEvent(
        campaignRoot,
        buildLearningEvent({
          learning_id: `LE-${manifest.campaign_id}-${proposal.candidate_id}`,
          campaign_id: manifest.campaign_id,
          candidate_id: proposal.candidate_id,
          parent_candidate_id: proposal.parent_candidate_id,
          context: {
            vertical: config.context_signature.vertical,
            page_archetype: failure?.route ?? "*",
            component: failure?.check ?? proposal.mutation_id,
            viewport: failure?.viewport ?? "all",
            quality_dimension: proposal.primary_dimension,
          },
          hypothesis: hypothesisOf(proposal),
          mutation_ref: null,
          // Measured, never inferred from the promotion decision: the parent's status on
          // the target dimension, and the candidate's verdict against the baseline.
          before: {
            quality_result:
              targetResult(proposal.parent_candidate_id, proposal.primary_dimension)?.status ??
              null,
          },
          after: {
            quality_result: (() => {
              const result = targetResult(proposal.candidate_id, proposal.primary_dimension);
              return result ? (result.verdict_vs_baseline ?? result.status) : null;
            })(),
          },
          side_effects: {},
          outcome: promoted ? "CONFIRMED_FOR_CAMPAIGN" : "REJECTED",
          scope_recommendation: "SITE_CAMPAIGN",
          evidence_refs: [`${candidateRel(proposal.candidate_id)}/observation.json`],
        }),
      );
    });
    if (changed) saveLedger(ledger);
  };

  const evaluateCandidate = async (candidateId: string): Promise<QualityDeltaIndex> => {
    const base = await baseline();
    const measured = async (id: string): Promise<CandidateObservation> => {
      if (id === BASELINE_CANDIDATE) return base;
      const receipt = await realize(id);
      const observation = observationOf(id);
      if (receipt.status !== "built" || !observation)
        throw new Error(
          `candidate ${id} did not build (${receipt.status}: ${receipt.detail ?? "no observation"})`,
        );
      return observation;
    };
    const current = await measured(candidateId);
    const champion = championId();
    const manifest = loadManifest();
    const results = dimensionResultsFor({
      campaign_id: manifest.campaign_id,
      current,
      baseline: base,
      champion: await measured(champion),
      evidence_refs: [`${candidateRel(candidateId)}/observation.json`],
    });
    const index = buildQualityDeltaIndex({
      campaign_id: manifest.campaign_id,
      candidate_id: candidateId,
      results,
    });
    writeJson(join(candidateDir(candidateId), "quality-delta.json"), index);
    return index;
  };

  const proposeMutation: CampaignDeps["proposeMutation"] = async ({ campaign, failure }) => {
    settle();
    const ledger = loadLedger();
    const parent = campaign.champion?.candidate_id ?? BASELINE_CANDIDATE;
    // Resume: an unsettled proposal on the same champion is the round that was interrupted.
    const pending = ledger.proposals.find(
      (proposal, index) =>
        proposal.settled === null &&
        index >= campaign.attempts.total_candidates &&
        proposal.parent_candidate_id === parent,
    );
    let proposal: Proposal;
    if (pending) {
      proposal = pending;
      options.watch?.(`RESUME proposal ${pending.candidate_id} (${pending.mutation_id})`);
    } else {
      const observation = observationOf(parent);
      const creativeRound = failure.location.component.startsWith(CREATIVE_PREFIX);
      if (creativeRound) return proposeIdea(ledger, parent);
      const finding =
        observation?.findings.find(
          (entry) =>
            entry.dimension === failure.primary_dimension &&
            `${entry.check} ${entry.selector}`.trim() === failure.location.component,
        ) ?? null;
      let choice: { mutation: PresentationMutation; changed: string[]; spec: SpecObject } | null =
        null;
      const forcedId = forced.shift();
      if (forcedId) {
        const mutation = mutationById(forcedId);
        const result = mutation.apply(specOf(parent));
        if (!result) throw new Error(`forced mutation ${forcedId} does not apply to ${parent}`);
        choice = { mutation, ...result };
      } else if (finding) {
        choice = applicable(parent, finding)[0] ?? null;
      }
      if (!choice)
        throw new NothingLeftToChangeError(
          `no presentation mutation applies to ${failure.primary_dimension} (${failure.location.component}); ` +
            `its responsible layer is ${failure.suspected_layer}, outside the presentation catalog`,
        );
      const id = `C${ledger.proposals.length + 1}`;
      writeAtomic(specPath(id), stringify(choice.spec, { lineWidth: 0 }));
      proposal = {
        candidate_id: id,
        parent_candidate_id: parent,
        mutation_id: choice.mutation.id,
        primary_dimension: choice.mutation.dimension,
        changed: choice.changed,
        failure: finding
          ? {
              check: finding.check,
              route: finding.route,
              viewport: finding.viewport,
              selector: finding.selector,
            }
          : null,
        settled: null,
      };
      ledger.proposals.push(proposal);
      saveLedger(ledger);
    }
    return planOf(proposal);
  };

  const proposeIdea = (ledger: ProposalLedger, parent: string): CandidateMutationPlan => {
    if (!chosenIdea) throw new Error("no creative idea was chosen for this round");
    const proposal: Proposal = {
      candidate_id: `C${ledger.proposals.length + 1}`,
      parent_candidate_id: parent,
      mutation_id: `${CREATIVE_PREFIX}${chosenIdea.directive.id}`,
      primary_dimension: CREATIVE_DIMENSION,
      changed: ["*"],
      failure: null,
      settled: null,
      idea: { ...chosenIdea, notes: designNotes(learnings()) },
    };
    // Recorded before anything is bought: an interrupted round resumes as the same candidate.
    ledger.proposals.push(proposal);
    saveLedger(ledger);
    return planOf(proposal);
  };

  const planOf = (proposal: Proposal): CandidateMutationPlan => {
    const primary = proposal.primary_dimension;
    const plan = buildCandidateMutationPlan({
      candidate_id: proposal.candidate_id,
      parent_candidate_id: proposal.parent_candidate_id,
      layer: "PRESENTATION",
      target_paths: proposal.changed.map((path) => `presentation.${path}`),
      forbidden_paths: ["content", "domain_spec", "templates", "realized"],
      unchanged_contract: ["semantic_spec", "compilation_profile", "content_package"],
      primary_dimension: primary,
      guardrail_dimensions: HARD_GATE_DIMENSIONS.filter((dimension) => dimension !== primary),
      expected_causal_path: ["presentation-spec", "compile", "build", "rendered-evaluation"],
      expected_effects: { [primary]: "IMPROVED" },
      confidence_before: 0.5,
      inherited_artifacts: {},
      experimental_control: { inherited_exact: [], changed: proposal.changed },
      mutation_signature: {
        layer: "PRESENTATION",
        archetype: proposal.failure?.route ?? "*",
        component: proposal.failure?.check ?? proposal.mutation_id,
        operation_class: proposal.mutation_id,
        dimensions: {
          target: [primary],
          guardrails: HARD_GATE_DIMENSIONS.filter((dimension) => dimension !== primary),
        },
        context: {
          vertical: config.context_signature.vertical,
          conversion_model: config.context_signature.conversion_model,
          mobile_priority: "high",
        },
      },
    });
    writeJson(join(candidateDir(proposal.candidate_id), "mutation-plan.json"), plan);
    return plan;
  };

  return {
    reused,
    compiled,
    settle,
    baseline,
    selectFailure,
    evaluateCandidate,
    ...(creative
      ? {
          aesthetics: {
            applies: (plan: CandidateMutationPlan) =>
              proposalOf(plan.candidate_id)?.idea !== undefined,
            async prefer(challengerId: string, against: string) {
              const { preference } = await creative.compare(
                await builtCandidate(challengerId),
                await builtCandidate(against),
              );
              return preference;
            },
            async qualify(bestId: string) {
              // Nothing was preferred over the starting version, so there is nothing to qualify.
              if (!authoredOrigin(bestId))
                return {
                  qualified: false,
                  reasons: ["no design was preferred blind over the starting version"],
                };
              const verdict = await creative.qualify(await builtCandidate(bestId));
              return { qualified: verdict.qualified, reasons: [...verdict.reasons] };
            },
          },
        }
      : {}),
    async reviewPackage(candidateId) {
      return reviewPackageFromFiles(
        campaignRoot,
        await evaluateCandidate(candidateId),
        BASELINE_CANDIDATE,
      );
    },
    async retrieveLearnings(query) {
      const result = retrieveRelevantLearnings(learnings(), {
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
    proposeMutation,
    async buildIncrementally(plan: CandidateMutationPlan) {
      const receipt = await realize(plan.candidate_id);
      if (receipt.status !== "built") return { buildRef: null };
      return {
        buildRef: {
          artifact_type: "CandidateBuild",
          artifact_id: `CandidateBuild:${plan.candidate_id}`,
          payload_digest: (receipt.output_digest ?? "").replace(/^sha256:/, ""),
        },
      };
    },
    async runCheapestAdequateTests(plan: CandidateMutationPlan) {
      const receipt = await realize(plan.candidate_id);
      // The registry was out of reach: that says nothing about the design, so it is not refused.
      if (receipt.status === "build-failed" && /^npm install/.test(receipt.detail ?? ""))
        throw new Error(`${plan.candidate_id} could not be built: ${receipt.detail}`);
      return { viable: receipt.status === "built" };
    },
  };
}
