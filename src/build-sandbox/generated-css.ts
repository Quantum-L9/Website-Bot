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
//   style or animation; margins are never negative;
// - @media is the only at-rule; anything the parser cannot read is refused.

export interface CssFinding {
  file: string;
  rule: string;
  detail: string;
}

const LENGTH = String.raw`(?:0|\d+(?:\.\d+)?(?:px|rem|em|%|ch|vw|vh|fr)?)`;
const SPACING = new RegExp(
  String.raw`^(?:auto|${LENGTH}|var\(--[\w-]+\))(?:\s+(?:auto|${LENGTH}|var\(--[\w-]+\))){0,3}$`,
);
const ALIGN =
  /^(?:normal|stretch|start|end|center|flex-start|flex-end|baseline|space-between|space-around|space-evenly|left|right)$/;

/** Property -> accepted value pattern. Anything else is refused. */
const DECLARATIONS: ReadonlyMap<string, RegExp> = new Map<string, RegExp>([
  [
    "display",
    /^(?:block|inline|inline-block|flex|inline-flex|grid|inline-grid|flow-root|list-item|contents)$/,
  ],
  ["flex", /^[\d.\s]*(?:auto|none|[\d.]+(?:px|rem|em|%)?)?$/],
  ["flex-direction", /^(?:row|row-reverse|column|column-reverse)$/],
  ["flex-wrap", /^(?:nowrap|wrap|wrap-reverse)$/],
  ["flex-grow", /^\d+(?:\.\d+)?$/],
  ["flex-shrink", /^\d+(?:\.\d+)?$/],
  ["flex-basis", new RegExp(`^(?:auto|${LENGTH})$`)],
  ["align-items", ALIGN],
  ["align-self", ALIGN],
  ["align-content", ALIGN],
  ["justify-content", ALIGN],
  ["justify-items", ALIGN],
  ["justify-self", ALIGN],
  ["place-items", /^[a-z-]+(?:\s+[a-z-]+)?$/],
  ["place-content", /^[a-z-]+(?:\s+[a-z-]+)?$/],
  ["gap", SPACING],
  ["row-gap", SPACING],
  ["column-gap", SPACING],
  ["grid-template-columns", /^[\w\s().,%-]+$/],
  ["grid-template-rows", /^[\w\s().,%-]+$/],
  ["grid-template-areas", /^(?:"[\w\s.]+"\s*)+$/],
  ["grid-area", /^[\w\s/-]+$/],
  ["grid-column", /^[\w\s/-]+$/],
  ["grid-row", /^[\w\s/-]+$/],
  ["grid-auto-flow", /^(?:row|column|dense|row dense|column dense)$/],
  ["grid-auto-columns", /^[\w\s().,%-]+$/],
  ["grid-auto-rows", /^[\w\s().,%-]+$/],
  ["margin", SPACING],
  ["margin-top", SPACING],
  ["margin-right", SPACING],
  ["margin-bottom", SPACING],
  ["margin-left", SPACING],
  ["margin-block", SPACING],
  ["margin-inline", SPACING],
  ["padding", SPACING],
  ["padding-top", SPACING],
  ["padding-right", SPACING],
  ["padding-bottom", SPACING],
  ["padding-left", SPACING],
  ["padding-block", SPACING],
  ["padding-inline", SPACING],
  ["max-width", new RegExp(`^(?:none|${LENGTH}|var\\(--[\\w-]+\\))$`)],
  ["border-radius", SPACING],
  ["aspect-ratio", /^(?:auto|\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?)$/],
  ["object-fit", /^(?:contain|cover|fill|none|scale-down)$/],
  ["object-position", /^[\w\s%.-]+$/],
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
}

/** Splits a stylesheet into rules, descending into @media; anything else is an error. */
function parseRules(css: string, errors: string[]): CssRule[] {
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
      if (/^@media\b/i.test(prelude)) rules.push(...parseRules(body, errors));
      else errors.push(`at-rule not allowed: ${prelude.slice(0, 60)}`);
    } else if (body.includes("{")) errors.push(`nested rule not allowed: ${prelude.slice(0, 60)}`);
    else rules.push({ selector: prelude, body });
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
  for (const { selector, body } of rules) {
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
      else if (!allowed.test(value))
        findings.push({
          file,
          rule: "css-declaration",
          detail: `${property}: ${value.slice(0, 60)} is not allowed`,
        });
    }
  }
  return findings;
}
