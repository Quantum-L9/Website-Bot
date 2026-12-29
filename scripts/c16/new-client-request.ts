// L9_META: layer=script, role=c16_new_client_request, status=active, version=1.0.0
//
// Campaign 16: the first compile request of a client that has none. It is the showcase's request
// with this client's inputs: the same templates, compilation profile and shell, its own routes, the
// typefaces its presentation names and the logo its DomainSpec supplies. Each pinned input beside
// the request is written by the generator that owns it; nothing here writes site code.
//
//   npx tsx scripts/c16/new-client-request.ts --spec inputs/<name>/domain_spec.normalized.yaml \
//     --content fixtures/c16/<client>.structured-content.json [--dir semantic/c16]
//
// Every picture the DomainSpec provides and the presentation places is delivered with its renditions,
// placed by the stage a build uses. --dir holds one client's inputs and request.
//
// The plain first presentation is semantic/c16/presentation/<client>.v0.presentation.yaml. All of
// it stands under semantic/c16/, which is not where a build looks for a client's request
// (src/realization/compileRequestSelection.ts), so a qualification input is never built by accident.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { parse } from "yaml";
import type { BuildContext, DomainSpec } from "../../src/pipeline/BuildContext.js";
import { deliveredImages, deliveredImagesDocument } from "../../src/realization/deliveredImages.js";
import {
  withDownloadOutputs,
  withImageOutputs,
  withTypefaceOutputs,
} from "../../src/realization/runCompileRequest.js";
import { sha256File } from "../../src/services/hashing.js";
import { presentationTypefaces } from "../../src/stages/DesignIntelligenceStage.js";
import {
  ImageAssetPlanningStage,
  imagePlanningFor,
} from "../../src/stages/ImageAssetPlanningStage.js";
import { type Request, refreshRequest, requestText } from "../c11/recompile.js";

const DONOR = "semantic/sce-gdr-02/l9-showcase.v1.compile-request.yaml";
const DONOR_CLIENT = "l9-showcase";

const run = (script: string, ...args: string[]) =>
  execFileSync("npx", ["tsx", `scripts/${script}`, ...args], {
    stdio: ["ignore", "ignore", "inherit"],
  });

const { values } = parseArgs({
  options: {
    spec: { type: "string" },
    content: { type: "string" },
    dir: { type: "string", default: "semantic/c16" },
    "verify-form": { type: "boolean" },
  },
});
const { spec, content, dir: DIR } = values;
if (!spec || !content) throw new Error("--spec and --content are required");
const domain = parse(readFileSync(spec, "utf8")) as DomainSpec;
const client = domain.client_id;
const envelope = `${DIR}/${client}.semantic-spec.yaml`;
const presentation = `${DIR}/presentation/${client}.v0.presentation.yaml`;
const own = (name: string) => `${DIR}/${client}.${name}.json`;

run("generate-semantic-spec.ts", "--spec", spec, "--out", envelope);
// --verify-form: a package a person reviews carries the provider's form, once the provider answers.
const form = values["verify-form"] ? ["--verify-form"] : [];
run("generate-lead-capture.ts", "--spec", envelope, "--out", own("lead-capture"), ...form);
run("generate-shell-policy.ts", "--spec", envelope, "--out", own("shell-policy"), ...form);
run(
  "generate-structured-data.ts",
  "--spec",
  envelope,
  "--content",
  content,
  "--out",
  own("structured-data"),
);
writeFileSync(
  own("redirects"),
  `${JSON.stringify({ schema: "website-bot.redirects/v1", client_id: client, approval: null, redirects: [], retired: [], vercel_redirects: [] }, null, 2)}\n`,
);

const imagesPath = own("delivered-images");
const writeImages = (images: ReturnType<typeof deliveredImages>) =>
  writeFileSync(
    imagesPath,
    `${JSON.stringify(deliveredImagesDocument(client, images), null, 2)}\n`,
  );
writeImages([]);
if (!existsSync(presentation)) throw new Error(`${presentation} does not exist`);
run("generate-presentation-envelope.ts", "--spec", presentation);

