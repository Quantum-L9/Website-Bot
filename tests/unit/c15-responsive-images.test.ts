// L9_META: layer=test, role=c15_responsive_images, status=active, version=1.0.0
//
// Campaign 15 L3: the narrower renditions ImageOptimizer makes for an image reach the compiled
// site. deliveredImages carries them, the compile request ships each as a pinned opaque asset, and
// the compiler templates emit srcset and sizes with the legacy shell's logic, ported unchanged.
// The l9-showcase scene image is the committed witness: it ships 480w and 800w renditions beside
// the 1280w original, and its built page serves all three.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { srcsetFor as legacySrcsetFor } from "../../astro_template/src/lib/responsiveImage.js";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import type { ResolvedImageAsset } from "../../src/pipeline/evidence/ImageAssetManifest.js";
import {
  deliveredFiles,
  deliveredImages,
  deliveredImagesDocument,
  siteImageRegistry,
} from "../../src/realization/deliveredImages.js";

const ROOT = process.cwd();
const SHOWCASE = "realized/sce-gdr-02/l9-showcase";
const REALIZED_LIB = `../../${SHOWCASE}/src/lib/presentation.ts`;
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const asset = (overrides: Partial<ResolvedImageAsset> = {}) =>
  ({
    slotId: "hero",
    placement: "/:hero",
    source: "generated",
    disposition: "approved-client-owned",
    outputFileName: "hero.webp",
    altText: "A hero",
    width: 1280,
    height: 720,
    sha256: "a".repeat(64),
    absolutePath: "/staged/hero.webp",
    variants: [
      {
        width: 960,
        height: 540,
        fileName: "hero-960w.webp",
        byteLength: 2,
        sha256: "c".repeat(64),
      },
      {
        width: 640,
        height: 360,
        fileName: "hero-640w.webp",
        byteLength: 1,
        sha256: "b".repeat(64),
      },
    ],
    ...overrides,
  }) as unknown as ResolvedImageAsset;

test("the compiler's srcsetFor is the legacy shell's, byte for byte, on every shape", async () => {
  const { srcsetFor } = (await import(REALIZED_LIB)) as { srcsetFor: typeof legacySrcsetFor };
  const cases = [
    { src: "/images/a.webp", width: 1280 },
    { src: "/images/a.webp", width: 1280, variants: [] },
    {
      src: "/images/a.webp",
      width: 1280,
      variants: [
        { src: "/images/a-960w.webp", width: 960 },
        { src: "/images/a-640w.webp", width: 640 },
      ],
    },
    // A rendition at or above the original's width is never listed.
    { src: "/images/a.webp", width: 640, variants: [{ src: "/images/a-960w.webp", width: 960 }] },
  ];
  for (const image of cases) assert.equal(srcsetFor(image), legacySrcsetFor(image));
  assert.equal(
    srcsetFor(cases[2] as (typeof cases)[number]),
    "/images/a-640w.webp 640w, /images/a-960w.webp 960w, /images/a.webp 1280w",
  );
});

test("sizes mirror the stylesheet: inset caps at 44rem, beside takes half the row, else full", async () => {
  const { pictureSizes, SCENE_IMAGE_SIZES } = (await import(REALIZED_LIB)) as {
    pictureSizes: (treatment: string) => string;
    SCENE_IMAGE_SIZES: string;
  };
  const css = read(`${SHOWCASE}/src/styles/global.css`);
  assert.match(css, /\.picture-inset \{[^}]*max-width: 44rem/);
  assert.match(css, /\.scene-layer\.scene-image \{[^}]*width: calc\(100% \+ 12rem\)/);
  assert.equal(pictureSizes("inset"), "(min-width: 44rem) 44rem, 100vw");
  assert.equal(pictureSizes("beside"), "(min-width: 52.0625rem) 50vw, 100vw");
  assert.equal(pictureSizes("full_bleed"), "100vw");
  assert.equal(pictureSizes("anything-new"), "100vw", "never advertised narrower than it renders");
  assert.equal(SCENE_IMAGE_SIZES, "calc(100vw + 12rem)");
});

test("delivered images carry the renditions; the document and registry expose no staged path", () => {
  const [image] = deliveredImages([asset()]);
  assert.deepEqual(
    image?.variants?.map((v) => [v.src, v.width, v.absolutePath]),
    [
      ["/images/hero-640w.webp", 640, "/staged/hero-640w.webp"],
      ["/images/hero-960w.webp", 960, "/staged/hero-960w.webp"],
    ],
  );
  assert.deepEqual(
    deliveredFiles(image ? [image] : []).map((file) => file.src),
    ["/images/hero.webp", "/images/hero-640w.webp", "/images/hero-960w.webp"],
  );
  const document = JSON.stringify(deliveredImagesDocument("c", image ? [image] : []));
  assert.doesNotMatch(document, /absolutePath|\/staged\//);
  assert.deepEqual(siteImageRegistry(image ? [image] : [])["/:hero"]?.variants, [
    { src: "/images/hero-640w.webp", width: 640 },
    { src: "/images/hero-960w.webp", width: 960 },
  ]);
  const [plain] = deliveredImages([asset({ variants: undefined, source: "provided" })]);
  assert.equal(plain?.variants, undefined, "a client-provided file ships alone");
});

test("the showcase request pins every rendition the delivered-images document lists", () => {
  const document = JSON.parse(read("semantic/sce-gdr-02/l9-showcase.delivered-images.json")) as {
    images: Array<{
      src: string;
      sha256: string;
      variants?: Array<{ src: string; sha256: string }>;
    }>;
  };
  const request = parse(read("semantic/sce-gdr-02/l9-showcase.v1.compile-request.yaml")) as {
    outputs: Array<{ path: string; asset?: { path: string; digest: string } }>;
  };
  const files = document.images.flatMap((image) => [image, ...(image.variants ?? [])]);
  assert.equal(files.length, 3, "the original and two renditions");
  for (const file of files) {
    const output = request.outputs.find((o) => o.path === `public${file.src}`);
    assert.equal(output?.asset?.digest, `sha256:${file.sha256}`, file.src);
    assert.ok(existsSync(join(ROOT, `${SHOWCASE}/public${file.src}`)), `${file.src} is realized`);
  }
});

test("the built showcase serves the scene image with a srcset of all three files", {
  timeout: 900_000,
}, async () => {
  const work = mkdtempSync(join(tmpdir(), "c15-srcset-"));
  try {
    const built = await compilerPipeline({ root: ROOT, config: {} as never }).build(
      join(ROOT, SHOWCASE),
      join(work, "site"),
    );
    assert.ok("dist" in built, JSON.stringify(built));
    const dist = (built as { dist: string }).dist;
    const html = readFileSync(join(dist, "index.html"), "utf8");
    const img = /<img[^>]*class="scene-layer scene-image[^>]*>/.exec(html)?.[0] ?? "";
    assert.match(
      img,
      /srcset="\/images\/home-background-480w\.webp 480w, \/images\/home-background-800w\.webp 800w, \/images\/home-background\.webp 1280w"/,
    );
    assert.match(img, /sizes="calc\(100vw \+ 12rem\)"/);
    for (const file of [
      "home-background.webp",
      "home-background-480w.webp",
      "home-background-800w.webp",
    ])
      assert.ok(existsSync(join(dist, "images", file)), `${file} is in dist/`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
