// L9_META: layer=pipeline, role=source_ingestion_evidence, status=active, version=1.0.0
//
// Evidence models for source-site ingestion. These types preserve *what was
// observed* on a crawled source site before any interpretation into final
// assets. They are foundation contracts consumed by the (future) source-site
// crawler and the image asset planner; nothing here reaches out to the network.

/**
 * One content block observed in a crawled page's main content: a heading and
 * the paragraphs, list items and question/answer pairs that follow it until
 * the next heading. Header, nav, footer, forms, buttons, button-styled links
 * and the document <title> are excluded at extraction, so a block never carries
 * navigation or call-to-action text as body copy.
 */
export interface SourceContentBlock {
  /** Heading text; absent for copy that precedes the first heading. */
  heading?: string;
  /** 1–6 for a heading, 0 for the leading unheaded block. */
  level: number;
  paragraphs: string[];
  /** List items (<li>), in document order. */
  items: string[];
  /** Explicit Q/A pairs: a question heading, <summary> or <dt> and its answer. */
  qa: Array<{ question: string; answer: string }>;
}

/** A single crawled page, reduced to the structured signals later stages need. */
export interface IngestedPage {
  url: string;
  canonicalUrl?: string;
  title?: string;
  description?: string;
  headings: string[];
  textExcerpt?: string;
  bodyText?: string;
  phones?: string[];
  nav?: Array<{ href: string; label: string }>;
  /** Structured main-content blocks (absent on manifests from crawler < 1.2). */
  blocks?: SourceContentBlock[];
  screenshotPath?: string;
  depth: number;
}

/** Placement context captured for a discovered image, used by the planner to
 *  decide whether a candidate reads as a hero, logo, portrait, or decoration. */
export interface ImageDomContext {
  tagName: string;
  nearestSectionId?: string;
  nearestHeading?: string;
  nearbyText?: string;
  cssClasses: string[];
  isAboveFold: boolean;
  renderedWidth: number;
  renderedHeight: number;
}

/** A downloaded, inspected, and hashed source-site image candidate. */
export interface IngestedImage {
  id: string;
  sourceUrl: string;
  referringPageUrl: string;
  localPath: string;
  altText?: string;
  title?: string;
  surroundingText?: string;
  domContext?: ImageDomContext;
  mimeType: string;
  width: number;
  height: number;
  byteLength: number;
  sha256: string;
  provenance: "source-site";
}

/** A rejected candidate, retained with its reason rather than silently dropped. */
export interface RejectedImage {
  sourceUrl: string;
  referringPageUrl: string;
  reason: string;
}

export interface SourceSiteManifest {
  schema: "website-bot.source-site-manifest/v1";
  sourceUrl: string;
  crawledAt: string;
  crawlerVersion: string;
  pages: IngestedPage[];
  images: IngestedImage[];
  rejected: RejectedImage[];
  warnings: string[];
  /** Observed brand colors from crawled CSS. Design stage reuses these as-is. */
  palette?: {
    primary: string;
    secondary: string;
    accent: string;
    background: string;
    text: string;
  };
}

export function emptySourceSiteManifest(
  sourceUrl: string,
  crawlerVersion: string,
  crawledAt: string,
): SourceSiteManifest {
  return {
    schema: "website-bot.source-site-manifest/v1",
    sourceUrl,
    crawledAt,
    crawlerVersion,
    pages: [],
    images: [],
    rejected: [],
    warnings: [],
  };
}

/** An address the crawl requested and holds no page for. */
export interface UnreadPage {
  url: string;
  /** The HTTP status of the answer; absent when nothing answered. */
  status?: number;
}

/**
 * The crawler's warnings about addresses it holds no page for, and their readers. They are kept in
 * one place because the manifest records them as text only: a field of their own would change the
 * digested manifest, and a manifest cached from an earlier crawl would not carry it.
 */
export const pageFetchFailedWarning = (url: string, error: unknown): string =>
  `page fetch failed ${url}: ${String(error)}`;
export const pageSkippedWarning = (url: string, status: number): string =>
  `skipped non-HTML or error page ${url} (status ${status})`;
/** A same-site link the crawl policy never opens: a file, or a sign-in, cart, search or list page. */
export const pageNotOpenedWarning = (url: string): string => `linked page not opened ${url}`;
/** A requested address that answered with another one. The manifest's page holds only the second. */
export const pageMovedWarning = (from: string, to: string): string => `page moved ${from} to ${to}`;

/** Every address the crawl requested and could not take in, in crawl order. */
export function unreadPages(manifest: Pick<SourceSiteManifest, "warnings">): UnreadPage[] {
  return manifest.warnings.flatMap((warning): UnreadPage[] => {
    const skipped = /^skipped non-HTML or error page (\S+) \(status (\d+)\)$/.exec(warning);
    if (skipped) return [{ url: skipped[1] as string, status: Number(skipped[2]) }];
    const failed = /^page fetch failed (\S+): /.exec(warning);
    return failed ? [{ url: failed[1] as string }] : [];
  });
}

/** Every same-site link the crawl policy left unopened. */
export const unopenedPages = (manifest: Pick<SourceSiteManifest, "warnings">): string[] =>
  manifest.warnings.flatMap((warning) => /^linked page not opened (\S+)$/.exec(warning)?.[1] ?? []);

/** Every address the old site itself redirected, with where it went. */
export const movedPages = (
  manifest: Pick<SourceSiteManifest, "warnings">,
): Array<{ from: string; to: string }> =>
  manifest.warnings.flatMap((warning) => {
    const moved = /^page moved (\S+) to (\S+)$/.exec(warning);
    return moved ? [{ from: moved[1] as string, to: moved[2] as string }] : [];
  });

const SHA256 = /^[a-f0-9]{64}$/;

/** Assert an object is a structurally valid source-site manifest (persisted evidence). */
export function validateSourceSiteManifest(value: unknown): asserts value is SourceSiteManifest {
  if (!value || typeof value !== "object")
    throw new Error("source site manifest must be an object");
  const manifest = value as Partial<SourceSiteManifest>;
  if (
    manifest.schema !== "website-bot.source-site-manifest/v1" ||
    !manifest.sourceUrl ||
    !manifest.crawledAt ||
    !manifest.crawlerVersion
  ) {
    throw new Error("source site manifest identity is invalid");
  }
  if (
    !Array.isArray(manifest.pages) ||
    !Array.isArray(manifest.images) ||
    !Array.isArray(manifest.rejected) ||
    !Array.isArray(manifest.warnings)
  ) {
    throw new TypeError("source site manifest collections must be arrays");
  }
  for (const image of manifest.images) {
    if (image.provenance !== "source-site")
      throw new Error("source-site image provenance must be source-site");
    if (!SHA256.test(String(image.sha256)))
      throw new Error(`invalid sha256 for source-site image ${image.id}`);
    if (!Number.isInteger(image.byteLength) || image.byteLength < 0)
      throw new Error(`invalid byteLength for source-site image ${image.id}`);
  }
}
