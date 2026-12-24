// L9_META: layer=test, role=presentation_authoring_stage, status=active, version=1.0.0
//
// WB-CREATIVE-INTELLIGENCE-01: one presentation drives the author, the pictures and the compiler.
//  - the author is told who the business is and what it wrote, and still returns no copy or code;
//  - image planning plans the pictures the AUTHORED spec places, not the committed one's;
//  - the authored typefaces ship with the build;
//  - a resume reads the accepted spec back and makes no provider call.
// Recorded provider replies only: no network, no spend.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { COMPOSITION_RULES } from "../../scripts/generate-presentation-envelope.js";
import { compileCreativeBrief, loadableTypefaces } from "../../src/intelligence/creative-brief.js";
import type { BuildContext, ImageSlotSpec } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { buildFactoryExecutionPlan } from "../../src/pipeline/FactoryExecutionPlan.js";
import { placedPicturesOf } from "../../src/realization/presentationPlacements.js";
import {
  buildRunRequest,
  type RunRequestTemplate,
} from "../../src/realization/runCompileRequest.js";
import {
  type AuthoredPresentation,
  authoredPresentationOf,
  recordAuthoredPresentation,
} from "../../src/stages/DesignIntelligenceStage.js";
import {
  ImageAssetPlanningStage,
  imagePlanningFor,
  slotsForPlacedPictures,
  withOwnPlacements,
} from "../../src/stages/ImageAssetPlanningStage.js";
import {
  PRESENTATION_AUTHORING_FILE,
  PresentationAuthoringStage,
  recordAuthoringSelection,
  recordedAuthoringSelection,
  selectAuthoring,
} from "../../src/stages/PresentationAuthoringStage.js";
import { FIXTURES, makeCtx, replay } from "../fixtures/c11-authoring/m1.js";
import { QAP_SPEC, qapContentPackage } from "../fixtures/c11-compiler-realization/runInputs.js";

const ROOT = process.cwd();
const TEMPLATE = "semantic/sce-gdr-02/quantumaipartners_com.v3.compile-request.yaml";
const VARIANT = "authored-replay";
const read = (path: string) => readFileSync(join(ROOT, path), "utf-8");

/** A run as it stands once its content is accepted. */
function acceptedRun(fixtures: string[], rootDir = mkdtempSync(join(tmpdir(), "wbci-"))) {
  const { transport, requests } = replay(...fixtures);
  const ctx = makeCtx(transport);
  Object.assign(ctx, {
    buildIntent: "REDESIGN_IMPROVE",
    domainSpecPath: QAP_SPEC,
    domainSpec: (
      parse(read("semantic/quantumaipartners_com.semantic-spec.yaml")) as { body: unknown }
    ).body,
    structuredContentPackage: qapContentPackage(),
    generatedSchemas: new Map(),
    resolvedImages: new Map(),
    startedAt: new Date("2026-12-24T00:00:00.000Z"),
    evidenceStore: { rootDir, async writeImagePlan() {}, async writeImageAssets() {} },
  });
  return { ctx, requests, rootDir };
}

/** A sealed blueprint that asks for no picture of its own. */
const BLUEPRINT = {
  payload: {
    strategy: { experience_attributes: [], differentiation: [], forbid: [] },
    conversion: {},
    routes: [],
    visual_requirements: [],
    design_direction: {
      palette_authority: { source: "none", tokens: {}, observed_characteristics: [] },
    },
  },
};

const stage = (over: Partial<ConstructorParameters<typeof PresentationAuthoringStage>[0]> = {}) =>
  new PresentationAuthoringStage({ specPath: QAP_SPEC, variant: VARIANT, ...over });

const failed = (failureClass: string) => (error: unknown) =>
  error instanceof BuildError &&
  error.code === "DESIGN_REASONING_FAILED" &&
  error.context?.failure_class === failureClass;

type Prompt = { messages: Array<{ role: string; content: string }> };
const promptOf = (request: unknown, role: string) =>
  (request as Prompt).messages.find((message) => message.role === role)?.content ?? "";

