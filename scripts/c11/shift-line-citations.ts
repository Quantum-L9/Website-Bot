// L9_META: layer=script, role=c11_citation_line_shift, status=active, version=1.0.0
//
// Campaign 11 inventories (legacy-responsibilities.yaml, post-assembly-mutations.yaml, ...)
// cite source files as `{path: <file>, line: N, line_end: M, anchor: "..."}`, and
// tests/unit/c11-integration-inventory.test.ts fails closed when an anchor is not at its
// cited line. When a change inserts or removes lines in a cited file, every citation of
// that file at or after the edit moves by the same amount. This script applies that shift
// mechanically, so a branch that merges second can re-run it instead of hand-editing.
//
//   npm run c11:shift-citations -- --inventory <yaml> --path <cited file> --from <line> --delta <n>
//
// --from is the first line whose number changes (the first line after an insertion at
// that position); --delta is the signed number of lines inserted (positive) or removed
// (negative). Only `line:` and `line_end:` values on citation entries for --path are
// touched. Re-run the inventory test afterwards: it verifies every anchor.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export interface ShiftResult {
  text: string;
  shifted: number;
}

export function shiftLineCitations(
  text: string,
  citedPath: string,
  from: number,
  delta: number,
): ShiftResult {
  if (!Number.isInteger(from) || from < 1) throw new Error(`--from must be a positive line number`);
  if (!Number.isInteger(delta) || delta === 0)
    throw new Error(`--delta must be a non-zero integer`);
  const marker = `path: ${citedPath},`;
  let shifted = 0;
  const lines = text.split("\n").map((line) => {
    if (!line.includes(marker)) return line;
    return line.replace(/\b(line|line_end): (\d+)\b/g, (match, key: string, value: string) => {
      const number = Number(value);
      if (number < from) return match;
      const moved = number + delta;
      if (moved < 1) throw new Error(`${key} ${number} would move below line 1`);
      shifted += 1;
      return `${key}: ${moved}`;
    });
  });
  return { text: lines.join("\n"), shifted };
}

function argument(argv: string[], name: string): string {
  const index = argv.indexOf(name);
  const value = index >= 0 ? argv[index + 1] : undefined;
  if (value === undefined) throw new Error(`missing ${name}`);
  return value;
}

function main(argv: string[]): void {
  const inventory = argument(argv, "--inventory");
  const citedPath = argument(argv, "--path");
  const from = Number(argument(argv, "--from"));
  const delta = Number(argument(argv, "--delta"));
  const result = shiftLineCitations(readFileSync(inventory, "utf8"), citedPath, from, delta);
  writeFileSync(inventory, result.text);
  console.log(`shifted ${result.shifted} citation value(s) for ${citedPath} in ${inventory}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2));
}
