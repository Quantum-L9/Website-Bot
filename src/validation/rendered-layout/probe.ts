// L9_META: layer=validation, role=rendered_layout_probe, status=active, version=1.0.0
//
// Measures the LayoutModel checks.ts judges: serves a built dist on loopback, renders every
// route at every viewport in headless Chromium and reads geometry from the DOM. It reads
// only; it never mutates the page or the site. Requests to any other origin are aborted,
// as the c11 evidence harness does, so a measurement never depends on the network.

import { DEFAULT_RENDER_VIEWPORTS, type RenderViewport } from "../rendered-site.js";
import {
  discoverRoutes,
  serveDirectory,
  trimTrailingSlashes,
} from "../site-quality/extract-page.js";
import {
  buildLayoutReport,
  DEFAULT_LAYOUT_OPTIONS,
  type LayoutModel,
  type LayoutOptions,
  type RenderedLayoutReport,
} from "./checks.js";

/**
 * Browser-side measurement. Kept as one source string so it runs unchanged in any page
 * (no bundler step). Coordinates are document coordinates (scroll offsets added).
 */
export const MEASURE_SOURCE = String.raw`(async () => {
  await document.fonts.ready;
  const sx = window.scrollX, sy = window.scrollY;
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + sx, y: r.top + sy, width: r.width, height: r.height }; };
  const visible = (el) => {
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) === 0) return false;
    // An ancestor can hide it too: a closed <details>, display:none, opacity:0.
    if (typeof el.checkVisibility === "function" && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const path = (el) => {
    const parts = [];
    for (let node = el; node && node.nodeType === 1 && node !== document.body && parts.length < 4; node = node.parentElement) {
      let part = node.tagName.toLowerCase();
      const cls = [...node.classList].slice(0, 2).join(".");
      if (cls) part += "." + cls;
      parts.unshift(part);
    }
    return parts.join(" > ");
  };
  const ownText = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" ").replace(/\s+/g, " ").trim();
  const textBoxes = [];
  const textEls = [];
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("[aria-hidden='true'], script, style, noscript, svg")) continue;
    const text = ownText(el);
    if (!text || !visible(el)) continue;
    textBoxes.push({ selector: path(el), text, rect: box(el) });
    textEls.push(el);
  }
  // Content an element positions out of flow (sticky, absolute) over other copy. Fixed
  // elements are left out: a fixed bar covers content while scrolling by design. Only
  // the outermost positioned element that carries text counts.
  const overlays = [];
  const positioned = (el) => ["sticky", "absolute"].includes(getComputedStyle(el).position);
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("[aria-hidden='true'], script, style, noscript, svg")) continue;
    if (!positioned(el) || el.textContent.trim() === "" || !visible(el)) continue;
    let nested = false;
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement)
      if (positioned(node) && node.textContent.trim() !== "") { nested = true; break; }
    if (nested) continue;
    const own = [];
    textEls.forEach((t, i) => { if (el.contains(t) || t.contains(el)) own.push(i); });
    overlays.push({ selector: path(el), position: getComputedStyle(el).position, rect: box(el), ownText: own });
  }
  const decorations = [];
  for (const el of document.querySelectorAll("[aria-hidden='true']")) {
    // Only the outermost hidden element of a decoration counts; its own svg parts are inside it.
    if (el.parentElement && el.parentElement.closest("[aria-hidden='true']")) continue;
    if (!visible(el) || el.textContent.trim() !== "") continue;
    const s = getComputedStyle(el);
    const r = box(el);
    const filled = (s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "transparent") || s.backgroundImage !== "none" || ["svg", "img", "canvas"].includes(el.tagName.toLowerCase());
    // What the element paints: its whole box when it has a fill, otherwise its border edges.
    const paint = [];
    if (filled) paint.push(r);
    const bt = parseFloat(s.borderTopWidth) || 0, bb = parseFloat(s.borderBottomWidth) || 0;
    const bl = parseFloat(s.borderLeftWidth) || 0, br = parseFloat(s.borderRightWidth) || 0;
    if (!filled) {
      if (bt > 0) paint.push({ x: r.x, y: r.y, width: r.width, height: Math.max(bt, 1) });
      if (bb > 0) paint.push({ x: r.x, y: r.y + r.height - bb, width: r.width, height: Math.max(bb, 1) });
      if (bl > 0) paint.push({ x: r.x, y: r.y, width: Math.max(bl, 1), height: r.height });
      if (br > 0) paint.push({ x: r.x + r.width - br, y: r.y, width: Math.max(br, 1), height: r.height });
    }
    // Clip what it paints by every ancestor that clips its overflow.
    const clipped = paint.map((rect) => {
      let out = rect;
      for (let node = el.parentElement; node && node !== document.documentElement; node = node.parentElement) {
        const ns = getComputedStyle(node);
        if (ns.overflow === "visible" && ns.overflowX === "visible" && ns.overflowY === "visible") continue;
        const c = box(node);
        const x = Math.max(out.x, c.x), y = Math.max(out.y, c.y);
        const w = Math.min(out.x + out.width, c.x + c.width) - x, h = Math.min(out.y + out.height, c.y + c.height) - y;
        out = { x, y, width: Math.max(0, w), height: Math.max(0, h) };
      }
      return out;
    }).filter((rect) => rect.width > 0 && rect.height > 0);
    if (clipped.length === 0) continue;
    decorations.push({ selector: path(el), rect: r, paint: clipped, filled, containsText: false });
  }
  const labels = [];
  for (const el of document.querySelectorAll("a, button, [role='button'], summary")) {
    if (!visible(el)) continue;
    const text = el.textContent.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const navigation = el.closest("nav, header, footer, .dock, .site-footer") !== null;
    // A label is truncated when its own text box is cut: measure the element and, when the
    // text sits in one child span, that span too.
    const target = el.children.length === 1 && el.children[0].textContent.trim() === text ? el.children[0] : el;
    labels.push({ selector: path(el), text, scrollWidth: target.scrollWidth, clientWidth: target.clientWidth, navigation });
  }
  const marks = [];
  for (const img of document.querySelectorAll("img")) {
    const mark = img.closest("[class*='mark'], header, .site-footer, [class*='logo']") !== null || /logo|mark/i.test(img.getAttribute("src") || "") || /logo/i.test(img.alt || "");
    if (!mark || !visible(img)) continue;
    let cropReason = null;
    const own = getComputedStyle(img);
    if (own.clipPath && own.clipPath !== "none") cropReason = "clip-path " + own.clipPath;
    const radius = parseFloat(own.borderTopLeftRadius) || 0;
    const ir = img.getBoundingClientRect();
    if (!cropReason && radius >= Math.min(ir.width, ir.height) * 0.25) cropReason = "border-radius " + own.borderTopLeftRadius + " on the image";
    for (let node = img.parentElement; !cropReason && node && node !== document.body && !node.matches("section, main"); node = node.parentElement) {
      const s = getComputedStyle(node);
      if (s.overflow === "visible" && s.clipPath === "none") continue;
      const nr = node.getBoundingClientRect();
      const cut = ir.left < nr.left - 0.5 || ir.top < nr.top - 0.5 || ir.right > nr.right + 0.5 || ir.bottom > nr.bottom + 0.5;
      if (cut) cropReason = "cut by " + path(node);
    }
    marks.push({ selector: path(img), naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight, rect: box(img), cropped: cropReason !== null, cropReason });
  }
  const bands = [];
  const main = document.querySelector("main") || document.body;
  const sections = [...main.querySelectorAll(":scope > section, :scope > * > section")];
  const unitSelector = "h1, h2, h3, h4, p, li, blockquote, figure, img, svg, a, button, dl, form, table";
  sections.forEach((section, index) => {
    for (const el of section.querySelectorAll(unitSelector)) {
      if (el.closest("[aria-hidden='true']") || !visible(el)) continue;
      const r = box(el);
      bands.push({ top: r.y, bottom: r.y + r.height, section: index });
    }
  });
  const fonts = [];
  const first = (stack) => (stack.split(",")[0] || "").trim();
  fonts.push({ role: "body", family: first(getComputedStyle(document.body).fontFamily) });
  const heading = document.querySelector("h1, h2");
  if (heading) fonts.push({ role: "heading", family: first(getComputedStyle(heading).fontFamily) });
  const statement = document.querySelector(".role-statement, blockquote");
  if (statement) fonts.push({ role: "statement", family: first(getComputedStyle(statement).fontFamily) });
  const fontFaces = [...document.fonts].filter((f) => f.status === "loaded" || f.status === "unloaded").map((f) => f.family);
  return { textBoxes, decorations, overlays, labels, marks, bands, fonts, fontFaces };
})()`;

