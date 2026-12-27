// L9_META: layer=test, role=c15_logo_renditions, status=active, version=1.0.0
//
// Campaign 15 wave 3 (ADR-0015 amendment 2026-12-23): a client-provided logo keeps its own bytes
// (T08) and gains narrower renditions derived from them. The brand mark carries a srcset with the
// client file as its widest candidate and sizes that never understate how wide the stylesheet draws
// the mark, so a phone fetches a small rendition and a screen that draws the mark large still gets
// the client's file.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { logoRenditions } from "../../scripts/c15/logo-renditions.js";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import type { ImageSlotSpec } from "../../src/pipeline/BuildContext.js";
import { variantStagedPath } from "../../src/pipeline/evidence/ImageAssetManifest.js";
import {
  PROVIDED_LOGO_RENDITION_WIDTHS,
  providedImageRenditions,
} from "../../src/services/images/ImageOptimizer.js";
import { ImageAssetPlanningStage } from "../../src/stages/ImageAssetPlanningStage.js";
import { loadBudgetConfig } from "../../src/validation/performance-budgets.js";
import { measurePerformance } from "../../src/validation/performance-measure.js";
import { discoverRoutes, serveDirectory } from "../../src/validation/site-quality/extract-page.js";
import { readAssembledSite, renditionFindings } from "../helpers/buildContractOracle.js";
import { realPng } from "../helpers/realImage.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

const ROOT = resolve(import.meta.dirname, "../..");
const LOCKED = "inputs/quantum_ai_partners/assets/quantum-ai-partners-logo-LOCKED.jpg";
const LOCKED_SHA256 = "0da4b5b16334950e2fc9bd955ca695b43644c15068761f76bb4e9baa51f89b02";
const QAP_VERSIONS = ["v1", "v2", "v3"] as const;
const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

test("a client logo gains renditions derived from it, scaled whole; its own bytes are untouched", async () => {
  const input = readFileSync(join(ROOT, LOCKED));
  assert.equal(sha256(input), LOCKED_SHA256, "the locked master never changes");
  const renditions = await providedImageRenditions(input, { id: "logo", placement: "global:logo" });
  assert.deepEqual(
    renditions.map(({ width, height, extension }) => ({ width, height, extension })),
    PROVIDED_LOGO_RENDITION_WIDTHS.map((width) => ({ width, height: width, extension: "webp" })),
    "every width below the file's own, the square logo kept square",
  );
  for (const rendition of renditions) assert.ok(rendition.byteLength <= 120_000);
  assert.equal(sha256(input), LOCKED_SHA256, "making renditions does not touch the input");

  const small = await providedImageRenditions(realPng(150, 60), {
    id: "logo",
    placement: "global:logo",
    aspectRatio: "1:1",
  });
  assert.deepEqual(small, [], "a logo narrower than every rendition gets none");
  const wide = await providedImageRenditions(realPng(800, 200), {
    id: "logo",
    placement: "global:logo",
    aspectRatio: "1:1",
  });
  assert.deepEqual(
    wide.map(({ width, height }) => `${width}x${height}`),
    ["160x40", "320x80", "640x160"],
    "never cropped to the slot's aspect ratio: the full logo, scaled",
  );
});

