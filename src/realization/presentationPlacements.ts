// L9_META: layer=realization, role=presentation_image_placements, status=active, version=1.0.0
//
// Campaign 11 M4 (R-21, M5-WIT-G09): on the compiler path the presentation spec owns what a site
// shows. Image planning therefore plans a blueprint visual slot only when the request's
// presentation spec places a picture of that role on that route (section.image). This reads the
// placements from the request's pinned presentation input; it holds no client value.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import { BuildError } from "../pipeline/BuildError.js";

const PRESENTATION_REF_PREFIX = "website-bot.presentation-spec/";

interface RequestShape {
  semantic_inputs?: { ref?: string; path?: string }[];
}

interface EnvelopeShape {
  body?: {
    routes?: {
      route?: string;
      sections?: {
        image?: { role?: string };
        scene?: { layers?: { source?: string; role?: string }[] };
      }[];
    }[];
  };
}

/** Base placements ("<route>:<role>") the request's presentation spec declares a picture for. */
export function presentationImagePlacements(
  workspaceRoot: string,
  requestPath: string,
): ReadonlySet<string> {
  const request = parse(readFileSync(resolve(workspaceRoot, requestPath), "utf-8")) as RequestShape;
  const input = request?.semantic_inputs?.find((entry) =>
    entry.ref?.startsWith(PRESENTATION_REF_PREFIX),
  );
  if (!input?.path)
    throw new BuildError(
      "COMPILER_REALIZATION_FAILED",
      `compile request ${requestPath} pins no presentation spec input`,
    );
  const envelope = parse(
    readFileSync(resolve(workspaceRoot, input.path), "utf-8"),
  ) as EnvelopeShape;
  const placements = new Set<string>();
  for (const route of envelope?.body?.routes ?? [])
    for (const section of route.sections ?? []) {
      if (route.route && section.image?.role)
        placements.add(`${route.route}:${section.image.role}`);
      // Campaign 14: an image plane of a scene is a placed picture too.
      for (const layer of section.scene?.layers ?? [])
        if (route.route && layer.source === "image" && layer.role)
          placements.add(`${route.route}:${layer.role}`);
    }
  return placements;
}
