// Campaign 8 WB-2a items 4-6: the rendered-site checker's rules are narrowed
// to what they protect (filler, leaked internal labels, pasted navigation,
// thin pages) and every finding is located and directed. Pure checks over
// page models; the rendered path is covered in tests/quality/check-site.test.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildReport,
  checkPage,
  checkSite,
  DEFAULT_OPTIONS,
  type Finding,
  findingRule,
  floorFor,
  type PageModel,
  type SiteQualityOptions,
} from "../../src/validation/site-quality/checks.js";

const OPTIONS: SiteQualityOptions = { ...DEFAULT_OPTIONS, businessName: "Harbor Light Plumbing" };

const PROSE = Array.from(
  { length: 40 },
  (_, index) => `Sentence ${index} explains how the technician inspects the line before any work.`,
).join(" ");

const CONSENT =
  "By submitting, you agree to be contacted by phone, text, or email about your project.";
const FILLER =
  "We are committed to providing the highest quality plumbing services to every customer in our community.";
const CTA_LINE =
  "Tell us what is going on and a coordinator will reply with the earliest arrival window we have.";

function page(overrides: Partial<PageModel> = {}): PageModel {
  return {
    path: "/",
    status: 200,
    title: "Harbor Light Plumbing",
    headings: [{ level: 1, text: "Plumbing repairs done right", inHero: true }],
    paragraphs: ["Our technicians diagnose leaks with cameras before they open any wall."],
    controls: [],
    faqs: [],
    images: [],
    labels: [],
    mainText: PROSE,
    fullText: PROSE,
    ...overrides,
  };
}

function formPage(path: string): PageModel {
  return page({
    path,
    headings: [
      { level: 1, text: "Book a visit", inHero: true },
      { level: 2, text: "Send a request", inHero: false },
    ],
    paragraphs: [`Describe the problem on ${path} and the times you are home.`, CONSENT, CTA_LINE],
    paragraphContext: [
      { section: "hero", templateOwned: false },
      { section: "contact_form", templateOwned: true },
      { section: "final_cta", templateOwned: false },
    ],
    sections: [
      { component: "hero", headings: ["Book a visit"], labels: [], hasForm: false },
      { component: "contact_form", headings: ["Send a request"], labels: [], hasForm: true },
      { component: "final_cta", headings: ["Ready when you are"], labels: [], hasForm: false },
    ],
    hasForm: true,
    mainText: Array.from({ length: 70 }, () => "word").join(" "),
  });
}

const fails = (findings: Finding[]) => findings.filter((finding) => finding.severity === "fail");
const checks = (findings: Finding[]) => findings.map((finding) => finding.check);

void test("a site with two form routes passes: template-owned consent is not a cross-page duplicate", () => {
  const pages = [page(), formPage("/contact"), formPage("/contact-us")];
  const report = buildReport("fixture", pages, OPTIONS);
  assert.deepEqual(fails(report.findings), []);
  assert.equal(report.status, "PASS");
  // The same consent sentence without the template-owned mark is still compared.
  const unmarked = (path: string): PageModel => {
    const model = formPage(path);
    model.paragraphContext = model.paragraphContext?.map((context) => ({
      ...context,
      templateOwned: false,
    }));
    return model;
  };
  const site = checkSite([unmarked("/contact"), unmarked("/contact-us")], OPTIONS);
  assert.ok(site.some((finding) => finding.evidence?.includes("by submitting")));
});

void test("a shared call-to-action line on two routes is a warning", () => {
  const site = checkSite([formPage("/contact"), formPage("/contact-us")], OPTIONS);
  const cta = site.find((finding) => finding.evidence?.includes("coordinator will reply"));
  assert.equal(cta?.severity, "warn");
  assert.deepEqual(cta?.location.routes, ["/contact", "/contact-us"]);
});

void test("a shared FAQ answer is a warning only where it renders in the FAQ section", () => {
  const answer = "Yes. After the diagnosis you receive a written price before any work starts.";
  const faqPage = (path: string, section: string) =>
    page({
      path,
      paragraphs: [answer],
      paragraphContext: [{ section, templateOwned: false }],
      faqs: [{ question: "Do you price first?", answer }],
    });
  const [inFaq] = checkSite([faqPage("/a", "faq"), faqPage("/b", "faq")], OPTIONS);
  assert.equal(inFaq?.severity, "warn");
  const [inProse] = checkSite([faqPage("/a", "faq"), faqPage("/b", "prose")], OPTIONS);
  assert.equal(inProse?.severity, "fail");
  const [inArea] = checkSite(
    [faqPage("/a", "service_area"), faqPage("/b", "contact_form")],
    OPTIONS,
  );
  assert.equal(inArea?.severity, "warn");
});

