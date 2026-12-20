// L9_META: layer=validation, role=motion_qualification_probe, status=active, version=1.0.0
//
// Campaign 14 PR 5: the motion qualification mode. Every other visual harness renders with
// reducedMotion "reduce", which is right for stable screenshots and cannot show that motion works.
// This probe renders each route twice in Chromium, with no reduced-motion preference and with one,
// and scrolls every scene section through five positions (0, 25, 50, 75 and 100 per cent of its
// pass through the viewport). It records each scene's motion and judges it:
//   - parallax planes move, and move in depth order (far more than mid, mid more than near);
//   - reveal targets are never fully transparent, and arrive fully opaque;
//   - a kinetic heading arrives unclipped;
//   - motion shifts no layout: every section box is where the reduced-motion render puts it;
//   - motion covers no call to action at any position where one is in the viewport;
//   - with reduced motion nothing animates.
// It never edits the site. It holds no client value: scenes are found by the shell's classes.
import { discoverRoutes, serveDirectory } from "./site-quality/extract-page.js";

export const MOTION_PROBE_SCHEMA = "website-bot.motion-probe/v1" as const;
export const MOTION_POSITIONS = [0, 0.25, 0.5, 0.75, 1] as const;
/** Smallest plane travel, in CSS pixels, that counts as motion. */
export const MIN_TRAVEL_PX = 1;

export interface MotionViewport {
  name: string;
  width: number;
  height: number;
}

export const DEFAULT_MOTION_VIEWPORTS: readonly MotionViewport[] = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
];

/** The checks a motion finding belongs to; the learning loop keys its mutations to them. */
export const MOTION_CHECK_IDS = [
  "motion-static-plane",
  "motion-depth-order",
  "motion-hidden-content",
  "motion-incomplete",
  "motion-covers-cta",
  "motion-layout-shift",
  "motion-under-reduced-motion",
] as const;
export type MotionCheckId = (typeof MOTION_CHECK_IDS)[number];

export interface MotionFinding {
  check: MotionCheckId;
  route: string;
  viewport: string;
  /** The scene section, by document order; absent for page-level findings. */
  section_index?: number;
  capability?: string;
  message: string;
}

export interface SceneMotion {
  capability: string;
  section_index: number;
  /** Parallax planes: vertical offset (px) at each position, keyed by depth. */
  planes: { depth: string; offsets: number[] }[];
  /** Reveal targets: the lowest opacity seen at each position. */
  reveal_opacity: number[];
  /** Kinetic heading: whether it was unclipped at each position. */
  heading_unclipped: boolean[];
  /** Calls to action covered by something else at a position where they were in view. */
  covered_ctas: string[];
}

export interface RouteMotion {
  route: string;
  viewport: MotionViewport;
  scenes: SceneMotion[];
  /** Sections whose box moved between the reduced-motion and the motion render (px). */
  layout_shift_px: number;
  /** Elements still animating in the reduced-motion render. */
  reduced_motion_animations: number;
  findings: MotionFinding[];
}

export interface MotionProbeReport {
  schema: typeof MOTION_PROBE_SCHEMA;
  status: "PASS" | "FAIL" | "NO_SCENES" | "ERROR";
  routes: RouteMotion[];
  findings: MotionFinding[];
  errors: string[];
}

/** Runs in the page. Returns the scene sections and the boxes of every section, in document order. */
const SCENES_SOURCE = `(() => {
  const sections = Array.from(document.querySelectorAll("main section, main > .section, section.section"));
  const unique = Array.from(new Set(sections));
  return {
    boxes: unique.map((s) => { const r = s.getBoundingClientRect(); return [Math.round(r.top + window.scrollY), Math.round(r.height)]; }),
    scenes: unique.map((s, index) => {
      const capability = Array.from(s.classList).find((c) => c.startsWith("capability-"));
      if (!capability) return null;
      const r = s.getBoundingClientRect();
      return { index, capability: capability.slice("capability-".length), top: r.top + window.scrollY, height: r.height };
    }).filter(Boolean),
  };
})()`;

