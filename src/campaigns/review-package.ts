// L9_META: layer=campaign, role=review_package, status=active, version=1.1.0
/**
 * What a REVIEWABLE campaign hands to a person (design contract §9), in the order a person needs it:
 * the failures a machine found, the questions only a person can answer with the screenshots, the
 * dimensions nobody measured, what changed against the starting version, the other open findings, and
 * last the contrast axe could not decide, one row per element and colour rather than one per page.
 * No campaign is REVIEWABLE without one (runner.ts).
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import type { AxeUndecidedNode } from "../validation/axe.js";
import { screenshotName } from "../validation/rendered-site.js";
import { isLeftToReviewer } from "./quality-delta-index.js";
import {
  assertCurrentRules,
  CAMPAIGN_RULES_VERSION,
  HUMAN_DECIDED_DIMENSIONS,
  isHumanDecidedDimension,
  REVIEW_DIMENSIONS,
} from "./quality-dimensions.js";
import {
  CAMPAIGN_OBSERVATION_SCHEMA,
  type CandidateObservation,
  findingsFor,
  type ObservedFinding,
} from "./site-quality-dimensions.js";
import type { QualityDeltaIndex, QualityDimension } from "./types.js";

export const REVIEW_PACKAGE_SCHEMA = "website-bot.campaign-review-package/v1" as const;
const PACKAGE_FILE = "review-package.json";

const QUESTIONS: Partial<Record<QualityDimension, string>> = {
  "conversion.trust_visibility":
    "Does each page show why a visitor should trust this business, early enough and without overstating it?",
};

export type ReviewFinding = Pick<
  ObservedFinding,
  "dimension" | "check" | "route" | "viewport" | "detail"
>;

/** One element and colour axe could not decide, with every page and screen it was seen on. */
export interface UndecidedContrast
  extends Pick<AxeUndecidedNode, "target" | "foreground" | "background" | "reason"> {
  places: Array<{ route: string; viewport: string }>;
}

export interface DimensionChange {
  dimension: QualityDimension;
  /** Findings on the starting version and on this one. */
  before: number;
  after: number;
}

export interface ReviewPackage {
  schema: typeof REVIEW_PACKAGE_SCHEMA;
  rules_version: string;
  campaign_id: string;
  candidate_id: string;
  /** Screenshots, relative to the campaign root. */
  screenshots: string[];
  /** What a machine measured as failing, on dimensions that do not stop a review. */
  failures: ReviewFinding[];
  questions: Array<{ dimension: QualityDimension; question: string; screenshots: string[] }>;
  /** Dimensions with no complete measurement, so nothing is known to be right about them. */
  unmeasured: Array<{ dimension: QualityDimension; detail: string }>;
  /** Null when this is the starting version itself. */
  against_start: {
    better: DimensionChange[];
    worse: DimensionChange[];
    new_undecided_contrast: UndecidedContrast[];
  } | null;
  /** What a machine measured as worth a look, not as failing. */
  open_findings: ReviewFinding[];
  undecided_contrast: UndecidedContrast[];
}

function groupUndecided(nodes: readonly AxeUndecidedNode[]): UndecidedContrast[] {
  const groups = new Map<string, UndecidedContrast>();
  for (const { target, foreground, background, reason, route, viewport } of nodes) {
    const key = JSON.stringify([target, foreground, background, reason]);
    const group = groups.get(key) ?? { target, foreground, background, reason, places: [] };
    group.places.push({ route, viewport });
    groups.set(key, group);
  }
  return [...groups.values()];
}

const finding = ({ dimension, check, route, viewport, detail }: ObservedFinding) => ({
  dimension,
  check,
  route,
  viewport,
  detail,
});

function againstStart(
  index: QualityDeltaIndex,
  observation: CandidateObservation,
  start: CandidateObservation,
): NonNullable<ReviewPackage["against_start"]> {
  const changes = (verdict: "IMPROVED" | "REGRESSED"): DimensionChange[] =>
    index.results
      .filter((result) => result.verdict_vs_baseline === verdict)
      .map(({ dimension }) => ({
        dimension,
        before: findingsFor(start, dimension).length,
        after: findingsFor(observation, dimension).length,
      }));
  const place = (node: AxeUndecidedNode) =>
    JSON.stringify([node.route, node.viewport, node.target]);
  const known = new Set(start.undecided_contrast.map(place));
  return {
    better: changes("IMPROVED"),
    worse: changes("REGRESSED"),
    new_undecided_contrast: groupUndecided(
      observation.undecided_contrast.filter((node) => !known.has(place(node))),
    ),
  };
}

