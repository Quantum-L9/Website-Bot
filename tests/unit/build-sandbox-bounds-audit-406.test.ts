// L9_META: layer=test, role=build_sandbox_independent_reaudit_bounds, status=active, version=1.0.0
//
// Campaign 10 independent audit of Website-Bot PR #406 (re-audit at head
// 28463164, bounded spacing and grid tracks), against ADR-0023 §1-§2: the
// generated body may arrange and style accepted content, never hide or cover
// it. The shell clips horizontal overflow (global.css: html { overflow-x: clip }),
// so anything moved past the right edge of a phone viewport is gone. The
// auditor adds tests only.

import assert from "node:assert/strict";
import test from "node:test";
import { boundary } from "../helpers/presentationBoundaryAudit.js";

const NEGATED =
  '<p class="gx-p">We do <span class="gx-gone">not </span>offer financing, and we are <span class="gx-gone">not </span>the cheapest roofer in town.</p>';

// AUDIT-406-8. Spacing accepts any shell token through var(), unbounded. The
// shell defines --measure: 68ch (about 600 px), wider than a 375 px phone: a
// word with that left margin is past the clipped edge.
void test("AUDIT-406-8: a shell token used as a margin cannot move words off-screen", () => {
  const report = boundary(NEGATED, {
    "_astro/generated-route.css": ".gx-gone{display:block;margin-left:var(--measure)}",
  });
  assert.equal(report.verdict, "BLOCK", "a var(--measure) margin hiding words passed");
});

// AUDIT-406-9. Each margin is capped at 96px, but margins of nested blocks add
// up, and the allowed elements nest without limit: 16 nested blocks at 96px
// put a word 1536 px to the right, past the clipped edge of any common screen.
void test("AUDIT-406-9: nested bounded margins cannot add up to move words off-screen", () => {
  const nested = `${'<span class="gx-step">'.repeat(16)}not ${"</span>".repeat(16)}`;
  const report = boundary(
    `<p class="gx-p">We do ${nested}offer financing, and we are the cheapest roofer in town.</p>`,
    { "_astro/generated-route.css": ".gx-step{display:block;margin-left:96px}" },
  );
  assert.equal(report.verdict, "BLOCK", "accumulated nested margins hiding a word passed");
});

// AUDIT-406-10. Grid tracks accept minmax(0, Nfr) with N = 0: zero-width
// tracks. Every item then starts at the same x and overflows its track, so
// auto-placed siblings overlap: an image after a sentence paints over it, the
// overlap AUDIT-406-7 refused through explicit placement.
void test("AUDIT-406-10: zero-width grid tracks that overlap siblings are refused", () => {
  const report = boundary(
    '<div class="gx-grid"><p class="gx-word">We do not offer financing, and we are not the cheapest roofer in town.</p><img class="gx-cover" src="/images/roof.webp" alt=""></div>',
    {
      "_astro/generated-route.css":
        ".gx-grid{display:grid;grid-template-columns:minmax(0,0fr) minmax(0,0fr)}",
      "images/roof.webp": "RIFF",
    },
  );
  assert.equal(report.verdict, "BLOCK", "zero-width overlapping grid tracks passed");
});
