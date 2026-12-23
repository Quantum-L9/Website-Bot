// L9_META: layer=pipeline, role=error_taxonomy, status=active, version=4.1.0
export type BuildErrorCode =
  | "MISSING_INPUT"
  | "VALIDATION_FAILED"
  | "SPEC_LOAD_FAILED"
  | "UNKNOWN_RESOLUTION_BLOCKED"
  | "DESIGN_REASONING_FAILED"
  | "CONTENT_GENERATION_FAILED"
  | "CONTENT_VALIDATION_FAILED"
  | "SCHEMA_GENERATION_FAILED"
  | "PLACEHOLDER_CONTENT_DETECTED"
  | "PROVISIONING_FAILED"
  | "PROVISION_ROLLBACK_FAILED"
  | "SITE_ASSEMBLY_FAILED"
  | "COMPILER_REALIZATION_FAILED"
  | "LEGACY_REALIZATION_REFUSED"
  | "ASSEMBLY_PROOF_FAILED"
  | "BUILD_FAILED"
  | "BUILD_PROOF_STALE"
  | "SOURCE_PUBLISH_FAILED"
  | "SOURCE_PUBLISH_CONFLICT"
  | "SOURCE_PUBLISH_NO_PROOF"
  | "POSTHOG_INJECT_FAILED"
  | "VERCEL_DEPLOY_FAILED"
  | "VERCEL_POLL_TIMEOUT"
  | "DEPLOYMENT_CORRELATION_FAILED"
  | "DEPLOYMENT_COMMIT_MISMATCH"
  | "DEPLOYMENT_PROBE_FAILED"
  | "PERFORMANCE_BUDGET_FAILED"
  | "ACCESSIBILITY_AUDIT_FAILED"
  | "RELEASE_RECEIPT_INVALID"
  | "RELEASE_EVIDENCE_INCOMPLETE"
  | "EVIDENCE_STORE_FAILED"
  | "EVIDENCE_SCHEMA_INVALID"
  | "EVIDENCE_DIGEST_MISMATCH"
  | "EVIDENCE_REFERENCE_MISSING"
  | "EVIDENCE_CHAIN_INCOMPLETE"
  | "INTELLIGENCE_UNAVAILABLE"
  | "INTELLIGENCE_PARSE_FAILED"
  | "INTELLIGENCE_EVIDENCE_INCOMPLETE"
  | "BLUEPRINT_GATE_FAILED"
  | "BUILD_INTENT_REQUIRED"
  | "PLAN_MODE_UNSUPPORTED_FOR_REDESIGN"
  | "REDESIGN_PIPELINE_INCOMPLETE"
  | "COMPETITIVE_INTELLIGENCE_REQUIRED"
  | "COMPETITIVE_EVIDENCE_INCOMPLETE"
  | "DONOR_EVIDENCE_INCOMPLETE"
  | "DONOR_SCREENSHOT_INCOMPLETE"
  | "COMPETITIVE_LANDSCAPE_MISMATCH"
  | "SEO_CONTENT_BLUEPRINT_INVALID"
  | "ROUTE_SET_MISMATCH"
  | "CONTENT_REQUIREMENT_UNPLACED"
  | "CONTENT_CONTRACT_HASH_MISMATCH"
  | "STRUCTURED_CONTENT_LINEAGE_MISMATCH"
  | "FORBIDDEN_LLM_OPERATION"
  | "LEGACY_CONTENT_AUTHORITY_USED"
  | "VISUAL_ASSET_REQUIREMENT_UNSATISFIED"
  | "SOURCE_ASSET_REUSE_UNEXPLAINED"
  | "VISUAL_QA_REQUIRED"
  | "EVIDENCE_IDENTITY_MISMATCH"
  | "EVIDENCE_RESUME_CONFLICT"
  | "EVIDENCE_ARTIFACT_MISSING"
  | "SEO_BOT_UNREACHABLE"
  | "SEO_BOT_AUTH_FAILED"
  | "SEO_BOT_CAPABILITY_MISMATCH"
  | "SEO_BOT_CONTENT_REJECTED"
  | "SEO_BOT_BUDGET_EXHAUSTED"
  | "SEO_BOT_PROVIDER_FAILED"
  | "SEO_BOT_REQUEST_REJECTED"
  | "SEO_BOT_TIMEOUT"
  | "DESIGN_REFERENCE_UNACQUIRED"
  | "REDESIGN_ARTIFACT_INVALID"
  | "RENDERED_SITE_VALIDATION_FAILED"
  | "EVIDENCE_ARTIFACT_CORRUPT"
  | "EVIDENCE_CHAIN_INVALID"
  | "CHECKPOINT_INVALID"
  | "RESUME_REVERIFY_FAILED"
  | "RESUME_STATE_MISSING"
  | "RESUME_INPUT_CHANGED"
  | "BUDGET_EXCEEDED"
  | "HANDOFF_ACK_MISMATCH"
  | "SEO_BASELINE_FAILED"
  | "VISUAL_QA_FAILED"
  | "PRE_DEPLOY_JUDGE_BLOCKED"
  | "PRODUCTION_DEPLOY_JUDGE_UNMET"
  | "SITE_QUALITY_CHECK_FAILED"
  | "DISCOVERABILITY_FAILED"
  | "HANDOFF_EMIT_FAILED"
  | "LLM_CALL_FAILED"
  | "MEMORY_UNAVAILABLE"
  | "DB_ERROR"
  | "UNKNOWN";

