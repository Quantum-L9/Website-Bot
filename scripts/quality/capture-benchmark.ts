// L9_META: layer=script, role=capture_aesthetic_benchmark, status=active, version=1.0.0
//
// Captures the two anchors of an aesthetic benchmark (src/validation/aesthetic-benchmark.ts) and
// writes its manifest. A benchmark is never edited in place: a new standard is a new version in a
// directory of its own, so an old verdict keeps the standard it was given under.
//
//   npx tsx scripts/quality/capture-benchmark.ts --out=config/aesthetic/benchmark.v2 \
//     --definition=<file.json>
//
// The definition names, per anchor: role (floor or bar), business, audience, source, and either
// `dist` (a built site) or `url`, with its `home` and `inner` pages. It makes no paid call.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { AESTHETIC_BENCHMARK_SCHEMA } from "../../src/validation/aesthetic-benchmark.js";
import {
  defaultJudgeDeps,
  trimTrailingSlashes,
  VIEWPORTS,
  type ViewportName,
} from "../../src/validation/blind-judge.js";
import { StaticDistServer } from "../../src/validation/rendered-site.js";

interface AnchorDefinition {
  role: "floor" | "bar";
  business: string;
  audience: string;
  source: string;
  dist?: string;
  url?: string;
  home: string;
  inner: string;
}

const flag = (name: string): string => {
  const value = process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (!value) throw new Error(`--${name} is required`);
  return value;
};

async function main(): Promise<void> {
  const out = resolve(flag("out"));
  if (existsSync(join(out, "manifest.json")))
    throw new Error(`${out} already holds a benchmark; a new standard needs a new version`);
  const definition = JSON.parse(readFileSync(resolve(flag("definition")), "utf8")) as {
    version: string;
    anchors: AnchorDefinition[];
  };
  mkdirSync(out, { recursive: true });
  const work = mkdtempSync(join(tmpdir(), "website-bot-benchmark-"));
  const { capture } = defaultJudgeDeps();
  const anchors = [];
  for (const anchor of definition.anchors) {
    const server = anchor.dist ? await new StaticDistServer().start(resolve(anchor.dist)) : null;
    const base = trimTrailingSlashes(server?.baseUrl ?? anchor.url ?? "");
    const screenshots = [];
    for (const page of ["home", "inner"] as const)
      for (const viewport of Object.keys(VIEWPORTS) as ViewportName[]) {
        const file = `${anchor.role}-${page}-${viewport}.jpg`;
        const png = join(work, `${file}.png`);
        await capture(`${base}${anchor[page]}`, viewport, png);
        // JPEG, because a phone page is taller than WebP allows and PNG would weigh megabytes.
        const bytes = await sharp(png)
          .flatten({ background: "#ffffff" })
          .jpeg({ quality: 88, chromaSubsampling: "4:4:4", mozjpeg: true })
          .toBuffer();
        writeFileSync(join(out, file), bytes);
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        screenshots.push({ page, viewport, file, sha256 });
      }
    await server?.close();
    anchors.push({
      role: anchor.role,
      subject: { business: anchor.business, audience: anchor.audience },
      source: anchor.source,
      screenshots,
    });
  }
  rmSync(work, { recursive: true, force: true });
  const manifest = { schema: AESTHETIC_BENCHMARK_SCHEMA, version: definition.version, anchors };
  writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`BENCHMARK ${definition.version} written to ${out}`);
}

await main();
