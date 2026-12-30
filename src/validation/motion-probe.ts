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
//   - with reduced motion nothing animates;
//   - where an engine lacks CSS scroll timelines the static fallback renders, pixel for pixel the
//     same page as with reduced motion (the engine's support query is forced false for that render);
//   - scrolling through the scenes stays inside a long-animation-frame budget.
// It never edits the site. It holds no client value: scenes are found by the shell's classes.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { routeFileName } from "./route-file-name.js";
import { discoverRoutes, serveDirectory } from "./site-quality/extract-page.js";

export const MOTION_PROBE_SCHEMA = "website-bot.motion-probe/v1" as const;
export const MOTION_POSITIONS = [0, 0.25, 0.5, 0.75, 1] as const;
/** Smallest plane travel, in CSS pixels, that counts as motion. */
export const MIN_TRAVEL_PX = 1;
/**
 * Long-animation-frame budget while the probe scrolls a route's scenes. Motion here is CSS only, so
 * a frame that blocks on script is a defect: no frame may block for more than MAX_BLOCKING_MS, and
 * at most MAX_BLOCKING_FRAMES frames may block at all. A long frame that does not block (a slow
 * machine's style and paint) is recorded but not judged.
 */
export const MAX_BLOCKING_MS = 50;
export const MAX_BLOCKING_FRAMES = 2;
/** The support query every gated motion rule sits in, and what the fallback render replaces it with. */
export const SCROLL_TIMELINE_SUPPORT = /@supports\s*\(\s*animation-timeline\s*:\s*view\(\)\s*\)/g;
const UNSUPPORTED_QUERY = "@supports (animation-timeline:l9-unsupported-timeline)";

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
  "motion-fallback-differs",
  "motion-long-frames",
  "motion-exposed-edge",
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
  /**
   * Parallax and drift planes: vertical offset (px) at each position, keyed by depth, and the
   * horizontal offset where the plane also moves sideways (drift).
   */
  planes: { depth: string; offsets: number[]; offsets_x?: number[] }[];
  /** Reveal targets: the lowest opacity seen at each position. */
  reveal_opacity: number[];
  /** Kinetic heading: whether it was unclipped at each position. */
  heading_unclipped: boolean[];
  /** Calls to action covered by something else at a position where they were in view. */
  covered_ctas: string[];
  /** Image planes (by depth) whose edge came inside the scene at some position. */
  exposed_planes?: string[];
}

