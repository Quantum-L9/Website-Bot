// L9_META: layer=build_sandbox, role=generated_css_policy, status=active, version=1.0.0
//
// What CSS a generated presentation body may ship (ADR-0023 §1-§3; campaign-10
// audit of #406, AUDIT-406-3/4/5). CSS can hide words (display, visibility,
// font-size, colour, clipping, offsets) and draw text (content, list markers,
// counters), so a denylist of tricks is never complete. Generated CSS is held
// to an allowlist instead, and it fails closed:
//
// - every selector starts with a class the generated body owns (one the trusted
//   shell neither defines nor uses), so it can only style the generated
//   subtree and never the shell or its utility classes;
// - no pseudo-elements, and only structural pseudo-classes;
// - only layout and spacing declarations, with values that cannot hide text:
//   no colour, size, visibility, position, transform, overflow, content, list
//   style or animation;
// - nothing can move past the edge of the shell's content column on a 320px
//   phone (288px: main is calc(100% - 2rem), astro_template global.css):
//   spacing is literal px (rem only vertically; never var(), em, ch, %,
//   a viewport unit or a negative value),
//   horizontal spacing is at most 16px per side, the slot nests at most 6
//   levels, and flex containers wrap or stack;
// - visual order always equals source order: no reversed direction or wrap,
//   no grid auto-flow (dense or column), no order property (AUDIT-406-12);
// - no explicit grid placement and no zero-size or minmax(0, …) tracks, and
//   multi-column grids only inside @media (min-width >= 48rem); no
//   intrinsic (min-, max- or fit-content) track, wrapping minimums clamped to
//   the container and flex
//   items always able to shrink (AUDIT-406-13/14), so two items
//   never share a cell and nothing is painted over text;
// - @media is the only at-rule; anything the parser cannot read is refused.

export interface CssFinding {
  file: string;
  rule: string;
  detail: string;
}

/** Narrowest screen the bounds are computed for, in px. */
export const PHONE_PX = 320;
/**
 * The width the generated slot actually gets on that phone (AUDIT-406-14): the
 * shell's <main> is `min(1120px, calc(100% - 2rem))`, so 320 - 32 = 288px, not
 * the viewport width. A test reads the shell stylesheet to keep this honest.
 */
export const SHELL_CONTENT_PX = PHONE_PX - 2 * 16;
/** Deepest element nesting the generated slot may render (see slotElementFindings). */
export const SLOT_MAX_DEPTH = 6;
/** Per-level horizontal spacing cap, per side, for margin, padding and gap. */
export const HORIZONTAL_CAP_PX = 16;
const VERTICAL_CAP_PX = 96;
/** Room the deepest level keeps in the content column for its text, in px. */
export const MIN_TEXT_MEASURE_PX = 96;
// Worst case: every level indents its content by margin-left + padding-left at
// the cap. The deepest line still starts far enough inside the 288px column to
// keep a text measure there. Gap only separates items of one line; a wrapping
// container restarts each line at that same inset.
if (SLOT_MAX_DEPTH * 2 * HORIZONTAL_CAP_PX + MIN_TEXT_MEASURE_PX > SHELL_CONTENT_PX)
  throw new Error("generated-css bounds no longer fit the shell content column on a phone");

/**
 * A literal length in px, or undefined. Never a variable (AUDIT-406-8: a shell
 * token such as --measure is wider than a phone), a percentage, a viewport unit
 * or fr. `em` and `ch` are never accepted (AUDIT-406-11: they scale with the
 * shell's text size, 24-31px per em inside a heading). `rem` only where
 * `allowRem` (vertical spacing): it scales with the reader's default font size
 * while a phone's width does not, which only matters horizontally.
 */
function lengthPx(token: string, allowRem = false): number | undefined {
  if (token === "0") return 0;
  const match = /^(\d+(?:\.\d+)?)(px|rem)$/.exec(token);
  if (!match || (match[2] === "rem" && !allowRem)) return undefined;
  return Number(match[1]) * (match[2] === "rem" ? 16 : 1);
}

const withinPx =
  (cap: number, allowRem = false) =>
  (token: string) => {
    const px = lengthPx(token, allowRem);
    return px !== undefined && px <= cap;
  };
const horizontal = withinPx(HORIZONTAL_CAP_PX);
const vertical = withinPx(VERTICAL_CAP_PX, true);

