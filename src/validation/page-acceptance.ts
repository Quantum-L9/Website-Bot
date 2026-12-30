// L9_META: layer=validation, role=page_acceptance, status=active, version=1.0.0
//
// Four questions about a rendered page that no other evaluator answers, asked of every route at
// every viewport in a real browser:
//
//   primary_action     the site's own call to action is there, can be seen and clicked, and leads to
//                      a contact this build verified (website-bot.lead-capture/v1)
//   heading_hierarchy  one <h1>, in the first screen, and no heading larger than the one it stands under
//   visible_copy       every word a visitor or a search engine is given (visible text, title,
//                      description, image alt text, labels, text the stylesheet adds) comes from the
//                      content package, the rendered texts of the site's specs or the shell's own
//                      fixed interface labels, and the package passed its own validation
//   content_present    every text the accepted content gives this page is on it
//
// What to expect comes from accepted inputs, never from the page. The checks are pure over the facts
// the probe collects. Each fault is listed on its own, so two versions of a page can be compared. A
// question that cannot be answered is UNDECIDED, never PASS.

import {
  DEFAULT_RENDER_VIEWPORTS,
  type RenderViewport,
  StaticDistServer,
} from "./rendered-site.js";
import { normalizeRouteSlug } from "./validate-generated-site.js";

export const PAGE_ACCEPTANCE_SCHEMA = "website-bot.page-acceptance-report/v1" as const;

export const PAGE_ACCEPTANCE_CHECKS = [
  "primary_action",
  "heading_hierarchy",
  "visible_copy",
  "content_present",
] as const;
export type PageAcceptanceCheckId = (typeof PAGE_ACCEPTANCE_CHECKS)[number];

export interface PageAcceptanceRow {
  check: PageAcceptanceCheckId;
  route: string;
  viewport: string;
  status: "PASS" | "FAIL" | "UNDECIDED";
  detail: string;
  /** Every fault of a FAIL, one by one. */
  faults?: string[];
}

export interface ActionExpectation {
  /** The spec's own label for the primary action; null when the spec asks for none. */
  asked: string | null;
  /** The primary action as the run verified it; null when nothing verified can serve one. */
  primary: { label: string; href: string } | null;
  /** The verified contacts: links (tel:, mailto:), form actions and embedded forms. */
  contact: { hrefs: string[]; form_action: string | null; embed_url: string | null };
}

export interface CopyExpectation {
  /** Every text the accepted inputs give the site. */
  texts: string[];
  /** The content package's own validation; null when the package carries none. */
  package_validation: { passed: boolean; detail: string } | null;
}

export interface PageAcceptanceExpectation {
  routes: Array<{
    slug: string;
    noindex: boolean;
    /** The texts the accepted content gives this page to show. */
    content: string[];
  }>;
  action: ActionExpectation;
  copy: CopyExpectation;
  /** The site's own absolute address, when its spec names one. */
  site_url?: string | null;
}

/** What the probe reads from one rendered page. */
export interface PageAcceptanceFacts {
  route: string;
  viewport: { name: string; width: number; height: number };
  h1_count: number;
  /** Visible headings in document order. `top` is the distance from the top of the document. */
  headings: Array<{ level: number; text: string; size: number; top: number }>;
  links: Array<{
    href: string;
    label: string;
    region: "main" | "navigation" | "footer" | "other";
    /** Marked by the shell as a call to action, wherever it stands. */
    action: boolean;
    /** Why a visitor cannot use it; null when they can. */
    fault: string | null;
  }>;
  forms: Array<{ action: string; visible: boolean }>;
  frames: Array<{ src: string; visible: boolean }>;
  /** Ids of visible elements: the fragments a link can lead to. */
  visible_ids: string[];
  /** Ids of every element the page renders, seen or not: where a link on it can jump to. */
  anchors: string[];
  /**
   * Visible text outside the template's own marked labels, one entry per text node. A paragraph, list
   * item or quote of a section's content with a link in it is one entry: its sentence, link included.
   */
  copy: string[];
  /** Text given without standing in the page's text, with where it came from. */
  hidden_copy: Array<{ from: string; text: string }>;
  /** The whole text of every visible heading, paragraph, list item, quote, term, disclosure label and link. */
  blocks: string[];
}