/** The recorded authored spec with pictures placed on it, as an admitted presentation. */
function withPictures(
  ctx: BuildContext,
  place: Record<string, Array<[section: number, role: string]>>,
): AuthoredPresentation {
  const authored = structuredClone(authoredPresentationOf(ctx)) as AuthoredPresentation;
  const routes = authored.spec.routes as Array<{
    route: string;
    sections: Array<Record<string, unknown>>;
  }>;
  for (const [route, pictures] of Object.entries(place))
    for (const [index, role] of pictures) {
      const section = routes.find((entry) => entry.route === route)?.sections[index];
      assert.ok(section);
      section.image = { role, treatment: "beside" };
    }
  return authored;
}

void test("the stage authors from the run's own content and brand, and records what it settled", async () => {
  const { ctx, requests, rootDir } = acceptedRun(["valid.response.json"]);
  await stage().run(ctx);
  assert.equal(requests.length, 1, "one authoring call");
  const authored = authoredPresentationOf(ctx);
  assert.ok(authored);

  const user = JSON.parse(promptOf(requests[0], "user"));
  const brief = user.creative_brief;
  assert.equal(brief.business.name, ctx.domainSpec.business_name);
  assert.ok(brief.positioning.audience.length > 0, "the author knows whom the site is for");
  const home = brief.content.find((route: { route: string }) => route.route === "/");
  const accepted = ctx.structuredContentPackage?.payload.routes[0];
  assert.equal(home.sections[0].section_id, accepted?.sections[0]?.section_id);
  assert.ok(home.sections[0].heading_words > 0, "the author knows how long the headline is");

  const system = promptOf(requests[0], "system");
  assert.match(system, /art director/);
  assert.doesNotMatch(
    system,
    /\b(astro|html|css|javascript|jsx|tsx)\b/i,
    "the author is never asked for an implementation",
  );

  const record = JSON.parse(readFileSync(join(rootDir, PRESENTATION_AUTHORING_FILE), "utf-8"));
  assert.equal(record.spec_sha256, authored.specSha256);
  assert.equal(record.origin, "authored");
});

void test("a resumed build reads its accepted presentation back and calls no provider", async () => {
  const first = acceptedRun(["valid.response.json"]);
  await stage().run(first.ctx);
  const resumed = acceptedRun([], first.rootDir);
  await stage().run(resumed.ctx);
  assert.equal(resumed.requests.length, 0, "nothing is bought twice");
  assert.deepEqual(authoredPresentationOf(resumed.ctx), authoredPresentationOf(first.ctx));
});

void test("changed inputs are authored again, and an edited record is refused", async () => {
  const first = acceptedRun(["valid.response.json"]);
  await stage().run(first.ctx);

  const changed = acceptedRun(["valid.response.json"], first.rootDir);
  await stage({ directive: { id: "calm", statement: "Quiet and exact." } }).run(changed.ctx);
  assert.equal(changed.requests.length, 1, "a new direction is a new design");
  assert.equal(
    JSON.parse(promptOf(changed.requests[0], "user")).creative_direction.id,
    "calm",
    "the author is told the direction",
  );

  // Another alt text on the client's site changes the brief, not the design.
  const calm = { directive: { id: "calm", statement: "Quiet and exact." } };
  const recrawled = acceptedRun([], first.rootDir);
  Object.assign(recrawled.ctx.domainSpec, { geography: { primary_state: "Ohio" } });
  await stage(calm).run(recrawled.ctx);
  assert.equal(recrawled.requests.length, 0, "a design that still fits is not bought again");
  assert.deepEqual(authoredPresentationOf(recrawled.ctx), authoredPresentationOf(changed.ctx));

  const path = join(first.rootDir, PRESENTATION_AUTHORING_FILE);
  const record = JSON.parse(readFileSync(path, "utf-8"));
  record.spec.visual_system.type.roles.body = "Manrope";
  writeFileSync(path, JSON.stringify(record));
  const tampered = acceptedRun([], first.rootDir);
  await assert.rejects(
    stage({ directive: { id: "calm", statement: "Quiet and exact." } }).run(tampered.ctx),
    (error: unknown) => error instanceof BuildError && error.code === "CHECKPOINT_INVALID",
  );
});