export interface BuildErrorPolicy {
  owner: string;
  retry: "never" | "after-input-fix" | "bounded" | "external-reverify";
  redactEvidence: boolean;
  remediation: string;
}

const DEFAULT_POLICY: BuildErrorPolicy = {
  owner: "pipeline",
  retry: "after-input-fix",
  redactEvidence: true,
  remediation: "Inspect the sanitized failure evidence and repair the named input or stage.",
};

export const BUILD_ERROR_POLICIES: Partial<Record<BuildErrorCode, BuildErrorPolicy>> = {
  // Campaign 11 L6 6c: a compiler refusal or an unverifiable compiler is a typed stage failure.
  // There is no fallback to another realizer (COMPILER_NATIVE_INVARIANTS I05).
  COMPILER_REALIZATION_FAILED: {
    owner: "compiler-realization",
    retry: "after-input-fix",
    redactEvidence: false,
    remediation:
      "Read the compiler's typed failure (typed_failure, failing_pass_ref) in the failure evidence and fix the named semantic input, template or pin; a generic compiler gap goes to findings/compiler-gaps/ (D-18). Never realize through another mechanism.",
  },
  LEGACY_REALIZATION_REFUSED: {
    owner: "pipeline",
    retry: "never",
    redactEvidence: false,
    remediation:
      "Legacy assembly realizes no new website and rollback never invokes it (D-13). Restore an accepted, digest-verified release instead.",
  },
  DISCOVERABILITY_FAILED: {
    owner: "discoverability-gate",
    retry: "after-input-fix",
    redactEvidence: false,
    remediation:
      "Read discoverability-report.json, fix the site spec or the generated site so every contract check passes, then rebuild.",
  },
  BUILD_FAILED: {
    owner: "site-build",
    retry: "after-input-fix",
    redactEvidence: true,
    remediation:
      "Fix the generated Astro source, then rebuild from the persisted assembly evidence.",
  },
  PLACEHOLDER_CONTENT_DETECTED: {
    owner: "placeholder-scan",
    retry: "after-input-fix",
    redactEvidence: false,
    remediation:
      "Fix the spec field or regenerate the flagged section; the finding list names every source, pattern, and excerpt.",
  },
  SOURCE_PUBLISH_CONFLICT: {
    owner: "client-source-publish",
    retry: "external-reverify",
    redactEvidence: true,
    remediation: "Reconcile the client branch head before retrying publication.",
  },
  PRE_DEPLOY_JUDGE_BLOCKED: {
    owner: "pre-deploy-blind-judge",
    retry: "after-input-fix",
    redactEvidence: false,
    remediation:
      "Read the judge report named in the failure. This refusal happens only under WEBSITE_BOT_JUDGE_ENFORCEMENT=blocking (ADR-0021). FAIL: improve the candidate and rebuild. NOT_RUN or BLOCKED: provide DEEPSEEK_API_KEY and a reachable baseline, or run under WEBSITE_BOT_JUDGE_ENFORCEMENT=advisory, which records the verdict and continues (the deprecated WEBSITE_BOT_BLIND_JUDGE_WAIVER maps to advisory).",
  },
  PRODUCTION_DEPLOY_JUDGE_UNMET: {
    owner: "vercel-deploy",
    retry: "after-input-fix",
    redactEvidence: false,
    remediation:
      "A production deployment requires WEBSITE_BOT_JUDGE_ENFORCEMENT=blocking and passing blind-judge and visual QA verdicts for this build (ADR-0021). The failure names each missing condition; fix it and rebuild. Preview deployments are unaffected.",
  },
  SITE_QUALITY_CHECK_FAILED: {
    owner: "site-quality-check",
    retry: "after-input-fix",
    redactEvidence: false,
    remediation:
      "The built site failed the rendered-site quality checker (or could not be judged). Read the quality report named in the failure: each finding names the page, the check and the evidence. Fix the content or assembly and rebuild; there is no waiver.",
  },
  VERCEL_POLL_TIMEOUT: {
    owner: "vercel-deploy",
    retry: "external-reverify",
    redactEvidence: true,
    remediation:
      "Inspect the deployment in Vercel and resume only after its terminal state is known.",
  },
  EVIDENCE_DIGEST_MISMATCH: {
    owner: "evidence-store",
    retry: "never",
    redactEvidence: true,
    remediation:
      "Treat the artifact as corrupt, preserve it for forensics, and rebuild the affected evidence chain.",
  },
  EVIDENCE_REFERENCE_MISSING: {
    owner: "evidence-store",
    retry: "after-input-fix",
    redactEvidence: true,
    remediation: "Restore or regenerate the referenced evidence artifact.",
  },
  EVIDENCE_RESUME_CONFLICT: {
    owner: "pipeline-runner",
    retry: "external-reverify",
    redactEvidence: true,
    remediation: "Reverify provider state or begin a new build identity.",
  },
  DESIGN_REFERENCE_UNACQUIRED: {
    owner: "design-reference-acquisition",
    retry: "external-reverify",
    redactEvidence: false,
    remediation:
      "Every client-supplied design reference URL failed acquisition; the manifest names each URL and reason. Fix or replace the URLs (or author principles explicitly) and re-run.",
  },
  REDESIGN_ARTIFACT_INVALID: {
    owner: "redesign-intelligence",
    retry: "never",
    redactEvidence: true,
    remediation:
      "A persisted redesign intelligence artifact failed digest, integrity, identity, or lineage verification. Treat it as corrupt and start a new build identity.",
  },
  RENDERED_SITE_VALIDATION_FAILED: {
    owner: "rendered-site-validation",
    retry: "after-input-fix",
    redactEvidence: false,
    remediation:
      "The built site did not render correctly in a real browser; the validation report names every failing route, viewport, and check.",
  },
  BUDGET_EXCEEDED: {
    owner: "spend-ledger",
    retry: "after-input-fix",
    redactEvidence: false,
    remediation:
      "The build's cumulative spend would exceed its cap; build-economics.json names the class and amounts. Raise the cap deliberately (--budget-usd) and resume the same build, or stop.",
  },
  RESUME_STATE_MISSING: {
    owner: "pipeline-runner",
    retry: "never",
    redactEvidence: false,
    remediation:
      "The build has no persisted economics/checkpoint state to resume from; start a new build identity.",
  },
  RESUME_INPUT_CHANGED: {
    owner: "pipeline-runner",
    retry: "never",
    redactEvidence: false,
    remediation:
      "The spec, mode or intent differs from the one the build's completed stages were bound to; restore the original input or start a new build identity.",
  },
  SEO_BOT_CONTENT_REJECTED: {
    owner: "seo-bot",
    retry: "after-input-fix",
    redactEvidence: false,
    remediation:
      "SEO-Bot refused the request on content grounds (422). The failure names SEO-Bot's code, the failed requirements and unsupported claims, its run id and the provider-attempts path; fix the spec facts or contract they name, then resume.",
  },
  SEO_BOT_BUDGET_EXHAUSTED: {
    owner: "seo-bot",
    retry: "after-input-fix",
    redactEvidence: false,
    remediation:
      "SEO-Bot's own spend budget is exhausted (402). Raise SEO-Bot's budget deliberately, then resume; retrying unchanged cannot succeed.",
  },
  SEO_BOT_PROVIDER_FAILED: {
    owner: "seo-bot",
    retry: "bounded",
    redactEvidence: false,
    remediation:
      "SEO-Bot's upstream provider failed (502/503/504/429). Retryable: resume the build; the failure names the operation, batch, attempt and SEO-Bot run id.",
  },
  SEO_BOT_REQUEST_REJECTED: {
    owner: "seo-bot",
    retry: "after-input-fix",
    redactEvidence: false,
    remediation:
      "SEO-Bot rejected the request (4xx other than content or budget, or a 500 it did not classify). Read SEO-Bot's code and message in the failure and its provider attempts.",
  },
  SEO_BOT_TIMEOUT: {
    owner: "seo-bot",
    retry: "bounded",
    redactEvidence: false,
    remediation:
      "The SEO-Bot request named in the failure did not answer within its timeout. Check the SEO-Bot run for the build, then resume.",
  },
  MEMORY_UNAVAILABLE: {
    owner: "governed-memory",
    retry: "after-input-fix",
    redactEvidence: true,
    remediation:
      "L9_MEMORY_MODE=required and governed memory could not be used: the failure names the missing credential or the memory endpoint and operation that failed. Provide L9_MEMORY_TOKEN (or GRAPHITI_MCP_TOKEN) and a reachable L9_MEMORY_URL, or run with the default L9_MEMORY_MODE=optional, which records the outage and continues.",
  },
  HANDOFF_ACK_MISMATCH: {
    owner: "handoff-emitter",
    retry: "never",
    redactEvidence: true,
    remediation:
      "Reject activation and reconcile the SEO-Bot acknowledgement with the emitted contract.",
  },
};

export function buildErrorPolicy(code: BuildErrorCode): BuildErrorPolicy {
  return BUILD_ERROR_POLICIES[code] ?? DEFAULT_POLICY;
}

export class BuildError extends Error {
  constructor(
    public readonly code: BuildErrorCode,
    message: string,
    public readonly recoverable = false,
    public readonly context?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "BuildError";
  }
}
