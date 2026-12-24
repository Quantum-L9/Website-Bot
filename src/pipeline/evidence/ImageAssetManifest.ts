// L9_META: layer=pipeline, role=image_asset_evidence, status=active, version=1.0.0
//
// Final image-asset provenance. A ResolvedImageAsset is a fully inspected image
// staged on disk, ready for the assembler to copy into the Astro project. The
// ImageAssetManifest is the auxiliary provenance record for a build's images.
//
// Image evidence is intentionally OUTSIDE the mandatory release-evidence chain:
// text-only builds carry no image slots and must not fail for the absence of an
// image manifest. Presence of the copied files is already attested by the
// assembly manifest; this record adds source, hashes, dimensions, and cost.

import { basename, dirname, join } from "node:path";
import { sha256Text } from "./EvidenceCanonicalizer.js";

export type ImageSource = "provided" | "source-site" | "generated";

/** Provenance disposition — only client-owned assets may be republished. */
export type ReuseDisposition =
  | "approved-client-owned"
  | "reference-only"
  | "unknown-rights"
  | "rejected";

/**
 * A narrower rendition of a shipped image, for the <img srcset>. Produced only
 * for re-encoded (source-site and generated) rasters; a client-provided file is
 * published byte-for-byte and has none (build contract T08).
 */
export interface ImageVariant {
  width: number;
  height: number;
  /** File name relative to public/images/ in the generated site. */
  fileName: string;
  byteLength: number;
  sha256: string;
  /**
   * sha256 of the client file a rendition was made from. Set on the renditions of a
   * client-provided logo, whose own bytes are published unchanged (build contract T08), so a
   * rendition can be traced to the file it was derived from.
   */
  derivedFrom?: string;
}

/**
 * Variant file name in the site: `hero.webp` at 640w → `hero-640w.webp`. A rendition encoded in
 * another format than its original takes that format's extension: `logo.jpg` at 160w as webp →
 * `logo-160w.webp`.
 */
export function variantFileName(fileName: string, width: number, extension?: string): string {
  const dot = fileName.lastIndexOf(".");
  const stem = dot === -1 ? fileName : fileName.slice(0, dot);
  const suffix = extension
    ? `.${extension.replace(/^\./, "")}`
    : dot === -1
      ? ""
      : fileName.slice(dot);
  return `${stem}-${width}w${suffix}`;
}

/** Where a variant is staged: beside the staged full-size file, same naming rule. */
export function variantStagedPath(absolutePath: string, width: number, extension?: string): string {
  return join(dirname(absolutePath), variantFileName(basename(absolutePath), width, extension));
}

/** The extension a variant was written with, read from its site file name ("logo-160w.webp" → "webp"). */
export function variantExtension(variant: Pick<ImageVariant, "fileName">): string | undefined {
  const dot = variant.fileName.lastIndexOf(".");
  return dot === -1 ? undefined : variant.fileName.slice(dot + 1);
}

/** A fully inspected image staged for assembly into the generated site. */
export interface ResolvedImageAsset {
  slotId: string;
  placement: string;
  source: ImageSource;
  /** Absolute path to the staged file the assembler copies into public/images/. */
  absolutePath: string;
  /** File name (relative to public/images/) used in the generated site. */
  outputFileName: string;
  altText: string;
  mimeType: string;
  width: number;
  height: number;
  byteLength: number;
  sha256: string;
  /**
   * Digest of the input file when the shipped bytes were re-encoded (source-site
   * and generated images are optimised for their slot). Lets the gallery
   * recognise a photo already shown in a slot whose shipped digest differs.
   */
  originalSha256?: string;
  sourceUrl?: string;
  originalPath?: string;
  promptHash?: string;
  model?: string;
  estimatedCostUsd?: number;
  disposition: ReuseDisposition;
  provenanceWarnings: string[];
  /** Drawn as wide as the screen, whatever its role: held to the widest render profile. */
  spansScreen?: boolean;
  /** Narrower renditions for srcset, each staged at variantStagedPath(absolutePath, width). */
  variants?: ImageVariant[];
}

