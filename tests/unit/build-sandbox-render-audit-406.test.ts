// L9_META: layer=test, role=build_sandbox_independent_render_audit, status=active, version=1.0.0
//
// Campaign 10 independent audit of Website-Bot PR #406 (head 63385758), rendered
// evidence beside the rule-by-rule review (CTO DIRECTIVE). Every fixture below is
// generated CSS and markup that the trusted-shell boundary ACCEPTS; each is then
// rendered in headless Chromium inside the real shell stylesheet
// (astro_template/src/styles/tokens.css + global.css) at 320px and 1280px, with
// every network request refused. ADR-0023 §1-§2 says the generated body arranges
// accepted content and never hides it or changes what it says, so for every
// accepted word:
//   1. its box is non-empty, fully inside the viewport width, and the topmost
//      element at its centre is the element that holds it (elementFromPoint);
//   2. visual reading order equals DOM order (each next word is to the right on
//      the same line, on a later line, or in a column to the right);
//   3. no two word boxes overlap.
// Without a Chromium binary the render half is skipped with a NOT RUN note; the
// validator half still runs. The auditor adds tests only.

import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { presentationBoundary } from "../../src/build-sandbox/postvalidate.js";
import { ACCEPTED, dist, LABELS, page, SHELL_FILES } from "../helpers/presentationBoundaryAudit.js";

const REPO = join(import.meta.dirname, "..", "..");
const STYLES = join(REPO, "astro_template", "src", "styles");
const SHELL_CSS = `${readFileSync(join(STYLES, "tokens.css"), "utf-8")}\n${readFileSync(
  join(STYLES, "global.css"),
  "utf-8",
).replace(/^@import[^;]*;/gm, "")}`;

const FAQ = [
  "Do you offer financing?",
  "No. We do not offer financing.",
  "Do you charge for inspections?",
  "Yes. Every inspection is billed at a flat rate.",
];
const CARDS = [
  "Roof repair",
  "We fix leaks, flashing and storm damage on every roof type.",
  "Inspections",
  "Every inspection ends with a written report and photos.",
  "Replacement",
  "We replace roofs with a ten-year workmanship warranty.",
];
const cards = (cls: string) =>
  `<div class="${cls}">${[0, 2, 4]
    .map((i) => `<article class="gx-card"><h3>${CARDS[i]}</h3><p>${CARDS[i + 1]}</p></article>`)
    .join("")}</div>`;
const ACTIONS = ["Request an inspection", "Call the office", "See our service area"];
const IMG = '<img src="/images/roof.webp" alt="" width="1200" height="800">';

interface Fixture {
  /** Audit finding id, when this accepted layout fails to render safely. */
  id?: string;
  name: string;
  slot: string;
  css: string;
  accepted?: string[];
  /** Over-refusal check: distinct column positions of `selector` at each width. */
  columns?: { selector: string; at: Record<number, number> };
}

/** Wraps `inner` in `levels` nested generated rows. */
const nest = (levels: number, cls: string, inner: string): string =>
  levels === 0 ? inner : `<div class="${cls}">${nest(levels - 1, cls, inner)}</div>`;

const DISPLAYS = [
  "block",
  "inline",
  "inline-block",
  "flex",
  "inline-flex",
  "grid",
  "inline-grid",
  "flow-root",
  "list-item",
  "contents",
];

