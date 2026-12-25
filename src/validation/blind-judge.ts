// L9_META: layer=validation, role=blind_judge, status=active, version=1.0.0
//
// Blind pairwise visual judge: a built candidate against a baseline (the
// client's current site URL, or a committed screenshot set), page by page and
// viewport by viewport. It reuses the existing judge machinery:
//
//   instruction   tests/golden/safehaven/visual-judge.md (blind A/B, 10 dims)
//   orientation   3 trials per pair: random, reversed, random (seeded per run)
//   evaluator     src/services/llm.ts strategize — the one sanctioned DeepSeek
//                 adapter (ADR-0020); no router, no fallback provider
//
// The judge never sees which image is the candidate; only the normalizer does.
// Aggregation: candidate win rate over decisive trials with a Wilson lower
// bound; PASS needs the bound > 0.5 and no candidate critical defect. What
// makes one is the rubric's: any single flag, or most looks at one page.
//
// Baseline pages: each candidate route is compared with the baseline page at
// the same path; when the baseline answers 404/410 for it (a redesign may add
// routes), with the baseline home page instead. The mapping is recorded.
// Pages are captured on `load` plus CAPTURE_SETTLE_MS, never on network idle.
//
// Outcomes: PASS, FAIL, BLOCKED, NOT_RUN, INCONCLUSIVE.
//   NOT_RUN  the evaluator credential (DEEPSEEK_API_KEY) is absent — nothing
//            is captured or sent, and nothing is approved.
//   BLOCKED  inputs, capture or the evaluator failed, or a verdict was
//            unparseable. Never a PASS.
//   INCONCLUSIVE  every usable trial was a tie: neither site preferred.
// Callers: scripts/quality/judge.ts (CLI, npm run quality:judge) and
// PreDeployBlindJudgeStage (before client-source-publish and vercel-deploy).

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { DomainSpec } from "../pipeline/BuildContext.js";
import {
  createWebsiteFactoryLLM,
  DEEPSEEK_DEFAULT_VISION_MODEL,
  TaskComplexity,
  TaskType,
} from "../services/llm.js";
import type { JudgeEnforcement } from "./judge-enforcement.js";
import {
  type ArtifactDigest,
  disagreements,
  excerpt,
  JUDGE_CRITIQUE_SCHEMA,
  type JudgeCritique,
  type JudgeFinding,
  type JudgeVerdict,
  type TrialVerdict,
  toFinding,
} from "./judge-report.js";
import { StaticDistServer } from "./rendered-site.js";

export const JUDGE_REPORT_SCHEMA = "website-bot.blind-judge-report/v1";
export const EXIT_CODES = { PASS: 0, FAIL: 1, BLOCKED: 2, NOT_RUN: 2, INCONCLUSIVE: 2 } as const;
/** Settle delay after `load` before a screenshot (live sites never reach network idle). */
export const CAPTURE_SETTLE_MS = 1_500;

/** A capture that reached the server and got a non-2xx answer. */
export class CaptureHttpError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
  ) {
    super(`${url} returned HTTP ${status}`);
    this.name = "CaptureHttpError";
  }
}
export const JUDGE_CREDENTIALS = ["DEEPSEEK_API_KEY"];
/** The blind judge instruction shared with the golden visual trials. */
export const JUDGE_INSTRUCTION = resolve(
  import.meta.dirname,
  "..",
  "..",
  "tests",
  "golden",
  "safehaven",
  "visual-judge.md",
);

/**
 * Appended to every trial's user prompt: the judge is asked for located,
 * evidenced findings on either image (ADR-0021, D8). It never names which
 * image is the candidate. Bump the version when the wording changes.
 */
export const FINDINGS_PROMPT_VERSION = "blind-judge-findings/v1";
export const FINDINGS_ADDENDUM = [
  'In the same JSON object also return "findings": one entry for every problem you saw on either image, and "passes": what you checked and found acceptable.',
  'Each finding: {"image":"A"|"B","dimension":"<one of the ten dimensions or a critical defect flag>","section":"page section, e.g. hero, services, footer","region":"where on the screenshot, e.g. top-left, below the fold","quoted_text":"exact visible text the finding is about, if any","observed":"what you can see","why":"why that is worse on this dimension","severity":"critical"|"major"|"minor","confidence":0.0-1.0,"direction":"content"|"template_or_styling"|"spec"|"gate_rule"}.',
  'Each pass: {"image":"A"|"B","dimension":"...","observed":"..."}. Use "direction":"gate_rule" when the criterion itself looks wrong for this page. Report only what is visible.',
].join("\n");

/** The findings request for one rubric: the shared wording, naming that rubric's own dimensions. */
const findingsAddendum = (rubric: JudgeRubric): string =>
  rubric.dimensions === DIMENSIONS
    ? FINDINGS_ADDENDUM
    : FINDINGS_ADDENDUM.replace("one of the ten dimensions", "one of the scored dimensions");

export const VIEWPORTS = {
  desktop_1440: { width: 1440, height: 900 },
  iphone_14: { width: 390, height: 844 },
} as const;
export type ViewportName = keyof typeof VIEWPORTS;

export const DIMENSIONS = [
  "visual_hierarchy",
  "brand_coherence",
  "conversion_clarity",
  "trust_and_credibility",
  "authentic_imagery",
  "content_readability",
  "information_density",
  "spacing_and_rhythm",
  "mobile_usability",
  "professional_polish",
] as const;

/** One way of showing a page to the judge. */
export type JudgeView = "first_screen" | "next_screens" | "last_screen" | "whole_page";

/**
 * What a run is judged by. The blind rules, orientations, aggregation and decision are the same for
 * every rubric; only the instruction, the scored dimensions and the views differ.
 */
export interface JudgeRubric {
  readonly id: string;
  readonly instruction: string;
  /** Where the instruction is kept, as reports name it. */
  readonly ref: string;
  readonly dimensions: readonly string[];
  /** In the order the images are sent, for A and then for B. */
  readonly views: readonly JudgeView[];
  readonly expectedOutputTokens?: number;
  /**
   * A critical defect blocks when most of the trials of one page and viewport flag one (operator
   * decision 2026-12-25, ADR-0028). Absent: any single flag blocks (ADR-0021).
   */
  readonly defectsNeedMajority?: true;
}

/** Candidate against the client's own current site (ADR-0021). */
export const BASELINE_RUBRIC: JudgeRubric = {
  id: "blind-pairwise-quality/v1",
  instruction: JUDGE_INSTRUCTION,
  ref: "tests/golden/safehaven/visual-judge.md",
  dimensions: DIMENSIONS,
  views: ["whole_page"],
};

