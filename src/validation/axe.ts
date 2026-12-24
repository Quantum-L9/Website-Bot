// L9_META: layer=validation, role=axe_accessibility_audit, status=active, version=1.0.0
//
// The one axe-core audit of a built page (WCAG 2.0/2.1/2.2 A and AA), used by the c11 evidence
// harness (W6), by the campaigns through it, and by the accessibility stage of every build. A
// result says what axe decided: a violation, a pass, or "incomplete", which axe could not decide
// (text over a gradient or a picture, for contrast). An undecided node is kept with the page,
// viewport, selector and colours, so a person can judge it; it is never counted as a pass.

import type AxeBuilder from "@axe-core/playwright";
import type { Browser, Page } from "playwright";
import {
  DEFAULT_RENDER_VIEWPORTS,
  type RenderViewport,
  StaticDistServer,
} from "./rendered-site.js";
import { discoverRoutes } from "./site-quality/extract-page.js";

/** The axe-core tags that select WCAG 2.2 Level A and AA rules (OD-7). */
export const AXE_WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] as const;

/** Changes when the audit procedure below changes: a kept audit of the old one is not reused. */
export const AXE_AUDIT_VERSION = "1";

export const CONTRAST_RULE = "color-contrast";

export type AxeStatus = "PASS" | "FAIL" | "NOT_RUN";

/** One page at one viewport, in the shape the committed axe.json evidence has. */
export interface AxeRouteResult {
  route: string;
  viewport: string;
  status: AxeStatus;
  error?: string;
  violations: Array<{
    id: string;
    impact: string | null;
    tags: string[];
    help: string;
    help_url: string;
    nodes: Array<{ target: string; html: string; failure_summary: string }>;
  }>;
  passes: number;
  incomplete: Array<{ id: string; nodes: number }>;
  inapplicable: number;
}

/** A node axe could not decide: where it is, and the colours the page gives it. */
export interface AxeUndecidedNode {
  rule: string;
  route: string;
  viewport: string;
  target: string;
  html: string;
  /** Why axe could not decide, in its own words. */
  reason: string;
  /** The text colour the browser computed; null when the node could not be read. */
  foreground: string | null;
  /** What is painted behind it, nearest first, as computed: "gradient over colour". */
  background: string | null;
}

export type AxeRuleOutcome = "pass" | "violation" | "undecided" | "inapplicable";

/** What axe decided per rule. A rule that is absent did not run. */
export interface AxeRouteDetail {
  route: string;
  viewport: string;
  rules: Record<string, AxeRuleOutcome>;
  undecided: AxeUndecidedNode[];
}

export interface AxePageAudit {
  result: AxeRouteResult;
  detail: AxeRouteDetail;
  engine?: string;
}

type AxeResults = Awaited<ReturnType<AxeBuilder["analyze"]>>;

/**
 * The computed colours of each selector. Axe reports none for a node it could not decide, and a
 * person judging it needs them: the text colour, and what is painted behind it from the nearest
 * layer down to the first opaque colour, decorative layers beside the text included. Source text,
 * so no transpiler helper can leak into the page.
 */
const COLOURS_FUNCTION = String.raw`(selectors) => selectors.map((selector) => {
  let element = null;
  try { element = document.querySelector(selector); } catch { return { foreground: null, background: null }; }
  if (!element) return { foreground: null, background: null };
  const box = element.getBoundingClientRect();
  const behind = (other) => {
    const r = other.getBoundingClientRect();
    return r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top;
  };
  const layers = [];
  let opaque = false;
  const paint = (node, pseudo) => {
    const style = getComputedStyle(node, pseudo);
    if (pseudo && style.content === "none") return;
    if (node.tagName === "IMG" && !pseudo) layers.push("picture " + (node.getAttribute("src") || ""));
    if (style.backgroundImage !== "none") layers.push(style.backgroundImage.slice(0, 200));
    if (/^rgba\(.*, 0\)$|^transparent$/.test(style.backgroundColor)) return;
    layers.push(style.backgroundColor);
    opaque = !/^rgba\(|\//.test(style.backgroundColor);
  };
  for (let node = element; node && !opaque; node = node.parentElement) {
    for (const pseudo of [null, "::before", "::after"]) paint(node, pseudo);
    if (opaque || !node.parentElement) continue;
    // Decoration stands beside the text, not above it in the tree: a scene's planes, a horizon.
    const beside = node.parentElement.querySelectorAll(":scope > [aria-hidden='true'], :scope > [aria-hidden='true'] *");
    for (const other of [...beside].reverse()) if (!opaque && !other.contains(element) && behind(other)) paint(other, null);
  }
  return { foreground: getComputedStyle(element).color, background: layers.slice(0, 5).join(" over ") || null };
})`;

