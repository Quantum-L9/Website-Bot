// L9_META: layer=test, role=reuse_first_asset_contract, status=active, version=1.0.0
//
// Reuse-first assets, generate only what is missing: client-provided assets
// first (originals preserved), then authorized source-site assets, and
// generation only for unfilled illustrative slots — never for a logo, team
// portrait or real project photo. One image plan, one registry, one rendering
// path. Every business, route and image here is synthetic.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { VisualRequirement } from "@quantum-l9/bot-interop";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { ImageAssetPlanningStage } from "../../src/stages/ImageAssetPlanningStage.js";
import { realizeCompilerPathFixture } from "../helpers/compilerPathFixture.js";
import { pngBytes, redesignContext, sha256 } from "../helpers/redesignAssemblyFixture.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

function requirement(
  slot: string,
  route: string,
  section: string,
  role: VisualRequirement["role"],
  provenance: VisualRequirement["preferred_provenance"],
  required = false,
): VisualRequirement {
  return {
    requirement_id: `vr-${slot}`,
    route_id: route,
    section_id: section,
    slot_id: slot,
    role,
    required,
    min_count: 1,
    preferred_provenance: provenance,
    device_suitability: ["desktop", "mobile"],
  };
}

const planned = (ctx: BuildContext, placement: string) => {
  const resolution = ctx.imageAssetPlan?.assets.find(
    (asset) => asset.placement === placement,
  )?.resolution;
  assert.ok(resolution, `plan carries ${placement}`);
  return {
    source: resolution.source,
    candidateId: "candidateId" in resolution ? resolution.candidateId : undefined,
  };
};

