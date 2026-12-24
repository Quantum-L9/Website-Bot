// L9_META: layer=test, role=c12_rendered_layout_checks, status=active, version=1.0.0
//
// Campaign 12: the rendered-layout checks are pure over a measured LayoutModel. Each
// defect class the Campaign 11 review found by eye (WB-1 P3-01, P3-07, P3-11, P3-12) has a
// positive model that must produce exactly its finding and a negative model that must not.

import assert from "node:assert/strict";
import test from "node:test";
import {
  buildLayoutReport,
  checkBrandMarkVisible,
  checkDecorativeOverText,
  checkFontNotShipped,
  checkHalfEmptySection,
  checkLabelTruncated,
  checkLogoClipped,
  checkNavLabelIsSiteName,
  checkOverlayOverText,
  checkVerticalGapExcess,
  DEFAULT_LAYOUT_OPTIONS,
  type LayoutModel,
  type LayoutOptions,
  normalizeFamily,
} from "../../src/validation/rendered-layout/checks.js";

const OPTIONS: LayoutOptions = { ...DEFAULT_LAYOUT_OPTIONS, businessName: "Acme Works" };

const model = (overrides: Partial<LayoutModel> = {}): LayoutModel => ({
  route: "/",
  viewport: { name: "desktop", width: 1440, height: 900 },
  textBoxes: [
    {
      selector: "p.lede",
      text: "We build things.",
      rect: { x: 100, y: 400, width: 600, height: 40 },
    },
  ],
  decorations: [],
  labels: [],
  marks: [],
  bands: [],
  fonts: [],
  fontFaces: [],
  ...overrides,
});

void test("decorative-over-text: a border edge striking copy fails; a filled ground holding copy and a clear edge pass", () => {
  const strike = model({
    decorations: [
      {
        selector: ".horizon",
        rect: { x: 0, y: 410, width: 1440, height: 300 },
        paint: [{ x: 0, y: 410, width: 1440, height: 1 }],
        filled: false,
        containsText: false,
      },
    ],
  });
  const findings = checkDecorativeOverText(strike, OPTIONS);
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.selector, ".horizon");
  assert.equal(findings[0]?.severity, "fail");

  const ground = model({
    decorations: [
      {
        selector: ".panel",
        rect: { x: 0, y: 300, width: 1440, height: 300 },
        paint: [{ x: 0, y: 300, width: 1440, height: 300 }],
        filled: true,
        containsText: true,
      },
    ],
  });
  assert.deepEqual(checkDecorativeOverText(ground, OPTIONS), []);

  const clear = model({
    decorations: [
      {
        selector: ".rule",
        rect: { x: 0, y: 700, width: 1440, height: 1 },
        paint: [{ x: 0, y: 700, width: 1440, height: 1 }],
        filled: false,
        containsText: false,
      },
    ],
  });
  assert.deepEqual(checkDecorativeOverText(clear, OPTIONS), []);
});

void test("logo-clipped: a cropped or distorted mark fails; an undistorted, uncropped mark passes", () => {
  const mark = {
    selector: "img.logo",
    naturalWidth: 400,
    naturalHeight: 100,
    rect: { x: 10, y: 10, width: 160, height: 40 },
    cropped: false,
    cropReason: null,
  };
  assert.deepEqual(checkLogoClipped(model({ marks: [mark] }), OPTIONS), []);
  const cropped = checkLogoClipped(
    model({ marks: [{ ...mark, cropped: true, cropReason: "border-radius 50%" }] }),
    OPTIONS,
  );
  assert.equal(cropped.length, 1);
  assert.match(cropped[0]?.detail ?? "", /border-radius 50%/);
  const squashed = checkLogoClipped(
    model({ marks: [{ ...mark, rect: { x: 10, y: 10, width: 80, height: 40 } }] }),
    OPTIONS,
  );
  assert.equal(squashed.length, 1);
  assert.match(squashed[0]?.detail ?? "", /aspect ratio distorted/);
});

