// L9_META: layer=test, role=image_asset_planning_regression, status=active, version=1.0.0

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import type { ImageSlotSpec } from "../../src/pipeline/BuildContext.js";
import { unresolvedRequiredSlots } from "../../src/pipeline/evidence/ImageAssetPlan.js";
import type { IngestedImage } from "../../src/pipeline/evidence/SourceSiteManifest.js";
import {
  aspectMatches,
  type ProvidedCandidate,
  parseAspectRatio,
  planImageAssets,
  scoreProvided,
} from "../../src/services/images/ImageAssetPlanner.js";
import { ImageAssetPlanningStage } from "../../src/stages/ImageAssetPlanningStage.js";
import { realizeCompilerPathFixture } from "../helpers/compilerPathFixture.js";
import { realPng } from "../helpers/realImage.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

function pngWith(width: number, height: number): Buffer {
  return realPng(width, height);
}

const heroSlot: ImageSlotSpec = {
  id: "home-hero",
  placement: "/:hero",
  required: true,
  aspectRatio: "16:9",
};
const logoSlot: ImageSlotSpec = { id: "site-logo", placement: "global:logo", required: true };

// ---- pure planner ----

void test("parseAspectRatio and aspectMatches understand ratio strings", () => {
  assert.equal(parseAspectRatio("16:9")?.toFixed(3), "1.778");
  assert.equal(parseAspectRatio("nonsense"), undefined);
  assert.equal(aspectMatches(heroSlot, 1920, 1080), true);
  assert.equal(aspectMatches(heroSlot, 1000, 1000), false);
});

void test("a provided image intended for another placement is excluded", () => {
  const candidate: ProvidedCandidate = {
    id: "x",
    intendedPlacement: "global:logo",
    width: 1920,
    height: 1080,
  };
  assert.equal(scoreProvided(heroSlot, candidate), Number.NEGATIVE_INFINITY);
});

void test("planner prefers provided over source-site over generated", () => {
  const provided: ProvidedCandidate[] = [
    { id: "hero-a", intendedPlacement: "/:hero", width: 1920, height: 1080 },
  ];
  const sourceCandidates: IngestedImage[] = [
    {
      id: "src-hero",
      sourceUrl: "https://example.com/h.jpg",
      referringPageUrl: "https://example.com/",
      localPath: "/tmp/none",
      mimeType: "image/jpeg",
      width: 1920,
      height: 1080,
      byteLength: 200_000,
      sha256: "a".repeat(64),
      provenance: "source-site",
    },
  ];
  const plan = planImageAssets({
    slots: [heroSlot],
    provided,
    sourceCandidates,
    generationEnabled: true,
  });
  assert.equal(plan.assets[0].resolution.source, "provided");
});

void test("planner falls through to generation when nothing matches, and flags required unresolved", () => {
  const generated = planImageAssets({
    slots: [heroSlot],
    provided: [],
    sourceCandidates: [],
    generationEnabled: true,
  });
  assert.equal(generated.assets[0].resolution.source, "generated");

  const onlyProvided: ImageSlotSpec = { ...heroSlot, preferredSources: ["provided"] };
  const unresolved = planImageAssets({
    slots: [onlyProvided],
    provided: [],
    sourceCandidates: [],
    generationEnabled: true,
  });
  assert.equal(unresolved.assets[0].resolution.source, "unresolved");
  assert.equal(unresolvedRequiredSlots(unresolved).length, 1);
});

