// L9_META: layer=realization, role=delivered_images, status=active, version=1.0.0
//
// Campaign 11 L6 6c (D-23 Q3): the images a compiler-realized site ships are this run's own
// approved images, never a committed list. One registry serves three readers, so they cannot
// disagree: the compile request's `website-bot.delivered-images/<client>` semantic input (the
// templates bind it), the opaque-asset outputs that copy each file into public/images/, and
// ctx.siteConfig.images, which ImageValidation and rendered-site validation read (gap G-02).
import type { SiteImageEntry } from "../pipeline/BuildContext.js";
import type { ResolvedImageAsset } from "../pipeline/evidence/ImageAssetManifest.js";

export const DELIVERED_IMAGES_SCHEMA = "website-bot.delivered-images/v1";
export const DELIVERED_IMAGES_REF_PREFIX = "website-bot.delivered-images/";

export interface DeliveredImage {
  /** The image slot this image fills (the spec-declared slot id, D-23 Q2). */
  id: string;
  /** Placement key ("global:logo", "/:hero"). */
  placement: string;
  /** Public path in the realized site, "/images/<outputFileName>". */
  src: string;
  alt: string;
  width: number;
  height: number;
  source: SiteImageEntry["source"];
  /** sha256 of the shipped bytes (the opaque-asset output is pinned to it). */
  sha256: string;
  /** The staged file the opaque-asset output copies. */
  absolutePath: string;
}

export interface DeliveredImagesDocument {
  schema: typeof DELIVERED_IMAGES_SCHEMA;
  client_id: string;
  images: Array<Omit<DeliveredImage, "absolutePath">>;
}

/**
 * Only client-owned, approved assets are republished (the assembler's rule, buildImageRegistry):
 * reference-only or unknown-rights images never reach a generated site. Sorted by placement, so
 * the document is byte-stable for the same run evidence.
 */
export function deliveredImages(resolved: Iterable<ResolvedImageAsset>): DeliveredImage[] {
  return [...resolved]
    .filter((asset) => asset.disposition === "approved-client-owned")
    .map((asset) => ({
      id: asset.slotId,
      placement: asset.placement,
      src: `/images/${asset.outputFileName}`,
      alt: asset.altText,
      width: asset.width,
      height: asset.height,
      source: asset.source,
      sha256: asset.sha256,
      absolutePath: asset.absolutePath,
    }))
    .sort((a, b) => a.placement.localeCompare(b.placement));
}

export function deliveredImagesDocument(
  clientId: string,
  images: DeliveredImage[],
): DeliveredImagesDocument {
  return {
    schema: DELIVERED_IMAGES_SCHEMA,
    client_id: clientId,
    images: images.map(({ absolutePath: _path, ...image }) => image),
  };
}

/** ctx.siteConfig.images for a compiler-realized site: placement -> shipped image. */
export function siteImageRegistry(images: DeliveredImage[]): Record<string, SiteImageEntry> {
  return Object.fromEntries(
    images.map((image) => [
      image.placement,
      {
        src: image.src,
        alt: image.alt,
        width: image.width,
        height: image.height,
        source: image.source,
      },
    ]),
  );
}