void test("vertical-gap-excess: a gap over the limit outside the fold warns; fold gaps and small gaps do not", () => {
  const limit = OPTIONS.maxGapPx({ width: 1440, height: 900 });
  assert.equal(limit, 225);
  const findings = checkVerticalGapExcess(
    model({
      bands: [
        { top: 0, bottom: 100, section: 0 },
        { top: 600, bottom: 800, section: 0 }, // 500 px inside the fold: composition
        { top: 900, bottom: 1200, section: 1 }, // 100 px: fine
        { top: 1600, bottom: 1700, section: 2 }, // 400 px: excess
      ],
    }),
    OPTIONS,
  );
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.severity, "warn");
  assert.equal(findings[0]?.measurements.gap_px, 400);
  assert.equal(findings[0]?.selector, "main section:nth-of-type(3)");
});

void test("label-truncated and nav-label-is-site-name: measured from the label box and its text", () => {
  const labels = [
    {
      selector: "summary span",
      text: "Menu CRM Transformation",
      scrollWidth: 323,
      clientWidth: 115,
      navigation: true,
    },
    { selector: "a.cta", text: "Contact", scrollWidth: 80, clientWidth: 80, navigation: false },
    { selector: "nav a", text: "Acme  Works", scrollWidth: 90, clientWidth: 90, navigation: true },
    {
      selector: "footer a",
      text: "Acme Works",
      scrollWidth: 90,
      clientWidth: 90,
      navigation: false,
    },
  ];
  const truncated = checkLabelTruncated(model({ labels }));
  assert.deepEqual(
    truncated.map((f) => f.selector),
    ["summary span"],
  );
  const named = checkNavLabelIsSiteName(model({ labels }), OPTIONS);
  assert.deepEqual(
    named.map((f) => f.selector),
    ["nav a"],
  );
  // The brand's own link home carries the name by right; the list of routes does not.
  const brand = { ...labels[2], selector: "a.nav-home", brand: true } as (typeof labels)[number];
  assert.deepEqual(checkNavLabelIsSiteName(model({ labels: [brand] }), OPTIONS), []);
});

void test("font-not-shipped: a named family without @font-face fails once; generic and shipped families pass", () => {
  assert.equal(normalizeFamily('"Space Grotesk"'), "space grotesk");
  const findings = checkFontNotShipped(
    model({
      fonts: [
        { role: "body", family: "Inter" },
        { role: "heading", family: '"Space Grotesk"' },
        { role: "statement", family: '"Space Grotesk"' },
        { role: "caption", family: "system-ui" },
      ],
      fontFaces: ["Inter"],
    }),
  );
  assert.deepEqual(
    findings.map((f) => f.selector),
    ["heading"],
  );
});

void test("report: FAIL on a fail finding, PASS on warnings alone, NOT_RUN on no model or a probe error", () => {
  const warnOnly = model({
    bands: [
      { top: 0, bottom: 100, section: 0 },
      { top: 900, bottom: 1000, section: 1 },
    ],
  });
  const pass = buildLayoutReport([warnOnly], OPTIONS);
  assert.equal(pass.status, "PASS");
  assert.equal(pass.counts["vertical-gap-excess"], 1);
  const fail = buildLayoutReport(
    [warnOnly, model({ fonts: [{ role: "body", family: "Inter" }] })],
    OPTIONS,
  );
  assert.equal(fail.status, "FAIL");
  assert.equal(buildLayoutReport([], OPTIONS).status, "NOT_RUN");
  assert.equal(buildLayoutReport([warnOnly], OPTIONS, ["page / timed out"]).status, "NOT_RUN");
});