void test("a refused reply is returned to the author with the validator's errors, twice at most", async () => {
  const { ctx, requests } = acceptedRun(["schema-violation.response.json", "valid.response.json"]);
  await stage().run(ctx);
  assert.equal(requests.length, 2);
  const correction = JSON.parse(promptOf(requests[1], "user")).correction;
  assert.ok(correction.errors.length > 0, "the author sees which rule it broke");
  assert.ok(authoredPresentationOf(ctx));

  assert.deepEqual(
    JSON.parse(promptOf(requests[0], "user")).composition_rules,
    COMPOSITION_RULES,
    "the author is told beforehand what the schema cannot say",
  );

  const refused = acceptedRun(Array(4).fill("schema-violation.response.json"));
  await assert.rejects(stage().run(refused.ctx), failed("schema_violation"));
  assert.equal(refused.requests.length, 3, "never a fourth call");
  assert.equal(authoredPresentationOf(refused.ctx), undefined);
  assert.ok(!existsSync(join(refused.rootDir, PRESENTATION_AUTHORING_FILE)));
});

void test("code, a cut-off reply and a malformed reply are refused without a second call", async () => {
  for (const [fixture, failureClass] of [
    ["opaque-code.response.json", "opaque_code"],
    ["truncated.response.json", "truncated"],
    ["malformed.response.json", "malformed"],
  ] as const) {
    const { ctx, requests } = acceptedRun([fixture, "valid.response.json"]);
    await assert.rejects(stage().run(ctx), failed(failureClass), fixture);
    assert.equal(requests.length, 1, `${fixture}: one call`);
  }
});

void test("an accepted spec is admitted against this run's inputs with no provider call", async () => {
  const reply = JSON.parse(readFileSync(join(FIXTURES, "valid.response.json"), "utf-8"));
  const dir = mkdtempSync(join(ROOT, "build", "wbci-accepted-"));
  try {
    const file = join(dir, "accepted.yaml").slice(ROOT.length + 1);
    writeFileSync(join(ROOT, file), reply.choices[0].message.content);
    const { ctx, requests } = acceptedRun([]);
    await stage({ acceptedSpec: file }).run(ctx);
    assert.equal(requests.length, 0);
    assert.equal(authoredPresentationOf(ctx)?.specId, `quantumaipartners_com.${VARIANT}`);
    await assert.rejects(
      stage({ acceptedSpec: "../outside.yaml" }).run(acceptedRun([]).ctx),
      /escapes the repository/,
    );
  } finally {
    rmSync(dir, { recursive: true });
  }
});

void test("a picture nobody supplied and nobody may generate is never designed around", async () => {
  const reply = JSON.parse(readFileSync(join(FIXTURES, "valid.response.json"), "utf-8"));
  const dir = mkdtempSync(join(ROOT, "build", "wbci-pictures-"));
  const admit = async (role: string, assets: object) => {
    const spec = JSON.parse(reply.choices[0].message.content);
    spec.routes[0].sections[1].image = { role, treatment: "inset" };
    delete spec.routes[0].sections[1].figure;
    const file = join(dir, `${role}.yaml`);
    writeFileSync(file, JSON.stringify(spec));
    const { ctx } = acceptedRun([]);
    ctx.domainSpec.assets = assets as never;
    Object.assign(ctx, { websiteBlueprint: BLUEPRINT });
    await stage({ acceptedSpec: file.slice(ROOT.length + 1) }).run(ctx);
  };
  const path = "inputs/quantum_ai_partners/assets/quantum-ai-partners-logo-LOCKED.jpg";
  const logo = { id: "logo", path, intendedPlacement: "global:logo" };
  const photo = { id: "line", path, altText: "Two people at a sorting line" };
  try {
    // The design shows the logo, so every run here holds it: what is refused is the picture alone.
    const off = { generation: { enabled: false }, providedImages: [logo] };
    const on = { generation: { enabled: true }, providedImages: [logo] };
    await assert.rejects(
      admit("service", off),
      failed("unknown_content_reference"),
      "a logo is not a photograph",
    );
    await assert.rejects(
      admit("team", on),
      failed("unknown_content_reference"),
      "people are never invented",
    );
    await admit("service", on);
    await assert.rejects(
      admit("team", { ...on, providedImages: [logo, photo] }),
      failed("unknown_content_reference"),
      "a photograph the image plan would not use does not count",
    );
    await admit("team", {
      ...on,
      providedImages: [logo, { ...photo, intendedPlacement: "/:team" }],
    });
  } finally {
    rmSync(dir, { recursive: true });
  }
});

