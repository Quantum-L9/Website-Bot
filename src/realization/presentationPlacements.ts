// L9_META: layer=realization, role=presentation_image_placements, status=active, version=1.0.0
//
// Campaign 11 M4 (R-21, M5-WIT-G09): on the compiler path the presentation spec owns what a site
// shows. Image planning therefore plans a blueprint visual slot only when the request's
// presentation spec places a picture of that role on that route (section.image). This reads the
// placements from the request's pinned presentation input; it holds no client value.
//
// WB-CREATIVE-INTELLIGENCE-01 (W0-G5): when the run authored its own presentation, that is the one
// the run's request carries (runCompileRequest.ts), so it is the one the placements come from.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import type {
  PictureDirection,
  PicturePlace,
  SiteImagery,
} from "../services/images/ArtDirection.js";
import { authoredPresentationOf } from "../stages/DesignIntelligenceStage.js";

const PRESENTATION_REF_PREFIX = "website-bot.presentation-spec/";

interface RequestShape {
  semantic_inputs?: { ref?: string; path?: string }[];
}

interface PresentationShape {
  visual_system?: {
    palette?: { scheme?: string; roles?: Record<string, string> };
    imagery?: { medium?: string; light?: string; grade?: string };
  };
  routes?: {
    route?: string;
    sections?: {
      content?: string[];
      tone?: string;
      arrangement?: { align?: string };
      image?: { role?: string; picture?: string; scenes_picture?: string } & Partial<PicturePlace>;
      scene?: { layers?: { source?: string; role?: string }[] };
    }[];
  }[];
}

interface EnvelopeShape {
  body?: PresentationShape;
}

/** One picture a presentation places: its base placement and the content sections it stands with. */
export interface PlacedPicture {
  /** "<route>:<role>" */
  readonly placement: string;
  readonly role: string;
  /** In declared order; the shell looks a section-qualified picture up by these. */
  readonly sectionIds: readonly string[];
  /** The id of the supplied picture it names, when it names one. */
  readonly chosen?: string;
  /** What the presentation asks of a picture generated for this place; absent, it asks nothing. */
  readonly direction?: PictureDirection;
}

/** The imagery direction of the whole site; undefined for a presentation that declares no palette. */
function siteImagery(presentation: PresentationShape | undefined): SiteImagery | undefined {
  const system = presentation?.visual_system;
  if (!system?.palette?.roles) return undefined;
  return { ...system.imagery, scheme: system.palette.scheme, colours: system.palette.roles };
}

/** The role a strip's second picture is delivered under (image.scenes_picture). */
const SCENES_ROLE = "material";

/** Every picture the presentation shows, in reading order; one entry per section and role. */
export function placedPicturesOf(presentation: PresentationShape | undefined): PlacedPicture[] {
  const pictures: PlacedPicture[] = [];
  const site = siteImagery(presentation);
  for (const route of presentation?.routes ?? [])
    for (const section of route.sections ?? []) {
      // Campaign 14: an image plane of a scene is a placed picture too.
      const roles = new Set([
        section.image?.role,
        ...(section.scene?.layers ?? []).map((layer) =>
          layer.source === "image" ? layer.role : undefined,
        ),
      ]);
      // The shell looks a picture up by content section; the FAQ list ("faqs") is not one.
      const sectionIds = (section.content ?? []).filter((id) => id !== "faqs");
      for (const role of roles)
        if (route.route && role) {
          // An image plane of a scene lies behind everything else, so it is composed as a backdrop.
          const own = section.image?.role === role ? section.image : undefined;
          const inScene = section.scene?.layers?.some(
            (layer) => layer.source === "image" && layer.role === role,
          );
          const { picture: chosen, scenes_picture: _scenes, ...asked } = own ?? {};
          const place = {
            ...asked,
            treatment: own?.treatment ?? "backdrop",
            tone: section.tone,
            align: section.arrangement?.align,
            ...(inScene ? { behind_scene: true } : {}),
          };
          pictures.push({
            placement: `${route.route}:${role}`,
            role,
            sectionIds,
            ...(chosen ? { chosen } : {}),
            ...(site ? { direction: { site, place } } : {}),
          });
        }
      // A strip may name a second supplied picture that a phone cuts its scenes from.
      if (route.route && section.image?.scenes_picture)
        pictures.push({
          placement: `${route.route}:${SCENES_ROLE}`,
          role: SCENES_ROLE,
          sectionIds,
          chosen: section.image.scenes_picture,
        });
    }
  return pictures;
}

/** The pictures of the presentation this run authored; undefined when it authored none. */
export function authoredPictures(ctx: BuildContext): PlacedPicture[] | undefined {
  const authored = authoredPresentationOf(ctx);
  return authored ? placedPicturesOf(authored.spec as PresentationShape) : undefined;
}

/** The pictures the request's committed presentation spec places. */
export function presentationPictures(workspaceRoot: string, requestPath: string): PlacedPicture[] {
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
  return placedPicturesOf(envelope?.body);
}

/** Base placements ("<route>:<role>") the request's presentation spec declares a picture for. */
export function presentationImagePlacements(
  workspaceRoot: string,
  requestPath: string,
): ReadonlySet<string> {
  return new Set(presentationPictures(workspaceRoot, requestPath).map((entry) => entry.placement));
}
