// L9_META: layer=test_fixture, role=c14_showcase_images, status=active, version=1.0.0
//
// Campaign 14 PR 10: the l9-showcase scene image, generated once by the repository's real image
// stages and committed, so realization reuses it and nothing is generated twice.
//
//   fixtures/l9-showcase-spec.yaml (assets.imageSlots: /:background)
//     -> ImageAssetPlanningStage            plans the generated slot
//     -> ImageGenerationStage               the real GeminiImageGenerator, pointed at a loopback
//                                           server that answers with the recorded reply in
//                                           fixtures/c14-showcase/gemini (no network, no spend)
//     -> deliveredImages                    the approved image the compiler path ships
//
// The recorded image is a synthetic pattern made for the fixture, not a model output.
//
//   npx tsx tests/fixtures/c14-showcase/images.ts --write   commits the image and the document
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { parse } from "yaml";
import type { DomainSpec } from "../../../src/pipeline/BuildContext.js";
import {
  type DeliveredImage,
  deliveredFiles,
  deliveredImages,
  deliveredImagesDocument,
} from "../../../src/realization/deliveredImages.js";
import { GeminiImageGenerator } from "../../../src/services/images/GeminiImageGenerator.js";
import { ImageAssetPlanningStage } from "../../../src/stages/ImageAssetPlanningStage.js";
import { ImageGenerationStage } from "../../../src/stages/ImageGenerationStage.js";
import { cleanupContext, fixtureContext } from "../../helpers/siteFactoryFixture.js";

export const ROOT = join(import.meta.dirname, "..", "..", "..");
export const SPEC_PATH = "fixtures/l9-showcase-spec.yaml";
export const FIXTURE_PATH = "fixtures/c14-showcase/gemini/background.json";
export const DOCUMENT_PATH = "semantic/sce-gdr-02/l9-showcase.delivered-images.json";
/** Where the committed image lives; the compile request pins it as an opaque asset. */
export const ASSET_DIR = "inputs/l9-showcase/assets";

interface Recording {
  match: string[];
  response: unknown;
}

export interface ShowcaseImages {
  images: DeliveredImage[];
  /** Provider requests the loopback server answered, and the prompt each carried. */
  calls: string[];
}

/** Runs the two image stages on the showcase spec; returns the images the compiler path ships. */
export async function generateShowcaseImages(): Promise<ShowcaseImages> {
  const recording = JSON.parse(readFileSync(join(ROOT, FIXTURE_PATH), "utf8")) as Recording;
  const calls: string[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString("utf8");
    });
    request.on("end", () => {
      const prompt =
        (JSON.parse(body) as { contents?: Array<{ parts?: Array<{ text?: string }> }> })
          .contents?.[0]?.parts?.[0]?.text ?? "";
      calls.push(prompt);
      const matches = recording.match.every((needle) => body.includes(needle));
      response.writeHead(matches ? 200 : 599, { "content-type": "application/json" });
      response.end(JSON.stringify(matches ? recording.response : { error: "unrecorded request" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no loopback port");
  const spec = parse(readFileSync(join(ROOT, SPEC_PATH), "utf8")) as DomainSpec;
  const ctx = fixtureContext(spec);
  // The stages cache generated images under build/assets/<client>; a stale cache would skip the
  // provider transport this harness exists to exercise.
  rmSync(join(process.cwd(), "build", "assets", spec.client_id, "_cache"), {
    recursive: true,
    force: true,
  });
  try {
    await new ImageAssetPlanningStage({ compilerRealization: true }).run(ctx);
    await new ImageGenerationStage(
      new GeminiImageGenerator({
        apiKey: "replay-not-a-key",
        endpointBase: `http://127.0.0.1:${address.port}`,
      }),
    ).run(ctx);
    return { images: deliveredImages(ctx.resolvedImages?.values() ?? []), calls };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    cleanupContext(ctx);
  }
}

export const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

/** The committed path of a delivered file's bytes (an original or one of its renditions). */
export function assetPath(image: Pick<DeliveredImage, "src">): string {
  return `${ASSET_DIR}/${image.src.slice("/images/".length)}`;
}

if (process.argv.includes("--write")) {
  const { images, calls } = await generateShowcaseImages();
  if (images.length !== 1) throw new Error(`expected one delivered image, got ${images.length}`);
  mkdirSync(join(ROOT, ASSET_DIR), { recursive: true });
  // Each original and its srcset renditions (Campaign 15 L3).
  for (const file of deliveredFiles(images))
    writeFileSync(join(ROOT, assetPath(file)), readFileSync(file.absolutePath));
  writeFileSync(
    join(ROOT, DOCUMENT_PATH),
    `${JSON.stringify(deliveredImagesDocument("l9-showcase", images), null, 2)}\n`,
  );
  console.log(
    JSON.stringify({ calls: calls.length, files: deliveredFiles(images).map(assetPath) }),
  );
}
