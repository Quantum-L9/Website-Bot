// L9_META: layer=test, role=c14_motion_probe, status=active, version=1.0.0
//
// Campaign 14 PR 5: the motion qualification probe (src/validation/motion-probe.ts). The judging
// rules are tested on recorded samples; the probe itself runs on the committed Replay Plumbing tree,
// which uses all three scene capabilities, and on a copy that reintroduces the defect the probe
// first found (a scene section that is a scroll container holds its view timelines still). Needs npm
// and Chromium, not the compiler.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import { judgeScene, probeMotion, type SceneMotion } from "../../src/validation/motion-probe.js";

const ROOT = process.cwd();
const TREE = "realized/sce-gdr-02/replay-plumbing";
const WHERE = { route: "/", viewport: "desktop" };

const scene = (overrides: Partial<SceneMotion>): SceneMotion => ({
  capability: "layered-parallax",
  section_index: 0,
  planes: [],
  reveal_opacity: [1, 1, 1, 1, 1],
  heading_unclipped: [true, true, true, true, true],
  covered_ctas: [],
  ...overrides,
});

test("judging: planes must move, in depth order", () => {
  assert.deepEqual(
    judgeScene(
      scene({
        planes: [
          { depth: "far", offsets: [-40, 0, 40] },
          { depth: "mid", offsets: [-20, 0, 20] },
        ],
      }),
      WHERE,
    ),
    [],
  );
  assert.match(
    judgeScene(
      scene({
        planes: [
          { depth: "far", offsets: [0, 0, 0] },
          { depth: "mid", offsets: [-20, 0, 20] },
        ],
      }),
      WHERE,
    )
      .map((f) => f.message)
      .join(),
    /far plane does not move/,
  );
  assert.match(
    judgeScene(
      scene({
        planes: [
          { depth: "far", offsets: [-10, 10] },
          { depth: "mid", offsets: [-20, 20] },
        ],
      }),
      WHERE,
    )
      .map((f) => f.message)
      .join(),
    /mid plane moves as much as far/,
  );
});

test("judging: a drifting plane travels sideways, and drift keeps depth order", () => {
  assert.deepEqual(
    judgeScene(
      scene({
        planes: [
          { depth: "far", offsets: [-2, 0, 2], offsets_x: [-60, 0, 60] },
          { depth: "mid", offsets: [-1, 0, 1], offsets_x: [-30, 0, 30] },
        ],
      }),
      WHERE,
    ),
    [],
  );
  assert.match(
    judgeScene(
      scene({
        planes: [
          { depth: "far", offsets: [0, 0, 0], offsets_x: [-10, 0, 10] },
          { depth: "mid", offsets: [0, 0, 0], offsets_x: [-30, 0, 30] },
        ],
      }),
      WHERE,
    )
      .map((f) => f.message)
      .join(),
    /mid plane moves as much as far/,
  );
});

test("judging: reveal never hides content and arrives opaque; a kinetic heading arrives whole; nothing covers a call to action", () => {
  assert.match(
    judgeScene(scene({ capability: "scroll-reveal", reveal_opacity: [0, 0.5, 1] }), {
      route: "/",
      viewport: "desktop",
    })
      .map((f) => f.message)
      .join(),
    /was invisible/,
  );
  assert.match(
    judgeScene(scene({ capability: "scroll-reveal", reveal_opacity: [0.4, 0.6, 0.8] }), {
      route: "/",
      viewport: "desktop",
    })
      .map((f) => f.message)
      .join(),
    /did not arrive opaque/,
  );
  assert.match(
    judgeScene(scene({ capability: "kinetic-heading", heading_unclipped: [false, false] }), WHERE)
      .map((f) => f.message)
      .join(),
    /still clipped/,
  );
  assert.match(
    judgeScene(scene({ capability: "scroll-reveal", covered_ctas: ["Call"] }), {
      route: "/",
      viewport: "desktop",
    })
      .map((f) => f.message)
      .join(),
    /"Call" covered/,
  );
});

async function built(tree: string, work: string): Promise<string> {
  const result = await compilerPipeline({ root: ROOT, config: {} as never }).build(
    tree,
    join(work, "site"),
  );
  assert.ok("dist" in result, JSON.stringify(result));
  return (result as { dist: string }).dist;
}

test("the committed Replay Plumbing site passes the motion probe with all three capabilities", {
  timeout: 900_000,
}, async () => {
  const work = mkdtempSync(join(tmpdir(), "c14-motion-"));
  try {
    const report = await probeMotion({ dist: await built(join(ROOT, TREE), work) });
    assert.deepEqual(report.errors, []);
    assert.equal(report.status, "PASS", report.findings.map((f) => f.message).join("\n"));
    const capabilities = new Set(
      report.routes.flatMap((route) => route.scenes.map((s) => s.capability)),
    );
    assert.deepEqual([...capabilities].sort(), [
      "kinetic-heading",
      "layered-parallax",
      "scroll-reveal",
    ]);
    for (const route of report.routes) {
      assert.equal(route.layout_shift_px, 0, `${route.route} ${route.viewport.name}`);
      assert.equal(route.reduced_motion_animations, 0, `${route.route} ${route.viewport.name}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("negative control: a scene section that is a scroll container fails the probe", {
  timeout: 900_000,
}, async () => {
  const work = mkdtempSync(join(tmpdir(), "c14-motion-neg-"));
  try {
    const tree = join(work, "tree");
    cpSync(join(ROOT, TREE), tree, { recursive: true });
    const css = join(tree, "src/styles/global.css");
    const text = readFileSync(css, "utf-8");
    assert.ok(text.includes("overflow: clip; }"));
    writeFileSync(
      css,
      text.replace(
        ".scene { position: relative; isolation: isolate; overflow: clip; }",
        ".scene { position: relative; isolation: isolate; overflow: hidden; }",
      ),
    );
    const report = await probeMotion({
      dist: await built(tree, work),
      viewports: [{ name: "desktop", width: 1440, height: 900 }],
    });
    assert.equal(report.status, "FAIL");
    assert.ok(
      report.findings.some((finding) => finding.check === "motion-static-plane"),
      report.findings.map((finding) => finding.message).join("\n"),
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