export interface RouteMotion {
  route: string;
  viewport: MotionViewport;
  scenes: SceneMotion[];
  /** Sections whose box moved between the reduced-motion and the motion render (px). */
  layout_shift_px: number;
  /** Elements still animating in the reduced-motion render. */
  reduced_motion_animations: number;
  /**
   * The static-fallback render (scroll timelines unsupported, motion allowed): whether its full page
   * is byte-identical to the reduced-motion render's in one of DRAWS drawings, and how many elements
   * still animate in it.
   */
  fallback: { identical_to_reduced_motion: boolean; animations: number };
  /** Long animation frames seen while the scenes were scrolled (timings vary by machine). */
  long_frames: { count: number; blocking: number; max_blocking_ms: number };
  /** Screenshots of the route's first scene as it enters, crosses and leaves the viewport. */
  screenshots: string[];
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
  const matrix = (el) => new DOMMatrixReadOnly(getComputedStyle(el).transform === "none" ? undefined : getComputedStyle(el).transform);
  const planes = Array.from(section.querySelectorAll(".scene-layer")).map((el) => ({
    depth: (Array.from(el.classList).find((c) => c.startsWith("depth-")) || "depth-?").slice(6),
    offset: matrix(el).m42,
    offset_x: matrix(el).m41,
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
  // An image plane must cover its scene at every position: unlike a field it has visible edges.
  const box = section.getBoundingClientRect();
  const exposed = Array.from(section.querySelectorAll(".scene-layer.scene-image")).filter((el) => {
    const r = el.getBoundingClientRect();
    return r.left > box.left + 1 || r.right < box.right - 1 || r.top > box.top + 1 || r.bottom < box.bottom - 1;
  }).map((el) => (Array.from(el.classList).find((c) => c.startsWith("depth-")) || "depth-?").slice(6));
  return { planes, reveal, unclipped, covered, exposed };
})`;

/** Installed before any page script: records every long animation frame (PerformanceObserver). */
const LONG_FRAMES_INIT = `(() => {
  window.__l9LongFrames = [];
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__l9LongFrames.push({ duration: e.duration, blocking: e.blockingDuration || 0 });
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch (error) { window.__l9LongFramesUnsupported = String(error); }
})()`;
const LONG_FRAMES_RESET = "window.__l9LongFrames = []; true";
const LONG_FRAMES_READ =
  "({ frames: window.__l9LongFrames || [], unsupported: window.__l9LongFramesUnsupported || null })";
const FONTS_SETTLED = "document.fonts.ready.then(() => true)";
/**
 * Before two renders are compared, every image is loaded and decoded: a lazy image still loading in
 * one render and drawn in the other is load timing, not a different composition.
 */
const IMAGES_SETTLED = `Promise.all(Array.from(document.images).map((img) => {
  img.loading = "eager";
  return img.complete ? null : new Promise((done) => { img.addEventListener("load", done, { once: true }); img.addEventListener("error", done, { once: true }); });
})).then(() => Promise.all(Array.from(document.images).map((img) => img.decode().catch(() => null))))
  .then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))`;

const RUNNING_SOURCE = `document.getAnimations().filter((a) => a.playState === "running" || (a.effect && a.effect.getComputedTiming && a.effect.getComputedTiming().progress !== null && a.timeline && a.timeline.constructor.name !== "DocumentTimeline")).length`;

interface Sample {
  planes: { depth: string; offset: number; offset_x: number }[];
  reveal: number;
  unclipped: boolean;
  covered: string[];
  exposed: string[];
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
    // A plane travels along whichever axis it moves most: vertically for parallax, diagonally for
    // drift.
    const range = (values: number[]) => Math.max(...values) - Math.min(...values);
    const travel = scene.planes.map((plane) => ({
      depth: plane.depth,
      travel: Math.max(range(plane.offsets), plane.offsets_x ? range(plane.offsets_x) : 0),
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
  for (const depth of scene.exposed_planes ?? [])
    add("motion-exposed-edge", `${depth} image plane does not cover the scene`);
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

/** The scroll positions a scene's screenshots are taken at, and their names. */
const SHOT_POSITIONS: ReadonlyMap<number, string> = new Map([
  [0.25, "enter"],
  [0.5, "middle"],
  [0.75, "leave"],
]);

async function sampleScene(
  page: PageLike,
  scene: { index: number; capability: string; top: number; height: number },
  viewport: MotionViewport,
  shoot?: (position: string) => Promise<void>,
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
  const planesX = new Map<string, number[]>();
  for (const position of MOTION_POSITIONS) {
    // From the section's top at the viewport's bottom edge to its bottom at the top edge.
    await scrollTo(page, scene.top - viewport.height + position * (viewport.height + scene.height));
    const sample = (await page.evaluate(`${SAMPLE_SOURCE}(${scene.index})`)) as Sample;
    const shot = SHOT_POSITIONS.get(position);
    if (shoot && shot) await shoot(shot);
    for (const plane of sample.planes) {
      planes.set(plane.depth, [...(planes.get(plane.depth) ?? []), plane.offset]);
      planesX.set(plane.depth, [...(planesX.get(plane.depth) ?? []), plane.offset_x]);
    }
    motion.reveal_opacity.push(sample.reveal);
    motion.heading_unclipped.push(sample.unclipped);
    for (const cta of sample.covered)
      if (!motion.covered_ctas.includes(cta)) motion.covered_ctas.push(cta);
    for (const depth of sample.exposed) {
      motion.exposed_planes ??= [];
      if (!motion.exposed_planes.includes(depth)) motion.exposed_planes.push(depth);
    }
  }
  motion.planes = [...planes.entries()].map(([depth, offsets]) => {
    const offsetsX = planesX.get(depth) ?? [];
    // Horizontal offsets are recorded only for a plane that moves sideways.
    return offsetsX.some((x) => Math.abs(x) > 0)
      ? { depth, offsets, offsets_x: offsetsX }
      : { depth, offsets };
  });
  return motion;
}

/** How often a page is drawn before two of its renders are said to differ. */
export const DRAWS = 3;

/**
 * Whether two renders are the same picture, byte for byte, in any of DRAWS drawings. The browser does
 * not smooth the edges of text the same way each time: two renders of one unchanged page differed in 5
 * of 110 comparisons, by up to 24 of 255 in a few thousand pixels. A page that really differs never
 * matches, so no tolerance is needed.
 */
export async function drawnAlike(
  draw: () => Promise<readonly [Buffer, Buffer]>,
  redraw: () => Promise<void>,
): Promise<boolean> {
  for (let drawing = 1; ; drawing++) {
    const [one, other] = await draw();
    if (one.equals(other)) return true;
    if (drawing === DRAWS) return false;
    await redraw();
  }
}

/** Probes every route of a built site at each viewport. */
export async function probeMotion(invocation: {
  dist: string;
  routes?: string[];
  viewports?: readonly MotionViewport[];
  /**
   * When set, the first scene of each route is photographed as it enters, crosses and leaves the
   * viewport, with motion allowed: `<route>-<viewport>-motion-<enter|middle|leave>.png`.
   */
  screenshotDir?: string;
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
    // Three renders of every route: motion allowed; reduced motion; and the static fallback, which
    // allows motion but serves every stylesheet with the scroll-timeline support query forced false,
    // as an engine without CSS scroll timelines would read it.
    const modes = ["moving", "still", "fallback"] as const;
    for (const viewport of viewports) {
      const contexts = await Promise.all(
        modes.map(async (mode) => {
          const context = await launched.newContext({
            viewport: { width: viewport.width, height: viewport.height },
            reducedMotion: mode === "still" ? "reduce" : "no-preference",
          });
          await context.route("**/*", async (route) => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) return route.abort();
            if (mode !== "fallback" || !url.pathname.endsWith(".css")) return route.continue();
            const response = await route.fetch();
            const body = (await response.text()).replace(
              SCROLL_TIMELINE_SUPPORT,
              UNSUPPORTED_QUERY,
            );
            return route.fulfill({ response, body });
          });
          if (mode === "moving") await context.addInitScript(LONG_FRAMES_INIT);
          return context;
        }),
      );
      try {
        const [moving, still, fallback] = await Promise.all(
          contexts.map((context) => context.newPage()),
        );
        if (!moving || !still || !fallback) throw new Error("no page");
        for (const route of routes) {
          const url = `${server.url.replace(/\/+$/, "")}${route}`;
          const load = async (page: typeof moving) => {
            await page.goto(url, { waitUntil: "load", timeout: 45_000 });
            await page.evaluate(FONTS_SETTLED);
          };
          for (const page of [moving, still, fallback]) await load(page);
          const found = (await moving.evaluate(SCENES_SOURCE)) as {
            boxes: [number, number][];
            scenes: { index: number; capability: string; top: number; height: number }[];
          };
          const reference = (await still.evaluate(SCENES_SOURCE)) as { boxes: [number, number][] };
          const shift = found.boxes.reduce((most, [top, height], i) => {
            const [rTop, rHeight] = reference.boxes[i] ?? [top, height];
            return Math.max(most, Math.abs(top - rTop), Math.abs(height - rHeight));
          }, 0);
          await moving.evaluate(LONG_FRAMES_RESET);
          const scenes: SceneMotion[] = [];
          const screenshots: string[] = [];
          for (const [i, scene] of found.scenes.entries()) {
            const dir = invocation.screenshotDir;
            const shoot =
              dir && i === 0
                ? async (position: string) => {
                    const file = `${routeFileName(route)}-${viewport.name}-motion-${position}.png`;
                    mkdirSync(dir, { recursive: true });
                    await moving.screenshot({ path: join(dir, file), type: "png" });
                    screenshots.push(file);
                  }
                : undefined;
            scenes.push(await sampleScene(moving as unknown as PageLike, scene, viewport, shoot));
          }
          const longFrames = (await moving.evaluate(LONG_FRAMES_READ)) as {
            frames: { duration: number; blocking: number }[];
            unsupported: string | null;
          };
          await scrollTo(still as unknown as PageLike, 0);
          await scrollTo(fallback as unknown as PageLike, 0);
          const stillAnimating = (await still.evaluate(RUNNING_SOURCE)) as number;
          const fallbackAnimating = (await fallback.evaluate(RUNNING_SOURCE)) as number;
          const picture = async (page: typeof moving) => {
            await page.evaluate(IMAGES_SETTLED);
            return page.screenshot({ fullPage: true, type: "png" });
          };
          const identical = await drawnAlike(
            async () => [await picture(still), await picture(fallback)],
            async () => {
              await load(still);
              await load(fallback);
            },
          );
          const blockingFrames = longFrames.frames.filter((frame) => frame.blocking > 0);
          const maxBlocking = Math.max(0, ...longFrames.frames.map((frame) => frame.blocking));
          const where = { route, viewport: viewport.name };
          const findings = scenes.flatMap((scene) => judgeScene(scene, where));
          const page = (check: MotionCheckId, detail: string) =>
            findings.push({ check, ...where, message: `${route} ${viewport.name}: ${detail}` });
          if (shift > 1) page("motion-layout-shift", `motion shifts layout by ${shift}px`);
          if (stillAnimating > 0)
            page(
              "motion-under-reduced-motion",
              `${stillAnimating} animation(s) under reduced motion`,
            );
          if (found.scenes.length > 0 && !identical)
            page(
              "motion-fallback-differs",
              "without scroll-timeline support the page differs from its reduced-motion render",
            );
          if (fallbackAnimating > 0)
            page(
              "motion-fallback-differs",
              `${fallbackAnimating} animation(s) run without scroll-timeline support`,
            );
          if (longFrames.unsupported)
            errors.push(`long-animation-frame timing unavailable: ${longFrames.unsupported}`);
          if (maxBlocking > MAX_BLOCKING_MS || blockingFrames.length > MAX_BLOCKING_FRAMES)
            page(
              "motion-long-frames",
              `${blockingFrames.length} blocking frame(s), longest ${Math.round(maxBlocking)}ms (budget: ${MAX_BLOCKING_FRAMES} frames, ${MAX_BLOCKING_MS}ms)`,
            );
          results.push({
            route,
            viewport,
            scenes,
            layout_shift_px: shift,
            reduced_motion_animations: stillAnimating,
            fallback: { identical_to_reduced_motion: identical, animations: fallbackAnimating },
            long_frames: {
              count: longFrames.frames.length,
              blocking: blockingFrames.length,
              max_blocking_ms: Math.round(maxBlocking),
            },
            screenshots,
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
