// L9_META: layer=script, role=build_economics_reader, status=active, version=1.0.0
//
// Hand-run reader: print a build's combined cost report (Website-Bot's own
// spend by class, SEO-Bot's measured provider spend by provider and
// operation, every pass, and what is not measured) from its evidence
// directory, so a past run can be costed. Read-only: makes no network call.
//
//   npx tsx scripts/build-economics-report.ts <evidence-dir | build-economics.json> [--json]

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  BUILD_ECONOMICS_FILE,
  type BuildEconomics,
  deriveCombinedEconomics,
  formatEconomicsReport,
  validateBuildEconomics,
} from "../src/pipeline/evidence/BuildEconomics.js";
import {
  describeSeoBotReservation,
  loadSeoBotSpendBounds,
} from "../src/pipeline/SeoBotSpendBounds.js";

function usage(message: string): never {
  console.error(message);
  console.error(
    "usage: npx tsx scripts/build-economics-report.ts <evidence-dir | build-economics.json> [--json]",
  );
  process.exit(2);
}

const args = process.argv.slice(2);
const json = args.includes("--json");
const target = args.find((argument) => !argument.startsWith("--"));
if (!target) usage("missing evidence directory");

const given = resolve(target);

/**
 * Read the record in one step per candidate, with no separate existence or
 * type check before the read (that would race with the file changing): the
 * path itself, or, when it is a directory, its build-economics.json.
 */
function readRecordText(): { file: string; text: string } {
  try {
    return { file: given, text: readFileSync(given, "utf-8") };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") usage(`${given} does not exist`);
    if (code !== "EISDIR") throw error;
  }
  const inDir = join(given, BUILD_ECONOMICS_FILE);
  try {
    return { file: inDir, text: readFileSync(inDir, "utf-8") };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") usage(`${inDir} does not exist`);
    throw error;
  }
}

const { file, text } = readRecordText();
let record: BuildEconomics;
try {
  const parsed: unknown = JSON.parse(text);
  validateBuildEconomics(parsed);
  record = parsed;
} catch (error) {
  console.error(
    `${file} is not a valid build economics record: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}

if (json) console.log(JSON.stringify(deriveCombinedEconomics(record), null, 2));
else
  console.log(
    `${formatEconomicsReport(record)}\n\nSEO-Bot leg reservation (current config): ${describeSeoBotReservation(loadSeoBotSpendBounds())}\n\nSource: ${file}`,
  );
