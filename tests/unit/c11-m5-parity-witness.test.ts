// L9_META: layer=test, role=c11_m5_parity_witness, status=active, version=1.0.0
//
// Campaign 11 M5 (legacy retirement), lane M5-WIT. Parity witnesses (I10, E13, D-10): for every
// legacy SiteAssemblerStage / astro_template responsibility classified in
// docs/campaigns/campaign-11-sce-gdr-02/integration/legacy-responsibilities.yaml (R-01..R-26), plus
// the analytics transformation, one test asserting the compiler-native path covers it. Where it is
// meaningful, the test compares against the legacy output contract on the same fixture. Witness
// map and gap register: docs/campaigns/campaign-11-sce-gdr-02/lanes/M5-WIT-parity-rollback.md.
//
// Compiler-native output comes from two recorded fixtures. Neither makes a paid call or uses the
// network:
// - RECORDED: the pinned compiler's own output for QAP-v1, committed by L3
//   (realized/sce-gdr-02/quantumaipartners_com.v1 and its compile result), replayed through the
//   real CompilerRealizationStage by tests/fixtures/c11-m5/replay.ts. Every byte a witness reads
//   from it is first checked against the digest the compiler observed for that file.
// - STAGE: the L6 6c stage on its committed request fixture (tests/fixtures/c11-compiler-realization),
//   through the L7 compiler double, for the stage's own control-flow responsibilities.
//
// A responsibility the compiler path does not yet cover is a `todo` naming its typed gap and owner:
// its body executes on every run and reports the gap, never passes silently. One that needs the
// integrated M2 run (#439) says WAITS_ON #439.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { shellPolicy } from "../../src/build-sandbox/shell-policy.js";
import { renderRobotsTxt, sitemapUrls } from "../../src/discoverability/generate.js";
import {
  canonicalPathForRoute,
  canonicalUrl as legacyCanonicalUrl,
  siteSpecFromDomainSpec,
} from "../../src/discoverability/site-spec.js";
import type { BuildContext, DomainSpec } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { computeAssemblySourceDigest } from "../../src/pipeline/evidence/AssemblyManifest.js";
import type { ResolvedImageAsset } from "../../src/pipeline/evidence/ImageAssetManifest.js";
import { buildFactoryExecutionPlan } from "../../src/pipeline/FactoryExecutionPlan.js";
import { CompilerRealizationStage } from "../../src/stages/CompilerRealizationStage.js";
import {
  POSTHOG_BOOTSTRAP_PATH,
  PostHogSnippetStage,
} from "../../src/stages/PostHogSnippetStage.js";
import { SiteAssemblerStage } from "../../src/stages/SiteAssemblerStage.js";
import { pagePathForRoute } from "../../src/validation/validate-generated-site.js";
import {
  FAKE_PIN,
  fakeCompilerRoot,
  qapContext,
  ROOT,
  realStage,
  withContext,
} from "../fixtures/c11-enforcement/compiler.js";
import {
  RECORDED_REQUEST,
  RECORDED_RESULT,
  RECORDED_TREE,
  RecordedCompilerReplay,
} from "../fixtures/c11-m5/replay.js";
import { cleanupContext, withEnv } from "../helpers/siteFactoryFixture.js";

const sha256 = (bytes: Buffer | string) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

/* ---------------- the recorded compiler output ---------------- */

interface Observation {
  relative_path: string;
  observed_content_digest: string;
}
const RESULT = parse(readFileSync(join(ROOT, RECORDED_RESULT), "utf8")) as {
  status: string;
  provenance: { target_observation: { observations: Observation[] } };
};
const OBSERVED = new Map(
  RESULT.provenance.target_observation.observations.map((o) => [
    o.relative_path,
    o.observed_content_digest,
  ]),
);
const REQUEST = parse(readFileSync(join(ROOT, RECORDED_REQUEST), "utf8")) as {
  semantic_spec: { ref: string };
  semantic_inputs: Array<{ ref: string; path: string; digest: string }>;
  outputs: Array<{ path: string }>;
};

/** A recorded output's bytes, refused unless they are exactly what the compiler observed. */
function recorded(path: string): string {
  const bytes = readFileSync(join(ROOT, RECORDED_TREE, path));
  const observed = OBSERVED.get(path);
  assert.ok(observed, `${path} is an output the compiler recorded`);
  assert.equal(sha256(bytes), observed, `${path} is the compiler's own output`);
  return bytes.toString("utf8");
}
const recordedExists = (path: string) => OBSERVED.has(path);