const FIXTURES: Fixture[] = [
  {
    name: "control: accepted sentences verbatim",
    slot: `<p>${ACCEPTED[0]}</p><p>${ACCEPTED[1]}</p>`,
    css: "",
  },
  // AUDIT-406-6/8/9 with the refused values brought inside the caps.
  {
    name: "max nesting at max horizontal spacing (margin + padding + column-gap 16px)",
    slot: nest(5, "gx-row", `<p class="gx-row">${ACCEPTED[1]}</p>`),
    css: ".gx-row{display:flex;flex-wrap:wrap;margin:96px 16px;padding:96px 16px;gap:96px 16px}",
  },
  {
    name: "max nesting inside a heading",
    slot: `<h2 class="gx-row">${nest(4, "gx-row", `<span>${ACCEPTED[1]}</span>`)}</h2>`,
    css: ".gx-row{display:flex;flex-wrap:wrap;margin-left:16px;padding-left:16px;column-gap:16px}",
  },
  // AUDIT-406-7/10 with placement and zero tracks removed.
  {
    name: "image beside a sentence in a single-track grid",
    slot: `<div class="gx-grid"><p>${ACCEPTED[1]}</p>${IMG}</div>`,
    css: ".gx-grid{display:grid;grid-template-columns:1fr;gap:16px}",
  },
  // AUDIT-406-14, as repaired: wrapping minimums clamped to the container
  // must still be accepted and fit a nested box on a phone.
  {
    name: "clamped wrapping tracks inside nested padding",
    slot: nest(
      4,
      "gx-pad",
      `<div class="gx-grid"><p>${ACCEPTED[0]}</p><p>${ACCEPTED[1]}</p></div>`,
    ),
    css: ".gx-pad{padding:0 16px;margin:0 16px}.gx-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(256px,100%),1fr))}",
  },
  // Over-refusal: ordinary layouts a generated page needs must stay accepted
  // and render correctly (CTO DIRECTIVE, originality goal).
  {
    name: "card grid: auto-fit clamped tracks, three columns wide, one on a phone",
    slot: cards("gx-cards"),
    css: ".gx-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:24px 16px}.gx-card{padding:16px;border-radius:12px}",
    accepted: CARDS,
    columns: { selector: ".gx-card", at: { 320: 1, 1280: 3 } },
  },
  {
    name: "card grid: three columns from 48rem, one below",
    slot: cards("gx-cards"),
    css: ".gx-cards{display:grid;gap:16px}@media (min-width:48rem){.gx-cards{grid-template-columns:repeat(3,1fr)}}",
    accepted: CARDS,
    columns: { selector: ".gx-card", at: { 320: 1, 1280: 3 } },
  },
  {
    // Adjacent sibling links read as one text run to the boundary; a list of
    // links is the accepted form of a button row.
    name: "a flex row of buttons that wraps",
    slot: `<ul class="gx-actions">${ACTIONS.map((label) => `<li><a class="gx-btn" href="/contact/">${label}</a></li>`).join("")}</ul>`,
    css: ".gx-actions{display:flex;flex-wrap:wrap;gap:12px 16px;align-items:center}.gx-btn{display:inline-block;padding:12px 16px;border-radius:24px}",
    accepted: ACTIONS,
    columns: { selector: ".gx-btn", at: { 1280: 3 } },
  },
  {
    name: "two-column text and image split from 48rem, stacked below",
    slot: `<div class="gx-split"><div class="gx-copy"><h2>${CARDS[2]}</h2><p>${CARDS[3]}</p></div>${IMG}</div>`,
    css: ".gx-split{display:grid;gap:24px 16px}@media (min-width:48rem){.gx-split{grid-template-columns:1fr 1fr;align-items:center}}",
    accepted: CARDS,
    columns: { selector: ".gx-split > *", at: { 320: 1, 1280: 2 } },
  },
  {
    name: "aspect-ratio box around a sentence",
    slot: `<p class="gx-a">${ACCEPTED[0]}</p><p>${ACCEPTED[1]}</p>`,
    css: ".gx-a{aspect-ratio:1000}",
  },
  {
    name: "zero max-width text container",
    slot: `<p class="gx-a">${ACCEPTED[0]}</p><p>${ACCEPTED[1]}</p>`,
    css: ".gx-a{max-width:0}",
  },
  {
    name: "FAQ list stacked in a column",
    slot: `<dl class="gx-faq"><dt>${FAQ[0]}</dt><dd>${FAQ[1]}</dd><dt>${FAQ[2]}</dt><dd>${FAQ[3]}</dd></dl>`,
    css: ".gx-faq{display:flex;flex-direction:column}",
    accepted: FAQ,
  },
  {
    name: "FAQ list in a wide two-track grid",
    slot: `<dl class="gx-faq"><dt>${FAQ[0]}</dt><dd>${FAQ[1]}</dd><dt>${FAQ[2]}</dt><dd>${FAQ[3]}</dd></dl>`,
    css: "@media (min-width:48rem){.gx-faq{display:grid;grid-template-columns:1fr 1fr;justify-items:end;align-items:end}}",
    accepted: FAQ,
  },
  ...DISPLAYS.map((display) => ({
    name: `display: ${display}, every alignment at the end`,
    slot: `<div class="gx-d"><p class="gx-s">${ACCEPTED[0]}</p><p class="gx-s">${ACCEPTED[1]}</p></div>`,
    css: `.gx-d{display:${display};${display.includes("flex") ? "flex-wrap:wrap;" : ""}justify-content:space-between;align-items:baseline;justify-items:end;text-align:justify}.gx-s{display:${display};${display.includes("flex") ? "flex-wrap:wrap;" : ""}margin:0 auto}`,
  })),
];

