// L9_META: layer=validation, role=site_quality_checks, status=active, version=1.0.0
//
// Deterministic rendered-site quality checks. Pure functions over the page
// model the browser extractor (src/validation/site-quality/extract-page.ts) produces from
// the RENDERED DOM, so text is what a visitor sees (innerText honours CSS
// text-transform and display:none). No network, no LLM, no randomness.
//
// Every check returns findings; a finding with severity "fail" fails the run.
// The checks target the defects observed on the first production site:
// repeated filler paragraphs, old-site button text pasted as body copy,
// internal component labels rendered as headings, thin pages, cross-client
// literals and broken imagery.
//
// Severity tiers (Campaign 8 WB-2a, operator decision D6: narrowed, not
// weakened; no-repeat scope per the CTO directive shared with SEO-Bot).
// Fail: leaked internal labels, exact duplicates on a page, near-duplicates
// (3-shingle Jaccard >= 0.6) on a page, exact repeats of 8+ words across
// routes, template artifacts, broken images, a page well under its word
// floor. Warn (recorded in the report, never stopping a build): near-
// duplicates across routes, a page within about 20% of its floor, and lines
// shared between routes that render only in functional sections (cta,
// final_cta, contact_form, service_area) or the FAQ renderer. Exempt from duplicate
// comparison: template-owned static copy (data-wb-template-copy; nav and
// footer are excluded as chrome) and sentences that only restate verified
// contact facts.

export const SITE_QUALITY_REPORT_SCHEMA = "website-bot.site-quality-report/v1";

export type Severity = "fail" | "warn";

export type CheckId =
  | "duplicate-paragraph"
  | "near-duplicate-paragraph"
  | "cross-page-duplicate-paragraph"
  | "cross-page-near-duplicate-paragraph"
  | "run-on-text"
  | "nav-label-run-on"
  | "button-label-run-on"
  | "controls-as-body-copy"
  | "empty-control-label"
  | "empty-faq-answer"
  | "internal-label-visible"
  | "template-artifact-visible"
  | "heading-equals-business-name"
  | "word-count-floor"
  | "cross-client-literal"
  | "image-missing-src"
  | "image-broken"
  | "image-oversized"
  | "image-missing-alt"
  | "no-h1"
  | "page-unrenderable";

/**
 * Where a finding points a fix (campaign-8 §10a "suggested direction"):
 * the generated copy, the template or styling, the client spec, or the
 * checker's own rule or threshold.
 */
export type Direction = "content" | "template" | "spec" | "rule";

/** Where the finding is: its route, a CSS selector and/or a quoted text span. */
export interface FindingLocation {
  route: string;
  /** Every route a cross-page finding names; `route` is the first of them. */
  routes?: string[];
  selector?: string;
  text?: string;
}

/**
 * One problem on one route. `check`, `page`, `detail` and `evidence` are the
 * v1 fields; `rule`, `location`, `observed`, `reason` and `direction` are the
 * §10a finding fields (criterion, where, what was observed, why it fails,
 * suggested direction) so the report maps onto the shared finding schema
 * (bot-interop, lane X-1) when that lands.
 */
export interface Finding {
  check: CheckId;
  severity: Severity;
  page: string;
  detail: string;
  evidence?: string;
  rule: CheckId;
  location: FindingLocation;
  observed: string;
  reason: string;
  direction: Direction;
}

export interface ControlModel {
  /** Visible text (innerText). */
  text: string;
  /** Accessible name the extractor resolved (aria-label, labelledby, title, img alt). */
  accessibleName: string;
  href?: string;
  /** True when the control sits inside <nav> or a header navigation list. */
  inNav: boolean;
  /**
   * True when the nav is the site's primary navigation (labelled Primary or in
   * the site header). Absent on models that predate the field: inNav decides.
   */
  inPrimaryNav?: boolean;
}

export interface ImageModel {
  src: string;
  alt: string | null;
  /** naturalWidth after load; 0 means the browser could not decode it. */
  naturalWidth: number;
  naturalHeight: number;
  /** Transfer size in bytes when the extractor could measure it, else null. */
  bytes: number | null;
  /** HTTP status of the image request when known, else null. */
  status: number | null;
}

export interface HeadingModel {
  level: number;
  text: string;
  /** True when the heading sits inside the page's hero section. */
  inHero: boolean;
}

/** One rendered `[data-section]` block of the main content. */
export interface SectionModel {
  /** The section's component name (its data-section attribute). */
  component: string;
  sectionId?: string;
  /** Visible headings inside the section, in order. */
  headings: string[];
  /** Visible eyebrow/kicker/badge labels inside the section. */
  labels: string[];
  hasForm: boolean;
}

