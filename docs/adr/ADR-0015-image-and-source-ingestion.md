<!-- L9_META: layer=architecture, role=image_pipeline_adr, status=accepted, version=1.0.0 -->
# ADR-0015: Image and Source-Ingestion Pipeline

## Status
Accepted.

## Date
2026-08-14

## Context
Generated sites need logos, heroes, and Open Graph images. Text-only builds
must not fail because an image subsystem is absent. Provider SDKs (Gemini,
router-backed generation) must not leak into planning, assembly, or Astro
components.

## Decision
Website-Bot owns the path from source assets to rendered images:

```
source website → crawl/extract → asset inventory → map to placements
→ generate only missing images → copy into Astro → render & validate
```

1. **`DomainSpec.assets` is optional.** Text-only builds omit it and skip every
   image stage. Source inputs (`sourceSite`, `providedImages`) stay separate
   from slots (`imageSlots`). `preferredSources` order is
   `provided → source-site → generated`.
2. **Placement keys** are shared by the plan, resolved assets, and
   `siteConfig.images`: `global:logo`, `global:og-image`, `<routeSlug>:hero`
   (home is `/:hero`).
3. **Stages:** `source-site-ingestion` → `image-asset-planning` →
   `image-generation` (only `generated` plan entries) → `image-validation`.
   *(2026-12-30: `SiteAssemblerStage` is retired by ADR-0024. The compile request ships each image as
   a pinned output, and the templates place it.)*
   `SiteAssemblerStage` copies client-owned resolved images into
   `public/images/` and exposes them on `siteConfig.images`.
4. **Image evidence is outside the mandatory release chain.** Absence of an
   image manifest must not fail a text-only release.
5. **Provider isolation.** `src/services/images/ImageGenerator.ts` is the only
   generation boundary. CI uses `FakeImageGenerator`. Swapping adapters does
   not change the plan, assembly, or components.
6. **SSRF.** `src/ingestion/UrlPolicy.ts` rejects loopback, RFC1918,
   link-local, CGNAT, cloud metadata, and non-HTTP targets, and scopes the
   crawl to the seed host unless `allowSubdomains` is set. Spec load validates
   `sourceSite.url`.

## Amendment (2026-11-20) — responsive renditions, client-image bytes, alt text
- **srcset renditions.** Every re-encoded raster (source-site and generated)
  ships narrower renditions beside its full-size file: hero 640/960/1280w,
  content 480/800w, never at or above the shipped width; logos and the OG
  card get none. `ResolvedImageAsset.variants` records them, the assembler
  copies them, and Hero, Gallery and content sections render `srcset`/`sizes`
  only when they exist.
- **Client-provided images stay byte-identical.** No opt-in optimisation path
  is added: the client owns those bytes and build contract T08 pins them. A
  provided image therefore renders with a plain `src` and no renditions.
  Revisit only with an explicit operator decision that also amends T08.
- **Alt text describes the image.** A blueprint's `composition_guidance` is a
  production instruction: it goes to the generation brief's `composition`,
  never to alt text. Alt comes from, in order: the operator's slot alt, the
  provided image's alt, the harvested image's alt then title, or, for a
  generated image, the subject it was generated to show (derived from the
  business vertical and, for the hero, its locality). The last resort is the
  section-derived alt; a brief, slot id or file name is never alt text. The
  image manifest records the shipped alt so a resumed build restores it.

## Amendment (2026-12-23) — renditions of a client-provided logo (Campaign 15 wave 3)
Operator decision, 2026-12-23: a client logo gets smaller copies for small screens, and the
original is kept. This revisits the 2026-11-20 bullet "Client-provided images stay
byte-identical" for logos only, and amends T08 accordingly.
- **The client file is unchanged.** It is still published byte for byte under its own name, and
  T08 still pins those bytes. It stays the widest `srcset` candidate, so a screen that draws the
  mark large enough is still sent the client's own file.
