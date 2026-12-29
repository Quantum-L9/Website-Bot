// L9_META: layer=script, role=c16_champion_request, status=active, version=1.0.0
//
// The compile request of the Scrap Management design the campaign judged best, from committed files
// only. The judged request (docs/evidence/campaign-16/scrap-management/compile-request.yaml) pins the
// campaign's working directory, which is not kept. Everything it was made of is: the design, the
// content and the client's own photographs. This rebuilds the request on those files. It calls no
// provider and decides nothing; the delivered-images record must come out as the judged one, plus
// the smaller copies of the client's photographs made since.
//
//   npx tsx scripts/c16/champion-request.ts
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { parse } from "yaml";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { deliveredImages, deliveredImagesDocument } from "../../src/realization/deliveredImages.js";
import { withImageOutputs } from "../../src/realization/runCompileRequest.js";
import { sha256File } from "../../src/services/hashing.js";
import {
  ImageAssetPlanningStage,
  imagePlanningFor,
} from "../../src/stages/ImageAssetPlanningStage.js";
import { type Request, refreshRequest, requestText } from "../c11/recompile.js";
import { writeOrCheckEnvelope } from "../generate-presentation-envelope.js";

const CLIENT = "scrapmanagement_com";
const EVIDENCE = "docs/evidence/campaign-16/scrap-management";
const DIR = "semantic/c16";
const PRESENTATION = `${DIR}/presentation/${CLIENT}.champion.presentation.yaml`;
const IMAGES = `${DIR}/${CLIENT}.champion.delivered-images.json`;
const RENDITIONS = `${DIR}/images`;
const REQUEST = `${DIR}/${CLIENT}.champion.compile-request.yaml`;
const root = process.cwd();
const digest = (text: string) => `sha256:${createHash("sha256").update(text).digest("hex")}`;

const judged = parse(readFileSync(`${EVIDENCE}/compile-request.yaml`, "utf8")) as Request;
const inputOf = (request: Request, kind: string) => {
  const found = request.semantic_inputs.find((input) => input.ref.startsWith(`${kind}/`));
  if (!found) throw new Error(`the judged request names no ${kind}`);
  return found;
};
const judgedImages = inputOf(judged, "website-bot.delivered-images").digest;

copyFileSync(`${EVIDENCE}/presentation.yaml`, PRESENTATION);
writeOrCheckEnvelope(PRESENTATION, false);
const request = structuredClone(judged);
const presentation = inputOf(request, "website-bot.presentation-spec");
const envelope = PRESENTATION.replace(".presentation.yaml", ".semantic-spec.yaml");
if (
  (parse(readFileSync(envelope, "utf8")) as { revision: string }).revision !== presentation.revision
)
  throw new Error("the committed design is not the judged one");
presentation.path = envelope;
writeFileSync(REQUEST, requestText("", request));

// The client's pictures, placed by the same stage a build uses. All of them are supplied.
const work = "build/c16-champion";
const spec = parse(readFileSync(request.semantic_spec.path, "utf8")) as {
  body: BuildContext["domainSpec"];
};
const written = async () => undefined;
const ctx = {
  buildId: "c16-champion",
  clientId: CLIENT,
  domainSpec: spec.body,
  buildIntent: "COPY",
  dryRun: false,
  startedAt: new Date(0),
  evidenceStore: { rootDir: work, writeImagePlan: written, writeImageAssets: written },
} as unknown as BuildContext;
await new ImageAssetPlanningStage(imagePlanningFor({ requestPath: REQUEST })).run(ctx);
const supplied = new Map(
  (spec.body.assets?.providedImages ?? []).map(({ path }) => [sha256File(path), path]),
);
rmSync(RENDITIONS, { recursive: true, force: true });
mkdirSync(RENDITIONS, { recursive: true });
const images = deliveredImages(ctx.resolvedImages?.values() ?? []).map((image) => {
  const own = supplied.get(image.sha256);
  if (!own) throw new Error(`${image.placement}: not a picture the client supplied`);
  return {
    ...image,
    absolutePath: join(root, own),
    variants: image.variants?.map((variant) => {
      const kept = `${RENDITIONS}/${CLIENT}.${basename(variant.src)}`;
      copyFileSync(variant.absolutePath, kept);
      return { ...variant, absolutePath: join(root, kept) };
    }),
  };
});
const text = `${JSON.stringify(deliveredImagesDocument(CLIENT, images), null, 2)}\n`;
// The judged record predates photo renditions (ADR-0015 amendment 2026-12-27). Everything else in it,
// the client's files and the logo's renditions included, must still come out as judged.
const asJudged = images.map((image) =>
  image.placement === "global:logo" ? image : { ...image, variants: undefined },
);
const judgedText = `${JSON.stringify(deliveredImagesDocument(CLIENT, asJudged), null, 2)}\n`;
if (digest(judgedText) !== judgedImages)
  throw new Error(
    `the delivered images are ${digest(judgedText)}, the judged ones ${judgedImages}`,
  );
writeFileSync(IMAGES, text);
const delivered = inputOf(request, "website-bot.delivered-images");
delivered.path = IMAGES;
delivered.revision = digest(text);
const content = inputOf(request, "seo-bot.structured-content-package");
content.revision = `sha256:${sha256File(content.path)}`;
request.outputs = withImageOutputs(
  request.outputs as Parameters<typeof withImageOutputs>[0],
  images,
  root,
) as Request["outputs"];
request.output_root = `build/c16/${CLIENT}.champion`;
writeFileSync(
  REQUEST,
  requestText(
    "# The judged Campaign 16 design on committed files, written by scripts/c16/champion-request.ts. Do not edit.\n",
    refreshRequest(root, request),
  ),
);
process.stdout.write(`${relative(root, REQUEST)}: ${images.length} pictures\n`);