/**
 * Box shorthand (margin, padding): vertical sides up to 96px, horizontal sides
 * up to 16px (AUDIT-406-6/9: horizontal offsets add up across nesting and the
 * shell clips horizontal overflow). `auto` is allowed on margins.
 */
function box(allowAuto: boolean): (value: string) => boolean {
  return (value) => {
    const tokens = value.split(/\s+/).filter(Boolean);
    if (tokens.length < 1 || tokens.length > 4) return false;
    const [top, right = top, bottom = top, left = right] = tokens;
    const side = (check: (token: string) => boolean) => (token: string | undefined) =>
      token !== undefined && ((allowAuto && token === "auto") || check(token));
    return [top, bottom].every(side(vertical)) && [right, left].every(side(horizontal));
  };
}
const oneSide = (allowAuto: boolean, check: (token: string) => boolean) => (value: string) =>
  (allowAuto && value === "auto") || check(value);
/** The block/inline logical shorthands take one or two values on one axis. */
const axis = (allowAuto: boolean, check: (token: string) => boolean) => (value: string) => {
  const tokens = value.split(/\s+/).filter(Boolean);
  return tokens.length >= 1 && tokens.length <= 2 && tokens.every(oneSide(allowAuto, check));
};

/**
 * Grid tracks that never overlap or overflow a phone (AUDIT-406-7/10): no
 * zero-size or minmax(0, …) tracks. Without a wide @media condition, columns
 * are one track or a wrapping repeat(auto-fit|auto-fill, minmax(<= 16rem, 1fr));
 * inside @media (min-width >= 48rem), at most 4 tracks of 1-4fr or auto.
 */
// No intrinsic track (AUDIT-406-13): a sentence's max-content width is its
// unwrapped length, wider than a phone, and min-content and fit-content tracks
// size from the same content instead of the container.
const TRACK = "(?:[1-4]fr|auto)";
function columns(value: string, wide: boolean): boolean {
  if (new RegExp(`^(?:none|${TRACK})$`).test(value)) return true;
  // A wrapping minimum is clamped to the container (AUDIT-406-14): min(Npx, 100%)
  // can never be wider than the box it sits in, however deep it is nested, so
  // a 256px minimum never exceeds the 288px content column or a nested box.
  const wrap =
    /^repeat\(\s*auto-(?:fit|fill)\s*,\s*minmax\(\s*min\(\s*(\d+(?:\.\d+)?)px\s*,\s*100%\s*\)\s*,\s*1fr\s*\)\s*\)$/.exec(
      value,
    );
  if (wrap) {
    const min = Number(wrap[1]);
    return min > 0 && min <= 256;
  }
  if (!wide) return false;
  const tracks = value.split(/\s+/).filter(Boolean);
  // The track argument is captured whole and trimmed in code: a lazy capture between two
  // `\s*` runs backtracks super-linearly (SonarCloud S8786).
  const repeat = /^repeat\(\s*([1-4])\s*,([^)]*)\)$/.exec(value);
  const repeated = repeat?.[2]?.trim();
  if (repeated) return new RegExp(`^${TRACK}$`).test(repeated);
  return tracks.length <= 4 && tracks.every((track) => new RegExp(`^${TRACK}$`).test(track));
}
function rows(value: string): boolean {
  const tracks = value.split(/\s+/).filter(Boolean);
  return (
    value === "none" ||
    (tracks.length <= 12 && tracks.every((track) => /^(?:auto|(?:[1-9]|1[0-2])fr)$/.test(track)))
  );
}

const ALIGN =
  /^(?:normal|stretch|start|end|center|flex-start|flex-end|baseline|space-between|space-around|space-evenly|left|right)$/;
interface Context {
  /** The rule sits inside @media (min-width >= 48rem). */
  wide: boolean;
}
type Check = RegExp | ((value: string, context: Context) => boolean);
const ok = (check: Check, value: string, context: Context) =>
  typeof check === "function" ? check(value, context) : check.test(value);

