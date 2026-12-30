// L9_META: layer=test, role=client_site_settings, status=active, version=1.0.0
//
// The optional settings of a compiled site: a menu of a page's own parts (page_index), a table
// (layout matrix), quiet rules (palette.rule_strength), a menu of chosen routes (navigation.routes) and
// a client's downloads (assets.downloads). Each is checked with the setting and without it. The shell's
// own library is run from its template source, over a small site written for the case.
import assert from "node:assert/strict";
import {
  copyFileSync,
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
import { pathToFileURL } from "node:url";
import { downloadFindings, postvalidateDist } from "../../src/build-sandbox/postvalidate.js";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { validateDomainSpec } from "../../src/pipeline/validateDomainSpec.js";
import {
  FORM_STYLE_OUTPUT,
  FORM_STYLE_TEMPLATE,
  withFormStyleOutput,
} from "../../src/realization/formStyle.js";
import { leadCaptureDocument } from "../../src/realization/leadCapture.js";
import { placedPicturesOf } from "../../src/realization/presentationPlacements.js";
import { withDownloadOutputs } from "../../src/realization/runCompileRequest.js";
import { LeadEndpointVerificationStage } from "../../src/stages/LeadEndpointVerificationStage.js";

const SHELL = "templates/sce-gdr-02/src";
type Section = { section_id: string; heading: string; blocks: object[] };
const item = (...items: string[]) => ({ kind: "bullets", items });
const SECTIONS: Section[] = [
  { section_id: "hero", heading: "Open", blocks: [] },
  { section_id: "table", heading: "Table", blocks: [] },
  { section_id: "row-a", heading: "A", blocks: [item("One: first", "Two: second")] },
  { section_id: "row-b", heading: "B", blocks: [item("One: third", "Two: fourth")] },
];

interface Shell {
  pageIndex(path: string): { id: string; label: string }[];
  matrixColumns(rows: Section[]): string[];
  leadsNowhere(href: string, path: string): boolean;
  themeVariables(): Record<string, string>;
}

/** The shell's library over one page, with the given settings added. */
async function shell(
  settings: { page_index?: string[]; rule_strength?: string } = {},
): Promise<Shell> {
  const root = mkdtempSync(join(tmpdir(), "client-site-settings-"));
  mkdirSync(join(root, "lib"));
  mkdirSync(join(root, "data"));
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  for (const name of ["presentation", "siteConfig", "types", "tones"])
    copyFileSync(`${SHELL}/lib/${name}.ts.template`, join(root, "lib", `${name}.ts`));
  const roles = {
    ground: "#ffffff",
    surface: "#f3f5f2",
    text: "#10201b",
    accent: "#316733",
    accent_strong: "#316733",
    accent_soft: "#dfeadf",
  };
  const data = {
    spec: { client_id: "c", business_name: "C", routes: [{ slug: "/", title: "Home" }] },
    presentation: {
      visual_system: {
        palette: {
          scheme: "light",
          roles,
          rule_tone: "text",
          rule_strength: settings.rule_strength,
        },
        type: { roles: { display: "Inter", body: "Inter" } },
        space: {},
        surfaces: {},
      },
      navigation: { placement: "top_bar" },
      actions: { primary: "solid", secondary: "outline" },
      routes: [
        {
          route: "/",
          fold: [],
          page_index: settings.page_index,
          sections: SECTIONS.map(({ section_id }) => ({
            content: [section_id],
            intent: "explain",
            arrangement: { layout: "stack" },
            hierarchy: {},
          })),
        },
      ],
    },
    content: [{ path: "/", sections: SECTIONS, faqs: [], internal_links: [] }],
    images: [],
    leadCapture: {
      form_action: null,
      form_route: null,
      contact_action: null,
      primary_action: null,
    },
    shellPolicy: {},
    structuredData: { site_wide: [], per_route: {} },
  };
  writeFileSync(
    join(root, "data", "site.ts"),
    Object.entries(data)
      .map(([name, value]) => `export const ${name}: any = ${JSON.stringify(value)};`)
      .join("\n"),
  );
  try {
    return (await import(pathToFileURL(join(root, "lib", "presentation.ts")).href)) as Shell;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("page_index lists a page's own parts by their headings, and its links lead somewhere", async () => {
  const site = await shell({ page_index: ["table", "row-a"] });
  assert.deepEqual(site.pageIndex("/"), [
    { id: "table", label: "Table" },
    { id: "row-a", label: "A" },
  ]);
  assert.equal(site.leadsNowhere("#table", "/"), false);
  assert.equal(site.leadsNowhere("#row-b", "/"), true);
});

test("a page without page_index has no menu, and an entry the page does not show is refused", async () => {
  const plain = await shell();
  assert.deepEqual(plain.pageIndex("/"), []);
  assert.equal(plain.leadsNowhere("#table", "/"), true);
  for (const script of ["JavaScript:;", "data:text/html,x", "VBScript:x"])
    assert.equal(plain.leadsNowhere(script, "/"), true, script);
  assert.equal(plain.leadsNowhere("tel:1", "/"), false);
  const wrong = await shell({ page_index: ["table", "missing"] });
  assert.throws(() => wrong.pageIndex("/"), /names missing/);
});

test("a matrix takes its columns from its rows, which have to agree", async () => {
  const site = await shell();
  assert.deepEqual(site.matrixColumns(SECTIONS.slice(2)), ["One", "Two"]);
  const odd = { section_id: "row-c", heading: "C", blocks: [item("One: x", "Three: y")] };
  assert.throws(() => site.matrixColumns([...SECTIONS.slice(2), odd]), /row-c/);
  const unnamed = { section_id: "row-d", heading: "D", blocks: [item("just words")] };
  assert.throws(() => site.matrixColumns([unnamed]), /row-d/);
});

test("rules keep their full tone unless the palette asks for quiet ones", async () => {
  assert.equal((await shell()).themeVariables()["color-rule"], "#10201b");
  assert.equal(
    (await shell({ rule_strength: "quiet" })).themeVariables()["color-rule"],
    "color-mix(in srgb, #10201b 26%, #ffffff)",
  );
});

const domain = (downloads?: unknown) => ({
  client_id: "test-client",
  business_name: "Test Co",
  vertical: "recycling",
  geography: { states: ["NC"], primary_state: "NC" },
  design: { status: "resolved" },
  routes: [{ slug: "/", title: "Home", components: ["hero"] }],
  assets: downloads === undefined ? {} : { downloads },
});
const errorsOf = (downloads?: unknown): string => {
  try {
    validateDomainSpec(domain(downloads) as never, "test-spec.yaml");
    return "";
  } catch (error) {
    return `${(error as Error).message} ${JSON.stringify(error)}`;
  }
};
const file = { id: "b", path: "inputs/b-one.pdf", label: "Download", route: "/", section: "hero" };

test("a download is a named PDF on a declared route", () => {
  assert.doesNotMatch(errorsOf(), /assets\.downloads/);
  assert.doesNotMatch(errorsOf([file]), /assets\.downloads/);
  assert.match(errorsOf([{ ...file, route: "/nowhere" }]), /not a declared route/);
  assert.match(errorsOf([{ ...file, path: "inputs/B One.exe" }]), /must name a PDF/);
  assert.match(errorsOf([file, { ...file, id: "c" }]), /repeats the file name/);
});

test("a download ships as an asset pinned to the client's own bytes", () => {
  const root = mkdtempSync(join(tmpdir(), "client-downloads-"));
  try {
    mkdirSync(join(root, "inputs"));
    writeFileSync(join(root, file.path), "%PDF-1.4 original");
    const page = { id: "p", path: "src/pages/index.astro" };
    const [kept, shipped, ...rest] = withDownloadOutputs([page], [file], root);
    assert.deepEqual([kept, rest], [page, []]);
    assert.equal(shipped?.path, "public/downloads/b-one.pdf");
    assert.match(String(shipped?.asset?.digest), /^sha256:[0-9a-f]{64}$/);
    assert.deepEqual(withDownloadOutputs([page, shipped as typeof page], [], root), [page]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a built site may hold a plain PDF in downloads/, and no other kind", () => {
  const rule = (name: string, text: string) =>
    downloadFindings(name, Buffer.from(text, "latin1")).map((finding) => finding.rule);
  assert.deepEqual(rule("downloads/a-b.pdf", "%PDF-1.4 text"), []);
  assert.deepEqual(rule("a.pdf", "%PDF-1.4 text"), ["extension"]);
  assert.deepEqual(rule("downloads/deep/a.pdf", "%PDF-1.4 text"), ["extension"]);
  assert.deepEqual(rule("downloads/a.pdf", "MZ"), ["download-type"]);
  assert.deepEqual(rule("downloads/a.pdf", "%PDF-1.4 /JavaScript (x)"), [
    "download-active-content",
  ]);
  assert.deepEqual(rule("downloads/a.pdf", "%PDF-1.4 /Type/EmbeddedFile"), ["download-attachment"]);
  assert.deepEqual(
    rule("downloads/a.pdf", "%PDF-1.4 /AFRelationship /C2PA_Manifest /Type/EmbeddedFile"),
    [],
  );
});

test("the check of a built site reads each PDF it holds", () => {
  const distDir = mkdtempSync(join(tmpdir(), "dist-pdf-"));
  try {
    mkdirSync(join(distDir, "downloads"));
    writeFileSync(join(distDir, "downloads/a.pdf"), "%PDF-1.4 text");
    const rules = () =>
      postvalidateDist({ distDir, siteOrigin: "https://example.com" }).findings.map(
        (finding) => `${finding.file} ${finding.rule}`,
      );
    assert.deepEqual(rules(), []);
    writeFileSync(join(distDir, "downloads/a.pdf"), "%PDF-1.4 /JavaScript (x)");
    writeFileSync(join(distDir, "b.pdf"), "%PDF-1.4 text");
    assert.deepEqual(rules(), ["b.pdf extension", "downloads/a.pdf download-active-content"]);
  } finally {
    rmSync(distDir, { recursive: true, force: true });
  }
});

test("the presentation contract knows the settings", () => {
  const schema = JSON.parse(readFileSync("schemas/presentation-spec.schema.json", "utf8")).$defs;
  assert.ok(schema.arrangement.properties.layout.enum.includes("matrix"));
  assert.ok(schema.arrangement.properties.layout.enum.includes("masthead"));
  for (const [holder, key] of [
    [schema.route, "page_index"],
    [schema.navigation, "routes"],
    [schema.visual_system.properties.palette, "rule_strength"],
  ]) {
    assert.ok(holder.properties[key], key);
    assert.ok(!holder.required.includes(key), `${key} is optional`);
  }
});

test("a journey, a floating bar and graded corners are settings a site asks for", () => {
  const defs = JSON.parse(readFileSync("schemas/presentation-spec.schema.json", "utf8")).$defs;
  assert.ok(defs.arrangement.properties.layout.enum.includes("journey"));
  assert.ok(defs.navigation.properties.placement.enum.includes("floating_bar"));
  assert.ok(defs.image.properties.treatment.enum.includes("strip"));
  assert.ok(defs.image.properties.narrow.enum.includes("after_heading"));
  assert.ok(!defs.image.required.includes("scenes"));
});

test("the rules of those settings touch no page without them", () => {
  const css = readFileSync(`${SHELL}/styles/global.css.template`, "utf8");
  const start = css.indexOf("/* ------------------------------------------------- journey");
  assert.ok(start > 0);
  const added = css.slice(start).replace(/\/\*[\s\S]*?\*\//g, "");
  const own =
    /journey|scenes-\d|picture-strip|nav-(?:placement-)?floating-bar|corners-graded|after_heading|form-paths|path-(?:switch|link|panel)|footer-group/;
  const selectors = [...added.matchAll(/([^{}]+)\{/g)]
    .map((rule) => (rule[1] ?? "").trim())
    .filter((selector) => !selector.startsWith("@"));
  assert.ok(selectors.length > 40);
  for (const selector of selectors) assert.match(selector, own);
});

const EMBED = "https://www.cognitoforms.com/f/ExamplePublicKey12";
const FORM_PATHS = [
  { id: "sell", label: "Sell to us", embed_url: `${EMBED}/1` },
  { id: "buy", label: "Buy from us", embed_url: `${EMBED}/2` },
];

/** What a run records for a contact page with these paths, when the provider answers as told. */
async function contactWith(paths: object[], status: (address: string) => number) {
  const ctx = {
    buildId: "b",
    clientId: "c",
    dryRun: false,
    domainSpec: {
      client_id: "c",
      routes: [{ slug: "/contact", title: "Contact", components: ["hero"] }],
      seo_contract: {
        contact_route: "/contact",
        contact_email: "hi@example.com",
        contact_form: { provider: "cognito_forms", paths: structuredClone(paths) },
      },
      conversion_authority: { primary_action: "Sell to us", secondary_actions: [] },
    },
    evidenceStore: { rootDir: "memory://test" },
  } as unknown as BuildContext;
  const answer = (address: unknown) =>
    Promise.resolve(
      new Response("<p>form</p>", {
        status: status(String(address)),
        headers: { "content-type": "text/html" },
      }),
    );
  await new LeadEndpointVerificationStage(answer as never, () => new Date(0)).run(ctx);
  return ctx;
}

test("a contact page can offer one form for each kind of inquiry", async () => {
  const ctx = await contactWith(FORM_PATHS, () => 200);
  const document = leadCaptureDocument(ctx);
  assert.equal(document.contact_action?.kind, "embedded_form");
  assert.deepEqual(
    document.contact_action?.paths?.map(({ id, embedUrl }) => [id, embedUrl]),
    [
      ["sell", `${EMBED}/1`],
      ["buy", `${EMBED}/2`],
    ],
  );
  assert.equal(document.primary_action?.href, "/contact#sell");
  // The evidence is for these addresses only: a spec that changed since shows no form.
  const contract = ctx.domainSpec.seo_contract;
  if (contract?.contact_form?.paths?.[1]) contract.contact_form.paths[1].embed_url = `${EMBED}/3`;
  assert.equal(leadCaptureDocument(ctx).contact_action, null);
});

test("one form that does not answer withholds them all, and the email stands", async () => {
  const ctx = await contactWith(FORM_PATHS, (address) => (address.endsWith("/2") ? 404 : 200));
  assert.equal(leadCaptureDocument(ctx).contact_action?.kind, "email");
});

test("form paths, footer groups and a contact label are checked where a spec carries them", () => {
  const base = {
    client_id: "c",
    business_name: "C",
    vertical: "v",
    geography: { states: ["US"], primary_state: "US" },
    design: { status: "resolved" },
    routes: [{ slug: "/", title: "Home", components: ["hero"] }],
  };
  const about = (extra: object, field: string): string[] => {
    try {
      validateDomainSpec({ ...base, ...extra }, "test");
      return [];
    } catch (error) {
      return String(error)
        .split("\n")
        .filter((line) => line.includes(field));
    }
  };
  const paths = (list: object[]) => ({
    seo_contract: {
      contact_route: "/",
      contact_form: { provider: "cognito_forms", paths: list },
    },
  });
  assert.deepEqual(about(paths(FORM_PATHS), "contact_form.paths"), []);
  assert.equal(about(paths(FORM_PATHS.slice(0, 1)), "contact_form.paths").length, 1);
  assert.ok(about(paths([FORM_PATHS[0] ?? {}, FORM_PATHS[0] ?? {}]), "repeats an id").length > 0);
  assert.ok(
    about(paths([{ ...FORM_PATHS[0], id: "main" }, FORM_PATHS[1] ?? {}]), ".id").length > 0,
  );
  const group = (...routes: string[]) => ({ label: "L", routes });
  assert.ok(about({ footer_groups: [group("/"), group("/")] }, "twice").length > 0);
  assert.ok(about({ footer_groups: [group("/"), group("/x")] }, "not a declared").length > 0);
});

test("a strip can name a second picture, and one that does not places one", () => {
  const image = { role: "process", picture: "a", treatment: "strip" };
  const placed = (extra: object) =>
    placedPicturesOf({
      routes: [{ route: "/", sections: [{ content: ["s"], image: { ...image, ...extra } }] }],
    }).map(({ placement, chosen }) => [placement, chosen]);
  assert.deepEqual(placed({}), [["/:process", "a"]]);
  assert.deepEqual(placed({ scenes_picture: "b" }), [
    ["/:process", "a"],
    ["/:material", "b"],
  ]);
});

test("the form style script is written only for a site that asks for it", async () => {
  const digestOf = (path: string) => `digest of ${path}`;
  const paths = (outputs: { path: string }[]) => outputs.map((output) => output.path);
  const plain = [{ path: "src/pages/theme.css.ts" }, { path: "src/pages/sitemap-index.xml.ts" }];
  const asked = withFormStyleOutput(plain, { match_site_style: true }, digestOf);
  assert.deepEqual(paths(asked), [plain[0]?.path, FORM_STYLE_OUTPUT, plain[1]?.path]);
  assert.deepEqual(withFormStyleOutput(asked, { match_site_style: true }, digestOf), asked);
  // A site that does not ask, or no longer asks, has neither the file nor its route.
  for (const capture of [undefined, null, {}, { match_site_style: "yes" }])
    assert.deepEqual(withFormStyleOutput(asked, capture, digestOf), plain);
  for (const site of ["replay-plumbing", "quantumaipartners_com.v1"])
    assert.equal(existsSync(join("realized/sce-gdr-02", site, FORM_STYLE_OUTPUT)), false);

  const work = mkdtempSync(join(tmpdir(), "form-style-"));
  try {
    const file = join(work, "form-style.js.ts");
    copyFileSync(FORM_STYLE_TEMPLATE, file);
    const { GET } = (await import(file)) as { GET: () => Response };
    const script = await GET().text();
    new Function(script);
    assert.match(script, /event\.origin !== ORIGIN/);
    assert.match(script, /const ORIGIN = "https:\/\/www\.cognitoforms\.com";/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