void test("a page is never designed around more pictures than its image plan may make", async () => {
  const picture = (section: string) => ({
    placement: "/:service",
    role: "service",
    sectionIds: section ? [section] : [],
  });
  const { ctx } = acceptedRun([]);
  Object.assign(ctx, { websiteBlueprint: BLUEPRINT });
  ctx.domainSpec.assets = { generation: { enabled: true } } as never;
  const unobtainable = (...sections: string[]) =>
    ImageAssetPlanningStage.unobtainablePictures(ctx, sections.map(picture)).map(
      (entry) => entry.picture.sectionIds,
    );
  assert.deepEqual(unobtainable("a", "b"), []);
  assert.deepEqual(unobtainable("a", "b", "c"), [["c"]], "the page's generation cap is two");
  assert.deepEqual(unobtainable("a", ""), [[]], "a FAQ-only section cannot own a second picture");
});

void test("the pictures planned are the authored presentation's, not the committed one's", async () => {
  const { ctx } = acceptedRun(["valid.response.json"]);
  await stage().run(ctx);
  recordAuthoredPresentation(
    ctx,
    withPictures(ctx, { "/": [[1, "service"]], "/revops": [[0, "hero"]] }),
  );
  ctx.dryRun = true;
  Object.assign(ctx, {
    websiteBlueprint: { payload: { visual_requirements: [], routes: [] } },
    sourceSiteManifest: { images: [] },
  });
  delete ctx.domainSpec.assets;
  await new ImageAssetPlanningStage(imagePlanningFor({ requestPath: TEMPLATE })).run(ctx);
  assert.deepEqual(
    ctx.imageAssetPlan?.assets.map((asset) => asset.placement).sort(),
    ["/:service", "/revops:hero"],
    "the blueprint asked for neither, the committed request places neither",
  );
});

void test("each placed picture gets the slot its section reads, and no declared intent is lost", () => {
  const pictures = placedPicturesOf({
    routes: [
      {
        route: "/",
        sections: [
          { content: ["a"], image: { role: "service" } },
          { content: ["b", "faqs"], image: { role: "service" } },
          { content: ["c"], image: { role: "team" } },
          {
            content: ["d"],
            image: { role: "hero" },
            scene: { layers: [{ source: "image", role: "hero" }, { source: "ground" }] },
          },
        ],
      },
    ],
  });
  assert.equal(pictures.length, 4, "a picture used twice in one section is one picture");
  const declared: ImageSlotSpec[] = [
    { id: "op", placement: "/:service#b", required: true, preferredSources: ["provided"] },
    { id: "unused", placement: "/:process", required: true },
  ];
  const { served, added } = slotsForPlacedPictures(pictures, declared, { vertical: "recycling" });
  assert.deepEqual(
    served.map((slot) => slot.id),
    ["op"],
    "the declared slot serves its own section",
  );
  assert.deepEqual(
    added.map((slot) => [slot.placement, slot.required, slot.preferredSources?.at(-1)]),
    [
      ["/:service", false, "generated"],
      ["/:team", false, "source-site"],
      ["/:hero", false, "generated"],
    ],
    "people are never generated",
  );

  const repeated = slotsForPlacedPictures(
    [
      { placement: "/:service", role: "service", sectionIds: ["a"] },
      { placement: "/:service", role: "service", sectionIds: ["b"] },
    ],
    [],
  );
  assert.deepEqual(
    repeated.added.map((slot) => slot.placement),
    ["/:service", "/:service#b"],
  );
  assert.deepEqual(
    withOwnPlacements(
      [{ id: "logo", placement: "global:logo", required: true }, ...repeated.added],
      [
        { placement: "/:service", role: "service", sectionIds: ["a"] },
        { placement: "/:service", role: "service", sectionIds: ["b"] },
      ],
    ).map((slot) => slot.placement),
    ["global:logo", "/:service#a", "/:service#b"],
    "a repeated role leaves no plain key a third section could fall back to",
  );
});

