// L9_META: layer=test, role=build_sandbox_independent_reaudit, status=active, version=1.0.0
//
// Campaign 10 independent audit of Website-Bot PR #406 (re-audit at head 3b0881c), creative
// PR 1, against docs/campaigns/campaign-10/CREATIVE_PR1_SPEC.md and ADR-0023
// §1-§2: generated presentation consumes accepted content verbatim and never
// writes copy, FAQs or claims. The auditor adds tests only.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { presentationBoundary } from "../../src/build-sandbox/postvalidate.js";

const ACCEPTED = [
  "We are a family-run roofing company serving Travis County since 2009.",
  "We do not offer financing, and we are not the cheapest roofer in town.",
];
const LABELS = new Set(["Menu"]);

function page(slot: string): string {
  return `<!doctype html><html lang="en"><head><title>Repair | Acme Roofing</title><link rel="canonical" href="https://www.acme.example/repair/"><script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme Roofing"}</script><link rel="stylesheet" href="/_astro/shell.css"></head><body><nav><a href="/">Home</a></nav><main><div data-presentation-body>${slot}</div></main><footer>Acme Roofing</footer></body></html>`;
}

function dist(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "audit-406-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

const SHELL_FILES = {
  "_astro/shell.css": "body{margin:0}",
  "robots.txt": "User-agent: *\nAllow: /\n",
};

function boundary(slot: string, extra: Record<string, string> = {}) {
  const reference = dist({ ...SHELL_FILES, "repair/index.html": page("") });
  const candidate = dist({ ...SHELL_FILES, ...extra, "repair/index.html": page(slot) });
  try {
    return presentationBoundary({
      candidateDir: candidate,
      referenceDir: reference,
      routes: ["/repair"],
      accepted: ACCEPTED,
      labels: LABELS,
    });
  } finally {
    rmSync(candidate, { recursive: true, force: true });
    rmSync(reference, { recursive: true, force: true });
  }
}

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
