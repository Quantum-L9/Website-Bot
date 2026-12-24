// L9_META: layer=validation, role=rendered_layout_checks, status=active, version=1.0.0
//
// Deterministic rendered-layout checks (Campaign 12). They judge the geometry a real
// browser rendered, not the source: the Campaign 11 review found a clipped logo, a
// decorative arc striking through copy, 300-400 px empty bands between sections, a
// truncated mobile nav label and fonts that never ship (WB-1 P3-01..P3-12, MC-A318
// D3/D7/D8) only by eye. Each check here turns one of those defect classes into a
// measured finding with the route, viewport, selector and measurement that produced it.
//
// The functions are pure over a LayoutModel (probe.ts measures it in Chromium), so the
// same model always gives the same findings. A check never repairs the subject, and a
// measurement the probe could not take is reported as such, never as a pass
// (L9-UNKNOWN-001, L9-VALIDATION-001).

export const RENDERED_LAYOUT_REPORT_SCHEMA = "website-bot.rendered-layout-report/v1" as const;

export type LayoutCheckId =
  | "decorative-over-text"
  | "overlay-over-text"
  | "content-lost"
  | "logo-clipped"
  | "brand-mark-invisible"
  | "half-empty-section"
  | "vertical-gap-excess"
  | "label-truncated"
  | "navigation-off-screen"
  | "action-off-screen"
  | "nav-label-is-site-name"
  | "font-not-shipped";

export const LAYOUT_CHECK_IDS: readonly LayoutCheckId[] = [
  "decorative-over-text",
  "overlay-over-text",
  "content-lost",
  "logo-clipped",
  "brand-mark-invisible",
  "half-empty-section",
  "vertical-gap-excess",
  "label-truncated",
  "navigation-off-screen",
  "action-off-screen",
  "nav-label-is-site-name",
  "font-not-shipped",
];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextBox {
  selector: string;
  text: string;
  rect: Rect;
}

export interface Decoration {
  selector: string;
  /** The element's border box. */
  rect: Rect;
  /**
   * What it paints, clipped by every overflow-clipping ancestor: the whole box when it has
   * a fill (background, image, svg), otherwise only its border edges (an arc, a rule).
   */
  paint: Rect[];
  filled: boolean;
  /** True when a filled decoration wholly holds a text box: a ground behind copy. */
  containsText: boolean;
}

export interface Overlay {
  selector: string;
  /** Computed position: sticky or absolute (fixed bars are not measured). */
  position: string;
  rect: Rect;
  /** Indexes into textBoxes of the copy the overlay holds or is held by. */
  ownText: number[];
}

/** Content the page holds and a visitor cannot see at rest. */
export interface LostContent {
  selector: string;
  /** Empty for a figure or a picture. */
  text: string;
  /** collapsed: no size. off_screen: past a side of the screen. cut: its own box clips it.
   * covered: something painted stands over it. */
  reason: "collapsed" | "off_screen" | "cut" | "covered";
  rect: Rect;
}

export interface LabelBox {
  selector: string;
  text: string;
  scrollWidth: number;
  clientWidth: number;
  /** True for primary-navigation, dock and footer route links. */
  navigation: boolean;
  /** The brand's own link home, which stands apart from the list of routes and carries its name. */
  brand?: boolean;
}

export interface MarkImage {
  selector: string;
  naturalWidth: number;
  naturalHeight: number;
  rect: Rect;
  /** True when the image or an ancestor below the section crops it (radius, clip-path, overflow). */
  cropped: boolean;
  cropReason: string | null;
  /**
   * Share of the mark's pixels that stand out from the ground behind them, read from screenshots
   * (probe.ts visibleShare); absent in a model measured before the check existed.
   */
  visibleShare?: number;
}

/** A link or button that ends outside the screen at one size of it. */
export interface ScreenOverrun {
  width: number;
  height: number;
  selector: string;
  text: string;
  left: number;
  right: number;
  /** Given where scrolling the page cannot bring it back: an open menu of a bar that stays put. */
  top?: number;
  bottom?: number;
}

