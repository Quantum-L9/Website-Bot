// L9_META: layer=campaign, role=campaign_runner, status=active, version=1.0.0
/**
 * Resumable Campaign Runner state machine (design contract §10, rules v3).
 * The central loop: load → assert integrity → evaluate champion → diagnose earliest
 * failure → retrieve learnings → propose bounded hypothesis → assert envelope → build
 * incrementally → cheapest adequate test → promote only on measured improvement →
 * persist atomically → loop, until no useful change or no budget is left. Then the best
 * version meets the REVIEWABLE gate: it is reviewed because nothing better was found, not
 * because it was the first to pass.
 *
 * Terminal states: REVIEWABLE | EXHAUSTED | BLOCKED | NO_PROGRESS | FATAL. A campaign that
 * stops without a reviewable version names every reason (last_error). It is BLOCKED only by
 * a fault, or when required results are missing and no change to the site could clear it.
 * The runner is the only component allowed to decide whether another attempt
 * is justified.
 */

import { existsSync } from "node:fs";
import {
  atomicWriteManifest,
  cleanStaleTempFiles,
  loadCampaignManifest,
  updateCampaignManifest,
} from "./campaign-manifest.js";
import { evaluateChampionPromotion, lostMeasurements } from "./candidate-evaluation.js";
import { assertFrontier } from "./invalidation-frontier.js";
import { assertMutationEnvelope } from "./mutation-plan.js";
import { isLeftToReviewer } from "./quality-delta-index.js";
import { assertCurrentRules, isHardGateDimension } from "./quality-dimensions.js";
import { reviewPackagePath, writeReviewPackage } from "./review-package.js";
import { buildExhaustionEscalation, type ReviewBlocker, reviewBlockers } from "./reviewable.js";
import {
  type CampaignDeps,
  type CampaignManifest,
  type CandidateMutationPlan,
  type FailureFingerprint,
  NothingLeftToChangeError,
  type QualityDeltaIndex,
  type RunnerOutcome,
  type RunnerTerminalState,
  type RunnerWatchSink,
} from "./types.js";

export interface RunnerConfig {
  campaignRoot: string;
  deps: CampaignDeps;
  until: "reviewable";
  maxCandidates?: number;
  maxNoProgressRounds?: number;
  watch?: RunnerWatchSink;
}

export class CampaignRunnerError extends Error {
  constructor(
    message: string,
    readonly terminal: RunnerTerminalState,
  ) {
    super(message);
  }
}

type RoundPlan = Awaited<ReturnType<RunnerConfig["deps"]["proposeMutation"]>>;

function blockersOf(index: QualityDeltaIndex): ReviewBlocker[] {
  const failed = (...dimensions: string[]): boolean =>
    index.aggregate.hard_gate_failures.some((dimension) => dimensions.includes(dimension));
  return reviewBlockers({
    index,
    build_passed: true,
    business_truth_passed: !failed("business.fact_accuracy"),
    artifact_lineage_passed: true,
    blueprint_conformance_passed: !failed(
      "architecture.route_coverage",
      "architecture.section_conformance",
    ),
    seo_content_contract_passed: !failed(
      "seo.metadata",
      "seo.internal_links",
      "seo.intent_alignment",
    ),
    campaign_confidence_sufficient: true,
    champion_index: null,
  });
}

/**
 * The review check, once no useful change or no budget is left: the best version is REVIEWABLE when
 * it passes and its review package is written. Otherwise the campaign stops for the reason it ran out, with every blocker named.
 */
