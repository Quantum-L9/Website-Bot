// L9_META: layer=campaign, role=review_package, status=active, version=1.0.0
/**
 * What a REVIEWABLE campaign hands to a person (design contract §9): the questions only a person
 * can answer, each with the screenshots; the contrast nodes axe could not decide, with place and
 * colours; and the findings that remain on dimensions that are not gates. The machine's gate has
 * passed by then; nothing here is reported as passed.
 */

import type { AxeUndecidedNode } from "../validation/axe.js";
import { CAMPAIGN_RULES_VERSION, HUMAN_DECIDED_DIMENSIONS } from "./quality-dimensions.js";
import type { CandidateObservation, ObservedFinding } from "./site-quality-dimensions.js";
import type { QualityDeltaIndex, QualityDimension } from "./types.js";

export const REVIEW_PACKAGE_SCHEMA = "website-bot.campaign-review-package/v1" as const;

const QUESTIONS: Partial<Record<QualityDimension, string>> = {
  "conversion.trust_visibility":
    "Does each page show why a visitor should trust this business, early enough and without overstating it?",
};

export interface ReviewPackage {
  schema: typeof REVIEW_PACKAGE_SCHEMA;
  rules_version: string;
  campaign_id: string;
  candidate_id: string;
  /** Screenshots, relative to the campaign root. */
  screenshots: string[];
  questions: Array<{ dimension: QualityDimension; question: string; screenshots: string[] }>;
  undecided_contrast: AxeUndecidedNode[];
  /** Findings that remain on dimensions that do not block review. */
  open_findings: Array<
    Pick<ObservedFinding, "dimension" | "check" | "route" | "viewport" | "detail">
  >;
}

export function buildReviewPackage(input: {
  index: QualityDeltaIndex;
  observation: CandidateObservation;
  screenshots: string[];
}): ReviewPackage {
  return {
    schema: REVIEW_PACKAGE_SCHEMA,
    rules_version: CAMPAIGN_RULES_VERSION,
    campaign_id: input.index.campaign_id,
    candidate_id: input.index.candidate_id,
    screenshots: input.screenshots,
    questions: HUMAN_DECIDED_DIMENSIONS.map((dimension) => ({
      dimension,
      question: QUESTIONS[dimension] ?? `Is ${dimension} good enough?`,
      screenshots: input.screenshots,
    })),
    undecided_contrast: input.observation.undecided_contrast,
    open_findings: input.observation.findings.map(
      ({ dimension, check, route, viewport, detail }) => ({
        dimension,
        check,
        route,
        viewport,
        detail,
      }),
    ),
  };
}

const cell = (text: string): string => text.replace(/\s+/g, " ").replaceAll("|", "\\|").trim();

/** The package as a page a person reads; the JSON holds the same facts. */
export function renderReviewPackage(review: ReviewPackage): string {
  const table = (head: string[], rows: string[][]): string[] =>
    rows.length === 0
      ? ["None."]
      : [head, head.map(() => "---"), ...rows].map((row) => `| ${row.map(cell).join(" | ")} |`);
  return `${[
    `# Review: ${review.campaign_id}, version ${review.candidate_id}`,
    "",
    "Every automatic gate passed. The points below were not decided by a machine.",
    "",
    "## Questions for you",
    "",
    ...review.questions.map((entry) => `- **${entry.dimension}**: ${entry.question}`),
    "",
    ...review.screenshots.map((path) => `![${path}](${path})`),
    "",
    `## Contrast a machine could not decide (${review.undecided_contrast.length})`,
    "",
    ...table(
      ["Page", "Screen", "Element", "Text colour", "Behind it", "Why undecided"],
      review.undecided_contrast.map((node) => [
        node.route,
        node.viewport,
        `\`${node.target}\``,
        node.foreground ?? "unknown",
        node.background ?? "unknown",
        node.reason,
      ]),
    ),
    "",
    `## Open findings that do not block (${review.open_findings.length})`,
    "",
    ...table(
      ["Dimension", "Page", "Screen", "Finding"],
      review.open_findings.map((finding) => [
        finding.dimension,
        finding.route,
        finding.viewport,
        `${finding.check}: ${finding.detail}`,
      ]),
    ),
  ].join("\n")}\n`;
}
