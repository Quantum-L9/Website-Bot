// L9_META: layer=test, role=c14_scene_capabilities, status=active, version=1.0.0
//
// Campaign 14 PR 4: section.scene and the first native motion capabilities (layered-parallax@1,
// scroll-reveal@1, kinetic-heading@1). The vocabulary is closed and checked against the registry;
// the shell dispatches exactly the registered scenes; every motion rule sits behind both
// prefers-reduced-motion: no-preference and @supports (animation-timeline: view()), never hides
// content, and never makes a scene section a scroll container.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";
import { validatePresentationSpec } from "../../scripts/generate-presentation-envelope.js";
import { presentationImagePlacements } from "../../src/realization/presentationPlacements.js";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf-8");
const schema = JSON.parse(read("schemas/presentation-spec.schema.json")) as Record<string, unknown>;
const registry = JSON.parse(read("capabilities/registry.json")) as {
  capabilities: Record<string, { slot: string; component?: { output: string }; style?: string }>;
};
const PLUMBING = "semantic/sce-gdr-02/presentation/replay-plumbing.v1.presentation.yaml";

type Obj = Record<string, unknown>;
type Spec = {
  visual_system: { motion: { policy: string } };
  routes: {
    route: string;
    sections: (Obj & { scene?: Obj & { layers?: Obj[]; motion: Obj } })[];
  }[];
};
const spec = (): Spec => parse(read(PLUMBING)) as Spec;
const scenes = (s: Spec) =>
  s.routes.flatMap((route) => route.sections).filter((section) => section.scene);
const sceneOf = (s: Spec, capability: string) =>
  scenes(s).find((section) => section.scene?.capability === capability)?.scene as Obj & {
    layers?: Obj[];
    motion: Obj;
  };
const errorsOf = (edit: (s: Spec) => void) => {
  const copy = spec();
  edit(copy);
  return validatePresentationSpec(copy, schema);
};

test("Replay Plumbing uses all three scene capabilities and validates", () => {
  const s = spec();
  assert.deepEqual(
    scenes(s)
      .map((section) => section.scene?.capability)
      .sort(),
    [
      "website-bot.capability/kinetic-heading@1",
      "website-bot.capability/layered-parallax@1",
      "website-bot.capability/scroll-reveal@1",
    ],
  );
  assert.deepEqual(validatePresentationSpec(s, schema), []);
});

test("the validator refuses a scene the registry or the motion policy does not admit", () => {
  const PARALLAX = "website-bot.capability/layered-parallax@1";
  const REVEAL = "website-bot.capability/scroll-reveal@1";
  const cases: [string, (s: Spec) => void, RegExp][] = [
    [
      "unregistered",
      (s) => {
        sceneOf(s, REVEAL).capability = "website-bot.capability/confetti@1";
      },
      /not a registered scene capability/,
    ],
    [
      "figure capability as a scene",
      (s) => {
        sceneOf(s, REVEAL).capability = "website-bot.capability/relationship-graph-illustration@1";
      },
      /not a registered scene capability/,
    ],
    [
      "wrong motion kind",
      (s) => {
        sceneOf(s, REVEAL).motion.kind = "parallax";
      },
      /does not realize parallax motion/,
    ],
    [
      "layers on a style-only scene",
      (s) => {
        sceneOf(s, REVEAL).layers = [{ source: "field", depth: "far" }];
      },
      /does not accept layers/,
    ],
    [
      "too few layers",
      (s) => {
        sceneOf(s, PARALLAX).layers?.pop();
      },
      /draws 2 to 3 layers, not 1/,
    ],
    [
      "image layer without role",
      (s) => {
        sceneOf(s, PARALLAX).layers = [
          { source: "image", depth: "far" },
          { source: "field", depth: "mid" },
        ];
      },
      /an image layer names its role/,
    ],
    [
      "field layer with role",
      (s) => {
        sceneOf(s, PARALLAX).layers = [
          { source: "field", role: "background", depth: "far" },
          { source: "field", depth: "mid" },
        ];
      },
      /a field layer has no image role/,
    ],
    [
      "shared depth",
      (s) => {
        sceneOf(s, PARALLAX).layers = [
          { source: "field", depth: "far" },
          { source: "field", depth: "far" },
        ];
      },
      /two layers share a depth/,
    ],
    [
      "policy none",
      (s) => {
        s.visual_system.motion.policy = "none";
      },
      /motion policy none admits no scene/,
    ],
    [
      "subtle above low",
      (s) => {
        s.visual_system.motion.policy = "subtle";
      },
      /a subtle motion policy admits only low intensity/,
    ],
    [
      "unknown intensity",
      (s) => {
        sceneOf(s, REVEAL).motion.intensity = "extreme";
      },
      /intensity/,
    ],
    [
      "code in a token",
      (s) => {
        sceneOf(s, REVEAL).fallback = "url(javascript:alert(1))";
      },
      /./,
    ],
  ];
  for (const [name, edit, expected] of cases) {
    const errors = errorsOf(edit);
    assert.ok(
      errors.some((error) => expected.test(error)),
      `${name}: ${errors.join(" | ")}`,
    );
  }
});

