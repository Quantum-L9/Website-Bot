// L9_META: layer=realization, role=presentation_fit, status=active, version=1.0.0
//
// What a presentation asks for that this run's accepted content and assets do not hold. The schema
// cannot know them, and the realized shell stops the build on the first one (foldPlan, stepName and
// the brand mark in templates/sce-gdr-02/src/lib/presentation.ts). Told here, the author can correct
// all of them at once and no design is paid for that cannot be built.
import { MARK_ASSET, markSupplied } from "../intelligence/creative-brief.js";
import type { BuildContext } from "../pipeline/BuildContext.js";
import type { MarkGround } from "../services/images/markGround.js";

interface Block {
  kind: string;
  items?: readonly string[];
}
interface ContentSection {
  section_id: string;
  heading?: string;
  blocks: readonly Block[];
}
interface Section {
  content?: string[];
  tone?: string;
  arrangement?: { layout?: string };
  image?: unknown;
  scene?: unknown;
  mark?: unknown;
  block_roles?: { section: string; block: number; role: string }[];
  figure?: { kind?: string; steps?: { section: string; item?: number }[] };
}
interface Route {
  route: string;
  fold?: string[];
  sections?: Section[];
}

function foldErrors(route: Route, lead: ContentSection | undefined, hasEmail: boolean): string[] {
  const at = `${route.route}: fold`;
  return (route.fold ?? []).flatMap((entry) => {
    if (entry === "heading" && !lead?.heading)
      return [`${at} heading: the first section entry must open with a section that has a heading`];
    if (entry === "lede" && !lead?.blocks.some((block) => block.kind === "paragraph"))
      return [`${at} lede: the first section holds no paragraph; leave lede out`];
    if (entry === "channel" && !hasEmail)
      return [`${at} channel: no contact address is supplied; leave channel out`];
    return [];
  });
}

function sectionErrors(
  route: string,
  section: Section,
  content: ReadonlyMap<string, ContentSection>,
): string[] {
  const roles = (section.block_roles ?? []).flatMap(({ section: id, block, role }) => {
    const blocks = content.get(id)?.blocks ?? [];
    const kind = blocks[block]?.kind;
    if (kind === undefined)
      return [`${route}: block_roles names block ${block} of ${id}, which has ${blocks.length}`];
    return kind === "paragraph"
      ? []
      : [`${route}: block_roles gives ${role} to block ${block} of ${id}, a ${kind} block`];
  });
  const steps = (section.figure?.steps ?? []).flatMap(({ section: id, item }) => {
    if (item === undefined) return [];
    const items =
      content.get(id)?.blocks.find((block) => block.kind !== "paragraph" && block.items)?.items ??
      [];
    return item < items.length
      ? []
      : [`${route}: a figure step names item ${item} of ${id}, which has ${items.length}`];
  });
  // A diagram's states are shown under the words their steps name: the same words twice say nothing.
  const named = (section.figure?.steps ?? []).map(({ section: id, item }) => `${id}#${item ?? ""}`);
  const repeated =
    section.figure?.kind === "diagram" && new Set(named).size < named.length
      ? [
          `${route}: a diagram with ${section.content?.join("+")} shows the same words in more than one state; name a different list item in each step, or show no diagram`,
        ]
      : [];
  return [...roles, ...steps, ...repeated];
}

/** The accepted content is shown whole: a design may arrange it, never leave a part of it out. */
function coverageErrors(route: Route, expected: readonly string[]): string[] {
  const placed = new Set((route.sections ?? []).flatMap((section) => section.content ?? []));
  const missing = expected.filter((id) => !placed.has(id));
  return missing.length > 0
    ? [`${route.route}: arrange every content section; missing ${missing.join(", ")}`]
    : [];
}

/** How many entries may follow each other in one arrangement on one ground with nothing to look at. */
const PLAIN_RUN = 2;

/**
 * A page of one arrangement repeated is a document. This refuses the repetition, not a look: any
 * other layout or tone, a picture, a drawing or a scene ends the run.
 */
function repetitionErrors(route: Route): string[] {
  let run: Section[] = [];
  const look = ({ arrangement, tone }: Section) =>
    `layout ${arrangement?.layout} on ${tone ?? "ground"}`;
  return (route.sections ?? []).flatMap((section) => {
    const plain = !section.image && !section.figure && !section.scene;
    if (!plain) run = [];
    else run = run[0] && look(run[0]) === look(section) ? [...run, section] : [section];
    return run.length === PLAIN_RUN + 1
      ? [
          `${route.route}: ${run.map((entry) => entry.content?.join("+")).join(", ")} follow each other as ${look(section)} with nothing to look at; change the layout, the tone, or show a picture or a figure`,
        ]
      : [];
  });
}

/** Everything `spec` asks of this run that the run does not hold; empty when it can be built. */
export function presentationFitErrors(
  ctx: BuildContext,
  spec: Record<string, unknown>,
  markGround: MarkGround = "none",
): string[] {
  const routes = (spec.routes ?? []) as Route[];
  const system = spec.visual_system as
    | { brand_mark?: { asset?: string; ground?: string } }
    | undefined;
  const { asset, ground } = system?.brand_mark ?? {};
  const showsMark =
    asset !== undefined ||
    routes.some(
      (route) => route.fold?.includes("mark") || route.sections?.some((section) => section.mark),
    );
  const mark = !showsMark
    ? []
    : !markSupplied(ctx)
      ? ["no logo is supplied: leave out brand_mark, every mark and the fold entry mark"]
      : [
          ...(asset === MARK_ASSET
            ? []
            : [`visual_system.brand_mark.asset must be ${MARK_ASSET}, the one logo supplied`]),
          // A black ground may also stand in the dark disc of an aperture.
          ...(markGround === "none" ||
          ground === markGround ||
          (markGround === "ink" && ground === "aperture")
            ? []
            : [
                `visual_system.brand_mark.ground must be ${markGround}: the logo's file is drawn on ${markGround === "ink" ? "black" : "white"}`,
              ]),
        ];
  const pages = new Map(
    (ctx.structuredContentPackage?.payload.routes ?? []).map((route) => [
      route.route_id,
      new Map(
        (route.sections as readonly ContentSection[]).map((section) => [
          section.section_id,
          section,
        ]),
      ),
    ]),
  );
  const page = (path: string) =>
    ctx.structuredContentPackage?.payload.routes.find((entry) => entry.route_id === path);
  const hasEmail = Boolean(ctx.domainSpec.seo_contract?.contact_email?.trim());
  return [
    ...mark,
    ...routes.flatMap((route) => {
      const content = pages.get(route.route) ?? new Map<string, ContentSection>();
      const lead = content.get(route.sections?.[0]?.content?.[0] ?? "");
      const questions = page(route.route)?.faqs?.length ? ["faqs"] : [];
      return [
        ...coverageErrors(route, [...content.keys(), ...questions]),
        ...repetitionErrors(route),
        ...foldErrors(route, lead, hasEmail),
        ...(route.sections ?? []).flatMap((section) =>
          sectionErrors(route.route, section, content),
        ),
      ];
    }),
  ];
}
