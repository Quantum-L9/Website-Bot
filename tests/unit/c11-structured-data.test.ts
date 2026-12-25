// L9_META: layer=test, role=c11_structured_data_input, status=active, version=1.0.0
//
// R-05 (M5-WIT-G06): the JSON-LD a run's schema stage produced reaches a compiler-realized site as
// the website-bot.structured-data input. These tests cover the placement and its refusals
// (src/realization/structuredDataInput.ts), the run's request, the committed documents, and a built
// site: each page carries the site-wide documents and its own FAQPage once, and no value can leave
// its data block. The build needs npm and Chromium but no compiler: the run's documents replace the
// committed ones in the realized site data exactly where the compiler binds them.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { committedContext } from "../../scripts/generate-lead-capture.js";
import {
  committedStructuredData,
  structuredDataText,
} from "../../scripts/generate-structured-data.js";
import { inlineCodeFindings } from "../../src/build-sandbox/postvalidate.js";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import { extractPage } from "../../src/discoverability/html.js";
import { siteSpecFromDomainSpec } from "../../src/discoverability/site-spec.js";
import { directorySource } from "../../src/discoverability/source.js";
import { validateDiscoverability } from "../../src/discoverability/validate.js";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  buildRunRequest,
  type RunRequestTemplate,
} from "../../src/realization/runCompileRequest.js";
import {
  routeBreadcrumbs,
  STRUCTURED_DATA_REF_PREFIX,
  structuredDataDocument,
} from "../../src/realization/structuredDataInput.js";
import { RedesignSchemaSerializerStage } from "../../src/stages/RedesignSchemaSerializerStage.js";
import { runSiteQuality } from "../../src/validation/site-quality/run.js";
import { QAP_SPEC, withRunInputs } from "../fixtures/c11-compiler-realization/runInputs.js";
import { qapContext } from "../fixtures/c11-enforcement/compiler.js";
import { cleanupContext } from "../helpers/siteFactoryFixture.js";

const ROOT = process.cwd();
const REQUESTS = "semantic/sce-gdr-02";
const QAP_SEMANTIC_SPEC = "semantic/quantumaipartners_com.semantic-spec.yaml";
const QAP_REQUEST = `${REQUESTS}/quantumaipartners_com.v1.compile-request.yaml`;
const FAQ_ROUTES = ["/", "/crm-transformation", "/revops", "/how-it-works"];
const HOSTILE = '</script><script>document.title="owned"</script><!-- <SCRIPT';
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

type Request = {
  semantic_spec: { path: string };
  semantic_inputs: { ref: string; path: string }[];
  outputs: { id: string; values?: Record<string, { $select?: Record<string, string> }> }[];
};
const requestAt = (path: string) => parse(read(path)) as Request;
const inputOf = (request: Request, prefix: string) => {
  const found = request.semantic_inputs.filter((entry) => entry.ref.startsWith(prefix));
  assert.equal(found.length, 1, `exactly one ${prefix} input`);
  return found[0] as { ref: string; path: string };
};

const faqPage = (question: string) => ({
  "@type": "FAQPage",
  mainEntity: [{ "@type": "Question", name: question }],
});
const place = (schemas: Record<string, object>, slugs = ["/", "/services/drains/"]) =>
  structuredDataDocument({
    buildIntent: "REDESIGN_IMPROVE",
    structuredContentPackage: undefined,
    clientId: "placement-test",
    domainSpec: {
      routes: slugs.map((slug) => ({ slug, title: slug, components: [] })),
    } as unknown as BuildContext["domainSpec"],
    generatedSchemas: new Map(Object.entries(schemas)),
  });
const refused = (message: RegExp) => (error: unknown) =>
  error instanceof BuildError &&
  error.code === "COMPILER_REALIZATION_FAILED" &&
  message.test(error.message);

test("a route's FAQPage and trail go on its route only, everything else is site-wide, and the shell's own identity is left out", () => {
  const document = place({
    Organization: { "@type": "Organization" },
    WebSite: { "@type": "WebSite" },
    ServiceArea: { "@type": "Service" },
    "WebPage:/services/drains": { "@type": "WebPage" },
    "BreadcrumbList:/services/drains": { "@type": "BreadcrumbList" },
    "FAQPage:/services/drains": faqPage("Drains?"),
  });
  assert.deepEqual(document.site_wide, [{ "@type": "Service" }]);
  // Keyed by the slug the DomainSpec declares: the page looks itself up by that slug.
  assert.deepEqual(document.per_route, {
    "/services/drains/": [
      { "@type": "WebPage" },
      { "@type": "BreadcrumbList" },
      faqPage("Drains?"),
    ],
  });
});

