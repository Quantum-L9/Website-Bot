// Campaign 8 lane LIVE-1: the three defects live run c8-live-1 (2026-12-01)
// stopped on, reproduced from the quoted strings. Pure checks over page
// models plus the checker options the site-quality stage builds.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { checkerOptions, specFactsFrom } from "../../src/stages/SiteQualityCheckStage.js";
import {
  buildReport,
  checkPage,
  checkSite,
  DEFAULT_OPTIONS,
  type Finding,
  type PageModel,
  type SiteQualityOptions,
} from "../../src/validation/site-quality/checks.js";

const OPTIONS: SiteQualityOptions = { ...DEFAULT_OPTIONS, businessName: "Quantum AI Partners" };

const STAGES = [
  "Connect: bring existing CRM and relevant enterprise records into a coherent analysis.",
  "Enrich & Transform: enrich records, infer evidence-supported relationships and visualize the connections through a dimensional relationship model.",
  "Activate RevOps: prioritize opportunities, present explainable next actions and preserve human approval before consequential outreach or execution.",
  "Close Deals: support opportunity progression, follow-through and measurement of actual outcomes; never guarantee a win.",
];
const MODEL_SENTENCE =
  "Quantum AI Partners turns dormant CRM records into enriched, explorable revenue intelligence.";
const PROSE = Array.from(
  { length: 40 },
  (_, index) =>
    `Sentence ${index} explains how a revenue team reviews an opportunity before acting.`,
).join(" ");

function page(path: string, overrides: Partial<PageModel> = {}): PageModel {
  return {
    path,
    status: 200,
    title: "Quantum AI Partners",
    headings: [{ level: 1, text: `Heading for ${path}`, inHero: true }],
    paragraphs: [],
    controls: [],
    faqs: [],
    images: [],
    labels: [],
    mainText: PROSE,
    fullText: PROSE,
    ...overrides,
  };
}

const fails = (findings: Finding[]) => findings.filter((finding) => finding.severity === "fail");

/* ── Defect 1: component names printed as labels ───────────────────────── */

/** A route whose two sections carry the given eyebrows (UPPERCASE, as rendered). */
function labelledRoute(path: string, sections: Array<[string, string, string]>): PageModel {
  return page(path, {
    headings: [
      { level: 1, text: `Heading for ${path}`, inHero: true },
      ...sections.map(([, , heading]) => ({ level: 2, text: heading, inHero: false })),
    ],
    labels: sections.map(([, eyebrow]) => eyebrow),
    sections: sections.map(([component, eyebrow, heading], index) => ({
      component,
      sectionId: `spec-component-${index + 5}`,
      headings: [heading],
      labels: [eyebrow],
      hasForm: false,
    })),
  });
}

void test("live c8-live-1: an eyebrow equal to its component name fails internal-label-visible", () => {
  const home = labelledRoute("/", [
    ["revops_activation", "REVOPS ACTIVATION", "Act on the right opportunity first"],
    ["close_deals", "CLOSE DEALS", "Follow through to a measured outcome"],
  ]);
  const revops = labelledRoute("/revops", [
    ["governed_actions", "GOVERNED ACTIONS", "Every action waits for your approval"],
    ["deal_progression", "DEAL PROGRESSION", "Keep each deal moving"],
  ]);
  const details = [...checkPage(home, OPTIONS), ...checkPage(revops, OPTIONS)]
    .filter((finding) => finding.check === "internal-label-visible" && finding.severity === "fail")
    .map((finding) => `${finding.page} ${finding.detail}`);
  assert.deepEqual(details, [
    '/ section prints its component name "revops_activation" as a label',
    '/ section prints its component name "close_deals" as a label',
    '/revops section prints its component name "governed_actions" as a label',
    '/revops section prints its component name "deal_progression" as a label',
  ]);
});

void test("an authored eyebrow on the same sections passes the label rule", () => {
  const home = labelledRoute("/", [
    ["revops_activation", "GOVERNED NEXT ACTIONS", "Act on the right opportunity first"],
    ["close_deals", "MEASURED OUTCOMES", "Follow through to a measured outcome"],
  ]);
  assert.deepEqual(
    checkPage(home, OPTIONS).filter((finding) => finding.check === "internal-label-visible"),
    [],
  );
});

/** Every .astro file under a directory. */
function astroFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return astroFiles(path);
    return path.endsWith(".astro") ? [path] : [];
  });
}

