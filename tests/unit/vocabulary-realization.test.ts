// L9_META: layer=test, role=presentation_vocabulary_realization, status=active, version=1.0.0
//
// A value the presentation schema admits must do something. An author that picks a value which renders
// like its default is told it designed something it did not (Campaign 16, root cause 3). REALIZED says
// how each closed vocabulary reaches the page: this test fails when the schema gains a vocabulary that
// is not listed, or a value that has no rule, no scale entry and no code of its own. It also holds the
// colours of every tone to their contrast, and the two copies of the "Name: text" rule to each other.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";
import { validatePresentationSpec } from "../../scripts/generate-presentation-envelope.js";
import { namedItemTexts } from "../../src/campaigns/site-expectations.js";

const TEMPLATES = "templates/sce-gdr-02/src";
const SPECS = "semantic/sce-gdr-02/presentation";
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const css = read(`${TEMPLATES}/styles/global.css.template`);
const presentationSource = read(`${TEMPLATES}/lib/presentation.ts.template`);
const code = ["lib", "components", "components/capabilities", "layouts", "pages"]
  .flatMap((dir) =>
    readdirSync(join(TEMPLATES, dir))
      .filter((name) => name.endsWith(".template"))
      .map((name) => read(`${TEMPLATES}/${dir}/${name}`)),
  )
  .join("\n");
type Node = {
  enum?: unknown[];
  type?: string;
  $ref?: string;
  properties?: Record<string, Node>;
  items?: Node;
};
const schema = JSON.parse(read("schemas/presentation-spec.schema.json")) as Node & {
  $defs: Record<string, Node>;
};

/** Every closed vocabulary of the schema, by the path a specification writes it at. */
function vocabularies(node: Node, path: string[] = []): [string, string[]][] {
  const def = node.$ref ? schema.$defs[node.$ref.split("/").at(-1) ?? ""] : node;
  if (!def) return [];
  if (def.enum) return [[path.join("."), def.enum.map(String)]];
  return [
    ...Object.entries(def.properties ?? {}).flatMap(([key, child]) =>
      vocabularies(child, [...path, key]),
    ),
    ...(def.items ? vocabularies(def.items, path) : []),
  ];
}

type How =
  /** The value becomes a class of this prefix; `plain` values are what the page is without one. */
  | { class: string; plain?: string[] }
  /** The value is a key of a scale in lib/presentation.ts. */
  | { scale: string }
  /** The value is compared by name in a template. `plain` values are the other branch. */
  | { code: true; plain?: string[] }
  /** The value picks a colour, a picture, a capability or words; it has no look of its own. */
  | { reference: string };