// The donor's text, renamed: every reference then names this client.
const request = parse(
  readFileSync(DONOR, "utf8")
    .replaceAll(`${DONOR_CLIENT}.v1`, `${client}.v0`)
    .replaceAll(DONOR_CLIENT, client),
) as Request;
const revisionOf = (path: string) =>
  (parse(readFileSync(path, "utf8")) as { revision: string }).revision;
request.semantic_spec.path = envelope;
request.semantic_spec.revision = revisionOf(envelope);
for (const input of request.semantic_inputs) {
  const kind = input.ref.slice(0, input.ref.indexOf("/"));
  if (kind === "seo-bot.structured-content-package") {
    input.path = content;
    input.revision = `sha256:${sha256File(content)}`;
  } else if (kind === "website-bot.presentation-spec") {
    input.ref = `${kind}/${client}.v0`;
    input.path = presentation.replace(".presentation.yaml", ".semantic-spec.yaml");
    input.revision = revisionOf(input.path);
  } else {
    input.path = own(kind.slice("website-bot.".length));
    input.revision = `sha256:${sha256File(input.path)}`;
  }
}
const page = (route: string) =>
  route === "/" ? "src/pages/index.astro" : `src/pages${route}/index.astro`;
const isPage = (output: { template?: { path: string } }) =>
  output.template?.path.endsWith("/pages/page.astro.template") ?? false;
const first = request.outputs.findIndex(isPage);
const donorPage = request.outputs[first];
if (!donorPage) throw new Error(`${DONOR} compiles no page`);
const pages = domain.routes.map(({ slug }) => ({
  ...donorPage,
  id: page(slug),
  path: page(slug),
  values: {
    route_path: { $literal: slug },
    import_prefix: { $literal: "../".repeat(page(slug).split("/").length - 2) },
  },
}));
request.outputs = request.outputs.filter((output) => !isPage(output));
request.outputs.splice(first, 0, ...pages);
const root = process.cwd();
const authored = parse(readFileSync(presentation, "utf8")) as Record<string, unknown>;
type Outputs = Parameters<typeof withImageOutputs>[0];
request.outputs = withTypefaceOutputs(
  request.outputs as Outputs,
  presentationTypefaces(authored),
  root,
) as Request["outputs"];
request.output_root = `build/c16/${client}`;
const requestPath = `${DIR}/${client}.compile-request.yaml`;
writeFileSync(requestPath, requestText("", request));

// The client's pictures, placed by the same stage a build uses. All of them are supplied.
const written = async () => undefined;
const work = `build/new-client-request/${client}`;
const ctx = {
  buildId: "new-client-request",
  clientId: client,
  domainSpec: domain,
  buildIntent: "COPY",
  dryRun: false,
  startedAt: new Date(0),
  evidenceStore: { rootDir: work, writeImagePlan: written, writeImageAssets: written },
} as unknown as BuildContext;
await new ImageAssetPlanningStage(imagePlanningFor({ requestPath })).run(ctx);
const supplied = new Map(
  (domain.assets?.providedImages ?? []).map(({ path }) => [sha256File(path), path]),
);
const kept = `${DIR}/images/${client}`;
rmSync(kept, { recursive: true, force: true });
mkdirSync(kept, { recursive: true });
const images = deliveredImages(ctx.resolvedImages?.values() ?? []).map((image) => {
  const own = supplied.get(image.sha256);
  if (!own) throw new Error(`${image.placement}: not a picture the client supplied`);
  return {
    ...image,
    absolutePath: join(root, own),
    variants: image.variants?.map((variant) => {
      const file = `${kept}/${basename(variant.src)}`;
      copyFileSync(variant.absolutePath, file);
      return { ...variant, absolutePath: join(root, file) };
    }),
  };
});
writeImages(images);
for (const input of request.semantic_inputs)
  if (input.path === imagesPath) input.revision = `sha256:${sha256File(imagesPath)}`;
request.outputs = withDownloadOutputs(
  withImageOutputs(request.outputs as Outputs, images, root),
  domain.assets?.downloads ?? [],
  root,
) as Request["outputs"];
const header = `# Written by scripts/c16/new-client-request.ts. Do not edit.\n`;
writeFileSync(requestPath, requestText(header, refreshRequest(root, request)));
process.stdout.write(`${requestPath}: ${pages.length} routes, ${images.length} pictures\n`);