test("the shell dispatches exactly the registered scene capabilities and stops on any other", () => {
  const section = read("templates/sce-gdr-02/src/components/Section.astro.template");
  const components = [
    ...(/const SCENE_COMPONENTS = \{([\s\S]*?)\} as const;/.exec(section)?.[1] ?? "").matchAll(
      /"([^"]+)":/g,
    ),
  ].map((m) => m[1]);
  const styles = [
    ...(/const STYLE_ONLY_SCENES = \[([\s\S]*?)\] as const;/.exec(section)?.[1] ?? "").matchAll(
      /"([^"]+)"/g,
    ),
  ].map((m) => m[1]);
  const entries = Object.entries(registry.capabilities).filter(
    ([, entry]) => entry.slot === "scene",
  );
  assert.deepEqual(
    components.sort(),
    entries
      .filter(([, e]) => e.component)
      .map(([id]) => id)
      .sort(),
  );
  assert.deepEqual(
    styles.sort(),
    entries
      .filter(([, e]) => e.style)
      .map(([id]) => id)
      .sort(),
  );
  assert.match(section, /is not a capability this shell carries/);
});

test("every motion rule is behind both gates, never hides content, and scenes clip without scrolling", () => {
  const css = read("templates/sce-gdr-02/src/styles/global.css.template");
  const open =
    "@media (prefers-reduced-motion: no-preference) {\n  @supports (animation-timeline: view()) {";
  const start = css.indexOf(open);
  assert.ok(start >= 0, "the gated block exists");
  let depth = 0;
  let end = start;
  for (let i = css.indexOf("{", start); i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}" && --depth === 0) {
      end = i;
      break;
    }
  }
  const gated = css.slice(start, end);
  const outside = css.slice(0, start) + css.slice(end);
  // The pre-existing scroll progress bar keeps its own scroll(root) timeline; no view timeline is
  // set outside the gates.
  assert.doesNotMatch(
    outside,
    /animation-timeline\s*:\s*view\(/,
    "no view timeline outside the gates",
  );
  assert.doesNotMatch(
    outside,
    /animation-name\s*:\s*scene-/,
    "no scene animation outside the gates",
  );
  assert.match(gated, /animation-timeline: view\(\)/);
  assert.doesNotMatch(gated, /\banimation\s*:/, "longhands only inside the gate");
  for (const keyframes of css.matchAll(/@keyframes scene-[a-z]+ \{([\s\S]*?)\n\}/g))
    assert.doesNotMatch(keyframes[1] ?? "", /opacity:\s*0(?![.\d])/, "no keyframe hides content");
  assert.match(
    css,
    /\.scene \{[^}]*overflow: clip;/,
    "a scene section clips without becoming a scroller",
  );
});

test("an image plane of a scene is planned like a placed picture", () => {
  mkdirSync(join(ROOT, "build"), { recursive: true });
  const dir = mkdtempSync(join(ROOT, "build", "c14-scenes-"));
  try {
    const rel = relative(ROOT, dir);
    const envelope = {
      body: {
        routes: [
          {
            route: "/",
            sections: [
              {
                scene: {
                  layers: [
                    { source: "image", role: "background", depth: "far" },
                    { source: "field", depth: "mid" },
                  ],
                },
              },
            ],
          },
        ],
      },
    };
    writeFileSync(join(dir, "envelope.yaml"), stringify(envelope));
    writeFileSync(
      join(dir, "request.yaml"),
      stringify({
        semantic_inputs: [
          { ref: "website-bot.presentation-spec/x.v1", path: `${rel}/envelope.yaml` },
        ],
      }),
    );
    assert.deepEqual(
      [...presentationImagePlacements(ROOT, `${rel}/request.yaml`)],
      ["/:background"],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