test("a page's trail is home, the declared indexable pages above it, then itself", () => {
  const routes = [
    { slug: "/", title: "Home" },
    { slug: "/services/", title: "Services" },
    { slug: "/services/drains", title: "Drains" },
    { slug: "/about/team/anna", title: "Anna" },
    { slug: "/hidden", title: "Hidden", noindex: true },
    { slug: "/hidden/child", title: "Child" },
  ].map((route) => ({ ...route, components: [] }));
  const trails = Object.fromEntries(
    routeBreadcrumbs(routes, "https://site.example").map(([key, document]) => [
      key,
      (document as { itemListElement: Record<string, unknown>[] }).itemListElement.map(
        ({ position, name, item }) => `${position} ${name} ${item}`,
      ),
    ]),
  );
  const home = "1 Home https://site.example/";
  // No trail for the home page or a page kept out of search, and none through one.
  assert.deepEqual(trails, {
    "BreadcrumbList:/services": [home, "2 Services https://site.example/services/"],
    "BreadcrumbList:/services/drains": [
      home,
      "2 Services https://site.example/services/",
      "3 Drains https://site.example/services/drains/",
    ],
    "BreadcrumbList:/about/team/anna": [home, "2 Anna https://site.example/about/team/anna/"],
    "BreadcrumbList:/hidden/child": [home, "2 Child https://site.example/hidden/child/"],
  });
  assert.deepEqual(routeBreadcrumbs(routes, ""), [], "an item needs an absolute address");
});

test("a FAQPage that names no route, an unknown route or a route that has one is refused", () => {
  assert.throws(() => place({ FAQPage: faqPage("Whose?") }), refused(/names no route/));
  assert.throws(() => place({ BreadcrumbList: {} }), refused(/BreadcrumbList that names no route/));
  assert.throws(() => place({ WebPage: {} }), refused(/WebPage that names no route/));
  assert.throws(
    () => place({ "FAQPage:/pricing": faqPage("Price?") }),
    refused(/unknown route \/pricing/),
  );
  assert.throws(
    () =>
      place({
        "FAQPage:/services/drains": faqPage("A?"),
        "FAQPage:/services/drains/": faqPage("B?"),
      }),
    refused(/more than one FAQPage/),
  );
});

test("a COPY build's unscoped FAQPage is replaced by one per route that describes only the pairs its page shows", () => {
  const faqs = [
    { question: "Shown?", answer: "Yes." },
    { question: "Unanswered?", answer: " " },
  ];
  const document = structuredDataDocument({
    buildIntent: "COPY",
    clientId: "placement-test",
    domainSpec: {
      routes: [
        { slug: "/", title: "Home", components: ["hero"] },
        { slug: "/faq", title: "FAQ", components: ["faq"] },
        { slug: "/opted-out", title: "Opted out", components: ["faq"] },
        { slug: "/empty", title: "Empty", components: ["faq"] },
      ],
    } as unknown as BuildContext["domainSpec"],
    generatedSchemas: new Map([["FAQPage", faqPage("Invented, never shown?")]]),
    structuredContentPackage: {
      payload: {
        routes: [
          // The home route has questions but no section that shows them.
          { path: "/", faqs },
          { path: "/faq", faqs },
          { path: "/opted-out", faqs, schema_content_inputs: { faq: false } },
          { path: "/empty", faqs: [] },
        ],
      },
    } as unknown as BuildContext["structuredContentPackage"],
  });
  assert.deepEqual(document.site_wide, []);
  assert.deepEqual(document.per_route, {
    "/faq": [
      {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: [
          {
            "@type": "Question",
            name: "Shown?",
            acceptedAnswer: { "@type": "Answer", text: "Yes." },
          },
        ],
      },
    ],
  });
});

/** A run of the QAP client up to realization: its package may be edited, then serialized. */
async function qapRun(edit: (faqs: { question: string; answer: string }[]) => void = () => {}) {
  const ctx = withRunInputs(qapContext());
  ctx.buildIntent = "REDESIGN_IMPROVE";
  // The spec the committed tree pins, so its shell and the run's documents name one business.
  ctx.domainSpec = (await committedContext(QAP_SEMANTIC_SPEC)).domainSpec;
  ctx.websiteBlueprint = {
    payload: {
      routes: FAQ_ROUTES.map((route_id) => ({ route_id, sections: [{ component_class: "faq" }] })),
    },
  } as unknown as BuildContext["websiteBlueprint"];
  const home = ctx.structuredContentPackage?.payload.routes.find((route) => route.path === "/");
  assert.ok(home);
  edit(home.faqs);
  await new RedesignSchemaSerializerStage().run(ctx);
  return ctx;
}

