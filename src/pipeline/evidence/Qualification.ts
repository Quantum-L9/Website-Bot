// L9_META: layer=pipeline, role=qualification_record, status=active, version=1.0.0
//
// Campaign 15 L6: one record in the release receipt that binds a release's security, performance
// and discoverability evidence to the exact built artifact. The artifact is the build proof's
// dist digest. Each component is read from the evidence its own stage wrote:
//
//   hosting            the hosting report CompilerRealizationStage writes from hostingHeaderFindings
//                      on the realized vercel.json (L1); the receipt never reads the site tree
//   performance        the performance-budget stage's report (L4), with its dist and conditions
//                      digests, and whether its measurement was reused
//   accessibility      the accessibility-audit stage's report (axe, WCAG 2.2 A and AA), with its
//                      dist digest and what axe could not decide; absent from a record written
//                      before that stage existed
//   deployment_probe   the deployment evidence's probe summary (L2), when a deployment ran
//   discoverability    the discoverability gate's report: contract version, status and digest
//
// A component measured on other bytes than the release's dist is not evidence for this release:
// the record says so and the release is not qualified. "qualified" means every present component
// passed. A refusal is decided by the stages and the finalizer, never by this record alone.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PostvalidateFinding } from "../../build-sandbox/postvalidate.js";
import type { DeploymentEvidence } from "./DeploymentEvidence.js";
import { sha256Text } from "./EvidenceCanonicalizer.js";

export const QUALIFICATION_SCHEMA = "website-bot.qualification/v1";
export const PERFORMANCE_REPORT_FILE = "performance-report.json";
export const ACCESSIBILITY_REPORT_FILE = "accessibility-report.json";
export const HOSTING_REPORT_FILE = "hosting-report.json";

/** The hosting verdict CompilerRealizationStage records for the tree it realized (L1). */
export function writeHostingReport(
  evidenceRoot: string,
  realizedDir: string,
  findings: PostvalidateFinding[],
): void {
  const config = resolve(realizedDir, "vercel.json");
  mkdirSync(evidenceRoot, { recursive: true });
  writeFileSync(
    resolve(evidenceRoot, HOSTING_REPORT_FILE),
    `${JSON.stringify(
      {
        schema: "website-bot.hosting-report/v1",
        status: findings.length ? "FAIL" : "PASS",
        findings: findings.map((f) => `${f.file} ${f.rule} (${f.detail})`),
        vercel_json_sha256: existsSync(config) ? sha256Text(readFileSync(config, "utf8")) : null,
      },
      null,
      2,
    )}\n`,
  );
}

export interface QualificationRecord {
  schema: typeof QUALIFICATION_SCHEMA;
  dist_digest: string;
  status: "qualified" | "not_qualified";
  /** Why the release is not qualified; empty when it is. */
  reasons: string[];
  hosting: { status: "PASS" | "FAIL" | "MISSING"; findings: string[]; report_sha256?: string };
  performance:
    | {
        status: "PASS" | "BREACH" | "NOT_RUN";
        enforcement: "advisory" | "blocking";
        refuses_release: boolean;
        report_sha256: string;
        conditions_digest: string;
        reused: boolean;
      }
    | { status: "MISSING"; detail: string };
  accessibility?:
    | {
        status: "PASS" | "FAIL" | "UNDECIDED" | "NOT_RUN";
        enforcement: "advisory" | "blocking";
        refuses_release: boolean;
        report_sha256: string;
        /** False when the audited dist is not this release's. */
        dist_matches: boolean;
        violations: number;
        undecided: number;
        reused: boolean;
      }
    | { status: "MISSING"; detail: string };
  deployment_probe?: {
    status: "PASS" | "NOT_RUN";
    report_sha256: string;
    not_run_reason?: string;
  };
  discoverability:
    | { status: string; contract_version: string; report_sha256: string }
    | { status: "MISSING"; detail: string };
}

/** The persisted performance report, as the performance-budget stage writes it. */
export interface PersistedPerformanceReport {
  schema: "website-bot.performance-report/v1";
  status: "PASS" | "BREACH" | "NOT_RUN";
  enforcement: "advisory" | "blocking";
  refuses_release: boolean;
  dist_digest: string;
  conditions_digest: string;
  reused: boolean;
}

/** The persisted accessibility report, as far as the record reads it. */
interface PersistedAccessibilityReport {
  status: "PASS" | "FAIL" | "UNDECIDED" | "NOT_RUN";
  enforcement: "advisory" | "blocking";
  refuses_release: boolean;
  summary: { violations: number; undecided_contrast: number; undecided_other: number };
  dist_digest: string;
  reused: boolean;
}

const read = (path: string): { text: string; json: unknown } | undefined => {
  if (!existsSync(path)) return undefined;
  const text = readFileSync(path, "utf8");
  return { text, json: JSON.parse(text) };
};

