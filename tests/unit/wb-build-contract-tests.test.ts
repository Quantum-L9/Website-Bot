// L9_META: layer=test, role=build_contract_catalog, status=active, version=1.0.0
//
// WB-BUILD-CONTRACT-TESTS-01 — Wave 1 (T01–T10).
//
// One canonical valid fixture (F00), produced by the real production stages
// (projection → image planning → assembly), and a mutation catalog that
// changes exactly one property of F00 per case. The oracle
// (tests/helpers/buildContractOracle.ts) derives every expectation from the
// accepted blueprint, content package and supplied client assets, never from
// the generated project. A valid fixture must report no finding; each
// mutation must report exactly its intended test ids — a crash, parse error
// or unrelated finding is not a detected defect.
//
// Wave 2 (browser geometry, F01/F11/F12/F18) and Wave 3 (release order,
// F14/F15) are out of scope here.

import assert from "node:assert/strict";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import type { VisualRequirement } from "@quantum-l9/bot-interop";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import type { ImageAssetPlan } from "../../src/pipeline/evidence/ImageAssetPlan.js";
import { FACTUAL_ROLES } from "../../src/services/images/ImageAssetPlanner.js";
import {
  type AcceptedInputs,
  type AssembledSite,
  type ContractTestId,
  checkBuildContract,
  findingIds,
  INV09_FACTUAL_ROLES,
  readAssembledSite,
} from "../helpers/buildContractOracle.js";
import {
  compilerRealizationStage,
  editRealizedSiteData,
  type RealizedSiteData,
  realizeCompilerPathFixture,
} from "../helpers/compilerPathFixture.js";
import { ROUTES, redesignContext } from "../helpers/redesignAssemblyFixture.js";
import { cleanupContext } from "../helpers/siteFactoryFixture.js";

const SLUGS = ROUTES.map((route) => route.slug);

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

/** F00 visual requirements: a client asset for every factual slot, one missing illustration. */
function f00Requirements(
  heroProvenance: VisualRequirement["preferred_provenance"] = ["source", "generated"],
) {
  return [
    requirement("global:logo", "global", "global", "logo", ["source"], true),
    requirement("/:hero", "/", "hero", "hero", heroProvenance, true),
    requirement("/:repairs:service", "/", "repairs", "service", ["source", "generated"]),
    requirement("/:installs:service", "/", "installs", "service", ["source", "generated"]),
    requirement("/:story:team", "/", "story", "team", ["source"]),
    // The one genuinely missing illustration: only this slot may be generated.
    requirement("/:how:process", "/", "how", "process", ["generated"]),
  ];
}

const F00_PROVIDED = [
  { id: "brand-logo", intendedPlacement: "global:logo" },
  { id: "storefront", intendedPlacement: "/:hero" },
  { id: "repair-van", intendedPlacement: "/:service#repairs" },
  { id: "new-heater", intendedPlacement: "/:service#installs" },
  { id: "crew-photo", intendedPlacement: "/:team" },
];

/** F00 plus a client photo no slot asks for: it is owed to the gallery inventory, unchanged. */
const WITH_SPARE_PHOTO = [
  ...F00_PROVIDED,
  { id: "spare-photo", altText: "Completed bathroom remodel" },
];
const GALLERY_GAP =
  "M5-WIT-G08: the compiler path prepares no gallery, so an unplaced client photo is not published at all. Owner: L6 seam.";

interface Built {
  ctx: BuildContext;
  accepted: AcceptedInputs;
  site: AssembledSite;
  plan: ImageAssetPlan | undefined;
}

type FixtureOptions = Parameters<typeof redesignContext>[0];