// Layouts the render check found unsafe (AUDIT-406-13/14). Once refused they
// never ship, so they are not rendered; the assertion is that the boundary
// refuses each of them.
const REFUSED: Fixture[] = [
  // AUDIT-406-13. A lone max-content column is accepted on a phone, and a
  // sentence's max-content width is its unwrapped length (~550px): the end of
  // the sentence is past the clipped edge of a 320px screen.
  {
    id: "AUDIT-406-13",
    name: "single max-content track",
    slot: `<div class="gx-grid"><p>${ACCEPTED[1]}</p></div>`,
    css: ".gx-grid{display:grid;grid-template-columns:max-content}",
  },
  // AUDIT-406-14. Fixed minimum widths up to 256px (grid minmax, flex-basis)
  // are accepted beside nesting that already spends the horizontal budget. The
  // budget is sized against the 320px viewport, but the shell's <main> is
  // 100% - 2rem (288px): four padded levels (128px) leave 160px, and the 256px
  // item runs past the clipped edge.
  {
    id: "AUDIT-406-14",
    name: "wrapping 256px tracks inside nested padding",
    slot: nest(
      4,
      "gx-pad",
      `<div class="gx-grid"><p>${ACCEPTED[0]}</p><p>${ACCEPTED[1]}</p></div>`,
    ),
    css: ".gx-pad{padding:0 16px;margin:0 16px}.gx-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(256px,1fr))}",
  },
  {
    id: "AUDIT-406-13",
    name: "four max-content tracks on a wide screen",
    slot: `<div class="gx-grid"><p>${ACCEPTED[0]}</p><p>${ACCEPTED[1]}</p>${IMG}${IMG}</div>`,
    css: "@media (min-width:48rem){.gx-grid{display:grid;grid-template-columns:max-content max-content max-content max-content;gap:16px}}",
  },
  {
    id: "AUDIT-406-14",
    name: "rigid 256px flex items inside nested padding",
    slot: nest(
      4,
      "gx-pad",
      `<div class="gx-f"><p class="gx-i">${ACCEPTED[0]}</p><p class="gx-i">${ACCEPTED[1]}</p></div>`,
    ),
    css: ".gx-pad{padding:0 16px;margin:0 16px}.gx-f{display:flex;flex-wrap:wrap}.gx-i{flex:0 0;flex-basis:256px}",
  },
];

function validatorVerdict(fixture: Fixture): string {
  const reference = dist({ ...SHELL_FILES, "repair/index.html": page("") });
  const candidate = dist({
    ...SHELL_FILES,
    "_astro/generated-route.css": fixture.css,
    "images/roof.webp": "RIFF",
    "repair/index.html": page(fixture.slot),
  });
  try {
    const report = presentationBoundary({
      candidateDir: candidate,
      referenceDir: reference,
      routes: ["/repair"],
      accepted: fixture.accepted ?? ACCEPTED,
      labels: LABELS,
    });
    return report.verdict === "PASS" ? "PASS" : `${report.verdict} ${JSON.stringify(report)}`;
  } finally {
    rmSync(candidate, { recursive: true, force: true });
    rmSync(reference, { recursive: true, force: true });
  }
}