/**
 * Which of two sites is better designed for its own audience (ADR-0028). A provider scales every
 * image to a bounded number of tokens, so a whole page alone is a thumbnail in which type cannot be
 * judged; the first screens and the last are therefore shown at their own size too.
 */
export const AESTHETIC_RUBRIC: JudgeRubric = {
  id: "blind-pairwise-aesthetic/v2",
  instruction: resolve(import.meta.dirname, "..", "..", "config", "aesthetic", "judge.md"),
  ref: "config/aesthetic/judge.md",
  dimensions: [...DIMENSIONS, "typography", "composition", "art_direction", "distinctiveness"],
  views: ["first_screen", "next_screens", "last_screen", "whole_page"],
  expectedOutputTokens: 4_000,
  defectsNeedMajority: true,
};

/** Who a judged site is for. Told for both images alike, so it never says which is the candidate. */
export interface JudgeSubject {
  readonly business: string;
  readonly audience?: string;
}

/** The judged business as its own spec describes it: a trade and an audience, never a name. */
export function judgeSubjectOf(
  spec: Pick<DomainSpec, "vertical" | "value_proposition">,
): JudgeSubject {
  const audience = (spec.value_proposition?.target_customer ?? []).slice(0, 3).join("; ");
  return {
    business: spec.vertical.replace(/[-_]+/g, " "),
    ...(audience ? { audience } : {}),
  };
}

export interface JudgeInvocation {
  candidate: { dist?: string; url?: string };
  /** One of: a site at a URL, a built site, or kept screenshots. */
  baseline: { url?: string; dist?: string; screenshots?: string };
  pages: string[];
  viewports: ViewportName[];
  trials: number;
  runId: string;
  clientId: string;
  reportPath: string;
  /** Absent: BASELINE_RUBRIC. */
  rubric?: JudgeRubric;
  /** Who each site is for; asked for only by a rubric that weighs the audience. */
  subjects?: { candidate: JudgeSubject; baseline: JudgeSubject };
}

export interface JudgeDeps {
  env: NodeJS.ProcessEnv;
  /** Screenshot `url` at `viewport` into `file`. */
  capture(url: string, viewport: ViewportName, file: string): Promise<void>;
  loadJudge(clientId: string): Promise<{
    /**
     * `images` are the views of A, then the same views of B. `trial` names the trial within its run
     * ("<route>::<viewport>#<n>"), so a caller that keeps replies never serves one trial's reply to
     * another.
     */
    judge(
      instruction: string,
      userPrompt: string,
      images: string[],
      trial?: string,
      expectedOutputTokens?: number,
    ): Promise<string>;
  }>;
}

/** A finding or pass the judge reported about the candidate image. */
export interface CandidateNote {
  dimension: string;
  section?: string;
  region?: string;
  quoted_text?: string;
  observed?: string;
  why?: string;
  severity?: string;
  confidence?: number;
  direction?: string;
}

export interface Trial {
  pair: string;
  trial: number;
  candidate_side: "A" | "B";
  raw_preference: string | null;
  candidate_preference: "CANDIDATE" | "BASELINE" | "TIE" | "INVALID";
  candidate_delta: Record<string, number>;
  candidate_critical_defects: string[];
  /** The judge's stated confidence (0..1), when it gave one. */
  confidence?: number | null;
  short_reason?: string;
  /** Findings and passes the judge reported for the candidate image. */
  candidate_findings?: CandidateNote[];
  candidate_passes?: CandidateNote[];
  /** Bounded excerpt of the reply, kept when it gave no usable verdict. */
  received_excerpt?: string | null;
  error?: string;
}

/** One trial whose evaluator call failed: no verdict exists for it. */
export interface FailedTrial {
  pair: string;
  trial: number;
  error: string;
}

/** The screenshots a pair was judged on, with their digests. */
export interface PairCapture {
  pair: string;
  page: string;
  viewport: ViewportName;
  candidate: { path: string; sha256: string | null };
  baseline: {
    path: string;
    source: string;
    sha256: string | null;
    /** The baseline route judged: the same path, or "/" when that path does not exist there. */
    route: string;
    /** Why the baseline route differs from the candidate route, when it does. */
    mapped?: string;
  };
}

export interface JudgeReport {
  schema: typeof JUDGE_REPORT_SCHEMA;
  run_id: string;
  /** INCONCLUSIVE: every usable trial was a tie, so the judge preferred neither site. */
  status: "PASS" | "FAIL" | "BLOCKED" | "NOT_RUN" | "INCONCLUSIVE";
  reasons: string[];
  candidate: string;
  baseline: string;
  pairs: number;
  trials: Trial[];
  aggregate: {
    decisive: number;
    candidate_wins: number;
    win_rate: number | null;
    wilson_lower_bound: number | null;
    mean_delta: Record<string, number>;
  };
  instruction_sha256: string | null;
  prompt_version?: string;
  /** The rubric's id; absent in a report written before there was more than one. */
  rubric?: string;
  captures?: PairCapture[];
  failed_trials?: FailedTrial[];
  errors: string[];
}

export function pageFileName(page: string): string {
  return page === "/" ? "_index" : page.replaceAll("/", "_");
}

