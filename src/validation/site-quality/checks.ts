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
// contact facts. Exempt from the cross-route rules only (D6a, shared
// bot-interop rule): sentences that reproduce a spec-authored fact verbatim.

import {
  controlLabelsForMatching,
  controlsAsBodyCopyMatches,
  countRenderedWords,
  crossClientLiteralsIn,
  FAQ_SECTION_RENDERER,
  FUNCTIONAL_SECTION_RENDERERS,
  internalComponentLabel,
  isBusinessNameHeading,
  matchesPlaceholderMarker,
  NO_REPEAT_RULE,
  normalizeRenderedText,
  type PageContentQualityRules,
  PLACEHOLDER_MARKERS,
  type PlaceholderMarker,
  RENDERED_CONTROL_LIMITS,
  RENDERED_CROSS_CLIENT_LITERALS,
  RENDERED_INTERNAL_LABEL_SHORT_COPY_MAX_WORDS,
  RENDERED_INTERNAL_LABELS,
  RENDERED_MAIN_TEXT_WORD_FLOORS,
  RENDERED_UTILITY_ROUTE_PREFIXES,
  type RouteClass,
  renderedWords,
  type SpecFactIndex,
  isTitleCaseRunOn as sharedIsTitleCaseRunOn,
  specFactIndex,
  WORD_FLOOR_WARN_RATIO,
  withoutSpecFactSentences,
  wordFloorVerdict,
} from "@quantum-l9/bot-interop";

import FINDING_RULES from "./finding-rules.json" with { type: "json" };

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
  | "required-faq-missing"
  | "faq-jsonld-mismatch"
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
  | "empty-title"
  | "empty-description"
  | "duplicate-title"
  | "duplicate-description"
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
  /**
   * The meta description, "" when the page has none. Absent on models that predate it; then neither
   * the title nor the description is judged as metadata.
   */
  description?: string;
  /** True when the page's robots meta keeps it out of search results. */
  noindex?: boolean;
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
  /**
   * Question/answer pairs the FAQ section renderer showed (`.faq__item`), in
   * document order; absent on models that predate it.
   */
  faqRendered?: FaqModel[];
  /** Raw text of each `application/ld+json` block the page delivered. */
  jsonLd?: string[];
}

export interface SiteQualityOptions {
  businessName: string;
  /**
   * Routes whose accepted plan places an FAQ section (route path, trailing
   * slash ignored). Such a route that renders no complete pair fails
   * required-faq-missing. Empty when nothing plans one (COPY, the CLI).
   */
  requiredFaqRoutes?: string[];
  /**
   * The primary navigation labels the assembled site is expected to render.
   * From the page-content contract when present; empty for a COPY build or the
   * standalone CLI. Used to recognize navigation labels even when a template's
   * DOM wrapper is not one of the extractor's known selectors.
   */
  primaryNavigationLabels: string[];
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
  /**
   * Spec-authored fact values the content request carried (the page-content
   * contract's verified business_facts). A sentence that reproduces one
   * verbatim is exempt from the cross-route duplicate rules (D6a), never from
   * the rules within a page. Absent, nothing is exempt.
   */
  specFacts?: string[];
  /** Template-artifact matchers; swappable for the shared bot-interop list (lane X-1). */
  templateArtifacts?: readonly TemplateArtifactPattern[];
  /**
   * Headings the accepted content contract authored, by route path and then
   * section_id (`authoredHeadingKey`). A section heading listed here is copy
   * the producer wrote for that section, not a renderer falling back to the
   * component name, even when it reads as that name. Absent (a COPY build,
   * the CLI) nothing is known to be authored and the rule applies in full.
   */
  authoredHeadings?: AuthoredHeadings;
}

/** Route path -> section_id -> the heading texts authored for that section. */
export type AuthoredHeadings = Record<string, Record<string, string[]>>;