/** Words the shell itself renders without marking them (templates/sce-gdr-02). */
export const FIXED_INTERFACE_LABELS = [
  "Skip to content",
  "Primary",
  "Related pages",
  "Send",
  "fictional illustrative example",
] as const;

const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();
const sameText = (a: string, b: string): boolean =>
  collapse(a).toLowerCase() === collapse(b).toLowerCase();

/** A same-site link as its route and fragment; undefined for a link that leaves the site. */
function siteTarget(href: string): { slug: string; fragment: string | undefined } | undefined {
  if (!href.startsWith("/") || href.startsWith("//")) return undefined;
  const [path = "/", fragment] = href.split("#");
  const plain = path.split("?")[0] ?? "/";
  try {
    return {
      slug: normalizeRouteSlug(plain.length > 1 ? plain.replace(/\/$/, "") : plain),
      fragment: fragment || undefined,
    };
  } catch {
    return undefined;
  }
}

function sameTarget(a: string, b: string): boolean {
  const left = siteTarget(a);
  const right = siteTarget(b);
  if (!left || !right) return a === b;
  return left.slug === right.slug && left.fragment === right.fragment;
}

/** Whether a visitor of this page can reach a verified contact in its own content. */
function offersContact(facts: PageAcceptanceFacts, contact: ActionExpectation["contact"]): boolean {
  return (
    facts.links.some(
      (link) => link.region === "main" && link.fault === null && contact.hrefs.includes(link.href),
    ) ||
    facts.forms.some((form) => form.visible && form.action === contact.form_action) ||
    facts.frames.some((frame) => frame.visible && frame.src === contact.embed_url)
  );
}

/**
 * The part of the page `route` a link on it names ("" for the page itself), or null when the link
 * leads elsewhere. It is read as a browser reads it, so "./", "#", a query and the site's own
 * absolute address all name the page, and so do a doubled slash and the page's own .html file. A
 * script leads to no other page either.
 */
export function ownPageFragment(
  href: string,
  route: string,
  siteUrl?: string | null,
): string | null {
  const served = (path: string) =>
    `${path.replace(/\/{2,}/g, "/").replace(/(\/index)?\.html$/, "")}/`.replace(/\/{2,}$/, "/");
  const origin = (siteUrl ?? "").trim().replace(/\/+$/, "") || "https://site.invalid";
  const page = new URL(
    `${/^https?:/i.test(origin) ? origin : `https://${origin}`}${served(route)}`,
  );
  if (!URL.canParse(href, page.href)) return null;
  const target = new URL(href, page.href);
  if (["javascript:", "data:", "vbscript:"].includes(target.protocol)) return "";
  const host = (url: URL) => url.host.replace(/^www\./, "");
  if (!/^https?:$/.test(target.protocol) || host(target) !== host(page)) return null;
  const place = served(target.pathname);
  return place === served(route) || place === served(page.pathname) ? target.hash.slice(1) : null;
}

/**
 * The page's calls to action that lead to the page they stand on: pressing one only loads the page
 * again. A link to a part the page has is no such link, and neither is the page's own entry in the
 * navigation, which is no action.
 */
function selfLinks(
  facts: PageAcceptanceFacts,
  label: string | null,
  siteUrl: string | null | undefined,
): string[] {
  return facts.links
    .filter(
      (link) =>
        link.action || (link.region === "main" && label !== null && sameText(link.label, label)),
    )
    .filter(({ href }) => {
      const part = ownPageFragment(href, facts.route, siteUrl);
      return part !== null && !facts.anchors.includes(part);
    })
    .map(
      ({ href, region, label: shown }) =>
        `"${shown}" (${region}) leads to ${href || "nothing"}, the page it stands on`,
    );
}