/** One image's provenance as recorded in the manifest (post-assembly). */
export interface ImageAssetEvidence {
  slotId: string;
  placement: string;
  source: ImageSource;
  sourceUrl?: string;
  originalPath?: string;
  outputPath: string;
  mimeType: string;
  width: number;
  height: number;
  byteLength: number;
  sha256: string;
  promptHash?: string;
  model?: string;
  estimatedCostUsd?: number;
  disposition: ReuseDisposition;
  provenanceWarnings: string[];
  /** The alt text shipped for this image, so a resumed build restores it. */
  altText?: string;
  spansScreen?: boolean;
  variants?: ImageVariant[];
}

export interface ImageAssetManifest {
  schema: "website-bot.image-asset-manifest/v1";
  buildId: string;
  clientId: string;
  generatedAt: string;
  assets: ImageAssetEvidence[];
  digest: string;
}

export function evidenceFromResolved(asset: ResolvedImageAsset): ImageAssetEvidence {
  return {
    slotId: asset.slotId,
    placement: asset.placement,
    source: asset.source,
    sourceUrl: asset.sourceUrl,
    originalPath: asset.originalPath,
    outputPath: `public/images/${asset.outputFileName}`,
    mimeType: asset.mimeType,
    width: asset.width,
    height: asset.height,
    byteLength: asset.byteLength,
    sha256: asset.sha256,
    promptHash: asset.promptHash,
    model: asset.model,
    estimatedCostUsd: asset.estimatedCostUsd,
    disposition: asset.disposition,
    provenanceWarnings: asset.provenanceWarnings,
    altText: asset.altText,
    ...(asset.spansScreen ? { spansScreen: true } : {}),
    ...(asset.variants?.length ? { variants: asset.variants } : {}),
  };
}

export function computeImageManifestDigest(assets: ImageAssetEvidence[]): string {
  const lines = [...assets]
    .sort((left, right) => left.placement.localeCompare(right.placement))
    .map((asset) => `${asset.placement}\0${asset.source}\0${asset.sha256}\0${asset.byteLength}\n`)
    .join("");
  return sha256Text(lines);
}

/**
 * `generatedAt` for this build's image manifest: when the build first
 * generated one. Image planning and generation re-run on every resume (they
 * are not resumable), and stamping each run's start time made an unchanged
 * manifest a new digest, so the assembler saw a changed input and the whole
 * build after it re-ran. Both stages of the first run used that run's start
 * time, so a re-run with the same assets writes byte-identical evidence.
 */
export function manifestGeneratedAt(
  buildId: string,
  runStartedAt: Date,
  prior: ImageAssetManifest | undefined,
): string {
  return prior?.buildId === buildId && prior.generatedAt
    ? prior.generatedAt
    : runStartedAt.toISOString();
}

export function buildImageAssetManifest(
  buildId: string,
  clientId: string,
  generatedAt: string,
  resolved: ResolvedImageAsset[],
): ImageAssetManifest {
  const assets = resolved.map(evidenceFromResolved);
  return {
    schema: "website-bot.image-asset-manifest/v1",
    buildId,
    clientId,
    generatedAt,
    assets,
    digest: computeImageManifestDigest(assets),
  };
}

const SHA256 = /^[a-f0-9]{64}$/;

export function validateImageAssetManifest(value: unknown): asserts value is ImageAssetManifest {
  if (!value || typeof value !== "object")
    throw new Error("image asset manifest must be an object");
  const manifest = value as Partial<ImageAssetManifest>;
  if (
    manifest.schema !== "website-bot.image-asset-manifest/v1" ||
    !manifest.buildId ||
    !manifest.clientId
  ) {
    throw new Error("image asset manifest identity is invalid");
  }
  if (!Array.isArray(manifest.assets))
    throw new Error("image asset manifest assets must be an array");
  const placements = new Set<string>();
  for (const asset of manifest.assets) {
    if (!asset.placement || placements.has(asset.placement))
      throw new Error(`invalid or duplicate placement: ${asset.placement}`);
    placements.add(asset.placement);
    if (!SHA256.test(asset.sha256)) throw new Error(`invalid sha256 for ${asset.placement}`);
    if (!Number.isInteger(asset.byteLength) || asset.byteLength < 0)
      throw new Error(`invalid byteLength for ${asset.placement}`);
  }
  if (computeImageManifestDigest(manifest.assets) !== manifest.digest) {
    throw new Error("image asset manifest digest does not match assets");
  }
}