/** How one section of main uses its width, in document coordinates. */
export interface SectionColumns {
  /** Index of the section; 0 is the fold. */
  section: number;
  selector: string;
  /** Left edge and width of the section's content box. */
  left: number;
  width: number;
  /** Running text: paragraphs, list items, quotations and answers of two lines or more. */
  running: TextBox[];
  /** Every grid of two or more columns, and whether anything visible stands in each column. */
  grids: { selector: string; columns: (Rect & { occupied: boolean })[] }[];
}

export interface ContentBand {
  /** Top and bottom of one rendered content unit inside main, in document coordinates. */
  top: number;
  bottom: number;
  /** Index of the section the unit belongs to; 0 is the fold. */
  section: number;
}

export interface FontUse {
  /** Element role the family was read from: body, heading, statement. */
  role: string;
  /** First family of the computed font-family stack. */
  family: string;
}

export interface LayoutModel {
  route: string;
  viewport: { name: string; width: number; height: number };
  textBoxes: TextBox[];
  decorations: Decoration[];
  /** Positioned content; absent in a model measured before the overlay check existed. */
  overlays?: Overlay[];
  /** Absent in a model measured before the check existed. */
  lost?: LostContent[];
  labels: LabelBox[];
  /** Navigation entries off the screen, its menu closed and open; absent where not tried. */
  navigation?: ScreenOverrun[];
  /** Calls to action of the page's own content off the screen; absent where not tried. */
  actions?: ScreenOverrun[];
  marks: MarkImage[];
  bands: ContentBand[];
  /** Absent in a model measured before the column check existed. */
  columns?: SectionColumns[];
  fonts: FontUse[];
  /** Families declared by an @font-face rule the document loaded (document.fonts). */
  fontFaces: string[];
}

export interface LayoutFinding {
  check: LayoutCheckId;
  severity: "fail" | "warn";
  route: string;
  viewport: string;
  selector: string;
  detail: string;
  measurements: Record<string, number>;
}

export interface LayoutOptions {
  businessName: string;
  /** Smallest overlap, in px on both axes, that counts as a decoration crossing text. */
  minOverlapPx: number;
  /** Largest acceptable empty vertical band between content units outside the fold. */
  maxGapPx: (viewport: { width: number; height: number }) => number;
  /** Largest acceptable distortion of a mark's aspect ratio, as a fraction. */
  maxAspectDistortion: number;
  /** Smallest share of a mark's pixels that must stand out from its ground. */
  minMarkVisibleShare: number;
  /** Widest viewport judged as a phone, and the smallest share of the content width its running text
   * may have. */
  phoneMaxWidthPx: number;
  minRunningTextShare: number;
  /** Narrowest viewport judged as a desktop, and the smallest share of a grid's width at which an
   * empty column is one the visitor sees. */
  desktopMinWidthPx: number;
  minEmptyColumnShare: number;
}

/** A pixel stands out when its contrast with the ground reaches this ratio. WCAG 1.4.11 asks 3:1 of
 * a whole graphic; a mark's thin strokes are blended with their ground at small sizes, so a single
 * pixel is asked for half of that. */
export const MARK_PIXEL_CONTRAST = 1.5;

export const DEFAULT_LAYOUT_OPTIONS: Omit<LayoutOptions, "businessName"> = {
  minOverlapPx: 4,
  // A quarter of the viewport height, never less than 200 px: an empty band taller than
  // that reads as a broken page on both desktop and phone (P3-12 measured 300-400 px).
  maxGapPx: (viewport) => Math.max(200, Math.round(viewport.height * 0.25)),
  maxAspectDistortion: 0.02,
  minMarkVisibleShare: 0.05,
  phoneMaxWidthPx: 600,
  minRunningTextShare: 0.7,
  desktopMinWidthPx: 1024,
  minEmptyColumnShare: 0.2,
};

const GENERIC_FAMILIES: ReadonlySet<string> = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "emoji",
  "math",
  "fangsong",
  "-apple-system",
  "blinkmacsystemfont",
]);

export function normalizeFamily(family: string): string {
  return family
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim()
    .toLowerCase();
}

export function overlap(a: Rect, b: Rect): { width: number; height: number } {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return { width: Math.max(0, width), height: Math.max(0, height) };
}