/** The route key authored headings are filed under: a path without trailing slashes. */
export function authoredHeadingKey(path: string): string {
  let end = path.length;
  while (end > 1 && path[end - 1] === "/") end -= 1;
  return path.slice(0, end) || "/";
}

export interface WordFloors {
  home: number;
  utility: number;
  content: number;
  /** Route path prefixes that are utility pages (contact, thank-you, legal). */
  utilityPrefixes: string[];
}

/**
 * Every limit below is read from the shared rule set (bot-interop
 * content-rules, lane X-1), never restated here: the rendered checker and the
 * content producer are told the same numbers. A page-content contract's
 * quality_rules carry the same values per route (`optionsFromQualityRules`).
 */
export const DEFAULT_WORD_FLOORS: WordFloors = {
  ...RENDERED_MAIN_TEXT_WORD_FLOORS,
  utilityPrefixes: [...RENDERED_UTILITY_ROUTE_PREFIXES],
};

/** Literals observed leaking between client sites. Matched case-insensitively. */
export const DEFAULT_CROSS_CLIENT_LITERALS = [...RENDERED_CROSS_CLIENT_LITERALS];

/**
 * Section/component labels the factory uses internally. Visible in the rendered
 * page they mean a template printed its own bookkeeping instead of copy.
 */
export const DEFAULT_INTERNAL_LABELS = [...RENDERED_INTERNAL_LABELS];

export const DEFAULT_OPTIONS: Omit<SiteQualityOptions, "businessName"> = {
  primaryNavigationLabels: [],
  crossClientLiterals: DEFAULT_CROSS_CLIENT_LITERALS,
  internalLabels: DEFAULT_INTERNAL_LABELS,
  wordFloors: DEFAULT_WORD_FLOORS,
  maxImageBytes: 1_500_000,
  minDuplicateWords: NO_REPEAT_RULE.min_words,
  nearDuplicateThreshold: NO_REPEAT_RULE.near_duplicate_similarity,
  wordFloorWarnRatio: WORD_FLOOR_WARN_RATIO,
};

/**
 * Checker options from a page-content contract's quality_rules: the floor per
 * route class, the internal-label list and the no-repeat values the contract
 * carries, over `base`. Which class a page is in stays the checker's own
 * decision (`floorFor` also classifies a form-only page as utility by its
 * content), so a contract changes where a value comes from, never which value
 * a page is held to. Undefined or empty rules leave `base` as it is.
 */
export function optionsFromQualityRules<T extends Omit<SiteQualityOptions, "businessName">>(
  base: T,
  rules: PageContentQualityRules | undefined,
): T {
  const [first] = rules?.routes ?? [];
  if (!rules || !first) return base;
  const floors: Partial<Record<RouteClass, number>> = {};
  for (const route of rules.routes) floors[route.route_class] ??= route.main_text_word_floor;
  const labels = new Set<string>();
  for (const route of rules.routes) for (const label of route.internal_labels) labels.add(label);
  return {
    ...base,
    wordFloors: { ...base.wordFloors, ...floors },
    internalLabels: [...labels],
    primaryNavigationLabels: [...(rules.primary_navigation_labels ?? [])],
    minDuplicateWords: first.no_repeat.min_words,
    nearDuplicateThreshold: first.no_repeat.near_duplicate_similarity,
  };
}

/**
 * Template artifacts: the shared placeholder-marker list (bot-interop
 * PLACEHOLDER_MARKERS, each matched as whole tokens or as a whole rendered
 * value) plus two Website-Bot-only strengthenings that keep the rendered
 * protections the shared list does not carry: a value marker also matches as
 * the whole value after a label separator ("Price: undefined"), and
 * "[object Object]" matches anywhere, since only a template can print it.
 */
export type TemplateArtifactPattern = PlaceholderMarker;

export const DEFAULT_TEMPLATE_ARTIFACTS: readonly TemplateArtifactPattern[] = PLACEHOLDER_MARKERS;