/** Where a body-copy block sits; aligned index-for-index with PageModel.paragraphs. */
export interface BlockContext {
  section?: string;
  sectionId?: string;
  /** Static copy the template owns (data-wb-template-copy), e.g. form consent. */
  templateOwned: boolean;
}

export interface FaqModel {
  question: string;
  answer: string;
}

export interface PageModel {
  /** Route path, e.g. "/" or "/contact". */
  path: string;
  /** HTTP status of the document request. */
  status: number;
  title: string;
  headings: HeadingModel[];
  /** Visible body-copy blocks (p, blockquote, dd, li outside nav) in document order. */
  paragraphs: string[];
  controls: ControlModel[];
  faqs: FaqModel[];
  images: ImageModel[];
  /** Short visible labels that are not headings: eyebrows, kickers, badges. */
  labels: string[];
  /** Visible text of the main content (header, nav and footer excluded). */
  mainText: string;
  /** Visible text of the whole document. */
  fullText: string;
  /** Rendered sections of the main content; absent on models that predate it. */
  sections?: SectionModel[];
  /** Section and ownership of each paragraph, same order as `paragraphs`. */
  paragraphContext?: BlockContext[];
  /** True when the main content contains a form. */
  hasForm?: boolean;
}

export interface SiteQualityOptions {
  businessName: string;
  /** Lower-cased literals that belong to other clients' sites. */
  crossClientLiterals: string[];
  /** Internal component/section labels that must never be visible. */
  internalLabels: string[];
  wordFloors: WordFloors;
  /** Image transfer size above which an image fails, in bytes. */
  maxImageBytes: number;
  /** Paragraphs shorter than this (in words) are ignored by duplicate checks. */
  minDuplicateWords: number;
  /** Shingle Jaccard similarity at or above which two paragraphs are near-duplicates. */
  nearDuplicateThreshold: number;
  /**
   * Fraction of the word floor at or above which a short page is a warning
   * rather than a failure (a page "within about 20%" of its floor).
   */
  wordFloorWarnRatio: number;
  /**
   * Verified contact facts (phone, email, address). A sentence that only
   * restates them is exempt from duplicate comparison.
   */
  contactFacts?: string[];
  /** Template-artifact matchers; swappable for the shared bot-interop list (lane X-1). */
  templateArtifacts?: readonly TemplateArtifactPattern[];
}

export interface WordFloors {
  home: number;
  utility: number;
  content: number;
  /** Route path prefixes that are utility pages (contact, thank-you, legal). */
  utilityPrefixes: string[];
}

export const DEFAULT_WORD_FLOORS: WordFloors = {
  home: 300,
  utility: 60,
  content: 200,
  utilityPrefixes: [
    "/contact",
    "/thank-you",
    "/thanks",
    "/confirmation",
    "/privacy",
    "/terms",
    "/legal",
    "/accessibility",
    "/404",
    "/sitemap",
  ],
};

/** Literals observed leaking between client sites. Matched case-insensitively. */
export const DEFAULT_CROSS_CLIENT_LITERALS = [
  "safe haven",
  "safehaven",
  "safe haven roofing",
  "free roof inspection within 24 hours",
];

/**
 * Section/component labels the factory uses internally. Visible in the rendered
 * page they mean a template printed its own bookkeeping instead of copy.
 */
export const DEFAULT_INTERNAL_LABELS = [
  "trust signals",
  "trust signal",
  "service detail",
  "service details section",
  "services overview",
  "services grid",
  "trust bar",
  "cta banner",
  "prose section",
  "service area",
  "audience paths",
  "compliance note",
  "editorial section",
  "diagram section",
  "structured blocks",
  "section registry",
  "lead form",
  "contact form",
  "hero section",
  "faq section",
  "proof points",
  "social proof",
  "value proposition",
  "primary cta",
  "secondary cta",
];

export const DEFAULT_OPTIONS: Omit<SiteQualityOptions, "businessName"> = {
  crossClientLiterals: DEFAULT_CROSS_CLIENT_LITERALS,
  internalLabels: DEFAULT_INTERNAL_LABELS,
  wordFloors: DEFAULT_WORD_FLOORS,
  maxImageBytes: 1_500_000,
  minDuplicateWords: 8,
  nearDuplicateThreshold: 0.6,
  wordFloorWarnRatio: 0.8,
};