/** Deterministic xorshift PRNG seeded from a string (same as the golden trials). */
export function makeRng(seed: string): () => number {
  let h = 2166136261 >>> 0;
  for (const char of seed) {
    h ^= char.codePointAt(0) ?? 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return () => {
    h ^= h << 13;
    h >>>= 0;
    h ^= h >> 17;
    h ^= h << 5;
    h >>>= 0;
    return h / 4294967296;
  };
}

/** Candidate side per trial: random, the reverse, then random again. */
export function orientations(seed: string, trials: number): Array<"A" | "B"> {
  const rng = makeRng(seed);
  const sides: Array<"A" | "B"> = [];
  for (let index = 0; index < trials; index += 1) {
    const previous = sides[index - 1];
    if (index % 3 === 1 && previous) sides.push(previous === "A" ? "B" : "A");
    else sides.push(rng() < 0.5 ? "A" : "B");
  }
  return sides;
}

/** Wilson score lower bound (95%) for `wins` out of `n`. */
export function wilsonLowerBound(wins: number, n: number, z = 1.96): number {
  if (n === 0) return 0;
  const p = wins / n;
  const denominator = 1 + (z * z) / n;
  const centre = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return (centre - margin) / denominator;
}

/** The judge's JSON object, with one optional surrounding code fence removed. */
function parseVerdict(raw: string): Record<string, unknown> | undefined {
  let text = raw.trim();
  if (text.startsWith("```")) {
    const newline = text.indexOf("\n");
    text = newline === -1 ? "" : text.slice(newline + 1);
    if (text.trimEnd().endsWith("```")) text = text.trimEnd().slice(0, -3);
  }
  try {
    const value = JSON.parse(text.trim()) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Dimension scores turned candidate-relative (the judge scores B relative to A). */
function candidateDelta(
  dims: Record<string, unknown>,
  candidateSide: "A" | "B",
  dimensions: readonly string[],
): Record<string, number> {
  const delta: Record<string, number> = {};
  const sign = candidateSide === "B" ? 1 : -1;
  for (const dimension of dimensions) {
    // Only a number is a score: null or "" would read as 0, a tie nobody gave.
    const value = dims[dimension];
    if (typeof value === "number" && value >= -2 && value <= 2) delta[dimension] = sign * value;
  }
  return delta;
}

function candidatePreference(
  preference: unknown,
  candidateSide: "A" | "B",
): Trial["candidate_preference"] {
  if (preference === "TIE") return "TIE";
  if (preference === candidateSide) return "CANDIDATE";
  if (preference === "A" || preference === "B") return "BASELINE";
  return "INVALID";
}

/** Normalize one blind verdict back to candidate-vs-baseline orientation. */
export function normalizeTrial(
  raw: string,
  candidateSide: "A" | "B",
  dimensions: readonly string[] = DIMENSIONS,
): Omit<Trial, "pair" | "trial"> {
  const parsed = parseVerdict(raw);
  if (!parsed)
    return {
      candidate_side: candidateSide,
      raw_preference: null,
      candidate_preference: "INVALID",
      candidate_delta: {},
      candidate_critical_defects: [],
      received_excerpt: excerpt(raw),
      error: "unparseable judge output",
    };
  const preference = parsed.preference;
  const delta = candidateDelta(
    (parsed.dimensions ?? {}) as Record<string, unknown>,
    candidateSide,
    dimensions,
  );
  // A list that is not there says nothing about defects, and must not read as "none".
  const complete =
    Object.keys(delta).length === dimensions.length &&
    Array.isArray(parsed.critical_defects_a) &&
    Array.isArray(parsed.critical_defects_b);
  const normalized = complete ? candidatePreference(preference, candidateSide) : "INVALID";
  const defects = parsed[candidateSide === "A" ? "critical_defects_a" : "critical_defects_b"];
  return {
    candidate_side: candidateSide,
    raw_preference: typeof preference === "string" ? preference : null,
    candidate_preference: normalized,
    candidate_delta: delta,
    candidate_critical_defects: Array.isArray(defects)
      ? defects.filter((item): item is string => typeof item === "string" && item !== "NONE")
      : [],
    confidence: unitInterval(parsed.confidence),
    ...(typeof parsed.short_reason === "string" && parsed.short_reason.trim()
      ? { short_reason: parsed.short_reason.trim() }
      : {}),
    candidate_findings: candidateNotes(parsed.findings, candidateSide),
    candidate_passes: candidateNotes(parsed.passes, candidateSide),
    ...(normalized === "INVALID"
      ? {
          error: "judge output missing preference, a dimension or a defect list",
          received_excerpt: excerpt(raw),
        }
      : {}),
  };
}

/** "IMAGE A", "the site B": a side named in full. The letter is a capital; "page a visitor" is not. */
const NAMED_SIDE =
  /\b(?:[Tt]he )?(?:IMAGE|[Ii]mage|SITE|[Ss]ite|[Ww]ebsite|PAGE|[Pp]age|[Dd]esign|[Oo]ption|[Vv]ersion) ([AB])\b/g;
/** A side named any other way: a bare letter, or by its place among the pictures. */
const LOOSE_SIDE =
  /\bB\b|[a-z,;(] A\b|\bA(?=\s*[:,;.)]|'s|\s*$| (?:and|or|vs|over|than|has|is|was|does|wins|uses|shows|feels|looks|reads|offers|presents|gives|keeps|lacks|needs|relies|leads|pairs|puts|sets|makes)\b)|\b(?:first|second|left|right|former|latter)(?:-hand)? (?:image|site|website|page|design|option|version|one)\b/;

/**
 * The judge's words so that they mean the same in every trial. The two sites change sides from trial
 * to trial, so "IMAGE A" is the candidate in one reason and the other site in the next. Words that
 * name a side any other way are left out: they would say the opposite half the time.
 */
export function orientedWords(
  text: string | undefined,
  candidateSide: "A" | "B",
): string | undefined {
  const oriented = text?.replace(NAMED_SIDE, (_, side: string) =>
    side === candidateSide ? "this site" : "the other site",
  );
  return oriented && !LOOSE_SIDE.test(oriented) ? oriented : undefined;
}

export const orientedReason = (
  trial: Pick<Trial, "candidate_side" | "short_reason">,
): string | undefined => orientedWords(trial.short_reason, trial.candidate_side);

/** Whether a reply holds a complete verdict on `dimensions`. */
export const holdsVerdict = (reply: string, dimensions: readonly string[]): boolean =>
  normalizeTrial(reply, "A", dimensions).candidate_preference !== "INVALID";

function unitInterval(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : null;
}

/** The judge's notes about the candidate image only; notes on the baseline are not about this build. */
function candidateNotes(value: unknown, candidateSide: "A" | "B"): CandidateNote[] {
  if (!Array.isArray(value)) return [];
  const notes: CandidateNote[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (record.image !== candidateSide) continue;
    const note: CandidateNote = {
      dimension: typeof record.dimension === "string" ? record.dimension : "unspecified",
    };
    for (const key of [
      "section",
      "region",
      "quoted_text",
      "observed",
      "why",
      "severity",
      "direction",
    ] as const) {
      const field = record[key];
      if (typeof field === "string" && field.trim()) note[key] = field.trim();
    }
    const confidence = unitInterval(record.confidence);
    if (confidence !== null) note.confidence = confidence;
    notes.push(note);
  }
  return notes;
}

/**
 * Whether a trial's scores point the way its preference does. The judge at times scores the site it
 * prefers upward whichever side it stood on, although a score is of B against A: its preference and
 * its reason then agree with each other and its scores say the opposite, so they say nothing.
 */
export function scoresFollowPreference(
  trial: Pick<Trial, "candidate_preference" | "candidate_delta">,
): boolean {
  const total = Object.values(trial.candidate_delta).reduce((sum, value) => sum + value, 0);
  if (trial.candidate_preference === "CANDIDATE") return total >= 0;
  return trial.candidate_preference !== "BASELINE" || total <= 0;
}

export function aggregate(
  trials: Trial[],
  dimensions: readonly string[] = DIMENSIONS,
): JudgeReport["aggregate"] {
  const decisive = trials.filter(
    (trial) =>
      trial.candidate_preference === "CANDIDATE" || trial.candidate_preference === "BASELINE",
  );
  const wins = decisive.filter((trial) => trial.candidate_preference === "CANDIDATE").length;
  const valid = trials.filter(
    (trial) => trial.candidate_preference !== "INVALID" && scoresFollowPreference(trial),
  );
  const mean: Record<string, number> = {};
  for (const dimension of dimensions) {
    const values = valid.map((trial) => trial.candidate_delta[dimension] ?? 0);
    mean[dimension] = values.length
      ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000
      : 0;
  }
  return {
    decisive: decisive.length,
    candidate_wins: wins,
    win_rate: decisive.length ? wins / decisive.length : null,
    wilson_lower_bound: decisive.length ? wilsonLowerBound(wins, decisive.length) : null,
    mean_delta: mean,
  };
}

function flag(argv: string[], name: string): string | undefined {
  const inline = argv.find((argument) => argument.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const index = argv.indexOf(`--${name}`);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`--${name} requires a value`);
  return value;
}

export function parseJudgeArgs(argv: string[]): JudgeInvocation {
  const candidateDist = flag(argv, "candidate-dist");
  const candidateUrl = flag(argv, "candidate-url");
  if (Boolean(candidateDist) === Boolean(candidateUrl))
    throw new Error("exactly one of --candidate-dist or --candidate-url is required");
  const baselineUrl = flag(argv, "baseline-url");
  const baselineShots = flag(argv, "baseline-screenshots");
  if (Boolean(baselineUrl) === Boolean(baselineShots))
    throw new Error("exactly one of --baseline-url or --baseline-screenshots is required");
  const pages = (flag(argv, "pages") ?? "")
    .split(",")
    .map((page) => page.trim())
    .filter(Boolean)
    .map((page) => (page.startsWith("/") ? page : `/${page}`));
  if (!pages.length) throw new Error("--pages is required");
  const viewports = (flag(argv, "viewports") ?? "desktop_1440,iphone_14").split(",").map((name) => {
    if (!(name in VIEWPORTS)) throw new Error(`unknown viewport ${JSON.stringify(name)}`);
    return name as ViewportName;
  });
  const trials = Number(flag(argv, "trials") ?? "3");
  if (!Number.isInteger(trials) || trials < 1 || trials > 9)
    throw new Error("--trials must be 1..9");
  const runId = flag(argv, "run-id") ?? `judge-${Date.now()}`;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(runId))
    throw new Error("--run-id is not a safe identifier");
  return {
    candidate: candidateDist ? { dist: resolve(candidateDist) } : { url: candidateUrl },
    baseline: baselineShots ? { screenshots: resolve(baselineShots) } : { url: baselineUrl },
    pages,
    viewports,
    trials,
    runId,
    clientId: flag(argv, "client-id") ?? "quality-judge",
    reportPath: resolve(
      flag(argv, "report") ?? join("build", "quality-judge", runId, "report.json"),
    ),
  };
}

/** How long each screen is on view while a page is scrolled through before its capture. */
const SCROLL_STEP_MS = 150;

/**
 * Scrolls the page from top to bottom and back, as a visitor would. A site that shows its sections
 * and loads its pictures as they are reached would otherwise be judged half empty, which would make
 * the comparison unfair to it.
 */
async function scrollThrough(page: import("playwright").Page): Promise<void> {
  // A string, because it runs in the page and this module has no DOM types. Bounded: a page that
  // grows as it is scrolled is not followed for ever.
  await page.evaluate(`(async () => {
    const wait = () => new Promise((resolve) => setTimeout(resolve, ${SCROLL_STEP_MS}));
    const show = async (top) => { window.scrollTo({ top, behavior: "instant" }); await wait(); };
    for (let screen = 0, y = 0; y < document.documentElement.scrollHeight && screen < 40; screen += 1, y += window.innerHeight)
      await show(y);
    await show(0);
  })()`);
}

/** How far above the wanted row a cut may move to miss what is drawn there, as a share of a screen. */
const CUT_REACH = 0.3;
/** Rows of one colour a cut needs around it, and how even in tone a row is to count as one. */
const QUIET_ROWS = 12;
const EVEN = 6;

/**
 * The last row at or above `wanted` where the page can be cut without cutting through anything: the
 * middle of a band of rows of one colour. `wanted` itself where the page is drawn all the way.
 */
async function quietRow(file: string, wanted: number, reach: number): Promise<number> {
  const { default: sharp } = await import("sharp");
  const top = Math.max(0, wanted - Math.round(reach));
  const { data, info } = await sharp(file)
    .extract({
      left: 0,
      top,
      width: (await sharp(file).metadata()).width ?? 1,
      height: wanted - top,
    })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const step = info.width * info.channels;
  let run = 0;
  for (let row = info.height - 1; row >= 0; row -= 1) {
    const pixels = data.subarray(row * step, (row + 1) * step);
    let [low, high] = [255, 0];
    for (const value of pixels) {
      if (value < low) low = value;
      if (value > high) high = value;
    }
    run = high - low <= EVEN ? run + 1 : 0;
    if (run === QUIET_ROWS) return top + row + QUIET_ROWS / 2;
  }
  return wanted;
}

/** The provider refuses a picture with a longer side than this. */
const MAX_SIDE = 8192;

/** `file`, or a copy scaled to what the provider takes. */
export async function withinLimit(file: string): Promise<string> {
  const { default: sharp } = await import("sharp");
  const { width = 0, height = 0 } = await sharp(file).metadata();
  if (Math.max(width, height) <= MAX_SIDE) return file;
  const target = file.replace(/\.png$/, ".scaled.png");
  await sharp(file)
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside" })
    .png()
    .toFile(target);
  return target;
}

/**
 * The views of one captured page. Cut from the full-page capture, so both sites are cut alike and a
 * page is loaded once. A page shorter than a view keeps what it has; one that ends on its first
 * screen shows that screen again, so A and B always send the same number of images.
 */
export async function judgeViews(
  file: string,
  viewport: ViewportName,
  views: readonly JudgeView[],
): Promise<string[]> {
  // Sent as it was captured; the evaluator scales what its provider would refuse.
  if (views.every((view) => view === "whole_page")) return views.map(() => file);
  const whole = await withinLimit(file);
  const { default: sharp } = await import("sharp");
  const { width, height } = await sharp(file).metadata();
  if (!width || !height) throw new Error(`${file} is not a readable screenshot`);
  const screen = VIEWPORTS[viewport].height;
  const reach = screen * CUT_REACH;
  // The fold is where it is; the screens after it begin and end between things, never inside one.
  const from = height > screen ? await quietRow(file, screen, reach) : 0;
  const end = from + screen * 2;
  const to = end < height ? await quietRow(file, end, reach) : height;
  const last = height > screen ? await quietRow(file, height - screen, reach) : 0;
  const cuts: Partial<Record<JudgeView, { top: number; height: number }>> = {
    first_screen: { top: 0, height: Math.min(screen, height) },
    next_screens: height > screen ? { top: from, height: to - from } : { top: 0, height },
    last_screen: { top: last, height: height - last },
  };
  const files: string[] = [];
  for (const view of views) {
    const cut = cuts[view];
    if (!cut) {
      files.push(whole);
      continue;
    }
    const target = file.replace(/\.png$/, `.${view}.png`);
    await sharp(file)
      .extract({ left: 0, width, ...cut })
      .png()
      .toFile(target);
    files.push(target);
  }
  return files;
}

export function defaultJudgeDeps(env: NodeJS.ProcessEnv = process.env): JudgeDeps {
  return {
    env,
    async capture(url, viewport, file) {
      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ viewport: VIEWPORTS[viewport] });
        // `load` plus a settle delay: analytics beacons keep a live site's
        // network busy, so network idle may never come.
        const response = await page.goto(url, { waitUntil: "load", timeout: 45_000 });
        const status = response?.status() ?? 0;
        if (status < 200 || status > 299) throw new CaptureHttpError(url, status);
        await page.waitForTimeout(CAPTURE_SETTLE_MS);
        await scrollThrough(page);
        await page.screenshot({ path: file, fullPage: true });
      } finally {
        await browser.close();
      }
    },
    async loadJudge(clientId) {
      const llm = createWebsiteFactoryLLM(clientId, { env });
      return {
        judge: async (instruction, userPrompt, images, _trial, expectedOutputTokens) =>
          llm.strategize(
            {
              type: TaskType.SCREENSHOT_ANALYSIS,
              complexity: TaskComplexity.HIGH,
              requiresSearch: false,
              description: "[quality-judge] blind_pairwise",
              ...(expectedOutputTokens ? { expectedOutputTokens } : {}),
            },
            instruction,
            userPrompt,
            await Promise.all(images.map(withinLimit)),
          ),
      };
    },
  };
}

