// L9_META: layer=test, role=site_quality_shared_rules, status=active, version=1.0.0
//
// Campaign 8 WB-2b item B4: the rendered-site checker keeps no private copy of
// a limit the shared rule set (bot-interop content-rules) carries. It reads
// every such limit from the package, and a page-content contract's
// quality_rules can supply the same values per route without changing which
// value a page is held to.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CONTENT_RULES_VERSION,
  FAQ_SECTION_RENDERER,
  FUNCTIONAL_SECTION_RENDERERS,
  NO_REPEAT_RULE,
  type PageContentQualityRules,
  RENDERED_CONTROL_LIMITS,
  RENDERED_CROSS_CLIENT_LITERALS,
  RENDERED_INTERNAL_LABEL_SHORT_COPY_MAX_WORDS,
  RENDERED_INTERNAL_LABELS,
  RENDERED_MAIN_TEXT_WORD_FLOORS,
  RENDERED_RUN_ON_MINOR_WORDS,
  RENDERED_UTILITY_ROUTE_PREFIXES,
  routeQualityRules,
  sectionQualityRules,
} from "@quantum-l9/bot-interop";
import {
  checkPage,
  DEFAULT_CROSS_CLIENT_LITERALS,
  DEFAULT_INTERNAL_LABELS,
  DEFAULT_OPTIONS,
  DEFAULT_WORD_FLOORS,
  floorFor,
  isTitleCaseRunOn,
  optionsFromQualityRules,
  type PageModel,
} from "../../src/validation/site-quality/checks.js";

const CHECKS_SOURCE = readFileSync("src/validation/site-quality/checks.ts", "utf8");

/** The checker source with comments removed, so prose about a rule is not a copy of it. */
const CODE = CHECKS_SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"])\/\/.*$/gm, "$1");

test("the checker source restates no shared vocabulary as a literal", () => {
  const vocabularies: Array<[string, readonly string[]]> = [
    ["RENDERED_INTERNAL_LABELS", RENDERED_INTERNAL_LABELS],
    ["RENDERED_CROSS_CLIENT_LITERALS", RENDERED_CROSS_CLIENT_LITERALS],
    ["RENDERED_UTILITY_ROUTE_PREFIXES", RENDERED_UTILITY_ROUTE_PREFIXES],
    ["RENDERED_RUN_ON_MINOR_WORDS", RENDERED_RUN_ON_MINOR_WORDS],
  ];
  for (const [name, values] of vocabularies) {
    for (const value of values) {
      assert.ok(
        !CODE.includes(JSON.stringify(value)),
        `checks.ts spells ${JSON.stringify(value)} from ${name}; read it from the package`,
      );
    }
  }
});

