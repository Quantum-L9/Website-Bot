// L9_META: layer=realization, role=run_compile_request, status=active, version=1.0.0
//
// Campaign 11 L6 6c (D-23 Q3): each run compiles a request built from that run's own evidence,
// never a committed request. The committed request is the realization's template: it fixes the
// compilation profile, the Website-Bot templates, the outputs and their bindings, and the
// presentation input. The inputs a run owns are re-pinned from the run:
//
//   semantic_spec                              the run's DomainSpec, enveloped
//                                              (scripts/generate-semantic-spec.ts)
//   seo-bot.structured-content-package/<id>    ctx.structuredContentPackage, the content the
//                                              run accepted from SEO-Bot
//   website-bot.delivered-images/<id>          the run's approved images (deliveredImages)
//   public/images/* opaque-asset outputs       one per delivered image, pinned to its bytes
//   website-bot.lead-capture/<id>              the form action and primary action this run
//                                              verified (leadCaptureDocument)
//   website-bot.shell-policy/<id>              the Content-Security-Policy from this run's
//                                              verified configuration (shellPolicyDocument)
//   website-bot.structured-data/<id>           the JSON-LD this run's schema stage produced,
//                                              placed site-wide or on its route
//                                              (structuredDataDocument)
//   website-bot.redirects/<id>                 the operator's committed redirect map, unchanged,
//                                              after it was checked against this run's routes
//                                              (assertRedirects)
//   website-bot.presentation-spec/<id>         only when this run authored
//                                              and admitted a presentation spec
//                                              (Campaign 14): that spec's envelope, under its own
//                                              ref; otherwise the committed presentation stays
//
// Every file is written under a stable, workspace-relative directory and pinned by sha256, so a
// resumed run rebuilds the same request bytes (I04). A missing run input is a typed failure,
// never a fallback to the committed file (I05).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { parse } from "yaml";
import { findCatalogFont } from "../../astro_template/src/styles/fontCatalog.js";
import { generateSemanticSpecEnvelope } from "../../scripts/generate-semantic-spec.js";
import { variableFontFile } from "../intelligence/creative-brief.js";
import type { BuildContext, DownloadSpec } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { sha256Bytes } from "../services/hashing.js";
import {
  authoredPresentationOf,
  presentationCompileInput,
  presentationTypefaces,
} from "../stages/DesignIntelligenceStage.js";
import {
  DELIVERED_IMAGES_REF_PREFIX,
  type DeliveredImage,
  deliveredFiles,
  deliveredImages,
  deliveredImagesDocument,
} from "./deliveredImages.js";

import { withFormStyleOutput } from "./formStyle.js";
import {
  LEAD_CAPTURE_REF_PREFIX,
  type LeadCaptureDocument,
  leadCaptureDocument,
} from "./leadCapture.js";
import { assertRedirects, pinnedRedirects } from "./redirects.js";
import { SHELL_POLICY_REF_PREFIX, shellPolicyDocument } from "./shellPolicyInput.js";
import { STRUCTURED_DATA_REF_PREFIX, structuredDataDocument } from "./structuredDataInput.js";

const PRESENTATION_REF_PREFIX = "website-bot.presentation-spec/";

/**
 * Keys a compile request never declares. A parsed YAML or JSON document can carry them as own
 * data properties; copied onto a live object with [[Set]] they reach its prototype
 * (code-scanning Website-Bot #398), so the request schema refuses them, typed.
 */
const PROTOTYPE_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/** Fails, typed, if any object anywhere in `value` declares a prototype key. */
export function assertNoPrototypeKeys(value: unknown, at = "the compile request"): void {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) assertNoPrototypeKeys(item, `${at}[${index}]`);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, item] of Object.entries(value)) {
    if (PROTOTYPE_KEYS.has(key)) fail(`${at} declares the reserved key "${key}"`);
    assertNoPrototypeKeys(item, `${at}.${key}`);
  }
}