void test("the authored typefaces ship with the build, with their licences and no others", async () => {
  const { ctx } = acceptedRun(["valid.response.json"]);
  await stage().run(ctx);
  const authored = structuredClone(authoredPresentationOf(ctx)) as AuthoredPresentation;
  const roles = (authored.spec.visual_system as { type: { roles: Record<string, string> } }).type
    .roles;
  const build = (families: Record<string, string>) => {
    Object.assign(roles, families);
    recordAuthoredPresentation(ctx, authored);
    ctx.buildId = "wbci-fonts";
    return buildRunRequest(parse(read(TEMPLATE)) as RunRequestTemplate, ctx, {
      workspaceRoot: ROOT,
      specPath: QAP_SPEC,
    }).request.outputs.filter((output) => output.path.startsWith("public/fonts/"));
  };
  try {
    const outputs = build({ display: "Archivo", body: "Manrope", statement: "Archivo" });
    assert.deepEqual(outputs.map((output) => output.path).sort(), [
      "public/fonts/OFL-archivo.txt",
      "public/fonts/OFL-manrope.txt",
      "public/fonts/archivo-latin-wght.woff2",
      "public/fonts/manrope-latin-wght.woff2",
    ]);
    for (const output of outputs)
      assert.match(String(output.asset?.digest), /^sha256:[0-9a-f]{64}$/);
    assert.throws(() => build({ display: "Libre Baskerville" }), /does not self-host/);
  } finally {
    rmSync(join(ROOT, "build", "realization-inputs", "quantumaipartners_com", "wbci-fonts"), {
      recursive: true,
      force: true,
    });
  }
});

void test("the author is offered only typefaces a site can load", () => {
  const families = loadableTypefaces().map((face) => face.family);
  assert.ok(families.includes("Source Serif 4"));
  assert.ok(!families.includes("Libre Baskerville"), "it ships no variable file");
});

void test("the brief's palette is the one the blueprint resolved, not a lower-ranked one", () => {
  const { ctx } = acceptedRun([]);
  Object.assign(ctx, {
    clientVision: { ...ctx.domainSpec.client_vision, palette: { primary: "#EEEEEE" } },
    websiteBlueprint: {
      payload: {
        strategy: { experience_attributes: [], differentiation: [], forbid: [] },
        conversion: {},
        routes: [],
        design_direction: {
          palette_authority: {
            source: "first_party_design_spec",
            tokens: { primary: "#111111" },
            observed_characteristics: [],
          },
        },
      },
    },
  });
  assert.deepEqual(compileCreativeBrief(ctx).brand.palette, { primary: "#111111" });
});

void test("without a blueprint the brief carries the palette a resolved design spec declares", () => {
  const { ctx } = acceptedRun([]);
  delete ctx.websiteBlueprint;
  Object.assign(ctx.domainSpec, {
    design: { status: "resolved", palette: { primary: "#09B70E" } },
    client_vision: { palette: { primary: "#EEEEEE" } },
  });
  assert.deepEqual(compileCreativeBrief(ctx).brand.palette, { primary: "#09B70E" });
  Object.assign(ctx.domainSpec, { design: { status: "pending" } });
  assert.deepEqual(compileCreativeBrief(ctx).brand.palette, { primary: "#EEEEEE" });
});