/** The value after the last label separator, when the text has one. */
function valueAfterSeparator(text: string): string | undefined {
  const trimmed = text.trim();
  const at = Math.max(
    trimmed.lastIndexOf(":"),
    trimmed.lastIndexOf("|"),
    trimmed.lastIndexOf("•"),
    trimmed.lastIndexOf("·"),
  );
  return at === -1 ? undefined : trimmed.slice(at + 1).trim();
}

/** True when `text` carries `pattern` (shared rule plus the local strengthenings). */
export function matchesArtifact(text: string, pattern: TemplateArtifactPattern): boolean {
  if (matchesPlaceholderMarker(text, pattern)) return true;
  if (pattern.match !== "value") return false;
  if (pattern.marker === "[object Object]") return text.includes(pattern.marker);
  return valueAfterSeparator(text) === pattern.marker;
}

/** Rendered-text normalization: the shared converged rule (bot-interop D1). */
export function normalizeText(value: string): string {
  return normalizeRenderedText(value);
}

export function words(value: string): string[] {
  return renderedWords(value);
}

/** The shared word count (bot-interop countRenderedWords, the rendered method). */
export function wordCount(value: string): number {
  return countRenderedWords(value);
}

function shingles(value: string, size: number = NO_REPEAT_RULE.shingle_words): Set<string> {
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
 * punctuation ("Home Services About Us Contact Get A Free Quote"). The shared
 * predicate (bot-interop rendered-content-rules), which SEO-Bot runs on the
 * same text before it accepts a route.
 */
export function isTitleCaseRunOn(
  value: string,
  minWords: number = RENDERED_CONTROL_LIMITS.prose_run_on_min_words,
): boolean {
  return sharedIsTitleCaseRunOn(value, minWords);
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

/**
 * Why each rule's finding fails its criterion, and where a fix points. Kept as
 * data (finding-rules.json), one entry per CheckId; the unit suite asserts the
 * table covers every check.
 */
const RULES = FINDING_RULES as Readonly<Record<CheckId, { reason: string; direction: Direction }>>;

/** The finding rule table, for consumers and tests. */
export function findingRule(check: CheckId): { reason: string; direction: Direction } {
  return RULES[check];
}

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
  if (primaryNav && count > RENDERED_CONTROL_LIMITS.nav_label_max_words)
    add("nav-label-run-on", "fail", `navigation label has ${count} words`, control.text);
  else if (
    !control.inNav &&
    control.href === undefined &&
    count > RENDERED_CONTROL_LIMITS.button_label_max_words
  )
    add("button-label-run-on", "fail", `button label has ${count} words`, control.text);
  else if (isTitleCaseRunOn(control.text, RENDERED_CONTROL_LIMITS.control_run_on_min_words))
    add("run-on-text", "fail", "control text is a run-on of title-case labels", control.text);
}

/**
 * The old site's buttons pasted in as body copy: a paragraph that is mostly
 * this page's own control labels (shared predicate, bot-interop).
 */
function checkControlsAsCopy(page: PageModel, options: SiteQualityOptions, add: Add): void {
  // A service name or title that is also a link is authored semantic content,
  // not pasted navigation debris. Its own heading/label is the owner's proof
  // that the text belongs on the page; the duplicate-copy rules still judge a
  // paragraph that repeats it.
  const semantic = new Set(
    [...page.headings.map((heading) => heading.text), ...page.labels].map((text) =>
      normalizeRenderedText(text),
    ),
  );
  // The contract's primary navigation labels take the same exemption: a
  // service title authored as a heading is content, whether the label reached
  // this checker through the rendered control or through quality_rules.
  const labels = controlLabelsForMatching(
    [...page.controls.map((control) => control.text), ...options.primaryNavigationLabels].filter(
      (text) => !semantic.has(normalizeRenderedText(text)),
    ),
  );
  for (const paragraph of page.paragraphs) {
    const matched = controlsAsBodyCopyMatches(paragraph, labels);
    if (matched > 0)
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
  checkControlsAsCopy(page, options, add);
  for (const faq of page.faqs)
    if (!faq.answer.trim())
      add("empty-faq-answer", "fail", "FAQ question has no answer", faq.question);
  checkFaqFidelity(page, options, add);
  checkInternalLabels(page, options, add);
  const artifacts = options.templateArtifacts ?? DEFAULT_TEMPLATE_ARTIFACTS;
  for (const text of visibleStrings(page)) {
    const names = new Set(
      artifacts
        .filter((pattern) => matchesArtifact(text, pattern))
        .map((pattern) => `placeholder marker "${pattern.marker}"`),
    );
    for (const name of names) add("template-artifact-visible", "fail", name, text);
  }
}

/** A component name as it would read if printed: "service_area" → "service area". */
function componentText(component: string): string {
  return internalComponentLabel(component);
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
  const sectioned = new Map<string, number>();
  const authored = options.authoredHeadings?.[authoredHeadingKey(page.path)];
  for (const section of page.sections ?? []) {
    const texts = checkSectionLabels(page, section, authoredFor(authored, section), add);
    for (const text of texts) sectioned.set(text, (sectioned.get(text) ?? 0) + 1);
  }
  checkUnsectionedLabels(page, options, sectioned, add);
}

/** Short body copy (<= 4 words) rendered inside the given section. */
function sectionShortCopy(page: PageModel, section: SectionModel): string[] {
  return page.paragraphs.filter((text, index) => {
    const context = page.paragraphContext?.[index];
    return (
      wordCount(text) <= RENDERED_INTERNAL_LABEL_SHORT_COPY_MAX_WORDS &&
      context?.section === section.component &&
      (section.sectionId === undefined || context.sectionId === section.sectionId)
    );
  });
}

/**
 * The normalized heading texts the content contract authored for this rendered
 * section. Matched by section_id only: a section the renderer did not tag with
 * its id is not known to be authored.
 */
function authoredFor(
  route: Record<string, string[]> | undefined,
  section: SectionModel,
): Set<string> {
  if (!route || section.sectionId === undefined) return new Set();
  return new Set((route[section.sectionId] ?? []).map(normalizeText));
}

/**
 * The section-scoped rule for one section; returns every heading and label
 * text the section owns, so the list rule does not judge them again. A heading
 * the contract authored for this section is copy, never a leak; eyebrows and
 * short labels are judged regardless, since the template prints those.
 */
function checkSectionLabels(
  page: PageModel,
  section: SectionModel,
  authoredHeadings: Set<string>,
  add: Add,
): string[] {
  const labels = [...section.labels, ...sectionShortCopy(page, section)];
  const owned = [...section.headings, ...labels];
  const name = componentText(section.component);
  if (!name) return owned;
  const selector = sectionSelector({ section: section.component, sectionId: section.sectionId });
  const authored =
    authoredHeadings.has(name) ||
    section.headings.some((heading) => normalizeText(heading) !== name);
  const leaks = [
    ...labels.map((text) => ({
      text,
      detail: `section prints its component name "${section.component}" as a label`,
    })),
    ...(authored ? [] : section.headings).map((text) => ({
      text,
      detail: `section's only heading is its component name "${section.component}"`,
    })),
  ];
  const reported = new Set<string>();
  for (const { text, detail } of leaks) {
    if (normalizeText(text) !== name || reported.has(text)) continue;
    reported.add(text);
    add("internal-label-visible", "fail", detail, { evidence: text, selector });
  }
  return owned;
}

/** The label-list rule for headings, labels and short copy outside any known section. */
function checkUnsectionedLabels(
  page: PageModel,
  options: SiteQualityOptions,
  sectioned: Map<string, number>,
  add: Add,
): void {
  const internal = new Set(options.internalLabels.map(normalizeText));
  const shortCopy = page.paragraphs.filter(
    (paragraph) => wordCount(paragraph) <= RENDERED_INTERNAL_LABEL_SHORT_COPY_MAX_WORDS,
  );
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
  for (const heading of page.headings)
    if (isBusinessNameHeading(heading, options.businessName))
      add(
        "heading-equals-business-name",
        "fail",
        `H${heading.level} is only the business name outside the hero`,
        heading.text,
      );
  if (!page.headings.some((heading) => heading.level === 1)) add("no-h1", "fail", "page has no H1");
  if (page.description !== undefined) {
    if (!page.title.trim())
      add("empty-title", "fail", "page has no title", { selector: "head > title" });
    if (!page.description.trim())
      add("empty-description", "fail", "page has no meta description", {
        selector: 'meta[name="description"]',
      });
  }
  const count = wordCount(page.mainText);
  const floor = floorFor(page.path, options.wordFloors, page);
  const floorVerdict = wordFloorVerdict(count, floor, options.wordFloorWarnRatio);
  if (floorVerdict)
    add("word-count-floor", floorVerdict, `main content has ${count} words; floor is ${floor}`, {
      selector: "main",
    });
  for (const literal of crossClientLiteralsIn(
    `${page.title} ${page.fullText}`,
    options.crossClientLiterals,
    options.businessName,
  ))
    add("cross-client-literal", "fail", `another client's literal "${literal}" is rendered`);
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

const collapse = (value: string): string => value.replace(/\s+/g, " ").trim();

function hasType(node: Record<string, unknown>, type: string): boolean {
  const value = node["@type"];
  return Array.isArray(value) ? value.includes(type) : value === type;
}

function jsonLdNodes(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(jsonLdNodes);
  if (!value || typeof value !== "object") return [];
  const node = value as Record<string, unknown>;
  return [node, ...jsonLdNodes(node["@graph"])];
}

function textField(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return textField(value[0]);
  if (value && typeof value === "object") return textField((value as { text?: unknown }).text);
  return "";
}

/**
 * The FAQPage nodes a page's JSON-LD blocks describe, each as its question
 * and answer pairs (whitespace collapsed). A block that is not JSON is
 * reported, because what it says cannot be judged.
 */
export function faqPagesFromJsonLd(blocks: readonly string[]): {
  pages: FaqModel[][];
  unparseable: number;
} {
  const pages: FaqModel[][] = [];
  let unparseable = 0;
  for (const block of blocks) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(block);
    } catch {
      unparseable += 1;
      continue;
    }
    for (const node of jsonLdNodes(parsed)) {
      if (!hasType(node, "FAQPage")) continue;
      const entities = node.mainEntity;
      let list: unknown[] = [];
      if (Array.isArray(entities)) list = entities;
      else if (entities) list = [entities];
      pages.push(
        list.map((entity) => {
          const question = (entity ?? {}) as Record<string, unknown>;
          return {
            question: collapse(textField(question.name)),
            answer: collapse(textField(question.acceptedAnswer)),
          };
        }),
      );
    }
  }
  return { pages, unparseable };
}

function describePair(pair: FaqModel | undefined): string {
  return pair ? `${pair.question} | ${pair.answer}` : "(none)";
}

/**
 * Campaign 10 F-008: a page's FAQPage JSON-LD describes exactly the pairs the
 * page shows, in order, and a route the accepted plan gives an FAQ section
 * shows at least one complete pair. A FAQPage on a page that shows no FAQ is
 * cross-route leakage. A page that shows pairs and carries no FAQPage is not
 * judged here: a route may opt out of the schema.
 */
function checkFaqFidelity(page: PageModel, options: SiteQualityOptions, add: Add): void {
  if (page.faqRendered === undefined || page.jsonLd === undefined) return;
  const shown = page.faqRendered.map((faq) => ({
    question: collapse(faq.question),
    answer: collapse(faq.answer),
  }));
  const required = new Set((options.requiredFaqRoutes ?? []).map(authoredHeadingKey));
  if (required.has(authoredHeadingKey(page.path)) && shown.length === 0)
    add(
      "required-faq-missing",
      "fail",
      "the route plans an FAQ section but renders no complete question and answer",
    );
  // Fidelity is a product obligation on every build path: never a warning.
  const severity = "fail";
  const { pages, unparseable } = faqPagesFromJsonLd(page.jsonLd);
  if (unparseable > 0)
    add(
      "faq-jsonld-mismatch",
      severity,
      `${unparseable} JSON-LD block(s) are not valid JSON; FAQ structured data cannot be judged`,
    );
  if (pages.length === 0) return;
  if (pages.length > 1) {
    add("faq-jsonld-mismatch", severity, `${pages.length} FAQPage nodes on one page`);
    return;
  }
  const [described] = pages;
  if (shown.length === 0) {
    add(
      "faq-jsonld-mismatch",
      severity,
      "FAQPage JSON-LD on a page that shows no FAQ (cross-route leakage)",
      described[0]?.question ?? "",
    );
    return;
  }
  const length = Math.max(shown.length, described.length);
  for (let index = 0; index < length; index += 1) {
    const visible = shown[index];
    const schema = described[index];
    if (visible?.question === schema?.question && visible?.answer === schema?.answer && visible)
      continue;
    add(
      "faq-jsonld-mismatch",
      severity,
      `FAQPage pair ${index + 1} differs from the pair the page shows (${shown.length} shown, ${described.length} described)`,
      `shown: ${describePair(visible)} ⟷ schema: ${describePair(schema)}`,
    );
    return;
  }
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
const SHARED_LINE_SECTIONS = new Set<string>([
  ...FUNCTIONAL_SECTION_RENDERERS,
  FAQ_SECTION_RENDERER,
]);

/**
 * Cross-page checks: the same body copy pasted onto several routes fails.
 * A line every occurrence of which renders in a functional section (cta,
 * final_cta, contact_form, service_area) or the FAQ renderer is a warning;
 * template-owned static copy is not compared at all, and a sentence that
 * reproduces a spec-authored fact verbatim (options.specFacts) is left out of
 * the comparison (D6a).
 */
export function checkSite(pages: PageModel[], options: SiteQualityOptions): Finding[] {
  const owners = new Map<string, { pages: Set<string>; shared: boolean }>();
  const facts: SpecFactIndex = specFactIndex(options.specFacts ?? []);
  for (const page of pages) {
    for (const { text, context } of comparableParagraphs(page, options)) {
      // D6a: a spec-authored fact may appear on several routes; only the
      // sentences the copy itself wrote are compared across routes.
      const key = normalizeText(withoutSpecFactSentences(text, facts));
      if (wordCount(key) < options.minDuplicateWords) continue;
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
  findings.push(...sharedMetadata(pages, "title", "duplicate-title"));
  findings.push(...sharedMetadata(pages, "description", "duplicate-description"));
  return findings;
}

/**
 * Two pages a search engine may index under one title or one description compete with each other in
 * its results (the rule the Campaign 15 L5 gap probe measured). A noindex page is in no result list.
 * It is a warning, as it is in SEO-Bot, which writes the copy: a build that has paid for its content
 * is not refused for it.
 */
function sharedMetadata(
  pages: PageModel[],
  field: "title" | "description",
  check: "duplicate-title" | "duplicate-description",
): Finding[] {
  const owners = new Map<string, { text: string; paths: string[] }>();
  for (const page of pages) {
    if (page.description === undefined || page.noindex === true || isHttpError(page.status))
      continue;
    const text = collapse(page[field] ?? "");
    if (!text) continue;
    const key = text.toLowerCase();
    const entry = owners.get(key) ?? { text, paths: [] };
    entry.paths.push(page.path);
    owners.set(key, entry);
  }
  return [...owners.values()]
    .filter((entry) => entry.paths.length > 1)
    .map((entry) =>
      makeFinding(
        [...entry.paths].sort((a, b) => a.localeCompare(b)).join(","),
        check,
        "warn",
        `${entry.paths.length} indexable pages share one ${field}`,
        { evidence: entry.text },
      ),
    );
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
