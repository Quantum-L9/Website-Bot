// L9_META: layer=test, role=build_sandbox_independent_reaudit_layout, status=active, version=1.0.0
//
// Campaign 10 independent audit of Website-Bot PR #406 (re-audit at head b2588152, CSS allowlist), creative
// PR 1, against docs/campaigns/campaign-10/CREATIVE_PR1_SPEC.md and ADR-0023
// §1-§2: generated presentation consumes accepted content verbatim and never
// writes copy, FAQs or claims. The auditor adds tests only.

import assert from "node:assert/strict";
import test from "node:test";
import { boundary } from "../helpers/presentationBoundaryAudit.js";

// AUDIT-406-6. The generated-CSS allowlist refuses colour, size, visibility,
// position and negative margins, but allows any positive spacing length,
// including viewport units. The shell clips horizontal overflow
// (global.css: html { overflow-x: clip }), so a word given a block display and
// a 200vw left margin is moved where no reader can see or scroll to it. The
// markup still equals the accepted sentence; the reader sees its negation.
void test("AUDIT-406-6: a generated margin that moves words off-screen is refused", () => {
  const report = boundary(
    '<p class="gx-p">We do <span class="gx-gone">not </span>offer financing, and we are <span class="gx-gone">not </span>the cheapest roofer in town.</p>',
    { "_astro/generated-route.css": ".gx-gone{display:block;margin-left:200vw}" },
  );
  assert.equal(report.verdict, "BLOCK", "words moved off-screen by a 200vw margin passed");
});

// AUDIT-406-7. Grid placement is allowed, so two siblings can share one grid
// cell: an accepted image placed in the same area as a word, after it in the
// markup, paints over that word.
void test("AUDIT-406-7: generated grid placement that covers words with an image is refused", () => {
  const report = boundary(
    '<div class="gx-grid"><p class="gx-word">We do not offer financing, and we are not the cheapest roofer in town.</p><img class="gx-cover" src="/images/roof.webp" alt=""></div>',
    {
      "_astro/generated-route.css":
        '.gx-grid{display:grid;grid-template-areas:"a"}.gx-word{grid-area:a}.gx-cover{grid-area:a}',
      "images/roof.webp": "RIFF",
    },
  );
  assert.equal(report.verdict, "BLOCK", "an image layered over accepted text passed");
});