/** Build a fixture through the real production stages and read the result back from disk. */
async function build(overrides: Partial<FixtureOptions> = {}): Promise<Built> {
  const ctx = await redesignContext({
    generation: true,
    provided: F00_PROVIDED,
    visualRequirements: f00Requirements(),
    ...overrides,
  });
  await realizeCompilerPathFixture(ctx);
  assert.ok(ctx.websiteBlueprint && ctx.structuredContentPackage);
  return {
    ctx,
    accepted: {
      blueprint: ctx.websiteBlueprint,
      contentPackage: ctx.structuredContentPackage,
      domainSpec: ctx.domainSpec,
    },
    site: readAssembledSite(ctx.outputDir, SLUGS),
    plan: ctx.imageAssetPlan,
  };
}

async function withBuild(
  overrides: Partial<FixtureOptions>,
  body: (built: Built) => void | Promise<void>,
): Promise<void> {
  const built = await build(overrides);
  try {
    await body(built);
  } finally {
    cleanupContext(built.ctx);
  }
}

function report(built: Built, plan: ImageAssetPlan | undefined = built.plan) {
  const site = readAssembledSite(built.ctx.outputDir, SLUGS);
  return checkBuildContract(built.accepted, site, plan);
}

type HomeRoute = {
  /** The home route's presentation: what each section shows and how. */
  presented: (id: string) => RealizedSiteData["presentation"]["routes"][number]["sections"][number];
  /** The home route's content sections, the copy the presentation binds. */
  copy: (id: string) => RealizedSiteData["content"][number]["sections"][number];
  presentation: RealizedSiteData["presentation"]["routes"][number];
  content: RealizedSiteData["content"][number];
  site: RealizedSiteData;
};

/** Mutate what the realized home page renders (an output mutation). */
function editHome(outputDir: string, edit: (home: HomeRoute) => void): void {
  editRealizedSiteData(outputDir, (site) => {
    const presentation = site.presentation.routes.find((route) => route.route === "/");
    const content = site.content.find((route) => route.path === "/");
    assert.ok(presentation && content, "the realized site carries the home route");
    edit({
      site,
      presentation,
      content,
      presented: (id) => {
        const found = presentation.sections.find((section) => section.content.includes(id));
        assert.ok(found, `presentation section ${id}`);
        return found;
      },
      copy: (id) => {
        const found = content.sections.find((section) => section.section_id === id);
        assert.ok(found, `content section ${id}`);
        return found;
      },
    });
  });
}

type Images = Record<string, RealizedSiteData["images"][number]>;

/** Mutate the delivered images of the realized site in place, keyed by placement. */
function editRegistry(outputDir: string, edit: (images: Images) => void): void {
  editRealizedSiteData(outputDir, (site) => {
    const images: Images = Object.fromEntries(site.images.map((image) => [image.placement, image]));
    edit(images);
    site.images = Object.entries(images).map(([placement, entry]) => ({ ...entry, placement }));
  });
}

/** Bullets and steps set as running paragraphs: the approved words, their structure lost. */
function flattenBlocks(section: { blocks: Array<{ kind: string; items?: string[] }> }): void {
  section.blocks = section.blocks.map((block) =>
    block.items ? { kind: "paragraph", text: block.items.join(" ") } : block,
  );
}

function generatedInPlan(plan: ImageAssetPlan | undefined, placement: string): ImageAssetPlan {
  assert.ok(plan);
  const copy = structuredClone(plan);
  const asset = copy.assets.find((entry) => entry.placement === placement);
  assert.ok(asset, `plan carries ${placement}`);
  asset.resolution = {
    source: "generated",
    compiledBrief: { slotId: asset.slotId, intent: "synthetic" },
  };
  return copy;
}

function assertOnly(built: Built, expected: ContractTestId[], plan?: ImageAssetPlan): void {
  const findings = report(built, plan ?? built.plan);
  assert.deepEqual(findingIds(findings), expected, JSON.stringify(findings, null, 2));
}

// ---- Positive controls ------------------------------------------------------