export function buildReviewPackage(input: {
  index: QualityDeltaIndex;
  observation: CandidateObservation;
  /** The starting version's measurements; null when the starting version is under review. */
  start: CandidateObservation | null;
  screenshots: string[];
}): ReviewPackage {
  const { index, observation, start, screenshots } = input;
  assertCurrentRules(index, `candidate ${index.candidate_id}`);
  for (const measured of [observation, start])
    if (measured && measured.schema !== CAMPAIGN_OBSERVATION_SCHEMA)
      throw new Error(`candidate ${measured.candidate_id} was measured as ${measured.schema}`);
  if (screenshots.length === 0)
    throw new Error(`candidate ${index.candidate_id} has no screenshots for a person to judge`);
  // A person judges what is shown: one page or screen without its picture is judged unseen.
  const pictured = new Set(screenshots.map((path) => basename(path)));
  const missing = observation.expected.routes
    .flatMap((route) =>
      observation.expected.viewports.map((viewport) => screenshotName(route, viewport)),
    )
    .filter((name) => !pictured.has(name));
  if (missing.length > 0)
    throw new Error(`candidate ${index.candidate_id} has no screenshot ${missing.join(", ")}`);
  return {
    schema: REVIEW_PACKAGE_SCHEMA,
    rules_version: CAMPAIGN_RULES_VERSION,
    campaign_id: index.campaign_id,
    candidate_id: index.candidate_id,
    screenshots,
    failures: observation.findings.filter(({ severity }) => severity === "fail").map(finding),
    questions: HUMAN_DECIDED_DIMENSIONS.map((dimension) => ({
      dimension,
      question: QUESTIONS[dimension] ?? `Is ${dimension} good enough?`,
      screenshots,
    })),
    unmeasured: index.results
      .filter(
        (result) =>
          result.status === "INCONCLUSIVE" &&
          !isHumanDecidedDimension(result.dimension) &&
          !isLeftToReviewer(result),
      )
      .map(({ dimension }) => {
        const gaps = observation.gaps[dimension] ?? [];
        const [first] = gaps;
        return {
          dimension,
          detail: first
            ? `${first.source} ${first.check} on ${first.route} (${first.viewport}): ${first.detail}${gaps.length > 1 ? `, and ${gaps.length - 1} more` : ""}`
            : "no result",
        };
      }),
    against_start: start ? againstStart(index, observation, start) : null,
    open_findings: observation.findings.filter(({ severity }) => severity === "warn").map(finding),
    undecided_contrast: groupUndecided(observation.undecided_contrast),
  };
}

/**
 * The package of a candidate from its campaign's own files: candidates/<Cn>/observation.json and the
 * page screenshots of its evidence. Missing either is an error, so nothing is handed over half told.
 */
export function reviewPackageFromFiles(
  campaignRoot: string,
  index: QualityDeltaIndex,
  startId = "C0",
): ReviewPackage {
  const observationOf = (id: string): CandidateObservation => {
    const path = join(campaignRoot, "candidates", id, "observation.json");
    if (!existsSync(path)) throw new Error(`candidate ${id} has no measurements at ${path}`);
    return JSON.parse(readFileSync(path, "utf8")) as CandidateObservation;
  };
  const id = index.candidate_id;
  const shots = join(campaignRoot, "candidates", id, "evidence", "screenshots");
  return buildReviewPackage({
    index,
    observation: observationOf(id),
    start: id === startId ? null : observationOf(startId),
    screenshots: existsSync(shots)
      ? readdirSync(shots)
          .filter((name) => /-(desktop|mobile)\.png$/.test(name))
          .sort()
          .map((name) => `candidates/${id}/evidence/screenshots/${name}`)
      : [],
  });
}

export const reviewPackagePath = (campaignRoot: string): string => join(campaignRoot, PACKAGE_FILE);

/** Writes the page a person reads, then the JSON whose presence says the package is complete. */
export function writeReviewPackage(campaignRoot: string, review: ReviewPackage): void {
  mkdirSync(campaignRoot, { recursive: true });
  writeFileSync(join(campaignRoot, "review-package.md"), renderReviewPackage(review));
  const temporary = `${reviewPackagePath(campaignRoot)}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(review, null, 2)}\n`);
  renameSync(temporary, reviewPackagePath(campaignRoot));
}