const round = (value: number): number => Math.round(value * 100) / 100;

/** A visible decorative element (aria-hidden, no text) painted across a line of copy. */
export function checkDecorativeOverText(
  model: LayoutModel,
  options: LayoutOptions,
): LayoutFinding[] {
  const findings: LayoutFinding[] = [];
  for (const decoration of model.decorations) {
    // A filled ground or panel that wholly holds the copy is a background, not a strike-through.
    if (decoration.filled && decoration.containsText) continue;
    let hit: { text: TextBox; width: number; height: number } | null = null;
    for (const paint of decoration.paint) {
      for (const text of model.textBoxes) {
        const area = overlap(paint, text.rect);
        if (
          area.width >= options.minOverlapPx &&
          area.height >= Math.min(options.minOverlapPx, paint.height, paint.width)
        ) {
          hit = { text, ...area };
          break;
        }
      }
      if (hit) break;
    }
    if (!hit) continue;
    findings.push({
      check: "decorative-over-text",
      severity: "fail",
      route: model.route,
      viewport: model.viewport.name,
      selector: decoration.selector,
      detail: `${decoration.selector} paints across "${hit.text.text.slice(0, 60)}" (${hit.text.selector})`,
      measurements: { overlap_width_px: round(hit.width), overlap_height_px: round(hit.height) },
    });
  }
  return findings;
}

/**
 * Positioned content (a sticky nav pulled over a section edge, an absolute badge) lying
 * on copy it does not hold, at rest. Campaign 12 found it when a tighter section rhythm
 * slid the next heading under the sticky navigation.
 */
export function checkOverlayOverText(model: LayoutModel, options: LayoutOptions): LayoutFinding[] {
  const findings: LayoutFinding[] = [];
  for (const overlay of model.overlays ?? []) {
    const own = new Set(overlay.ownText);
    let hit: { text: TextBox; width: number; height: number } | null = null;
    model.textBoxes.forEach((text, index) => {
      if (hit || own.has(index)) return;
      const area = overlap(overlay.rect, text.rect);
      if (area.width >= options.minOverlapPx && area.height >= options.minOverlapPx)
        hit = { text, ...area };
    });
    if (!hit) continue;
    const { text, width, height } = hit as { text: TextBox; width: number; height: number };
    findings.push({
      check: "overlay-over-text",
      severity: "fail",
      route: model.route,
      viewport: model.viewport.name,
      selector: overlay.selector,
      detail: `${overlay.position} ${overlay.selector} covers "${text.text.slice(0, 60)}" (${text.selector})`,
      measurements: { overlap_width_px: round(width), overlap_height_px: round(height) },
    });
  }
  return findings;
}

const LOST: Readonly<Record<LostContent["reason"], string>> = {
  collapsed: "is drawn without any size",
  off_screen: "stands past the side of the screen",
  cut: "is cut by its own box",
  covered: "is covered by something painted over it",
};

/**
 * Words, figures and pictures that are in the page and cannot be seen (the audit of the Campaign 16
 * vocabulary: a figure without a width, names cut by a diagram's box, copy under a picture, columns
 * past the edge of a phone). No other check reads these.
 */
export function checkContentLost(model: LayoutModel): LayoutFinding[] {
  return (model.lost ?? []).map(({ selector, text, reason, rect }) => ({
    check: "content-lost" as const,
    severity: "fail" as const,
    route: model.route,
    viewport: model.viewport.name,
    selector,
    detail: `${text ? `"${text.slice(0, 60)}" (${selector})` : selector} ${LOST[reason]}`,
    measurements: {
      left_px: round(rect.x),
      right_px: round(rect.x + rect.width),
      width_px: round(rect.width),
      height_px: round(rect.height),
    },
  }));
}