test("a run's request carries the run's own structured data, never the committed document", async () => {
  const ctx = await qapRun((faqs) => {
    faqs[0] = { question: "A question only this run asks?", answer: "Yes." };
  });
  const template = parse(read(QAP_REQUEST)) as RunRequestTemplate;
  const run = buildRunRequest(template, ctx, { workspaceRoot: ROOT, specPath: QAP_SPEC });
  try {
    const input = inputOf(run.request as unknown as Request, STRUCTURED_DATA_REF_PREFIX);
    assert.equal(input.path, `${run.inputsDir}/structured-data.json`);
    assert.deepEqual(JSON.parse(read(input.path)), structuredDataDocument(ctx));
    assert.ok(read(input.path).includes("A question only this run asks?"));

    ctx.generatedSchemas.set("FAQPage", faqPage("Whose?"));
    assert.throws(
      () => buildRunRequest(template, ctx, { workspaceRoot: ROOT, specPath: QAP_SPEC }),
      refused(/names no route/),
    );
  } finally {
    rmSync(join(ROOT, run.inputsDir), { recursive: true, force: true });
    cleanupContext(ctx);
  }
});

test("a document type every route's content opts out of is not produced", async () => {
  const ctx = await qapRun();
  try {
    // The committed QAP package says service: true on every route.
    const { routes } = ctx.structuredContentPackage?.payload ?? { routes: [] };
    const serialized = async (inputs: { service?: boolean }) => {
      ctx.generatedSchemas.clear();
      for (const route of routes) route.schema_content_inputs = inputs;
      await new RedesignSchemaSerializerStage().run(ctx);
      return ctx.generatedSchemas.has("ServiceArea");
    };
    assert.ok(ctx.generatedSchemas.has("ServiceArea"));
    assert.equal(await serialized({ service: false }), false);
    assert.equal(await serialized({}), true, "an absent input opts out of nothing");
  } finally {
    cleanupContext(ctx);
  }
});

test("every committed request pins and binds the document the generator writes from its own spec and content", async () => {
  const paths = readdirSync(join(ROOT, REQUESTS)).filter((name) =>
    name.endsWith(".compile-request.yaml"),
  );
  assert.equal(paths.length, 6);
  for (const name of paths) {
    const request = requestAt(`${REQUESTS}/${name}`);
    const input = inputOf(request, STRUCTURED_DATA_REF_PREFIX);
    const expected = await committedStructuredData(
      join(ROOT, request.semantic_spec.path),
      join(ROOT, inputOf(request, "seo-bot.structured-content-package/").path),
    );
    assert.equal(read(input.path), structuredDataText(expected), name);
    const site = request.outputs.find((output) => output.id === "src/data/site.ts");
    assert.deepEqual(site?.values?.structured_data?.$select, { source: input.ref, selector: "$" });
    // A FAQPage only where the pinned presentation shows the route's questions.
    const presentation = parse(read(inputOf(request, "website-bot.presentation-spec/").path)) as {
      body: { routes: { route: string; sections: { content: string[] }[] }[] };
    };
    assert.deepEqual(
      Object.entries(expected.per_route)
        .filter(([, documents]) =>
          documents.some((entry) => (entry as { "@type": string })["@type"] === "FAQPage"),
        )
        .map(([route]) => route)
        .sort(),
      presentation.body.routes
        .filter((route) => route.sections.some((section) => section.content.includes("faqs")))
        .map((route) => route.route)
        .sort(),
      name,
    );
  }
});

