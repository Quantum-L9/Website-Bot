// L9_META: layer=validation, role=judge_enforcement, status=active, version=1.0.0
//
// One setting decides what an LLM judge's verdict does to a run (ADR-0021):
//
//   advisory (default)  the blind judge and visual QA run and write their
//                       report; no verdict stops local-proof, publish-proof
//                       or a preview deployment.
//   blocking            a non-passing verdict stops the run before
//                       publication. Required for a production deployment.
//
// WEBSITE_BOT_BLIND_JUDGE_WAIVER is a deprecated alias that maps to advisory
// and records its reason. Setting both is a configuration error: two
// contradicting inputs are not reconciled silently (L9-UNKNOWN-001).
//
// Deterministic checks (rendered-site validation, the site-quality checker)
// are not judges and are not governed by this setting.

import { BuildError } from "../pipeline/BuildError.js";

export const JUDGE_ENFORCEMENT_ENV = "WEBSITE_BOT_JUDGE_ENFORCEMENT";
/** Deprecated: maps to advisory. Kept so existing environments keep working. */
export const DEPRECATED_BLIND_JUDGE_WAIVER_ENV = "WEBSITE_BOT_BLIND_JUDGE_WAIVER";
export const JUDGE_ENFORCEMENT_MODES = ["advisory", "blocking"] as const;
export type JudgeEnforcementMode = (typeof JUDGE_ENFORCEMENT_MODES)[number];

export interface JudgeEnforcement {
  mode: JudgeEnforcementMode;
  /** Where the mode came from. */
  source: "default" | "setting" | "deprecated_waiver";
  /** The configuration name that was read. */
  env_name: typeof JUDGE_ENFORCEMENT_ENV | typeof DEPRECATED_BLIND_JUDGE_WAIVER_ENV;
  /** Operator reason recorded by the deprecated waiver, if that is the source. */
  reason?: string;
  /** Present when the deprecated alias was the source. */
  deprecation?: string;
}

/** Resolve the setting from an environment. Throws on an invalid or contradicting value. */
export function resolveJudgeEnforcement(env: NodeJS.ProcessEnv): JudgeEnforcement {
  const raw = env[JUDGE_ENFORCEMENT_ENV]?.trim();
  const waiver = env[DEPRECATED_BLIND_JUDGE_WAIVER_ENV]?.trim() || undefined;
  if (raw) {
    if (!(JUDGE_ENFORCEMENT_MODES as readonly string[]).includes(raw))
      throw new BuildError(
        "VALIDATION_FAILED",
        `${JUDGE_ENFORCEMENT_ENV} must be ${JUDGE_ENFORCEMENT_MODES.join(" or ")}, received ${JSON.stringify(raw)}`,
      );
    if (waiver)
      throw new BuildError(
        "VALIDATION_FAILED",
        `${JUDGE_ENFORCEMENT_ENV}=${raw} and the deprecated ${DEPRECATED_BLIND_JUDGE_WAIVER_ENV} are both set; unset ${DEPRECATED_BLIND_JUDGE_WAIVER_ENV}`,
      );
    return {
      mode: raw as JudgeEnforcementMode,
      source: "setting",
      env_name: JUDGE_ENFORCEMENT_ENV,
    };
  }
  if (waiver)
    return {
      mode: "advisory",
      source: "deprecated_waiver",
      env_name: DEPRECATED_BLIND_JUDGE_WAIVER_ENV,
      reason: waiver,
      deprecation: `${DEPRECATED_BLIND_JUDGE_WAIVER_ENV} is deprecated; set ${JUDGE_ENFORCEMENT_ENV}=advisory instead (ADR-0021)`,
    };
  return { mode: "advisory", source: "default", env_name: JUDGE_ENFORCEMENT_ENV };
}

/**
 * The enforcement setting for this environment. This is the one reader of the
 * setting; each stage reads it once per run and records it in its report.
 */
export function judgeEnforcement(env: NodeJS.ProcessEnv = process.env): JudgeEnforcement {
  return resolveJudgeEnforcement(env);
}

/** One-line description for logs and readiness reasons. */
export function describeEnforcement(enforcement: JudgeEnforcement): string {
  const base = `judge enforcement ${enforcement.mode} (${enforcement.source})`;
  return enforcement.reason ? `${base}: ${enforcement.reason}` : base;
}