void test("F00 valid-redesign: the real pipeline output satisfies T01–T10", async () => {
  await withBuild({}, (built) => {
    assert.deepEqual(report(built), []);
    // T09 positive: the single missing illustration is the only generated slot.
    const generated = (built.plan?.assets ?? []).filter((a) => a.resolution.source === "generated");
    assert.deepEqual(
      generated.map((a) => a.placement),
      ["/:process"],
    );
  });
});

void test("F00 gallery: an unplaced client photo is published in the gallery, bytes unchanged (open gap M5-WIT-G08)", {
  todo: GALLERY_GAP,
}, async () => {
  await withBuild({ provided: WITH_SPARE_PHOTO }, (built) => {
    assert.ok(built.site.gallery.some((entry) => entry.source === "provided"));
    assert.deepEqual(report(built), []);
  });
});

void test("G08 witness: the oracle reports the unplaced client photo the compiler path leaves out", async () => {
  await withBuild({ provided: WITH_SPARE_PHOTO }, (built) => {
    const findings = report(built);
    assert.deepEqual(
      findings.map((finding) => [finding.id, finding.placement]),
      [["T08", "gallery:spare-photo"]],
    );
  });
});

void test("T02 production: a quote and an eyebrow of the accepted package are rendered (open gap M5-MIG-G04)", {
  todo: "M5-MIG-G04: CompilerRealizationStage realizes a package with a quote block or an eyebrow, and the shell shows neither, so approved copy is lost without an error. Owner: L6 seam (refuse or project them) + L3 shell templates.",
}, async () => {
  const ctx = await redesignContext({});
  // The package exactly as accepted: the fixture's projection is not applied to it.
  const accepted = structuredClone(ctx.structuredContentPackage);
  assert.ok(ctx.websiteBlueprint && accepted);
  try {
    const stage = compilerRealizationStage(ctx);
    ctx.structuredContentPackage = accepted;
    await stage.run(ctx);
    const inputs = {
      blueprint: ctx.websiteBlueprint,
      contentPackage: accepted,
      domainSpec: ctx.domainSpec,
    };
    assert.deepEqual(
      checkBuildContract(inputs, readAssembledSite(ctx.outputDir, SLUGS), undefined),
      [],
    );
  } finally {
    cleanupContext(ctx);
  }
});

void test("F07 shuffled-content: reordering every content-package section array changes nothing", async () => {
  const reference = await build();
  try {
    await withBuild(
      {
        routes: (routes) =>
          routes.map((route) => ({ ...route, sections: [...route.sections].reverse() })),
      },
      (shuffled) => {
        assert.deepEqual(report(shuffled), []);
        for (const slug of SLUGS) {
          assert.deepEqual(
            shuffled.site.pages.get(slug),
            reference.site.pages.get(slug),
            `${slug} renders identically`,
          );
        }
      },
    );
  } finally {
    cleanupContext(reference.ctx);
  }
});

void test("F13 text-only-editorial: a route the blueprint gives no imagery passes without images", async () => {
  await withBuild({}, (built) => {
    const drains = built.site.pages.get("/services/drains") ?? [];
    assert.ok(drains.length > 0);
    assert.ok(drains.every((section) => section.imagePlacement === null));
    assert.deepEqual(report(built), []);
  });
});

// ---- Production-input variants (the pipeline itself must hold the contract) --

void test("T07 production: an assigned client hero wins even when the blueprint prefers generation", async () => {
  await withBuild({ visualRequirements: f00Requirements(["generated"]) }, (built) => {
    assert.deepEqual(report(built), []);
  });
});

void test("T10 production: a missing team photo is left unresolved, never generated", async () => {
  await withBuild(
    {
      provided: F00_PROVIDED.filter((image) => image.id !== "crew-photo"),
      visualRequirements: f00Requirements().map((r) =>
        r.role === "team" ? { ...r, preferred_provenance: ["source", "generated"] } : r,
      ),
    },
    (built) => {
      const team = built.plan?.assets.find((asset) => asset.placement === "/:team");
      assert.equal(team?.resolution.source, "unresolved");
      assert.deepEqual(report(built), []);
    },
  );
});

