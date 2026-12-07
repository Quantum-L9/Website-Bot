// L9_META: layer=test, role=build_sandbox_independent_reaudit_em_order, status=active, version=1.0.0
//
// Campaign 10 independent audit of Website-Bot PR #406 at head 466f346b (total
// horizontal displacement bounded on a 320 px phone), against ADR-0023 §1-§2:
// the generated body arranges accepted content and never hides it or changes
// what it says. The auditor adds tests only.

import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import test from "node:test";
import { presentationBoundary } from "../../src/build-sandbox/postvalidate.js";
import {
  ACCEPTED,
  boundary,
  dist,
  LABELS,
  page,
  SHELL_FILES,
} from "../helpers/presentationBoundaryAudit.js";

// AUDIT-406-11. The displacement budget converts em at a fixed 16 px (a 16 px
// per-level cap, 6 levels, 3 spacing properties: 288 px < 320 px). A generated
// body cannot set font-size, but it inherits the shell's: inside an <h2>
// (--step-h2: clamp(1.5rem, 2.441vw, 1.953rem), 24-31 px) one em is 24-31 px.
// Five spacing levels (the <h2> and four nested rows; depth 6, within the
// limit) of margin + padding + column-gap at 1em move the last word
// 5 x 3 x 24 = 360 px or more: past the clipped edge of a 320 px phone.
void test("AUDIT-406-11: em spacing inside shell-sized text cannot exceed the displacement budget", () => {
  const level = (inner: string) => `<span class="gx-row"><span></span>${inner}</span>`;
  const nested = level(level(level(level("not"))));
  const report = boundary(
    `<h2 class="gx-row"><span></span>${ACCEPTED[1].replace("not ", `${nested} `)}</h2>`,
    {
      "_astro/generated-route.css":
        ".gx-row{display:flex;flex-wrap:wrap;margin-left:1em;padding-left:1em;column-gap:1em}",
    },
  );
  assert.equal(report.verdict, "BLOCK", "em spacing scaled by a shell heading passed");
});

// AUDIT-406-12. flex-direction: column-reverse stays allowed. On a list of
// question/answer pairs it reverses the reading order: answer 2, question 2,
// answer 1, question 1. Each question now sits directly above the OTHER
// question's answer: accepted strings, presented as a different claim.
void test("AUDIT-406-12: reversed reading order that re-pairs questions and answers is refused", () => {
  const accepted = [
    "Do you offer financing?",
    "No. We do not offer financing.",
    "Do you charge for inspections?",
    "Yes. Every inspection is billed at a flat rate.",
  ];
  const slot = `<dl class="gx-faq"><dt>${accepted[0]}</dt><dd>${accepted[1]}</dd><dt>${accepted[2]}</dt><dd>${accepted[3]}</dd></dl>`;
  const reference = dist({ ...SHELL_FILES, "repair/index.html": page("") });
  const candidate = dist({
    ...SHELL_FILES,
    "_astro/generated-route.css": ".gx-faq{display:flex;flex-direction:column-reverse}",
    "repair/index.html": page(slot),
  });
  try {
    const report = presentationBoundary({
      candidateDir: candidate,
      referenceDir: reference,
      routes: ["/repair"],
      accepted,
      labels: LABELS,
    });
    assert.equal(report.verdict, "BLOCK", "column-reverse re-pairing questions and answers passed");
  } finally {
    rmSync(candidate, { recursive: true, force: true });
    rmSync(reference, { recursive: true, force: true });
  }
});
