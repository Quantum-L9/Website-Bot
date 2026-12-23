// L9_META: layer=cli, role=redirect_map, status=active, version=1.0.0
//
// Propose, render and check the redirect map of a redesign (src/realization/redirects.ts).
//
//   propose  set a crawled old site against the new routes. The output is a proposal: it carries no
//            approval and the build never reads it.
//     npx tsx scripts/redirect-map.ts --propose <source-site-manifest.json> --spec <envelope> \
//       --out <proposal.json> [--map <map.json>]
//   render   write the map's vercel.json rules after an operator edited and approved it. A map that
//            does not exist is written empty, deciding nothing.
//     npx tsx scripts/redirect-map.ts --render <map.json> --spec <envelope> [--check]
//
// After rendering a map, re-pin and recompile the requests that name it (scripts/c11/recompile.ts).
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parse } from "yaml";
import type { DomainSpec } from "../src/pipeline/BuildContext.js";
import { validateSourceSiteManifest } from "../src/pipeline/evidence/SourceSiteManifest.js";
import {
  emptyRedirects,
  proposeRedirects,
  type RedirectsDocument,
  renderVercelRedirects,
  validateRedirects,
} from "../src/realization/redirects.js";

/** A file's text, or undefined when there is no such file. */
function readIfPresent(path: string): string | undefined {
  try {
    return readFileSync(path, "utf-8");
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw error;
  }
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

function readSpec(path: string): DomainSpec {
  const document = parse(readFileSync(resolve(path), "utf-8")) as { body?: DomainSpec };
  if (!document?.body?.client_id) throw new Error(`${path}: not a DomainSpec envelope`);
  return document.body;
}

/** The map with its rules rendered; throws, naming every problem, when it cannot ship. */
export function renderedMap(map: RedirectsDocument, spec: DomainSpec): RedirectsDocument {
  const rendered = {
    ...map,
    vercel_redirects: renderVercelRedirects(map.redirects, spec.routes),
  };
  const problems = validateRedirects(rendered, spec.client_id, spec.routes);
  if (problems.length > 0) throw new Error(`redirect map refused:\n- ${problems.join("\n- ")}`);
  return rendered;
}

function main(): void {
  const { values } = parseArgs({
    options: {
      propose: { type: "string" },
      render: { type: "string" },
      spec: { type: "string" },
      map: { type: "string" },
      out: { type: "string" },
      check: { type: "boolean" },
    },
  });
  if (!values.spec || Boolean(values.propose) === Boolean(values.render))
    throw new Error(
      "usage: (--propose <manifest> --out <json> | --render <map> [--check]) --spec <envelope>",
    );
  const spec = readSpec(values.spec);
  if (values.propose) {
    if (!values.out) throw new Error("--propose needs --out");
    const manifest: unknown = JSON.parse(readFileSync(resolve(values.propose), "utf-8"));
    validateSourceSiteManifest(manifest);
    const map = values.map
      ? (JSON.parse(readFileSync(resolve(values.map), "utf-8")) as RedirectsDocument)
      : undefined;
    const sourceSite = spec.assets?.sourceSite;
    const proposal = proposeRedirects({
      clientId: spec.client_id,
      manifest,
      routes: spec.routes,
      siteUrl: spec.seo_contract?.site_url ?? "",
      ...(map ? { map } : {}),
      limits: { maxPages: sourceSite?.maxPages, maxDepth: sourceSite?.maxDepth },
    });
    writeFileSync(resolve(values.out), json(proposal), "utf-8");
    console.log(
      `${values.out}: ${proposal.addresses.length} old address(es), ${proposal.unresolved.length} unresolved, crawl ${proposal.crawl.status}`,
    );
    return;
  }
  const path = resolve(values.render as string);
  const current = readIfPresent(path);
  const map =
    current === undefined
      ? emptyRedirects(spec.client_id)
      : (JSON.parse(current) as RedirectsDocument);
  const text = json(renderedMap(map, spec));
  if (values.check) {
    if (current !== text) throw new Error(`${values.render} is stale; render it`);
    console.log(`${values.render}: up to date`);
    return;
  }
  writeFileSync(path, text, "utf-8");
  console.log(`${values.render}: written`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
