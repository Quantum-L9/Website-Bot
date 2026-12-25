// L9_META: layer=campaign, role=design_learning, status=active, version=1.0.0
/**
 * What comparisons of whole designs taught a campaign (ADR-0028). Two sources, one record: the blind
 * judge's verdict on a creative direction, and a person choosing one candidate over another. Both
 * are kept as ordinary learning events and told to the next author as advice. Neither promotes,
 * skips or authorizes anything. The words describe one client's site, so they never leave that
 * client (learning-transfer.ts).
 */
import { buildLearningEvent } from "./learning-event.js";
import type { QualityDimension } from "./quality-dimensions.js";
import type { CampaignManifest, LearningEvent } from "./types.js";

export const CREATIVE_PREFIX = "creative-direction:";
const HUMAN_PREFIX = "human-preference:";
/** What a creative candidate aims at: a site that could belong to no other business. */
export const CREATIVE_DIMENSION: QualityDimension = "visual.brand_distinction";
const MAX_NOTES = 10;

export const isDesignLearning = (event: Pick<LearningEvent, "hypothesis">): boolean =>
  event.hypothesis.startsWith(CREATIVE_PREFIX) || event.hypothesis.startsWith(HUMAN_PREFIX);

/** A person's choice between two candidates of one campaign, with the reasons they gave. */
export function humanPreferenceEvent(input: {
  manifest: CampaignManifest;
  vertical: string;
  preferred: string;
  over: string;
  reasons: readonly string[];
}): LearningEvent {
  const { manifest, preferred, over } = input;
  const reasons = input.reasons.map((reason) => reason.trim()).filter(Boolean);
  for (const id of [preferred, over])
    if (!/^C\d+$/.test(id)) throw new Error(`${id} is not a candidate id`);
  if (preferred === over) throw new Error("a preference needs two different candidates");
  if (reasons.length === 0) throw new Error("a preference teaches nothing without a reason");
  return buildLearningEvent({
    learning_id: `LE-${manifest.campaign_id}-human-${preferred}-over-${over}`,
    campaign_id: manifest.campaign_id,
    candidate_id: preferred,
    parent_candidate_id: over,
    context: {
      vertical: input.vertical,
      page_archetype: "*",
      component: `${HUMAN_PREFIX}${preferred}`,
      viewport: "all",
      quality_dimension: CREATIVE_DIMENSION,
    },
    hypothesis: `${HUMAN_PREFIX}${preferred}>${over} on ${CREATIVE_DIMENSION}: ${reasons.join(" / ")}`,
    mutation_ref: null,
    before: { quality_result: null },
    after: { quality_result: null },
    side_effects: {},
    outcome: "CONFIRMED_FOR_CAMPAIGN",
    scope_recommendation: "SITE_CAMPAIGN",
    evidence_refs: [`candidates/${preferred}`, `candidates/${over}`],
  });
}

/** Design learnings as advice for the next author: a person's first, then the newest. */
export function designNotes(events: readonly LearningEvent[]): string[] {
  const human = (event: LearningEvent) => event.hypothesis.startsWith(HUMAN_PREFIX);
  return events
    .filter(isDesignLearning)
    .reverse()
    .sort((a, b) => Number(human(b)) - Number(human(a)))
    .slice(0, MAX_NOTES)
    .map((event) => {
      const said = event.hypothesis.replace(/^\S+ on \S+: /, "");
      if (human(event)) return `A person preferred this: ${said}`;
      if (event.outcome === "CONFIRMED_FOR_CAMPAIGN") return `Preferred blind: ${said}`;
      // Only a design that reached the reviewers was turned down by them.
      return `${said.includes(" Reviewers: ") ? "Not preferred blind" : "Refused before review"}: ${said}`;
    });
}