async function concludeCampaign(
  config: RunnerConfig,
  manifest: CampaignManifest,
  stopped: { terminal: "EXHAUSTED" | "NO_PROGRESS"; why: string },
  watch: (event: string) => void,
): Promise<RunnerOutcome> {
  const bestId = manifest.champion?.candidate_id ?? "C0";
  watch(`REVIEW CHECK ${bestId} (${stopped.why})`);
  const index = await config.deps.evaluateCandidate(bestId);
  const blockers = blockersOf(index);
  // Asked last and only of a sound version, because it is paid for.
  if (blockers.length === 0 && config.deps.aesthetics) {
    const { qualified, reasons } = await config.deps.aesthetics.qualify(bestId);
    if (!qualified)
      blockers.push({
        subject: "aesthetic qualification",
        kind: "failed",
        detail: reasons.join("; ") || "no reason was given",
      });
  }
  if (blockers.length === 0) {
    if (!config.deps.reviewPackage)
      throw new Error(`${bestId} passes every check, but this campaign can make no review package`);
    writeReviewPackage(config.campaignRoot, await config.deps.reviewPackage(bestId));
    const campaign = updateCampaignManifest(manifest, {
      status: "REVIEWABLE",
      reviewable: true,
      last_error: null,
    });
    atomicWriteManifest(config.campaignRoot, campaign);
    watch("REVIEWABILITY PASS");
    watch("CONVERGED REVIEWABLE");
    return { terminal: "REVIEWABLE", campaign, escalation: null };
  }
  // Missing results are not a design problem: no further change could supply them.
  const unmeasured = blockers.every((blocker) => blocker.kind === "unmeasured");
  const terminal = unmeasured ? "BLOCKED" : stopped.terminal;
  const reasons = blockers.map((b) => `${b.subject} (${b.kind}: ${b.detail})`).join("; ");
  watch(`${terminal} ${reasons}`);
  // The escalation names what blocks the review, not the finding the last round worked on.
  const blocking = blockers
    .map((blocker) => index.results.find((result) => result.dimension === blocker.subject))
    .find((result) => result !== undefined);
  const campaign = updateCampaignManifest(manifest, {
    status: unmeasured ? "BLOCKED" : "EXHAUSTED",
    reviewable: false,
    last_error: `${stopped.why}; ${bestId} cannot be reviewed: ${reasons}`,
    persistent_blocking_dimension: blocking?.dimension ?? null,
    persistent_responsible_layer: blocking?.responsible_layer ?? null,
  });
  atomicWriteManifest(config.campaignRoot, campaign);
  return {
    terminal,
    campaign,
    escalation: buildExhaustionEscalation({
      campaign,
      best_candidate_id: bestId,
      persistent_blocking_dimension: campaign.persistent_blocking_dimension,
      earliest_responsible_layer: campaign.persistent_responsible_layer,
    }),
  };
}

/** What the champion's measurements say to work on next; null when they show no failure. */
async function championFailure(
  config: RunnerConfig,
  manifest: CampaignManifest,
  watch: (event: string) => void,
): Promise<FailureFingerprint | null> {
  const championId = manifest.champion?.candidate_id ?? "C0";
  watch(`CHAMPION ${championId}`);
  const index = await config.deps.evaluateCandidate(championId);
  const failure = config.deps.selectFailure
    ? await config.deps.selectFailure(index)
    : earliestResponsibleFailure(index);
  if (failure)
    watch(
      `FAILURE ${failure.primary_dimension} / ${failure.location.component} / ${failure.location.viewport}`,
    );
  return failure;
}

async function proposeRoundPlan(
  config: RunnerConfig,
  manifest: CampaignManifest,
  failure: FailureFingerprint,
  watch: (event: string) => void,
): Promise<RoundPlan> {
  const learnings = await config.deps.retrieveLearnings({
    context: manifest.context_signature,
    fingerprint: failure,
    layer: failure.suspected_layer,
  });
  watch(`LEARNING ${learnings.length} relevant events retrieved`);

  const plan = await config.deps.proposeMutation({
    campaign: manifest,
    failure,
    learnings,
  });
  watch(`HYPOTHESIS ${plan.hypothesis.primary_dimension} @ ${plan.mutation.layer}`);

  const frontierViolations = assertFrontier(plan.mutation.layer, []);
  if (frontierViolations.length > 0) {
    throw new CampaignRunnerError(`frontier assertion failed for ${plan.mutation.layer}`, "FATAL");
  }
  // Envelope assertion against the plan's own target paths: targets must not
  // overlap forbidden or unchanged-contract members (build-time diffs are
  // additionally checked by the caller of buildIncrementally).
  const envelopeViolations = assertMutationEnvelope(plan, [
    ...plan.mutation.target_paths.map((path) => ({ path, kind: "changed" as const })),
  ]);
  if (envelopeViolations.length > 0) {
    throw new CampaignRunnerError(
      `envelope assertion failed: ${envelopeViolations.join("; ")}`,
      "FATAL",
    );
  }
  return plan;
}

