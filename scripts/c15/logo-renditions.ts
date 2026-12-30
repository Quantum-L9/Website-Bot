// L9_META: layer=script, role=c15_logo_renditions, status=active, version=1.0.0
//
// Campaign 15 wave 3: make the narrower renditions of a client-provided logo with the same function
// image planning uses (providedImageRenditions), for a committed compiled site whose logo is an input
// file. The client file is never rewritten (build contract T08); each rendition is written beside
// the other inputs and described as a delivered-images variant that names the file it was made from.
//
//   npx tsx scripts/c15/logo-renditions.ts --input <logo> --out-dir <dir> --name <slug> [--check]
//
// It prints the variants as JSON ({ src, width, height, sha256, derivedFrom }), ascending by width.
// --check writes nothing and exits 1 when a committed rendition differs from what the input makes.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { variantFileName } from "../../src/pipeline/evidence/ImageAssetManifest.js";
import { providedImageRenditions } from "../../src/services/images/ImageOptimizer.js";

export interface LogoRendition {
  src: string;
  width: number;
  height: number;
  sha256: string;
  derivedFrom: string;
  /** The file's path, for writing or checking. */
  file: string;
  bytes: Buffer;
}

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

/** The renditions `input` makes, named `<name>-<width>w.<ext>` in `outDir`. */
export async function logoRenditions(
  input: string,
  outDir: string,
  name: string,
): Promise<LogoRendition[]> {
  const original = readFileSync(input);
  const derivedFrom = sha256(original);
  const made = await providedImageRenditions(original, { id: name, placement: "global:logo" });
  return made.map((rendition) => {
    const fileName = variantFileName(`${name}.${rendition.extension}`, rendition.width);
    return {
      src: `/images/${fileName}`,
      width: rendition.width,
      height: rendition.height,
      sha256: sha256(rendition.bytes),
      derivedFrom,
      file: join(outDir, fileName),
      bytes: rendition.bytes,
    };
  });
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      input: { type: "string" },
      "out-dir": { type: "string" },
      name: { type: "string" },
      check: { type: "boolean" },
    },
  });
  if (!values.input || !values["out-dir"] || !values.name)
    throw new Error("usage: --input <logo> --out-dir <dir> --name <slug> [--check]");
  const renditions = await logoRenditions(
    resolve(values.input),
    resolve(values["out-dir"]),
    values.name,
  );
  const stale = renditions.filter(
    (rendition) =>
      !existsSync(rendition.file) || !readFileSync(rendition.file).equals(rendition.bytes),
  );
  if (values.check) {
    for (const rendition of stale) console.error(`stale or missing: ${rendition.file}`);
    if (stale.length > 0) process.exitCode = 1;
  } else for (const rendition of renditions) writeFileSync(rendition.file, rendition.bytes);
  console.log(
    JSON.stringify(
      renditions.map(({ src, width, height, sha256: digest, derivedFrom }) => ({
        src,
        width,
        height,
        sha256: digest,
        derivedFrom,
      })),
      null,
      2,
    ),
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
