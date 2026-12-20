import assert from "node:assert/strict";
import test from "node:test";
import { shiftLineCitations } from "../../scripts/c11/shift-line-citations.js";

const INVENTORY = [
  "    citations:",
  '      - {path: src/stages/SiteAssemblerStage.ts, line: 103, anchor: "const ASTRO_VERSION"}',
  '      - {path: src/stages/SiteAssemblerStage.ts, line: 1529, line_end: 1545, anchor: "\\"package.json\\""}',
  '      - {path: src/stages/SiteAssemblerStage.ts, line: 1546, line_end: 1549, anchor: "astro.config"}',
  '      - {path: src/stages/SiteBuildStage.ts, line: 1600, anchor: "untouched"}',
  "    parity_witness: line: 2000 in prose is not a citation",
].join("\n");

void test("an insertion moves only the cited file's lines at or after the edit", () => {
  const { text, shifted } = shiftLineCitations(
    INVENTORY,
    "src/stages/SiteAssemblerStage.ts",
    1537,
    1,
  );
  assert.equal(shifted, 3);
  const lines = text.split("\n");
  assert.match(lines[1], /line: 103,/);
  assert.match(lines[2], /line: 1529, line_end: 1546,/);
  assert.match(lines[3], /line: 1547, line_end: 1550,/);
  assert.match(lines[4], /line: 1600,/);
  assert.equal(lines[5], "    parity_witness: line: 2000 in prose is not a citation");
});

void test("a removal moves lines back, and shifting is reversible", () => {
  const forward = shiftLineCitations(INVENTORY, "src/stages/SiteAssemblerStage.ts", 1537, 1);
  const back = shiftLineCitations(forward.text, "src/stages/SiteAssemblerStage.ts", 1538, -1);
  assert.equal(back.text, INVENTORY);
});

void test("invalid arguments are refused rather than applied", () => {
  assert.throws(() => shiftLineCitations(INVENTORY, "src/stages/SiteAssemblerStage.ts", 0, 1));
  assert.throws(() => shiftLineCitations(INVENTORY, "src/stages/SiteAssemblerStage.ts", 10, 0));
  assert.throws(() => shiftLineCitations(INVENTORY, "src/stages/SiteAssemblerStage.ts", 100, -200));
});