void test("a picture the presentation names is the one used, and never twice", () => {
  const provided: ProvidedCandidate[] = [
    { id: "yard", altText: "A pallet yard", width: 1920, height: 1080 },
    { id: "bales", altText: "Stacked bales", width: 1920, height: 1080 },
    { id: "logo", intendedPlacement: "global:logo", width: 400, height: 90 },
  ];
  const slot = (id: string, chosen?: string): ImageSlotSpec => ({
    ...heroSlot,
    id,
    placement: `/${id}:hero`,
    ...(chosen ? { chosen } : {}),
  });
  const resolutions = (...slots: ImageSlotSpec[]) =>
    new Map(
      planImageAssets({
        slots,
        provided,
        sourceCandidates: [],
        generationEnabled: false,
      }).assets.map(({ slotId, resolution }) => [
        slotId,
        "candidateId" in resolution
          ? resolution.candidateId
          : "reason" in resolution
            ? resolution.reason
            : resolution.source,
      ]),
    );
  assert.equal(resolutions(slot("mine", "yard")).get("mine"), "yard");
  assert.equal(resolutions(slot("mine", "bales")).get("mine"), "bales");
  const twice = resolutions(slot("a", "yard"), slot("b", "yard"));
  assert.match(String(twice.get("b")), /already shown/);
  assert.match(String(resolutions(slot("a", "nope")).get("a")), /not the id of a supplied picture/);
  assert.match(
    String(resolutions(slot("a", "logo")).get("a")),
    /placed picture logo at global:logo/,
  );
});

void test("a tiny low-byte source candidate is not selected", () => {
  const sourceCandidates: IngestedImage[] = [
    {
      id: "thumb",
      sourceUrl: "https://example.com/t.png",
      referringPageUrl: "https://example.com/",
      localPath: "/tmp/none",
      mimeType: "image/png",
      width: 80,
      height: 45,
      byteLength: 900,
      sha256: "b".repeat(64),
      provenance: "source-site",
    },
  ];
  const slot: ImageSlotSpec = { ...heroSlot, preferredSources: ["source-site"] };
  const plan = planImageAssets({
    slots: [slot],
    provided: [],
    sourceCandidates,
    generationEnabled: false,
  });
  assert.equal(plan.assets[0].resolution.source, "unresolved");
});

// ---- stage + assembler vertical slice: provided images land in the built site ----

void test("provided images resolve, copy into public/images, and register in siteConfig", async () => {
  const source = mkdtempSync(join(tmpdir(), "wb-provided-"));
  writeFileSync(join(source, "hero.png"), pngWith(1920, 1080));
  writeFileSync(join(source, "logo.png"), pngWith(512, 512));

  const ctx = fixtureContext({
    assets: {
      imageSlots: [heroSlot, logoSlot],
      providedImages: [
        {
          id: "hero-img",
          path: join(source, "hero.png"),
          intendedPlacement: "/:hero",
          altText: "Roof crew at work",
        },
        {
          id: "logo-img",
          path: join(source, "logo.png"),
          intendedPlacement: "global:logo",
          altText: "Company logo",
        },
      ],
    },
  });

  try {
    await new ImageAssetPlanningStage({ compilerRealization: true }).run(ctx);
    assert.equal(ctx.imageAssetPlan?.assets.length, 2);
    assert.equal(ctx.resolvedImages?.get("/:hero")?.source, "provided");
    assert.equal(ctx.resolvedImages?.get("/:hero")?.width, 1920);
    assert.equal(ctx.resolvedImages?.get("global:logo")?.source, "provided");
    assert.equal(ctx.imageAssetManifest?.assets.length, 2);

    await realizeCompilerPathFixture(ctx);
    assert.ok(existsSync(join(ctx.outputDir, "public/images/home-hero.png")), "hero image copied");
    assert.ok(existsSync(join(ctx.outputDir, "public/images/site-logo.png")), "logo image copied");

    const site = readFileSync(join(ctx.outputDir, "src/data/site.ts"), "utf-8");
    assert.match(site, /\/images\/home-hero\.png/);
    assert.match(site, /"global:logo"/);
    assert.match(site, /"source": ?"provided"/);
    assert.equal(ctx.siteConfig?.images?.["/:hero"]?.src, "/images/home-hero.png");

    assert.ok(
      ctx.assemblyManifest?.files.some((file) => file.path === "public/images/home-hero.png"),
      "hero image recorded in assembly manifest",
    );
  } finally {
    cleanupContext(ctx);
    rmSync(source, { recursive: true, force: true });
    rmSync(resolve("build", "assets", ctx.clientId, ctx.buildId), { recursive: true, force: true });
  }
});

