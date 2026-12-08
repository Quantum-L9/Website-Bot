// L9_META: layer=build_sandbox, role=presentation_evidence, status=active, version=1.0.0
//
// Presentation source and creative acceptance (ADR-0023 §5; operator decision
// OD-2, 2026-12-04). Every build records where its presentation came from:
//
// - `generated`: a model-generated body passed the sandbox and validators.
//   Creative acceptance is decided later by the distinctness and
//   accessibility gates (plan PR 3), so it is NOT_EVALUATED here.
// - `registry`: the fixed SectionRegistry rendered the routes. A spec may
//   declare `presentation.mode: registry`; the build then succeeds, is
//   recorded as `registry`, and fails creative acceptance by definition.
//
// - `compiled`: the L9 semantic compiler realized the source (Campaign 11 L6 6c, seam gap G-06),
//   bound to the realization record's compiler sha and output digest. Creative acceptance is
//   decided by independent verification (W7), so it is NOT_EVALUATED here.
//
// There is no silent fallback: a spec that declares `generated` and has no
// valid generated body fails the build. Nothing here can turn a registry
// render into a `generated` record.

export const PRESENTATION_EVIDENCE_SCHEMA = "website-bot.presentation-evidence/v1" as const;
export const PRESENTATION_MODES = ["generated", "registry"] as const;
export type PresentationMode = (typeof PRESENTATION_MODES)[number];

export interface PresentationEvidence {
  schema: typeof PRESENTATION_EVIDENCE_SCHEMA;
  /** What the spec declared, or null when it declared nothing. */
  declared_mode: PresentationMode | null;
  source: PresentationMode | "compiled";
  creative_acceptance: "FAIL" | "NOT_EVALUATED";
  reason: string;
  /** Present exactly when `source` is `compiled`. */
  realization?: { compiler_sha: string; output_digest: string };
}

export class PresentationModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PresentationModeError";
  }
}

/** The spec's declared `presentation.mode`, validated. */
export function declaredPresentationMode(spec: unknown): PresentationMode | null {
  const presentation = (spec as { presentation?: unknown } | null)?.presentation;
  if (presentation === undefined) return null;
  const mode = (presentation as { mode?: unknown } | null)?.mode;
  if (mode === undefined) return null;
  if (typeof mode !== "string" || !(PRESENTATION_MODES as readonly string[]).includes(mode))
    throw new PresentationModeError(
      `presentation.mode must be one of ${PRESENTATION_MODES.join(", ")}; received ${JSON.stringify(mode)}`,
    );
  return mode as PresentationMode;
}

/**
 * Decides the presentation record. `generatedBodyValid` is true only when a
 * generated tree was present AND passed the pre- and post-validators.
 */
export function presentationEvidence(input: {
  declaredMode: PresentationMode | null;
  generatedBodyPresent: boolean;
  generatedBodyValid: boolean;
  /** The verified compiler run that realized this source, when it was compiler-realized. */
  realization?: { compilerSha: string; outputDigest: string };
}): PresentationEvidence {
  const { declaredMode, generatedBodyPresent, generatedBodyValid, realization } = input;
  if (realization) {
    if (generatedBodyPresent || declaredMode !== null)
      throw new PresentationModeError(
        "a compiler-realized source carries no generated body and no presentation.mode; refusing an ambiguous build",
      );
    return {
      schema: PRESENTATION_EVIDENCE_SCHEMA,
      declared_mode: null,
      source: "compiled",
      creative_acceptance: "NOT_EVALUATED",
      reason:
        "realized by the pinned semantic compiler; acceptance is independent verification (W7)",
      realization: {
        compiler_sha: realization.compilerSha,
        output_digest: realization.outputDigest,
      },
    };
  }
  if (declaredMode === "registry") {
    if (generatedBodyPresent)
      throw new PresentationModeError(
        "presentation.mode is registry but the project carries a generated body; refusing an ambiguous build",
      );
    return {
      schema: PRESENTATION_EVIDENCE_SCHEMA,
      declared_mode: "registry",
      source: "registry",
      creative_acceptance: "FAIL",
      reason: "declared registry mode (OD-2): reported, and fails creative acceptance",
    };
  }
  if (generatedBodyPresent || declaredMode === "generated") {
    if (!generatedBodyPresent)
      throw new PresentationModeError(
        "presentation.mode is generated but no generated body exists; a preset is never substituted",
      );
    if (!generatedBodyValid)
      throw new PresentationModeError(
        "the generated body failed validation; a preset is never substituted",
      );
    return {
      schema: PRESENTATION_EVIDENCE_SCHEMA,
      declared_mode: declaredMode,
      source: "generated",
      creative_acceptance: "NOT_EVALUATED",
      reason: "generated body built in the sandbox and passed the validators",
    };
  }
  return {
    schema: PRESENTATION_EVIDENCE_SCHEMA,
    declared_mode: null,
    source: "registry",
    creative_acceptance: "FAIL",
    reason:
      "no generated body: the registry rendered the routes, recorded as such; fails creative acceptance",
  };
}
