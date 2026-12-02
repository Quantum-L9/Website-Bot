// L9_META: layer=test, role=content_rule_producer_parity, status=active, version=1.0.0
//
// Campaign 9 LIVE-F-14 (audit AUD2-D3): a rendered rule whose suggested
// direction is `content` judges copy SEO-Bot wrote. When it has no producer
// counterpart it fails a build after SEO-Bot accepted the copy, where no
// repair can act. This test fails when a `direction: content` rule in
// finding-rules.json has no counterpart in bot-interop, and shows the checker
// and the shared predicate SEO-Bot runs return the same verdict on one text.

import assert from "node:assert/strict";
import test from "node:test";
import * as interop from "@quantum-l9/bot-interop";
import {
  controlLabelsForMatching,
  controlsAsBodyCopyMatches,
  crossClientLiteralsIn,
  isBusinessNameHeading,
  isTitleCaseRunOn,
  RENDERED_CONTENT_RULE_COUNTERPARTS,
  RENDERED_CROSS_CLIENT_LITERALS,
  wordFloorVerdict,
} from "@quantum-l9/bot-interop";
import {
  type CheckId,
  checkPage,
  DEFAULT_OPTIONS,
  type PageModel,
  type SiteQualityOptions,
} from "../../src/validation/site-quality/checks.js";
import FINDING_RULES from "../../src/validation/site-quality/finding-rules.json" with {
  type: "json",
};

const RULES = FINDING_RULES as Record<string, { direction: string }>;
const CONTENT_RULES = Object.entries(RULES)
  .filter(([, rule]) => rule.direction === "content")
  .map(([id]) => id);

test("every direction:content rendered rule has a producer counterpart", () => {
  assert.ok(CONTENT_RULES.length >= 10, "finding-rules.json lists the content rules");
  const missing = CONTENT_RULES.filter((id) => !(id in RENDERED_CONTENT_RULE_COUNTERPARTS));
  assert.deepEqual(
    missing,
    [],
    `content rules with no producer counterpart in bot-interop: ${missing.join(", ")}`,
  );
});

test("no counterpart names a rule that is not a content rule", () => {
  const stray = Object.keys(RENDERED_CONTENT_RULE_COUNTERPARTS).filter(
    (id) => !CONTENT_RULES.includes(id),
  );
  assert.deepEqual(stray, []);
});

test("every shared predicate a counterpart names is a bot-interop function", () => {
  for (const [id, counterpart] of Object.entries(RENDERED_CONTENT_RULE_COUNTERPARTS)) {
    if (counterpart.kind !== "shared_predicate") continue;
    const exported = (interop as Record<string, unknown>)[counterpart.predicate];
    assert.equal(typeof exported, "function", `${id}: ${counterpart.predicate}`);
  }
});

/* ── Same text, same verdict ─────────────────────────────────────────────── */

const NAME = "Quantum AI Partners";
const PROSE = Array.from(
  { length: 40 },
  (_, index) => `Sentence ${index} explains how revenue teams act on CRM evidence.`,
).join(" ");
const OPTIONS: SiteQualityOptions = { ...DEFAULT_OPTIONS, businessName: NAME };

function page(overrides: Partial<PageModel> = {}): PageModel {
  return {
    path: "/",
    status: 200,
    title: NAME,
    headings: [{ level: 1, text: "Revenue clarity from your CRM", inHero: true }],
    paragraphs: ["Our team maps every account to the deals it can still close."],
    controls: [],
    faqs: [],
    images: [],
    labels: [],
    mainText: PROSE,
    fullText: PROSE,
    ...overrides,
  };
}

const fails = (model: PageModel, check: CheckId): boolean =>
  checkPage(model, OPTIONS).some((finding) => finding.check === check);

test("run-on-text: the checker and the shared predicate agree", () => {
  for (const text of [
    "Audit Map Enrich Prioritize Act Measure",
    "We audit, map and enrich the records your team relies on.",
  ])
    assert.equal(fails(page({ paragraphs: [text] }), "run-on-text"), isTitleCaseRunOn(text), text);
});

test("controls-as-body-copy: the checker and the shared predicate agree", () => {
  const controls = ["CRM Transformation", "AI RevOps", "How It Works", "Contact"].map((text) => ({
    text,
    accessibleName: text,
    href: "/",
    inNav: true,
  }));
  const labels = controlLabelsForMatching(controls.map((control) => control.text));
  for (const text of [
    "CRM Transformation AI RevOps How It Works Contact",
    "CRM Transformation turns the rows you own into accounts your team acts on.",
  ])
    assert.equal(
      fails(page({ controls, paragraphs: [text] }), "controls-as-body-copy"),
      controlsAsBodyCopyMatches(text, labels) > 0,
      text,
    );
});

test("heading-equals-business-name: the checker and the shared predicate agree", () => {
  for (const heading of [
    { level: 2, text: NAME, inHero: false },
    { level: 1, text: NAME, inHero: true },
  ])
    assert.equal(
      fails(page({ headings: [...page().headings, heading] }), "heading-equals-business-name"),
      isBusinessNameHeading(heading, NAME),
      JSON.stringify(heading),
    );
});

test("word-count-floor and cross-client-literal: the checker and the shared predicates agree", () => {
  const thin = "Only a few words here.";
  const thinPage = page({ mainText: thin, fullText: thin });
  const verdict = checkPage(thinPage, OPTIONS).find(
    (finding) => finding.check === "word-count-floor",
  );
  assert.equal(verdict?.severity, wordFloorVerdict(5, OPTIONS.wordFloors.home));
  const [literal] = RENDERED_CROSS_CLIENT_LITERALS;
  const leaked = `${PROSE} Visit ${literal as string} today.`;
  assert.equal(
    fails(page({ fullText: leaked }), "cross-client-literal"),
    crossClientLiteralsIn(leaked, [literal as string], NAME).length > 0,
  );
});
