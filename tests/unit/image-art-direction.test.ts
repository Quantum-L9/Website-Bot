// L9_META: layer=test, role=image_art_direction, status=active (WB-CREATIVE-INTELLIGENCE-01)
//
// Pictures are asked for as the accepted presentation places them: one hand for the whole site, a
// frame and composition for each place, and never a picture that could pass for the client's own
// people, premises or work. Money is reserved before the provider is asked.

import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import sharp from "sharp";
import type { ImageSlotSpec } from "../../src/pipeline/BuildContext.js";
import type { IngestedImage } from "../../src/pipeline/evidence/SourceSiteManifest.js";
import { placedPicturesOf } from "../../src/realization/presentationPlacements.js";
import {
  ASPECT_RATIO,
  directedBrief,
  type PicturePlace,
  type SiteImagery,
} from "../../src/services/images/ArtDirection.js";
import { planImageAssets } from "../../src/services/images/ImageAssetPlanner.js";
import type {
  ImageGenerationRequest,
  ImageGenerationResult,
  ImageGenerator,
} from "../../src/services/images/ImageGenerator.js";
import { slotRenderProfile } from "../../src/services/images/ImageOptimizer.js";
import { claimsFact, compileImagePrompt } from "../../src/services/images/ImagePromptCompiler.js";
import {
  directedSlot,
  ImageAssetPlanningStage,
  slotsForPlacedPictures,
} from "../../src/stages/ImageAssetPlanningStage.js";
import { ImageGenerationStage } from "../../src/stages/ImageGenerationStage.js";
import { ImageValidationStage } from "../../src/stages/ImageValidationStage.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

const SITE: SiteImagery = {
  medium: "engraving",
  light: "low_sun",
  grade: "natural",
  scheme: "light",
  colours: { ground: "#FAF7F0", text: "#1B1A17", accent: "#C4501B" },
};
const presentation = (sections: Record<string, unknown>[]) => ({
  visual_system: {
    palette: { scheme: "light", roles: { ...SITE.colours } },
    imagery: { medium: "engraving", light: "low_sun", grade: "natural" },
  },
  routes: [{ route: "/", sections }],
});
const prompt = (place: PicturePlace, idea?: string, trade = "metal recycling") => {
  const brief = directedBrief({ site: SITE, place }, "service", trade, idea);
  return compileImagePrompt({ slotId: "s", ...brief }).prompt;
};