void test("INV-09 roles: the production planner protects at least every role the contract names", () => {
  for (const role of INV09_FACTUAL_ROLES) assert.ok(FACTUAL_ROLES.has(role), role);
});

// ---- Mutation catalog: each must fail for exactly its intended reason --------

void test("F10 reordered-sections: services moved before the hero fails T01", async () => {
  await withBuild({}, (built) => {
    editHome(built.ctx.outputDir, ({ presentation }) => {
      const [hero, how, repairs] = presentation.sections.splice(0, 3);
      presentation.sections.unshift(repairs, hero, how);
      // The repairs section carries no lede, and a fold that asks for one stops the build.
      presentation.fold = ["heading"];
    });
    assertOnly(built, ["T01"]);
  });
});

void test("F02-content: a section rendering another section's copy fails T02", async () => {
  await withBuild({}, (built) => {
    editHome(built.ctx.outputDir, ({ copy }) => {
      const { heading, blocks } = copy("installs");
      Object.assign(copy("repairs"), { heading, blocks });
    });
    assertOnly(built, ["T02"]);
  });
});

void test("F08 flattened-content: bullets and steps rendered as paragraphs fail T03", async () => {
  await withBuild({}, (built) => {
    editHome(built.ctx.outputDir, ({ content }) => content.sections.forEach(flattenBlocks));
    const findings = report(built);
    assert.deepEqual(findingIds(findings), ["T03"], JSON.stringify(findings, null, 2));
    assert.deepEqual(
      findings.map((f) => f.sectionId).sort(),
      ["how", "installs", "proof", "repairs"],
      "exactly the sections that carried bullets or steps",
    );
  });
});

void test("F09 missing-cta-link: a CTA label with no destination fails T04", async () => {
  await withBuild({}, (built) => {
    editHome(built.ctx.outputDir, ({ copy }) => {
      const hero = copy("hero");
      hero.cta = { label: hero.cta?.label ?? "", action: "" };
    });
    const findings = report(built);
    assert.deepEqual(findingIds(findings), ["T04"]);
    assert.ok(findings.every((f) => f.sectionId === "hero"));
  });
});

void test("F09b off-site-cta: a CTA pointing outside the canonical routes fails T04", async () => {
  await withBuild({}, (built) => {
    editHome(built.ctx.outputDir, ({ copy, presented }) => {
      const closing = copy("closing");
      closing.cta = { label: closing.cta?.label ?? "", action: "/nowhere" };
      presented("closing").actions = "secondary";
    });
    assertOnly(built, ["T04"]);
  });
});

void test("F09c raw-actions: every section showing its content CTA as stored fails T04 on each unverified link", async () => {
  await withBuild({}, (built) => {
    // Section.astro renders a secondary action's stored value as the href.
    editHome(built.ctx.outputDir, ({ presentation }) => {
      for (const section of presentation.sections) section.actions = "secondary";
    });
    const findings = report(built);
    assert.deepEqual(findingIds(findings), ["T04"], JSON.stringify(findings, null, 2));
    assert.deepEqual(
      findings.map((f) => f.sectionId),
      ["repairs", "story", "closing"],
      "the external booking URL, the call action and the unbound primary action",
    );
  });
});

void test("F02 unplaced-image: hero file on disk but unpublished fails T05", async () => {
  await withBuild({}, (built) => {
    editRegistry(built.ctx.outputDir, (images) => {
      delete images["/:hero"];
    });
    assertOnly(built, ["T05"]);
  });
});

void test("F03 swapped-images: two same-role service images switched fails T06", async () => {
  await withBuild({}, (built) => {
    // A section finds its picture by placement, so switched pictures are switched placements.
    editRegistry(built.ctx.outputDir, (images) => {
      const repairs = images["/:service#repairs"];
      images["/:service#repairs"] = images["/:service#installs"];
      images["/:service#installs"] = repairs;
    });
    const findings = report(built);
    assert.deepEqual(findingIds(findings), ["T06"]);
    assert.deepEqual(findings.map((f) => f.placement).sort(), [
      "/:service#installs",
      "/:service#repairs",
    ]);
  });
});

