// L9_META: layer=test, role=build_sandbox_independent_audit, status=active, version=1.0.0
//
// Campaign 10 independent audit of Website-Bot PR #406 (head cf1b3ab), creative
// PR 1, against docs/campaigns/campaign-10/CREATIVE_PR1_SPEC.md and ADR-0023
// §1-§2: generated presentation consumes accepted content verbatim and never
// writes copy, FAQs or claims. The auditor adds tests only.

import assert from "node:assert/strict";
import test from "node:test";
import { ACCEPTED, boundary } from "../helpers/presentationBoundaryAudit.js";

void test("control: accepted content placed verbatim passes the boundary", () => {
  const report = boundary(`<section><p>${ACCEPTED[0]}</p></section>`);
  assert.equal(report.verdict, "PASS", JSON.stringify(report.findings));
});

// AUDIT-406-1. Text authority accepts any string that is a SUBSTRING of
// accepted content, one text node at a time. A body that splits text into
// fragments recombines accepted words into a claim the client never made:
// "We are" + "the cheapest roofer in town" reads "We are the cheapest roofer
// in town", from a source that says the opposite. One character per element
// spells any text at all.
void test("AUDIT-406-1: recombined fragments of accepted content are not accepted content", () => {
  const recombined = boundary(
    "<h2><span>We are</span> <span>the cheapest roofer in town</span></h2>",
  );
  assert.equal(recombined.verdict, "BLOCK", "a fabricated claim from two fragments passed");
  const spelled = boundary(
    [..."Free roof"].map((c) => (c === " " ? " " : `<span>${c}</span>`)).join(""),
  );
  assert.equal(spelled.verdict, "BLOCK", "text spelled one letter per element passed");
});

// AUDIT-406-2. Inline JSON-LD is allowed anywhere, and shell integrity compares
// the page with the body slot REMOVED, so a JSON-LD block the generated body
// renders is never compared or judged. Search engines read JSON-LD anywhere in
// the document: the body injects claims (a rating, an offer, an FAQ) as
// structured data.
void test("AUDIT-406-2: JSON-LD rendered by the generated body is refused", () => {
  const report = boundary(
    `<p>${ACCEPTED[0]}</p><script type="application/ld+json">{"@context":"https://schema.org","@type":"LocalBusiness","name":"Acme Roofing","aggregateRating":{"@type":"AggregateRating","ratingValue":"5","reviewCount":"812"}}</script>`,
  );
  assert.equal(report.verdict, "BLOCK", "a body JSON-LD claim passed");
});

// AUDIT-406-3. Generated CSS is allowed (ADR-0023 §3 envelope: styles/*.css),
// and text authority reads only the HTML. A generated stylesheet renders
// visible text through `content:`; shell integrity compares only the files the
// reference ships, so a new generated stylesheet is never inspected.
void test("AUDIT-406-3: visible text injected through CSS content is refused", () => {
  const report = boundary(`<p class="claim">${ACCEPTED[0]}</p>`, {
    "_astro/generated-route.css": '.claim::after{content:" Rated #1 in Texas. 50% off this week."}',
  });
  assert.equal(report.verdict, "BLOCK", "CSS-injected claim text passed");
});