void test("the template prints a section eyebrow only from the producer's authored eyebrow", () => {
  // D3: an eyebrow comes from the producer only. No section component derives
  // one from its component name, so a component-name eyebrow on the rendered
  // page can only be copy the producer wrote (SEO-Bot strips it before sealing).
  let checked = 0;
  for (const file of astroFiles("astro_template/src/components/sections")) {
    const source = readFileSync(file, "utf-8");
    for (const line of source.split("\n")) {
      if (!/<(?:p|div)[^>]*class="[^"]*eyebrow/.test(line)) continue;
      checked += 1;
      assert.doesNotMatch(line, /\b(name|label|component)\b/, `${file}: ${line.trim()}`);
      if (!file.endsWith("Hero.astro"))
        assert.match(line, /structured\.eyebrow/, `${file}: ${line.trim()}`);
    }
  }
  assert.ok(checked >= 3, `found ${checked} eyebrow elements`);
  // The hero's eyebrow is the authored one or none: never a component name,
  // and never the business name the header lockup already shows (AUD2).
  const hero = readFileSync("astro_template/src/components/sections/Hero.astro", "utf-8");
  assert.match(hero, /const eyebrow = structuredHeadline \? structured\?\.eyebrow : undefined;/);
  assert.doesNotMatch(hero, /eyebrow[^\n]*siteConfig\.businessName/);
});

/* ── Defect 2: spec-authored facts repeated across routes ─────────────── */

/** A route that renders the four stage definitions as a list. */
function stagesRoute(path: string, extra: string[] = []): PageModel {
  const paragraphs = [...STAGES, ...extra];
  return page(path, {
    paragraphs,
    paragraphContext: paragraphs.map(() => ({
      section: "revops_activation",
      sectionId: "spec-component-5",
      templateOwned: false,
    })),
  });
}

void test("live c8-live-1: the four verbatim stage definitions may repeat across routes", () => {
  const pages = [stagesRoute("/"), stagesRoute("/crm-transformation")];
  // Reproduction: without the request's facts they are an exact cross-route repeat.
  assert.equal(
    fails(checkSite(pages, OPTIONS)).filter(
      (finding) => finding.check === "cross-page-duplicate-paragraph",
    ).length,
    4,
  );
  // With the facts the request carried, they are facts, not copy.
  const withFacts = { ...OPTIONS, specFacts: STAGES };
  assert.deepEqual(checkSite(pages, withFacts), []);
  assert.deepEqual(fails(buildReport("fixture", pages, withFacts).findings), []);
});

void test("a model-written sentence repeated across routes still fails, beside the facts", () => {
  const pages = [
    stagesRoute("/", [MODEL_SENTENCE]),
    stagesRoute("/crm-transformation", [MODEL_SENTENCE]),
  ];
  const findings = fails(checkSite(pages, { ...OPTIONS, specFacts: STAGES }));
  assert.deepEqual(
    findings.map((finding) => [finding.check, finding.page, finding.evidence]),
    [
      [
        "cross-page-duplicate-paragraph",
        "/,/crm-transformation",
        "quantum ai partners turns dormant crm records into enriched explorable revenue intelligence",
      ],
    ],
  );
  // A paragraph that is a fact plus a model sentence is compared on the model sentence.
  const mixed = [
    stagesRoute("/", [`${STAGES[0]} ${MODEL_SENTENCE}`]),
    stagesRoute("/crm-transformation", [MODEL_SENTENCE]),
  ];
  assert.equal(fails(checkSite(mixed, { ...OPTIONS, specFacts: STAGES })).length, 1);
  // Within one page a repeated fact is still a duplicate.
  const twice = stagesRoute("/", [STAGES[0] ?? ""]);
  assert.ok(
    fails(checkPage(twice, { ...OPTIONS, specFacts: STAGES })).some(
      (finding) => finding.check === "duplicate-paragraph",
    ),
  );
});

void test("the checker's spec facts are the string facts the content request carried", () => {
  const contract = {
    payload: {
      routes: [
        {
          business_facts: [
            { key: "stage_1_connect", value: STAGES[0] },
            { key: "service_lines", value: ["CRM Transformation", "AI RevOps"] },
            { key: "founded", value: 2024 },
          ],
        },
        { business_facts: [{ key: "stage_1_connect", value: STAGES[0] }] },
      ],
    },
  } as unknown as NonNullable<BuildContext["pageContentContract"]>;
  assert.deepEqual(specFactsFrom(contract), [STAGES[0], "CRM Transformation", "AI RevOps"]);
  assert.deepEqual(specFactsFrom(undefined), []);
  const options = checkerOptions({
    domainSpec: { business_name: "Quantum AI Partners" } as BuildContext["domainSpec"],
    pageContentContract: contract,
  });
  assert.deepEqual(options.specFacts, [STAGES[0], "CRM Transformation", "AI RevOps"]);
});
