// L9_META: layer=campaigns, role=learning_transfer, status=active, version=1.0.0
//
// Campaign 12 PR 4: production intelligence that carries across campaigns. A campaign may
// read what earlier campaigns learned, as a prior over which bounded catalog mutation to
// try first. It never promotes, skips or authorizes anything: every candidate is still
// compiled, built, measured and judged against its own baseline and champion.
//
// A learning crosses only when it is generic and carries no other client's identity:
// - its hypothesis names a catalog mutation ("presentation-mutation:<id> on <dimension>"),
//   never free-form text a model or person wrote;
// - its outcome was measured (CONFIRMED_FOR_CAMPAIGN or REJECTED);
// - its campaign ran under the current rules: an older verdict measured something else, so it is not
//   even an ordering hint (campaign-manifest.json names the rules; without one they are the first);
// - no string anywhere in it contains an identity literal of a client other than the
//   target (business name, domain, palette, client copy, as clientIdentities derives them).
// What a comparison of whole designs taught (design-learning.ts) is free-form text about one
// client's site, so it may inform later campaigns for that same client and no other.
// Anything else stays in its own campaign. No new store: the source is each campaign's
// existing campaign-learning.json.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadLearningEvents } from "./campaign-files.js";
import { loadCampaignManifest, manifestPathOf } from "./campaign-manifest.js";
import { isDesignLearning } from "./design-learning.js";
import { PRESENTATION_MUTATIONS } from "./presentation-mutations.js";
import { CAMPAIGN_RULES_VERSION, rulesVersionOf } from "./quality-dimensions.js";
import type { CampaignManifest, LearningEvent } from "./types.js";

export interface ClientIdentity {
  client: string;
  literals: readonly string[];
}

export interface TransferDecision {
  learning_id: string;
  source_campaign: string;
  transferred: boolean;
  reason: string;
}

const HYPOTHESIS = /^presentation-mutation:(\S+) on (\S+)$/;
const TRANSFERABLE_OUTCOMES: ReadonlySet<string> = new Set(["CONFIRMED_FOR_CAMPAIGN", "REJECTED"]);

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value.toLowerCase());
  else if (Array.isArray(value)) for (const item of value) strings(item, out);
  else if (value && typeof value === "object")
    for (const item of Object.values(value)) strings(item, out);
  return out;
}

/** Whether one learning may inform a campaign for `targetClient`, and why. */
export function transferDecision(
  event: LearningEvent,
  targetClient: string,
  identities: readonly ClientIdentity[],
  sourceClient?: string,
): TransferDecision {
  const base = { learning_id: event.learning_id, source_campaign: event.source.campaign_id };
  if (isDesignLearning(event) && TRANSFERABLE_OUTCOMES.has(event.outcome))
    return sourceClient === targetClient
      ? { ...base, transferred: true, reason: "design learning of the same client" }
      : { ...base, transferred: false, reason: "a design learning stays with its own client" };
  const match = HYPOTHESIS.exec(event.hypothesis);
  if (!match || !PRESENTATION_MUTATIONS.some((entry) => entry.id === match[1]))
    return { ...base, transferred: false, reason: "hypothesis is not a catalog mutation" };
  if (match[2] !== event.context.quality_dimension)
    return {
      ...base,
      transferred: false,
      reason: "hypothesis and context name different dimensions",
    };
  if (!TRANSFERABLE_OUTCOMES.has(event.outcome))
    return { ...base, transferred: false, reason: `outcome ${event.outcome} is not measured` };
  const text = strings(event);
  for (const identity of identities) {
    if (identity.client === targetClient) continue;
    const literal = identity.literals.find((l) => text.some((s) => s.includes(l)));
    if (literal)
      return {
        ...base,
        transferred: false,
        reason: `carries an identity literal of ${identity.client}`,
      };
  }
  return { ...base, transferred: true, reason: "generic catalog learning" };
}

/**
 * Learnings from other campaigns' roots that may inform a campaign for `targetClient`,
 * with every decision (transferred or not) so the run can record what it used.
 */
export function transferableLearnings(args: {
  sources: readonly string[];
  targetClient: string;
  identities: readonly ClientIdentity[];
}): { learnings: LearningEvent[]; decisions: TransferDecision[] } {
  const learnings: LearningEvent[] = [];
  const decisions: TransferDecision[] = [];
  for (const source of args.sources) {
    if (!existsSync(join(source, "campaign-learning.json")))
      throw new Error(`no campaign-learning.json in ${source}`);
    const manifest: Partial<CampaignManifest> = existsSync(manifestPathOf(source))
      ? loadCampaignManifest(source)
      : {};
    const rules = rulesVersionOf(manifest);
    for (const event of loadLearningEvents(source)) {
      const judged = transferDecision(
        event,
        args.targetClient,
        args.identities,
        manifest.site_slug,
      );
      const decision =
        rules === CAMPAIGN_RULES_VERSION
          ? judged
          : { ...judged, transferred: false, reason: `recorded under ${rules}` };
      decisions.push(decision);
      if (decision.transferred) learnings.push(event);
    }
  }
  return { learnings, decisions };
}