type Verdict = Pick<PageAcceptanceRow, "status" | "detail" | "faults">;
const pass = (detail: string): Verdict => ({ status: "PASS", detail });
/** A FAIL for every fault given; its detail shows the first few. */
const fail = (...faults: string[]): Verdict => ({
  status: "FAIL",
  detail: `${faults.slice(0, 5).join("; ")}${faults.length > 5 ? ` and ${faults.length - 5} more` : ""}`,
  faults,
});
const undecided = (detail: string): Verdict => ({ status: "UNDECIDED", detail });

/** Whether the primary action's own destination is, or shows, a verified contact. */
function destinationVerdict(
  href: string,
  expectation: PageAcceptanceExpectation,
  viewportPages: readonly PageAcceptanceFacts[],
): Verdict {
  const { contact } = expectation.action;
  if (contact.hrefs.includes(href)) return pass(`${href} is a verified contact`);
  const target = siteTarget(href);
  if (!target) return fail(`${href} is not a contact this build verified`);
  if (!expectation.routes.some((route) => route.slug === target.slug))
    return fail(`${href} is no page of this site`);
  const page = viewportPages.find((candidate) => candidate.route === target.slug);
  if (!page) return undecided(`${href} was not measured at this size`);
  if (target.fragment && !page.visible_ids.includes(target.fragment))
    return fail(`${href}: nothing visible carries the id ${target.fragment}`);
  return offersContact(page, contact)
    ? pass(`${href} shows a verified contact`)
    : fail(`${href} shows no contact this build verified`);
}

export function primaryActionVerdict(
  facts: PageAcceptanceFacts,
  expectation: PageAcceptanceExpectation,
  viewportPages: readonly PageAcceptanceFacts[],
): Verdict {
  const { asked, primary, contact } = expectation.action;
  const circular = selfLinks(facts, primary?.label ?? null, expectation.site_url);
  if (circular.length > 0) return fail(...circular);
  if (!primary)
    return asked
      ? fail(`the spec asks for "${asked}", but this build verified no contact it can lead to`)
      : pass("the spec asks for no action");
  if (expectation.routes.find((route) => route.slug === facts.route)?.noindex)
    return pass("a page kept out of search needs no call to action");
  const destination = destinationVerdict(primary.href, expectation, viewportPages);
  if (destination.status !== "PASS") return destination;
  // The page the action leads to serves it by showing the contact itself.
  if (siteTarget(primary.href)?.slug === facts.route && offersContact(facts, contact))
    return pass("this page is where the action leads, and it shows the verified contact");
  const actions = facts.links.filter(
    (link) =>
      link.region !== "footer" &&
      sameText(link.label, primary.label) &&
      sameTarget(link.href, primary.href),
  );
  if (actions.length === 0) return fail(`no "${primary.label}" action to ${primary.href}`);
  if (actions.every((link) => link.fault !== null))
    return fail(`"${primary.label}": ${actions[0]?.fault}`);
  return pass(`"${primary.label}" can be used; ${destination.detail}`);
}

/** Sub-pixel rounding is not a size difference. */
const SIZE_TOLERANCE_PX = 0.5;

export function headingHierarchyVerdict(facts: PageAcceptanceFacts): Verdict {
  if (facts.h1_count !== 1) return fail(`${facts.h1_count} <h1> elements`);
  const h1 = facts.headings.find((heading) => heading.level === 1);
  if (!h1) return fail("the <h1> cannot be seen");
  // Its first line has to stand in the first screen.
  if (h1.top < 0 || h1.top + h1.size > facts.viewport.height)
    return fail(
      `the <h1> starts ${Math.round(h1.top)} px down, outside the first screen (${facts.viewport.height} px)`,
    );
  const faults: string[] = [];
  const outline: PageAcceptanceFacts["headings"] = [];
  for (const heading of facts.headings) {
    while (outline.length > 0 && (outline.at(-1)?.level ?? 0) >= heading.level) outline.pop();
    const above = outline.at(-1);
    if (above && heading.size > above.size + SIZE_TOLERANCE_PX)
      faults.push(
        `h${heading.level} "${heading.text.slice(0, 60)}" is ${heading.size} px under h${above.level} "${above.text.slice(0, 60)}" at ${above.size} px`,
      );
    outline.push(heading);
  }
  if (faults.length > 0) return fail(...faults);
  return pass(`one <h1> in the first screen, ${facts.headings.length} heading(s) in size order`);
}