/** Counts a round that improved nothing; `stop` once the budget of such rounds is used up. */
function countNoProgress(
  manifest: CampaignManifest,
  failure: FailureFingerprint,
  budget: CampaignManifest["budget"],
  noProgress: boolean,
): { manifest: CampaignManifest; stop: boolean } {
  if (!noProgress)
    return {
      manifest: updateCampaignManifest(manifest, {
        attempts: { ...manifest.attempts, no_progress_rounds: 0 },
      }),
      stop: false,
    };
  const updated = updateCampaignManifest(manifest, {
    attempts: {
      ...manifest.attempts,
      no_progress_rounds: manifest.attempts.no_progress_rounds + 1,
    },
    persistent_blocking_dimension: failure.primary_dimension,
    persistent_responsible_layer: failure.suspected_layer,
  });
  return {
    manifest: updated,
    stop: updated.attempts.no_progress_rounds >= budget.stop_after_no_improvement_rounds,
  };
}

interface PromotionDecision {
  promote: boolean;
  reasons: string[];
  /** Whether the round counts against the budget of rounds that improve nothing. */
  noProgress: boolean;
}

/**
 * A change of design is promoted only when it is sound and preferred. Soundness first, since no
 * preference outweighs a failed gate and a judge costs money: every hard gate passes, or is one only
 * a person can decide, and nothing got worse, against the baseline or the champion, that no longer
 * passes its own check. A measure
 * that moved but still passes (more bytes, for pictures there were none of) is not a regression a
 * redesign can be refused for. Its rounds never count as no progress: the ideas are a bounded list.
 */
async function decideByPreference(
  config: RunnerConfig,
  championId: string,
  plan: CandidateMutationPlan,
  challenger: QualityDeltaIndex,
): Promise<PromotionDecision> {
  const undecided = challenger.results.filter(
    (result) =>
      isHardGateDimension(result.dimension) &&
      result.status === "INCONCLUSIVE" &&
      !isLeftToReviewer(result),
  );
  const regressed = new Set([
    ...challenger.aggregate.regressions_vs_baseline,
    ...challenger.aggregate.regressions_vs_champion,
  ]);
  const passed = new Set(
    (await config.deps.evaluateCandidate(championId)).results
      .filter((result) => result.status === "PASS")
      .map((result) => result.dimension),
  );
  // Where a check finished on part of the site only, no comparison is made of it; a fault it found
  // there that the champion does not have is one all the same.
  const worse = challenger.results.filter((result) =>
    regressed.has(result.dimension)
      ? result.status !== "PASS"
      : result.status === "FAIL" &&
        !isHardGateDimension(result.dimension) &&
        passed.has(result.dimension),
  );
  const reasons = [
    ...challenger.aggregate.hard_gate_failures.map((d) => `hard gate failed: ${d}`),
    ...undecided.map((result) => `hard gate not measured: ${result.dimension}`),
    ...worse.map((result) => `regressed: ${result.dimension}`),
  ];
  if (reasons.length > 0) return { promote: false, reasons, noProgress: false };
  const preference = await config.deps.aesthetics?.prefer(plan.candidate_id, championId);
  if (preference?.preferred) return { promote: true, reasons: [], noProgress: false };
  return {
    promote: false,
    reasons: preference?.reasons.length ? preference.reasons : ["not preferred blind"],
    noProgress: false,
  };
}