void test("overlay-over-text: positioned content lying on copy it does not hold fails; its own copy and a clear overlay pass", () => {
  const pill = {
    selector: "nav.pill",
    position: "sticky",
    rect: { x: 80, y: 380, width: 800, height: 48 },
    ownText: [] as number[],
  };
  const covering = model({ overlays: [pill] });
  const findings = checkOverlayOverText(covering, OPTIONS);
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.check, "overlay-over-text");
  assert.equal(findings[0]?.severity, "fail");
  assert.match(findings[0]?.detail ?? "", /sticky nav\.pill covers "We build things\."/);

  // The same box holding that copy is not an overlap.
  const holding = model({
    overlays: [{ ...pill, ownText: [0] }],
  });
  assert.deepEqual(checkOverlayOverText(holding, OPTIONS), []);

  const clear = model({
    overlays: [{ ...pill, rect: { x: 80, y: 500, width: 800, height: 48 } }],
  });
  assert.deepEqual(checkOverlayOverText(clear, OPTIONS), []);
  // A model measured before overlays existed has nothing to judge.
  assert.deepEqual(checkOverlayOverText(model(), OPTIONS), []);
});

void test("brand-mark-invisible: a mark its ground swallows fails; a visible one and one never measured do not", () => {
  const mark = (visibleShare?: number) =>
    model({
      marks: [
        {
          selector: "a.nav-home > img",
          naturalWidth: 400,
          naturalHeight: 400,
          rect: { x: 0, y: 0, width: 26, height: 26 },
          cropped: false,
          cropReason: null,
          ...(visibleShare === undefined ? {} : { visibleShare }),
        },
      ],
    });
  const [finding, ...rest] = checkBrandMarkVisible(mark(0), OPTIONS);
  assert.deepEqual(rest, []);
  assert.equal(finding?.severity, "fail");
  assert.match(finding?.detail ?? "", /0\.0% of the mark's pixels stand out/);
  assert.equal(checkBrandMarkVisible(mark(0.049), OPTIONS).length, 1);
  assert.deepEqual(checkBrandMarkVisible(mark(0.05), OPTIONS), []);
  assert.deepEqual(checkBrandMarkVisible(mark(), OPTIONS), []);
  assert.equal(buildLayoutReport([mark(0)], OPTIONS).status, "FAIL");
});

void test("half-empty-section: squeezed copy fails on a phone only, an empty column on a desktop only", () => {
  const at = (viewport: LayoutModel["viewport"], textWidth: number, occupied: boolean[]) =>
    model({
      viewport,
      columns: [
        {
          section: 2,
          selector: "section.explain",
          left: 0,
          width: 300,
          running: [
            { selector: "p", text: "Copy", rect: { x: 0, y: 0, width: textWidth, height: 60 } },
          ],
          grids: [
            {
              selector: "div.section-body",
              columns: occupied.map((filled, index) => ({
                x: index * 100,
                y: 0,
                width: 100,
                height: 200,
                occupied: filled,
              })),
            },
          ],
        },
      ],
    });
  const phone = { name: "mobile", width: 390, height: 844 };
  const desktop = { name: "desktop", width: 1440, height: 900 };
  const found = (subject: LayoutModel) =>
    checkHalfEmptySection(subject, OPTIONS).map((finding) => finding.detail);
  assert.match(found(at(phone, 132, [true, false])).join(), /^section 3: "Copy" has 44%/);
  assert.deepEqual(found(at(phone, 210, [true, false])), []);
  assert.match(found(at(desktop, 132, [true, false])).join(), /1 of the 2 columns .*\(50%/);
  assert.deepEqual(found(at(desktop, 132, [true, true])), []);
  // The two outer columns of a centred one are its margins; the same two of four are not.
  assert.deepEqual(found(at(desktop, 132, [false, true, false])), []);
  assert.equal(found(at(desktop, 132, [false, true, true])).length, 1);
  assert.equal(found(at(desktop, 132, [true, false, false])).length, 1);
  // A model measured before columns existed has nothing to judge.
  assert.deepEqual(found(model({ viewport: phone })), []);
});