/**
 * Whether the accepted inputs give the site this text: the whole of one of theirs, or whole
 * sentences at its start or end (a heading set in two lines). A word taken out of a sentence is not
 * the sentence, so nothing shorter counts.
 */
export function isAcceptedCopy(text: string, texts: ReadonlySet<string>): boolean {
  if (!/[\p{L}\p{N}]/u.test(text)) return true;
  const plain = text.replace(/^\((.*)\)$/, "$1");
  if (texts.has(text) || texts.has(plain)) return true;
  for (const known of texts) {
    if (known.length <= text.length) continue;
    if (/[.!?]$/.test(text) && known.startsWith(`${text} `)) return true;
    if (known.endsWith(` ${text}`) && /[.!?]$/.test(known.slice(0, -text.length - 1))) return true;
  }
  return false;
}

export function visibleCopyVerdict(facts: PageAcceptanceFacts, copy: CopyExpectation): Verdict {
  const known = new Set([...copy.texts, ...FIXED_INTERFACE_LABELS].map(collapse));
  const given = [
    ...facts.copy.map((text) => ({ from: "", text })),
    ...facts.hidden_copy.map(({ from, text }) => ({ from: ` (${from})`, text })),
  ];
  const foreign = given
    .map(({ from, text }) => ({ from, text: collapse(text) }))
    .filter(({ text }) => !isAcceptedCopy(text, known))
    .map(({ from, text }) => `text from no accepted input${from}: "${text.slice(0, 80)}"`);
  if (foreign.length > 0) return fail(...new Set(foreign));
  if (!copy.package_validation)
    return undecided("the content package carries no validation of its own");
  if (!copy.package_validation.passed)
    return fail(`the content package failed its validation: ${copy.package_validation.detail}`);
  return pass(`${given.length} text(s), all from accepted inputs`);
}

/** Whether the page shows, whole, every text the accepted content gives it. */
export function contentPresentVerdict(
  facts: PageAcceptanceFacts,
  expectation: PageAcceptanceExpectation,
): Verdict {
  const content = expectation.routes.find((route) => route.slug === facts.route)?.content ?? [];
  const shown = new Set(facts.blocks.map(collapse));
  const missing = [...new Set(content.map(collapse))].filter((text) => !shown.has(text));
  if (missing.length > 0)
    return fail(...missing.map((text) => `not on the page: "${text.slice(0, 80)}"`));
  return pass(`${content.length} text(s) of the accepted content are on the page`);
}

export function evaluatePageAcceptance(
  pages: readonly PageAcceptanceFacts[],
  expectation: PageAcceptanceExpectation,
): PageAcceptanceRow[] {
  return pages.flatMap((facts) => {
    const viewportPages = pages.filter((page) => page.viewport.name === facts.viewport.name);
    const at = { route: facts.route, viewport: facts.viewport.name };
    return [
      {
        check: "primary_action" as const,
        ...at,
        ...primaryActionVerdict(facts, expectation, viewportPages),
      },
      { check: "heading_hierarchy" as const, ...at, ...headingHierarchyVerdict(facts) },
      { check: "visible_copy" as const, ...at, ...visibleCopyVerdict(facts, expectation.copy) },
      { check: "content_present" as const, ...at, ...contentPresentVerdict(facts, expectation) },
    ];
  });
}

/* ------------------------------------------------------------------ */
/* Browser                                                             */
/* ------------------------------------------------------------------ */