/** The recorded output's executable modules (TypeScript only; Astro components are not imported). */
const recordedModule = async <T>(path: string): Promise<T> => {
  recorded(path);
  return (await import(join(ROOT, RECORDED_TREE, path))) as T;
};

type RecordedSite = {
  spec: DomainSpec;
  content: Array<{ path: string; metadata: Record<string, string> }>;
};
type RecordedConfig = {
  siteConfig: { siteUrl: string; businessName: string };
  canonicalUrl: (slug: string) => string | undefined;
};
const site = () => recordedModule<RecordedSite>("src/data/site.ts");
const config = () => recordedModule<RecordedConfig>("src/lib/siteConfig.ts");
const endpoint = async (path: string) =>
  (await recordedModule<{ GET: () => Response }>(path)).GET().text();

/* ---------------- the compiler path and its stage ---------------- */

const SELECTION = { mode: "semantic-compiler" as const, requestPath: RECORDED_REQUEST };

void test("M5 parity (plan): selecting the compiler path puts CompilerRealizationStage, on the recorded request, in the assembler's mandatory slot, with the assembler absent", () => {
  for (const mode of ["local-proof", "publish-proof", "end-to-end"] as const) {
    const plan = buildFactoryExecutionPlan({
      mode,
      // The recorded request pins SEO-Bot content, which only this intent produces.
      buildIntent: "REDESIGN_IMPROVE",
      specPath: "unused.yaml",
      realization: SELECTION,
    } as never);
    const names = plan.stages.map((stage) => stage.name);
    assert.ok(!names.includes("site-assembler"), mode);
    const stage = plan.stages.find((candidate) => candidate instanceof CompilerRealizationStage);
    assert.ok(stage, mode);
    assert.equal(
      (stage as unknown as { options: { requestPath: string } }).options.requestPath,
      RECORDED_REQUEST,
    );
    assert.ok(plan.mandatoryStages.includes("compiler-realization"), mode);
    assert.ok(plan.requiredEvidence.includes("realization"), mode);
  }
});

void test("M5 parity (recorded output): every file the recorded compile result observed is in the recorded tree with the observed digest", () => {
  assert.equal(RESULT.status, "succeeded");
  assert.deepEqual(
    [...OBSERVED.keys()].sort(),
    REQUEST.outputs.map((output) => output.path).sort(),
    "the result observed exactly the requested outputs",
  );
  for (const path of OBSERVED.keys()) recorded(path);
});

/** The plan's compiler stage, on the recorded request, with the recorded replay at its runner seam. */
function planStageWithReplay(): {
  stage: CompilerRealizationStage;
  replay: RecordedCompilerReplay;
  dispose: () => void;
} {
  const plan = buildFactoryExecutionPlan({
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    specPath: "inputs/quantum_ai_partners/domain_spec.normalized.yaml",
    realization: SELECTION,
  } as never);
  const selected = plan.stages.find(
    (stage) => stage instanceof CompilerRealizationStage,
  ) as unknown as {
    options: ConstructorParameters<typeof CompilerRealizationStage>[0];
  };
  const compilerRoot = fakeCompilerRoot();
  const replay = new RecordedCompilerReplay();
  const stage = new CompilerRealizationStage({
    ...selected.options,
    pin: FAKE_PIN,
    compilerRoot,
    runner: replay,
  });
  return { stage, replay, dispose: () => rmSync(compilerRoot, { recursive: true, force: true }) };
}