function accessibilityComponent(
  evidenceRoot: string,
  distDigest: string,
  reasons: string[],
): NonNullable<QualificationRecord["accessibility"]> {
  const file = read(resolve(evidenceRoot, ACCESSIBILITY_REPORT_FILE));
  if (!file) {
    reasons.push("accessibility: no report");
    return { status: "MISSING", detail: "no accessibility report for this build" };
  }
  const report = file.json as PersistedAccessibilityReport;
  const undecided = report.summary.undecided_contrast + report.summary.undecided_other;
  const matches = report.dist_digest === distDigest;
  if (!matches)
    reasons.push(
      `accessibility: audited dist ${report.dist_digest.slice(0, 12)} is not this release's ${distDigest.slice(0, 12)}`,
    );
  else if (report.status !== "PASS")
    reasons.push(
      `accessibility: ${report.status} (${report.enforcement}), ${report.summary.violations} violation(s), ${undecided} node(s) for a person to judge`,
    );
  return {
    status: report.status,
    enforcement: report.enforcement,
    refuses_release: report.refuses_release,
    report_sha256: sha256Text(file.text),
    dist_matches: matches,
    violations: report.summary.violations,
    undecided,
    reused: report.reused,
  };
}

export function qualificationRecord(inputs: {
  distDigest: string;
  evidenceRoot: string;
  deployment?: DeploymentEvidence;
}): QualificationRecord {
  const reasons: string[] = [];
  let hosting: QualificationRecord["hosting"];
  const host = read(resolve(inputs.evidenceRoot, HOSTING_REPORT_FILE));
  if (!host) {
    hosting = { status: "MISSING", findings: [] };
    reasons.push("hosting: no report");
  } else {
    const report = host.json as { status?: string; findings?: string[] };
    hosting = {
      status: report.status === "PASS" ? "PASS" : "FAIL",
      findings: report.findings ?? [],
      report_sha256: sha256Text(host.text),
    };
    if (hosting.status !== "PASS") reasons.push(`hosting: ${hosting.findings.join("; ")}`);
  }

  let performance: QualificationRecord["performance"];
  const perf = read(resolve(inputs.evidenceRoot, PERFORMANCE_REPORT_FILE));
  if (!perf) {
    performance = { status: "MISSING", detail: "no performance report for this build" };
    reasons.push("performance: no report");
  } else {
    const report = perf.json as PersistedPerformanceReport;
    performance = {
      status: report.status,
      enforcement: report.enforcement,
      refuses_release: report.refuses_release,
      report_sha256: sha256Text(perf.text),
      conditions_digest: report.conditions_digest,
      reused: report.reused,
    };
    if (report.dist_digest !== inputs.distDigest)
      reasons.push(
        `performance: measured dist ${report.dist_digest.slice(0, 12)} is not this release's ${inputs.distDigest.slice(0, 12)}`,
      );
    else if (report.status !== "PASS")
      reasons.push(`performance: ${report.status} (${report.enforcement})`);
  }

  const accessibility = accessibilityComponent(inputs.evidenceRoot, inputs.distDigest, reasons);

  let discoverability: QualificationRecord["discoverability"];
  const disc = read(resolve(inputs.evidenceRoot, "discoverability-report.json"));
  if (!disc) {
    discoverability = { status: "MISSING", detail: "no discoverability report for this build" };
    reasons.push("discoverability: no report");
  } else {
    const report = disc.json as { status?: string; contract_version?: string };
    discoverability = {
      status: String(report.status),
      contract_version: String(report.contract_version),
      report_sha256: sha256Text(disc.text),
    };
    if (report.status !== "PASS") reasons.push(`discoverability: ${String(report.status)}`);
  }

  const probe = inputs.deployment?.probe;
  if (probe && probe.status !== "PASS")
    reasons.push(
      `deployment probe: ${probe.status}${probe.notRunReason ? ` (${probe.notRunReason})` : ""}`,
    );

  return {
    schema: QUALIFICATION_SCHEMA,
    dist_digest: inputs.distDigest,
    status: reasons.length === 0 ? "qualified" : "not_qualified",
    reasons,
    hosting,
    performance,
    accessibility,
    ...(probe
      ? {
          deployment_probe: {
            status: probe.status,
            report_sha256: probe.reportSha256,
            ...(probe.notRunReason ? { not_run_reason: probe.notRunReason } : {}),
          },
        }
      : {}),
    discoverability,
  };
}

const SHA256 = /^[a-f0-9]{64}$/;

export function validateQualificationRecord(value: unknown): asserts value is QualificationRecord {
  const record = value as Partial<QualificationRecord> | undefined;
  if (!record || record.schema !== QUALIFICATION_SCHEMA)
    throw new Error("qualification record schema is invalid");
  if (!SHA256.test(String(record.dist_digest)))
    throw new Error("qualification record dist digest is invalid");
  if (record.status !== "qualified" && record.status !== "not_qualified")
    throw new Error("qualification record status is invalid");
  if (
    !Array.isArray(record.reasons) ||
    (record.status === "qualified") !== (record.reasons.length === 0)
  )
    throw new Error("qualification record reasons disagree with its status");
  // The finalizer decides on the reasons, so every component that did not pass must have one.
  const components: Array<[prefix: string, status: string | undefined, required: boolean]> = [
    ["hosting", record.hosting?.status, true],
    ["performance", record.performance?.status, true],
    ["accessibility", record.accessibility?.status, record.accessibility !== undefined],
    ["discoverability", record.discoverability?.status, true],
    ["deployment probe", record.deployment_probe?.status, record.deployment_probe !== undefined],
  ];
  for (const [prefix, status, required] of components) {
    if (!required) continue;
    if (typeof status !== "string")
      throw new Error(`qualification record has no ${prefix} component`);
    if (status !== "PASS" && !record.reasons.some((reason) => reason.startsWith(`${prefix}:`)))
      throw new Error(`qualification record gives no reason for ${prefix} ${status}`);
  }
}