void test("F03b collapsed-images: one image shown in both same-role sections fails T06", async () => {
  await withBuild({}, (built) => {
    editRegistry(built.ctx.outputDir, (images) => {
      images["/:service#installs"] = { ...images["/:service#repairs"] };
    });
    assertOnly(built, ["T06"]);
  });
});

void test("F04 modified-logo: a recompressed or recolored published logo fails T08", async () => {
  await withBuild({}, (built) => {
    const logo = built.site.images["global:logo"];
    assert.ok(logo);
    const file = join(built.ctx.outputDir, "public", logo.src);
    const bytes = readFileSync(file);
    writeFileSync(file, Buffer.concat([bytes, Buffer.from("recolored")]));
    const findings = report(built);
    assert.deepEqual(findingIds(findings), ["T08"]);
    assert.equal(findings[0].placement, "global:logo");
  });
});

void test("F04b modified-gallery-photo: a changed unplaced client photo fails T08 (open gap M5-WIT-G08)", {
  todo: GALLERY_GAP,
}, async () => {
  await withBuild({ provided: WITH_SPARE_PHOTO }, (built) => {
    const photo = built.site.gallery.find((entry) => entry.source === "provided");
    assert.ok(photo, "the unplaced client photo is published");
    const file = join(built.ctx.outputDir, "public", photo.src);
    writeFileSync(file, Buffer.concat([readFileSync(file), Buffer.from("x")]));
    assertOnly(built, ["T08"]);
  });
});

void test("F05 generated-logo: a synthetic logo in place of the supplied one fails T07 and T10", async () => {
  await withBuild({}, (built) => {
    editRegistry(built.ctx.outputDir, (images) => {
      images["global:logo"] = { ...images["global:logo"], source: "generated" };
    });
    assertOnly(built, ["T07", "T10"], generatedInPlan(built.plan, "global:logo"));
  });
});

void test("F06 unnecessary-generation: a generated hero despite a supplied one fails T07 and T09", async () => {
  await withBuild({}, (built) => {
    editRegistry(built.ctx.outputDir, (images) => {
      images["/:hero"] = { ...images["/:hero"], source: "generated" };
    });
    assertOnly(built, ["T07", "T09"], generatedInPlan(built.plan, "/:hero"));
  });
});

void test("F06b generated-team: a synthetic team portrait fails T07 and T10", async () => {
  await withBuild({}, (built) => {
    assertOnly(built, ["T07", "T10"], generatedInPlan(built.plan, "/:team"));
  });
});

void test("F03c swapped-files: two client photos exchanged inside the published registry fails T06", async () => {
  await withBuild({}, (built) => {
    editRegistry(built.ctx.outputDir, (images) => {
      const repairs = images["/:service#repairs"];
      const installs = images["/:service#installs"];
      [repairs.src, installs.src] = [installs.src, repairs.src];
    });
    const findings = report(built);
    assert.deepEqual(findingIds(findings), ["T06"], JSON.stringify(findings, null, 2));
    assert.deepEqual(findings.map((f) => f.placement).sort(), [
      "/:service#installs",
      "/:service#repairs",
    ]);
  });
});

// ---- Oracle hardening: one mutation per way a violating site could pass -----
//
// Each row is a single output (or plan) mutation of the valid F00 build and
// the exact contract tests it must fail. The bytes, generation and binding
// checks never trust the output's own labels: several rows relabel a
// violation to look legitimate.

const publicFile = (built: Built, src: unknown): string =>
  join(built.ctx.outputDir, "public", String(src));

interface Mutation {
  name: string;
  expected: ContractTestId[];
  /** Mutates the assembled output; returns a replacement plan when the plan is mutated. */
  mutate: (built: Built) => ImageAssetPlan | undefined;
}