/** Property -> accepted value check. Anything else is refused. */
const DECLARATIONS: ReadonlyMap<string, Check> = new Map<string, Check>([
  [
    "display",
    /^(?:block|inline|inline-block|flex|inline-flex|grid|inline-grid|flow-root|list-item|contents)$/,
  ],
  // Flex items always shrink to their container (AUDIT-406-14): no rigid
  // basis, no zero shrink, no flex: none (0 0 auto).
  ["flex", /^(?:auto|\d{1,2}(?:\s+(?:[1-9]|[1-9]\d))?)$/],
  // Rows never (a non-wrapping row can exceed a phone and be clipped), and
  // nothing reversed (AUDIT-406-12): visual order always equals source order,
  // so a question stays above its own answer.
  ["flex-direction", /^column$/],
  ["flex-wrap", /^wrap$/],
  ["flex-grow", /^\d{1,2}$/],
  ["flex-shrink", /^(?:[1-9]|[1-9]\d)$/],
  ["flex-basis", /^auto$/],
  ["align-items", ALIGN],
  ["align-self", ALIGN],
  ["align-content", ALIGN],
  ["justify-content", ALIGN],
  ["justify-items", ALIGN],
  ["justify-self", ALIGN],
  [
    "gap",
    (value) => {
      const [row, column = row] = value.split(/\s+/).filter(Boolean);
      return (
        row !== undefined &&
        vertical(row) &&
        horizontal(column ?? "") &&
        value.split(/\s+/).length <= 2
      );
    },
  ],
  ["row-gap", vertical],
  ["column-gap", horizontal],
  ["grid-template-columns", (value, context) => columns(value, context.wide)],
  ["grid-template-rows", rows],
  ["margin", box(true)],
  ["margin-top", oneSide(true, vertical)],
  ["margin-bottom", oneSide(true, vertical)],
  ["margin-block", axis(true, vertical)],
  ["margin-right", oneSide(true, horizontal)],
  ["margin-left", oneSide(true, horizontal)],
  ["margin-inline", axis(true, horizontal)],
  ["padding", box(false)],
  ["padding-top", vertical],
  ["padding-bottom", vertical],
  ["padding-block", axis(false, vertical)],
  ["padding-right", horizontal],
  ["padding-left", horizontal],
  ["padding-inline", axis(false, horizontal)],
  [
    "max-width",
    (value) => value === "none" || /^\d{1,3}ch$/.test(value) || lengthPx(value) !== undefined,
  ],
  [
    "border-radius",
    (value) => value.split(/\s+/).filter(Boolean).every(withinPx(VERTICAL_CAP_PX, true)),
  ],
  ["aspect-ratio", /^(?:auto|\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?)$/],
  ["object-fit", /^(?:contain|cover|fill|none|scale-down)$/],
  ["object-position", /^(?:center|top|bottom|left|right)(?:\s+(?:center|top|bottom|left|right))?$/],
  ["text-align", /^(?:start|end|left|right|center|justify)$/],
]);

const PSEUDO_CLASSES =
  /^:(?:hover|focus|focus-visible|focus-within|first-child|last-child|only-child|nth-child\([\w\s+-]+\)|nth-of-type\([\w\s+-]+\))$/;

/** Class names a CSS text or an HTML document defines or uses. */
export function classNamesIn(text: string, kind: "css" | "html"): Set<string> {
  const names = new Set<string>();
  if (kind === "html") {
    for (const match of text.matchAll(/\sclass\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi))
      for (const name of (match[2] ?? match[3] ?? match[4] ?? "").split(/\s+/))
        if (name) names.add(name);
    return names;
  }
  const selectors = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{[^{}]*\}/g, "{}");
  for (const match of selectors.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g))
    if (match[1]) names.add(match[1]);
  return names;
}

interface CssRule {
  selector: string;
  body: string;
  /** Inside @media (min-width >= 48rem). */
  wide: boolean;
}

/** True for a media query that only matches at least 48rem (768px) wide. */
function wideMedia(prelude: string): boolean {
  const match =
    /^@media\s+(?:screen\s+and\s+)?\(\s*min-width\s*:\s*(\d+(?:\.\d+)?)(px|rem|em)\s*\)\s*$/i.exec(
      prelude,
    );
  if (!match) return false;
  const px = Number(match[1]) * (match[2]?.toLowerCase() === "px" ? 1 : 16);
  return px >= 768;
}