/** Runs in the page for one scene section at one scroll position. */
const SAMPLE_SOURCE = `((index) => {
  const sections = Array.from(new Set(document.querySelectorAll("main section, main > .section, section.section")));
  const section = sections[index];
  const translateY = (el) => new DOMMatrixReadOnly(getComputedStyle(el).transform === "none" ? undefined : getComputedStyle(el).transform).m42;
  const planes = Array.from(section.querySelectorAll(".scene-layer")).map((el) => ({
    depth: (Array.from(el.classList).find((c) => c.startsWith("depth-")) || "depth-?").slice(6),
    offset: translateY(el),
  }));
  const opacity = (el) => { let o = 1; for (let n = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o; };
  const targets = Array.from(section.querySelectorAll(".content-unit, .picture, .faq"));
  const reveal = targets.length ? Math.min(...targets.map(opacity)) : 1;
  const heading = section.querySelector(".content-unit > .heading");
  const clip = heading ? getComputedStyle(heading).clipPath : "none";
  const unclipped = clip === "none" || (/^inset\\(/.test(clip) && clip.slice(6, -1).trim().split(/\\s+/).every((v) => parseFloat(v) === 0));
  const covered = [];
  for (const cta of Array.from(document.querySelectorAll("[data-cta]"))) {
    const b = cta.getBoundingClientRect();
    if (b.width < 1 || b.height < 1 || b.bottom <= 0 || b.top >= innerHeight) continue;
    const x = Math.min(Math.max(b.left + b.width / 2, 0), innerWidth - 1);
    const y = Math.min(Math.max(b.top + b.height / 2, 0), innerHeight - 1);
    const hit = document.elementFromPoint(x, y);
    // Only what motion adds can count: a decorative plane, or a scene section that is not the
    // call to action's own. A sticky navigation over scrolled content is not motion's doing.
    const scene = hit && hit.closest(".scene");
    const byMotion = hit && (hit.closest(".scene-layers") || (scene && !scene.contains(cta)));
    if (byMotion && hit !== cta && !cta.contains(hit) && !hit.contains(cta)) covered.push((cta.textContent || "").trim().slice(0, 40));
  }
  return { planes, reveal, unclipped, covered };
})`;

const RUNNING_SOURCE = `document.getAnimations().filter((a) => a.playState === "running" || (a.effect && a.effect.getComputedTiming && a.effect.getComputedTiming().progress !== null && a.timeline && a.timeline.constructor.name !== "DocumentTimeline")).length`;

interface Sample {
  planes: { depth: string; offset: number }[];
  reveal: number;
  unclipped: boolean;
  covered: string[];
}

const DEPTH_ORDER = ["far", "mid", "near"];

/** Judges one scene's samples against its capability's contract. */
export function judgeScene(
  scene: SceneMotion,
  where: { route: string; viewport: string },
): MotionFinding[] {
  const findings: MotionFinding[] = [];
  const add = (check: MotionCheckId, detail: string) =>
    findings.push({
      check,
      route: where.route,
      viewport: where.viewport,
      section_index: scene.section_index,
      capability: scene.capability,
      message: `${where.route} ${where.viewport} section ${scene.section_index} ${scene.capability}: ${detail}`,
    });
  if (scene.capability === "layered-parallax") {
    const travel = scene.planes.map((plane) => ({
      depth: plane.depth,
      travel: Math.max(...plane.offsets) - Math.min(...plane.offsets),
    }));
    for (const plane of travel)
      if (plane.travel < MIN_TRAVEL_PX)
        add(
          "motion-static-plane",
          `${plane.depth} plane does not move (${plane.travel.toFixed(2)}px)`,
        );
    const ordered = [...travel].sort(
      (a, b) => DEPTH_ORDER.indexOf(a.depth) - DEPTH_ORDER.indexOf(b.depth),
    );
    for (let i = 1; i < ordered.length; i++) {
      const nearer = ordered[i];
      const farther = ordered[i - 1];
      if (nearer && farther && nearer.travel >= farther.travel)
        add("motion-depth-order", `${nearer.depth} plane moves as much as ${farther.depth}`);
    }
  }
  if (scene.capability === "scroll-reveal") {
    if (Math.min(...scene.reveal_opacity) <= 0)
      add("motion-hidden-content", "a revealed element was invisible");
    if ((scene.reveal_opacity.at(-1) ?? 0) < 0.99)
      add("motion-incomplete", "reveal did not arrive opaque");
  }
  if (scene.capability === "kinetic-heading" && !scene.heading_unclipped.at(-1))
    add("motion-incomplete", "heading still clipped at the end of its pass");
  for (const cta of scene.covered_ctas) add("motion-covers-cta", `call to action "${cta}" covered`);
  return findings;
}

type PageLike = {
  goto(url: string, options: { waitUntil: "load"; timeout: number }): Promise<unknown>;
  evaluate<T>(source: string | ((arg: number) => T), arg?: unknown): Promise<T>;
  waitForTimeout(ms: number): Promise<void>;
};

async function scrollTo(page: PageLike, y: number): Promise<void> {
  await page.evaluate(`window.scrollTo(0, ${Math.max(0, Math.round(y))})`);
  // Scroll-driven animations update on the next frames.
  await page.waitForTimeout(120);
}