/** A URL without trailing slashes (linear scan, no regex). */
export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
}

function digestOf(path: string): string | null {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch {
    return null;
  }
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

interface RunState {
  reasons: Set<string>;
  errors: string[];
  trials: Trial[];
  failedTrials: FailedTrial[];
  captures: PairCapture[];
}

/** Capture the candidate and locate (or capture) the baseline for one pair. */
async function capturePair(
  invocation: JudgeInvocation,
  deps: JudgeDeps,
  candidateBase: string,
  baselineBase: string,
  runDir: string,
  page: string,
  viewport: ViewportName,
): Promise<CapturedPair> {
  const name = `${pageFileName(page)}_${viewport}.png`;
  const candidate = join(runDir, `candidate${name}`);
  await deps.capture(`${candidateBase}${page}`, viewport, candidate);
  if (invocation.baseline.screenshots) {
    const baseline = join(invocation.baseline.screenshots, name);
    if (!existsSync(baseline)) throw new Error(`baseline screenshot ${baseline} is missing`);
    return { candidate, baseline, baselineSource: baseline, baselineRoute: page };
  }
  const base = baselineBase;
  // A built site is served on a port that differs each run, so it is recorded by its directory.
  const named = invocation.baseline.dist ?? base;
  const baseline = join(runDir, `baseline${name}`);
  try {
    await deps.capture(`${base}${page}`, viewport, baseline);
    return { candidate, baseline, baselineSource: `${named}${page}`, baselineRoute: page };
  } catch (error) {
    // A redesign may add routes the current site does not have: compare such
    // a route with the current home page instead of failing on the 404.
    if (page === "/" || !(error instanceof CaptureHttpError) || ![404, 410].includes(error.status))
      throw error;
    await deps.capture(`${base}/`, viewport, baseline);
    return {
      candidate,
      baseline,
      baselineSource: `${named}/`,
      baselineRoute: "/",
      mapped: `baseline has no ${page} (HTTP ${error.status}); judged against the baseline home page`,
    };
  }
}

interface CapturedPair {
  candidate: string;
  baseline: string;
  baselineSource: string;
  baselineRoute: string;
  mapped?: string;
}

/** Who each image is for, in the order shown. One line when both are for the same business. */
function subjectLines(invocation: JudgeInvocation, side: "A" | "B"): string[] {
  const subjects = invocation.subjects;
  if (!subjects) return [];
  const told = (subject: JudgeSubject) =>
    `${subject.business}${subject.audience ? `; audience: ${subject.audience}` : ""}`;
  const [candidate, baseline] = [told(subjects.candidate), told(subjects.baseline)];
  if (candidate === baseline) return [`BOTH SITES ARE FOR: ${candidate}`];
  const [a, b] = side === "A" ? [candidate, baseline] : [baseline, candidate];
  return [`IMAGE A IS FOR: ${a}`, `IMAGE B IS FOR: ${b}`];
}

const VIEW_NAMES: Record<JudgeView, string> = {
  first_screen: "its first screen",
  next_screens: "the screens that follow",
  last_screen: "its last screen",
  whole_page: "the whole page scaled down",
};

/** How the images that follow are to be read. */
function viewLines(rubric: JudgeRubric): string[] {
  if (rubric.views.length === 1) return ["Evaluate IMAGE A and IMAGE B below."];
  const views = rubric.views.map((view) => VIEW_NAMES[view]).join(", then ");
  const count = rubric.views.length;
  return [
    `${count * 2} pictures follow. The first ${count} are IMAGE A: ${views}. The last ${count} are IMAGE B, in the same order.`,
    "Each is cut from one long page: what a picture's own edge cuts is whole on the page and no defect of it.",
    "The scaled page shows order, rhythm and colour only: say nothing of detail that is too small to see in it.",
    "Evaluate IMAGE A and IMAGE B.",
  ];
}

/** Failed calls after which a run stops asking. */
const MAX_FAILED_TRIALS = 3;

/** Every blind trial for one captured pair. */
async function judgePair(
  invocation: JudgeInvocation,
  judge: Awaited<ReturnType<JudgeDeps["loadJudge"]>>,
  instruction: string,
  pair: { id: string; page: string; viewport: ViewportName; candidate: string; baseline: string },
  state: RunState,
): Promise<void> {
  const rubric = invocation.rubric ?? BASELINE_RUBRIC;
  const purpose = pair.page === "/" ? "home page" : pair.page.concat(" page");
  const candidate = await judgeViews(pair.candidate, pair.viewport, rubric.views);
  const baseline = await judgeViews(pair.baseline, pair.viewport, rubric.views);
  const sides = orientations(`${invocation.runId}:${pair.id}`, invocation.trials);
  for (const [index, side] of sides.entries()) {
    // Without these the run holds no verdict whatever the rest say: asking on only costs money.
    if (state.failedTrials.length >= MAX_FAILED_TRIALS) {
      const error = `not asked: ${MAX_FAILED_TRIALS} calls had failed`;
      state.failedTrials.push({ pair: pair.id, trial: index + 1, error });
      continue;
    }
    const userPrompt = [
      `ROUTE PURPOSE: ${purpose}`,
      `VIEWPORT: ${pair.viewport}`,
      ...subjectLines(invocation, side),
      ...viewLines(rubric),
      findingsAddendum(rubric),
    ].join("\n");
    const images = side === "A" ? [...candidate, ...baseline] : [...baseline, ...candidate];
    try {
      // Sequential by design: one paid call at a time, in a reproducible order.
      const raw = await judge.judge(
        instruction,
        userPrompt,
        images,
        `${pair.id}#${index + 1}${side}`,
        rubric.expectedOutputTokens,
      );
      const trial = {
        pair: pair.id,
        trial: index + 1,
        ...normalizeTrial(raw, side, rubric.dimensions),
      };
      if (trial.candidate_preference === "INVALID") state.reasons.add("VERDICT_INVALID");
      state.trials.push(trial);
    } catch (error) {
      state.reasons.add("EVALUATION_FAILED");
      state.errors.push(`${pair.id}#${index + 1}: ${messageOf(error)}`);
      state.failedTrials.push({ pair: pair.id, trial: index + 1, error: messageOf(error) });
    }
  }
}

/** Capture and judge every page × viewport; returns the judge instruction digest. */
async function judgeAll(
  invocation: JudgeInvocation,
  deps: JudgeDeps,
  state: RunState,
): Promise<string> {
  const instruction = readFileSync((invocation.rubric ?? BASELINE_RUBRIC).instruction, "utf-8");
  const runDir = join(resolve(invocation.reportPath, ".."), `captures-${invocation.runId}`);
  mkdirSync(runDir, { recursive: true });
  const server = invocation.candidate.dist
    ? await new StaticDistServer().start(invocation.candidate.dist)
    : undefined;
  const baselineServer = invocation.baseline.dist
    ? await new StaticDistServer().start(invocation.baseline.dist)
    : undefined;
  try {
    const baselineBase = trimTrailingSlashes(
      baselineServer?.baseUrl ?? invocation.baseline.url ?? "",
    );
    const candidateBase = trimTrailingSlashes(server?.baseUrl ?? invocation.candidate.url ?? "");
    const judge = await deps.loadJudge(invocation.clientId);
    for (const page of invocation.pages)
      for (const viewport of invocation.viewports) {
        const id = `${page}::${viewport}`;
        let files: CapturedPair;
        try {
          files = await capturePair(
            invocation,
            deps,
            candidateBase,
            baselineBase,
            runDir,
            page,
            viewport,
          );
        } catch (error) {
          state.reasons.add("CAPTURE_FAILED");
          state.errors.push(`${id}: ${messageOf(error)}`);
          continue;
        }
        state.captures.push({
          pair: id,
          page,
          viewport,
          candidate: { path: files.candidate, sha256: digestOf(files.candidate) },
          baseline: {
            path: files.baseline,
            source: files.baselineSource,
            sha256: digestOf(files.baseline),
            route: files.baselineRoute,
            ...(files.mapped ? { mapped: files.mapped } : {}),
          },
        });
        await judgePair(
          invocation,
          judge,
          instruction,
          { id, page, viewport, candidate: files.candidate, baseline: files.baseline },
          state,
        );
      }
  } finally {
    await server?.close().catch(() => undefined);
    await baselineServer?.close().catch(() => undefined);
  }
  return createHash("sha256").update(instruction).digest("hex");
}

const BLOCKING_REASONS = [
  "CAPTURE_FAILED",
  "EVALUATION_FAILED",
  "VERDICT_INVALID",
  "UNEXPECTED_ERROR",
  "INCOMPLETE_COVERAGE",
];

/** Outcome from the run's reasons and the aggregate; adds the deciding reason. */
function decide(
  reasons: Set<string>,
  summary: JudgeReport["aggregate"],
  ran: boolean,
): JudgeReport["status"] {
  if (!ran) return "NOT_RUN";
  if (BLOCKING_REASONS.some((reason) => reasons.has(reason))) return "BLOCKED";
  // Every usable trial a tie: the judge preferred neither site. That is no
  // evidence the candidate is worse, so it is inconclusive, not a fail.
  if (summary.decisive === 0) {
    reasons.add("NO_DECISIVE_TRIALS");
    return reasons.has("CANDIDATE_CRITICAL_DEFECT") ? "FAIL" : "INCONCLUSIVE";
  }
  const preferred = (summary.wilson_lower_bound ?? 0) > 0.5;
  if (!preferred) reasons.add("CANDIDATE_NOT_PREFERRED");
  return preferred && !reasons.has("CANDIDATE_CRITICAL_DEFECT") ? "PASS" : "FAIL";
}

/** Whether the flags raised on the candidate amount to a critical defect under this rubric. */
export function hasCriticalDefect(
  trials: readonly { pair: string; candidate_critical_defects: readonly string[] }[],
  trialsPerPair: number,
  rubric: Pick<JudgeRubric, "defectsNeedMajority">,
): boolean {
  const flagged = trials.filter((trial) => trial.candidate_critical_defects.length > 0);
  if (!rubric.defectsNeedMajority) return flagged.length > 0;
  const looks = new Map<string, number>();
  for (const { pair } of flagged) looks.set(pair, (looks.get(pair) ?? 0) + 1);
  return [...looks.values()].some((count) => count > trialsPerPair / 2);
}

/** Run the blind judge and write its report. An outcome is reported, never thrown. */
export async function runJudge(invocation: JudgeInvocation, deps: JudgeDeps): Promise<JudgeReport> {
  const state: RunState = {
    reasons: new Set(),
    errors: [],
    trials: [],
    failedTrials: [],
    captures: [],
  };
  const pairs = invocation.pages.length * invocation.viewports.length;
  let instructionSha: string | null = null;
  const missing = JUDGE_CREDENTIALS.filter((name) => !deps.env[name]?.trim());
  if (missing.length) {
    state.reasons.add("MISSING_EVALUATOR_CREDENTIALS");
    state.errors.push(`evaluator credentials missing: ${missing.join(", ")}`);
  } else {
    try {
      instructionSha = await judgeAll(invocation, deps, state);
    } catch (error) {
      state.reasons.add("UNEXPECTED_ERROR");
      state.errors.push(messageOf(error));
    }
    if (state.trials.length !== pairs * invocation.trials) state.reasons.add("INCOMPLETE_COVERAGE");
  }
  const rubric = invocation.rubric ?? BASELINE_RUBRIC;
  const summary = aggregate(state.trials, rubric.dimensions);
  if (hasCriticalDefect(state.trials, invocation.trials, rubric))
    state.reasons.add("CANDIDATE_CRITICAL_DEFECT");
  const status = decide(state.reasons, summary, missing.length === 0);
  const reasons = [...state.reasons];
  reasons.sort((a, b) => a.localeCompare(b));
  const report: JudgeReport = {
    schema: JUDGE_REPORT_SCHEMA,
    run_id: invocation.runId,
    status,
    reasons,
    candidate: invocation.candidate.dist ?? invocation.candidate.url ?? "",
    baseline:
      invocation.baseline.screenshots ?? invocation.baseline.dist ?? invocation.baseline.url ?? "",
    pairs,
    trials: state.trials,
    aggregate: summary,
    instruction_sha256: instructionSha,
    prompt_version: FINDINGS_PROMPT_VERSION,
    rubric: rubric.id,
    captures: state.captures,
    failed_trials: state.failedTrials,
    errors: state.errors,
  };
  mkdirSync(resolve(invocation.reportPath, ".."), { recursive: true });
  writeFileSync(invocation.reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
  return report;
}

/** What the caller knows about the run that the judge itself does not. */
export interface BlindJudgeCritiqueContext {
  buildId: string;
  clientId: string;
  enforcement: JudgeEnforcement;
  writtenTo: string;
  effect: JudgeCritique["disposition"]["effect"];
  /** Digest of the judged build (the persisted build proof), when known. */
  buildDigest?: string | null;
  env?: NodeJS.ProcessEnv;
}

const PREFERENCE_VERDICT: Record<Trial["candidate_preference"], JudgeVerdict> = {
  CANDIDATE: "pass",
  BASELINE: "fail",
  TIE: "inconclusive",
  INVALID: "inconclusive",
};

/** The report's overall verdict in the critique's vocabulary. */
export function overallVerdict(report: JudgeReport): JudgeVerdict {
  if (report.status === "PASS") return "pass";
  if (report.status === "FAIL") return "fail";
  if (report.status === "NOT_RUN") return "not_run";
  if (report.status === "INCONCLUSIVE") return "inconclusive";
  // BLOCKED: with nothing received the judge did not run; otherwise what it
  // returned was unusable or incomplete.
  const received = report.trials.length + (report.failed_trials?.length ?? 0);
  return received === 0 ? "not_run" : "inconclusive";
}

const splitPair = (pair: string): { route: string; viewport: string } => {
  const index = pair.lastIndexOf("::");
  return index === -1
    ? { route: pair, viewport: "" }
    : { route: pair.slice(0, index), viewport: pair.slice(index + 2) };
};

/** Findings for one trial: the judge's own, then what its scores and flags say. */
function trialFindings(trial: Trial, trialId: string, screenshot?: string): JudgeFinding[] {
  const { route, viewport } = splitPair(trial.pair);
  const findings: JudgeFinding[] = [];
  const add = (raw: Omit<Parameters<typeof toFinding>[0], "route" | "viewport" | "trial_id">) =>
    findings.push(
      toFinding(
        { ...raw, route, viewport, trial_id: trialId, ...(screenshot ? { screenshot } : {}) },
        `${trialId}#${findings.length + 1}`,
      ),
    );
  const noted = new Set<string>();
  for (const note of trial.candidate_findings ?? []) {
    noted.add(note.dimension);
    add({
      criterion: note.dimension,
      section: note.section,
      region: note.region,
      quoted_text: note.quoted_text,
      observed: note.observed,
      why: note.why,
      severity: note.severity,
      confidence: note.confidence,
      direction: note.direction,
    });
  }
  for (const defect of trial.candidate_critical_defects) {
    if (noted.has(defect)) continue;
    add({
      criterion: `critical_defect:${defect}`,
      observed: `judge flagged ${defect} on the candidate`,
      why: trial.short_reason ?? "a critical defect fails the blind judge",
      severity: "critical",
      confidence: trial.confidence ?? undefined,
    });
  }
  // A trial the candidate did not win: every dimension it lost is a finding,
  // located only to route and viewport unless the judge named more.
  if (trial.candidate_preference !== "CANDIDATE" && scoresFollowPreference(trial))
    for (const [dimension, delta] of Object.entries(trial.candidate_delta)) {
      if (delta >= 0 || noted.has(dimension)) continue;
      add({
        criterion: dimension,
        observed: `candidate scored ${delta} against the baseline on ${dimension}`,
        why: trial.short_reason ?? "the judge preferred the baseline on this dimension",
        severity: delta <= -2 ? "major" : "minor",
        confidence: trial.confidence ?? undefined,
      });
    }
  return findings;
}

/** The section 10a critique for one blind judge run (ADR-0021). */
export function blindJudgeCritique(
  report: JudgeReport,
  context: BlindJudgeCritiqueContext,
): JudgeCritique {
  const env = context.env ?? process.env;
  const captures = report.captures ?? [];
  const screenshotOf = new Map(captures.map((capture) => [capture.pair, capture.candidate.path]));
  const perTrial: TrialVerdict[] = report.trials.map((trial) => {
    const { route, viewport } = splitPair(trial.pair);
    return {
      trial_id: `${trial.pair}#${trial.trial}`,
      route,
      viewport,
      trial: trial.trial,
      verdict: PREFERENCE_VERDICT[trial.candidate_preference],
      ...(trial.candidate_preference === "TIE" ? { detail: "tie" } : {}),
      ...(trial.error ? { detail: trial.error } : {}),
    };
  });
  for (const failed of report.failed_trials ?? []) {
    const { route, viewport } = splitPair(failed.pair);
    perTrial.push({
      trial_id: `${failed.pair}#${failed.trial}`,
      route,
      viewport,
      trial: failed.trial,
      verdict: "inconclusive",
      detail: `evaluator call failed: ${failed.error}`,
    });
  }
  const findings = report.trials.flatMap((trial) =>
    trialFindings(trial, `${trial.pair}#${trial.trial}`, screenshotOf.get(trial.pair)),
  );
  const passes: JudgeCritique["passes"] = [];
  for (const trial of report.trials) {
    const { route, viewport } = splitPair(trial.pair);
    for (const note of trial.candidate_passes ?? [])
      passes.push({
        criterion: note.dimension,
        route,
        viewport,
        observed: note.observed ?? "judge reported it acceptable",
      });
    if (trial.candidate_preference === "CANDIDATE")
      passes.push({
        criterion: "blind_preference",
        route,
        viewport,
        observed: `trial ${trial.trial}: judge preferred the candidate${trial.short_reason ? ` (${trial.short_reason})` : ""}`,
      });
  }
  const judged = new Set(captures.map((capture) => capture.pair));
  const notAssessed: JudgeCritique["uncertainty"]["not_assessed"] = [];
  for (const error of report.errors) {
    const index = error.indexOf(": ");
    const pair = index === -1 ? "" : error.slice(0, index);
    if (pair.includes("::") && !pair.includes("#") && !judged.has(pair)) {
      const { route, viewport } = splitPair(pair);
      notAssessed.push({ route, viewport, what: "page pair", why: error.slice(index + 2) });
    } else if (!pair.includes("::")) notAssessed.push({ what: "judge run", why: error });
  }
  const artifacts: ArtifactDigest[] = [
    { kind: "site_build", ref: report.candidate, sha256: context.buildDigest ?? null },
  ];
  for (const capture of captures) {
    const { route, viewport } = splitPair(capture.pair);
    artifacts.push(
      {
        kind: "screenshot",
        ref: capture.candidate.path,
        sha256: capture.candidate.sha256,
        route,
        viewport,
      },
      {
        kind: "baseline_screenshot",
        ref: capture.baseline.source,
        sha256: capture.baseline.sha256,
        route,
        viewport,
      },
    );
  }
  const summary = report.aggregate;
  const overall = overallVerdict(report);
  return {
    schema: JUDGE_CRITIQUE_SCHEMA,
    report_id: `${report.run_id}:blind_judge`,
    produced_at: new Date().toISOString(),
    producer: {
      judge: "blind_judge",
      model: env.DEEPSEEK_VISION_MODEL?.trim() || DEEPSEEK_DEFAULT_VISION_MODEL,
      settings: {
        orientation: "random, reversed, random (seeded per run)",
        temperature: "adapter default; not pinned (src/services/llm.ts)",
        provider_retry: "none (ADR-0020)",
      },
      prompt: {
        ref: `${(report.rubric === AESTHETIC_RUBRIC.id ? AESTHETIC_RUBRIC : BASELINE_RUBRIC).ref} + FINDINGS_ADDENDUM`,
        sha256: report.instruction_sha256,
        version: report.prompt_version ?? FINDINGS_PROMPT_VERSION,
      },
      trials_per_pair: report.pairs ? Math.round(report.trials.length / report.pairs) : 0,
      enforcement: context.enforcement,
    },
    subject: {
      build_id: context.buildId,
      client_id: context.clientId,
      routes: [...new Set(captures.map((capture) => capture.page))],
      viewports: [...new Set(captures.map((capture) => capture.viewport))],
      artifacts,
    },
    verdict: {
      overall,
      per_trial: perTrial,
      computation: `pass needs the Wilson 95% lower bound of candidate wins over decisive trials (ties and unusable replies excluded) above 0.5 and no candidate critical defect${report.rubric === AESTHETIC_RUBRIC.id ? " flagged by most looks at one page and viewport" : ""}; any capture or evaluator failure, unusable reply or missing trial makes the run inconclusive, and so does a run whose usable trials are all ties. Observed: ${summary.candidate_wins}/${summary.decisive} decisive trials won, lower bound ${summary.wilson_lower_bound ?? "n/a"}, judge status ${report.status}.`,
      reasons: report.reasons,
    },
    findings,
    uncertainty: {
      trial_disagreement: disagreements(perTrial),
      not_assessed: notAssessed,
      notes: [
        ...captures
          .filter((capture) => capture.baseline.mapped)
          .map((capture) => `${capture.pair}: ${capture.baseline.mapped}`),
        "the judge sees screenshots only; performance, SEO, accessibility and factual accuracy are not assessed",
        "temperature is not pinned, so a repeat run may disagree",
        ...report.trials
          .filter((trial) => trial.confidence === null || trial.confidence === undefined)
          .map((trial) => `${trial.pair}#${trial.trial}: the judge stated no confidence`),
      ],
    },
    passes,
    received: [
      ...report.trials
        .filter((trial) => trial.candidate_preference === "INVALID")
        .map((trial) => ({
          trial_id: `${trial.pair}#${trial.trial}`,
          excerpt: trial.received_excerpt ?? null,
          ...(trial.error ? { error: trial.error } : {}),
        })),
      ...(report.failed_trials ?? []).map((failed) => ({
        trial_id: `${failed.pair}#${failed.trial}`,
        excerpt: null,
        error: failed.error,
      })),
    ],
    disposition: {
      written_to: context.writtenTo,
      returned_to_caller: true,
      shown_to_operator: false,
      fed_to_repair: false,
      effect: context.effect,
      changed_as_result:
        context.effect === "publication_refused"
          ? "publication refused under blocking enforcement; the site was not changed"
          : "nothing changed as a result; the findings await a consumer (a challenge, not learning)",
    },
  };
}