/** Collects the facts. Source text, so no transpiler helper can leak into the page. */
export const PAGE_ACCEPTANCE_FACTS_SOURCE = String.raw`(async () => {
  await document.fonts.ready;
  const collapse = (text) => (text || "").replace(/\s+/g, " ").trim();
  const shown = (el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  const region = (el) =>
    el.closest("main") ? "main" : el.closest("footer") ? "footer" : el.closest("nav, header") ? "navigation" : "other";
  const fault = (el) => {
    if (!shown(el)) return "it is not visible";
    el.scrollIntoView({ block: "center", inline: "nearest" });
    // A script can scroll a page sideways that a visitor cannot (overflow-x: hidden).
    window.scrollTo(0, window.scrollY);
    const rect = el.getBoundingClientRect();
    if (rect.left < -1 || rect.right > window.innerWidth + 1) return "it stands outside the screen";
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return hit && (hit === el || el.contains(hit)) ? null : "another element covers it";
  };
  const every = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")];
  const headings = every.filter(shown).map((el) => ({
    level: Number(el.tagName.slice(1)),
    text: collapse(el.textContent),
    size: Math.round(parseFloat(getComputedStyle(el).fontSize) * 100) / 100,
    top: Math.round((el.getBoundingClientRect().top + window.scrollY) * 100) / 100,
  }));
  const visibleIds = [...document.querySelectorAll("[id]")].filter(shown).map((el) => el.id);
  const anchors = [...document.querySelectorAll("[id]")].filter((el) => el.getClientRects().length > 0).map((el) => el.id);
  const forms = [...document.forms].map((el) => ({ action: el.getAttribute("action") || "", visible: shown(el) }));
  const frames = [...document.querySelectorAll("iframe")].map((el) => ({ src: el.getAttribute("src") || "", visible: shown(el) }));
  const links = [...document.querySelectorAll("a[href]")].map((el) => ({
    href: el.getAttribute("href") || "",
    label: collapse(el.textContent),
    region: region(el),
    action: el.hasAttribute("data-cta"),
    fault: fault(el),
  }));
  window.scrollTo(0, 0);
  // A visitor can open a disclosure, so its text counts as visible copy.
  for (const details of document.querySelectorAll("details")) details.open = true;
  const copy = [];
  // A link inside a sentence splits its text into pieces, none of which is a text of the inputs. The
  // whole block is, or is not.
  const linked = new Map();
  const linkedBlock = (el) => {
    const block = el.closest("[data-section-id] :is(p, li, blockquote)");
    return block && block.querySelector("a[href]:not([data-cta])") ? block : null;
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = collapse(node.textContent);
    const parent = node.parentElement;
    const block = parent && linkedBlock(parent);
    if ((!text && !block) || !parent || parent.closest("script, style, noscript, template, [data-wb-template-copy]")) continue;
    if (parent.tagName === "OPTION" ? shown(parent.closest("select")) : parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
      if (!block) copy.push(text);
      else linked.set(block, (linked.get(block) || "") + node.textContent);
    }
  }
  for (const text of linked.values()) copy.push(collapse(text));
  const hidden = [];
  const give = (from, text) => { if (collapse(text)) hidden.push({ from, text: collapse(text) }); };
  const own = (el) => el.closest("[data-wb-template-copy]") === null;
  give("title", document.title);
  for (const meta of document.querySelectorAll("meta[name='description'], meta[property='og:title'], meta[property='og:description'], meta[property='og:image:alt']"))
    give(meta.getAttribute("name") || meta.getAttribute("property"), meta.getAttribute("content"));
  for (const [selector, attribute] of [["img", "alt"], ["[aria-label]", "aria-label"], ["body [title]", "title"], ["[placeholder]", "placeholder"]])
    for (const el of document.querySelectorAll(selector)) if (own(el)) give(attribute, el.getAttribute(attribute));
  for (const el of document.querySelectorAll("body, body *"))
    for (const pseudo of ["::before", "::after"]) {
      const content = getComputedStyle(el, pseudo).content;
      if (content === "none" || content === "normal" || !own(el)) continue;
      // A counter numbers the page's own items; a quoted or attribute text is words.
      for (const quoted of content.matchAll(/"((?:[^"\\]|\\.)*)"/g)) give("stylesheet " + pseudo, quoted[1].replace(/\\(.)/g, "$1"));
      for (const named of content.matchAll(/attr\(\s*([\w-]+)/g)) give("stylesheet " + pseudo, el.getAttribute(named[1]));
    }
  const blocks = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6, p, li, blockquote, dt, dd, summary, a, button")]
    .filter((el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    .map((el) => collapse(el.textContent));
  return { h1_count: document.querySelectorAll("h1").length, headings, links, forms, frames, visible_ids: visibleIds, anchors, copy, hidden_copy: hidden, blocks };
})()`;