void test("an identical filler paragraph on two routes still fails", () => {
  const filler = (path: string) =>
    page({
      path,
      paragraphs: [FILLER],
      paragraphContext: [{ section: "prose", templateOwned: false }],
    });
  const [finding] = checkSite([filler("/"), filler("/services")], OPTIONS);
  assert.equal(finding?.check, "cross-page-duplicate-paragraph");
  assert.equal(finding?.severity, "fail");
  assert.equal(finding?.direction, "content");
});

void test("/contact-us is a utility route when it is a form page, like /contact", () => {
  const floors = DEFAULT_OPTIONS.wordFloors;
  const contactUs = formPage("/contact-us");
  assert.equal(floorFor("/contact-us", floors, contactUs), floors.utility);
  assert.equal(floorFor("/contact", floors), floors.utility);
  // A thank-you page is utility whatever its slug.
  assert.equal(
    floorFor("/all-set", floors, {
      sections: [{ component: "confirmation", headings: ["Thanks"], labels: [], hasForm: false }],
    }),
    floors.utility,
  );
  // A content page that also carries a form keeps the content floor.
  assert.equal(
    floorFor("/repiping", floors, {
      hasForm: true,
      sections: [
        { component: "hero", headings: ["Repiping"], labels: [], hasForm: false },
        { component: "prose", headings: ["How we repipe"], labels: [], hasForm: false },
        { component: "contact_form", headings: ["Ask"], labels: [], hasForm: true },
      ],
    }),
    floors.content,
  );
  assert.ok(!checks(checkPage(contactUs, OPTIONS)).includes("word-count-floor"));
});

void test("'Our Service Area' and the default ServiceArea heading pass; a raw component-name heading fails", () => {
  const sectionPage = (heading: string) =>
    page({
      headings: [...page().headings, { level: 2, text: heading, inHero: false }],
      sections: [{ component: "service_area", headings: [heading], labels: [], hasForm: false }],
    });
  assert.ok(
    !checks(checkPage(sectionPage("Our Service Area"), OPTIONS)).includes("internal-label-visible"),
  );
  assert.ok(
    !checks(checkPage(sectionPage("Areas we serve"), OPTIONS)).includes("internal-label-visible"),
  );
  const raw = checkPage(sectionPage("service area"), OPTIONS).find(
    (finding) => finding.check === "internal-label-visible",
  );
  assert.equal(raw?.severity, "fail");
  assert.equal(raw?.location.selector, '[data-section="service_area"]');
  assert.equal(raw?.direction, "template");
  // A generic section printing its own name as its only heading fails too.
  const generic = page({
    headings: [...page().headings, { level: 2, text: "crm transformation", inHero: false }],
    sections: [
      {
        component: "crm_transformation",
        sectionId: "s-2",
        headings: ["crm transformation"],
        labels: [],
        hasForm: false,
      },
    ],
  });
  assert.ok(checks(checkPage(generic, OPTIONS)).includes("internal-label-visible"));
});