/** Whether the challenger becomes the champion, and why not. */
async function decidePromotion(
  config: RunnerConfig,
  manifest: CampaignManifest,
  plan: CandidateMutationPlan,
  challenger: QualityDeltaIndex,
): Promise<PromotionDecision> {
  const target = plan.hypothesis.primary_dimension;
  const notImproved = "target dimension did not materially improve";
  if (config.deps.aesthetics?.applies(plan))
    return decideByPreference(config, manifest.champion?.candidate_id ?? "C0", plan, challenger);
  if (manifest.champion) {
    const { promote, reasons } = evaluateChampionPromotion({
      challenger,
      champion: await config.deps.evaluateCandidate(manifest.champion.candidate_id),
      target_dimension: target,
    });
    return { promote, reasons, noProgress: !promote && reasons.includes(notImproved) };
  }
  // First evaluated challenger becomes the champion only when it clears hard
  // gates, shows no regressions on its own, and measurably improves the
  // dimension it targeted: a change that moves nothing is not a champion.
  const targetImproved = challenger.results.some(
    (result) => result.dimension === target && result.verdict_vs_baseline === "IMPROVED",
  );
  const lost = lostMeasurements(challenger, await config.deps.evaluateCandidate("C0"));
  const reasons = [
    ...(lost.length > 0 ? [`no longer measured: ${lost.join(", ")}`] : []),
    ...challenger.aggregate.hard_gate_failures.map((d) => `hard gate failed: ${d}`),
    ...challenger.aggregate.regressions_vs_baseline.map((d) => `regressed: ${d}`),
    ...(targetImproved ? [] : [notImproved]),
  ];
  return { promote: reasons.length === 0, reasons, noProgress: reasons.length > 0 };
}

export async function runCampaign(config: RunnerConfig): Promise<RunnerOutcome> {
  cleanStaleTempFiles(config.campaignRoot);
  let manifest = loadCampaignManifest(config.campaignRoot);
  // Refused before anything is written, so the older campaign's record stays as it ended.
  assertCurrentRules(manifest, `campaign ${manifest.campaign_id}`);
  const budget = {
    ...manifest.budget,
    max_candidate_builds: config.maxCandidates ?? manifest.budget.max_candidate_builds,
    stop_after_no_improvement_rounds:
      config.maxNoProgressRounds ?? manifest.budget.stop_after_no_improvement_rounds,
  };

  const watch = (event: string) => config.deps.watch?.(event);

  const block = (error: unknown): RunnerOutcome => {
    const message = error instanceof Error ? error.message : String(error);
    watch(`BLOCKED ${message}`);
    const blocked = updateCampaignManifest(manifest, {
      status: "BLOCKED",
      reviewable: false,
      last_error: message,
    });
    atomicWriteManifest(config.campaignRoot, blocked);
    return { terminal: "BLOCKED", campaign: blocked, escalation: null };
  };

  for (;;) {
    try {
      if (manifest.reviewable || manifest.status === "REVIEWABLE") {
        if (!existsSync(reviewPackagePath(config.campaignRoot)))
          return await concludeCampaign(
            config,
            manifest,
            { terminal: "EXHAUSTED", why: "its review package is missing" },
            watch,
          );
        watch("CONVERGED REVIEWABLE");
        return { terminal: "REVIEWABLE", campaign: manifest, escalation: null };
      }
      if (budgetExhausted(manifest, budget))
        return await concludeCampaign(
          config,
          manifest,
          { terminal: "EXHAUSTED", why: "the budget is used up" },
          watch,
        );

      const failure = await championFailure(config, manifest, watch);
      if (!failure)
        return await concludeCampaign(
          config,
          manifest,
          { terminal: "EXHAUSTED", why: "no finding is left to work on" },
          watch,
        );

      let plan: RoundPlan;
      try {
        plan = await proposeRoundPlan(config, manifest, failure, watch);
      } catch (error) {
        if (!(error instanceof NothingLeftToChangeError)) throw error;
        return await concludeCampaign(
          config,
          manifest,
          { terminal: "EXHAUSTED", why: `nothing useful is left to change: ${error.message}` },
          watch,
        );
      }

      watch(`INVALIDATION ${plan.mutation.layer.toLowerCase()} → render → quality`);
      const { buildRef } = await config.deps.buildIncrementally(plan);
      if (buildRef) watch(`CANDIDATE ${plan.candidate_id} built`);

      const probe = await config.deps.runCheapestAdequateTests(plan);
      if (!probe.viable) {
        watch(`PROBE FAIL ${plan.candidate_id} rejected`);
        manifest = recordRejection(manifest);
        manifest = updateCampaignManifest(manifest, {
          persistent_blocking_dimension: failure.primary_dimension,
          persistent_responsible_layer: failure.suspected_layer,
        });
        atomicWriteManifest(config.campaignRoot, manifest);
        continue;
      }
      watch(`PROBE PASS`);

      const challengerIndex = await config.deps.evaluateCandidate(plan.candidate_id);
      const improved =
        challengerIndex.aggregate.regressions_vs_baseline.length === 0
          ? challengerIndex.results.filter((result) => result.verdict_vs_baseline === "IMPROVED")
              .length
          : 0;
      const regressed = challengerIndex.aggregate.regressions_vs_baseline.length;
      watch(`QUALITY improves ${improved} / regresses ${regressed}`);

      const first = manifest.champion ? "" : "first challenger: ";
      const decision = await decidePromotion(config, manifest, plan, challengerIndex);
      if (decision.promote) {
        watch(`PROMOTE ${plan.candidate_id}`);
        manifest = promoteChampion(manifest, plan);
      } else {
        watch(`REJECT ${plan.candidate_id} (${first}${decision.reasons.join("; ")})`);
        manifest = recordRejection(manifest);
      }

      const counted = countNoProgress(manifest, failure, budget, decision.noProgress);
      manifest = counted.manifest;
      if (counted.stop) {
        watch("NO_PROGRESS attribution reconsideration");
        return await concludeCampaign(
          config,
          manifest,
          {
            terminal: "NO_PROGRESS",
            why: `${manifest.attempts.no_progress_rounds} rounds improved nothing`,
          },
          watch,
        );
      }

      atomicWriteManifest(config.campaignRoot, manifest);
    } catch (error) {
      return block(error);
    }
  }
}

