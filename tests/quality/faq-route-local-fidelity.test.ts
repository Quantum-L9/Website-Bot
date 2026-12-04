// L9_META: layer=test, role=faq_route_local_fidelity, status=active, version=1.0.0
//
// Campaign 10 F-008: a route that plans an FAQ section must show a complete
// pair, and each page's FAQPage JSON-LD must describe exactly the pairs that
// page shows (no mismatch, no cross-route leakage). The rendered test drives
// the real extractor in Chromium over Faq.astro markup. Every business and
// question here is synthetic.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { faqOptions } from "../../src/stages/SiteQualityCheckStage.js";
import {
  checkPage,
  DEFAULT_OPTIONS,
  faqPagesFromJsonLd,
  type PageModel,
  type SiteQualityOptions,
} from "../../src/validation/site-quality/checks.js";
import { runSiteQuality } from "../../src/validation/site-quality/run.js";

const OPTIONS: SiteQualityOptions = { ...DEFAULT_OPTIONS, businessName: "Harbor Light Plumbing" };
const PROSE = Array.from(
  { length: 40 },
  (_, index) =>
    `Sentence ${index} explains how the technician inspects the line before starting any work.`,
).join(" ");
const PAIRS = [
  { question: "What is hydro-jetting?", answer: "High-pressure water cleaning of the drain line." },
  { question: "How long does it take?", answer: "About two hours for most homes." },
];

function faqPage(pairs: Array<{ question: string; answer: string }>): string {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: pairs.map((pair) => ({
      "@type": "Question",
      name: pair.question,
      acceptedAnswer: { "@type": "Answer", text: pair.answer },
    })),
  });
}

function page(overrides: Partial<PageModel> = {}): PageModel {
  return {
    path: "/services/drains",
    status: 200,
    title: "Drains",
    headings: [{ level: 1, text: "Drain cleaning done right", inHero: true }],
    paragraphs: ["Our technicians camera-inspect every line before they clear it."],
    controls: [],
    faqs: [],
    images: [],
    labels: [],
    mainText: PROSE,
    fullText: PROSE,
    faqRendered: PAIRS,
    jsonLd: [faqPage(PAIRS)],
    ...overrides,
  };
}

const FAQ_CHECK_IDS = new Set(["faq-jsonld-mismatch", "required-faq-missing"]);

const findingsOf = (model: PageModel, options: SiteQualityOptions = OPTIONS) =>
  checkPage(model, options)
    .filter(
      (finding) =>
        finding.check === "faq-jsonld-mismatch" || finding.check === "required-faq-missing",
    )
    .map((finding) => [finding.check, finding.severity, finding.detail]);

void test("FAQPage that matches the shown pairs exactly passes, whitespace collapsed", () => {
  assert.deepEqual(findingsOf(page()), []);
  const spaced = PAIRS.map((pair) => ({ question: ` ${pair.question}\n`, answer: pair.answer }));
  assert.deepEqual(findingsOf(page({ jsonLd: [faqPage(spaced)] })), []);
});

void test("a seeded mismatch between the DOM and the JSON-LD fails", () => {
  const seeded = [PAIRS[0], { ...PAIRS[1], answer: "About four hours for most homes." }];
  const findings = findingsOf(page({ jsonLd: [faqPage(seeded)] }));
  assert.equal(findings.length, 1);
  assert.equal(findings[0][0], "faq-jsonld-mismatch");
  assert.equal(findings[0][1], "fail");
  assert.match(String(findings[0][2]), /pair 2 differs/);
  // A described pair the page does not show, and a shown pair the schema omits.
  assert.equal(findingsOf(page({ jsonLd: [faqPage([...PAIRS, PAIRS[0]])] })).length, 1);
  assert.equal(findingsOf(page({ jsonLd: [faqPage([PAIRS[0]])] })).length, 1);
  // Order is part of the match.
  assert.equal(findingsOf(page({ jsonLd: [faqPage([PAIRS[1], PAIRS[0]])] })).length, 1);
});

void test("a FAQPage on a page that shows no FAQ is cross-route leakage", () => {
  const findings = findingsOf(page({ path: "/contact", faqRendered: [] }));
  assert.deepEqual(
    findings.map((finding) => finding[0]),
    ["faq-jsonld-mismatch"],
  );
  assert.match(String(findings[0][2]), /cross-route leakage/);
});

void test("two FAQPage nodes on one page fail, including one inside @graph", () => {
  const graph = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [JSON.parse(faqPage(PAIRS))],
  });
  assert.deepEqual(faqPagesFromJsonLd([graph]).pages.length, 1);
  const findings = findingsOf(page({ jsonLd: [faqPage(PAIRS), graph] }));
  assert.match(String(findings[0][2]), /2 FAQPage nodes/);
});

void test("an unparseable JSON-LD block cannot be judged and fails", () => {
  const findings = findingsOf(page({ jsonLd: [faqPage(PAIRS), "{not json"] }));
  assert.match(String(findings[0][2]), /not valid JSON/);
});

void test("a page with pairs and no FAQPage is not judged (a route may opt out)", () => {
  assert.deepEqual(findingsOf(page({ jsonLd: [] })), []);
});

void test("a required FAQ section that renders no complete pair fails", () => {
  const required = { ...OPTIONS, requiredFaqRoutes: ["/services/drains"] };
  assert.deepEqual(findingsOf(page({ faqRendered: [], jsonLd: [] }), required), [
    [
      "required-faq-missing",
      "fail",
      "the route plans an FAQ section but renders no complete question and answer",
    ],
  ]);
  // A trailing slash on the rendered path is the same route.
  assert.equal(
    findingsOf(page({ path: "/services/drains/", faqRendered: [], jsonLd: [] }), required).length,
    1,
  );
  assert.deepEqual(findingsOf(page(), required), []);
  // Not required: an FAQ-less route passes.
  assert.deepEqual(findingsOf(page({ faqRendered: [], jsonLd: [] })), []);
});

