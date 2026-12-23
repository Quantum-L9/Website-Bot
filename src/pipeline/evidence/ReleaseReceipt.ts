// L9_META: layer=pipeline, role=release_receipt_contract, status=active, version=2.2.0

import type { ExecutionMode } from "../BuildContext.js";
import type { EvidenceReference } from "./EvidenceReference.js";
import { validateEvidenceReference } from "./EvidenceReference.js";
import { type QualificationRecord, validateQualificationRecord } from "./Qualification.js";
import { type ReadinessLadder, validateReadinessLadder } from "./ReadinessLadder.js";

export type EvidenceGateStatus = "pending" | "passed" | "failed" | "skipped";
export type ReleaseReceiptStatus = "planned" | "partial" | "succeeded" | "failed";
export type ReleaseGate =
  | "assembly"
  | "local_build"
  | "github_publication"
  | "vercel_deployment"
  | "visual_qa"
  | "lead_capture";

export type LeadCaptureReceiptStatus =
  | "verified"
  | "not_configured"
  | "failed"
  | "skipped"
  | "unverified";

/**
 * Lead-capture proof carried by the receipt. `cta_rendered` records whether the
 * assembled site exposes a live primary CTA / form; it is only ever legitimate
 * on a release whose status is "verified".
 */
export interface LeadCaptureReceipt {
  status: LeadCaptureReceiptStatus;
  method: "test_submission" | "none";
  endpoint_origin?: string;
  http_status?: number;
  evidence_sha256?: string;
  checked_at?: string;
  cta_rendered: boolean;
  /**
   * The contact route's own action and what this build checked of it: never that a message is
   * delivered. Absent when the spec configures none, and on receipts written before it existed.
   */
  contact_action?: {
    kind: "embedded_form" | "email" | "none";
    evidence: string;
    evidence_sha256: string;
  };
}

export interface ReleaseReceipt {
  schema: "website-bot.release-receipt/v2";
  receipt_id: string;
  build_id: string;
  client_id: string;
  mode: ExecutionMode;
  status: ReleaseReceiptStatus;
  missing_gates: ReleaseGate[];
  evidence: {
    assembly: EvidenceReference;
    build?: EvidenceReference;
    publication?: EvidenceReference;
    deployment?: EvidenceReference;
    failure?: EvidenceReference;
    /** C11 L6 6c: the compiler run that realized this source (I01, I09). */
    realization?: EvidenceReference;
  };
  correlation: {
    source_digest: string;
    dist_digest?: string;
    commit_sha?: string;
    deployment_id?: string;
    /** The compiler's own output digest, present exactly when `evidence.realization` is. */
    realization_output_digest?: string;
    all_required_identities_match: boolean;
  };
  qa: {
    seo_baseline: EvidenceGateStatus;
    visual_qa: EvidenceGateStatus;
    /**
     * Judge enforcement in force when the receipt was finalized (ADR-0021).
     * Absent on receipts written before it existed: held to blocking.
     */
    judge_enforcement?: "advisory" | "blocking";
    /** Target of the deployment this receipt finalizes. Absent: held to production. */
    deployment_target?: "preview" | "production";
    /** Evidence path of the visual QA judge report (l9.judge-report/v1) for this build. */
    visual_qa_report?: string;
  };
  lead_capture?: LeadCaptureReceipt;
  /**
   * Campaign 15 L6: security, performance and discoverability evidence bound to the built dist.
   * Present whenever the build produced a dist; optional on read for receipts written before it.
   */
  qualification?: QualificationRecord;
  /**
   * Explicit readiness level per build. Every receipt this version writes
   * carries it; it stays optional on read so receipts persisted before it
   * existed still load (they simply record no ladder).
   */
  readiness?: ReadinessLadder;
  created_at: string;
  finalized_at?: string;
}

const SHA1 = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MODES = new Set<ExecutionMode>(["plan", "local-proof", "publish-proof", "end-to-end"]);
const STATUSES = new Set<ReleaseReceiptStatus>(["planned", "partial", "succeeded", "failed"]);
const GATES = new Set<ReleaseGate>([
  "assembly",
  "local_build",
  "github_publication",
  "vercel_deployment",
  "visual_qa",
  "lead_capture",
]);
const LEAD_STATUSES = new Set<LeadCaptureReceiptStatus>([
  "verified",
  "not_configured",
  "failed",
  "skipped",
  "unverified",
]);