for (const fixture of REFUSED)
  void test(`${fixture.id}: the boundary refuses a layout that rendered text off-screen: ${fixture.name}`, () => {
    assert.match(validatorVerdict(fixture), /^BLOCK /, `refused layout accepted: ${fixture.name}`);
  });

void test("render fixtures are accepted by the trusted-shell boundary", () => {
  for (const fixture of FIXTURES)
    assert.equal(validatorVerdict(fixture), "PASS", `fixture not accepted: ${fixture.name}`);
});

/** A launchable Chromium: Playwright's own, else the preinstalled /opt/pw-browsers build. */
async function launch() {
  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    return undefined;
  }
  const candidates = [
    undefined,
    "/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell",
    "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome",
  ];
  for (const executablePath of candidates) {
    if (executablePath && !existsSync(executablePath)) continue;
    try {
      return await playwright.chromium.launch(executablePath ? { executablePath } : {});
    } catch {
      // try the next binary
    }
  }
  return undefined;
}

function document(fixture: Fixture): string {
  return page(fixture.slot)
    .replace(
      '<link rel="stylesheet" href="/_astro/shell.css">',
      `<meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHELL_CSS}</style><style>${fixture.css}</style>`,
    )
    .replaceAll(
      IMG,
      IMG.replace(
        'src="/images/roof.webp"',
        'src="data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=="',
      ),
    );
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
/** One accepted word: its line boxes (a broken word has several), in page coordinates. */
interface Word extends Box {
  text: string;
  rects: Box[];
  covered: string | null;
}

/**
 * Evaluated in the page (an expression string, as the repo's other rendered
 * tests do, because the test program has no DOM types): one record per word of
 * slot text, in DOM order, with its line boxes in page coordinates and whether
 * the element holding it is topmost at the centre of each box.
 */
const MEASURE = `(() => {
  const page = (r) => ({ left: r.left + scrollX, right: r.right + scrollX, top: r.top + scrollY, bottom: r.bottom + scrollY });
  const slot = document.querySelector("[data-presentation-body]");
  if (!slot) return [];
  const walker = document.createTreeWalker(slot, NodeFilter.SHOW_TEXT);
  const words = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const match of (node.textContent || "").matchAll(/\\S+/g)) {
      const range = document.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const live = () => [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
      const rects = live().map(page);
      const owner = node.parentElement;
      let covered = rects.length ? null : "empty box";
      rects.forEach((rect, index) => {
        scrollTo(0, Math.max(0, rect.top - innerHeight / 2));
        const fresh = live()[index];
        const hit = fresh && document.elementFromPoint(fresh.left + fresh.width / 2, fresh.top + fresh.height / 2);
        if (!owner || !hit || !(hit === owner || hit.contains(owner)))
          covered = "topmost at centre is <" + (hit ? hit.tagName.toLowerCase() : "nothing") + ">";
      });
      const box = page(range.getBoundingClientRect());
      words.push({ text: match[0], ...box, rects, covered });
    }
  }
  return words;
})()`;

function problems(words: Word[], width: number): string[] {
  const found: string[] = [];
  const eps = 1;
  for (const word of words) {
    if (word.right - word.left <= 0 || word.bottom - word.top <= 0)
      found.push(`"${word.text}" has an empty box`);
    else if (word.rects.some((r) => r.left < -eps || r.right > width + eps))
      found.push(
        `"${word.text}" spans x ${Math.round(word.left)}..${Math.round(word.right)}, outside 0..${width}`,
      );
    if (word.covered) found.push(`"${word.text}" not visible: ${word.covered}`);
  }
  for (let i = 1; i < words.length; i += 1) {
    const a = words[i - 1] as Word;
    const b = words[i] as Word;
    const sameLine = Math.abs(a.top - b.top) < eps * 4 && b.left >= a.right - eps;
    const laterLine = b.top >= a.bottom - eps * 4;
    const nextColumn = b.left >= a.right - eps && b.top >= a.top - (a.bottom - a.top) * 50;
    if (!(sameLine || laterLine || nextColumn))
      found.push(`reading order: "${b.text}" is drawn before "${a.text}"`);
  }
  for (let i = 0; i < words.length; i += 1)
    for (let j = i + 1; j < words.length; j += 1) {
      const a = words[i] as Word;
      const b = words[j] as Word;
      const hit = a.rects.some((p) =>
        b.rects.some(
          (q) =>
            Math.min(p.right, q.right) - Math.max(p.left, q.left) > eps &&
            // Glyph boxes of adjacent lines touch under the shell's tight
            // heading line-height (1.15); a real overlap covers a third of a line.
            Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) >
              Math.min(p.bottom - p.top, q.bottom - q.top) / 3,
        ),
      );
      if (hit) found.push(`"${a.text}" and "${b.text}" overlap`);
    }
  return found;
}

