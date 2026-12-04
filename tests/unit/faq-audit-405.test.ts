// L9_META: layer=test, role=faq_route_local_independent_audit, status=active, version=1.0.0
//
// Campaign 10 independent audit of Website-Bot PR #405 (heads 27c25d4, then a91a9be), F-008
// route-local FAQ, against docs/campaigns/campaign-10/FAQ_ROUTE_LOCAL_SPEC.md
// and the CTO audit brief ("the DOM-versus-JSON-LD exact match on both the
// REDESIGN and COPY paths"; "a missing required FAQ failing before
// publication"). The auditor adds tests only; the builder repairs the cause.

import assert from "node:assert/strict";
import test from "node:test";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { checkerOptions } from "../../src/stages/SiteQualityCheckStage.js";
import {
  checkPage,
  DEFAULT_OPTIONS,
  type PageModel,
  type SiteQualityOptions,
} from "../../src/validation/site-quality/checks.js";

const PROSE = Array.from(
  { length: 40 },
  (_, index) => `Sentence ${index} explains how the team scopes an engagement before any work.`,
).join(" ");

const SHOWN = [{ question: "How long does onboarding take?", answer: "Two weeks for most teams." }];
const OTHER = [{ question: "Do you work weekends?", answer: "No, weekdays only." }];

function faqPageJson(pairs: Array<{ question: string; answer: string }>): string {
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

function page(overrides: Partial<PageModel>): PageModel {
  return {
    path: "/faq",
    status: 200,
    title: "FAQ",
    headings: [{ level: 1, text: "Questions clients ask", inHero: true }],
    paragraphs: ["Answers to the questions we hear most."],
    controls: [],
    faqs: [],
    images: [],
    labels: [],
    mainText: PROSE,
    fullText: PROSE,
    faqRendered: SHOWN,
    jsonLd: [faqPageJson(SHOWN)],
    ...overrides,
  };
}

/** The options the site-quality gate uses for a COPY build of this DomainSpec. */
function copyOptions(): SiteQualityOptions {
  const ctx = {
    buildIntent: "COPY",
    domainSpec: {
      business_name: "Example Advisory",
      seo_contract: { site_url: "https://www.example-advisory.com" },
      routes: [
        { slug: "/", title: "Home", components: ["hero"] },
        { slug: "/faq", title: "FAQ", components: ["faq"] },
      ],
    },
  } as unknown as Pick<BuildContext, "domainSpec" | "pageContentContract"> &
    Partial<Pick<BuildContext, "buildIntent">>;
  return { ...DEFAULT_OPTIONS, businessName: "Example Advisory", ...checkerOptions(ctx) };
}

const faqFindings = (model: PageModel, options: SiteQualityOptions) =>
  checkPage(model, options)
    .filter((f) => f.check === "faq-jsonld-mismatch" || f.check === "required-faq-missing")
    .map((f) => `${f.check}:${f.severity}`);

// AUDIT-405-1. CTO brief: the DOM-versus-JSON-LD exact match holds on BOTH the
// REDESIGN and COPY paths. faqOptions() gives a COPY build faqSchemaFidelity
// "warn", so a COPY page whose FAQPage describes pairs it does not show
// (or shows pairs its FAQPage does not describe) still publishes.
test("AUDIT-405-1: a COPY page whose FAQPage differs from the shown pairs fails the gate", () => {
  assert.deepEqual(faqFindings(page({ jsonLd: [faqPageJson(OTHER)] }), copyOptions()), [
    "faq-jsonld-mismatch:fail",
  ]);
});

test("AUDIT-405-1b: FAQPage JSON-LD leaking onto a COPY page that shows no FAQ fails the gate", () => {
  assert.deepEqual(
    faqFindings(page({ path: "/", faqRendered: [], jsonLd: [faqPageJson(SHOWN)] }), copyOptions()),
    ["faq-jsonld-mismatch:fail"],
  );
});

// AUDIT-405-2. Spec criterion 3: "A required FAQ section that is missing or
// empty fails before publication." A COPY route declares its FAQ section in
// the DomainSpec (components: ["faq"]), but faqOptions() gives COPY no
// required routes, so that route rendering no complete pair publishes.
test("AUDIT-405-2: a COPY route that declares an FAQ component but renders none fails", () => {
  assert.deepEqual(faqFindings(page({ faqRendered: [], jsonLd: [] }), copyOptions()), [
    "required-faq-missing:fail",
  ]);
});
