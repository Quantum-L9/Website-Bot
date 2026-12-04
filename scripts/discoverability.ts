// L9_META: layer=script, role=discoverability_cli, status=active, version=1.0.0
//
// The discoverability validator for publish paths outside the factory
// pipeline (for example a static upload). Same contract, same checks.
//
//   npx tsx scripts/discoverability.ts verify --dist <dir> --site-spec <json> [--report <path>]
//   npx tsx scripts/discoverability.ts verify --url <base> --site-spec <json> [--report <path>]
//   npx tsx scripts/discoverability.ts robots --site-spec <json> [--sitemap /sitemap.xml]
//   npx tsx scripts/discoverability.ts sitemap --site-spec <json>
//
// verify exits 1 on any FAIL or NOT_RUN. robots and sitemap print the
// publishing layer's deterministic files to stdout; they never write a site.

import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { renderRobotsTxt, renderSitemapXml } from "../src/discoverability/generate.js";
import { parseSiteSpec } from "../src/discoverability/site-spec.js";
import { directorySource, urlSource } from "../src/discoverability/source.js";
import { failedRows, validateDiscoverability } from "../src/discoverability/validate.js";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    dist: { type: "string" },
    url: { type: "string" },
    "site-spec": { type: "string" },
    report: { type: "string" },
    sitemap: { type: "string" },
  },
});

function usage(message: string): never {
  console.error(`discoverability: ${message}`);
  process.exit(2);
}

async function main(): Promise<number> {
  const command = positionals[0];
  const specPath = values["site-spec"];
  if (!specPath) usage("--site-spec <json> is required");
  const spec = parseSiteSpec(JSON.parse(readFileSync(specPath, "utf-8")));
  if (command === "robots") {
    process.stdout.write(renderRobotsTxt(spec, values.sitemap));
    return 0;
  }
  if (command === "sitemap") {
    process.stdout.write(renderSitemapXml(spec));
    return 0;
  }
  if (command !== "verify") usage("command must be verify, robots or sitemap");
  if (Boolean(values.dist) === Boolean(values.url)) usage("give exactly one of --dist or --url");
  const source = values.dist ? directorySource(values.dist) : urlSource(values.url as string);
  const report = await validateDiscoverability(source, spec);
  const text = `${JSON.stringify(report, null, 2)}\n`;
  if (values.report) writeFileSync(values.report, text, "utf-8");
  else process.stdout.write(text);
  for (const line of failedRows(report)) console.error(line);
  console.error(`discoverability: ${report.status} (${JSON.stringify(report.summary)})`);
  return report.status === "PASS" ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`discoverability: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  },
);