test("the checker source restates no shared numeric limit", () => {
  const privateCopies: Array<[string, RegExp]> = [
    ["word floor per route class", /\b(home|content|utility):\s*\d/],
    ["duplicate minimum words", /minDuplicateWords:\s*\d/],
    ["near-duplicate threshold", /nearDuplicateThreshold:\s*[\d.]/],
    ["shingle size", /size\s*(?::\s*number\s*)?=\s*\d/],
    ["run-on minimum words", /minWords\s*(?::\s*number\s*)?=\s*\d/],
    ["run-on capitalized ratio", />=\s*0\.\d/],
    // `count > 1` is "seen more than once", not a limit; a label limit is 2+.
    ["nav and button label limits", /count\s*>\s*[2-9]/],
    ["run-on control minimum", /isTitleCaseRunOn\([^)]*,\s*\d/],
    ["internal-label short copy", /wordCount\([^)]*\)\s*<=\s*\d/],
  ];
  for (const [rule, pattern] of privateCopies) {
    assert.doesNotMatch(CODE, pattern, `checks.ts keeps a private copy of the ${rule}`);
  }
  assert.doesNotMatch(
    CODE,
    /SHARED_LINE_SECTIONS\s*=\s*new Set\(\[\s*"/,
    "the functional-section list is spelled locally; read FUNCTIONAL_SECTION_RENDERERS",
  );
});

test("every default the checker uses is the shared value, unchanged", () => {
  assert.deepEqual(
    {
      home: DEFAULT_WORD_FLOORS.home,
      content: DEFAULT_WORD_FLOORS.content,
      utility: DEFAULT_WORD_FLOORS.utility,
    },
    { ...RENDERED_MAIN_TEXT_WORD_FLOORS },
  );
  // Pinned values: moving them into the package changed no threshold.
  assert.deepEqual(
    {
      home: DEFAULT_WORD_FLOORS.home,
      content: DEFAULT_WORD_FLOORS.content,
      utility: DEFAULT_WORD_FLOORS.utility,
    },
    { home: 300, content: 200, utility: 60 },
  );
  assert.deepEqual(DEFAULT_WORD_FLOORS.utilityPrefixes, [...RENDERED_UTILITY_ROUTE_PREFIXES]);
  assert.deepEqual(DEFAULT_CROSS_CLIENT_LITERALS, [...RENDERED_CROSS_CLIENT_LITERALS]);
  assert.deepEqual(DEFAULT_INTERNAL_LABELS, [...RENDERED_INTERNAL_LABELS]);
  assert.equal(DEFAULT_OPTIONS.minDuplicateWords, NO_REPEAT_RULE.min_words);
  assert.equal(DEFAULT_OPTIONS.nearDuplicateThreshold, NO_REPEAT_RULE.near_duplicate_similarity);
  assert.equal(DEFAULT_OPTIONS.minDuplicateWords, 8);
  assert.equal(DEFAULT_OPTIONS.nearDuplicateThreshold, 0.6);
  assert.deepEqual(
    { ...RENDERED_CONTROL_LIMITS },
    {
      nav_label_max_words: 5,
      button_label_max_words: 8,
      prose_run_on_min_words: 6,
      control_run_on_min_words: 7,
      run_on_capitalized_ratio: 0.85,
    },
  );
  assert.equal(RENDERED_INTERNAL_LABEL_SHORT_COPY_MAX_WORDS, 4);
  assert.deepEqual([...FUNCTIONAL_SECTION_RENDERERS, FAQ_SECTION_RENDERER].sort(), [
    "contact_form",
    "cta",
    "faq",
    "final_cta",
    "service_area",
  ]);
});

test("the run-on rule applies the shared minimum and ratio", () => {
  // Six title-case tokens is the shared prose minimum; five is not a run-on.
  assert.equal(isTitleCaseRunOn("Home Services About Us Contact Quote"), true);
  assert.equal(isTitleCaseRunOn("Home Services About Contact Quote"), false);
});

/** A contract's quality rules for a five-route site, as Website-Bot compiles them. */
function qualityRulesFor(paths: string[]): PageContentQualityRules {
  return {
    rules_version: CONTENT_RULES_VERSION,
    routes: paths.map((path) =>
      routeQualityRules({
        route_id: path,
        path,
        sections: [sectionQualityRules({ section_id: "hero", renderer: "Hero" })],
      }),
    ),
  } as PageContentQualityRules;
}

test("options built from a contract's quality_rules hold every page to the same values", () => {
  const rules = qualityRulesFor([
    "/",
    "/crm-transformation",
    "/revops",
    "/how-it-works",
    "/contact",
  ]);
  const fromContract = optionsFromQualityRules(DEFAULT_OPTIONS, rules);
  assert.deepEqual(fromContract, DEFAULT_OPTIONS);
  for (const path of ["/", "/crm-transformation", "/contact", "/contact-us"]) {
    assert.equal(
      floorFor(path, fromContract.wordFloors),
      floorFor(path, DEFAULT_OPTIONS.wordFloors),
      path,
    );
  }
  // A form-only page outside the utility prefixes is still utility by content.
  const formOnly = { sections: [{ component: "contact_form" }], hasForm: true } as never;
  assert.equal(
    floorFor("/contact-us", fromContract.wordFloors, formOnly),
    RENDERED_MAIN_TEXT_WORD_FLOORS.utility,
  );
});

test("a contract with no quality_rules leaves the options as they are", () => {
  assert.equal(optionsFromQualityRules(DEFAULT_OPTIONS, undefined), DEFAULT_OPTIONS);
  assert.equal(
    optionsFromQualityRules(DEFAULT_OPTIONS, {
      rules_version: CONTENT_RULES_VERSION,
      routes: [],
    } as never),
    DEFAULT_OPTIONS,
  );
});

test("contract primary navigation labels are recognized as page controls", () => {
  const rules = qualityRulesFor(["/"]);
  rules.primary_navigation_labels = ["Home", "Services", "About", "Contact"];
  const options = optionsFromQualityRules(DEFAULT_OPTIONS, rules);
  assert.deepEqual(options.primaryNavigationLabels, ["Home", "Services", "About", "Contact"]);
  const page: PageModel = {
    path: "/",
    status: 200,
    title: "Harbor Light Plumbing",
    headings: [{ level: 1, text: "Plumbing that shows up", inHero: true }],
    paragraphs: ["Home Services About Contact"],
    controls: [],
    faqs: [],
    images: [],
    labels: [],
    mainText: "Home Services About Contact",
    fullText: "Home Services About Contact",
  };
  assert.ok(
    checkPage(page, { ...options, businessName: "Harbor Light Plumbing" }).some(
      (finding) => finding.check === "controls-as-body-copy",
    ),
  );
});

test("a specification-defined service title is not pasted navigation debris", () => {
  const page: PageModel = {
    path: "/",
    status: 200,
    title: "Quantum AI Partners",
    headings: [
      { level: 2, text: "CRM Transformation", inHero: false },
      { level: 2, text: "Revenue Operations", inHero: false },
    ],
    paragraphs: ["CRM Transformation Revenue Operations"],
    controls: [
      {
        text: "CRM Transformation",
        accessibleName: "CRM Transformation",
        href: "/crm-transformation",
        inNav: false,
      },
      {
        text: "Revenue Operations",
        accessibleName: "Revenue Operations",
        href: "/revops",
        inNav: false,
      },
    ],
    faqs: [],
    images: [],
    labels: [],
    mainText: "CRM Transformation Revenue Operations",
    fullText: "CRM Transformation Revenue Operations",
  };
  const findings = checkPage(page, {
    ...DEFAULT_OPTIONS,
    businessName: "Quantum AI Partners",
  });
  assert.equal(
    findings.some((finding) => finding.check === "controls-as-body-copy"),
    false,
  );
});

test("contract navigation labels that are authored headings are not pasted debris", () => {
  const rules = qualityRulesFor(["/"]);
  rules.primary_navigation_labels = ["CRM Transformation", "Revenue Operations"];
  const options = optionsFromQualityRules(DEFAULT_OPTIONS, rules);
  const page: PageModel = {
    path: "/",
    status: 200,
    title: "Quantum AI Partners",
    headings: [
      { level: 2, text: "CRM Transformation", inHero: false },
      { level: 2, text: "Revenue Operations", inHero: false },
    ],
    paragraphs: ["CRM Transformation Revenue Operations"],
    controls: [],
    faqs: [],
    images: [],
    labels: [],
    mainText: "CRM Transformation Revenue Operations",
    fullText: "CRM Transformation Revenue Operations",
  };
  const findings = checkPage(page, {
    ...options,
    businessName: "Quantum AI Partners",
  });
  assert.equal(
    findings.some((finding) => finding.check === "controls-as-body-copy"),
    false,
  );
});
