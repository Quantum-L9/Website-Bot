// L9_META: layer=test, role=c15_responsive_images, status=active, version=1.0.0
//
// Campaign 15 L3: the narrower renditions ImageOptimizer makes for an image reach the compiled
// site. deliveredImages carries them, the compile request ships each as a pinned opaque asset, and
// the compiler templates emit srcset and sizes with the legacy shell's logic, ported unchanged.
// The l9-showcase scene image is the committed witness: it ships 480w and 800w renditions beside
// the 1280w original, and its built page serves all three. Two built pages are measured in Chromium:
// at every viewport the width `sizes` resolves to is at least the width the picture is drawn at.
import assert from "node:assert/strict";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
import { serveDirectory } from "../../src/validation/site-quality/extract-page.js";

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

test("sizes fall back to the viewport for a picture the stylesheet does not narrow", async () => {
  const lib = (await import(REALIZED_LIB)) as {
    pictureSizes: (
      image: { treatment: string; aspect?: string; edge?: string },
      file: { width: number; height: number },
      layout?: string,
    ) => string;
  };
  const file = { width: 1280, height: 720 };
  const pictureSizes = (treatment: string, layout?: string, image = {}) =>
    lib.pictureSizes({ treatment, ...image }, file, layout);
  assert.equal(pictureSizes("full_bleed"), "100vw");
  assert.equal(pictureSizes("anything-new"), "100vw", "never advertised narrower than it renders");
  // beside takes one column only where the stylesheet lays out columns, and never less than the
  // widest column a ratio gives it (two thirds of the row).
  assert.equal(pictureSizes("beside"), "100vw");
  assert.equal(pictureSizes("beside", "overlay"), "100vw");
  assert.match(pictureSizes("beside", "split"), /min\(66vw, .*\), 100vw$/);
  // A crop taller than the file enlarges it: a 16:9 file cropped to 4:5 is drawn 2.222 times wider.
  assert.match(
    pictureSizes("full_bleed", undefined, { aspect: "portrait" }),
    /^calc\(100vw \* 2\./,
  );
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

/** Builds a realized tree in a scratch directory and returns its dist. */
async function build(realized: string, work: string): Promise<string> {
  const built = await compilerPipeline({ root: ROOT, config: {} as never }).build(realized, work);
  assert.ok("dist" in built, JSON.stringify(built));
  return (built as { dist: string }).dist;
}

/** Phones, a tablet, and desktops on both sides of the content width. */
const VIEWPORTS = [
  { width: 320, height: 640, deviceScaleFactor: 2 },
  { width: 390, height: 844, deviceScaleFactor: 1 },
  { width: 390, height: 844, deviceScaleFactor: 2 },
  { width: 844, height: 390, deviceScaleFactor: 2 },
  { width: 1024, height: 768, deviceScaleFactor: 1 },
  { width: 1440, height: 900, deviceScaleFactor: 1 },
  { width: 1920, height: 1080, deviceScaleFactor: 1 },
] as const;

interface Drawn {
  viewport: string;
  /** The width the picture is painted at, which object-fit: cover can make wider than its box. */
  drawn: number;
  /** The width `sizes` resolved to: what the browser reports as the picture's natural width. */
  advertised: number;
  file: string;
}

/** Loads the home page at every viewport, uncached, and measures each picture. */
async function measure<Name extends string>(
  dist: string,
  pictures: Record<Name, string>,
): Promise<Record<Name, Drawn[]>> {
  const { chromium } = await import("playwright");
  const server = await serveDirectory(dist);
  const browser = await chromium.launch();
  try {
    const names = Object.keys(pictures) as Name[];
    const rows = Object.fromEntries(names.map((name) => [name, []])) as unknown as Record<
      Name,
      Drawn[]
    >;
    for (const { width, height, deviceScaleFactor } of VIEWPORTS) {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor });
      const page = await context.newPage();
      await page.goto(`${server.url}/`);
      for (const name of names) {
        const row = await page.evaluate<Omit<Drawn, "viewport">>(`(async () => {
          const image = document.querySelector(${JSON.stringify(pictures[name])});
          image.loading = "eager";
          await image.decode();
          const box = image.getBoundingClientRect();
          const ratio = image.getAttribute("width") / image.getAttribute("height");
          const cover = getComputedStyle(image).objectFit === "cover";
          return {
            drawn: cover ? Math.max(box.width, box.height * ratio) : box.width,
            advertised: image.naturalWidth,
            file: new URL(image.currentSrc).pathname,
          };
        })()`);
        rows[name].push({ viewport: `${width}x${height}@${deviceScaleFactor}`, ...row });
      }
      await context.close();
    }
    return rows;
  } finally {
    await browser.close();
    await server.close();
  }
}

/** The relation `sizes` owes the browser; a pixel covers the integer the browser reports. */
function assertNeverUnderstated(rows: Drawn[], picture: string): void {
  for (const row of rows)
    assert.ok(
      row.advertised + 1 >= row.drawn,
      `${picture} at ${row.viewport}: ${JSON.stringify(row)}`,
    );
}

test("the built showcase serves the scene image with a srcset of all three files, and sizes that cover the plane", {
  timeout: 900_000,
}, async () => {
  const work = mkdtempSync(join(tmpdir(), "c15-srcset-"));
  try {
    const dist = await build(join(ROOT, SHOWCASE), join(work, "site"));
    const html = readFileSync(join(dist, "index.html"), "utf8");
    const img = /<img[^>]*class="scene-layer scene-image[^>]*>/.exec(html)?.[0] ?? "";
    assert.match(
      img,
      /srcset="\/images\/home-background-480w\.webp 480w, \/images\/home-background-800w\.webp 800w, \/images\/home-background\.webp 1280w"/,
    );
    assert.match(img, /sizes="[^"]+"/);
    for (const file of [
      "home-background.webp",
      "home-background-480w.webp",
      "home-background-800w.webp",
    ])
      assert.ok(existsSync(join(dist, "images", file)), `${file} is in dist/`);
    const { scene } = await measure(dist, { scene: "img.scene-image" });
    assertNeverUnderstated(scene, "scene plane");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("a built section picture carries srcset and sizes that cover it, and a phone is sent a narrower file", {
  timeout: 900_000,
}, async () => {
  // replay-plumbing places an inset hero and a service picture beside the copy of a narrow_wide
  // split, and no run has delivered it any image. Its compiled tree is copied here with one bound
  // to each placement; the bytes are the showcase's, under two names so neither is served from the
  // other's cache entry.
  const work = mkdtempSync(join(tmpdir(), "c15-pictures-"));
  try {
    const tree = join(work, "tree");
    cpSync(join(ROOT, "realized/sce-gdr-02/replay-plumbing"), tree, { recursive: true });
    mkdirSync(join(tree, "public/images"), { recursive: true });
    const images = ["hero", "service"].map((role) => {
      const file = (suffix: string, width: number) => {
        const src = `/images/${role}${suffix}.webp`;
        copyFileSync(
          join(ROOT, `inputs/l9-showcase/assets/home-background${suffix}.webp`),
          join(tree, "public", src),
        );
        return { src, width, height: (width * 9) / 16, sha256: "0".repeat(64) };
      };
      return {
        ...file("", 1280),
        id: role,
        placement: `/:${role}`,
        alt: `The ${role} picture`,
        source: "generated",
        variants: [file("-480w", 480), file("-800w", 800)],
      };
    });
    const site = join(tree, "src/data/site.ts");
    const empty = "export const images: DeliveredImage[] = [];";
    const data = readFileSync(site, "utf8");
    assert.ok(data.includes(empty), "the compiled tree binds no image of its own");
    writeFileSync(
      site,
      data.replace(empty, `export const images: DeliveredImage[] = ${JSON.stringify(images)};`),
    );

    const dist = await build(tree, join(work, "site"));
    const html = readFileSync(join(dist, "index.html"), "utf8");
    const rows = await measure(dist, {
      hero: ".picture-inset img",
      service: ".picture-beside img",
    });
    for (const role of ["hero", "service"] as const) {
      const img = new RegExp(`<img[^>]*data-image-slot="/:${role}"[^>]*>`).exec(html)?.[0] ?? "";
      assert.ok(
        img.includes(
          `srcset="/images/${role}-480w.webp 480w, /images/${role}-800w.webp 800w, /images/${role}.webp 1280w"`,
        ),
        `${role}: ${img}`,
      );
      assert.match(img, /sizes="[^"]+"/, role);
      assertNeverUnderstated(rows[role], role);
      for (const phone of rows[role].filter((row) => /^(320|390)x\d+@2$/.test(row.viewport)))
        assert.equal(phone.file, `/images/${role}-800w.webp`, `${role} at ${phone.viewport}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("a phone is told the width a backdrop is drawn at there, not a full screen of it", async () => {
  const lib = (await import(REALIZED_LIB)) as {
    pictureSizes: (
      image: { treatment: string; narrow?: string; narrow_aspect?: string },
      file: { width: number; height: number },
      layout?: string,
    ) => string;
  };
  const file = { width: 1800, height: 1200 };
  const backdrop = (image = {}, layout?: string) =>
    lib.pictureSizes({ treatment: "backdrop", ...image }, file, layout);
  const screen = "max(100vw, 150vh)";
  // Above the copy, in a 4:3 box or in the box its own narrow aspect names.
  assert.equal(backdrop(), `(max-width: 52rem) calc(100vw * 1.125), ${screen}`);
  assert.equal(backdrop({ narrow_aspect: "wide" }), `(max-width: 52rem) 100vw, ${screen}`);
  // Below the copy, in a band of a set height, where the section opens with its copy.
  assert.match(backdrop({ narrow: "cover" }, "stack"), /^\(max-width: 52rem\) max\(100vw, .*38vh/);
  // Behind the copy: the section is as tall as its copy, so it keeps the allowance of a screen.
  assert.equal(backdrop({ narrow: "cover" }), screen);
});

test("a built backdrop never understates its width, and a phone is not sent the original", {
  timeout: 900_000,
}, async () => {
  const work = mkdtempSync(join(tmpdir(), "c15-backdrop-"));
  try {
    for (const narrow of ["stack", "cover"]) {
      const tree = join(work, narrow);
      cpSync(join(ROOT, "realized/sce-gdr-02/replay-plumbing"), tree, { recursive: true });
      mkdirSync(join(tree, "public/images"), { recursive: true });
      const file = (suffix: string, width: number) => {
        const src = `/images/hero${suffix}.webp`;
        copyFileSync(
          join(ROOT, `inputs/l9-showcase/assets/home-background${suffix}.webp`),
          join(tree, "public", src),
        );
        return { src, width, height: (width * 9) / 16, sha256: "0".repeat(64) };
      };
      const image = {
        ...file("", 1280),
        id: "hero",
        placement: "/:hero",
        alt: "The hero picture",
        source: "generated",
        variants: [file("-480w", 480), file("-800w", 800)],
      };
      const site = join(tree, "src/data/site.ts");
      let data = readFileSync(site, "utf8");
      for (const [from, to] of [
        [
          "export const images: DeliveredImage[] = [];",
          `export const images: DeliveredImage[] = ${JSON.stringify([image])};`,
        ],
        [
          '"image":{"role":"hero","treatment":"inset"}',
          `"image":{"role":"hero","treatment":"backdrop","narrow":"${narrow}"}`,
        ],
      ] as const) {
        assert.ok(data.includes(from), `the compiled tree has ${from}`);
        data = data.replace(from, to);
      }
      writeFileSync(site, data);
      const dist = await build(tree, join(work, `${narrow}-site`));
      const { hero } = await measure(dist, { hero: ".picture-backdrop img" });
      assertNeverUnderstated(hero, narrow);
      const phone = hero.find((row) => row.viewport === "390x844@1");
      assert.notEqual(phone?.file, "/images/hero.webp", `${narrow}: ${JSON.stringify(phone)}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