test("QAP's committed renditions are what the locked logo makes, and its documents pin them", async () => {
  const work = mkdtempSync(join(tmpdir(), "c15-logo-"));
  try {
    const made = await logoRenditions(join(ROOT, LOCKED), work, "locked-quantum-logo");
    const document = JSON.parse(
      readFileSync(
        join(ROOT, "semantic/sce-gdr-02/quantumaipartners_com.delivered-images.json"),
        "utf8",
      ),
    ) as { images: Array<{ placement: string; sha256: string; variants?: unknown[] }> };
    const logo = document.images.find((image) => image.placement === "global:logo");
    assert.equal(logo?.sha256, LOCKED_SHA256, "the delivered logo is the locked master");
    assert.deepEqual(
      logo?.variants,
      made.map(({ src, width, height, sha256: digest, derivedFrom }) => ({
        src,
        width,
        height,
        sha256: digest,
        derivedFrom,
      })),
    );
    for (const rendition of made) {
      const committed = join(ROOT, "inputs/quantum_ai_partners/assets", rendition.src.slice(8));
      assert.ok(readFileSync(committed).equals(rendition.bytes), `${committed} is reproducible`);
      assert.equal(rendition.derivedFrom, LOCKED_SHA256);
    }
    for (const version of QAP_VERSIONS) {
      const request = parse(
        readFileSync(
          join(ROOT, `semantic/sce-gdr-02/quantumaipartners_com.${version}.compile-request.yaml`),
          "utf8",
        ),
      ) as { outputs: Array<{ path: string; asset?: { path: string; digest: string } }> };
      const pinned = (path: string) =>
        request.outputs.find((output) => output.path === path)?.asset;
      assert.deepEqual(pinned("public/images/locked-quantum-logo.jpg"), {
        path: LOCKED,
        digest: `sha256:${LOCKED_SHA256}`,
      });
      for (const rendition of made)
        assert.deepEqual(pinned(`public${rendition.src}`), {
          path: `inputs/quantum_ai_partners/assets${rendition.src.slice(7)}`,
          digest: `sha256:${rendition.sha256}`,
        });
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("image planning gives a provided logo and a provided photo renditions of the untouched file", async () => {
  const source = mkdtempSync(join(tmpdir(), "c15-provided-"));
  const logoBytes = realPng(512, 512);
  writeFileSync(join(source, "logo.png"), logoBytes);
  const heroBytes = realPng(2000, 1500);
  writeFileSync(join(source, "hero.png"), heroBytes);
  const heroSlot: ImageSlotSpec = {
    id: "home-hero",
    placement: "/:hero",
    required: true,
    aspectRatio: "16:9",
  };
  const logoSlot: ImageSlotSpec = { id: "site-logo", placement: "global:logo", required: true };
  const ctx = fixtureContext({
    assets: {
      imageSlots: [heroSlot, logoSlot],
      providedImages: [
        {
          id: "hero-img",
          path: join(source, "hero.png"),
          intendedPlacement: "/:hero",
          altText: "Crew",
        },
        {
          id: "logo-img",
          path: join(source, "logo.png"),
          intendedPlacement: "global:logo",
          altText: "Logo",
        },
      ],
    },
  });
  try {
    await new ImageAssetPlanningStage({ compilerRealization: true }).run(ctx);
    const logo = ctx.resolvedImages?.get("global:logo");
    assert.ok(logo);
    assert.ok(readFileSync(logo.absolutePath).equals(logoBytes), "the client file is staged as is");
    assert.equal(logo.sha256, sha256(logoBytes));
    assert.deepEqual(
      logo.variants?.map(({ width, fileName, derivedFrom }) => ({ width, fileName, derivedFrom })),
      [160, 320].map((width) => ({
        width,
        fileName: `site-logo-${width}w.webp`,
        derivedFrom: sha256(logoBytes),
      })),
    );
    for (const variant of logo.variants ?? [])
      assert.ok(existsSync(variantStagedPath(logo.absolutePath, variant.width, "webp")));
    // Operator decision 2026-12-27 (ADR-0015): a client photo gains smaller copies as well.
    const hero = ctx.resolvedImages?.get("/:hero");
    assert.ok(hero);
    assert.ok(readFileSync(hero.absolutePath).equals(heroBytes), "the photo is staged as is");
    assert.deepEqual(
      hero.variants?.map(({ width, height, derivedFrom }) => ({ width, height, derivedFrom })),
      [
        [640, 480],
        [960, 720],
        [1280, 960],
        [1920, 1440],
      ].map(([width, height]) => ({ width, height, derivedFrom: sha256(heroBytes) })),
      "whole at every width, though the slot asks for 16:9",
    );
  } finally {
    cleanupContext(ctx);
    rmSync(source, { recursive: true, force: true });
    rmSync(resolve("build", "assets", ctx.clientId, ctx.buildId), { recursive: true, force: true });
  }
});

test("the committed Scrap Management photos carry T08-valid copies, and a share card none", async () => {
  const record = JSON.parse(
    readFileSync(
      join(ROOT, "semantic/c16/scrapmanagement_com.champion.delivered-images.json"),
      "utf8",
    ),
  ) as {
    images: Array<{
      src: string;
      width: number;
      height: number;
      sha256: string;
      variants?: Array<{
        src: string;
        width: number;
        height: number;
        derivedFrom: string;
        sha256: string;
      }>;
    }>;
  };
  for (const image of record.images) {
    assert.ok(image.variants?.length, `${image.src} has copies`);
    for (const copy of image.variants ?? []) {
      assert.equal(copy.derivedFrom, image.sha256, `${copy.src} names the client file`);
      assert.ok(copy.width < image.width, `${copy.src} is narrower`);
      const whole = Math.round((copy.width * image.height) / image.width);
      assert.ok(Math.abs(copy.height - whole) <= 1, `${copy.src} is uncropped`);
      const kept = join(ROOT, "semantic/c16/images", `scrapmanagement_com.${copy.src.slice(8)}`);
      assert.equal(sha256(readFileSync(kept)), copy.sha256, `${copy.src} is the recorded bytes`);
    }
  }
  const card = { id: "og", placement: "global:og-image" };
  assert.deepEqual(await providedImageRenditions(realPng(2000, 1050), card), []);
});

test("T08 accepts QAP's renditions and refuses one that is not derived from the locked file", () => {
  const tree = join(ROOT, "realized/sce-gdr-02/quantumaipartners_com.v1");
  const site = readAssembledSite(tree, ["/"]);
  const logo = site.images["global:logo"];
  assert.ok(logo?.variants?.length, "the compiled site delivers the renditions");
  assert.deepEqual(renditionFindings(site, "global:logo", logo, LOCKED_SHA256), []);

  const variants = logo.variants ?? [];
  const first = variants[0] as NonNullable<typeof logo.variants>[number];
  const refused = (changed: typeof first, setup?: (dir: string) => void) => {
    const dir = mkdtempSync(join(tmpdir(), "c15-t08-"));
    try {
      cpSync(join(tree, "public"), join(dir, "public"), { recursive: true });
      setup?.(dir);
      const entry = { ...logo, variants: [changed, ...variants.slice(1)] };
      return renditionFindings(
        { ...site, outputDir: dir },
        "global:logo",
        entry,
        LOCKED_SHA256,
      ).map((finding) => `${finding.id} ${finding.actual}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  assert.match(
    refused({ ...first, derivedFrom: "f".repeat(64) }).join(),
    /^T08 .* is derived from ffffffffffff/,
  );
  assert.match(refused({ ...first, derivedFrom: undefined }).join(), /^T08 .* no recorded file/);
  assert.match(refused({ ...first, width: logo.width }).join(), /^T08 .* is not narrower/);
  assert.match(
    refused({ ...first, height: first.height + 9 }).join(),
    /^T08 .* changes the proportions/,
  );
  assert.match(
    refused(first, (dir) => writeFileSync(join(dir, "public", first.src), "another image")).join(),
    /^T08 .* is not the bytes its record pins/,
  );
});

async function build(tree: string, work: string): Promise<string> {
  const built = await compilerPipeline({ root: ROOT, config: {} as never }).build(tree, work);
  assert.ok("dist" in built, JSON.stringify(built));
  return (built as { dist: string }).dist;
}

/** Phones, a landscape phone, and desktops at one and two device pixels. */
const VIEWPORTS = [
  { width: 320, height: 640, deviceScaleFactor: 2 },
  { width: 390, height: 844, deviceScaleFactor: 3 },
  { width: 412, height: 823, deviceScaleFactor: 2.625 },
  { width: 844, height: 390, deviceScaleFactor: 2 },
  { width: 1024, height: 768, deviceScaleFactor: 1 },
  { width: 1440, height: 900, deviceScaleFactor: 2 },
  { width: 2560, height: 1440, deviceScaleFactor: 2 },
] as const;

interface MarkRow {
  page: string;
  mark: string;
  drawn: number;
  /** The width `sizes` resolved to: what the browser reports as the picture's natural width. */
  advertised: number;
  file: string;
}

/** Every visible brand mark on every route, at every viewport, uncached. */
async function marks(dist: string): Promise<MarkRow[]> {
  const { chromium } = await import("playwright");
  const server = await serveDirectory(dist);
  const browser = await chromium.launch();
  const rows: MarkRow[] = [];
  try {
    for (const { width, height, deviceScaleFactor } of VIEWPORTS)
      for (const route of discoverRoutes(dist)) {
        const context = await browser.newContext({
          viewport: { width, height },
          deviceScaleFactor,
        });
        const page = await context.newPage();
        await page.goto(`${server.url}${route}`);
        const found = await page.evaluate<Array<Omit<MarkRow, "page">>>(`(async () => {
          const rows = [];
          for (const image of document.querySelectorAll(".mark img")) {
            await image.decode().catch(() => {});
            const box = image.getBoundingClientRect();
            if (box.width === 0) continue; // hidden at this width
            rows.push({
              mark: image.closest(".mark").className,
              drawn: box.width,
              advertised: image.naturalWidth,
              file: new URL(image.currentSrc).pathname,
            });
          }
          return rows;
        })()`);
        for (const row of found)
          rows.push({ page: `${route} ${width}x${height}@${deviceScaleFactor}`, ...row });
        await context.close();
      }
    return rows;
  } finally {
    await browser.close();
    await server.close();
  }
}

test("the built mark never understates its width; a phone gets a rendition, a large mark the client's file", {
  timeout: 1_500_000,
}, async () => {
  for (const version of QAP_VERSIONS) {
    const work = mkdtempSync(join(tmpdir(), `c15-mark-${version}-`));
    try {
      const dist = await build(
        join(ROOT, `realized/sce-gdr-02/quantumaipartners_com.${version}`),
        join(work, "site"),
      );
      const html = readFileSync(join(dist, "index.html"), "utf8");
      assert.match(
        html,
        /srcset="\/images\/locked-quantum-logo-160w\.webp 160w, \/images\/locked-quantum-logo-320w\.webp 320w, \/images\/locked-quantum-logo-640w\.webp 640w, \/images\/locked-quantum-logo\.jpg 1254w"/,
        `${version}: the client file is the widest candidate`,
      );
      const rows = await marks(dist);
      assert.ok(rows.length > 0, version);
      for (const row of rows)
        assert.ok(row.advertised + 1 >= row.drawn, `${version} ${JSON.stringify(row)}`);
      for (const row of rows.filter(
        (r) => /mark-nav/.test(r.mark) && /^\/ (320|390|412)x/.test(r.page),
      ))
        assert.equal(row.file, "/images/locked-quantum-logo-160w.webp", `${version} ${row.page}`);
      if (version === "v1")
        assert.ok(
          rows.some(
            (row) => row.page === "/ 1440x900@2" && row.file === "/images/locked-quantum-logo.jpg",
          ),
          "v1's split mark, drawn about 374 px wide on a 2x desktop, is sent the client's file",
        );
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
});

test("on the budget phone QAP-v1 never fetches the full logo, and every page is lighter", {
  timeout: 900_000,
}, async () => {
  const work = mkdtempSync(join(tmpdir(), "c15-logo-weight-"));
  try {
    const dist = await build(
      join(ROOT, "realized/sce-gdr-02/quantumaipartners_com.v1"),
      join(work, "site"),
    );
    const report = await measurePerformance({ distDir: dist, config: loadBudgetConfig() });
    for (const route of report.routes) {
      const files = (route.files ?? []).map((entry) => entry.file);
      assert.ok(files.length > 0, route.route);
      assert.ok(
        !files.includes("images/locked-quantum-logo.jpg"),
        `${route.route}: ${files.join()}`,
      );
      assert.ok(files.includes("images/locked-quantum-logo-160w.webp"), route.route);
      // 480,021 bytes before (ADR-0025 correction, 2026-12-23): the full logo was 348,237 of them.
      assert.ok((route.metrics.page_bytes ?? Infinity) < 200_000, JSON.stringify(route.metrics));
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