function validateReceiptIdentity(receipt: Partial<ReleaseReceipt>): void {
  if (
    receipt.schema !== "website-bot.release-receipt/v2" ||
    !receipt.receipt_id ||
    !receipt.build_id ||
    !receipt.client_id
  ) {
    throw new Error("release receipt identity is invalid");
  }
  if (
    !MODES.has(receipt.mode as ExecutionMode) ||
    !STATUSES.has(receipt.status as ReleaseReceiptStatus)
  ) {
    throw new Error("release receipt mode or status is invalid");
  }
}

function validateReceiptGates(receipt: Partial<ReleaseReceipt>): void {
  if (
    !Array.isArray(receipt.missing_gates) ||
    receipt.missing_gates.some((gate) => !GATES.has(gate))
  ) {
    throw new Error("release receipt missing_gates is invalid");
  }
}

function validateReceiptEvidence(receipt: Partial<ReleaseReceipt>): void {
  if (!receipt.evidence?.assembly) throw new Error("release receipt assembly reference is missing");
  for (const reference of Object.values(receipt.evidence))
    if (reference) validateEvidenceReference(reference);
}

function validateReceiptCorrelation(receipt: Partial<ReleaseReceipt>): void {
  if (!receipt.correlation || !SHA256.test(String(receipt.correlation.source_digest))) {
    throw new Error("release receipt source correlation is invalid");
  }
  if (receipt.correlation.dist_digest && !SHA256.test(receipt.correlation.dist_digest))
    throw new Error("release receipt dist digest is invalid");
  if (receipt.correlation.commit_sha && !SHA1.test(receipt.correlation.commit_sha))
    throw new Error("release receipt commit is invalid");
  const realized = Boolean(receipt.evidence?.realization);
  const digest = receipt.correlation.realization_output_digest;
  if (realized !== (digest !== undefined) || (digest && !/^sha256:[a-f0-9]{64}$/.test(digest)))
    throw new Error("release receipt realization correlation is invalid");
}

function validateReceiptQa(receipt: Partial<ReleaseReceipt>): void {
  if (
    !receipt.qa ||
    !["pending", "passed", "failed", "skipped"].includes(String(receipt.qa.seo_baseline)) ||
    !["pending", "passed", "failed", "skipped"].includes(String(receipt.qa.visual_qa))
  ) {
    throw new Error("release receipt QA status is invalid");
  }
  const { judge_enforcement, deployment_target, visual_qa_report } = receipt.qa;
  if (judge_enforcement !== undefined && !["advisory", "blocking"].includes(judge_enforcement))
    throw new Error("release receipt judge enforcement is invalid");
  if (deployment_target !== undefined && !["preview", "production"].includes(deployment_target))
    throw new Error("release receipt deployment target is invalid");
  if (
    visual_qa_report !== undefined &&
    (typeof visual_qa_report !== "string" || !visual_qa_report.trim())
  )
    throw new Error("release receipt visual QA report reference is invalid");
}