test("every picture of a site is asked for in one hand, and in the frame its place takes", () => {
  const places: PicturePlace[] = [
    { treatment: "full_bleed", motif: "landscape", aspect: "cinema" },
    { treatment: "beside", motif: "material", edge: "bleed" },
    { treatment: "backdrop", motif: "light", focus: "end", narrow_aspect: "portrait" },
    { treatment: "inset", motif: "still_life" },
  ];
  const prompts = places.map((place) => prompt(place));
  for (const text of prompts) {
    assert.match(text, /Engraved illustration built from fine parallel hatching/);
    assert.match(text, /low raking sun/);
    assert.match(text, /#FAF7F0 and #1B1A17, with #C4501B once/);
    assert.match(text, /Nothing in it may pass for the company's own building/);
  }
  assert.equal(new Set(prompts).size, places.length);
  assert.match(prompts[0] ?? "", new RegExp(`Aspect ratio ${ASPECT_RATIO.cinema}`));
  assert.match(prompts[1] ?? "", new RegExp(`Aspect ratio ${ASPECT_RATIO.portrait}`));
  // Copy stands over a backdrop: its own side is calm and takes the tone of the ground.
  assert.match(prompts[2] ?? "", /the left half calm, nearly empty and pale/);
  assert.match(prompts[2] ?? "", /stays whole when the frame is cropped to 4:5/);
  assert.match(
    prompt({ treatment: "backdrop", tone: "inverse" }),
    /the left half calm, nearly empty and dark/,
  );
});

test("a heading or a trade that names people, premises or work never makes a photograph of them", () => {
  const photo: SiteImagery = { ...SITE, medium: "photograph" };
  const place = { treatment: "beside", motif: "structure" } as const;
  const brief = (trade: string, idea: string) =>
    compileImagePrompt({
      slotId: "s",
      ...directedBrief({ site: photo, place }, "service", trade, idea),
    });
  assert.match(
    brief("copper recycling", "Every load weighed twice").prompt,
    /Every load weighed twice/,
  );
  for (const idea of ["Meet the team", "Projects finished", "Fleet of trucks"])
    assert.ok(claimsFact(idea), idea);
  for (const idea of [
    "Meet our team",
    "Inside the plant",
    "Fleet of trucks",
    "Our products",
    "Visit the mill",
    "Homes we have built",
    "Certified by the EPA",
  ])
    assert.ok(!brief("copper recycling", idea).prompt.includes(idea), idea);
  const drawn = brief("truck repair", "Every load weighed twice");
  assert.equal(drawn.style, "illustration");
  assert.doesNotMatch(drawn.prompt, /photograph/i);
});

test("a brief that would claim something is always drawn, whatever style it asks for", () => {
  const of = (style?: string) =>
    compileImagePrompt({
      slotId: "s",
      intent: "Crew installing shingles on a finished roof",
      ...(style ? { style } : {}),
    }).prompt;
  for (const style of [
    undefined,
    "cinematic, 35mm film still, shallow depth of field",
    "professional, modern, trustworthy",
    "Engraved illustration in one ink",
  ])
    assert.match(of(style), /never a camera image/, style ?? "no style");
  assert.doesNotMatch(of("cinematic, 35mm film still"), /35mm/);
  assert.doesNotMatch(of("Engraved illustration in one ink"), /Flat editorial/);
});

test("a backdrop leaves its copy's side calm and puts its subject on the other", () => {
  const backdrop = (place: Partial<PicturePlace>) => prompt({ treatment: "backdrop", ...place });
  assert.match(backdrop({ align: "end" }), /the right half calm.*the left part of the frame/);
  assert.match(backdrop({ focus: "start" }), /the left half calm.*the right part of the frame/);
  assert.match(backdrop({ align: "center" }), /the whole middle calm/);
  assert.doesNotMatch(backdrop({ narrow_aspect: "natural" }), /undefined|cropped/);
  const yellow = { ...SITE, colours: { ...SITE.colours, accent_strong: "#FFC400" } };
  const brief = directedBrief(
    { site: yellow, place: { treatment: "backdrop", tone: "accent" } },
    "hero",
    undefined,
  );
  assert.match(brief.composition ?? "", /pale/);
});

test("the words of a brief never match a client picture to a slot", () => {
  const [picture] = placedPicturesOf(
    presentation([{ content: ["intro"], image: { role: "hero", treatment: "full_bleed" } }]),
  );
  assert.ok(picture);
  const slot = directedSlot(
    {
      id: "h",
      placement: "/:hero",
      required: false,
      preferredSources: ["provided", "generated"],
      generation: { intent: "Image for /:hero", subject: "roofing" },
    },
    picture,
    { vertical: "roofing", headings: new Map([["/#intro", "Built to last"]]) },
    false,
  );
  const plan = (altText: string) =>
    planImageAssets({
      slots: [slot],
      provided: [{ id: "file-1", altText, width: 1600, height: 900 }],
      sourceCandidates: [],
      generationEnabled: true,
    }).assets[0]?.resolution.source;
  for (const altText of [
    "Plastic pellets in a bin",
    "Sample materials on a table",
    "Chart of ideas",
  ])
    assert.equal(plan(altText), "generated", altText);
  assert.equal(plan("Roofing slate"), "provided");
});

test("a picture an operator described shows that, and two pictures never share their words", async () => {
  const ctx = fixtureContext({
    client_id: "gen-described-client",
    assets: {
      imageSlots: [
        {
          id: "described",
          placement: "/:hero",
          required: false,
          preferredSources: ["generated"],
          altText: "Slate tiles stacked in rows",
        },
      ],
      generation: { enabled: true, budgetUsd: 1, model: "test-gen" },
    },
  });
  try {
    await new ImageAssetPlanningStage({
      placedPictures: () =>
        placedPicturesOf(
          presentation([
            { content: ["a"], image: { role: "hero", treatment: "full_bleed" } },
            { content: ["b"], image: { role: "service", treatment: "inset", motif: "light" } },
            { content: ["c"], image: { role: "process", treatment: "inset", motif: "light" } },
          ]),
        ),
    }).run(ctx);
    const briefs = (ctx.imageAssetPlan?.assets ?? []).flatMap(({ resolution }) =>
      resolution.source === "generated" ? [resolution.compiledBrief] : [],
    );
    const hero = briefs.find((brief) => brief.slotId === "described");
    assert.equal(hero?.intent, "Slate tiles stacked in rows");
    assert.equal(hero?.altText, "Slate tiles stacked in rows");
    const prompts = briefs.map((brief) => compileImagePrompt(brief).prompt);
    assert.equal(new Set(prompts).size, prompts.length);
  } finally {
    cleanupContext(ctx);
    rmSync(resolve("build", "assets", ctx.clientId), { recursive: true, force: true });
  }
});

test("an operator's own brief stays, and a factual role gets none", () => {
  const [picture, team] = placedPicturesOf(
    presentation([
      { content: ["intro"], image: { role: "hero", treatment: "full_bleed" } },
      { content: ["people"], image: { role: "team", treatment: "beside" } },
    ]),
  );
  assert.ok(picture && team);
  const slot = (placement: string): ImageSlotSpec => ({
    id: placement,
    placement,
    required: false,
    preferredSources: ["generated"],
    generation: { intent: "What the operator wrote" },
  });
  const own = directedSlot(slot("/:hero"), picture, {}, true);
  assert.equal(own.generation?.intent, "What the operator wrote");
  assert.equal(slotRenderProfile(own).kind, "hero");
  const directed = directedSlot(
    slot("/:hero"),
    picture,
    { vertical: "metal_recycling", headings: new Map([["/#intro", "Weighed twice"]]) },
    false,
  );
  assert.match(directed.generation?.subject ?? "", /metal recycling.*Weighed twice/);
  assert.match(directed.generation?.altText ?? "", /^Illustrative picture:/);
  assert.equal(directed.spansScreen, true);
  assert.equal(
    directedSlot(slot("/:team"), team, {}, false).generation?.intent,
    "What the operator wrote",
  );
  assert.equal(slotsForPlacedPictures([picture], [slot("/:hero")]).added.length, 0);
});

const harvested = (id: string, words: Partial<IngestedImage>): IngestedImage => ({
  id,
  sourceUrl: `https://acme-partners.example/images/${id}.jpg`,
  referringPageUrl: "https://acme-partners.example/",
  localPath: `/tmp/${id}.jpg`,
  mimeType: "image/jpeg",
  width: 1600,
  height: 1200,
  byteLength: 300_000,
  sha256: "a".repeat(64),
  provenance: "source-site",
  ...words,
});

test("a harvested photograph stands for the team or the work only where the source site says so", () => {
  const plan = (placement: string, candidate: IngestedImage) =>
    planImageAssets({
      slots: [{ id: "s", placement, required: false, preferredSources: ["source-site"] }],
      provided: [],
      sourceCandidates: [candidate],
      generationEnabled: true,
    }).assets[0]?.resolution.source;
  const unnamed = harvested("img-0421", {});
  assert.notEqual(plan("/:team", unnamed), "source-site");
  // The host is the business's name, not a statement about the picture.
  assert.notEqual(plan("/:trust", unnamed), "source-site");
  assert.notEqual(plan("/:project_proof", unnamed), "source-site");
  assert.equal(plan("/:team", harvested("a", { altText: "Our crew at the yard" })), "source-site");
  assert.equal(
    plan(
      "/:project_proof",
      harvested("b", { referringPageUrl: "https://acme-partners.example/our-projects/" }),
    ),
    "source-site",
  );
  assert.equal(plan("/:service", unnamed), "source-site");
  const at = (path: string, words: Partial<IngestedImage> = {}) =>
    harvested("img-0421", {
      referringPageUrl: `https://acme-partners.example${path}`,
      ...words,
    });
  const claims: Array<[string, IngestedImage, boolean]> = [
    ["/:team", at("/our%20team"), true],
    ["/:team", at("/", { surroundingText: "Meet our team" }), true],
    ["/:team", at("/", { sourceUrl: "https://a.example/OurTeam1.jpg" }), true],
    ["/:project_proof", at("/recent-work"), true],
    ["/:trust", at("/", { altText: "ISO 9001 seal" }), true],
    ["/:team", at("/team", { sourceUrl: "https://a.example/logo.png" }), false],
    ["/:team", at("/about-us", { altText: "Our office building" }), false],
    ["/:team", at("/", { surroundingText: "Call our team today" }), false],
    ["/:project_proof", at("/jobs", { altText: "Smiling person at desk" }), false],
    ["/:project_proof", at("/services/roof-installation", { altText: "Blue sky" }), false],
    ["/:trust", at("/", { surroundingText: "Become a member" }), false],
  ];
  for (const [placement, candidate, accepted] of claims)
    assert.equal(
      plan(placement, candidate) === "source-site",
      accepted,
      `${placement} ${JSON.stringify(candidate)}`,
    );
});

test("a full-width picture under a narrow role ships at the screen's width and passes validation", async () => {
  const picture = await sharp({
    create: { width: 2400, height: 1350, channels: 3, background: "#7a5a3a" },
  })
    .png()
    .toBuffer();
  const generator: ImageGenerator = {
    generate: async () => ({
      bytes: picture,
      mimeType: "image/png",
      model: "test-gen",
      estimatedCostUsd: 0,
    }),
  };
  const ctx = fixtureContext({
    client_id: "gen-wide-client",
    assets: { imageSlots: [], generation: { enabled: true, budgetUsd: 1, model: "test-gen" } },
  });
  try {
    await new ImageAssetPlanningStage({
      placedPictures: () =>
        placedPicturesOf(
          presentation([
            { content: ["intro"], image: { role: "service", treatment: "full_bleed" } },
            { content: ["more"], image: { role: "process", treatment: "beside" } },
          ]),
        ),
    }).run(ctx);
    await new ImageGenerationStage(generator).run(ctx);
    const shipped = Object.fromEntries(
      (ctx.imageAssetManifest?.assets ?? []).map((asset) => [
        asset.placement,
        { width: asset.width, spans: asset.spansScreen ?? false },
      ]),
    );
    assert.deepEqual(shipped, {
      "/:service": { width: 1920, spans: true },
      // A 4:5 frame out of a source 1350 px tall.
      "/:process": { width: 1080, spans: false },
    });
    const refused: string[] = [];
    const validation = new ImageValidationStage() as unknown as {
      checkShippedSizes(context: typeof ctx, critical: string[]): void;
    };
    validation.checkShippedSizes(ctx, refused);
    assert.deepEqual(refused, []);
  } finally {
    cleanupContext(ctx);
    rmSync(resolve("build", "assets", ctx.clientId), { recursive: true, force: true });
  }
});

test("drawing a picture wider does not buy it again, and a paid picture is kept past the budget", async () => {
  let calls = 0;
  const bytes = await sharp({
    create: { width: 1600, height: 900, channels: 3, background: "#7a5a3a" },
  })
    .png()
    .toBuffer();
  // Declares no price up front, so nothing can be reserved for it.
  const generator: ImageGenerator = {
    generate: async () => {
      calls += 1;
      return { bytes, mimeType: "image/png", model: "test-gen", estimatedCostUsd: 0.03 };
    },
  };
  const run = async (treatment: string, budgetUsd: number) => {
    const ctx = fixtureContext({
      client_id: "gen-again-client",
      assets: {
        imageSlots: [
          {
            id: "own",
            placement: "/:service",
            required: false,
            preferredSources: ["generated"],
            generation: { intent: "Slate surface", aspectRatio: "16:9" },
          },
        ],
        generation: { enabled: true, budgetUsd, model: "test-gen" },
      },
    });
    try {
      await new ImageAssetPlanningStage({
        placedPictures: () =>
          placedPicturesOf(
            presentation([{ content: ["a"], image: { role: "service", treatment } }]),
          ),
      }).run(ctx);
      await new ImageGenerationStage(generator).run(ctx);
      return ctx.imageAssetManifest?.assets[0]?.width;
    } finally {
      cleanupContext(ctx);
    }
  };
  try {
    await assert.rejects(() => run("inset", 0.02), /budget exceeded/i);
    const inset = await run("inset", 0.02);
    const wide = await run("full_bleed", 0.02);
    assert.equal(calls, 1);
    assert.ok((wide ?? 0) > (inset ?? 0));
  } finally {
    rmSync(resolve("build", "assets", "gen-again-client"), { recursive: true, force: true });
  }
});

test("a picture that does not fit the budget is refused before the provider is asked", async () => {
  class Priced implements ImageGenerator {
    calls = 0;
    readonly costPerImageUsd = 0.03;
    generate(_request: ImageGenerationRequest): Promise<ImageGenerationResult> {
      this.calls += 1;
      return Promise.reject(new Error("the provider was asked"));
    }
  }
  const ctx = fixtureContext({
    client_id: "gen-reserve-client",
    assets: {
      imageSlots: [
        {
          id: "og-image",
          placement: "global:og-image",
          required: true,
          preferredSources: ["generated"],
          generation: { intent: "Brand social card" },
          altText: "Authored social card for the client brand",
        },
      ],
      generation: { enabled: true, budgetUsd: 0.02, model: "test-gen" },
    },
  });
  const generator = new Priced();
  try {
    await new ImageAssetPlanningStage().run(ctx);
    await assert.rejects(() => new ImageGenerationStage(generator).run(ctx), /budget exceeded/i);
    assert.equal(generator.calls, 0);
  } finally {
    cleanupContext(ctx);
    rmSync(resolve("build", "assets", ctx.clientId), { recursive: true, force: true });
  }
});