void test("a heading the content contract authored for its section passes even when it reads as the component name", () => {
  const model = (path: string, sectionId: string | undefined) =>
    page({
      path,
      headings: [...page().headings, { level: 2, text: "CRM Transformation", inHero: false }],
      sections: [
        {
          component: "crm_transformation",
          ...(sectionId ? { sectionId } : {}),
          headings: ["CRM Transformation"],
          labels: [],
          hasForm: false,
        },
      ],
    });
  const authored = {
    ...OPTIONS,
    authoredHeadings: { "/services": { "spec-component-3": ["CRM Transformation"] } },
  };
  const leaks = (candidate: PageModel, options: SiteQualityOptions) =>
    checks(checkPage(candidate, options)).includes("internal-label-visible");
  // Authored for this route and section: copy, not a leak (a trailing slash is the same route).
  assert.equal(leaks(model("/services", "spec-component-3"), authored), false);
  assert.equal(leaks(model("/services/", "spec-component-3"), authored), false);
  // Nothing authored it: the renderer fell back to the component name.
  assert.equal(leaks(model("/services", "spec-component-3"), OPTIONS), true);
  // Authored for another section, another route, or a section the renderer did not tag.
  assert.equal(leaks(model("/services", "spec-component-4"), authored), true);
  assert.equal(leaks(model("/other", "spec-component-3"), authored), true);
  assert.equal(leaks(model("/services", undefined), authored), true);
  // A different authored heading for the section does not cover the component name.
  const other = {
    ...OPTIONS,
    authoredHeadings: { "/services": { "spec-component-3": ["See your CRM clearly"] } },
  };
  assert.equal(leaks(model("/services", "spec-component-3"), other), true);
  // An authored heading never excuses an eyebrow that prints the component name.
  const eyebrow = page({
    path: "/services",
    headings: [...page().headings, { level: 2, text: "CRM Transformation", inHero: false }],
    labels: ["CRM TRANSFORMATION"],
    sections: [
      {
        component: "crm_transformation",
        sectionId: "spec-component-3",
        headings: ["CRM Transformation"],
        labels: ["CRM TRANSFORMATION"],
        hasForm: false,
      },
    ],
  });
  assert.equal(leaks(eyebrow, authored), true);
});

void test("a component-name eyebrow fails even beside an authored heading", () => {
  const model = page({
    headings: [...page().headings, { level: 2, text: "How the work is planned", inHero: false }],
    labels: ["EDITORIAL SECTION"],
    sections: [
      {
        component: "editorial_section",
        headings: ["How the work is planned"],
        labels: ["EDITORIAL SECTION"],
        hasForm: false,
      },
    ],
  });
  assert.ok(checks(checkPage(model, OPTIONS)).includes("internal-label-visible"));
});

void test("'null and void' passes; a rendered bare undefined fails", () => {
  const artifact = (text: string) =>
    checks(checkPage(page({ paragraphs: [text] }), OPTIONS)).includes("template-artifact-visible");
  assert.equal(artifact("The old warranty is null and void after a DIY repair."), false);
  assert.equal(artifact("A NaN reading on the meter means the sensor needs a reset."), false);
  assert.equal(artifact("undefined"), true);
  assert.equal(artifact("Price: undefined"), true);
  assert.equal(
    checks(checkPage(page({ labels: ["null"] }), OPTIONS)).includes("template-artifact-visible"),
    true,
  );
});

void test("the nav-label length rule applies to the primary navigation, not related links", () => {
  const long = "Send us the details of your plumbing project today";
  const related = checkPage(
    page({
      controls: [{ text: long, accessibleName: "", href: "/x", inNav: true, inPrimaryNav: false }],
    }),
    OPTIONS,
  );
  assert.ok(!checks(related).includes("nav-label-run-on"));
  const primary = checkPage(
    page({
      controls: [{ text: long, accessibleName: "", href: "/x", inNav: true, inPrimaryNav: true }],
    }),
    OPTIONS,
  );
  assert.ok(checks(primary).includes("nav-label-run-on"));
});

void test("severity tiers: near-duplicates on a page fail, across routes warn; a page just under its floor warns", () => {
  const a =
    "Our licensed team repairs leaking pipes, clears blocked drains and replaces water heaters across the city every day.";
  const b =
    "Our licensed team repairs leaking pipes, clears blocked drains and replaces water heaters across the region every day.";
  const near = checkPage(page({ paragraphs: [a, b] }), OPTIONS);
  assert.equal(
    near.find((finding) => finding.check === "near-duplicate-paragraph")?.severity,
    "fail",
  );
  const exact = checkPage(page({ paragraphs: [a, a] }), OPTIONS);
  assert.equal(exact.find((finding) => finding.check === "duplicate-paragraph")?.severity, "fail");
  const across = checkSite(
    [page({ path: "/a", paragraphs: [a] }), page({ path: "/b", paragraphs: [b] })],
    OPTIONS,
  );
  const nearAcross = across.find(
    (finding) => finding.check === "cross-page-near-duplicate-paragraph",
  );
  assert.equal(nearAcross?.severity, "warn");
  assert.deepEqual(nearAcross?.location.routes, ["/a", "/b"]);
  const words = (count: number) => Array.from({ length: count }, () => "word").join(" ");
  const floorOf = (count: number) =>
    checkPage(page({ path: "/services", mainText: words(count) }), OPTIONS).find(
      (finding) => finding.check === "word-count-floor",
    )?.severity;
  assert.equal(floorOf(170), "warn");
  assert.equal(floorOf(150), "fail");
  assert.equal(floorOf(200), undefined);
});

