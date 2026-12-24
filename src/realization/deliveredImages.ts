// L9_META: layer=realization, role=delivered_images, status=active, version=1.0.0
//
// Campaign 11 L6 6c (D-23 Q3): the images a compiler-realized site ships are this run's own
// approved images, never a committed list. One registry serves three readers, so they cannot
// disagree: the compile request's `website-bot.delivered-images/<client>` semantic input (the
// templates bind it), the opaque-asset outputs that copy each file into public/images/, and
// ctx.siteConfig.images, which ImageValidation and rendered-site validation read (gap G-02).
//
// Campaign 15 L3: an image also delivers the narrower renditions ImageOptimizer made for it
// (ResolvedImageAsset.variants), so the compiled <img> can carry a srcset and a phone does not
// download the desktop file. Each rendition is its own shipped file, pinned like the original.
import type { SiteImageEntry } from "../pipeline/BuildContext.js";
import {
  type ResolvedImageAsset,
  variantExtension,
  variantStagedPath,
} from "../pipeline/evidence/ImageAssetManifest.js";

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
  /** Narrower renditions for the <img srcset>, ascending by width (Campaign 15 L3). */
  variants?: DeliveredVariant[];
}

export interface DeliveredVariant {
  /** Public path in the realized site, "/images/<variant file name>". */
  src: string;
  width: number;
  height: number;
  sha256: string;
  /** The staged rendition beside the full-size file (variantStagedPath). */
  absolutePath: string;
  /** sha256 of the client file a rendition of a provided image was made from (ImageVariant). */
  derivedFrom?: string;
}

export type DeliveredImageRecord = Omit<DeliveredImage, "absolutePath" | "variants"> & {
  variants?: Array<Omit<DeliveredVariant, "absolutePath">>;
};

export interface DeliveredImagesDocument {
  schema: typeof DELIVERED_IMAGES_SCHEMA;
  client_id: string;
  images: DeliveredImageRecord[];
}

/** Every file the delivered images ship: each original, then its renditions. */
export function deliveredFiles(
  images: DeliveredImage[],
): Array<{ placement: string; src: string; sha256: string; absolutePath: string }> {
  return images.flatMap((image) => [
    {
      placement: image.placement,
      src: image.src,
      sha256: image.sha256,
      absolutePath: image.absolutePath,
    },
    ...(image.variants ?? []).map((variant) => ({
      placement: `${image.placement} ${variant.width}w`,
      src: variant.src,
      sha256: variant.sha256,
      absolutePath: variant.absolutePath,
    })),
  ]);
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
      ...(asset.variants?.length
        ? {
            variants: [...asset.variants]
              .filter((variant) => variant.width < asset.width)
              .sort((a, b) => a.width - b.width)
              .map((variant) => ({
                src: `/images/${variant.fileName}`,
                width: variant.width,
                height: variant.height,
                sha256: variant.sha256,
                absolutePath: variantStagedPath(
                  asset.absolutePath,
                  variant.width,
                  variantExtension(variant),
                ),
                ...(variant.derivedFrom ? { derivedFrom: variant.derivedFrom } : {}),
              })),
          }
        : {}),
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
    images: images.map(({ absolutePath: _path, variants, ...image }) => ({
      ...image,
      ...(variants?.length
        ? { variants: variants.map(({ absolutePath: _variantPath, ...variant }) => variant) }
        : {}),
    })),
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
        ...(image.variants?.length
          ? { variants: image.variants.map(({ src, width }) => ({ src, width })) }
          : {}),
      },
    ]),
  );
}
