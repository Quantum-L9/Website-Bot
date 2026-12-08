// L9_META: layer=realization, role=accepted_release_rollback, status=active, version=1.0.0
//
// Campaign 11 lane L6 6c (seam-design.md section 9; DECISIONS D-13; COMPILER_NATIVE_INVARIANTS
// I05). Rollback restores a previously accepted, digest-verified release artifact. It never runs
// SiteAssemblerStage or any realizer, and it never regenerates a site: this module imports no
// stage. Restoring an accepted release is recovery, not authority to generate.

import { BuildError } from "../pipeline/BuildError.js";
import type { EvidenceKind } from "../pipeline/evidence/EvidenceReference.js";
import type { EvidenceStore } from "../pipeline/evidence/EvidenceStore.js";

/**
 * Every reason a rollback is refused (lane M5-G01; L7 E10, E14). Each reason has one stable code
 * and one owner: the stage that produced the evidence that no longer verifies, or the rollback
 * seam itself for a request it never serves.
 */
export const ROLLBACK_REFUSALS = {
  /** No finalized (`succeeded`) release exists, so there is nothing to restore. */
  ROLLBACK_NO_ACCEPTED_RELEASE: { owner: "release-receipt-finalizer", evidence: "release" },
  /** The release evidence chain or its correlated identities no longer agree. */
  ROLLBACK_DIGEST_MISMATCH: { owner: "release-receipt", evidence: "release" },
  /** The stored assembly manifest's bytes no longer match their recorded digest. */
  ROLLBACK_ASSEMBLY_EVIDENCE_TAMPERED: { owner: "compiler-realization", evidence: "assembly" },
  /** The stored build proof's bytes no longer match their recorded digest. */
  ROLLBACK_BUILD_EVIDENCE_TAMPERED: { owner: "site-build", evidence: "build" },
  /** The realization evidence the receipt names no longer verifies. */
  ROLLBACK_REALIZATION_EVIDENCE_TAMPERED: {
    owner: "compiler-realization",
    evidence: "realization",
  },
  /** The stored release receipt's bytes no longer match their recorded digest. */
  ROLLBACK_RECEIPT_TAMPERED: { owner: "release-receipt", evidence: "release" },
  /** A request to realize a site through legacy assembly under the name of rollback (D-13). */
  ROLLBACK_LEGACY_ASSEMBLER_REQUESTED: { owner: "rollback", evidence: undefined },
  /**
   * The evidence index itself cannot be read or no longer belongs to this run (not JSON, wrong
   * client, schema-invalid), so no evidence it records can be verified (AUDIT-C1).
   */
  ROLLBACK_EVIDENCE_INDEX_TAMPERED: { owner: "evidence-store", evidence: undefined },
} as const satisfies Record<string, { owner: string; evidence: EvidenceKind | undefined }>;

export type RollbackRefusalCode = keyof typeof ROLLBACK_REFUSALS;

/**
 * The one error every rollback refusal throws. It is a BuildError with code
 * LEGACY_REALIZATION_REFUSED, so pipeline policy is unchanged, and it carries the stable
 * `refusalCode` for its reason and the `owner` of the evidence (or request) it refuses.
 */
export class RollbackRefusedError extends BuildError {
  readonly refusalCode: RollbackRefusalCode;
  readonly owner: string;
  readonly evidence: EvidenceKind | undefined;

  constructor(refusalCode: RollbackRefusalCode, message: string, cause?: unknown) {
    const { owner, evidence } = ROLLBACK_REFUSALS[refusalCode];
    super("LEGACY_REALIZATION_REFUSED", message, false, {
      refusalCode,
      owner,
      ...(evidence ? { evidence } : {}),
    });
    this.name = "RollbackRefusedError";
    this.refusalCode = refusalCode;
    this.owner = owner;
    this.evidence = evidence;
    if (cause !== undefined) Object.defineProperty(this, "cause", { value: cause });
  }
}

/** Stored evidence whose recorded digest the bundle load checks, in chain order. */
const TAMPER_CHECKS: ReadonlyArray<[EvidenceKind, RollbackRefusalCode]> = [
  ["assembly", "ROLLBACK_ASSEMBLY_EVIDENCE_TAMPERED"],
  ["build", "ROLLBACK_BUILD_EVIDENCE_TAMPERED"],
  ["release", "ROLLBACK_RECEIPT_TAMPERED"],
];

/**
 * Names why the store refused to load an accepted release bundle. It only reads: each recorded
 * reference is re-verified against its bytes, and the first that no longer verifies is the
 * reason. With every digest intact the release is either not accepted or its chain is invalid.
 */