/** A brand mark shown cropped or distorted (P3-01: a round crop clipped the wordmark). */
export function checkLogoClipped(model: LayoutModel, options: LayoutOptions): LayoutFinding[] {
  const findings: LayoutFinding[] = [];
  for (const mark of model.marks) {
    const measurements: Record<string, number> = {};
    let reason: string | null = null;
    if (mark.cropped) reason = mark.cropReason ?? "cropped by its container";
    if (
      mark.naturalWidth > 0 &&
      mark.naturalHeight > 0 &&
      mark.rect.width > 0 &&
      mark.rect.height > 0
    ) {
      const natural = mark.naturalWidth / mark.naturalHeight;
      const rendered = mark.rect.width / mark.rect.height;
      const distortion = Math.abs(rendered - natural) / natural;
      measurements.aspect_distortion = round(distortion);
      if (distortion > options.maxAspectDistortion)
        reason ??= `aspect ratio distorted by ${(distortion * 100).toFixed(1)}%`;
    }
    if (!reason) continue;
    findings.push({
      check: "logo-clipped",
      severity: "fail",
      route: model.route,
      viewport: model.viewport.name,
      selector: mark.selector,
      detail: `${mark.selector}: ${reason}`,
      measurements,
    });
  }
  return findings;
}

/**
 * A brand mark its ground swallows: hardly a pixel of it differs from what lies behind it (a glowing
 * mark drawn on black, blended with `lighten` over a pale disc, rendered as an empty circle).
 */
export function checkBrandMarkVisible(model: LayoutModel, options: LayoutOptions): LayoutFinding[] {
  return model.marks
    .filter(
      (mark) => mark.visibleShare !== undefined && mark.visibleShare < options.minMarkVisibleShare,
    )
    .map((mark) => ({
      check: "brand-mark-invisible" as const,
      severity: "fail" as const,
      route: model.route,
      viewport: model.viewport.name,
      selector: mark.selector,
      detail: `${mark.selector}: ${((mark.visibleShare ?? 0) * 100).toFixed(1)}% of the mark's pixels stand out from their ground (at least ${options.minMarkVisibleShare * 100}%)`,
      measurements: {
        visible_share: round(mark.visibleShare ?? 0),
        limit_share: options.minMarkVisibleShare,
      },
    }));
}

/**
 * Copy squeezed into part of a phone's width, or a column a desktop section declares and leaves
 * empty. Two empty columns of one width either side of the content are its margins, not a half
 * nobody filled.
 */
export function checkHalfEmptySection(model: LayoutModel, options: LayoutOptions): LayoutFinding[] {
  const findings: LayoutFinding[] = [];
  const add = (selector: string, detail: string, measurements: Record<string, number>): void => {
    findings.push({
      check: "half-empty-section",
      severity: "fail",
      route: model.route,
      viewport: model.viewport.name,
      selector,
      detail,
      measurements,
    });
  };
  for (const section of model.columns ?? []) {
    if (model.viewport.width <= options.phoneMaxWidthPx && section.width > 0) {
      const narrowest = [...section.running].sort((a, b) => a.rect.width - b.rect.width)[0];
      const share = narrowest ? narrowest.rect.width / section.width : 1;
      if (narrowest && share < options.minRunningTextShare)
        add(
          section.selector,
          `section ${section.section + 1}: "${narrowest.text.slice(0, 60)}" has ${Math.round(share * 100)}% of the content width (at least ${options.minRunningTextShare * 100}%)`,
          { text_share: round(share), limit_share: options.minRunningTextShare },
        );
    }
    if (model.viewport.width < options.desktopMinWidthPx) continue;
    for (const grid of section.grids) {
      const total = grid.columns.reduce((sum, column) => sum + column.width, 0);
      const empty = grid.columns.filter(
        (column) => !column.occupied && column.width >= total * options.minEmptyColumnShare,
      );
      const margins =
        empty.length === 2 &&
        grid.columns.length > 2 &&
        empty[0] === grid.columns[0] &&
        empty[1] === grid.columns.at(-1) &&
        Math.abs((empty[0]?.width ?? 0) - (empty[1]?.width ?? 0)) <= 2;
      if (empty.length === 0 || margins) continue;
      const width = empty.reduce((sum, column) => sum + column.width, 0);
      add(
        grid.selector,
        `section ${section.section + 1}: ${empty.length} of the ${grid.columns.length} columns of ${grid.selector} stand empty (${Math.round((width / total) * 100)}% of its width)`,
        { empty_share: round(width / total), limit_share: options.minEmptyColumnShare },
      );
    }
  }
  return findings;
}