/**
 * One template-artifact matcher. `token`: the needle appears as a whole token
 * (a word, or a delimited placeholder) anywhere in the text. `value`: the
 * needle is the whole rendered value: the entire text, or the whole value
 * after a label separator ("Price: undefined"). `substring`: the needle may
 * appear anywhere. Shaped as data so the shared list arriving in bot-interop
 * (lane X-1) can replace DEFAULT_TEMPLATE_ARTIFACTS without a code change.
 */
export interface TemplateArtifactPattern {
  needle: string;
  match: "token" | "value" | "substring";
  caseSensitive?: boolean;
  name: string;
}

export const DEFAULT_TEMPLATE_ARTIFACTS: readonly TemplateArtifactPattern[] = [
  { needle: "[object Object]", match: "substring", caseSensitive: true, name: "[object Object]" },
  { needle: "undefined", match: "value", caseSensitive: true, name: "raw undefined/null/NaN" },
  { needle: "null", match: "value", caseSensitive: true, name: "raw undefined/null/NaN" },
  { needle: "NaN", match: "value", caseSensitive: true, name: "raw undefined/null/NaN" },
  { needle: "lorem ipsum", match: "substring", name: "lorem ipsum" },
  { needle: "TODO", match: "token", caseSensitive: true, name: "TODO/TBD marker" },
  { needle: "TBD", match: "token", caseSensitive: true, name: "TODO/TBD marker" },
  { needle: "FIXME", match: "token", caseSensitive: true, name: "TODO/TBD marker" },
  {
    needle: "validated fixture content for",
    match: "substring",
    name: "structural-validator filler copy",
  },
];

/** True when `text` carries `pattern` in its declared match mode. */
export function matchesArtifact(text: string, pattern: TemplateArtifactPattern): boolean {
  const fold = (value: string) => (pattern.caseSensitive ? value : value.toLowerCase());
  const haystack = fold(text.trim());
  const needle = fold(pattern.needle);
  if (!needle) return false;
  if (pattern.match === "substring") return haystack.includes(needle);
  if (pattern.match === "value") {
    if (haystack === needle) return true;
    const separator = Math.max(
      haystack.lastIndexOf(":"),
      haystack.lastIndexOf("|"),
      haystack.lastIndexOf("•"),
      haystack.lastIndexOf("·"),
    );
    return separator !== -1 && haystack.slice(separator + 1).trim() === needle;
  }
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return false;
    const before = at === 0 ? "" : (haystack[at - 1] ?? "");
    const after = haystack[at + needle.length] ?? "";
    if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) return true;
    from = at + 1;
  }
}

/** An unrendered {{ }} placeholder: structural, not a list entry. */
function hasMustachePlaceholder(text: string): boolean {
  const open = text.indexOf("{{");
  return open !== -1 && text.indexOf("}}", open + 2) !== -1;
}

export function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\p{L}\p{N}'\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function words(value: string): string[] {
  const normalized = normalizeText(value);
  return normalized ? normalized.split(" ") : [];
}

export function wordCount(value: string): number {
  return words(value).length;
}

function shingles(value: string, size = 3): Set<string> {
  const tokens = words(value);
  const set = new Set<string>();
  if (tokens.length < size) {
    if (tokens.length) set.add(tokens.join(" "));
    return set;
  }
  for (let index = 0; index + size <= tokens.length; index += 1)
    set.add(tokens.slice(index, index + size).join(" "));
  return set;
}

export function jaccard(a: string, b: string): number {
  const left = shingles(a);
  const right = shingles(b);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const item of left) if (right.has(item)) shared += 1;
  return shared / (left.size + right.size - shared);
}

/** A same-origin URL reduced to its path, so reports do not carry an ephemeral port. */
export function displaySrc(src: string): string {
  try {
    const url = new URL(src);
    return url.hostname === "127.0.0.1" || url.hostname === "localhost"
      ? `${url.pathname}${url.search}`
      : src;
  } catch {
    return src;
  }
}

function excerpt(value: string, limit = 120): string {
  const single = value.replace(/\s+/g, " ").trim();
  return single.length > limit ? `${single.slice(0, limit - 1)}…` : single;
}

/**
 * Title-case run-on: a label sequence glued together with no sentence
 * punctuation ("Home Services About Us Contact Get A Free Quote").
 */
export function isTitleCaseRunOn(value: string, minWords = 6): boolean {
  const text = value.replace(/\s+/g, " ").trim();
  if (/[.!?,:;]/.test(text)) return false;
  const tokens = text.split(" ").filter((token) => /\p{L}/u.test(token));
  if (tokens.length < minWords) return false;
  const minor = new Set(["a", "an", "and", "of", "the", "to", "in", "for", "on", "or", "&", "us"]);
  const capitalized = tokens.filter(
    (token) => /^\p{Lu}/u.test(token) || minor.has(token.toLowerCase()),
  ).length;
  return capitalized / tokens.length >= 0.85;
}