const S = "routes.sections";
const REALIZED: Record<string, How> = {
  "visual_system.palette.scheme": { reference: "color-scheme, and the page's action (tones.ts)" },
  "visual_system.palette.text_emphasis": { class: "emphasis", plain: ["two_level"] },
  "visual_system.palette.rule_tone": { reference: "a palette role" },
  "visual_system.palette.focus_tone": { reference: "a palette role" },
  "visual_system.palette.rule_strength": { code: true },
  "visual_system.type.scale.base": { scale: "base" },
  "visual_system.type.scale.contrast": { scale: "contrast" },
  "visual_system.type.weight.display": { scale: "weight" },
  "visual_system.type.weight.statement": { scale: "weight" },
  "visual_system.type.tracking.display": { scale: "tracking" },
  "visual_system.type.tracking.eyebrow": { scale: "tracking" },
  "visual_system.type.eyebrow_case": { class: "eyebrow", plain: ["as_written"] },
  "visual_system.type.loading": { code: true, plain: ["faces_first"] },
  "visual_system.type.figures": { class: "figures", plain: ["proportional"] },
  "visual_system.space.gutter": { scale: "gutter" },
  "visual_system.space.content_width": { scale: "width" },
  "visual_system.space.default_rhythm": { class: "rhythm" },
  "visual_system.surfaces.separator": { class: "separator", plain: ["none"] },
  "visual_system.surfaces.radius": { scale: "radius" },
  "visual_system.brand_mark.ground": { class: "mark-ground", plain: ["none"] },
  "visual_system.brand_mark.name": { class: "nav-name", plain: ["small"] },
  "visual_system.motifs.glyph": { class: "motif-glyph", plain: ["none"] },
  "visual_system.motifs.field": { class: "motif-field", plain: ["none"] },
  "visual_system.motifs.horizon": { class: "motif-horizon", plain: ["none"] },
  "visual_system.imagery.medium": { reference: "the picture brief (ArtDirection.ts)" },
  "visual_system.imagery.light": { reference: "the picture brief (ArtDirection.ts)" },
  "visual_system.imagery.grade": { class: "imagery", plain: ["natural"] },
  "visual_system.motion.policy": { reference: "which scenes the validator admits" },
  "visual_system.motion.page_transition": { code: true, plain: ["none"] },
  "navigation.placement": { class: "nav", plain: [] },
  "navigation.material": { class: "nav", plain: ["solid"] },
  "navigation.active_state": { class: "active" },
  "navigation.narrow.pattern": { class: "nav-narrow", plain: ["disclosure"] },
  "navigation.narrow.label": { reference: "words the shell shows" },
  "footer.composition": { class: "footer", plain: ["name_and_contact"] },
  "footer.align": { class: "align", plain: ["start"] },
  "footer.tone": { class: "tone", plain: ["ground", "surface", "inverse", "accent"] },
  "actions.primary": { class: "action", plain: ["filled"] },
  "actions.secondary": { class: "action" },
  "actions.persistent": { code: true, plain: ["none"] },
  "actions.shape": { class: "actions", plain: ["pill"] },
  exclusions: { reference: "a declaration: compositions this shell has no way to draw" },
  "routes.fold": { code: true },
  [`${S}.intent`]: { reference: "the section's purpose, in data-intent" },
  [`${S}.tone`]: { reference: "GROUNDS in lib/tones.ts, below" },
  [`${S}.label`]: { reference: "words the shell shows" },
  [`${S}.rhythm`]: { class: "rhythm" },
  [`${S}.arrangement.layout`]: { class: "layout" },
  [`${S}.arrangement.align`]: { class: "align", plain: ["start"] },
  [`${S}.arrangement.ratio`]: { class: "ratio", plain: ["equal"] },
  [`${S}.arrangement.copy_side`]: { class: "copy", plain: ["start"] },
  [`${S}.arrangement.divider`]: { class: "divider", plain: ["none"] },
  [`${S}.hierarchy.focal`]: { class: "focal" },
  [`${S}.hierarchy.heading_scale`]: { class: "scale" },
  [`${S}.hierarchy.heading_role`]: { class: "role" },
  [`${S}.hierarchy.heading_treatment`]: { class: "treatment", plain: ["plain"] },
  [`${S}.hierarchy.measure`]: { class: "measure" },
  [`${S}.hierarchy.lede`]: { class: "lede", plain: ["normal"] },
  [`${S}.separator`]: { class: "rule", plain: ["none"] },
  [`${S}.ground.field`]: { class: "ground", plain: ["none"] },
  [`${S}.ground.light_x`]: { class: "light-x" },
  [`${S}.ground.light_y`]: { class: "light-y" },
  [`${S}.ground.intensity`]: { class: "ground" },
  [`${S}.mark.placement`]: { class: "mark", plain: ["above"] },
  [`${S}.mark.prominence`]: { class: "mark" },
  [`${S}.mark.narrow_placement`]: { class: "mark-narrow", plain: ["above"] },
  [`${S}.actions`]: { code: true, plain: ["none"] },
  [`${S}.block_roles.role`]: { class: "role", plain: ["pull_quote"] },
  [`${S}.list_style`]: { class: "list" },
  [`${S}.faq_presentation`]: { class: "faq" },
  [`${S}.figure.kind`]: { code: true, plain: ["diagram"] },
  [`${S}.figure.form`]: { class: "form", plain: ["network"] },
  [`${S}.figure.highlight`]: { code: true, plain: ["none"] },
  [`${S}.figure.annotations`]: { code: true, plain: ["none"] },
  [`${S}.figure.caption`]: { reference: "words the shell shows" },
  [`${S}.figure.caption_detail`]: { reference: "words the shell shows" },
  [`${S}.figure.skip_label`]: { reference: "words the shell shows" },
  [`${S}.figure.copy_relation`]: { class: "relation", plain: ["beside"] },
  [`${S}.figure.pacing`]: { class: "pacing" },
  [`${S}.figure.narrow.layout`]: { class: "figure-narrow", plain: ["figure_below_copy"] },
  [`${S}.figure.narrow.density`]: { class: "narrow", plain: ["full"] },
  [`${S}.image.role`]: { reference: "the picture the run delivers" },
  [`${S}.image.treatment`]: { class: "picture", plain: ["inset"] },
  [`${S}.image.narrow`]: { class: "picture-narrow", plain: ["stack", "cover"] },
  [`${S}.image.aspect`]: { class: "aspect", plain: ["natural"] },
  [`${S}.image.narrow_aspect`]: { class: "narrow-aspect" },
  [`${S}.image.focus`]: { class: "focus", plain: ["center"] },
  [`${S}.image.edge`]: { code: true, plain: ["column"] },
  [`${S}.image.overlap`]: { code: true, plain: ["none"] },
  [`${S}.image.frame`]: { class: "picture", plain: ["none"] },
  [`${S}.image.open`]: { code: true, plain: ["none"] },
  [`${S}.image.motif`]: { reference: "the picture brief (ArtDirection.ts)" },
  [`${S}.scene.layers.source`]: { code: true, plain: ["field"] },
  [`${S}.scene.layers.role`]: { reference: "the picture the run delivers" },
  [`${S}.scene.layers.depth`]: { class: "depth" },
  [`${S}.scene.motion.kind`]: { class: "scene", plain: ["parallax", "reveal", "kinetic"] },
  [`${S}.scene.motion.intensity`]: { class: "scene-intensity" },
  [`${S}.scene.fallback`]: { reference: "the one fallback there is" },
  [`${S}.responsive.narrow`]: { class: "narrow", plain: ["stack"] },
  [`${S}.responsive.align`]: { class: "narrow-align" },
};

