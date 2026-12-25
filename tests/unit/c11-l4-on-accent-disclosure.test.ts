// L9_META: layer=test, role=c11_l4_g6_g7_regression, status=active (SCE-GDR-02 L3 fix of L4-G6, L4-G7)
// L4-G6: text on the strong accent must stay readable on either scheme. L4-G7: a figure the spec
// marks fictional must render a disclosure whether or not it declares caption_detail. Both are
// checked against the templates (the owner) and against the committed QAP-v1 realization.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";

const ROOT = process.cwd();
const CSS = "templates/sce-gdr-02/src/styles/global.css.template";
const FIGURE = "templates/sce-gdr-02/src/components/Figure.astro.template";
const REALIZED = "realized/sce-gdr-02/quantumaipartners_com.v1";
const PRESENTATION = "semantic/sce-gdr-02/presentation/quantumaipartners_com.v1.presentation.yaml";
const SCHEMA = "schemas/presentation-spec.schema.json";
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const ON_ACCENT_SELECTORS = [".action-primary", '.active-pill-and-glyph [aria-current="page"]'];

/** WCAG 2.x relative luminance and contrast ratio of two #RRGGBB colours. */
const luminance = (hex: string) => {
  const channel = (index: number) => {
    const value = Number.parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** The custom property the selector's own rule colours its text with. */
const textProperty = (css: string, selector: string): string | undefined =>
  new RegExp(
    `(?:^|\\n)[^{}\\n]*${selector.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^{}]*\\{[^}]*?(?:^|[;{\\s])color:\\s*var\\(--([a-z-]+)\\)`,
  ).exec(css)?.[1];

type PageColours = (roles: Record<string, string>, scheme: string) => Record<string, string>;
const { pageColours } = (await import(join(ROOT, REALIZED, "src/lib/tones.ts"))) as {
  pageColours: PageColours;
};

test("L4-G6: on-accent text takes the colour chosen for the accent, in the template and realized", () => {
  for (const path of [CSS, `${REALIZED}/src/styles/global.css`])
    for (const selector of ON_ACCENT_SELECTORS)
      assert.equal(textProperty(read(path), selector), "color-on-action", `${path}: ${selector}`);
});

test("a diagram's step in hand stands on a tint of its ground, so its text keeps the text colour", () => {
  for (const path of [CSS, `${REALIZED}/src/styles/global.css`]) {
    const rule = /\n\.diagram-states \.current \{([^}]*)\}/.exec(read(path))?.[1] ?? "";
    assert.match(
      rule,
      /background: color-mix\(in srgb, var\(--color-accent\) 14%, var\(--color-ground\)\)/,
    );
    assert.equal(textProperty(read(path), ".diagram-states .current"), undefined, path);
  }
});

test("L4-G6: on-accent text is the ground on a light scheme, the text on a dark one, at 4.5:1", () => {
  const { palette } = parse(read(PRESENTATION)).visual_system;
  const palettes = [
    // The light palette the audit measured at 1.43:1 (QAP-v2, #435 at 943cbca).
    {
      scheme: "light",
      roles: { ground: "#FBF8F3", text: "#1C1A17", accent: "#3B2775", accent_strong: "#3B2775" },
      expected: "#FBF8F3",
    },
    {
      scheme: "dark",
      roles: { ground: "#0B0A12", text: "#F4F1FF", accent: "#6D4AE0", accent_strong: "#5B34D6" },
      expected: "#F4F1FF",
    },
    // QAP-v1's own palette, read from the committed spec.
    { scheme: palette.scheme, roles: palette.roles, expected: undefined },
    // A pale accent on a light page: the ground would be unreadable on it, so the text is taken.
    {
      scheme: "light",
      roles: { ground: "#FFFFFF", text: "#15181C", accent: "#F2C200", accent_strong: "#F2C200" },
      expected: "#15181C",
    },
  ] as { scheme: string; roles: Record<string, string>; expected?: string }[];
  for (const { scheme, roles, expected } of palettes) {
    const chosen =
      pageColours({ accent_soft: roles.accent ?? "", ...roles }, scheme)["color-on-action"] ?? "";
    if (expected) assert.equal(chosen, expected, `${scheme} ${roles.accent_strong}`);
    const ratio = contrast(chosen, roles.accent_strong ?? "");
    assert.ok(ratio >= 4.5, `${scheme}: ${chosen} on ${roles.accent_strong} is ${ratio}:1`);
  }
});

test("L4-G7: a fictional figure's disclosure is the closed OD-3 label when caption_detail is absent", () => {
  const label = "fictional illustrative example";
  const schema = JSON.parse(read(SCHEMA));
  assert.ok(
    JSON.stringify(schema).includes(`"${label}"`),
    "the label is in the schema's closed list",
  );
  for (const path of [FIGURE, `${REALIZED}/src/components/Figure.astro`]) {
    const source = read(path);
    assert.ok(
      source.includes(`figure.caption_detail ?? (figure.fictional ? "${label}" : undefined)`),
      `${path} derives the disclosure from fictional`,
    );
    assert.ok(source.includes("{captionDetail && <span"), `${path} renders the derived disclosure`);
    assert.ok(
      !source.includes("{figure.caption_detail &&"),
      `${path} no longer depends on the optional label`,
    );
  }
});

test("L4-G7: QAP-v1 has fictional figures without caption_detail, which now render a disclosure", () => {
  const figures: { fictional?: boolean; caption?: string; caption_detail?: string }[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      const record = node as Record<string, unknown>;
      if (record.figure) figures.push(record.figure as (typeof figures)[number]);
      Object.values(record).forEach(walk);
    }
  };
  walk(parse(read(PRESENTATION)));
  const fictional = figures.filter((figure) => figure.fictional === true);
  assert.ok(fictional.length > 0);
  for (const figure of fictional)
    assert.ok(figure.caption, "a fictional figure declares a caption");
  assert.ok(
    fictional.some((figure) => figure.caption_detail === undefined),
    "the fix covers at least one figure that relied on the optional label",
  );
});