/** Visible copy (headings, paragraphs, labels, controls). */
function visibleStrings(page: PageModel): string[] {
  return [
    ...page.headings.map((heading) => heading.text),
    ...page.paragraphs,
    ...page.labels,
    ...page.controls.map((control) => control.text),
    ...page.faqs.flatMap((faq) => [faq.question, faq.answer]),
  ];
}

/**
 * Section components a form-only or thank-you page is made of. A page whose
 * sections are only these, with a form or a confirmation, is a utility page
 * whatever its slug (/contact-us like /contact).
 */
const UTILITY_SECTIONS = new Set([
  "hero",
  "contact_form",
  "confirmation",
  "cta",
  "final_cta",
  "compliance_note",
  "disclaimer",
]);

/** True when the page's content is a form-only or thank-you page. */
export function isUtilityByContent(page: Pick<PageModel, "sections" | "hasForm">): boolean {
  const sections = page.sections ?? [];
  if (sections.some((section) => section.component === "confirmation")) return true;
  const hasForm =
    Boolean(page.hasForm) ||
    sections.some((section) => section.hasForm || section.component === "contact_form");
  return (
    hasForm &&
    sections.length > 0 &&
    sections.every((section) => UTILITY_SECTIONS.has(section.component))
  );
}

/**
 * Word floor for a route: home, utility (a listed utility slug, or a page
 * whose content is form-only or a thank-you), else content.
 */