/** Every string equal to `from`, anywhere in `value`, replaced by `to`. */
function replaceRef(value: unknown, from: string, to: string): unknown {
  if (value === from) return to;
  if (Array.isArray(value)) return value.map((item) => replaceRef(item, from, to));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => {
        if (PROTOTYPE_KEYS.has(key)) fail(`the compile request declares the reserved key "${key}"`);
        return [key, replaceRef(item, from, to)];
      }),
    );
  return value;
}

export const CONTENT_PACKAGE_REF_PREFIX = "seo-bot.structured-content-package/";
const IMAGES_OUTPUT_DIR = "public/images/";
const DOWNLOADS_OUTPUT_DIR = "public/downloads/";
const OPAQUE_ASSET = "l9.binding/opaque-asset@1";
const FONTS_OUTPUT_DIR = "public/fonts/";
/** Where the factory vendors its open-licensed faces (astro_template/src/styles/fontCatalog.ts). */
const VENDORED_PUBLIC_DIR = "astro_template/public";

interface Pin {
  path?: string;
  digest?: string;
  [key: string]: unknown;
}

export interface RunRequestTemplate {
  schema: string;
  semantic_spec: Pin & { ref: string };
  semantic_inputs?: Array<Pin & { ref: string }>;
  outputs: Array<
    { id: string; path: string; binding_chain?: string[]; asset?: Pin } & Record<string, unknown>
  >;
  [key: string]: unknown;
}

export interface RunRequest {
  request: RunRequestTemplate;
  /** Workspace-relative directory holding the run's inputs. */
  inputsDir: string;
  images: DeliveredImage[];
  /** Whether the template binds delivered images (otherwise none are shipped). */
  deliversImages: boolean;
}

const fail = (message: string): never => {
  throw new BuildError("COMPILER_REALIZATION_FAILED", message);
};

const digestOf = (bytes: Buffer | string) =>
  `sha256:${sha256Bytes(typeof bytes === "string" ? Buffer.from(bytes) : bytes)}`;

function workspaceRelative(workspaceRoot: string, path: string, what: string): string {
  const rel = relative(workspaceRoot, resolve(workspaceRoot, path));
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel))
    fail(`${what} (${path}) is outside the compiler workspace ${workspaceRoot}`);
  return rel.replaceAll("\\", "/");
}

/**
 * The font files an authored presentation needs, each with its licence, as pinned asset outputs.
 * The shell loads a family from one variable file; a family without one would silently fall back
 * to a system face, so it is refused.
 */
function typefaceOutputs(
  families: readonly string[],
  workspaceRoot: string,
): RunRequestTemplate["outputs"] {
  const files = families.flatMap((family) => {
    const font = findCatalogFont(family);
    const file = variableFontFile(family);
    if (!font?.faces.some((face) => face.file === file))
      return fail(`the authored presentation sets ${family}, which the factory does not self-host`);
    return [file, font.license];
  });
  return [...new Set(files)].map((file) => {
    const path = `${FONTS_OUTPUT_DIR}${file.slice("/fonts/".length)}`;
    const assetPath = `${VENDORED_PUBLIC_DIR}${file}`;
    return {
      id: path,
      path,
      binding_chain: [OPAQUE_ASSET],
      target_ir_contract: "l9.target-ir/opaque-asset@1",
      asset: { path: assetPath, digest: digestOf(readFileSync(resolve(workspaceRoot, assetPath))) },
    };
  });
}

const isAssetUnder =
  (dir: string) =>
  (output: RunRequestTemplate["outputs"][number]): boolean =>
    output.path.startsWith(dir) && Boolean(output.binding_chain?.includes(OPAQUE_ASSET));

/** `outputs` shipping the typefaces a presentation sets, and no other. */
export function withTypefaceOutputs(
  outputs: RunRequestTemplate["outputs"],
  families: readonly string[],
  workspaceRoot: string,
): RunRequestTemplate["outputs"] {
  const isFont = isAssetUnder(FONTS_OUTPUT_DIR);
  return [
    ...outputs.filter((output) => !isFont(output)),
    ...typefaceOutputs(families, workspaceRoot),
  ];
}

/**
 * `outputs` shipping these images and no other: each original and its srcset renditions
 * (Campaign 15 L3), pinned to the bytes that were recorded for it.
 */