void test("fidelity findings fail on every build path, COPY included (CTO answer)", () => {
  const seeded = [PAIRS[0]];
  for (const buildIntent of ["COPY", "REDESIGN_IMPROVE"] as const) {
    const options = { ...OPTIONS, ...faqOptions({ buildIntent }) };
    assert.deepEqual(
      findingsOf(page({ jsonLd: [faqPage(seeded)] }), options).map((finding) => finding[1]),
      ["fail"],
      buildIntent,
    );
    assert.deepEqual(findingsOf(page(), options), [], buildIntent);
  }
});

void test("COPY: a route whose DomainSpec declares the faq component is a required FAQ route", () => {
  const domainSpec = {
    routes: [
      { slug: "/", title: "Home", components: ["hero", "about"] },
      { slug: "/help/", title: "Help", components: ["hero", "FAQ"] },
    ],
  } as unknown as BuildContext["domainSpec"];
  const options = { ...OPTIONS, ...faqOptions({ buildIntent: "COPY", domainSpec }) };
  assert.deepEqual(options.requiredFaqRoutes, ["/help"]);
  // Declared, rendered empty: fails before publication.
  assert.deepEqual(findingsOf(page({ path: "/help", faqRendered: [], jsonLd: [] }), options), [
    [
      "required-faq-missing",
      "fail",
      "the route plans an FAQ section but renders no complete question and answer",
    ],
  ]);
  // Declared and rendered with its matching FAQPage: passes.
  assert.deepEqual(findingsOf(page({ path: "/help" }), options), []);
});

void test("models that predate the FAQ fields are not judged", () => {
  const legacy = page();
  delete legacy.faqRendered;
  delete legacy.jsonLd;
  assert.deepEqual(findingsOf(legacy, { ...OPTIONS, requiredFaqRoutes: ["/services/drains"] }), []);
});

function html(
  title: string,
  pairs: Array<{ question: string; answer: string }>,
  schema: string[],
  faqStyle = "",
) {
  const items = pairs
    .map(
      (pair) =>
        `<article class="faq__item"><h3 class="faq__question">${pair.question}</h3><p class="faq__answer">${pair.answer}</p></article>`,
    )
    .join("");
  const faq = pairs.length
    ? `<section class="faq"${faqStyle ? ` style="${faqStyle}"` : ""} data-section="faq" data-section-id="drain-questions"><h2>Drain questions</h2><div class="faq__list">${items}</div></section>`
    : "";
  return `<!doctype html><html lang="en"><head><title>${title}</title>${schema
    .map((value) => `<script type="application/ld+json">${value.replace(/</g, "\\u003c")}</script>`)
    .join("")}</head><body><main><h1>${title}</h1><p>${PROSE}</p>${faq}</main></body></html>`;
}

void test("rendered: the extractor reads Faq.astro pairs and JSON-LD; leakage and mismatch fail", async () => {
  const dist = mkdtempSync(join(tmpdir(), "faq-fidelity-"));
  try {
    const seeded = [PAIRS[0], { ...PAIRS[1], answer: "About four hours." }];
    writeFileSync(join(dist, "index.html"), html("Home", PAIRS, [faqPage(PAIRS)]));
    mkdirSync(join(dist, "services", "drains"), { recursive: true });
    writeFileSync(
      join(dist, "services", "drains", "index.html"),
      html("Drains", PAIRS, [faqPage(seeded)]),
    );
    mkdirSync(join(dist, "contact"), { recursive: true });
    writeFileSync(join(dist, "contact", "index.html"), html("Contact", [], [faqPage(PAIRS)]));
    const reportPath = join(dist, "_report", "site-quality.json");
    const report = await runSiteQuality({
      dist,
      businessName: "Harbor Light Plumbing",
      reportPath,
      options: { requiredFaqRoutes: ["/", "/services/drains"] },
    });
    const faqFindings = report.findings
      .filter(
        (finding) =>
          finding.check === "faq-jsonld-mismatch" || finding.check === "required-faq-missing",
      )
      .map((finding) => [finding.page, finding.check]);
    assert.deepEqual(faqFindings, [
      ["/contact", "faq-jsonld-mismatch"],
      ["/services/drains", "faq-jsonld-mismatch"],
    ]);
    assert.equal(report.status, "FAIL");
    const written = JSON.parse(readFileSync(reportPath, "utf-8")) as { status: string };
    assert.equal(written.status, "FAIL");
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

void test("rendered: FAQ pairs hidden by an ancestor are not shown, so a required FAQ fails", async () => {
  const dist = mkdtempSync(join(tmpdir(), "faq-hidden-"));
  try {
    writeFileSync(join(dist, "index.html"), html("Home", PAIRS, [faqPage(PAIRS)], "display:none"));
    const report = await runSiteQuality({
      dist,
      businessName: "Harbor Light Plumbing",
      reportPath: join(dist, "_report", "site-quality.json"),
      options: { requiredFaqRoutes: ["/"] },
    });
    const faqFindings = report.findings
      .filter((finding) => FAQ_CHECK_IDS.has(finding.check))
      .map((finding) => finding.check)
      .sort();
    assert.deepEqual(faqFindings, ["faq-jsonld-mismatch", "required-faq-missing"]);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});
