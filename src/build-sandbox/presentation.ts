// L9_META: layer=build_sandbox, role=presentation_evidence, status=active, version=2.0.0
//
// Presentation source and creative acceptance. Every build records where its
// presentation came from:
//
// - `compiled`: the L9 semantic compiler realized the source (Campaign 11 L6 6c, seam gap G-06),
//   bound to the realization record's compiler sha and output digest. Creative acceptance is
//   decided by independent verification (W7), so it is NOT_EVALUATED here.
// - `registry`: a build that is not compiler-realized and declares nothing is recorded as the
//   legacy registry render, and fails creative acceptance by definition. That record retires
//   with the legacy assembler (M5-RET-ASM); it is never a fallback for a refused request.
//
// Retired (ADR-0024; Campaign 11 M5-RET-GEN, retirement plan entries M5-PRES, M5-SBS, M5-PREV):
// direct model-generated presentation (`presentation.mode: generated`, a `src/generated` body)
// and the declared `presentation.mode: registry`. A request for either fails closed with a typed
// PresentationModeError (code RETIRED_PRESENTATION_MODE or RETIRED_GENERATED_BODY). Nothing here
// falls back to registry assembly or substitutes a preset: the only realization path is the
// semantic compiler. No presentation mode is accepted any more.

import { existsSync } from "node:fs";
import { join } from "node:path";

export const PRESENTATION_EVIDENCE_SCHEMA = "website-bot.presentation-evidence/v1" as const;
/** Former `presentation.mode` values, recognised only so a request for one is refused by name. */
export const RETIRED_PRESENTATION_MODES = ["generated", "registry"] as const;
export type RetiredPresentationMode = (typeof RETIRED_PRESENTATION_MODES)[number];
/** The directory a model-generated presentation body used to occupy. Its presence is refused. */
export const RETIRED_GENERATED_BODY_DIR = join("src", "generated");

export type PresentationModeErrorCode =
  | "RETIRED_PRESENTATION_MODE"
  | "RETIRED_GENERATED_BODY"
  | "INVALID_PRESENTATION_MODE"
  | "AMBIGUOUS_PRESENTATION";

export interface PresentationEvidence {
  schema: typeof PRESENTATION_EVIDENCE_SCHEMA;
  /** Always null: no presentation mode is accepted. Kept for evidence-shape stability. */
  declared_mode: null;
  source: "registry" | "compiled";
  creative_acceptance: "FAIL" | "NOT_EVALUATED";
  reason: string;
  /** Present exactly when `source` is `compiled`. */
  realization?: { compiler_sha: string; output_digest: string };
}

export class PresentationModeError extends Error {
  readonly code: PresentationModeErrorCode;
  constructor(message: string, code: PresentationModeErrorCode) {
    super(message);
    this.name = "PresentationModeError";
    this.code = code;
  }
}

/**
 * The spec's declared `presentation.mode`. Returns null when nothing is declared and the retired
 * mode's name when one is requested (presentationEvidence refuses it); throws
 * INVALID_PRESENTATION_MODE for any other value.
 */
export function declaredPresentationMode(spec: unknown): RetiredPresentationMode | null {
  const presentation = (spec as { presentation?: unknown } | null)?.presentation;
  if (presentation === undefined) return null;
  const mode = (presentation as { mode?: unknown } | null)?.mode;
  if (mode === undefined) return null;
  if (typeof mode !== "string" || !(RETIRED_PRESENTATION_MODES as readonly string[]).includes(mode))
    throw new PresentationModeError(
      `presentation.mode is not accepted (every mode is retired; ADR-0024): received ${JSON.stringify(mode)}`,
      "INVALID_PRESENTATION_MODE",
    );
  return mode as RetiredPresentationMode;
}

/**
 * What a project at `outputDir` built from `spec` requests: a declared presentation mode and
 * whether it carries a retired generated body. presentationEvidence decides on it.
 */
export function presentationRequest(
  outputDir: string,
  spec: unknown,
): { declaredMode: RetiredPresentationMode | null; generatedBodyPresent: boolean } {
  return {
    declaredMode: declaredPresentationMode(spec),
    generatedBodyPresent: existsSync(join(outputDir, RETIRED_GENERATED_BODY_DIR)),
  };
}

/**
 * Decides the presentation record, or refuses the request with a typed PresentationModeError.
 * `generatedBodyValid` is no longer read: a generated body is refused whether or not it would
 * have passed the retired validators.
 */
export function presentationEvidence(input: {
  declaredMode: RetiredPresentationMode | null;
  generatedBodyPresent: boolean;
  /** Retired input, ignored: a generated body is refused regardless. */
  generatedBodyValid?: boolean;
  /** The verified compiler run that realized this source, when it was compiler-realized. */
  realization?: { compilerSha: string; outputDigest: string };
}): PresentationEvidence {
  const { declaredMode, generatedBodyPresent, realization } = input;
  if (realization && (generatedBodyPresent || declaredMode !== null))
    throw new PresentationModeError(
      "a compiler-realized source carries no generated body and no presentation.mode; refusing an ambiguous build",
      "AMBIGUOUS_PRESENTATION",
    );
  if (declaredMode !== null)
    throw new PresentationModeError(
      `presentation.mode ${declaredMode} is retired (ADR-0024): the semantic compiler is the only realization path; a preset or registry render is never substituted`,
      "RETIRED_PRESENTATION_MODE",
    );
  if (generatedBodyPresent)
    throw new PresentationModeError(
      `a generated presentation body (${RETIRED_GENERATED_BODY_DIR}) is retired (ADR-0024): refused, and a preset or registry render is never substituted`,
      "RETIRED_GENERATED_BODY",
    );
  if (realization)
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
  return {
    schema: PRESENTATION_EVIDENCE_SCHEMA,
    declared_mode: null,
    source: "registry",
    creative_acceptance: "FAIL",
    reason:
      "not compiler-realized: the legacy registry render is recorded as such and fails creative acceptance",
  };
}
