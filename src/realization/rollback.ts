// L9_META: layer=realization, role=accepted_release_rollback, status=active, version=1.0.0
//
// Campaign 11 lane L6 6c (seam-design.md section 9; DECISIONS D-13; COMPILER_NATIVE_INVARIANTS
// I05). Rollback restores a previously accepted, digest-verified release artifact. It never runs
// SiteAssemblerStage or any realizer, and it never regenerates a site: this module imports no
// stage. Restoring an accepted release is recovery, not authority to generate.

import { BuildError } from "../pipeline/BuildError.js";
import type { EvidenceStore } from "../pipeline/evidence/EvidenceStore.js";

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
  const bundle = await store.loadValidatedReleaseBundle({ requireStatus: "succeeded" });
  const receipt = bundle.releaseReceipt;
  if (!bundle.validation.valid || !receipt.correlation.all_required_identities_match)
    throw new BuildError(
      "LEGACY_REALIZATION_REFUSED",
      `release ${receipt.receipt_id} does not verify, so it cannot be restored`,
    );
  const realization = receipt.evidence.realization;
  if (realization && !(await store.verifyReference(realization)))
    throw new BuildError(
      "LEGACY_REALIZATION_REFUSED",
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
  throw new BuildError(
    "LEGACY_REALIZATION_REFUSED",
    `${requestedBy}: legacy assembly realizes no new website and rollback never invokes it (D-13); restore an accepted release with resolveRollbackTarget`,
  );
}
