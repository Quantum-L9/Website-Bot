// L9_META: layer=pipeline, role=visual_qa_evidence, status=active, version=1.0.0
//
// visual-qa-report.json: one durable record per visual QA run, in the build's
// evidence directory and its index (Campaign 9 VQA-3). The verifier's own
// report lives under the client's asset root and carries the raw replies; this
// record keeps, for every route x viewport, what decides a diagnosis: the
// verdict, its reasons, the defects named, the inconclusive cause, the reply's
// digest and length, and the screenshot's bytes and pixel size.

import { createHash } from "node:crypto";
import { closeSync, openSync, readSync, statSync } from "node:fs";

export const VISUAL_QA_EVIDENCE_SCHEMA = "website-bot.visual-qa-evidence/v1";

export interface VisualQaEvidenceDefect {
  severity: string;
  description: string;
}

export interface VisualQaEvidenceScreenshot {
  sha256: string | null;
  bytes: number | null;
  width: number | null;
  height: number | null;
}

export interface VisualQaEvidenceEntry {
  route: string;
  viewport: string;
  /** The verifier's verdict ("ok", "critical", "major", "inconclusive", "error", "not_run"). */
  verdict: string;
  /** Every reason recorded for this pair, in order: capture cause, reason code, evaluator error. */
  reasons: string[];
  defects: VisualQaEvidenceDefect[];
  /** The exact cause when the verdict is inconclusive or an error; otherwise null. */
  inconclusive_cause: { code: string; detail: string } | null;
  /** The evaluator's raw reply, by digest and length; null when there was none. */
  reply: { sha256: string; length: number } | null;
  screenshot: VisualQaEvidenceScreenshot | null;
}

export interface VisualQaEvidence {
  schema: typeof VISUAL_QA_EVIDENCE_SCHEMA;
  build_id: string;
  client_id: string;
  run_id: string;
  /** What was judged: the local build or the deployed site. */
  target: string;
  /** The verifier's run status (PASS, FAIL, BLOCKED), or "UNREADABLE" when it wrote none. */
  status: string;
  prompt_version: string | null;
  verifier_report: string;
  /** Pairs per verdict. */
  verdicts: Record<string, number>;
  /** Pairs per reason code (the verifier's evaluation_reasons). */
  evaluation_reasons: Record<string, number>;
  evaluations: VisualQaEvidenceEntry[];
}

type Json = Record<string, unknown>;

const asObject = (value: unknown): Json =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
const asText = (value: unknown, fallback: string): string =>
  typeof value === "string" && value.trim() ? value : fallback;