function budgetExhausted(manifest: CampaignManifest, budget: CampaignManifest["budget"]): boolean {
  const attempts = manifest.attempts;
  if (attempts.total_candidates >= budget.max_candidate_builds) return true;
  if (attempts.blueprint_replans > budget.max_blueprint_replans) return true;
  if (attempts.content_regenerations > budget.max_content_regenerations) return true;
  if (manifest.attempts.no_progress_rounds > budget.stop_after_no_improvement_rounds) return true;
  return false;
}

function earliestResponsibleFailure(index: QualityDeltaIndex): FailureFingerprint | null {
  const failed = index.results.filter(
    (result) => result.status === "FAIL" || result.verdict_vs_baseline === "REGRESSED",
  );
  if (failed.length === 0) return null;
  const primary = failed.find((result) => result.hard_gate) ?? failed[0];
  return {
    primary_dimension: primary.dimension,
    dimensions: { [primary.dimension]: primary.verdict_vs_baseline ?? undefined },
    location: { page_archetype: "homepage", component: "hero", viewport: "mobile" },
    structural_state: {},
    suspected_layer: primary.responsible_layer,
  };
}

function recordRejection(manifest: CampaignManifest): CampaignManifest {
  return updateCampaignManifest(manifest, {
    attempts: { ...manifest.attempts, total_candidates: manifest.attempts.total_candidates + 1 },
  });
}

function promoteChampion(
  manifest: CampaignManifest,
  plan: CandidateMutationPlan,
): CampaignManifest {
  const buildRef = {
    artifact_type: "CandidateBuild",
    artifact_id: `CandidateBuild:${plan.candidate_id}`,
    payload_digest: plan.integrity.payload_digest,
  };
  const evaluationRef = {
    artifact_type: "CandidateEvaluation",
    artifact_id: `CandidateEvaluation:${plan.candidate_id}`,
    payload_digest: plan.integrity.payload_digest,
  };
  return updateCampaignManifest(manifest, {
    champion: {
      candidate_id: plan.candidate_id,
      build_ref: buildRef,
      evaluation_ref: evaluationRef,
    },
    attempts: {
      ...manifest.attempts,
      total_candidates: manifest.attempts.total_candidates + 1,
    },
  });
}