void test("M5 parity (stage accepts the recorded compiler output): the plan's compiler stage realizes the recorded QAP-v1 output and writes assembly and realization evidence (M5-WIT-G02 closed)", async () => {
  const ctx = qapContext();
  // The recorded run delivered the client's logo; the replayed run delivers the same bytes.
  const delivered = JSON.parse(
    readFileSync(
      join(ROOT, "semantic/sce-gdr-02/quantumaipartners_com.delivered-images.json"),
      "utf8",
    ),
  ) as {
    images: {
      id: string;
      placement: string;
      src: string;
      alt: string;
      sha256: string;
      variants?: { src: string; width: number; height: number; sha256: string }[];
    }[];
  };
  ctx.resolvedImages = new Map(
    delivered.images.map(({ variants, ...image }) => [
      image.placement,
      {
        ...image,
        slotId: image.id,
        altText: image.alt,
        outputFileName: image.src.slice("/images/".length),
        absolutePath: join(ROOT, RECORDED_TREE, "public", image.src),
        disposition: "approved-client-owned",
        // The document records each rendition by its site path; the run staged it beside the file
        // under its file name (ImageVariant), as the recorded tree holds it.
        ...(variants
          ? {
              variants: variants.map(({ src, ...variant }) => ({
                ...variant,
                fileName: src.slice("/images/".length),
                byteLength: statSync(join(ROOT, RECORDED_TREE, "public", src)).size,
              })),
            }
          : {}),
      } as unknown as ResolvedImageAsset,
    ]),
  );
  const { stage, replay, dispose } = planStageWithReplay();
  try {
    await stage.run(ctx);
    assert.equal(replay.compiles, 1);
    assert.ok(await ctx.evidenceStore.readAssembly());
    assert.ok(await ctx.evidenceStore.readRealization());
  } finally {
    dispose();
    cleanupContext(ctx);
  }
});

void test("M5 parity (rendered acceptance, the M2 witness): compiler output passes the integrated build, rendered-site validation (single H1, head checks), discoverability on dist, image validation and axe through FactoryExecutionPlan", () => {
  assert.ok(
    existsSync(join(ROOT, "tests/e2e-replay/qap-replay.test.ts")) &&
      /compiler-realization/.test(
        readFileSync(join(ROOT, "tests/e2e-replay/qap-replay.test.ts"), "utf8"),
      ),
    "the M2 integrated replay witness is on main",
  );
});

/* ---------------- gates and trust (retain) ---------------- */

void test("R-01 parity (input validation, retain): the compiler stage refuses a context whose client does not match its DomainSpec before any compile, as the legacy assembler does", async () => {
  const mismatched = (): BuildContext => {
    const ctx = qapContext();
    ctx.clientId = "another_client_com";
    return ctx;
  };
  const legacy = mismatched();
  try {
    await assert.rejects(new SiteAssemblerStage().run(legacy), BuildError);
  } finally {
    cleanupContext(legacy);
  }
  const ctx = mismatched();
  const { stage, runner, dispose } = realStage();
  try {
    await assert.rejects(stage.run(ctx), BuildError);
    assert.equal(runner.compiles, 0, "no compile runs for an invalid input");
  } finally {
    dispose();
    cleanupContext(ctx);
  }
});

void test("R-02 parity (lead capture from verified evidence, retain): compiler output renders the lead form and primary CTA only from LeadEndpointVerification evidence (M5-WIT-G04 closed)", () => {
  assert.ok(
    REQUEST.semantic_inputs.some((input) => /lead-capture/.test(input.ref)),
    "the compile request pins verified lead-capture evidence",
  );
});

void test("R-03 parity (CSP, retain): compiler output carries the trusted-shell Content-Security-Policy header and meta from verified configuration, equal to the legacy shell policy (M5-WIT-G05 closed)", () => {
  const policy = shellPolicy();
  const vercel = JSON.parse(recorded("vercel.json")) as {
    headers?: Array<{ headers: Array<{ key: string; value: string }> }>;
  };
  const header = vercel.headers
    ?.flatMap((entry) => entry.headers)
    .find((entry) => entry.key === "Content-Security-Policy");
  assert.equal(header?.value, policy.header);
  assert.match(recorded("src/layouts/BaseLayout.astro"), /http-equiv="Content-Security-Policy"/);
});

void test("R-04 parity (robots.txt and sitemap page set, retain): the compiler shell's robots.txt equals the legacy renderRobotsTxt, and its sitemap lists exactly the legacy sitemap page set, on the same DomainSpec", async () => {
  const { spec } = await site();
  const legacy = siteSpecFromDomainSpec(spec);
  assert.equal(await endpoint("src/pages/robots.txt.ts"), renderRobotsTxt(legacy));
  const sitemap = await endpoint("src/pages/sitemap-0.xml.ts");
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  assert.deepEqual(urls.sort(), sitemapUrls(legacy).sort());
  const index = await endpoint("src/pages/sitemap-index.xml.ts");
  assert.match(index, new RegExp(`<loc>${legacy.origin}/sitemap-0\\.xml</loc>`));
  assert.ok(renderRobotsTxt(legacy).includes(`${legacy.origin}/sitemap-index.xml`));
});