export interface PageAcceptanceReport {
  schema: typeof PAGE_ACCEPTANCE_SCHEMA;
  status: "PASS" | "FAIL" | "UNDECIDED" | "NOT_RUN";
  rows: PageAcceptanceRow[];
  /** Pages that could not be measured: they have no row, so nothing about them is decided. */
  errors: string[];
}

export function pageAcceptanceReport(
  rows: PageAcceptanceRow[],
  errors: string[],
): PageAcceptanceReport {
  let status: PageAcceptanceReport["status"] = "PASS";
  if (rows.some((row) => row.status === "FAIL")) status = "FAIL";
  else if (rows.length === 0 || errors.length > 0) status = "NOT_RUN";
  else if (rows.some((row) => row.status === "UNDECIDED")) status = "UNDECIDED";
  return { schema: PAGE_ACCEPTANCE_SCHEMA, status, rows, errors };
}

/** Renders every expected route at every viewport on loopback and answers the four questions. */
export async function measurePageAcceptance(options: {
  dist: string;
  expectation: PageAcceptanceExpectation;
  viewports?: readonly RenderViewport[];
}): Promise<PageAcceptanceReport> {
  const pages: PageAcceptanceFacts[] = [];
  const errors: string[] = [];
  const text = (error: unknown) => (error instanceof Error ? error.message : String(error));
  let served: Awaited<ReturnType<StaticDistServer["start"]>> | undefined;
  let browser: { close(): Promise<void> } | undefined;
  try {
    served = await new StaticDistServer().start(options.dist);
    const { baseUrl } = served;
    const { chromium } = await import("playwright");
    const launched = await chromium.launch({ headless: true });
    browser = launched;
    for (const viewport of options.viewports ?? DEFAULT_RENDER_VIEWPORTS) {
      const context = await launched.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        reducedMotion: "reduce",
      });
      await context.route("**/*", (route) =>
        route.request().url().startsWith(`${baseUrl}/`)
          ? route.continue()
          : route.abort("blockedbyclient"),
      );
      for (const { slug } of options.expectation.routes) {
        const page = await context.newPage();
        try {
          const response = await page.goto(`${baseUrl}${slug === "/" ? "/" : `${slug}/`}`, {
            waitUntil: "load",
            timeout: 30_000,
          });
          if (response?.status() !== 200)
            throw new Error(`HTTP ${response?.status() ?? "no response"}`);
          const facts = (await page.evaluate(PAGE_ACCEPTANCE_FACTS_SOURCE)) as Omit<
            PageAcceptanceFacts,
            "route" | "viewport"
          >;
          pages.push({ ...facts, route: slug, viewport: { ...viewport } });
        } catch (error) {
          errors.push(`${slug}@${viewport.name}: ${text(error)}`);
        } finally {
          await page.close();
        }
      }
      await context.close();
    }
  } catch (error) {
    errors.push(text(error));
  } finally {
    await browser?.close().catch(() => undefined);
    await served?.close().catch(() => undefined);
  }
  return pageAcceptanceReport(evaluatePageAcceptance(pages, options.expectation), errors);
}