- **Renditions are derived from it.** A client-provided raster in a logo slot also ships narrower
  renditions (160, 320 and 640 px wide; never as wide as the file), made by
  `providedLogoRenditions` in `ImageOptimizer`. They are WebP in the logo profile's byte cap, are
  the whole image scaled down, never cropped, and are not made from a vector or from a file that is
  already that narrow. Each rendition records the sha256 of the file it was made from
  (`ImageVariant.derivedFrom`).
- **T08 covers them.** The build-contract oracle (`renditionFindings`) refuses a rendition that does
  not name the client file it came from, is not narrower, changes the proportions, or is not the
  bytes its record pins.
- **A client lock reads as protecting the file.** Quantum AI Partners' spec says
  `locked_logo_bytes_must_not_change` and preserves `full_uncropped_locked_logo`. The locked file's
  bytes never change, and every rendition is the full uncropped logo. Photos and other provided
  images keep the 2026-11-20 rule: byte-identical, with no renditions.
- **Why.** The 348,237-byte locked logo was 72.5% of a QAP-v1 page, drawn at 38 px in the
  navigation (ADR-0025 correction, 2026-12-23). A phone now fetches its 5,630-byte rendition.

## Amendment (2026-12-27) — renditions of a client-provided photo
Operator decision, 2026-12-27: Website-Bot may ship smaller copies of client photos, keeping the
originals untouched. This ends the last part of the 2026-11-20 bullet "Client-provided images stay
byte-identical" that the 2026-12-23 amendment kept, "Photos and other provided images", and extends
T08 in the same way.
- **The client file is unchanged.** It is published byte for byte under its own name, T08 pins it, and
  it stays the widest `srcset` candidate.
- **Every client-provided raster gains copies**, made by `providedImageRenditions`: the widths its slot
  already uses for other pictures, plus the widest the slot is drawn at (hero 640, 960, 1280 and
  1920 px; content 480, 800 and 1280 px). Logo widths do not change. The share card has one size and
  gains none. Each copy is the whole picture scaled down, never cropped, and never as wide as the file.
- **T08 covers them** with the same `renditionFindings` as logos.
- **Measured on Scrap Management.** `/our-advantage` went from breaching to
  within budget: 328 KB and 1.6 s. The three pages that open with a photo still breach:
  702 to 908 KB against 512 KB, and 4.9 to 6.1 s against 1.8 s. The opening photo is a `backdrop`,
  whose `sizes` asks for a full-screen cover on a phone, where the stylesheet draws it at the width of
  the screen. So the phone is still sent the original. Correcting that is a change to the template
  every client shares, and is not made here.

## Amendment (2026-12-29) — a phone is told the width a backdrop is drawn at
The 2026-12-27 amendment left the opening photo's `sizes` open. The shared template now states, below
52rem, the box the stylesheet draws a backdrop in: above the copy, or the band under copy that opens
its section. A backdrop behind its copy keeps the allowance of a full screen, because its height
follows the copy. `tests/unit/c15-responsive-images.test.ts` measures both boxes in a browser.
- **Measured on the Scrap Management champion**, one run under ADR-0025's conditions. Home went from
  896 to 434 KB and from 6.1 to 3.4 s. The other two pages that open with a photo went from 694 to
  645 KB and from 712 to 641 KB, and from 5.0 to 4.7 s and from 5.1 to 4.7 s.
- **All three still breach 1.8 s, and two still breach 512 KB.** The browser now picks the right
  copy; what is left is the weight of the chosen photos and the two fonts preloaded ahead of them.
  No budget was changed.

## Consequences
- Image work cannot block a text-only factory run.
- Stages must not import provider SDKs; they call `ImageGenerator`.
- Crawl/download stays behind `UrlPolicy` on every request and redirect.

## Related Artifacts
- `src/stages/SourceSiteIngestionStage.ts`
- `src/stages/ImageAssetPlanningStage.ts`
- `src/stages/ImageGenerationStage.ts`
- `src/services/images/ImageGenerator.ts`
- `src/ingestion/UrlPolicy.ts`
- Archived source: `docs/archive/image-asset-pipeline.md`