const cell = (text: string): string => text.replace(/\s+/g, " ").replaceAll("|", "\\|").trim();

function table(head: string[], rows: string[][]): string[] {
  if (rows.length === 0) return ["None."];
  return [head, head.map(() => "---"), ...rows].map((row) => `| ${row.map(cell).join(" | ")} |`);
}

const findingRows = (findings: ReviewFinding[]): string[] =>
  table(
    ["Dimension", "Page", "Screen", "Finding"],
    findings.map((entry) => [
      entry.dimension,
      entry.route,
      entry.viewport,
      `${entry.check}: ${entry.detail}`,
    ]),
  );

/** "/, /contact (desktop); / (mobile)" */
function places(group: UndecidedContrast): string {
  const byViewport = new Map<string, string[]>();
  for (const { route, viewport } of group.places)
    byViewport.set(viewport, [...(byViewport.get(viewport) ?? []), route]);
  return [...byViewport]
    .map(([viewport, routes]) => `${routes.join(", ")} (${viewport})`)
    .join("; ");
}

const undecidedRows = (groups: UndecidedContrast[]): string[] =>
  table(
    ["Element", "Text colour", "Behind it", "Why undecided", "Where"],
    groups.map((group) => [
      `\`${group.target}\``,
      group.foreground ?? "unknown",
      group.background ?? "unknown",
      group.reason,
      places(group),
    ]),
  );

function changeLines(review: ReviewPackage): string[] {
  const { against_start: change } = review;
  if (!change) return ["This is the starting version; nothing was changed."];
  const list = (word: string, changes: DimensionChange[]): string =>
    changes.length === 0
      ? `- **${word}**: nothing`
      : `- **${word}**: ${changes.map((c) => `${c.dimension} (${c.before} finding(s) before, ${c.after} now)`).join("; ")}`;
  return [
    list("Better", change.better),
    list("Worse", change.worse),
    `- **New undecided contrast**: ${change.new_undecided_contrast.length === 0 ? "nothing" : `${change.new_undecided_contrast.length} element(s), below`}`,
    ...(change.new_undecided_contrast.length > 0
      ? ["", ...undecidedRows(change.new_undecided_contrast)]
      : []),
  ];
}

/** What the machine found, in one sentence that never says more than the lists below it. */
function verdictLine(review: ReviewPackage): string {
  const { failures, unmeasured } = review;
  if (failures.length === 0 && unmeasured.length === 0)
    return "Every required automatic check passed.";
  const stops = new Set(
    [...failures, ...unmeasured]
      .map(({ dimension }) => dimension)
      .filter((dimension) => REVIEW_DIMENSIONS.includes(dimension)),
  );
  const found = `Not everything passed: ${failures.length} failure(s) and ${unmeasured.length} dimension(s) not completely measured, listed below.`;
  return stops.size === 0
    ? `${found} None of them is on a check a review requires.`
    : `${found} A review requires ${[...stops].join(", ")}.`;
}

/** The package as a page a person reads; the JSON holds the same facts. */
export function renderReviewPackage(review: ReviewPackage): string {
  return `${[
    `# Review: ${review.campaign_id}, version ${review.candidate_id}`,
    "",
    verdictLine(review),
    "",
    `## Failures a machine found (${review.failures.length})`,
    "",
    ...findingRows(review.failures),
    "",
    "## Questions only you can answer",
    "",
    ...review.questions.map((entry) => `- **${entry.dimension}**: ${entry.question}`),
    "",
    ...review.screenshots.map((path) => `![${path}](${path})`),
    "",
    `## Not measured (${review.unmeasured.length})`,
    "",
    ...table(
      ["Dimension", "What is missing"],
      review.unmeasured.map((entry) => [entry.dimension, entry.detail]),
    ),
    "",
    "## What changed against the starting version",
    "",
    ...changeLines(review),
    "",
    `## Other open findings a machine measured (${review.open_findings.length})`,
    "",
    ...findingRows(review.open_findings),
    "",
    `## Contrast no machine could decide (${review.undecided_contrast.length} element(s))`,
    "",
    "The text stands over a gradient or another element. Look at each on the screenshots.",
    "",
    ...undecidedRows(review.undecided_contrast),
  ].join("\n")}\n`;
}