/** The keys of one scale in lib/presentation.ts SCALE. */
const scaleKeys = (name: string) =>
  [
    ...(new RegExp(`\\b${name}: \\{([^}]*)\\}`).exec(presentationSource)?.[1] ?? "").matchAll(
      /(\w+):/g,
    ),
  ].map((match) => match[1]);

test("every value the schema admits reaches the page", () => {
  const all = vocabularies(schema);
  const dead: string[] = [];
  for (const [path, values] of all) {
    const how = REALIZED[path];
    if (!how) {
      dead.push(`${path}: not in REALIZED`);
      continue;
    }
    if ("reference" in how) continue;
    const plain = "plain" in how ? (how.plain ?? []) : [];
    for (const value of plain)
      if (!values.includes(value)) dead.push(`${path}: ${value} is not in the schema`);
    for (const value of values.filter((value) => !plain.includes(value))) {
      const token = value.replaceAll("_", "-");
      const live =
        "scale" in how
          ? scaleKeys(how.scale).includes(value)
          : "class" in how
            ? new RegExp(`\\.${how.class}-(${token}|${value})(?![\\w-])`).test(css)
            : code.includes(`"${value}"`);
      if (!live) dead.push(`${path}: ${value}`);
    }
  }
  assert.deepEqual(dead, []);
  const known = new Set(all.map(([path]) => path));
  assert.deepEqual(
    Object.keys(REALIZED).filter((path) => !known.has(path)),
    [],
    "REALIZED names a vocabulary the schema no longer has",
  );
});