/** Splits a stylesheet into rules, descending into @media; anything else is an error. */
function parseRules(css: string, errors: string[], wide = false): CssRule[] {
  const rules: CssRule[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let index = 0;
  while (index < text.length) {
    const open = text.indexOf("{", index);
    if (open < 0) {
      if (text.slice(index).trim())
        errors.push(`unparsed text: ${text.slice(index).trim().slice(0, 60)}`);
      break;
    }
    const prelude = text.slice(index, open).trim();
    let depth = 1;
    let close = open + 1;
    while (close < text.length && depth > 0) {
      if (text[close] === "{") depth += 1;
      else if (text[close] === "}") depth -= 1;
      close += 1;
    }
    if (depth !== 0) {
      errors.push("unbalanced braces");
      break;
    }
    const body = text.slice(open + 1, close - 1);
    if (prelude.startsWith("@")) {
      if (/^@media\b/i.test(prelude))
        rules.push(...parseRules(body, errors, wide || wideMedia(prelude)));
      else errors.push(`at-rule not allowed: ${prelude.slice(0, 60)}`);
    } else if (body.includes("{")) errors.push(`nested rule not allowed: ${prelude.slice(0, 60)}`);
    else rules.push({ selector: prelude, body, wide });
    index = close;
  }
  return rules;
}

/** A selector must start with a generated-owned class and use only structural pseudo-classes. */
function selectorProblem(selector: string, shellClasses: ReadonlySet<string>): string | undefined {
  if (
    selector.includes("::") ||
    /:(?:before|after|first-letter|first-line|marker)\b/i.test(selector)
  )
    return "pseudo-elements are not allowed";
  const compounds = selector
    .trim()
    .split(/\s*[\s>+~]\s*/)
    .filter(Boolean);
  const first = compounds[0] ?? "";
  if (!/^\.-?[_a-zA-Z][\w-]*/.test(first)) return "must start with a class the generated body owns";
  for (const compound of compounds) {
    for (const match of compound.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g))
      if (match[1] && shellClasses.has(match[1])) return `uses the shell class .${match[1]}`;
    for (const match of compound.matchAll(/:[\w-]+(?:\([^)]*\))?/g))
      if (!PSEUDO_CLASSES.test(match[0])) return `pseudo-class ${match[0]} is not allowed`;
    if (/[[\]#*]/.test(compound)) return "attribute, id and universal selectors are not allowed";
  }
  return undefined;
}

/** Findings for one generated stylesheet (empty means it may ship). */
export function generatedCssFindings(
  file: string,
  css: string,
  shellClasses: ReadonlySet<string>,
): CssFinding[] {
  const findings: CssFinding[] = [];
  const errors: string[] = [];
  const rules = parseRules(css, errors);
  for (const error of errors) findings.push({ file, rule: "css-parse", detail: error });
  for (const { selector, body, wide } of rules) {
    // A flex container must wrap or stack: a non-wrapping row can exceed a
    // phone and be clipped (flex-wrap defaults to nowrap, direction to row).
    if (
      /(?:^|;)\s*display\s*:\s*(?:inline-)?flex\b/i.test(body) &&
      !/(?:^|;)\s*flex-wrap\s*:\s*wrap/i.test(body) &&
      !/(?:^|;)\s*flex-direction\s*:\s*column\s*(?:;|$)/i.test(body)
    )
      findings.push({
        file,
        rule: "css-declaration",
        detail: `${selector.trim().slice(0, 60)}: display: flex needs flex-wrap: wrap or a column direction`,
      });
    for (const part of selector.split(",")) {
      const problem = selectorProblem(part, shellClasses);
      if (problem)
        findings.push({
          file,
          rule: "css-selector",
          detail: `${part.trim().slice(0, 60)}: ${problem}`,
        });
    }
    for (const declaration of body.split(";")) {
      if (!declaration.trim()) continue;
      const colon = declaration.indexOf(":");
      const property = declaration.slice(0, colon).trim().toLowerCase();
      const value = declaration
        .slice(colon + 1)
        .replace(/!important/gi, "")
        .trim()
        .toLowerCase();
      const allowed = DECLARATIONS.get(property);
      if (colon < 0 || !allowed)
        findings.push({
          file,
          rule: "css-declaration",
          detail: `${property || declaration.trim()} is not allowed`,
        });
      else if (!ok(allowed, value, { wide }))
        findings.push({
          file,
          rule: "css-declaration",
          detail: `${property}: ${value.slice(0, 60)} is not allowed`,
        });
    }
  }
  return findings;
}