async function bundleRefusal(store: EvidenceStore, cause: unknown): Promise<RollbackRefusedError> {
  const detail = cause instanceof Error ? cause.message : String(cause);
  try {
    return await diagnoseBundleRefusal(store, cause, detail);
  } catch (indexError) {
    // The diagnosis re-reads the evidence index; if that read fails too, the index is the
    // evidence that no longer verifies.
    const reason = indexError instanceof Error ? indexError.message : String(indexError);
    return new RollbackRefusedError(
      "ROLLBACK_EVIDENCE_INDEX_TAMPERED",
      `the evidence index cannot be read or does not belong to this run (${reason}), so the release cannot be restored (${detail})`,
      cause,
    );
  }
}

async function diagnoseBundleRefusal(
  store: EvidenceStore,
  cause: unknown,
  detail: string,
): Promise<RollbackRefusedError> {
  for (const [kind, refusalCode] of TAMPER_CHECKS) {
    const reference = await store.referenceFor(kind);
    if (reference && !(await store.verifyReference(reference)))
      return new RollbackRefusedError(
        refusalCode,
        `${kind} evidence no longer matches its recorded digest, so the release cannot be restored (${detail})`,
        cause,
      );
  }
  const receipt = await store.readReleaseReceipt();
  if (receipt?.value.status !== "succeeded")
    return new RollbackRefusedError(
      "ROLLBACK_NO_ACCEPTED_RELEASE",
      `no accepted (succeeded) release exists to restore (${detail})`,
      cause,
    );
  return new RollbackRefusedError(
    "ROLLBACK_DIGEST_MISMATCH",
    `release ${receipt.value.receipt_id} does not verify, so it cannot be restored (${detail})`,
    cause,
  );
}

/** The coordinates of the accepted release that a rollback republishes. */
export interface RollbackTarget {
  receiptId: string;
  clientId: string;
  buildId: string;
  sourceDigest: string;
  distDigest?: string;
  commitSha?: string;
  deploymentId?: string;
  /** Present when the accepted release was compiler-realized. */
  realizationOutputDigest?: string;
}

/**
 * Resolves the accepted release to restore. Only a finalized (`succeeded`) receipt whose whole
 * evidence chain still verifies qualifies, and a compiler-realized release must still carry its
 * verified realization reference. Anything else is refused: there is nothing to regenerate.
 */
export async function resolveRollbackTarget(store: EvidenceStore): Promise<RollbackTarget> {
  let bundle: Awaited<ReturnType<EvidenceStore["loadValidatedReleaseBundle"]>>;
  try {
    bundle = await store.loadValidatedReleaseBundle({ requireStatus: "succeeded" });
  } catch (error) {
    throw error instanceof RollbackRefusedError ? error : await bundleRefusal(store, error);
  }
  const receipt = bundle.releaseReceipt;
  if (!bundle.validation.valid || !receipt.correlation.all_required_identities_match)
    throw new RollbackRefusedError(
      "ROLLBACK_DIGEST_MISMATCH",
      `release ${receipt.receipt_id} does not verify, so it cannot be restored`,
    );
  const realization = receipt.evidence.realization;
  if (realization && !(await store.verifyReference(realization)))
    throw new RollbackRefusedError(
      "ROLLBACK_REALIZATION_EVIDENCE_TAMPERED",
      `release ${receipt.receipt_id} names realization evidence that no longer verifies`,
    );
  return {
    receiptId: receipt.receipt_id,
    clientId: receipt.client_id,
    buildId: receipt.build_id,
    sourceDigest: receipt.correlation.source_digest,
    ...(receipt.correlation.dist_digest ? { distDigest: receipt.correlation.dist_digest } : {}),
    ...(receipt.correlation.commit_sha ? { commitSha: receipt.correlation.commit_sha } : {}),
    ...(receipt.correlation.deployment_id
      ? { deploymentId: receipt.correlation.deployment_id }
      : {}),
    ...(receipt.correlation.realization_output_digest
      ? { realizationOutputDigest: receipt.correlation.realization_output_digest }
      : {}),
  };
}

/**
 * The one answer to a request that would realize a site through legacy assembly and call it
 * rollback (L7 E10): refused. Rollback is resolveRollbackTarget, never a realizer run.
 */
export function refuseLegacyRealization(requestedBy: string): never {
  throw new RollbackRefusedError(
    "ROLLBACK_LEGACY_ASSEMBLER_REQUESTED",
    `${requestedBy}: legacy assembly realizes no new website and rollback never invokes it (D-13); restore an accepted release with resolveRollbackTarget`,
  );
}