void test("a sentence that only restates verified contact facts is not a duplicate; filler beside them still is", () => {
  const options = { ...OPTIONS, contactFacts: ["+1-555-010-0100", "hello@harborlight.test"] };
  const contact = "Call us at (555) 010-0100 or email hello@harborlight.test any time.";
  assert.deepEqual(
    checkSite(
      [page({ path: "/a", paragraphs: [contact] }), page({ path: "/b", paragraphs: [contact] })],
      options,
    ),
    [],
  );
  assert.deepEqual(checks(checkPage(page({ paragraphs: [contact, contact] }), options)), []);
  const padded = `${FILLER} Call us at (555) 010-0100.`;
  const [finding] = checkSite(
    [page({ path: "/a", paragraphs: [padded] }), page({ path: "/b", paragraphs: [padded] })],
    options,
  );
  assert.equal(finding?.severity, "fail");
});

void test("template artifacts come from the shared marker list (or a swapped one), matched as whole tokens or whole values", () => {
  const has = (text: string, options = OPTIONS) =>
    checks(checkPage(page({ paragraphs: [text] }), options)).includes("template-artifact-visible");
  assert.equal(has("TODO: write the warranty section"), true);
  assert.equal(has("Our TODOs list is empty."), false);
  assert.equal(has("Call us at {{ phone }}"), true);
  const custom = {
    ...OPTIONS,
    templateArtifacts: [{ marker: "inserthere", match: "token" as const }],
  };
  assert.equal(has("TODO: write the warranty section", custom), false);
  assert.equal(has("Copy INSERTHERE before launch", custom), true);
});

void test("every finding is reported for every route with route, location, observation, rule, severity and direction", () => {
  const broken = page({
    path: "/services",
    headings: [],
    paragraphs: [FILLER, FILLER],
    images: [
      {
        src: "/missing.jpg",
        alt: "Roof",
        naturalWidth: 0,
        naturalHeight: 0,
        bytes: null,
        status: 404,
      },
    ],
    mainText: "Too few words.",
  });
  const report = buildReport("fixture", [page({ headings: [] }), broken], OPTIONS);
  const services = report.findings.filter((finding) => finding.location.route === "/services");
  assert.deepEqual([...new Set(checks(services))].sort(), [
    "duplicate-paragraph",
    "image-broken",
    "no-h1",
    "word-count-floor",
  ]);
  assert.ok(report.findings.some((finding) => finding.page === "/" && finding.check === "no-h1"));
  for (const finding of report.findings) {
    assert.ok(finding.location.route, "route");
    assert.ok(finding.observed, "observed");
    assert.equal(finding.rule, finding.check);
    assert.ok(finding.reason, "reason");
    assert.ok(["content", "template", "spec", "rule"].includes(finding.direction));
  }
  const image = services.find((finding) => finding.check === "image-broken");
  assert.equal(image?.location.selector, 'img[src="/missing.jpg"]');
});

void test("the finding rule table covers every check with a reason and a direction", () => {
  const table = JSON.parse(
    readFileSync("src/validation/site-quality/finding-rules.json", "utf-8"),
  ) as Record<string, { reason: string; direction: string }>;
  const checks = [
    "duplicate-paragraph",
    "near-duplicate-paragraph",
    "cross-page-duplicate-paragraph",
    "cross-page-near-duplicate-paragraph",
    "run-on-text",
    "nav-label-run-on",
    "button-label-run-on",
    "controls-as-body-copy",
    "empty-control-label",
    "empty-faq-answer",
    "required-faq-missing",
    "faq-jsonld-mismatch",
    "internal-label-visible",
    "template-artifact-visible",
    "heading-equals-business-name",
    "word-count-floor",
    "cross-client-literal",
    "image-missing-src",
    "image-broken",
    "image-oversized",
    "image-missing-alt",
    "no-h1",
    "empty-title",
    "empty-description",
    "duplicate-title",
    "duplicate-description",
    "page-unrenderable",
  ] as const;
  assert.deepEqual(Object.keys(table).sort(), [...checks].sort());
  for (const check of checks) {
    const rule = findingRule(check);
    assert.ok(rule.reason.length > 10, check);
    assert.ok(["content", "template", "spec", "rule"].includes(rule.direction), check);
  }
});