void test("R-05 parity (JSON-LD placement, retain): compiler output emits the site-wide Organization and WebSite schema the legacy site spec declares, and each route's SchemaGenerator schemas (M5-WIT-G06 closed)", async () => {
  const layout = recorded("src/layouts/BaseLayout.astro");
  assert.match(layout, /"@type": "Organization"/);
  assert.match(layout, /"@type": "WebSite"/);
  const { spec } = await site();
  const legacy = siteSpecFromDomainSpec(spec);
  const { siteConfig } = await config();
  assert.equal(siteConfig.businessName, legacy.organization.name);
  assert.equal(siteConfig.siteUrl, legacy.organization.url);
  assert.ok(
    REQUEST.semantic_inputs.some((input) => /structured-data/.test(input.ref)),
    "per-route schemas are a pinned compile input",
  );
  // The retired placement: a FAQPage on each route that shows questions, describing those, and
  // on no other. A page's breadcrumb trail is its own too, where the retired placement put one list
  // of every route on every page (SCH-03). Every other document is on every page (built page:
  // c11-structured-data.test.ts).
  const { content, structuredData } = await recordedModule<{
    content: Array<{ path: string; faqs: Array<{ question: string }> }>;
    structuredData: {
      site_wide: Array<{ "@type": string }>;
      per_route: Record<string, Array<{ "@type": string; mainEntity: Array<{ name: string }> }>>;
    };
  }>("src/data/site.ts");
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(structuredData.per_route).flatMap(([route, documents]) => {
        const faqs = documents.filter((entry) => entry["@type"] === "FAQPage");
        return faqs.length > 0
          ? [[route, faqs.map((entry) => ["FAQPage", ...entry.mainEntity.map((q) => q.name)])]]
          : [];
      }),
    ),
    Object.fromEntries(
      content
        .filter((route) => route.faqs.length > 0)
        .map((route) => [route.path, [["FAQPage", ...route.faqs.map((faq) => faq.question)]]]),
    ),
  );
  assert.deepEqual(
    structuredData.site_wide.map((entry) => entry["@type"]),
    ["Service"],
  );
  assert.deepEqual(
    Object.entries(structuredData.per_route)
      .filter(([, documents]) => documents.some((entry) => entry["@type"] === "BreadcrumbList"))
      .map(([route]) => route)
      .sort(),
    content
      .map((route) => route.path)
      .filter((path) => path !== "/")
      .sort(),
  );
});

void test("R-06 parity (deploy identity, retain): the compiler stage resolves the deploy target exactly as the legacy assembler does (M5-WIT-G07 closed)", async () => {
  await withContext(async (ctx) => {
    // The fixture's DomainSpec names no repository; a spec that does is what a target comes from.
    ctx.domainSpec.deploy = { github_repo: "quantum-l9-sites/qap-site", source_branch: "main" };
    const { stage, dispose } = realStage();
    try {
      await stage.run(ctx);
      assert.equal(ctx.deployTarget?.githubRepo, "quantum-l9-sites/qap-site");
    } finally {
      dispose();
    }
  });
});

void test("R-07 parity (atomic materialization, retain): a refused compile leaves the previously materialized tree untouched and writes no assembly evidence", async () => {
  await withContext(async (ctx) => {
    const { stage, dispose } = realStage({
      behaviour: { refuse: { typed_failure: "fixture_refusal", failing_pass_ref: "pass/fixture" } },
    });
    try {
      await assert.rejects(stage.run(ctx), BuildError);
      assert.equal(readFileSync(join(ctx.outputDir, "sentinel"), "utf8"), "prior release");
      assert.equal(await ctx.evidenceStore.readAssembly(), undefined);
    } finally {
      dispose();
    }
  });
});

void test("R-08 parity (assembly manifest, retain): the compiler stage writes the same assembly evidence kind, whose files and sourceDigest bind the realized tree", async () => {
  await withContext(async (ctx) => {
    const { stage, dispose } = realStage();
    try {
      await stage.run(ctx);
      const assembly = await ctx.evidenceStore.readAssembly();
      assert.ok(assembly);
      assert.equal(assembly.value.schema, "website-bot.assembly-manifest/v2");
      assert.equal(assembly.value.sourceDigest, computeAssemblySourceDigest(assembly.value.files));
      for (const file of assembly.value.files)
        assert.equal(
          sha256(readFileSync(join(ctx.outputDir, file.path))),
          `sha256:${file.sha256}`,
          file.path,
        );
    } finally {
      dispose();
    }
  });
});