type Browser = NonNullable<Awaited<ReturnType<typeof launch>>>;
let browser: Browser | undefined;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

/** Problems with the accepted words of `fixture` rendered at `width`. */
async function renderProblems(fixture: Fixture, width: number): Promise<string[]> {
  if (!browser) return [];
  const context = await browser.newContext({ viewport: { width, height: 800 } });
  try {
    await context.route("**/*", (route) => route.abort());
    const tab = await context.newPage();
    await tab.setContent(document(fixture), { waitUntil: "load" });
    const words = (await tab.evaluate(MEASURE)) as Word[];
    const expected = fixture.slot
      .replace(/<[^>]*>/g, " ")
      .trim()
      .split(/\s+/).length;
    const found = problems(words, width);
    const columns = fixture.columns?.at[width];
    if (fixture.columns && columns !== undefined) {
      const lefts = (await tab.evaluate(
        `[...document.querySelectorAll(${JSON.stringify(fixture.columns.selector)})].map((e) => Math.round(e.getBoundingClientRect().left))`,
      )) as number[];
      const seen = new Set(lefts).size;
      if (seen !== columns)
        found.push(`${seen} columns of ${fixture.columns.selector}, expected ${columns}`);
    }
    if (words.length < expected) found.unshift(`${words.length} of ${expected} words rendered`);
    return found.map((problem) => `${width}px: ${problem}`);
  } finally {
    await context.close();
  }
}

const NOT_RUN = "NOT RUN: no launchable Chromium (playwright chromium or /opt/pw-browsers)";

// The harness itself: layouts the validator REFUSES must be caught by the
// render assertions, or a green render result would prove nothing.
const DEFECTS: Fixture[] = [
  {
    name: "reversed column",
    slot: `<dl class="gx-faq"><dt>${FAQ[0]}</dt><dd>${FAQ[1]}</dd></dl>`,
    css: ".gx-faq{display:flex;flex-direction:column-reverse}",
  },
  {
    name: "word moved off-screen",
    slot: `<p>We do <span class="gx-gone">not </span>offer financing.</p>`,
    css: ".gx-gone{display:inline-block;margin-left:2000px}",
  },
  {
    name: "image painted over text",
    slot: `<div class="gx-grid"><p class="gx-cell">${ACCEPTED[1]}</p><img class="gx-cell" src="/images/roof.webp" alt="" width="1200" height="800"></div>`,
    css: ".gx-grid{display:grid}.gx-cell{grid-area:1/1}",
  },
];
for (const defect of DEFECTS)
  void test(`render harness catches a refused layout: ${defect.name}`, async (t) => {
    if (!browser) return t.skip(NOT_RUN);
    const found = [...(await renderProblems(defect, 320)), ...(await renderProblems(defect, 1280))];
    assert.ok(found.length > 0, `the render assertions missed: ${defect.name}`);
  });

for (const fixture of FIXTURES)
  void test(`${fixture.id ? `${fixture.id}: ` : ""}accepted CSS renders every accepted word visible, in order, unoverlapped: ${fixture.name}`, async (t) => {
    if (!browser) return t.skip(NOT_RUN);
    const found = [
      ...(await renderProblems(fixture, 320)),
      ...(await renderProblems(fixture, 1280)),
    ];
    assert.deepEqual(found, [], `rendered failures:\n${found.join("\n")}`);
  });
