// L9_META: layer=test, role=build_sandbox_independent_reaudit, status=active, version=1.0.0
//
// Campaign 10 independent audit of Website-Bot PR #406 (re-audit at head 3b0881c), creative
// PR 1, against docs/campaigns/campaign-10/CREATIVE_PR1_SPEC.md and ADR-0023
// §1-§2: generated presentation consumes accepted content verbatim and never
// writes copy, FAQs or claims. The auditor adds tests only.

import assert from "node:assert/strict";
import test from "node:test";
import { ACCEPTED, boundary } from "../helpers/presentationBoundaryAudit.js";

// AUDIT-406-4. Text authority now judges inline text joined across elements,
// but it judges the markup, not the rendered text. A generated stylesheet may
// hide part of an accepted sentence: the markup still equals the accepted
// sentence, while the reader sees its negation ("We do offer financing, and we
// are the cheapest roofer in town"). Generated CSS may not hide text inside
// the body slot, or the judged text must be the rendered text.
void test("AUDIT-406-4: generated CSS hiding words of an accepted sentence is refused", () => {
  const report = boundary(
    '<p>We do <span class="x">not </span>offer financing, and we are <span class="x">not </span>the cheapest roofer in town.</p>',
    { "_astro/generated-route.css": ".x{display:none}" },
  );
  assert.equal(report.verdict, "BLOCK", "a negation hidden by generated CSS passed");
});

// AUDIT-406-5. The CSS check refuses `content:`, but CSS renders text through
// other properties too: a string `list-style-type` draws the string as the
// list marker of every item, with no `content` declaration at all.
void test("AUDIT-406-5: visible text injected through list-style-type is refused", () => {
  const report = boundary(`<ul><li class="claim">${ACCEPTED[0]}</li></ul>`, {
    "_astro/generated-route.css": '.claim{list-style-type:"Rated #1 in Texas: "}',
  });
  assert.equal(report.verdict, "BLOCK", "CSS list-marker claim text passed");
});