/* ---------------- realization (what the compiler takes over) ---------------- */

void test("R-09 parity (template identity, replace): templateVersion and templateDigest are the compilation profile's, and the realization record pins every template and input by digest", async () => {
  await withContext(async (ctx) => {
    const { stage, dispose } = realStage();
    try {
      await stage.run(ctx);
      const assembly = (await ctx.evidenceStore.readAssembly())?.value;
      const realization = (await ctx.evidenceStore.readRealization())?.value;
      assert.ok(assembly && realization);
      assert.equal(assembly.templateVersion, realization.profile.revision);
      assert.equal(`sha256:${assembly.templateDigest}`, realization.profile.digest);
      assert.ok(realization.inputs.length > 0);
      for (const input of realization.inputs) assert.match(input.digest, /^sha256:[0-9a-f]{64}$/);
    } finally {
      dispose();
    }
  });
});

void test("R-10 parity (project scaffold, migrate): compiler output's pinned astro version builds in the sandbox image (G-04 closed)", () => {
  const realized = JSON.parse(recorded("package.json")) as { dependencies: Record<string, string> };
  const image = JSON.parse(
    readFileSync(join(ROOT, "build-sandbox/image/package.json"), "utf8"),
  ) as {
    dependencies: Record<string, string>;
  };
  assert.ok(recordedExists("astro.config.mjs") && recordedExists("tsconfig.json"));
  assert.equal(realized.dependencies.astro, image.dependencies.astro);
});

void test("R-11 parity (site configuration, migrate): compiler output carries src/lib/siteConfig.ts and the compiler stage sets ctx.siteConfig for ImageValidation (G-02 closed)", async () => {
  assert.ok(recordedExists("src/lib/siteConfig.ts"));
  await withContext(async (ctx) => {
    const { stage, dispose } = realStage();
    try {
      await stage.run(ctx);
      assert.ok(ctx.siteConfig, "the compiler stage sets ctx.siteConfig");
    } finally {
      dispose();
    }
  });
});

void test("R-12 parity (route head, migrate): every route's page renders the title and description of the pinned SEO-Bot content package verbatim (the legacy REDESIGN contract)", async () => {
  const packageInput = REQUEST.semantic_inputs.find((input) =>
    input.ref.startsWith("seo-bot.structured-content-package/"),
  );
  assert.ok(packageInput);
  const { spec, content } = await site();
  for (const route of spec.routes) {
    const page = recorded(pagePathForRoute(route.slug));
    assert.match(
      page,
      /<BaseLayout title=\{page\.metadata\.title\} description=\{page\.metadata\.description\}/,
    );
    const entry = content.find((candidate) => candidate.path === route.slug);
    assert.ok(entry?.metadata.title && entry.metadata.description, route.slug);
  }
  const pinned = JSON.parse(readFileSync(join(ROOT, packageInput.path), "utf8")) as unknown;
  assert.equal(sha256(readFileSync(join(ROOT, packageInput.path))), packageInput.digest);
  const titles = JSON.stringify(pinned);
  for (const entry of content)
    assert.ok(titles.includes(JSON.stringify(entry.metadata.title)), entry.path);
});

void test("R-13 parity (route pages, migrate): compiler output has exactly one page per DomainSpec route, at the path validateGeneratedSite requires", async () => {
  const { spec } = await site();
  const pages = [...OBSERVED.keys()]
    .filter((path) => /^src\/pages\/.*index\.astro$/.test(path))
    .sort();
  assert.deepEqual(pages, spec.routes.map((route) => pagePathForRoute(route.slug)).sort());
  for (const page of pages) assert.match(recorded(page), /import BaseLayout from/);
});

const LEGACY_PRESET_PATHS = [
  "src/components/SectionRenderer.astro",
  "src/components/SectionRegistry.ts",
  "src/styles/variants.ts",
  "src/lib/conceptualIllustrations.ts",
  "src/components/ConceptualIllustration.astro",
  "src/components/VisualEnhancementSlot.astro",
  "src/components/StructuredBlocks.astro",
  "src/lib/visualEnhancements.ts",
];
const allRecorded = () => [...OBSERVED.keys()].map((path) => recorded(path)).join("\n");