// ---- Reuse-first asset selection (WB-GLUE-01 + reuse-first assets contract) --

const plannedSource = (plan: ReturnType<typeof planImageAssets>, slotId: string) => {
  const resolution = plan.assets.find((asset) => asset.slotId === slotId)?.resolution;
  assert.ok(resolution, slotId);
  return {
    source: resolution.source,
    candidateId: "candidateId" in resolution ? resolution.candidateId : undefined,
  };
};

test("one reuse-first rule for every build: semantic gate, explicit bypass, no synthetic logo", () => {
  // The same three inputs WB-GLUE-01 pinned as COPY-legacy; the reuse-first
  // asset contract makes them behave like REDESIGN for every build intent.
  const slots: ImageSlotSpec[] = [
    { id: "home-hero", placement: "/:hero", required: true, aspectRatio: "16:9" },
    {
      id: "brand-logo",
      placement: "global:logo",
      required: true,
      preferredSources: ["generated"],
    },
    {
      id: "svc",
      placement: "/services:service",
      required: false,
      preferredSources: ["source-site"],
    },
  ];
  const plan = planImageAssets({
    slots,
    provided: [
      { id: "photo1", width: 1920, height: 1080 },
      { id: "svc", width: 800, height: 600 },
    ],
    sourceCandidates: [],
    generationEnabled: true,
  });
  // A large, correctly-shaped photo with no evidence it depicts a hero is not
  // stretched into the role: the illustrative hero is generated instead.
  assert.equal(plannedSource(plan, "home-hero").source, "generated");
  // A logo is never synthesized, whatever the slot prefers.
  assert.equal(plannedSource(plan, "brand-logo").source, "unresolved");
  // An asset assigned by slot id is used even though the slot named only source-site.
  assert.deepEqual(plannedSource(plan, "svc"), { source: "provided", candidateId: "svc" });
});

test("generation is the last resort and never fills a factual role", () => {
  const plan = planImageAssets({
    slots: [
      // Prefers generation first: reuse sources it names are still tried before it.
      {
        id: "svc",
        placement: "/:service",
        required: false,
        preferredSources: ["generated", "provided"],
      },
      { id: "team", placement: "/about:team", required: false, preferredSources: ["generated"] },
      { id: "work", placement: "/:project_proof", required: false },
    ],
    provided: [{ id: "service-photo", altText: "Our service van", width: 10, height: 10 }],
    sourceCandidates: [],
    generationEnabled: true,
  });
  assert.deepEqual(plannedSource(plan, "svc"), {
    source: "provided",
    candidateId: "service-photo",
  });
  // A team portrait or real project photo cannot be truthfully invented.
  assert.equal(plannedSource(plan, "team").source, "unresolved");
  assert.equal(plannedSource(plan, "work").source, "unresolved");
});

test("an asset assigned by slot id wins over a higher-scoring merely suitable image", () => {
  const plan = planImageAssets({
    slots: [
      {
        id: "home-hero",
        placement: "/:hero",
        required: true,
        aspectRatio: "16:9",
        altText: "roofing crew at work",
        preferredSources: ["source-site", "generated", "provided"],
      },
    ],
    provided: [
      { id: "home-hero", width: 800, height: 800 },
      { id: "crew-photo", width: 1920, height: 1080, altText: "hero shot of roofing crew" },
    ],
    sourceCandidates: [],
    generationEnabled: true,
  });
  assert.deepEqual(plannedSource(plan, "home-hero"), {
    source: "provided",
    candidateId: "home-hero",
  });
});

test("a section-qualified intent for a role that occurs once fills that route's slot", () => {
  const plan = planImageAssets({
    slots: [{ id: "/:hero", placement: "/:hero", required: true }],
    provided: [{ id: "storefront", intendedPlacement: "/:hero#welcome", width: 10, height: 10 }],
    sourceCandidates: [],
    generationEnabled: true,
  });
  assert.deepEqual(plannedSource(plan, "/:hero"), {
    source: "provided",
    candidateId: "storefront",
  });
});
