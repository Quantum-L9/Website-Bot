// L9_META: layer=validation, role=rendered_layout_probe, status=active, version=1.0.0
//
// Measures the LayoutModel checks.ts judges: serves a built dist on loopback, renders every
// route at every viewport in headless Chromium and reads geometry from the DOM, and the pixels
// each brand mark paints from two screenshots of its box, one with the image hidden. The image is
// shown again before anything else is read; the site itself is never changed. Requests to any
// other origin are aborted, as the c11 evidence harness does, so a measurement never depends on
// the network.

import type { Page } from "playwright";
import sharp from "sharp";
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
  LOW_SCREEN,
  MARK_PIXEL_CONTRAST,
  OVERRUN_WIDTHS,
  type RenderedLayoutReport,
  type ScreenOverrun,
} from "./checks.js";

/**
 * Browser-side measurement. Kept as one source string so it runs unchanged in any page
 * (no bundler step). Coordinates are document coordinates (scroll offsets added).
 */
export const MEASURE_SOURCE = String.raw`(async () => {
  await document.fonts.ready;
  // A picture that is still being decoded paints nothing yet: wait for each one, and have it painted in
  // the same frame as the rest of the page.
  for (const img of document.images) { img.loading = "eager"; img.decoding = "sync"; await img.decode().catch(() => undefined); }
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
  const level = (el) => Number.parseInt(getComputedStyle(el).zIndex, 10) || 0;
  const fixedAbove = (text, el) => {
    let bar = text;
    while (bar && getComputedStyle(bar).position !== "fixed") bar = bar.parentElement;
    if (!bar) return false;
    let highest = 0;
    for (let node = el; node && node !== document.body; node = node.parentElement) highest = Math.max(highest, level(node));
    return level(bar) > highest;
  };
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("[aria-hidden='true'], script, style, noscript, svg")) continue;
    if (!positioned(el) || el.textContent.trim() === "" || !visible(el)) continue;
    let nested = false;
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement)
      if (positioned(node) && node.textContent.trim() !== "") { nested = true; break; }
    if (nested) continue;
    const own = [];
    // The words of a bar fixed over the page are not under what scrolls beneath the bar.
    textEls.forEach((t, i) => { if (el.contains(t) || t.contains(el) || fixedAbove(t, el)) own.push(i); });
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
    labels.push({ selector: path(el), text, scrollWidth: target.scrollWidth, clientWidth: target.clientWidth, navigation, ...(navigation && el.matches("a[href='/']") && !el.closest("li") ? { brand: true } : {}) });
  }
  const marks = [];
  // Kept for the screenshots measureMarkPaint takes, in the order of marks.
  window.__l9Marks = [];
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
    window.__l9Marks.push(img);
    // An <img> with a srcset reports its natural size divided by the density and cut to whole pixels,
    // which misstates the shape of a wide logo a few pixels tall. The file itself says it exactly.
    const file = new Image();
    file.src = img.currentSrc || img.src;
    await file.decode().catch(() => undefined);
    const exact = file.naturalWidth > 0 ? file : img;
    marks.push({ selector: path(img), naturalWidth: exact.naturalWidth, naturalHeight: exact.naturalHeight, rect: box(img), cropped: cropReason !== null, cropReason });
  }
  const bands = [];
  const main = document.querySelector("main") || document.body;
  // Every outermost section, however deep the page groups them: beside a menu they stand in a column.
  const sections = [...main.querySelectorAll("section")].filter((el) => !el.parentElement.closest("section"));
  const unitSelector = "h1, h2, h3, h4, p, li, blockquote, figure, img, svg, a, button, summary, dl, form, table, iframe";
  sections.forEach((section, index) => {
    for (const el of section.querySelectorAll(unitSelector)) {
      if (el.closest("[aria-hidden='true']") || !visible(el)) continue;
      const r = box(el);
      bands.push({ top: r.y, bottom: r.y + r.height, section: index });
    }
  });
  // How each section of main uses its width: its running text, and the columns its grids declare.
  const columns = [];
  const contentSelector = "h1, h2, h3, h4, h5, h6, p, li, blockquote, dt, dd, figcaption, summary, img, svg, video, a, button, input, textarea, select, label, table, iframe";
  sections.forEach((section, index) => {
    const ss = getComputedStyle(section);
    const outer = box(section);
    const left = outer.x + parseFloat(ss.borderLeftWidth) + parseFloat(ss.paddingLeft);
    const width = outer.width - parseFloat(ss.borderLeftWidth) - parseFloat(ss.paddingLeft) - parseFloat(ss.borderRightWidth) - parseFloat(ss.paddingRight);
    const shown = (el) => !el.closest("[aria-hidden='true']") && visible(el);
    const running = [];
    for (const el of section.querySelectorAll("p, li, blockquote, dd")) {
      if (el.closest("figure, form, table, nav") || !shown(el) || el.querySelector("p, li, blockquote, dd")) continue;
      const line = parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.2;
      const r = box(el);
      if (r.height >= line * 1.8) running.push({ selector: path(el), text: el.textContent.replace(/\s+/g, " ").trim(), rect: r });
    }
    const content = [...section.querySelectorAll(contentSelector)].filter(shown).map(box);
    const grids = [];
    for (const el of [section, ...section.querySelectorAll("*")]) {
      const s = getComputedStyle(el);
      if (!s.display.endsWith("grid") || !shown(el) || el.closest("svg")) continue;
      const tracks = s.gridTemplateColumns.split(" ").map(parseFloat).filter((n) => Number.isFinite(n));
      if (tracks.length < 2) continue;
      const g = box(el);
      let x = g.x + parseFloat(s.borderLeftWidth) + parseFloat(s.paddingLeft);
      const rects = tracks.map((w) => { const rect = { x, y: g.y, width: w, height: g.height }; x += w + (parseFloat(s.columnGap) || 0); return rect; });
      grids.push({ selector: path(el), columns: rects.map((c) => ({ ...c, occupied: content.some((r) => Math.min(r.x + r.width, c.x + c.width) - Math.max(r.x, c.x) >= Math.min(8, c.width) && Math.min(r.y + r.height, c.y + c.height) - Math.max(r.y, c.y) > 0) })) });
    }
    columns.push({ section: index, selector: path(section), left, width, running, grids });
  });
  // Words, figures and pictures nobody can see. Each line of text is brought to the middle of the
  // screen, where no fixed bar stands, and asked for what is painted at its centre.
  const lost = [];
  const place = (r) => ({ x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height });
  for (const el of document.querySelectorAll("main .figure, main .picture")) {
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    if (s.display === "none" || (el.parentElement && !el.parentElement.checkVisibility())) continue;
    if (r.width < 2 || r.height < 2) lost.push({ selector: path(el), text: "", reason: "collapsed", rect: place(r) });
  }
  const paints = (el) => {
    const s = getComputedStyle(el);
    if (["img", "video", "canvas", "iframe"].includes(el.tagName.toLowerCase())) return true;
    if (el.ownerSVGElement) return s.fill !== "none" && Number(s.opacity) > 0;
    return s.backgroundImage !== "none" || !/^(transparent|rgba\(.*, 0\))$/.test(s.backgroundColor);
  };
  const veiled = (el) => {
    for (let at = el; at && at !== document.body; at = at.parentElement) {
      const s = getComputedStyle(at), r = at.getBoundingClientRect();
      if (s.clipPath !== "none" || (s.overflow !== "visible" && (r.width <= 2 || r.height <= 2))) return true;
    }
    return false;
  };
  const scrolls = (el) => {
    for (let at = el.parentElement; at && at !== document.body; at = at.parentElement)
      if (/auto|scroll/.test(getComputedStyle(at).overflowX) && at.scrollWidth > at.clientWidth) return true;
    return false;
  };
  const back = document.documentElement.style.scrollBehavior;
  document.documentElement.style.scrollBehavior = "auto";
  for (const el of document.querySelectorAll("main *, footer *")) {
    if (el.closest("script, style, noscript, [aria-hidden='true'], a[href^='#']") || (el.closest("svg") && !el.closest("foreignObject"))) continue;
    const words = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
    if (words.length === 0 || !visible(el) || veiled(el)) continue;
    const text = ownText(el);
    const note = (reason, r) => lost.push({ selector: path(el), text, reason, rect: place(r) });
    const range = document.createRange();
    range.setStart(words[0], 0);
    range.setEnd(words.at(-1), words.at(-1).textContent.length);
    const from = scrollY;
    const lines = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
    const out = lines.find((r) => r.left < -1 || r.right > innerWidth + 1);
    if (out && !scrolls(el)) { note("off_screen", out); continue; }
    const frame = el.closest("foreignObject");
    if (frame) {
      const f = frame.getBoundingClientRect();
      const cut = lines.find((r) => r.left < f.left - 1 || r.right > f.right + 1 || r.top < f.top - 1 || r.bottom > f.bottom + 1);
      if (cut) { note("cut", cut); continue; }
    }
    if (el.closest("nav, header, .dock")) continue;
    for (let at = 0; at < lines.length; at += 1) {
      window.scrollTo(0, Math.max(0, lines[at].top + from - innerHeight / 2));
      const r = [...range.getClientRects()].filter((q) => q.width > 1 && q.height > 1)[at];
      if (!r) continue;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!hit || hit === el || el.contains(hit) || hit.contains(el) || hit.closest("nav, header, .dock")) continue;
      let over = hit;
      while (over && !over.contains(el) && !paints(over)) over = over.parentElement;
      if (over && !over.contains(el)) { note("covered", r); break; }
    }
  }
  window.scrollTo(sx, sy);
  document.documentElement.style.scrollBehavior = back;
  const fonts = [];
  const first = (stack) => (stack.split(",")[0] || "").trim();
  fonts.push({ role: "body", family: first(getComputedStyle(document.body).fontFamily) });
  const heading = document.querySelector("h1, h2");
  if (heading) fonts.push({ role: "heading", family: first(getComputedStyle(heading).fontFamily) });
  const statement = document.querySelector(".role-statement, blockquote");
  if (statement) fonts.push({ role: "statement", family: first(getComputedStyle(statement).fontFamily) });
  const fontFaces = [...document.fonts].filter((f) => f.status === "loaded" || f.status === "unloaded").map((f) => f.family);
  return { textBoxes, decorations, overlays, lost, labels, marks, bands, columns, fonts, fontFaces };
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

/** Relative luminance (WCAG 2) of one sRGB pixel. */
function luminance(r: number, g: number, b: number): number {
  const linear = (value: number): number => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/**
 * The share of a box's pixels that stand out from the ground behind them: `shown` is the box as
 * rendered, `ground` the same box without the image. Read from pixels, because CSS cannot tell: a
 * blend mode over the wrong ground loses the whole mark while every property looks right.
 */
export async function visibleShare(shown: Buffer, ground: Buffer): Promise<number> {
  const [a, b] = await Promise.all(
    [shown, ground].map((png) =>
      sharp(png).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true }),
    ),
  );
  if (!a || !b || a.data.length !== b.data.length || a.data.length === 0)
    throw new Error("the two screenshots of a mark have different sizes");
  let seen = 0;
  const pixels = a.info.width * a.info.height;
  for (let i = 0; i < pixels * 3; i += 3) {
    const [x, y] = [a.data, b.data].map((data) =>
      luminance(data[i] as number, data[i + 1] as number, data[i + 2] as number),
    ) as [number, number];
    if ((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) >= MARK_PIXEL_CONTRAST) seen += 1;
  }
  return seen / pixels;
}

/** Pairs of screenshots taken before a mark counts as invisible. */
const MARK_SHOTS = 4;

/** Fills MarkImage.visibleShare from two screenshots of each mark's box in the viewport. */
async function measureMarkPaint(page: Page, measured: Measured): Promise<Measured> {
  const marks = [];
  for (const [index, mark] of measured.marks.entries()) {
    const clip = (await page.evaluate(`(() => {
      const img = window.__l9Marks[${index}];
      img.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      const r = img.getBoundingClientRect();
      const x = Math.max(0, r.left), y = Math.max(0, r.top);
      return { x, y, width: Math.min(innerWidth, r.right) - x, height: Math.min(innerHeight, r.bottom) - y };
    })()`)) as { x: number; y: number; width: number; height: number };
    // A mark whose box never enters the viewport shows a visitor nothing.
    if (clip.width < 1 || clip.height < 1) {
      marks.push({ ...mark, visibleShare: 0 });
      continue;
    }
    const visibility = (value: string) =>
      page.evaluate(`window.__l9Marks[${index}].style.visibility = ${JSON.stringify(value)}`);
    // About one page load in sixty, Chromium's first screenshot misses a picture it has decoded. A
    // mark is only called invisible when it stays so; a mark that shows once was painted.
    let share = 0;
    for (
      let shot = 0;
      shot < MARK_SHOTS && share < DEFAULT_LAYOUT_OPTIONS.minMarkVisibleShare;
      shot++
    ) {
      if (shot > 0) await page.waitForTimeout(100);
      const shown = await page.screenshot({ clip, animations: "disabled" });
      await visibility("hidden");
      const ground = await page.screenshot({ clip, animations: "disabled" });
      await visibility("");
      share = Math.max(share, await visibleShare(shown, ground));
    }
    marks.push({ ...mark, visibleShare: share });
  }
  return { ...measured, marks };
}

/** One rendered page's layout measurements, in the state the page is in. */
export async function measurePageLayout(page: Page): Promise<Measured> {
  const measured = markContainingDecorations((await page.evaluate(MEASURE_SOURCE)) as Measured);
  return measureMarkPaint(page, measured);
}

/**
 * What stands off the screen as it now is: every entry of a navigation, and every call to action of
 * the page's own content. A menu that is a disclosure is read open as well, and left as it was; in a
 * bar that stays put its entries are held to the screen's height too, or, where the menu scrolls, the
 * box they scroll in, as scrolling the page never brings them back.
 */
const OVERRUN_SOURCE = `(() => {
  const shown = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const read = (els, held) => els.filter(shown).map((el) => {
    const r = el.getBoundingClientRect();
    const words = { width: innerWidth, height: innerHeight, selector: el.tagName.toLowerCase() + (el.classList[0] ? "." + el.classList[0] : ""), text: (el.textContent || el.getAttribute("alt") || "").replace(/\\s+/g, " ").trim(), left: r.left, right: r.right };
    const box = held && held(el);
    return box ? { ...words, top: box.top, bottom: box.bottom } : words;
  }).filter((r) => r.left < -1 || r.right > r.width + 1 || r.top < -1 || r.bottom > r.height + 1);
  const bars = [...document.querySelectorAll("nav, header")];
  const navigation = bars.flatMap((bar) => read([...bar.querySelectorAll("a, button, summary, img")]));
  for (const menu of new Set(bars.flatMap((bar) => [...bar.querySelectorAll("details")]))) {
    if (!shown(menu)) continue;
    const was = menu.open;
    menu.open = true;
    let bar = menu;
    while (bar && !/fixed|sticky/.test(getComputedStyle(bar).position)) bar = bar.parentElement;
    const scroller = (el) => { for (let at = el.parentElement; at && at !== bar.parentElement; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight) return at; return el; };
    navigation.push(...read([...menu.querySelectorAll("a, button, summary")], bar && ((el) => scroller(el).getBoundingClientRect())));
    menu.open = was;
  }
  const actions = read([...document.querySelectorAll("main .action, main [data-cta], main button")]);
  return { navigation, actions };
})()`;

/** Tries the page's navigation and actions on every screen of checks.ts; the last one is kept. */
export async function measureOverruns(
  page: Page,
): Promise<{ navigation: ScreenOverrun[]; actions: ScreenOverrun[] }> {
  const found = { navigation: [] as ScreenOverrun[], actions: [] as ScreenOverrun[] };
  const height = page.viewportSize()?.height ?? 900;
  for (const size of [...OVERRUN_WIDTHS.map((width) => ({ width, height })), LOW_SCREEN]) {
    await page.setViewportSize(size);
    const { navigation, actions } = (await page.evaluate(OVERRUN_SOURCE)) as typeof found;
    found.navigation.push(...navigation);
    found.actions.push(...actions);
  }
  return found;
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
          let measured = await measurePageLayout(page);
          // Once per page: these screens do not depend on the viewport the page was opened at.
          if (viewport === viewports.at(-1)) {
            measured = { ...measured, ...(await measureOverruns(page)) };
            await page.setViewportSize({ width: viewport.width, height: viewport.height });
          }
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