async function undecidedNodes(
  page: Page,
  results: AxeResults,
  route: string,
  viewport: string,
): Promise<AxeUndecidedNode[]> {
  const nodes = results.incomplete.flatMap((rule) =>
    rule.nodes.map((node) => ({
      rule: rule.id,
      route,
      viewport,
      target: node.target.map(String).join(" "),
      html: node.html.slice(0, 300),
      reason:
        [...node.any, ...node.all, ...node.none].map((check) => check.message).join("; ") ||
        rule.help,
    })),
  );
  if (nodes.length === 0) return [];
  const selectors = JSON.stringify(nodes.map((node) => node.target));
  const colours = (await page.evaluate(`(${COLOURS_FUNCTION})(${selectors})`)) as Array<
    Pick<AxeUndecidedNode, "foreground" | "background">
  >;
  return nodes.map((node, index) => ({
    ...node,
    foreground: colours[index]?.foreground ?? null,
    background: colours[index]?.background ?? null,
  }));
}

/** Rules in the order that settles a rule axe lists twice: a violation, then an undecided node. */
function ruleOutcomes(results: AxeResults): Record<string, AxeRuleOutcome> {
  const outcomes: Record<string, AxeRuleOutcome> = {};
  for (const [outcome, rules] of [
    ["inapplicable", results.inapplicable],
    ["pass", results.passes],
    ["undecided", results.incomplete],
    ["violation", results.violations],
  ] as const)
    for (const rule of rules) outcomes[rule.id] = outcome;
  return outcomes;
}

/** How long one page may take. Axe needs well under a second for a page of these sites. */
export const AXE_PAGE_DEADLINE_MS = 60_000;
/** How long the audit of a whole site may take, every page and viewport together. */
export const AXE_SITE_DEADLINE_MS = 180_000;