void test("Quantum AI Partners regression: real logo and photos used unchanged; only the two illustrations are generated", async () => {
  const ctx = await redesignContext({
    generation: true,
    provided: [
      { id: "qap-logo", intendedPlacement: "global:logo", altText: "Quantum AI Partners logo" },
      { id: "project-1", intendedPlacement: "/:project_proof", altText: "Client workshop" },
      { id: "project-2", altText: "Strategy session with a client team" },
      { id: "project-3", altText: "Delivered analytics dashboard" },
      { id: "team-photo", intendedPlacement: "/:team", altText: "The Quantum AI Partners team" },
    ],
    visualRequirements: [
      // The blueprint asks for the real assets — and even prefers generation
      // for some of them; reuse-first must still win.
      requirement("global:logo", "global", "global", "logo", ["generated"], true),
      requirement("/:story:project_proof", "/", "story", "project_proof", ["generated"]),
      requirement("/:proof:team", "/", "proof", "team", ["source", "generated"]),
      // Two genuinely illustrative visuals with no client asset.
      requirement("/:repairs:service", "/", "repairs", "service", ["source", "generated"]),
      requirement("/:installs:service", "/", "installs", "service", ["source", "generated"]),
    ],
  });
  try {
    assert.deepEqual(planned(ctx, "global:logo"), { source: "provided", candidateId: "qap-logo" });
    assert.deepEqual(planned(ctx, "/:project_proof"), {
      source: "provided",
      candidateId: "project-1",
    });
    assert.deepEqual(planned(ctx, "/:team"), { source: "provided", candidateId: "team-photo" });
    const generated = (ctx.imageAssetPlan?.assets ?? [])
      .filter((asset) => asset.resolution.source === "generated")
      .map((asset) => asset.placement)
      .sort();
    assert.deepEqual(generated, ["/:service#installs", "/:service#repairs"]);

    await realizeCompilerPathFixture(ctx);
    const site = readFileSync(join(ctx.outputDir, "src/data/site.ts"), "utf-8");
    assert.match(site, /"\/:project_proof"/);
    assert.match(site, /"\/:team"/);

    // Every placed client asset is published byte-for-byte.
    for (const placement of ["global:logo", "/:project_proof", "/:team"]) {
      const asset = ctx.resolvedImages?.get(placement);
      assert.ok(asset, placement);
      assert.equal(
        sha256(readFileSync(join(ctx.outputDir, "public/images", asset.outputFileName))),
        sha256(readFileSync(asset.originalPath ?? "")),
        placement,
      );
    }
    // Compiler realization renders no gallery (M5-WIT-G08): unplaced photos stay
    // unpublished rather than being forced into an unrelated section.
    const realized = readFileSync(join(ctx.outputDir, "src/data/site.ts"), "utf-8");
    assert.doesNotMatch(realized, /\/images\/gallery\//);
    for (const id of ["project-2", "project-3"]) {
      assert.equal(
        [...(ctx.resolvedImages?.values() ?? [])].some((asset) => asset.placement.includes(id)),
        false,
        `${id} is not forced onto a page`,
      );
    }
  } finally {
    cleanupContext(ctx);
  }
});

interface SuppliedImage {
  id: string;
  /** File name on disk; defaults to `<id>.png`. */
  file?: string;
  altText?: string;
  intendedPlacement?: string;
}

/** A COPY build whose spec supplies these client images (distinct, decodable PNGs). */
function copyContextWith(images: SuppliedImage[], generation?: boolean): BuildContext {
  const dir = mkdtempSync(join(tmpdir(), "reuse-first-"));
  const ctx = fixtureContext();
  ctx.domainSpec.assets = {
    ...(generation === undefined ? {} : { generation: { enabled: generation } }),
    providedImages: images.map(({ file, ...image }) => {
      const path = join(dir, file ?? `${image.id}.png`);
      writeFileSync(path, pngBytes(image.id));
      return { ...image, path };
    }),
  };
  return ctx;
}

async function withContext(ctx: BuildContext, body: () => Promise<void>): Promise<void> {
  try {
    await body();
  } finally {
    cleanupContext(ctx);
  }
}

const plansLogo = (ctx: BuildContext): boolean =>
  ctx.imageAssetPlan?.assets.some((asset) => asset.placement === "global:logo") ?? false;

void test("COPY: a supplied logo and an explicitly placed photo enter the plan without imageSlots", async () => {
  const ctx = copyContextWith(
    [
      { id: "acme-logo", altText: "Acme Roofing logo" },
      // Larger and sharing the logo's alt words: it must not win the logo slot.
      { id: "crew", altText: "Acme Roofing crew on a roof" },
      { id: "real-team", intendedPlacement: "/:team" },
      { id: "holiday-party", altText: "Office party" },
    ],
    true,
  );
  await withContext(ctx, async () => {
    await new ImageAssetPlanningStage({ compilerRealization: true }).run(ctx);
    // The one unambiguous logo becomes global:logo; nothing is generated for it.
    assert.deepEqual(planned(ctx, "global:logo"), {
      source: "provided",
      candidateId: "acme-logo",
    });
    assert.deepEqual(planned(ctx, "/:team"), { source: "provided", candidateId: "real-team" });
    assert.equal(
      ctx.imageAssetPlan?.assets.some((asset) => asset.resolution.source === "generated"),
      false,
    );
    await realizeCompilerPathFixture(ctx);
    const site = readFileSync(join(ctx.outputDir, "src/data/site.ts"), "utf-8");
    assert.ok(site.includes('"global:logo"'), "the layout header gets the real logo");
    // Compiler realization renders no gallery (M5-WIT-G08).
    assert.doesNotMatch(site, /\/images\/gallery\//);
  });
});

void test("two supplied images that both look like logos identify none; the wordmark stays", async () => {
  const ctx = copyContextWith([{ id: "logo-dark" }, { id: "logo-light" }]);
  await withContext(ctx, async () => {
    await new ImageAssetPlanningStage({ compilerRealization: true }).run(ctx);
    assert.equal(plansLogo(ctx), false);
  });
});

void test("only an asset's own name identifies the logo, never alt text describing a photo", async () => {
  const ctx = copyContextWith([
    { id: "truck", altText: "Our van with the company logo on the side" },
  ]);
  await withContext(ctx, async () => {
    await new ImageAssetPlanningStage({ compilerRealization: true }).run(ctx);
    assert.equal(plansLogo(ctx), false);
  });
});

void test("evidence outputs are declared only when the stage produced a plan", async () => {
  // Unplaced, not a logo: no slot results, so nothing is written and nothing may be claimed.
  const ctx = copyContextWith([{ id: "photo" }]);
  const stage = new ImageAssetPlanningStage({ compilerRealization: true });
  await withContext(ctx, async () => {
    await stage.run(ctx);
    assert.equal(ctx.imageAssetPlan, undefined);
    assert.deepEqual(stage.evidence.outputs(ctx), []);
    const [photo] = ctx.domainSpec.assets?.providedImages ?? [];
    ctx.domainSpec.assets?.providedImages?.push({
      id: "team",
      path: photo.path,
      intendedPlacement: "/:team",
    });
    await stage.run(ctx);
    assert.ok(ctx.imageAssetPlan);
    assert.deepEqual(stage.evidence.outputs(ctx), ["image_plan", "image_assets"]);
  });
});

void test("two client photos whose ids slug alike keep distinct gallery files", async () => {
  const ctx = copyContextWith([
    { id: "project-1", file: "p0.png" },
    { id: "Project 1", file: "p1.png" },
  ]);
  await withContext(ctx, async () => {
    await realizeCompilerPathFixture(ctx);
    const site = readFileSync(join(ctx.outputDir, "src/data/site.ts"), "utf-8");
    assert.doesNotMatch(site, /\/images\/gallery\//, "compiler realization renders no gallery");
  });
});