/** Width and height of a PNG (IHDR), or nulls for anything else. Never throws. */
function pngSize(path: string): { width: number | null; height: number | null } {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const header = Buffer.alloc(24);
    if (readSync(fd, header, 0, 24, 0) < 24) return { width: null, height: null };
    if (header.toString("latin1", 1, 4) !== "PNG" || header.toString("latin1", 12, 16) !== "IHDR")
      return { width: null, height: null };
    return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
  } catch {
    return { width: null, height: null };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function screenshotOf(capture: Json): VisualQaEvidenceScreenshot | null {
  const shot = asObject(capture.screenshot);
  if (typeof shot.path !== "string") return null;
  let bytes: number | null = null;
  try {
    bytes = statSync(shot.path).size;
  } catch {
    bytes = null;
  }
  return {
    sha256: typeof shot.sha256 === "string" ? shot.sha256 : null,
    bytes,
    ...pngSize(shot.path),
  };
}

function defectsOf(analysis: unknown): VisualQaEvidenceDefect[] {
  if (typeof analysis !== "string") return [];
  let text = analysis.trim();
  if (text.startsWith("```") && text.endsWith("```") && text.length >= 6) {
    const body = text.slice(3, -3);
    const newline = body.indexOf("\n");
    text = newline === -1 ? body.trim() : body.slice(newline + 1).trim();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const defects = asObject(parsed).defects;
  if (!Array.isArray(defects)) return [];
  return defects.map((defect) => {
    const record = asObject(defect);
    return {
      severity: asText(record.severity, "unstated"),
      description: asText(record.description, "unstated"),
    };
  });
}

function reasonOf(evaluation: Json): { code: string; detail: string } | null {
  const reason = asObject(evaluation.reason);
  if (typeof reason.code !== "string" || !reason.code) return null;
  return { code: reason.code, detail: typeof reason.detail === "string" ? reason.detail : "" };
}

/**
 * The evidence record for one verifier report. Every requested route x
 * viewport appears once: judged pairs with their verdict, captured but unjudged
 * pairs as not_run, and pairs the report never mentions as not_run with that
 * cause. A report that is not an object is recorded as UNREADABLE, never
 * dropped.
 */
export function buildVisualQaEvidence(input: {
  buildId: string;
  clientId: string;
  runId: string;
  target: string;
  reportPath: string;
  pages: readonly string[];
  viewports: readonly string[];
  report: unknown;
}): VisualQaEvidence {
  const report = asObject(input.report);
  const readable = Object.keys(report).length > 0;
  const captures = Array.isArray(report.captures) ? report.captures.map(asObject) : [];
  const evaluations = Array.isArray(report.evaluations) ? report.evaluations.map(asObject) : [];
  const key = (route: unknown, viewport: unknown) => `${String(route)}\u0000${String(viewport)}`;
  const captureByPair = new Map(
    captures.map((capture) => [key(capture.page, capture.viewport), capture]),
  );
  const evaluationByPair = new Map(
    evaluations.map((evaluation) => [key(evaluation.page, evaluation.viewport), evaluation]),
  );
  const entries: VisualQaEvidenceEntry[] = [];
  for (const route of input.pages)
    for (const viewport of input.viewports) {
      const capture = captureByPair.get(key(route, viewport));
      const evaluation = evaluationByPair.get(key(route, viewport));
      const reasons: string[] = [];
      if (!capture)
        reasons.push(
          readable
            ? "the verifier report has no capture for this pair"
            : "the verifier wrote no readable report",
        );
      else if (capture.status !== "captured") {
        const error =
          typeof capture.error === "string" && capture.error ? `: ${capture.error}` : "";
        reasons.push(
          `capture ${String(capture.status)} (HTTP ${String(capture.http_status)})${error}`,
        );
      }
      const reason = evaluation ? reasonOf(evaluation) : null;
      if (reason) reasons.push(reason.detail ? `${reason.code}: ${reason.detail}` : reason.code);
      if (evaluation && typeof evaluation.error === "string" && evaluation.error)
        reasons.push(evaluation.error);
      const verdict = evaluation ? asText(evaluation.verdict, "not_run") : "not_run";
      const analysis = evaluation?.analysis;
      entries.push({
        route,
        viewport,
        verdict,
        reasons,
        defects: defectsOf(analysis),
        inconclusive_cause: verdict === "inconclusive" || verdict === "error" ? reason : null,
        reply:
          typeof analysis === "string"
            ? {
                sha256: createHash("sha256").update(analysis).digest("hex"),
                length: analysis.length,
              }
            : null,
        screenshot: capture ? screenshotOf(capture) : null,
      });
    }
  const verdicts: Record<string, number> = {};
  const evaluationReasons: Record<string, number> = {};
  for (const entry of entries) {
    verdicts[entry.verdict] = (verdicts[entry.verdict] ?? 0) + 1;
    const code = evaluationByPair.get(key(entry.route, entry.viewport))
      ? reasonOf(evaluationByPair.get(key(entry.route, entry.viewport)) as Json)?.code
      : undefined;
    if (code) evaluationReasons[code] = (evaluationReasons[code] ?? 0) + 1;
  }
  return {
    schema: VISUAL_QA_EVIDENCE_SCHEMA,
    build_id: input.buildId,
    client_id: input.clientId,
    run_id: input.runId,
    target: input.target,
    status: readable ? asText(report.status, "UNREADABLE") : "UNREADABLE",
    prompt_version: typeof report.prompt_version === "string" ? report.prompt_version : null,
    verifier_report: input.reportPath,
    verdicts: sortedRecord(verdicts),
    evaluation_reasons: sortedRecord(evaluationReasons),
    evaluations: entries,
  };
}

function sortedRecord(record: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
}

const SHA256 = /^[a-f0-9]{64}$/;
const isCount = (value: unknown): boolean => Number.isInteger(value) && (value as number) >= 0;
const nullableCount = (value: unknown): boolean => value === null || isCount(value);

function assertCounts(name: string, value: unknown): void {
  const record = asObject(value);
  if (value !== record || !Object.values(record).every(isCount))
    throw new Error(`visual QA evidence ${name} must map names to counts`);
}

function assertEntry(value: unknown, index: number): void {
  const entry = asObject(value);
  const at = `visual QA evidence evaluations[${index}]`;
  for (const field of ["route", "viewport", "verdict"] as const)
    if (typeof entry[field] !== "string" || !entry[field])
      throw new Error(`${at}.${field} is required`);
  if (!Array.isArray(entry.reasons) || !entry.reasons.every((reason) => typeof reason === "string"))
    throw new Error(`${at}.reasons must be a list of strings`);
  if (
    !Array.isArray(entry.defects) ||
    !entry.defects.every(
      (defect) =>
        typeof asObject(defect).severity === "string" &&
        typeof asObject(defect).description === "string",
    )
  )
    throw new Error(`${at}.defects must name a severity and a description`);
  const cause = entry.inconclusive_cause;
  if (
    cause !== null &&
    (typeof asObject(cause).code !== "string" || typeof asObject(cause).detail !== "string")
  )
    throw new Error(`${at}.inconclusive_cause must be null or {code, detail}`);
  if ((entry.verdict === "inconclusive" || entry.verdict === "error") && entry.reasons.length === 0)
    throw new Error(`${at} is ${entry.verdict} with no recorded reason`);
  const reply = entry.reply;
  if (
    reply !== null &&
    (!SHA256.test(String(asObject(reply).sha256)) || !isCount(asObject(reply).length))
  )
    throw new Error(`${at}.reply must be null or {sha256, length}`);
  const shot = entry.screenshot;
  if (shot !== null) {
    const record = asObject(shot);
    if (
      !(record.sha256 === null || SHA256.test(String(record.sha256))) ||
      !nullableCount(record.bytes) ||
      !nullableCount(record.width) ||
      !nullableCount(record.height)
    )
      throw new Error(`${at}.screenshot is malformed`);
  }
}

export function validateVisualQaEvidence(value: unknown): asserts value is VisualQaEvidence {
  const record = asObject(value);
  if (record.schema !== VISUAL_QA_EVIDENCE_SCHEMA)
    throw new Error(`visual QA evidence schema must be ${VISUAL_QA_EVIDENCE_SCHEMA}`);
  for (const field of [
    "build_id",
    "client_id",
    "run_id",
    "target",
    "status",
    "verifier_report",
  ] as const)
    if (typeof record[field] !== "string" || !record[field])
      throw new Error(`visual QA evidence ${field} is required`);
  if (record.prompt_version !== null && typeof record.prompt_version !== "string")
    throw new Error("visual QA evidence prompt_version must be a string or null");
  assertCounts("verdicts", record.verdicts);
  assertCounts("evaluation_reasons", record.evaluation_reasons);
  if (!Array.isArray(record.evaluations))
    throw new Error("visual QA evidence evaluations must be a list");
  for (const [index, entry] of record.evaluations.entries()) assertEntry(entry, index);
}