/** An empty vertical band between content units, outside the fold (P3-12 / D8). */
export function checkVerticalGapExcess(
  model: LayoutModel,
  options: LayoutOptions,
): LayoutFinding[] {
  const limit = options.maxGapPx(model.viewport);
  const bands = [...model.bands].sort((a, b) => a.top - b.top || a.bottom - b.bottom);
  const findings: LayoutFinding[] = [];
  let reach = Number.NEGATIVE_INFINITY;
  let reachSection = -1;
  for (const band of bands) {
    if (reach !== Number.NEGATIVE_INFINITY) {
      const gap = band.top - reach;
      // The fold may hold its content in a deliberately tall first screen; a gap that
      // starts and ends inside the fold is the fold's composition, not dead space.
      const inFold = reachSection === 0 && band.section === 0;
      if (gap > limit && !inFold)
        findings.push({
          check: "vertical-gap-excess",
          severity: "warn",
          route: model.route,
          viewport: model.viewport.name,
          selector: `main section:nth-of-type(${band.section + 1})`,
          detail: `${Math.round(gap)} px of empty space before section ${band.section + 1} (limit ${limit} px)`,
          measurements: { gap_px: Math.round(gap), limit_px: limit },
        });
    }
    if (band.bottom > reach) {
      reach = band.bottom;
      reachSection = band.section;
    }
  }
  return findings;
}

/** A navigation or action label cut off by its box (P3-11 mobile dock). */
export function checkLabelTruncated(model: LayoutModel): LayoutFinding[] {
  return model.labels
    .filter((label) => label.text.trim() !== "" && label.scrollWidth > label.clientWidth + 1)
    .map((label) => ({
      check: "label-truncated" as const,
      severity: "fail" as const,
      route: model.route,
      viewport: model.viewport.name,
      selector: label.selector,
      detail: `"${label.text.trim().slice(0, 60)}" needs ${label.scrollWidth} px, has ${label.clientWidth} px`,
      measurements: { scroll_width_px: label.scrollWidth, client_width_px: label.clientWidth },
    }));
}

/** The screens a page's navigation and actions are tried on, between and beyond its own viewports. */
export const OVERRUN_WIDTHS = [320, 833, 1024, 1280, 1600, 1920] as const;
/** A phone held sideways: the lowest screen an open menu must fit. */
export const LOW_SCREEN = { width: 640, height: 360 } as const;

/** One finding per screen size something stands off, naming what stands furthest off it. */
function offScreen(
  model: LayoutModel,
  check: "navigation-off-screen" | "action-off-screen",
  entries: readonly ScreenOverrun[],
): LayoutFinding[] {
  const across = ({ left, right, width }: ScreenOverrun) => Math.max(-left, right - width);
  const down = ({ top = 0, bottom = 0, height }: ScreenOverrun) => Math.max(-top, bottom - height);
  const over = (entry: ScreenOverrun) => Math.max(across(entry), down(entry));
  const worst = new Map<string, ScreenOverrun>();
  for (const entry of entries) {
    const size = `${entry.width}x${entry.height}`;
    const known = worst.get(size);
    if (!known || over(entry) > over(known)) worst.set(size, entry);
  }
  return [...worst].map(([size, entry]) => {
    const sideways = across(entry) >= down(entry);
    const [from = 0, to = 0] = sideways
      ? [entry.left, entry.right]
      : [entry.top ?? 0, entry.bottom ?? 0];
    return {
      check,
      severity: "fail",
      route: model.route,
      viewport: model.viewport.name,
      selector: entry.selector,
      detail: `on ${size} "${entry.text.slice(0, 60)}" stands from ${Math.round(from)} to ${Math.round(to)} px ${sideways ? "across" : "down"}`,
      measurements: {
        width_px: entry.width,
        height_px: entry.height,
        off_screen_px: Math.round(over(entry)),
      },
    };
  });
}

/** A navigation larger than its screen, its menu open or closed: some of it cannot be reached. */
export const checkNavigationOffScreen = (model: LayoutModel): LayoutFinding[] =>
  offScreen(model, "navigation-off-screen", model.navigation ?? []);