type Measured = Omit<LayoutModel, "route" | "viewport">;

/** Fills Decoration.containsText from geometry: a decoration that wholly holds a text box. */
export function markContainingDecorations(measured: Measured): Measured {
  const decorations = measured.decorations.map((decoration) => ({
    ...decoration,
    containsText: measured.textBoxes.some((text) => {
      const d = decoration.rect;
      const t = text.rect;
      // Containment with a margin: a ground or panel behind the copy, not a line through it.
      return (
        d.x <= t.x + 0.5 &&
        d.y <= t.y + 0.5 &&
        d.x + d.width >= t.x + t.width - 0.5 &&
        d.y + d.height >= t.y + t.height - 0.5 &&
        d.width * d.height > t.width * t.height * 4
      );
    }),
  }));
  return { ...measured, decorations };
}

export interface LayoutProbeInvocation {
  dist: string;
  businessName: string;
  routes?: string[];
  viewports?: readonly RenderViewport[];
  options?: Partial<Omit<LayoutOptions, "businessName">>;
}

export async function measureLayout(
  invocation: LayoutProbeInvocation,
): Promise<RenderedLayoutReport> {
  const options: LayoutOptions = {
    ...DEFAULT_LAYOUT_OPTIONS,
    ...invocation.options,
    businessName: invocation.businessName,
  };
  const viewports = [...(invocation.viewports ?? DEFAULT_RENDER_VIEWPORTS)];
  const models: LayoutModel[] = [];
  const errors: string[] = [];
  let server: { url: string; close(): Promise<void> } | undefined;
  let browser: { close(): Promise<void> } | undefined;
  try {
    const routes = invocation.routes ?? discoverRoutes(invocation.dist);
    if (routes.length === 0) throw new Error(`no routes in ${invocation.dist}`);
    server = await serveDirectory(invocation.dist);
    const origin = new URL(server.url).origin;
    const { chromium } = await import("playwright");
    const launched = await chromium.launch();
    browser = launched;
    for (const viewport of viewports) {
      const context = await launched.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        reducedMotion: "reduce",
      });
      await context.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
      );
      const page = await context.newPage();
      try {
        for (const route of routes) {
          await page.goto(`${trimTrailingSlashes(server.url)}${route}`, {
            waitUntil: "load",
            timeout: 45_000,
          });
          const measured = markContainingDecorations(
            (await page.evaluate(MEASURE_SOURCE)) as Measured,
          );
          models.push({
            ...measured,
            route,
            viewport: { name: viewport.name, width: viewport.width, height: viewport.height },
          });
        }
      } finally {
        await context.close();
      }
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  } finally {
    await browser?.close().catch(() => undefined);
    await server?.close().catch(() => undefined);
  }
  return buildLayoutReport(models, options, errors);
}