async function tones() {
  const work = mkdtempSync(join(tmpdir(), "tones-"));
  try {
    const file = join(work, "tones.ts");
    writeFileSync(file, read(`${TEMPLATES}/lib/tones.ts.template`));
    return (await import(pathToFileURL(file).href)) as {
      contrast(a: string, b: string): number;
      scrimStrength(ground: string, text: string): number;
      toneColours(palette: Record<string, string>, tone: string): Record<string, string>;
      pageColours(palette: Record<string, string>, scheme: string): Record<string, string>;
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
const PALETTES = [
  ...readdirSync(SPECS)
    .filter((name) => name.endsWith(".presentation.yaml"))
    .map((name) => {
      const { visual_system } = parse(read(`${SPECS}/${name}`)) as {
        visual_system: { palette: { scheme: string; roles: Record<string, string> } };
      };
      return { name, ...visual_system.palette };
    }),
  // Mid-tone accents, pale and dark: the ones a fixed on-accent colour gets wrong.
  ...(["#F2C200", "#7FB069", "#E4572E", "#8A8A8A", "#00A6A6"] as const).map((accent) => ({
    name: `accent ${accent}`,
    scheme: "light",
    roles: {
      ground: "#FAFAF7",
      surface: "#ECEBE4",
      text: "#15181C",
      accent,
      accent_strong: accent,
      accent_soft: accent,
    },
  })),
];

test("text, labels and actions keep their contrast on every tone of every palette", async () => {
  const { contrast, toneColours } = await tones();
  const tonesOf = schema.$defs.tone?.enum as string[];
  for (const { name, roles } of PALETTES) {
    const grounds = tonesOf.map((tone) => {
      const at = `${name}, ${tone}`;
      const colours = toneColours(roles, tone);
      const on = (key: string, against = "color-ground") =>
        contrast(colours[key] ?? "", colours[against] ?? "");
      assert.ok(on("color-text") >= 4.5, `${at}: text ${on("color-text")}`);
      assert.ok(on("color-label") >= 4.5, `${at}: label ${on("color-label")}`);
      assert.ok(on("color-accent-strong") >= 3, `${at}: action ${on("color-accent-strong")}`);
      assert.ok(on("color-focus") >= 3, `${at}: focus ${on("color-focus")}`);
      assert.ok(on("color-on-action", "color-accent-strong") >= 4.5, `${at}: on action`);
      return colours["color-ground"];
    });
    assert.equal(new Set(grounds).size, tonesOf.length, `${name}: two tones share a ground`);
  }
});

test("the scrim over a picture keeps the copy readable on a black and on a white pixel", async () => {
  const { contrast, scrimStrength, toneColours } = await tones();
  const over = (ground: string, pixel: number, share: number) =>
    `#${[1, 3, 5]
      .map((at) => Number.parseInt(ground.slice(at, at + 2), 16) * share + pixel * (1 - share))
      .map((part) => Math.round(part).toString(16).padStart(2, "0"))
      .join("")}`;
  for (const { name, roles } of PALETTES)
    for (const tone of ["ground", "surface", "inverse", "accent"]) {
      const { "color-ground": ground = "", "color-text": text = "" } = toneColours(roles, tone);
      const share = scrimStrength(ground, text) / 100;
      for (const pixel of [0, 255]) {
        const ratio = contrast(text, over(ground, pixel, share));
        assert.ok(ratio >= 4.5, `${name}, ${tone}: ${ratio} over ${pixel}`);
      }
    }
});

test("the evaluator splits a named item exactly as the shell does", async () => {
  const source = /export function itemParts[\s\S]*?\n\}/.exec(presentationSource)?.[0] ?? "";
  const work = mkdtempSync(join(tmpdir(), "item-parts-"));
  try {
    writeFileSync(join(work, "parts.ts"), source);
    const { itemParts } = (await import(pathToFileURL(join(work, "parts.ts")).href)) as {
      itemParts(item: string): { name?: string; text: string };
    };
    for (const item of [
      "Connect: bring the records together.",
      "No name here",
      "See https://example.com/a",
      "Open at 9:30 on weekdays",
      "Really? Yes: always",
      "One: two: three",
      `${"long ".repeat(12)}: text`,
      "Trailing:",
    ]) {
      const { name, text } = itemParts(item);
      assert.deepEqual(namedItemTexts(item), name ? [name, text] : [], item);
      if (name) assert.equal(`${name}: ${text}`, item);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

type Spec = { routes: { sections: Record<string, unknown>[] }[] };
const showcase = () => parse(read(`${SPECS}/l9-showcase.v1.presentation.yaml`)) as Spec;
const errorsOf = (change: (network: Record<string, unknown>, spec: Spec) => void) => {
  const spec = showcase();
  const network = spec.routes[0]?.sections.find(
    (section) => (section.figure as { form?: string } | undefined)?.form === "network",
  );
  assert.ok(network);
  change(network, spec);
  return validatePresentationSpec(spec, schema).join("\n");
};

test("a diagram stands in for a list only when it holds the whole of it, in order", async () => {
  const source = /export function drawnList[\s\S]*?\n\}/.exec(presentationSource)?.[0] ?? "";
  const work = mkdtempSync(join(tmpdir(), "drawn-list-"));
  try {
    writeFileSync(
      join(work, "drawn.ts"),
      `type Figure = any; type ContentSection = any;\n${source.replaceAll("): { section: string; block: number } | undefined", "): any")}`,
    );
    const { drawnList } = (await import(pathToFileURL(join(work, "drawn.ts")).href)) as {
      drawnList(figure: object | undefined, sections: object[]): object | undefined;
    };
    const sections = [
      {
        section_id: "process",
        blocks: [{ kind: "paragraph" }, { kind: "steps", items: ["One: a", "Two: b"] }],
      },
    ];
    const steps = [0, 1].map((item) => ({ section: "process", item }));
    const whole = { kind: "diagram", form: "flow", states: ["one", "two"], steps };
    assert.deepEqual(drawnList(whole, sections), { section: "process", block: 1 });
    for (const other of [
      { ...whole, steps: [...steps].reverse() },
      { ...whole, steps: steps.slice(0, 1), states: ["one"] },
      { ...whole, form: "network" },
      { ...whole, copy_relation: "overlay" },
      { ...whole, scroll_linked: true },
      { ...whole, kind: "illustration" },
      undefined,
    ])
      assert.equal(drawnList(other, sections), undefined, JSON.stringify(other));
    // The shell then prints the figure in the list's place, and nowhere else.
    const section = read(`${TEMPLATES}/components/Section.astro.template`);
    assert.match(section, /semantics\.figure && !drawn && <Figure/);
    assert.match(section, /return <Figure [^>]*list=\{\{[^}]*items: block\.items \?\? \[\] \}\}/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("a drawing says only what the content and the declared edges say", () => {
  const figure = (section: Record<string, unknown>) => section.figure as Record<string, unknown>;
  assert.equal(
    errorsOf(() => {}),
    "",
  );
  assert.match(
    errorsOf((s) => delete figure(s).steps),
    /takes its words from the content its steps name/,
  );
  assert.match(
    errorsOf((s) => delete figure(s).edges),
    /declares its edges/,
  );
  assert.match(
    errorsOf((s) => (figure(s).form = "flow")),
    /only a network/,
  );
  assert.match(
    errorsOf(
      (s) => ((figure(s).edges as { to: string }[])[0] = { to: "nobody", from: "page" } as never),
    ),
    /edge names nobody/,
  );
  assert.match(
    errorsOf((s) => (figure(s).edges as unknown[]).pop()),
    /no edge joins page/,
  );
});

test("a picture treatment is refused where it cannot stand", () => {
  const withImage = (image: Record<string, unknown>, layout = "stack") =>
    errorsOf((section) => {
      delete section.figure;
      section.arrangement = { layout, align: "start" };
      section.image = { role: "hero", ...image };
    });
  assert.equal(withImage({ treatment: "backdrop", narrow: "cover" }), "");
  assert.equal(withImage({ treatment: "beside", edge: "bleed" }, "split"), "");
  assert.match(withImage({ treatment: "beside" }), /needs a split/);
  assert.match(
    withImage({ treatment: "inset", edge: "bleed" }),
    /edge belongs to a picture beside/,
  );
  assert.match(withImage({ treatment: "inset", narrow: "cover" }), /cover belongs to a backdrop/);
  assert.match(withImage({ treatment: "backdrop", aspect: "wide" }), /not an aspect/);
});

/** The drawings Network.astro makes of a graph: its frontmatter, run on its own. */
async function networkDrawings(states: string[], edges: [string, string][]) {
  const source = read(`${TEMPLATES}/components/Network.astro.template`).split(/^---$/m)[1] ?? "";
  const work = mkdtempSync(join(tmpdir(), "network-"));
  try {
    writeFileSync(
      join(work, "network.ts"),
      `export const run = (Astro: { props: any }) => {${source}\nreturn { drawings, ordered };\n};`,
    );
    const { run } = (await import(pathToFileURL(join(work, "network.ts")).href)) as {
      run(astro: { props: unknown }): {
        ordered: string[];
        drawings: {
          name: string;
          width: number;
          height: number;
          box: { width: number; height: number };
          at(state: string): { x: number; y: number };
          lines: { key: string; d: string }[];
        }[];
      };
    };
    return run({
      props: { id: "n", states, labels: states, edges: edges.map(([from, to]) => ({ from, to })) },
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

test("a network is ordered by its edges, and draws every edge clear of the boxes it passes", async () => {
  const graphs: Record<string, { states: string[]; edges: [string, string][]; first: string }> = {
    "against the order of the states": {
      states: ["a", "b", "c"],
      edges: [
        ["c", "b"],
        ["b", "a"],
      ],
      first: "c",
    },
    "an edge that passes a state": {
      states: ["a", "b", "c"],
      edges: [
        ["a", "b"],
        ["b", "c"],
        ["a", "c"],
      ],
      first: "a",
    },
    "a loop": {
      states: ["a", "b", "c"],
      edges: [
        ["a", "b"],
        ["b", "c"],
        ["c", "a"],
        ["b", "a"],
      ],
      first: "a",
    },
    "a hub": {
      states: ["h", "a", "b", "c", "d", "e", "f"],
      edges: ["a", "b", "c", "d", "e", "f"].map((leaf) => ["h", leaf] as [string, string]),
      first: "h",
    },
    "a chain of eight": {
      states: [..."abcdefgh"],
      edges: [..."abcdefg"].map((at, index) => [at, "bcdefgh"[index]] as [string, string]),
      first: "a",
    },
  };
  for (const [name, { states, edges, first }] of Object.entries(graphs)) {
    const { drawings, ordered } = await networkDrawings(states, edges);
    assert.equal(ordered[0], first, name);
    assert.ok(
      drawings.some((drawing) => drawing.name === "down"),
      `${name}: no drawing for a phone`,
    );
    for (const { name: way, width, height, box, at, lines } of drawings) {
      const where = `${name}, ${way}`;
      assert.deepEqual(
        lines.map((line) => line.key),
        edges.map(([from, to]) => `${from}>${to}`),
        where,
      );
      assert.equal(
        new Set(lines.map((line) => line.d)).size,
        lines.length,
        `${where}: shared path`,
      );
      for (const { key, d } of lines) {
        // Straight pieces only: the curve of the wide drawing joins neighbouring columns.
        if (d.includes("C")) continue;
        let [x, y] = (d.match(/^M ([\d.-]+) ([\d.-]+)/)?.slice(1) ?? []).map(Number) as [
          number,
          number,
        ];
        for (const [, axis, value] of d.matchAll(/([HV]) ([\d.-]+)/g)) {
          const [nx, ny] = axis === "H" ? [Number(value), y] : [x, Number(value)];
          for (const state of states) {
            const centre = at(state);
            const crosses =
              Math.min(x, nx) < centre.x + box.width / 2 - 1 &&
              Math.max(x, nx) > centre.x - box.width / 2 + 1 &&
              Math.min(y, ny) < centre.y + box.height / 2 - 1 &&
              Math.max(y, ny) > centre.y - box.height / 2 + 1;
            assert.ok(!crosses, `${where}: ${key} runs behind ${state}`);
          }
          [x, y] = [nx, ny];
          assert.ok(x >= 0 && x <= width && y >= 0 && y <= height, `${where}: ${key} leaves`);
        }
      }
    }
  }
});

test("a specification that would hide or cover content is refused", () => {
  const base = parse(read(`${SPECS}/l9-showcase.v1.presentation.yaml`)) as {
    visual_system: { palette: { roles: Record<string, string> }; motion: Record<string, string> };
    routes: { sections: Record<string, unknown>[] }[];
  };
  const refused = (change: (spec: typeof base) => void) => {
    const spec = structuredClone(base);
    change(spec);
    return validatePresentationSpec(spec, schema as never).join("\n");
  };
  assert.equal(
    refused(() => {}),
    "",
  );
  const split = { layout: "split", align: "start" };
  const pictured = (at: number, image: Record<string, string>, arrangement = split) =>
    refused((spec) => {
      const section = spec.routes[0]?.sections[at] as Record<string, unknown>;
      for (const key of ["figure", "scene"]) delete section[key];
      Object.assign(section, { image: { role: "service", ...image }, arrangement });
    });
  assert.equal(pictured(2, { treatment: "beside", overlap: "previous" }), "");
  assert.match(pictured(2, { treatment: "inset", overlap: "previous" }), /overlaps/);
  assert.match(pictured(2, { treatment: "backdrop", overlap: "previous" }), /overlaps/);
  assert.match(pictured(0, { treatment: "beside", overlap: "previous" }), /none before it/);
  assert.match(
    refused((spec) => {
      spec.visual_system.palette.roles.surface = "#20304A";
      spec.visual_system.palette.roles.text = "#15181C";
      spec.visual_system.palette.roles.ground = "#FFFFFF";
    }),
    /text on surface has a contrast of 1\.3/,
  );
  assert.match(
    refused((spec) => {
      spec.visual_system.motion = { policy: "none", page_transition: "crossfade" };
    }),
    /admits no page transition/,
  );
});