export function floorFor(
  path: string,
  floors: WordFloors,
  page?: Pick<PageModel, "sections" | "hasForm">,
): number {
  if (path === "/" || path === "") return floors.home;
  const normalized = path.toLowerCase();
  if (
    floors.utilityPrefixes.some(
      (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
    )
  )
    return floors.utility;
  if (page && isUtilityByContent(page)) return floors.utility;
  return floors.content;
}

interface AddOptions {
  evidence?: string;
  selector?: string;
}

type Add = (check: CheckId, severity: Severity, detail: string, at?: AddOptions | string) => void;

/** Why each rule's finding fails its criterion, and where a fix points. */
const RULES: Readonly<Record<CheckId, { reason: string; direction: Direction }>> = {
  "duplicate-paragraph": {
    reason: "the same body copy repeated on one page is filler, not content",
    direction: "content",
  },
  "near-duplicate-paragraph": {
    reason: "two paragraphs saying nearly the same thing read as padding",
    direction: "content",
  },
  "cross-page-near-duplicate-paragraph": {
    reason: "routes describing their subject in nearly the same words read as templated",
    direction: "content",
  },
  "cross-page-duplicate-paragraph": {
    reason: "body copy pasted onto several routes makes each page thinner and duplicate",
    direction: "content",
  },
  "run-on-text": {
    reason: "a run of title-case labels is pasted navigation, not prose",
    direction: "content",
  },
  "nav-label-run-on": {
    reason: "a primary navigation label longer than five words is copy, not a label",
    direction: "spec",
  },
  "button-label-run-on": {
    reason: "a button label longer than eight words is copy, not a label",
    direction: "content",
  },
  "controls-as-body-copy": {
    reason: "body copy made of the page's own button labels is pasted navigation",
    direction: "content",
  },
  "empty-control-label": {
    reason: "a control with no name cannot be read or announced",
    direction: "template",
  },
  "empty-faq-answer": {
    reason: "a question with no answer is a broken FAQ",
    direction: "content",
  },
  "internal-label-visible": {
    reason: "a section printing its own component name shows bookkeeping instead of copy",
    direction: "template",
  },
  "template-artifact-visible": {
    reason: "the template printed raw data or placeholder text",
    direction: "template",
  },
  "heading-equals-business-name": {
    reason: "a heading that only repeats the business name carries no content",
    direction: "content",
  },
  "word-count-floor": {
    reason: "the page has less content than its route kind requires",
    direction: "content",
  },
  "cross-client-literal": {
    reason: "another client's wording leaked into this site",
    direction: "content",
  },
  "image-missing-src": { reason: "an image with no source renders nothing", direction: "template" },
  "image-broken": { reason: "the image does not load or decode", direction: "template" },
  "image-oversized": {
    reason: "the image transfer exceeds the size budget",
    direction: "template",
  },
  "image-missing-alt": { reason: "the image has no alternative text", direction: "content" },
  "no-h1": { reason: "the page has no top-level heading", direction: "template" },
  "page-unrenderable": { reason: "the document did not render", direction: "template" },
};

function makeFinding(
  page: string,
  check: CheckId,
  severity: Severity,
  detail: string,
  at: AddOptions = {},
): Finding {
  const evidence = at.evidence ? excerpt(at.evidence) : undefined;
  const routes = page.split(",");
  const route = routes[0] ?? page;
  return {
    check,
    severity,
    page,
    detail,
    ...(evidence ? { evidence } : {}),
    rule: check,
    location: {
      route,
      ...(routes.length > 1 ? { routes } : {}),
      ...(at.selector ? { selector: at.selector } : {}),
      ...(evidence ? { text: evidence } : {}),
    },
    observed: evidence ? `${detail}: ${evidence}` : detail,
    reason: RULES[check].reason,
    direction: RULES[check].direction,
  };
}

/** A selector naming a rendered section. */
function sectionSelector(context?: { section?: string; sectionId?: string }): string | undefined {
  if (context?.sectionId) return `[data-section-id="${context.sectionId}"]`;
  if (context?.section) return `[data-section="${context.section}"]`;
  return undefined;
}

/** Paragraphs that take part in duplicate comparison, with their context. */
function comparableParagraphs(
  page: PageModel,
  options: Pick<SiteQualityOptions, "minDuplicateWords" | "contactFacts">,
): Array<{ text: string; context?: BlockContext }> {
  return page.paragraphs
    .map((text, index) => ({ text, context: page.paragraphContext?.[index] }))
    .filter(
      (entry) =>
        !entry.context?.templateOwned &&
        wordCount(entry.text) >= options.minDuplicateWords &&
        !restatesContactFacts(entry.text, options.contactFacts ?? []),
    );
}

/** Words a contact sentence may hold besides the facts themselves. */
const CONTACT_CONNECTIVE_WORDS = 8;

/** Normalized forms a contact fact can be rendered in (a phone with or without +1). */
function contactFactForms(fact: string): string[] {
  const forms = [normalizeText(fact)];
  const digits = fact.replace(/\D/g, "");
  if (digits.length >= 10) {
    const local = digits.slice(-10);
    forms.push(`${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`, local);
  }
  return forms.filter(Boolean).sort((a, b) => b.length - a.length);
}

/**
 * True when a sentence only restates verified contact facts ("Call us at
 * (555) 010-0100 or email hello@example.com"): it names at least one fact and
 * leaves no more than a few connective words once the facts are removed.
 */
export function restatesContactFacts(text: string, facts: readonly string[]): boolean {
  let rest = ` ${normalizeText(text)} `;
  let found = false;
  for (const fact of facts)
    for (const form of contactFactForms(fact)) {
      const needle = ` ${form} `;
      while (rest.includes(needle)) {
        rest = rest.replace(needle, " ");
        found = true;
      }
    }
  return found && wordCount(rest) <= CONTACT_CONNECTIVE_WORDS;
}

const isHttpError = (status: number | null): boolean =>
  status !== null && (status < 200 || status > 299);

function checkDuplicates(page: PageModel, options: SiteQualityOptions, add: Add): void {
  const seen = new Map<string, { count: number; context?: BlockContext }>();
  for (const { text, context } of comparableParagraphs(page, options)) {
    const key = normalizeText(text);
    const entry = seen.get(key);
    seen.set(key, { count: (entry?.count ?? 0) + 1, context: entry?.context ?? context });
  }
  for (const [key, { count, context }] of seen)
    if (count > 1)
      add("duplicate-paragraph", "fail", `paragraph repeated ${count}x on the page`, {
        evidence: key,
        selector: sectionSelector(context),
      });
  const unique = [...seen.keys()];
  unique.forEach((left, index) => {
    for (const right of unique.slice(index + 1)) {
      const similarity = jaccard(left, right);
      if (similarity >= options.nearDuplicateThreshold)
        add(
          "near-duplicate-paragraph",
          "fail",
          `two paragraphs are ${Math.round(similarity * 100)}% similar`,
          `${left} ⟷ ${right}`,
        );
    }
  });
}

function checkControl(control: ControlModel, add: Add): void {
  const name = control.text.trim() || control.accessibleName.trim();
  if (!name) {
    const kind = control.href === undefined ? "button" : "link";
    add(
      "empty-control-label",
      "fail",
      `${kind} has no visible text or accessible name`,
      control.href,
    );
    return;
  }
  const count = wordCount(control.text);
  const primaryNav = control.inPrimaryNav ?? control.inNav;
  if (primaryNav && count > 5)
    add("nav-label-run-on", "fail", `navigation label has ${count} words`, control.text);
  else if (!control.inNav && control.href === undefined && count > 8)
    add("button-label-run-on", "fail", `button label has ${count} words`, control.text);
  else if (isTitleCaseRunOn(control.text, 7))
    add("run-on-text", "fail", "control text is a run-on of title-case labels", control.text);
}

/** How many control labels a paragraph is made of, and the words left over. */
function labelCoverage(paragraph: string, labels: string[]): { matched: number; rest: string } {
  let rest = ` ${normalizeText(paragraph)} `;
  let matched = 0;
  for (const label of labels) {
    const needle = ` ${label} `;
    while (rest.includes(needle)) {
      rest = rest.replace(needle, " ");
      matched += 1;
    }
  }
  return { matched, rest };
}

/** The old site's buttons pasted in as body copy: a paragraph that is mostly this page's own control labels. */
function checkControlsAsCopy(page: PageModel, add: Add): void {
  const labels = [
    ...new Set(
      page.controls
        .map((control) => normalizeText(control.text))
        .filter((label) => label && label.split(" ").length <= 6),
    ),
  ];
  if (labels.length < 2) return;
  labels.sort((a, b) => b.length - a.length || a.localeCompare(b));
  for (const paragraph of page.paragraphs) {
    const { matched, rest } = labelCoverage(paragraph, labels);
    const total = wordCount(paragraph);
    if (matched >= 2 && total >= 4 && wordCount(rest) / total <= 0.25)
      add(
        "controls-as-body-copy",
        "fail",
        `body copy is made of ${matched} navigation/button labels`,
        paragraph,
      );
  }
}

function checkCopy(page: PageModel, options: SiteQualityOptions, add: Add): void {
  for (const control of page.controls) checkControl(control, add);
  for (const paragraph of page.paragraphs)
    if (isTitleCaseRunOn(paragraph))
      add("run-on-text", "fail", "body copy is a run-on of title-case labels", paragraph);
  checkControlsAsCopy(page, add);
  for (const faq of page.faqs)
    if (!faq.answer.trim())
      add("empty-faq-answer", "fail", "FAQ question has no answer", faq.question);
  checkInternalLabels(page, options, add);
  const artifacts = options.templateArtifacts ?? DEFAULT_TEMPLATE_ARTIFACTS;
  for (const text of visibleStrings(page)) {
    if (hasMustachePlaceholder(text))
      add("template-artifact-visible", "fail", "unrendered {{ }} placeholder", text);
    const names = new Set(
      artifacts.filter((pattern) => matchesArtifact(text, pattern)).map((pattern) => pattern.name),
    );
    for (const name of names) add("template-artifact-visible", "fail", name, text);
  }
}

/** A component name as it would read if printed: "service_area" → "service area". */
function componentText(component: string): string {
  return normalizeText(component.replaceAll("_", " ").replaceAll("-", " "));
}

/**
 * Internal labels (WB-2a rule d). Inside a rendered section a text is a leaked
 * label only when it is the section's own component name: a heading when the
 * section has no authored heading (one that is not that name), an eyebrow or
 * short label always, since the template, not the copy, prints those beside a
 * heading. "Our Service Area" passes; a section whose only heading is
 * "service area" fails. Text outside any known section, and models without
 * section data, keep the list rule.
 */
function checkInternalLabels(page: PageModel, options: SiteQualityOptions, add: Add): void {
  const internal = new Set(options.internalLabels.map(normalizeText));
  const sectioned = new Map<string, number>();
  const take = (text: string) => sectioned.set(text, (sectioned.get(text) ?? 0) + 1);
  const leak = (section: SectionModel, text: string, detail: string) =>
    add("internal-label-visible", "fail", detail, {
      evidence: text,
      selector: sectionSelector({ section: section.component, sectionId: section.sectionId }),
    });
  for (const section of page.sections ?? []) {
    const name = componentText(section.component);
    const shortCopy = page.paragraphs.filter((text, index) => {
      const context = page.paragraphContext?.[index];
      return (
        wordCount(text) <= 4 &&
        context?.section === section.component &&
        (section.sectionId === undefined || context.sectionId === section.sectionId)
      );
    });
    const labels = [...section.labels, ...shortCopy];
    for (const text of [...section.headings, ...labels]) take(text);
    if (!name) continue;
    const reported = new Set<string>();
    for (const text of labels)
      if (normalizeText(text) === name && !reported.has(text)) {
        reported.add(text);
        leak(section, text, `section prints its component name "${section.component}" as a label`);
      }
    const authored = section.headings.some((heading) => normalizeText(heading) !== name);
    if (authored) continue;
    for (const text of section.headings)
      if (normalizeText(text) === name && !reported.has(text)) {
        reported.add(text);
        leak(section, text, `section's only heading is its component name "${section.component}"`);
      }
  }
  const shortCopy = page.paragraphs.filter((paragraph) => wordCount(paragraph) <= 4);
  const labelled = [...page.headings.map((heading) => heading.text), ...page.labels, ...shortCopy];
  const reported = new Set<string>();
  for (const text of labelled) {
    const left = sectioned.get(text) ?? 0;
    if (left > 0) {
      sectioned.set(text, left - 1);
      continue;
    }
    if (reported.has(text) || !internal.has(normalizeText(text))) continue;
    reported.add(text);
    add("internal-label-visible", "fail", "internal component label is visible", text);
  }
}

function checkStructure(page: PageModel, options: SiteQualityOptions, add: Add): void {
  const business = normalizeText(options.businessName);
  for (const heading of page.headings)
    if (
      business &&
      heading.level <= 2 &&
      !heading.inHero &&
      normalizeText(heading.text) === business
    )
      add(
        "heading-equals-business-name",
        "fail",
        `H${heading.level} is only the business name outside the hero`,
        heading.text,
      );
  if (!page.headings.some((heading) => heading.level === 1)) add("no-h1", "fail", "page has no H1");
  const count = wordCount(page.mainText);
  const floor = floorFor(page.path, options.wordFloors, page);
  if (count < floor)
    add(
      "word-count-floor",
      count >= floor * options.wordFloorWarnRatio ? "warn" : "fail",
      `main content has ${count} words; floor is ${floor}`,
      { selector: "main" },
    );
  const fullText = ` ${normalizeText(`${page.title} ${page.fullText}`)} `;
  for (const literal of options.crossClientLiterals) {
    const needle = normalizeText(literal);
    if (needle && !business.includes(needle) && fullText.includes(` ${needle} `))
      add("cross-client-literal", "fail", `another client's literal "${literal}" is rendered`);
  }
}

function checkImage(image: ImageModel, options: SiteQualityOptions, add: Add): void {
  if (!image.src.trim()) {
    add("image-missing-src", "fail", "img has no src");
    return;
  }
  const src = displaySrc(image.src);
  const at = { evidence: src, selector: `img[src="${src}"]` };
  if (isHttpError(image.status))
    add("image-broken", "fail", `image returned HTTP ${image.status}`, at);
  else if (image.naturalWidth === 0)
    add("image-broken", "fail", "image did not decode (naturalWidth 0)", at);
  if (image.bytes !== null && image.bytes > options.maxImageBytes)
    add(
      "image-oversized",
      "fail",
      `image is ${image.bytes} bytes; limit is ${options.maxImageBytes}`,
      at,
    );
  if (image.alt === null) add("image-missing-alt", "warn", "img has no alt attribute", at);
}

export function checkPage(page: PageModel, options: SiteQualityOptions): Finding[] {
  const findings: Finding[] = [];
  const add: Add = (check, severity, detail, at) =>
    findings.push(
      makeFinding(
        page.path,
        check,
        severity,
        detail,
        typeof at === "string" ? { evidence: at } : at,
      ),
    );
  if (isHttpError(page.status)) {
    add("page-unrenderable", "fail", `document returned HTTP ${page.status}`);
    return findings;
  }
  checkDuplicates(page, options, add);
  checkCopy(page, options, add);
  checkStructure(page, options, add);
  for (const image of page.images) checkImage(image, options, add);
  return findings;
}

/**
 * Sections whose lines may repeat across routes (CTO ruling, shared with
 * SEO-Bot): functional sections and the FAQ renderer. Decided by where the
 * text renders, never by matching the text.
 */
const SHARED_LINE_SECTIONS = new Set(["cta", "final_cta", "contact_form", "service_area", "faq"]);

/**
 * Cross-page checks: the same body copy pasted onto several routes fails.
 * A line every occurrence of which renders in a functional section (cta,
 * final_cta, contact_form, service_area) or the FAQ renderer is a warning;
 * template-owned static copy is not compared at all.
 */
export function checkSite(pages: PageModel[], options: SiteQualityOptions): Finding[] {
  const owners = new Map<string, { pages: Set<string>; shared: boolean }>();
  for (const page of pages) {
    for (const { text, context } of comparableParagraphs(page, options)) {
      const key = normalizeText(text);
      const shared = SHARED_LINE_SECTIONS.has(context?.section ?? "");
      const entry = owners.get(key) ?? { pages: new Set<string>(), shared: true };
      entry.pages.add(page.path);
      entry.shared &&= shared;
      owners.set(key, entry);
    }
  }
  const findings: Finding[] = [];
  for (const [key, entry] of owners)
    if (entry.pages.size > 1)
      findings.push(
        makeFinding(
          [...entry.pages].sort((a, b) => a.localeCompare(b)).join(","),
          "cross-page-duplicate-paragraph",
          entry.shared ? "warn" : "fail",
          entry.shared
            ? `functional-section or FAQ line repeated on ${entry.pages.size} pages`
            : `paragraph repeated on ${entry.pages.size} pages`,
          { evidence: key },
        ),
      );
  findings.push(...crossPageNearDuplicates(owners, options));
  return findings;
}

/**
 * Near-duplicates across routes are warnings: two routes describing related
 * services in similar words is worth a look, not a failed build. Exact
 * repeats are already reported above and are not compared again here.
 */
function crossPageNearDuplicates(
  owners: Map<string, { pages: Set<string>; shared: boolean }>,
  options: SiteQualityOptions,
): Finding[] {
  const entries = [...owners.entries()];
  const findings: Finding[] = [];
  entries.forEach(([left, leftEntry], index) => {
    for (const [right, rightEntry] of entries.slice(index + 1)) {
      const pages = new Set([...leftEntry.pages, ...rightEntry.pages]);
      const disjoint = [...leftEntry.pages].every((page) => !rightEntry.pages.has(page));
      if (pages.size < 2 || !disjoint) continue;
      const similarity = jaccard(left, right);
      if (similarity < options.nearDuplicateThreshold) continue;
      findings.push(
        makeFinding(
          [...pages].sort((a, b) => a.localeCompare(b)).join(","),
          "cross-page-near-duplicate-paragraph",
          "warn",
          `paragraphs on different routes are ${Math.round(similarity * 100)}% similar`,
          { evidence: `${left} ⟷ ${right}` },
        ),
      );
    }
  });
  return findings;
}

export interface SiteQualityReport {
  schema: typeof SITE_QUALITY_REPORT_SCHEMA;
  status: "PASS" | "FAIL" | "BLOCKED";
  target: string;
  business_name: string;
  pages: Array<{ path: string; status: number; words: number; floor: number; findings: number }>;
  summary: { pages: number; fail: number; warn: number; by_check: Record<string, number> };
  findings: Finding[];
  errors: string[];
}

export function buildReport(
  target: string,
  pages: PageModel[],
  options: SiteQualityOptions,
  errors: string[] = [],
): SiteQualityReport {
  const perPage = pages.map((page) => ({ page, findings: checkPage(page, options) }));
  const findings = [...perPage.flatMap((entry) => entry.findings), ...checkSite(pages, options)];
  const byCheck: Record<string, number> = {};
  for (const finding of findings) byCheck[finding.check] = (byCheck[finding.check] ?? 0) + 1;
  const fail = findings.filter((finding) => finding.severity === "fail").length;
  let status: SiteQualityReport["status"] = "PASS";
  if (errors.length || pages.length === 0) status = "BLOCKED";
  else if (fail) status = "FAIL";
  return {
    schema: SITE_QUALITY_REPORT_SCHEMA,
    status,
    target,
    business_name: options.businessName,
    pages: perPage.map(({ page, findings: pageFindings }) => ({
      path: page.path,
      status: page.status,
      words: wordCount(page.mainText),
      floor: floorFor(page.path, options.wordFloors, page),
      findings: pageFindings.length,
    })),
    summary: {
      pages: pages.length,
      fail,
      warn: findings.length - fail,
      by_check: byCheck,
    },
    findings,
    errors,
  };
}

/**
 * Verified contact facts of a spec: the SEO contract phone and any business
 * fact whose key names a phone, email or address. Spec-shaped input kept
 * loose so the CLI (raw YAML) and the pipeline (DomainSpec) share it.
 */
export function contactFactsFromSpec(spec: {
  seo_contract?: { phone?: unknown } | null;
  business_facts?: Record<string, unknown> | null;
}): string[] {
  const facts: string[] = [];
  const phone = spec.seo_contract?.phone;
  if (typeof phone === "string" && phone.trim()) facts.push(phone.trim());
  for (const [key, value] of Object.entries(spec.business_facts ?? {}))
    if (/phone|email|address/i.test(key) && typeof value === "string" && value.trim())
      facts.push(value.trim());
  return [...new Set(facts)];
}