async function sampleScene(
  page: PageLike,
  scene: { index: number; capability: string; top: number; height: number },
  viewport: MotionViewport,
): Promise<SceneMotion> {
  const motion: SceneMotion = {
    capability: scene.capability,
    section_index: scene.index,
    planes: [],
    reveal_opacity: [],
    heading_unclipped: [],
    covered_ctas: [],
  };
  const planes = new Map<string, number[]>();
  for (const position of MOTION_POSITIONS) {
    // From the section's top at the viewport's bottom edge to its bottom at the top edge.
    await scrollTo(page, scene.top - viewport.height + position * (viewport.height + scene.height));
    const sample = (await page.evaluate(`${SAMPLE_SOURCE}(${scene.index})`)) as Sample;
    for (const plane of sample.planes)
      planes.set(plane.depth, [...(planes.get(plane.depth) ?? []), plane.offset]);
    motion.reveal_opacity.push(sample.reveal);
    motion.heading_unclipped.push(sample.unclipped);
    for (const cta of sample.covered)
      if (!motion.covered_ctas.includes(cta)) motion.covered_ctas.push(cta);
  }
  motion.planes = [...planes.entries()].map(([depth, offsets]) => ({ depth, offsets }));
  return motion;
}

/** Probes every route of a built site at each viewport. */
export async function probeMotion(invocation: {
  dist: string;
  routes?: string[];
  viewports?: readonly MotionViewport[];
}): Promise<MotionProbeReport> {
  const viewports = invocation.viewports ?? DEFAULT_MOTION_VIEWPORTS;
  const results: RouteMotion[] = [];
  const errors: string[] = [];
  let server: { url: string; close(): Promise<void> } | undefined;
  let browser: { close(): Promise<void> } | undefined;
  try {
    const routes = invocation.routes ?? discoverRoutes(invocation.dist);
    server = await serveDirectory(invocation.dist);
    const origin = new URL(server.url).origin;
    const { chromium } = await import("playwright");
    const launched = await chromium.launch();
    browser = launched;
    for (const viewport of viewports) {
      const contexts = await Promise.all(
        (["no-preference", "reduce"] as const).map(async (reducedMotion) => {
          const context = await launched.newContext({
            viewport: { width: viewport.width, height: viewport.height },
            reducedMotion,
          });
          await context.route("**/*", (route) =>
            new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
          );
          return context;
        }),
      );
      try {
        const [moving, still] = await Promise.all(contexts.map((context) => context.newPage()));
        if (!moving || !still) throw new Error("no page");
        for (const route of routes) {
          const url = `${server.url.replace(/\/+$/, "")}${route}`;
          await moving.goto(url, { waitUntil: "load", timeout: 45_000 });
          await still.goto(url, { waitUntil: "load", timeout: 45_000 });
          const found = (await moving.evaluate(SCENES_SOURCE)) as {
            boxes: [number, number][];
            scenes: { index: number; capability: string; top: number; height: number }[];
          };
          const reference = (await still.evaluate(SCENES_SOURCE)) as { boxes: [number, number][] };
          const shift = found.boxes.reduce((most, [top, height], i) => {
            const [rTop, rHeight] = reference.boxes[i] ?? [top, height];
            return Math.max(most, Math.abs(top - rTop), Math.abs(height - rHeight));
          }, 0);
          const scenes: SceneMotion[] = [];
          for (const scene of found.scenes)
            scenes.push(await sampleScene(moving as unknown as PageLike, scene, viewport));
          await scrollTo(still as unknown as PageLike, 0);
          const stillAnimating = (await still.evaluate(RUNNING_SOURCE)) as number;
          const where = { route, viewport: viewport.name };
          const findings = scenes.flatMap((scene) => judgeScene(scene, where));
          if (shift > 1)
            findings.push({
              check: "motion-layout-shift",
              ...where,
              message: `${route} ${viewport.name}: motion shifts layout by ${shift}px`,
            });
          if (stillAnimating > 0)
            findings.push({
              check: "motion-under-reduced-motion",
              ...where,
              message: `${route} ${viewport.name}: ${stillAnimating} animation(s) under reduced motion`,
            });
          results.push({
            route,
            viewport,
            scenes,
            layout_shift_px: shift,
            reduced_motion_animations: stillAnimating,
            findings,
          });
        }
      } finally {
        await Promise.all(contexts.map((context) => context.close()));
      }
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  } finally {
    await browser?.close().catch(() => undefined);
    await server?.close().catch(() => undefined);
  }
  const findings = results.flatMap((route) => route.findings);
  const sceneCount = results.reduce((n, route) => n + route.scenes.length, 0);
  const status =
    errors.length > 0
      ? "ERROR"
      : findings.length > 0
        ? "FAIL"
        : sceneCount === 0
          ? "NO_SCENES"
          : "PASS";
  return { schema: MOTION_PROBE_SCHEMA, status, routes: results, findings, errors };
}