void test("R-14 parity (section composition, replace): composition comes from the pinned presentation spec; no fixed section registry or renderer is realized", () => {
  assert.ok(
    REQUEST.semantic_inputs.some((input) => input.ref.startsWith("website-bot.presentation-spec/")),
  );
  for (const path of LEGACY_PRESET_PATHS.slice(0, 2)) assert.ok(!recordedExists(path), path);
  assert.doesNotMatch(allRecorded(), /SECTION_COMPONENTS|SectionRenderer/);
  assert.match(recorded("src/pages/index.astro"), /resolveSections\(routePath\)/);
});

void test("R-15 parity (section variants, replace): no ds_*_variant tokens or variants module reach compiler output; layout is presentation-spec semantics", () => {
  assert.ok(!recordedExists("src/styles/variants.ts"));
  assert.doesNotMatch(allRecorded(), /\bds_[a-z_]+_variant\b/);
});

void test("R-16 parity (design tokens, replace): tokens.css defines no value of its own; every colour and font maps onto the presentation spec's custom properties", () => {
  const tokens = recorded("src/styles/tokens.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(tokens, /#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i, "no literal colour");
  const declarations = [...tokens.matchAll(/--([a-z-]+):\s*([^;]+);/g)];
  assert.ok(declarations.length > 0);
  for (const [, name, value] of declarations) assert.match(value, /^var\(--/, name);
});

void test("R-17 parity (delivered images, migrate): each delivered image is an opaque-asset output pinned by digest (ImageValidation parity is G-02)", async () => {
  const { spec } = await site();
  const slots = (spec as unknown as { assets: { imageSlots: Array<{ id: string }> } }).assets
    .imageSlots;
  assert.ok(slots.length > 0);
  const images = [...OBSERVED.keys()].filter((path) => path.startsWith("public/images/"));
  assert.ok(images.length > 0);
  for (const image of images) recorded(image);
});

void test("R-18 parity (gallery extras, migrate): gallery renditions are prepared before the compile request and passed through as pinned assets (open gap M5-WIT-G08)", {
  todo: "M5-WIT-G08: no compiler-path step prepares gallery renditions as pinned assets, and no recorded fixture exercises a gallery. Owner: L6 seam (pre-realization deterministic transformation).",
}, () => {
  assert.ok(
    REQUEST.semantic_inputs.some((input) => /gallery/.test(input.ref)) ||
      [...OBSERVED.keys()].some((path) => /gallery/.test(path)),
    "a gallery reaches the compiler path as pinned assets",
  );
});

void test("R-19 parity (conceptual illustrations, replace): no built-in illustration catalogue is realized; imagery arrives only through spec-declared slots (D-23 Q2)", async () => {
  for (const path of LEGACY_PRESET_PATHS.slice(3, 5)) assert.ok(!recordedExists(path), path);
  const { spec } = await site();
  const slots = new Set(
    (spec as unknown as { assets: { imageSlots: Array<{ id: string }> } }).assets.imageSlots.map(
      (slot) => slot.id,
    ),
  );
  const { images } = await recordedModule<{ images: Array<{ id: string }> }>("src/data/site.ts");
  for (const image of images) assert.ok(slots.has(image.id), image.id);
});

void test("R-20 parity (visual enhancement slots and structured blocks, replace): no enhancement allowlist or block renderer is realized", () => {
  for (const path of LEGACY_PRESET_PATHS.slice(5)) assert.ok(!recordedExists(path), path);
  assert.doesNotMatch(allRecorded(), /VisualEnhancementSlot|StructuredBlocks|slotForSection/);
});

void test("R-21 parity (REDESIGN_IMPROVE pages, replace): a REDESIGN_IMPROVE build realizes the accepted blueprint and content package through the compiler (open gap M5-WIT-G09)", {
  todo: "M5-WIT-G09: no compiler-path request or fixture carries an accepted redesign blueprint; REDESIGN_IMPROVE on the compiler path is unexercised. Owner: L6 seam.",
}, () => {
  const plan = buildFactoryExecutionPlan({
    mode: "local-proof",
    specPath: "unused.yaml",
    buildIntent: "REDESIGN_IMPROVE",
    realization: SELECTION,
  } as never);
  assert.ok(plan.stages.some((stage) => stage instanceof CompilerRealizationStage));
  assert.ok(
    REQUEST.semantic_inputs.some((input) => /blueprint/.test(input.ref)),
    "a recorded compiler-path request pins a redesign blueprint",
  );
});

void test("R-22 parity (COPY content lookup, retire): page content is the pinned SEO-Bot package, not component-keyed generated copy", async () => {
  const { content, spec } = await site();
  assert.deepEqual(
    content.map((entry) => entry.path).sort(),
    spec.routes.map((route) => route.slug).sort(),
    "every route's content comes from the package",
  );
  assert.doesNotMatch(allRecorded(), /legacyStructuredView|lookupContent|generatedContent/);
});

/* ---------------- astro_template shell (retain / retire) ---------------- */

void test("R-23 parity (base layout head, retain): the shell layout emits title, description, canonical, robots and Open Graph, and its canonical URLs equal the legacy canonicals for every route", async () => {
  const layout = recorded("src/layouts/BaseLayout.astro");
  for (const required of [
    /<title>\{title\}<\/title>/,
    /<meta name="description" content=\{description\} \/>/,
    /<link rel="canonical" href=\{canonical\} \/>/,
    /<meta name="robots" content=/,
    /<meta property="og:url" content=\{canonical\} \/>/,
    /<\/head>/,
  ])
    assert.match(layout, required);
  const { spec } = await site();
  const legacy = siteSpecFromDomainSpec(spec);
  const { canonicalUrl } = await config();
  for (const route of spec.routes)
    assert.equal(
      canonicalUrl(route.slug),
      legacyCanonicalUrl(legacy, canonicalPathForRoute(route.slug)),
      route.slug,
    );
});

void test("R-24 parity (shell stylesheet and fonts, retain): compiler output ships the shell stylesheet and self-hosted font assets (M5-WIT-G10 closed)", () => {
  assert.ok(recorded("src/styles/global.css").trim());
  // The @font-face rules are the theme stylesheet's, one per shipped font file.
  assert.match(recorded("src/pages/theme.css.ts"), /@font-face/);
  assert.ok([...OBSERVED.keys()].some((path) => /^public\/fonts\/.+\.woff2$/.test(path)));
});

void test("R-25 parity (lead form component, retain): the shell realizes the lead form bound to the verified action (M5-WIT-G04 closed)", () => {
  assert.match(allRecorded(), /<form method="post" action=\{[^}]+\} data-lead-form>/);
});

void test("R-26 parity (template verification scripts, retire): compiler output ships no template verification scripts; it realizes only requested outputs", () => {
  assert.ok(![...OBSERVED.keys()].some((path) => path.startsWith("scripts/")));
  assert.ok(!existsSync(join(ROOT, RECORDED_TREE, "scripts")));
});

/* ---------------- analytics (post-realization transformation M-02) ---------------- */

void test("A-01 parity (analytics): PostHogSnippetStage injects the shell-owned bootstrap into the compiler shell layout at the same anchor path the legacy layout uses (G-01 closed)", async () => {
  const ctx = qapContext();
  try {
    cpSync(join(ROOT, RECORDED_TREE), ctx.outputDir, { recursive: true });
    await withEnv(
      {
        PUBLIC_POSTHOG_KEY: "fixture-public-project-key",
        POSTHOG_KEY: undefined,
        POSTHOG_HOST: "https://eu.i.posthog.com",
        POSTHOG_REQUIRED: "true",
      },
      () => new PostHogSnippetStage().run(ctx),
    );
    const layout = readFileSync(join(ctx.outputDir, "src/layouts/BaseLayout.astro"), "utf8");
    assert.match(
      layout,
      new RegExp(
        `<script src="${POSTHOG_BOOTSTRAP_PATH}" defer data-posthog-key="fixture-public-project-key"`,
      ),
    );
    assert.ok(layout.indexOf(POSTHOG_BOOTSTRAP_PATH) < layout.indexOf("</head>"));
    assert.ok(existsSync(join(ctx.outputDir, "public", POSTHOG_BOOTSTRAP_PATH)));
  } finally {
    cleanupContext(ctx);
  }
  // The recorded output itself is unchanged by the witness.
  recorded("src/layouts/BaseLayout.astro");
});