const onHome =
  (edit: (home: HomeRoute) => void) =>
  (built: Built): undefined => {
    editHome(built.ctx.outputDir, edit);
    return undefined;
  };
const onRegistry =
  (edit: Parameters<typeof editRegistry>[1]) =>
  (built: Built): undefined => {
    editRegistry(built.ctx.outputDir, edit);
    return undefined;
  };

const MUTATIONS: Mutation[] = [
  {
    name: "an unapproved section appended to the page fails T01 and T02",
    expected: ["T01", "T02"],
    mutate: onHome(({ presentation, content }) => {
      content.sections.push({ section_id: "promo", heading: "50% off!", blocks: [] });
      presentation.sections.push({ content: ["promo"], intent: "explain" });
    }),
  },
  {
    name: "a section rendered as another kind of section fails T03",
    expected: ["T03"],
    mutate: onHome(({ presented }) => {
      presented("repairs").intent = "invite";
    }),
  },
  {
    name: "a hero rendered as ordinary content fails T03",
    expected: ["T03"],
    mutate: onHome(({ presented }) => {
      presented("hero").intent = "explain";
    }),
  },
  {
    name: "one section's bullets rendered as a paragraph fails T03",
    expected: ["T03"],
    mutate: onHome(({ copy }) => flattenBlocks(copy("repairs"))),
  },
  {
    name: "an approved FAQ answer rewritten fails T02",
    expected: ["T02"],
    mutate: onHome(({ content }) => {
      content.faqs = [{ question: "Do you work weekends?", answer: "No, never." }];
    }),
  },
  {
    name: "the approved FAQs dropped from the FAQ section fails T02",
    expected: ["T02"],
    mutate: onHome(({ presented }) => {
      presented("questions").content = ["questions"];
    }),
  },
  {
    name: "a primary-action CTA rerouted to another canonical route fails T04",
    expected: ["T04"],
    mutate: onHome(({ site }) => {
      assert.ok(site.leadCapture.primary_action);
      site.leadCapture.primary_action.href = "/services/drains";
    }),
  },
  {
    name: "an unsupported external action manufactured as an internal link fails T04",
    expected: ["T04"],
    mutate: onHome(({ copy, presented }) => {
      copy("repairs").cta = { label: "Book a repair", action: "/contact" };
      presented("repairs").actions = "secondary";
    }),
  },
  {
    name: "an unverified call action manufactured as an internal link fails T04",
    expected: ["T04"],
    mutate: onHome(({ copy, presented }) => {
      copy("story").cta = { label: "Call now", action: "/contact" };
      presented("story").actions = "secondary";
    }),
  },
  {
    name: "a section's secondary action rendered from its raw external URL fails T04",
    expected: ["T04"],
    mutate: onHome(({ presented }) => {
      presented("repairs").actions = "secondary";
    }),
  },
  {
    name: "an approved CTA dropped fails T04",
    expected: ["T04"],
    mutate: onHome(({ presented }) => {
      delete presented("closing").actions;
    }),
  },
  {
    name: "the hero image moved out of the hero section fails T05",
    expected: ["T05"],
    mutate: onHome(({ presented }) => {
      presented("how").image = presented("hero").image;
      delete presented("hero").image;
    }),
  },
  {
    name: "the hero image bound in place of another section's image fails T05 and T06",
    expected: ["T05", "T06"],
    mutate: onHome(({ presented }) => {
      presented("installs").image = presented("hero").image;
      delete presented("hero").image;
    }),
  },
  {
    name: "the hero image also shown in another section fails T05",
    expected: ["T05"],
    // A section shows only a picture of its own, so the second placement has to be one too.
    mutate: (built) => {
      editRegistry(built.ctx.outputDir, (images) => {
        images["/:hero#proof"] = { ...images["/:hero"] };
      });
      editHome(built.ctx.outputDir, ({ presented }) => {
        presented("proof").image = presented("hero").image;
      });
      return undefined;
    },
  },
  {
    name: "a generated illustration bound to the wrong section fails T06",
    expected: ["T06"],
    mutate: (built) => {
      editRegistry(built.ctx.outputDir, (images) => {
        images["/:process"] = { ...images["/:hero"], src: "/images/gen.png", source: "generated" };
      });
      editHome(built.ctx.outputDir, ({ presented }) => {
        presented("proof").image = presented("how").image;
        delete presented("how").image;
      });
      return undefined;
    },
  },
  {
    name: "a team slot relabeled source-site but showing the storefront file fails T06 and T07",
    expected: ["T06", "T07"],
    mutate: onRegistry((images) => {
      images["/:team"] = { ...images["/:team"], src: images["/:hero"].src, source: "source-site" };
    }),
  },
  {
    name: "a hero file overwritten with another client photo's bytes fails T06",
    expected: ["T06"],
    mutate: (built) => {
      copyFileSync(
        publicFile(built, built.site.images["/:service#repairs"]?.src),
        publicFile(built, built.site.images["/:hero"]?.src),
      );
      return undefined;
    },
  },
  {
    name: "an assigned logo left unpublished fails T07",
    expected: ["T07"],
    mutate: onRegistry((images) => {
      delete images["global:logo"];
    }),
  },
  {
    name: "a hero relabeled generated in the registry alone fails T07 and T09",
    expected: ["T07", "T09"],
    mutate: onRegistry((images) => {
      images["/:hero"] = { ...images["/:hero"], source: "generated" };
    }),
  },
  {
    name: "a logo generated in the plan alone fails T07 and T10",
    expected: ["T07", "T10"],
    mutate: (built) => generatedInPlan(built.plan, "global:logo"),
  },
  {
    name: "an altered logo relabeled source-site fails T07 and T08",
    expected: ["T07", "T08"],
    mutate: (built) => {
      const file = publicFile(built, built.site.images["global:logo"]?.src);
      writeFileSync(file, Buffer.concat([readFileSync(file), Buffer.from("recolored")]));
      editRegistry(built.ctx.outputDir, (images) => {
        images["global:logo"] = { ...images["global:logo"], source: "source-site" };
      });
      return undefined;
    },
  },
  {
    name: "a placed client photo with altered bytes fails T08",
    expected: ["T08"],
    mutate: (built) => {
      const file = publicFile(built, built.site.images["/:team"]?.src);
      writeFileSync(file, Buffer.concat([readFileSync(file), Buffer.from("altered")]));
      return undefined;
    },
  },
  {
    name: "a synthetic photo added to the gallery fails T10",
    expected: ["T10"],
    mutate: onRegistry((images) => {
      images["/:gallery"] = {
        ...images["/:hero"],
        src: "/images/fake-project.png",
        source: "generated",
      };
    }),
  },
  {
    name: "a synthetic badge published under a key no requirement names fails T10",
    expected: ["T10"],
    mutate: onRegistry((images) => {
      images["global:badge"] = {
        ...images["global:logo"],
        src: "/images/fake-badge.png",
        source: "generated",
      };
    }),
  },
];

for (const mutation of MUTATIONS) {
  void test(`oracle: ${mutation.name}`, async () => {
    await withBuild({}, (built) => {
      const plan = mutation.mutate(built);
      assertOnly(built, mutation.expected, plan);
    });
  });
}

void test("oracle: a gallery photo replaced by another client file's bytes fails T08 (open gap M5-WIT-G08)", {
  todo: GALLERY_GAP,
}, async () => {
  await withBuild({ provided: WITH_SPARE_PHOTO }, (built) => {
    const photo = built.site.gallery.find((entry) => entry.source === "provided");
    assert.ok(photo, "the unplaced client photo is published");
    copyFileSync(publicFile(built, built.site.images["/:team"]?.src), publicFile(built, photo.src));
    assertOnly(built, ["T08"]);
  });
});