test("each built page carries the run's site-wide documents, its own trail, office and FAQPage exactly once, and no value leaves its data block", {
  timeout: 900_000,
}, async () => {
  const ctx = await qapRun((faqs) => {
    faqs[0] = { question: `Is ${HOSTILE} a question?`, answer: `No: ${HOSTILE}` };
  });
  // The committed client is remote-first. This run declares two offices and shows one of them.
  const spec = ctx.domainSpec;
  spec.geography = {
    states: ["TN"],
    primary_state: "TN",
    physical_locations: [
      { city: "Nashville", state: "TN" },
      { city: "Memphis", state: "TN" },
    ],
  };
  spec.business_facts = { ...spec.business_facts, service_area_model: "local" };
  Object.assign(spec.seo_contract ?? {}, { schema_rules: ["Organization", "LocalBusiness"] });
  const contact = ctx.structuredContentPackage?.payload.routes.find(
    (route) => route.path === "/contact",
  );
  const block = contact?.sections[0]?.blocks.find((entry) => entry.kind === "paragraph");
  assert.ok(contact && block?.kind === "paragraph");
  block.text = `${block.text} Our office is in Nashville, TN.`;
  contact.schema_content_inputs = { ...contact.schema_content_inputs, local_business: true };
  await new RedesignSchemaSerializerStage().run(ctx);
  const work = mkdtempSync(join(tmpdir(), "c11-structured-data-"));
  try {
    const tree = join(work, "tree");
    cpSync(join(ROOT, "realized/sce-gdr-02/quantumaipartners_com.v1"), tree, { recursive: true });
    const routes = ctx.structuredContentPackage?.payload.routes ?? [];
    const document = structuredDataDocument(ctx);
    const sitePath = join(tree, "src/data/site.ts");
    const bind = (text: string, name: string, value: unknown) => {
      const line = new RegExp(`^(export const ${name}: [^=]+ = ).*;$`, "m");
      assert.match(text, line);
      return text.replace(line, (_match, head: string) => `${head}${JSON.stringify(value)};`);
    };
    writeFileSync(
      sitePath,
      bind(bind(readFileSync(sitePath, "utf8"), "content", routes), "structuredData", document),
    );
    const built = await compilerPipeline({ root: ROOT, config: {} as never }).build(
      tree,
      join(work, "site"),
    );
    assert.ok("dist" in built, JSON.stringify(built));
    const { dist } = built as { dist: string };

    for (const route of routes) {
      const file = join(route.path, "index.html");
      const html = readFileSync(join(dist, file), "utf8");
      assert.deepEqual(inlineCodeFindings(file, html), [], `${file}: only data blocks are inline`);
      const [identity, ...documents] = extractPage(html).jsonLd.map(
        (block) => JSON.parse(block) as Record<string, unknown>,
      );
      assert.ok(identity, `${file}: the shell's identity`);
      assert.deepEqual(
        (identity["@graph"] as { "@type": string }[]).map((node) => node["@type"]),
        ["Organization", "WebSite"],
      );
      const organization = (identity["@graph"] as { "@id"?: string }[])[0];
      const service = documents.find((entry) => entry["@type"] === "Service");
      assert.equal(
        (service?.provider as { "@id": string } | undefined)?.["@id"],
        organization?.["@id"],
        `${file}: the service's provider is the site's own organization`,
      );
      // The trail ends at the address the page itself is canonical at.
      const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1];
      assert.deepEqual(
        documents
          .filter((entry) => entry["@type"] === "BreadcrumbList")
          .map((entry) => (entry.itemListElement as { item: string }[]).at(-1)?.item),
        route.path === "/" ? [] : [canonical],
        `${file}: one trail, or none on the home page`,
      );
      // An office is described on the page that shows it, and one no page shows is described nowhere.
      const cities = documents
        .flatMap((entry) => (entry.about ?? []) as { address: { addressLocality: string } }[])
        .map(({ address }) => address.addressLocality);
      assert.deepEqual(cities, route.path === "/contact" ? ["Nashville"] : [], file);
      assert.equal(extractPage(html).bodyText.includes("Nashville, TN"), cities.length > 0, file);
      const own = document.per_route[route.path] ?? [];
      assert.deepEqual(documents, [...document.site_wide, ...own], file);
      assert.deepEqual(
        documents
          .filter((entry) => entry["@type"] === "FAQPage")
          .map((entry) =>
            (entry.mainEntity as { name: string; acceptedAnswer: { text: string } }[]).map(
              (item) => ({ question: item.name, answer: item.acceptedAnswer.text }),
            ),
          ),
        FAQ_ROUTES.includes(route.path) ? [route.faqs] : [],
        `${file}: one FAQPage with the run's questions, or none`,
      );
    }

    // The discoverability gate: every identity fact on every page is the site spec's own.
    const { checks } = await validateDiscoverability(
      directorySource(dist),
      siteSpecFromDomainSpec(spec),
    );
    const identityChecks = checks.filter(({ check_id }) => check_id.startsWith("jsonld."));
    for (const { path } of routes)
      assert.ok(
        identityChecks.some(
          (row) => row.check_id === "jsonld.facts" && row.subject.replace(/(.)\/$/, "$1") === path,
        ),
        path,
      );
    assert.deepEqual(
      identityChecks.filter(({ status }) => status !== "PASS"),
      [],
    );

    // The gate a run applies: the FAQPage describes exactly what the browser shows.
    const report = await runSiteQuality({
      dist,
      businessName: ctx.domainSpec.business_name,
      reportPath: join(work, "site-quality.json"),
      options: { requiredFaqRoutes: FAQ_ROUTES },
    });
    assert.deepEqual(report.errors, []);
    assert.deepEqual(
      report.findings.filter((finding) => /faq/.test(finding.check)),
      [],
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
    cleanupContext(ctx);
  }
});
