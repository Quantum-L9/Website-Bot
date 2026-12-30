// L9_META: layer=pipeline, role=site_qualification_contract, status=active, version=1.0.0
//
// What a published site repository says of itself, for Core's check of generated sites
// (l9.site-qualification/v1): the source and the dist that passed this build's release checks, and
// the product and toolchain they came from. Core compares its own build with `dist_digest`.
//
// It is written when the site is published, which happens only after those checks, and only when the
// run built the canonical product: without it there is no product to name, and no file.
import type { BuildProof } from "./BuildProof.js";
import type { RealizationEvidence } from "./RealizationEvidence.js";

export const SITE_QUALIFICATION_PATH = ".l9/site-qualification.json";
export const SITE_QUALIFICATION_SCHEMA = "l9.site-qualification/v1";

/** Every field is required and no other is allowed. */
export interface SiteQualification {
  schema: typeof SITE_QUALIFICATION_SCHEMA;
  source_digest: string;
  dist_digest: string;
  artifact_manifest_sha256: string;
  compiler_version: string;
  authority_revision: string;
  node_version: string;
}

const HEX64 = /^[a-f0-9]{64}$/;
const FORMAT: Record<Exclude<keyof SiteQualification, "schema">, RegExp> = {
  source_digest: HEX64,
  dist_digest: /^sha256:[a-f0-9]{64}$/,
  artifact_manifest_sha256: HEX64,
  compiler_version: /^[A-Za-z0-9._+-]{1,64}$/,
  authority_revision: /^[a-f0-9]{40}$/,
  node_version: /^\d+\.\d+\.\d+$/,
};

/** The file's content, or undefined when the run has no canonical product or Node version to name. */
export function siteQualification(
  proof: Pick<BuildProof, "sourceDigest" | "distDigest" | "nodeVersion">,
  realization: Pick<RealizationEvidence, "compiler" | "product_build"> | undefined,
): SiteQualification | undefined {
  const product = realization?.product_build;
  if (!realization || !product || !proof.nodeVersion) return undefined;
  const document: SiteQualification = {
    schema: SITE_QUALIFICATION_SCHEMA,
    source_digest: proof.sourceDigest,
    dist_digest: `sha256:${proof.distDigest}`,
    artifact_manifest_sha256: product.artifact_manifest_sha256.replace(/^sha256:/, ""),
    compiler_version: realization.compiler.version,
    authority_revision: product.authority_revision,
    node_version: proof.nodeVersion,
  };
  for (const [field, format] of Object.entries(FORMAT))
    if (!format.test(document[field as keyof typeof FORMAT]))
      throw new Error(`site qualification: ${field} is not in the agreed form`);
  return document;
}