function validateReceiptLeadCapture(receipt: Partial<ReleaseReceipt>): void {
  const lead = receipt.lead_capture;
  if (lead === undefined) return;
  if (!lead || typeof lead !== "object") throw new Error("release receipt lead_capture is invalid");
  if (!LEAD_STATUSES.has(lead.status) || !["test_submission", "none"].includes(lead.method))
    throw new Error("release receipt lead_capture status or method is invalid");
  if (typeof lead.cta_rendered !== "boolean")
    throw new Error("release receipt lead_capture.cta_rendered is invalid");
  if (lead.endpoint_origin !== undefined && !/^https:\/\/[^/?#]+$/.test(lead.endpoint_origin))
    throw new Error("release receipt lead_capture endpoint must be an HTTPS origin");
  if (lead.evidence_sha256 !== undefined && !SHA256.test(lead.evidence_sha256))
    throw new Error("release receipt lead_capture evidence digest is invalid");
  if (lead.checked_at !== undefined && Number.isNaN(Date.parse(lead.checked_at)))
    throw new Error("release receipt lead_capture checked_at is invalid");
  const contact = lead.contact_action;
  if (
    contact !== undefined &&
    (!["embedded_form", "email", "none"].includes(contact?.kind) ||
      !contact.evidence?.trim() ||
      !SHA256.test(contact.evidence_sha256))
  )
    throw new Error("release receipt lead_capture contact_action is invalid");
  if (lead.status === "verified" && (!lead.evidence_sha256 || lead.method !== "test_submission"))
    throw new Error("verified lead capture requires test-submission evidence");
  // A live CTA without verification can never be a clean release.
  if (lead.cta_rendered && lead.status !== "verified") {
    if (receipt.status === "succeeded")
      throw new Error("succeeded receipt cannot carry an unverified live lead form");
    if (!receipt.missing_gates?.includes("lead_capture"))
      throw new Error("unverified live lead form must be named as a missing lead_capture gate");
  }
}

function validateReceiptReadiness(receipt: Partial<ReleaseReceipt>): void {
  if (receipt.readiness === undefined) return;
  try {
    validateReadinessLadder(receipt.readiness);
  } catch (error) {
    throw new Error(`release receipt ${(error as Error).message}`);
  }
}

function validateReceiptTimestamps(receipt: Partial<ReleaseReceipt>): void {
  if (!receipt.created_at || Number.isNaN(Date.parse(receipt.created_at)))
    throw new Error("release receipt created_at is invalid");
  if (receipt.finalized_at && Number.isNaN(Date.parse(receipt.finalized_at)))
    throw new Error("release receipt finalized_at is invalid");
}

function validateReceiptStatusConsistency(receipt: Partial<ReleaseReceipt>): void {
  if (receipt.status === "succeeded") {
    if (receipt.mode !== "end-to-end" || (receipt.missing_gates?.length ?? 0) > 0)
      throw new Error("succeeded receipt requires end-to-end mode with no missing gates");
    if (!receipt.evidence?.build || !receipt.evidence.publication || !receipt.evidence.deployment) {
      throw new Error("succeeded receipt requires build, publication, and deployment references");
    }
    if (
      !receipt.correlation?.dist_digest ||
      !receipt.correlation.commit_sha ||
      !receipt.correlation.deployment_id ||
      !receipt.correlation.all_required_identities_match
    ) {
      throw new Error("succeeded receipt correlation is incomplete");
    }
    // ADR-0021: an advisory, preview receipt records visual QA as it is; a
    // receipt that does not say both is held to blocking and production.
    const recordedOnly =
      receipt.qa?.judge_enforcement === "advisory" && receipt.qa?.deployment_target === "preview";
    if (!recordedOnly && receipt.qa?.visual_qa !== "passed")
      throw new Error(
        "succeeded receipt requires passed visual QA under blocking judge enforcement or for production",
      );
  }
  if (receipt.status === "partial" && (receipt.missing_gates?.length ?? 0) === 0)
    throw new Error("partial receipt must name missing gates");
  if (receipt.status === "planned" && receipt.mode !== "plan")
    throw new Error("planned receipt requires plan mode");
  if (receipt.status === "failed" && !receipt.evidence?.failure)
    throw new Error("failed receipt requires failure evidence");
}

export function validateReleaseReceipt(value: unknown): asserts value is ReleaseReceipt {
  if (!value || typeof value !== "object") throw new Error("release receipt must be an object");
  const receipt = value as Partial<ReleaseReceipt>;
  validateReceiptIdentity(receipt);
  validateReceiptGates(receipt);
  validateReceiptEvidence(receipt);
  validateReceiptCorrelation(receipt);
  validateReceiptQa(receipt);
  validateReceiptLeadCapture(receipt);
  validateReceiptReadiness(receipt);
  if (receipt.qualification !== undefined) {
    validateQualificationRecord(receipt.qualification);
    if (
      receipt.correlation?.dist_digest !== undefined &&
      receipt.qualification.dist_digest !== receipt.correlation.dist_digest
    )
      throw new Error("release receipt qualification is bound to another dist");
  }
  validateReceiptTimestamps(receipt);
  validateReceiptStatusConsistency(receipt);
}