export function withImageOutputs(
  outputs: RunRequestTemplate["outputs"],
  images: DeliveredImage[],
  workspaceRoot: string,
): RunRequestTemplate["outputs"] {
  const isImage = isAssetUnder(IMAGES_OUTPUT_DIR);
  return [
    ...outputs.filter((output) => !isImage(output)),
    ...deliveredFiles(images).map((image) => {
      const path = `${IMAGES_OUTPUT_DIR}${image.src.slice("/images/".length)}`;
      const assetPath = workspaceRelative(
        workspaceRoot,
        image.absolutePath,
        `image ${image.placement}`,
      );
      const digest = digestOf(readFileSync(resolve(workspaceRoot, assetPath)));
      if (digest !== `sha256:${image.sha256.replace(/^sha256:/, "")}`)
        fail(
          `image ${image.placement}: ${assetPath} is ${digest}, but the run recorded ${image.sha256}`,
        );
      return {
        id: path,
        path,
        binding_chain: [OPAQUE_ASSET],
        target_ir_contract: "l9.target-ir/opaque-asset@1",
        asset: { path: assetPath, digest },
      };
    }),
  ];
}

/** `outputs` shipping these downloads and no other, each file exactly as the client supplied it. */
export function withDownloadOutputs(
  outputs: RunRequestTemplate["outputs"],
  downloads: readonly DownloadSpec[],
  workspaceRoot: string,
): RunRequestTemplate["outputs"] {
  const isDownload = isAssetUnder(DOWNLOADS_OUTPUT_DIR);
  return [
    ...outputs.filter((output) => !isDownload(output)),
    ...downloads.map((download) => {
      const assetPath = workspaceRelative(workspaceRoot, download.path, `download ${download.id}`);
      const path = `${DOWNLOADS_OUTPUT_DIR}${basename(assetPath)}`;
      const digest = digestOf(readFileSync(resolve(workspaceRoot, assetPath)));
      return {
        id: path,
        path,
        binding_chain: [OPAQUE_ASSET],
        target_ir_contract: "l9.target-ir/opaque-asset@1",
        asset: { path: assetPath, digest },
      };
    }),
  ];
}

/**
 * The run's compile request. `template` is the committed request after its own pins were
 * verified; it is not modified.
 */