/** The work's result, or a rejection naming the deadline. The timer never keeps the process alive. */
async function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} within ${ms / 1000} s`)), ms);
  });
  // The abandoned work still settles; its late rejection is not an unhandled one.
  work.catch(() => undefined);
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** Audits the page as it stands. An audit that throws or overruns is NOT_RUN with its reason. */
export async function auditAxe(
  page: Page,
  route: string,
  viewport: string,
  deadlineMs: number = AXE_PAGE_DEADLINE_MS,
): Promise<AxePageAudit> {
  try {
    return await within(auditNow(page, route, viewport), deadlineMs, "the audit did not finish");
  } catch (error) {
    return notRunAudit(route, viewport, error);
  }
}

async function auditNow(page: Page, route: string, viewport: string): Promise<AxePageAudit> {
  // Loaded here, like the browser package: importing this module never needs either.
  const { default: Builder } = await import("@axe-core/playwright");
  const results = await new Builder({ page }).withTags([...AXE_WCAG_TAGS]).analyze();
  const violations = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact ?? null,
    tags: violation.tags,
    help: violation.help,
    help_url: violation.helpUrl,
    nodes: violation.nodes.map((node) => ({
      target: node.target.map(String).join(" "),
      html: node.html.slice(0, 300),
      failure_summary: (node.failureSummary ?? "").slice(0, 600),
    })),
  }));
  return {
    engine: results.testEngine.version,
    result: {
      route,
      viewport,
      status: violations.length === 0 ? "PASS" : "FAIL",
      violations,
      passes: results.passes.length,
      incomplete: results.incomplete.map((item) => ({ id: item.id, nodes: item.nodes.length })),
      inapplicable: results.inapplicable.length,
    },
    detail: {
      route,
      viewport,
      rules: ruleOutcomes(results),
      undecided: await undecidedNodes(page, results, route, viewport),
    },
  };
}

function notRunAudit(route: string, viewport: string, error: unknown): AxePageAudit {
  return {
    result: {
      route,
      viewport,
      status: "NOT_RUN",
      error: error instanceof Error ? error.message : String(error),
      violations: [],
      passes: 0,
      incomplete: [],
      inapplicable: 0,
    },
    detail: { route, viewport, rules: {}, undecided: [] },
  };
}

export interface AxeSiteAudit {
  engine: string | null;
  pages: AxePageAudit[];
}

/**
 * Audits every built route of a dist at every viewport, on loopback only. A page that does not
 * answer 200 is NOT_RUN with its reason, and the other pages are still audited. When the deadline
 * passes, every page without an answer is NOT_RUN, whatever the browser is still doing.
 */
export async function auditAxeSite(options: {
  distDir: string;
  viewports?: readonly RenderViewport[];
  deadlineMs?: number;
}): Promise<AxeSiteAudit> {
  const routes = discoverRoutes(options.distDir);
  const viewports = options.viewports ?? DEFAULT_RENDER_VIEWPORTS;
  const done = new Map<string, AxePageAudit>();
  const key = (route: string, viewport: string): string => `${viewport} ${route}`;
  const { chromium } = await import("playwright");
  const served = await new StaticDistServer().start(options.distDir);
  let browser: Browser | undefined;
  let overrun: unknown;
  try {
    const audit = async (): Promise<void> => {
      browser = await chromium.launch({ headless: true });
      const launched = browser;
      // One context per viewport, side by side: the audit is the page's own CPU time.
      await Promise.all(
        viewports.map((viewport) =>
          auditViewport(launched, served.baseUrl, routes, viewport, (page) =>
            done.set(key(page.result.route, viewport.name), page),
          ),
        ),
      );
    };
    await within(
      audit(),
      options.deadlineMs ?? AXE_SITE_DEADLINE_MS,
      "the site's audit did not finish",
    ).catch((error: unknown) => {
      // Without a browser there is no page to report on.
      if (!browser) throw error;
      overrun = error;
    });
    // A copy: a page that answers after the deadline changes nothing.
    const answered = new Map(done);
    const pages = viewports.flatMap(({ name }) =>
      routes.map((route) => answered.get(key(route, name)) ?? notRunAudit(route, name, overrun)),
    );
    return { engine: pages.find((page) => page.engine)?.engine ?? null, pages };
  } finally {
    // A browser stuck in a page's script may not close either; the audit does not wait for it.
    if (browser)
      await within(browser.close(), 5_000, "the browser did not close").catch(() => undefined);
    await within(served.close(), 5_000, "the server did not close").catch(() => undefined);
  }
}

async function auditViewport(
  browser: Browser,
  baseUrl: string,
  routes: readonly string[],
  viewport: RenderViewport,
  answer: (page: AxePageAudit) => void,
): Promise<void> {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
  });
  await context.route("**/*", (route) =>
    route.request().url().startsWith(`${baseUrl}/`)
      ? route.continue()
      : route.abort("blockedbyclient"),
  );
  for (const route of routes) {
    const page = await context.newPage();
    try {
      const response = await page.goto(`${baseUrl}${route === "/" ? "/" : `${route}/`}`, {
        waitUntil: "load",
        timeout: 30_000,
      });
      if (response?.status() !== 200)
        throw new Error(`HTTP ${response?.status() ?? "no response"}`);
      const fonts = page.evaluate("document.fonts.ready.then(() => true)");
      await within(fonts, 10_000, "the page's fonts did not load");
      answer(await auditAxe(page, route, viewport.name));
    } catch (error) {
      answer(notRunAudit(route, viewport.name, error));
    } finally {
      await within(page.close(), 5_000, "the page did not close").catch(() => undefined);
    }
  }
  await context.close();
}