void test("the brief never passes an observed palette as the brand's, and names what is missing", () => {
  const { ctx } = acceptedRun([]);
  delete ctx.domainSpec.client_vision;
  delete ctx.domainSpec.assets;
  Object.assign(ctx, {
    websiteBlueprint: {
      payload: {
        strategy: { experience_attributes: [], differentiation: [], forbid: [] },
        conversion: {},
        routes: [],
        design_direction: {
          palette_authority: {
            source: "none",
            tokens: { primary: "#123456" },
            observed_characteristics: ["competitors use navy"],
          },
        },
      },
    },
  });
  const brief = compileCreativeBrief(ctx);
  assert.deepEqual(brief.brand.palette, {});
  assert.deepEqual(brief.direction.market_look, ["competitors use navy"]);
  assert.ok(brief.unknown.includes("brand colours"));
  assert.ok(brief.unknown.includes("client photography"));
  assert.deepEqual(compileCreativeBrief(ctx), brief, "the same run gives the same brief");
});

void test("the plan authors after the content is accepted and before a picture is planned", () => {
  const options = {
    mode: "plan" as const,
    specPath: QAP_SPEC,
    buildIntent: "REDESIGN_IMPROVE" as const,
    realization: { mode: "semantic-compiler" as const, requestPath: TEMPLATE },
  };
  const names = (extra: object) =>
    buildFactoryExecutionPlan({ ...options, ...extra }).stages.map((entry) => entry.name);
  assert.ok(!names({}).includes("presentation-authoring"), "off unless selected");
  const selected = names({ authorPresentation: {} });
  const at = selected.indexOf("presentation-authoring");
  assert.ok(at > selected.indexOf("structured-content-projection"));
  assert.equal(selected[at + 1], "image-asset-planning");
  assert.throws(
    () => buildFactoryExecutionPlan({ ...options, buildIntent: "COPY", authorPresentation: {} }),
    /REDESIGN_IMPROVE/,
  );
  assert.throws(
    () =>
      buildFactoryExecutionPlan({
        ...options,
        authorPresentation: {},
        skipStages: ["presentation-authoring"],
      }),
    BuildError,
  );
});

void test("a build stopped before authoring resumes with the choice it was started with", () => {
  const rootDir = mkdtempSync(join(tmpdir(), "wbci-selection-"));
  assert.equal(recordedAuthoringSelection(rootDir), undefined);
  recordAuthoringSelection(rootDir, { acceptedSpec: "semantic/x.yaml" });
  assert.deepEqual(recordedAuthoringSelection(rootDir), { acceptedSpec: "semantic/x.yaml" });
});

void test("the command line never drops an accepted spec in silence", () => {
  assert.equal(selectAuthoring([]), undefined);
  assert.deepEqual(selectAuthoring(["--author-presentation"]), { selection: {}, chosenNow: true });
  for (const args of [["--presentation-spec", "a.yaml"], ["--presentation-spec="]])
    assert.throws(() => selectAuthoring(["--author-presentation", ...args]), /one argument/);

  const rootDir = mkdtempSync(join(tmpdir(), "wbci-select-"));
  const resumed = { buildId: "b1", rootDir };
  assert.equal(selectAuthoring([], resumed), undefined, "an unauthored build stays unauthored");
  assert.throws(() => selectAuthoring(["--author-presentation"], resumed), /start a new build/);
  recordAuthoringSelection(rootDir, { variant: "v9" });
  assert.deepEqual(selectAuthoring([], resumed), {
    selection: { variant: "v9" },
    chosenNow: false,
  });
  assert.deepEqual(selectAuthoring(["--presentation-spec=a.yaml"], resumed), {
    selection: { variant: "v9", acceptedSpec: "a.yaml" },
    chosenNow: true,
  });
});

void test("a refused reused build id leaves the earlier build's choice as it was", () => {
  const source = read("scripts/run-pipeline.ts");
  assert.ok(
    source.indexOf("recordAuthoringSelection(evidenceStore") > source.indexOf("SpendLedger.open("),
    "the ledger refuses a build id that already ran before anything is written",
  );
});