export function buildRunRequest(
  template: RunRequestTemplate,
  ctx: BuildContext,
  options: { workspaceRoot: string; specPath: string | undefined },
): RunRequest {
  const { workspaceRoot } = options;
  const inputsRel = workspaceRelative(
    workspaceRoot,
    join("build", "realization-inputs", ctx.clientId, ctx.buildId),
    "the run's realization inputs",
  );
  const inputsAbs = resolve(workspaceRoot, inputsRel);
  mkdirSync(inputsAbs, { recursive: true });
  const write = (name: string, text: string): Pin => {
    writeFileSync(join(inputsAbs, name), text, "utf-8");
    return { path: `${inputsRel}/${name}`, digest: digestOf(text) };
  };
  assertNoPrototypeKeys(template);
  let request = structuredClone(template);

  // The DomainSpec envelope of the spec this run loaded.
  if (!options.specPath)
    fail("compiler realization needs the run's DomainSpec path to envelope its semantic spec");
  const envelope = generateSemanticSpecEnvelope(options.specPath as string);
  const envelopeId = (parse(envelope) as { id?: string; revision?: string }).id;
  if (envelopeId !== template.semantic_spec.ref)
    fail(
      `the run's DomainSpec envelopes as ${String(envelopeId)}, but the request realizes ${template.semantic_spec.ref}`,
    );
  request.semantic_spec = {
    ...template.semantic_spec,
    ...write("domain-spec.semantic-spec.yaml", envelope),
    revision: (parse(envelope) as { revision: string }).revision,
  };

  // The operator's redirect map is a decision, not run evidence: it ships as committed or not at all.
  const redirects = pinnedRedirects(template, workspaceRoot);
  if (redirects) assertRedirects(redirects, ctx);

  // Content and delivered images from this run's evidence.
  const images = deliveredImages(ctx.resolvedImages?.values() ?? []);
  let deliversImages = false;
  let capture: LeadCaptureDocument | undefined;
  request.semantic_inputs = (template.semantic_inputs ?? []).map((input) => {
    if (input.ref.startsWith(CONTENT_PACKAGE_REF_PREFIX)) {
      const contentPackage = ctx.structuredContentPackage;
      if (!contentPackage)
        fail(`${input.ref}: this run accepted no SEO-Bot structured content package`);
      if (contentPackage?.client_id !== ctx.clientId)
        fail(`${input.ref}: the run's content package is for ${String(contentPackage?.client_id)}`);
      const pin = write("structured-content-package.json", `${JSON.stringify(contentPackage)}\n`);
      return { ...input, ...pin, revision: pin.digest };
    }
    if (input.ref.startsWith(DELIVERED_IMAGES_REF_PREFIX)) {
      deliversImages = true;
      const document = deliveredImagesDocument(ctx.clientId, images);
      const pin = write("delivered-images.json", `${JSON.stringify(document, null, 2)}\n`);
      return { ...input, ...pin, revision: pin.digest };
    }
    if (input.ref.startsWith(LEAD_CAPTURE_REF_PREFIX)) {
      // R-02: only what this run verified. A committed document is never carried into a run.
      const document = leadCaptureDocument(ctx);
      capture = document;
      const pin = write("lead-capture.json", `${JSON.stringify(document, null, 2)}\n`);
      return { ...input, ...pin, revision: pin.digest };
    }
    if (input.ref.startsWith(SHELL_POLICY_REF_PREFIX)) {
      // R-03: the policy from this run's verified configuration, never the committed document.
      const document = shellPolicyDocument(ctx);
      const pin = write("shell-policy.json", `${JSON.stringify(document, null, 2)}\n`);
      return { ...input, ...pin, revision: pin.digest };
    }
    if (input.ref.startsWith(STRUCTURED_DATA_REF_PREFIX)) {
      // R-05: the JSON-LD this run generated, never the committed document.
      const document = structuredDataDocument(ctx);
      const pin = write("structured-data.json", `${JSON.stringify(document, null, 2)}\n`);
      return { ...input, ...pin, revision: pin.digest };
    }
    return input;
  });

  if (deliversImages) request.outputs = withImageOutputs(template.outputs, images, workspaceRoot);
  request.outputs = withDownloadOutputs(
    request.outputs,
    ctx.domainSpec.assets?.downloads ?? [],
    workspaceRoot,
  );
  request.outputs = withFormStyleOutput(request.outputs, capture, (path) =>
    digestOf(readFileSync(resolve(workspaceRoot, path))),
  );
  // Campaign 14: a presentation this run authored and admitted replaces the committed one, under
  // its own ref, and every binding that read the committed ref reads the authored one.
  const authored = authoredPresentationOf(ctx);
  if (authored) {
    const previous = (request.semantic_inputs ?? []).filter((input) =>
      input.ref.startsWith(PRESENTATION_REF_PREFIX),
    );
    if (previous.length !== 1)
      fail("the compile request must pin exactly one presentation input to replace");
    const pin = write("presentation.semantic-spec.yaml", authored.envelope);
    if (pin.digest !== `sha256:${authored.envelopeSha256}`)
      fail("the authored presentation envelope changed after authoring");
    const input = presentationCompileInput(authored, String(pin.path));
    const swapped = replaceRef(request, previous[0]?.ref ?? "", input.ref) as RunRequestTemplate;
    swapped.semantic_inputs = (swapped.semantic_inputs ?? []).map((entry) =>
      entry.ref === input.ref ? { ...entry, ...input } : entry,
    );
    // `swapped` is a fresh copy of every key of `request` and replaces it. No [[Set]] copy, so no
    // key of the parsed template can reach an object's prototype.
    request = swapped;
    // The typefaces it sets ship with it, and only those: the committed request pins the faces of
    // the presentation it was written for.
    request.outputs = withTypefaceOutputs(
      request.outputs,
      presentationTypefaces(authored.spec),
      workspaceRoot,
    );
  }
  return { request, inputsDir: inputsRel, images, deliversImages };
}