/** A call to action wider than the screen: its words are cut off, and the page may hide that. */
export const checkActionOffScreen = (model: LayoutModel): LayoutFinding[] =>
  offScreen(model, "action-off-screen", model.actions ?? []);

/** A route link labelled with the site's name instead of the route's (P3-11 / D7). */
export function checkNavLabelIsSiteName(
  model: LayoutModel,
  options: LayoutOptions,
): LayoutFinding[] {
  const name = options.businessName.replace(/\s+/g, " ").trim().toLowerCase();
  if (!name) return [];
  return model.labels
    .filter(
      (label) =>
        label.navigation &&
        !label.brand &&
        label.text.replace(/\s+/g, " ").trim().toLowerCase() === name,
    )
    .map((label) => ({
      check: "nav-label-is-site-name" as const,
      severity: "warn" as const,
      route: model.route,
      viewport: model.viewport.name,
      selector: label.selector,
      detail: `navigation link labelled with the site name "${options.businessName}"`,
      measurements: {},
    }));
}

/** A font family the styles ask for that no loaded @font-face supplies (P3-07 / D3). */
export function checkFontNotShipped(model: LayoutModel): LayoutFinding[] {
  const shipped = new Set(model.fontFaces.map(normalizeFamily));
  const seen = new Set<string>();
  const findings: LayoutFinding[] = [];
  for (const use of model.fonts) {
    const family = normalizeFamily(use.family);
    if (!family || GENERIC_FAMILIES.has(family) || shipped.has(family) || seen.has(family))
      continue;
    seen.add(family);
    findings.push({
      check: "font-not-shipped",
      severity: "fail",
      route: model.route,
      viewport: model.viewport.name,
      selector: use.role,
      detail: `${use.role} asks for "${use.family}" but no @font-face ships it; rendering falls back to the visitor's fonts`,
      measurements: {},
    });
  }
  return findings;
}

export function checkLayout(model: LayoutModel, options: LayoutOptions): LayoutFinding[] {
  return [
    ...checkDecorativeOverText(model, options),
    ...checkOverlayOverText(model, options),
    ...checkContentLost(model),
    ...checkLogoClipped(model, options),
    ...checkBrandMarkVisible(model, options),
    ...checkHalfEmptySection(model, options),
    ...checkVerticalGapExcess(model, options),
    ...checkLabelTruncated(model),
    ...checkNavigationOffScreen(model),
    ...checkActionOffScreen(model),
    ...checkNavLabelIsSiteName(model, options),
    ...checkFontNotShipped(model),
  ];
}

export interface RenderedLayoutReport {
  schema: typeof RENDERED_LAYOUT_REPORT_SCHEMA;
  status: "PASS" | "FAIL" | "NOT_RUN";
  routes: string[];
  viewports: string[];
  findings: LayoutFinding[];
  counts: Record<LayoutCheckId, number>;
  errors: string[];
}

export function buildLayoutReport(
  models: readonly LayoutModel[],
  options: LayoutOptions,
  errors: readonly string[] = [],
): RenderedLayoutReport {
  const findings = models.flatMap((model) => checkLayout(model, options));
  findings.sort(
    (a, b) =>
      a.check.localeCompare(b.check) ||
      a.route.localeCompare(b.route) ||
      a.viewport.localeCompare(b.viewport) ||
      a.selector.localeCompare(b.selector),
  );
  const counts = Object.fromEntries(LAYOUT_CHECK_IDS.map((id) => [id, 0])) as Record<
    LayoutCheckId,
    number
  >;
  for (const finding of findings) counts[finding.check] += 1;
  const status: RenderedLayoutReport["status"] =
    errors.length > 0 || models.length === 0
      ? "NOT_RUN"
      : findings.some((finding) => finding.severity === "fail")
        ? "FAIL"
        : "PASS";
  return {
    schema: RENDERED_LAYOUT_REPORT_SCHEMA,
    status,
    routes: [...new Set(models.map((model) => model.route))].sort(),
    viewports: [...new Set(models.map((model) => model.viewport.name))].sort(),
    findings,
    counts,
    errors: [...errors],
  };
}
