// L9_META: layer=test, role=c14_motion_fallback_and_frames, status=active, version=1.0.0
//
// Campaign 14 PR 9: the motion probe's two remaining checks (src/validation/motion-probe.ts).
//  - motion-fallback-differs: with CSS scroll timelines unsupported (the probe serves every
//    stylesheet with that support query forced false) the page must be the reduced-motion page,
//    pixel for pixel, and nothing may animate.
//  - motion-long-frames: scrolling a route's scenes stays inside the long-animation-frame budget.
// Each check passes on the committed Replay Plumbing tree and fails on a copy with the defect put
// back in, so neither can pass by measuring nothing. Needs npm and Chromium, not the compiler.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import { mutationsFor } from "../../src/campaigns/presentation-mutations.js";
import {
  DRAWS,
  drawnAlike,
  judgeScene,
  MAX_BLOCKING_FRAMES,
  MAX_BLOCKING_MS,
  MOTION_CHECK_IDS,
  probeMotion,
  SCROLL_TIMELINE_SUPPORT,
} from "../../src/validation/motion-probe.js";

const ROOT = process.cwd();
const TREE = "realized/sce-gdr-02/replay-plumbing";
const DESKTOP = [{ name: "desktop", width: 1440, height: 900 }] as const;

async function built(tree: string, work: string): Promise<string> {
  const result = await compilerPipeline({ root: ROOT, config: {} as never }).build(
    tree,
    join(work, "site"),
  );
  assert.ok("dist" in result, JSON.stringify(result));
  return (result as { dist: string }).dist;
}

/** Copies the committed tree, applies one edit to one file, and probes the built copy. */
async function probeEdited(file: string, edit: (text: string) => string) {
  const work = mkdtempSync(join(tmpdir(), "c14-fallback-"));
  try {
    const tree = join(work, "tree");
    cpSync(join(ROOT, TREE), tree, { recursive: true });
    const path = join(tree, file);
    const before = readFileSync(path, "utf-8");
    const after = edit(before);
    assert.notEqual(after, before, `the edit changed ${file}`);
    writeFileSync(path, after);
    return await probeMotion({ dist: await built(tree, work), routes: ["/"], viewports: DESKTOP });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

test("the new checks are declared, budgeted and each has a bounded repair", () => {
  assert.ok(MOTION_CHECK_IDS.includes("motion-fallback-differs"));
  assert.ok(MOTION_CHECK_IDS.includes("motion-long-frames"));
  assert.equal(MAX_BLOCKING_MS, 50);
  assert.equal(MAX_BLOCKING_FRAMES, 2);
  assert.deepEqual(
    mutationsFor("motion-fallback-differs").map((m) => m.id),
    ["fallback-scene-to-static"],
  );
  assert.deepEqual(
    mutationsFor("motion-long-frames").map((m) => m.id),
    ["long-frames-intensity-step-down"],
  );
  // The support query the fallback render forces false is the one the shell's stylesheet uses.
  const css = readFileSync(join(ROOT, TREE, "src/styles/global.css"), "utf-8");
  assert.ok(
    css.match(SCROLL_TIMELINE_SUPPORT),
    "the shell gates motion on scroll-timeline support",
  );
});

test("a page drawn twice is not called different before it is drawn again", async () => {
  const [one, other] = [Buffer.from("one"), Buffer.from("other")];
  const compare = async (drawings: [Buffer, Buffer][]) => {
    let drawn = 0;
    let redrawn = 0;
    const alike = await drawnAlike(
      async () => drawings[Math.min(drawn++, drawings.length - 1)] as [Buffer, Buffer],
      async () => {
        redrawn += 1;
      },
    );
    return { alike, drawn, redrawn };
  };
  assert.deepEqual(await compare([[one, one]]), { alike: true, drawn: 1, redrawn: 0 });
  assert.deepEqual(
    await compare([
      [one, other],
      [other, other],
    ]),
    {
      alike: true,
      drawn: 2,
      redrawn: 1,
    },
  );
  // A page that really differs never matches, however often it is drawn.
  assert.deepEqual(await compare([[one, other]]), {
    alike: false,
    drawn: DRAWS,
    redrawn: DRAWS - 1,
  });
});

test("the committed Replay Plumbing site: the fallback is the reduced-motion page, and no frame blocks", {
  timeout: 900_000,
}, async () => {
  const work = mkdtempSync(join(tmpdir(), "c14-fallback-pass-"));
  try {
    const report = await probeMotion({ dist: await built(join(ROOT, TREE), work) });
    assert.deepEqual(report.errors, []);
    assert.equal(report.status, "PASS", report.findings.map((f) => f.message).join("\n"));
    for (const route of report.routes) {
      const at = `${route.route} ${route.viewport.name}`;
      assert.equal(route.fallback.identical_to_reduced_motion, true, at);
      assert.equal(route.fallback.animations, 0, at);
      assert.equal(route.long_frames.blocking, 0, at);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("negative control: a rule only scroll-timeline engines see makes the fallback differ", {
  timeout: 900_000,
}, async () => {
  // Outside the reduced-motion query, so the reduced-motion render applies it and the
  // no-support render does not: the two static pages are no longer the same page.
  const report = await probeEdited(
    "src/styles/global.css",
    (css) => `${css}\n@supports (animation-timeline: view()) { .scene { padding-top: 37px; } }\n`,
  );
  assert.equal(report.status, "FAIL");
  assert.ok(
    report.findings.some((finding) => finding.check === "motion-fallback-differs"),
    report.findings.map((finding) => finding.message).join("\n"),
  );
  assert.equal(report.routes[0]?.fallback.identical_to_reduced_motion, false);
});

test("negative control: a scroll handler that blocks the main thread breaks the frame budget", {
  timeout: 900_000,
}, async () => {
  // A bundled (non-inline) script, so the strict CSP still admits it.
  const report = await probeEdited(
    "src/pages/index.astro",
    (page) =>
      `${page}\n<script>\n  addEventListener("scroll", () => {\n    const until = performance.now() + 120;\n    while (performance.now() < until) {}\n  });\n</script>\n`,
  );
  assert.equal(report.status, "FAIL", JSON.stringify(report.errors));
  assert.ok(
    report.findings.some((finding) => finding.check === "motion-long-frames"),
    report.findings.map((finding) => finding.message).join("\n"),
  );
  assert.ok((report.routes[0]?.long_frames.max_blocking_ms ?? 0) > MAX_BLOCKING_MS);
});

test("judging: an image plane that stops covering its scene is an exposed edge", () => {
  const findings = judgeScene(
    {
      capability: "layered-parallax",
      section_index: 4,
      planes: [],
      reveal_opacity: [1],
      heading_unclipped: [true],
      covered_ctas: [],
      exposed_planes: ["far"],
    },
    { route: "/", viewport: "desktop" },
  );
  assert.deepEqual(
    findings.map((finding) => finding.check),
    ["motion-exposed-edge"],
  );
});

test("negative control: an image plane capped by the global image rule exposes its edge", {
  timeout: 900_000,
}, async () => {
  // The defect the showcase's drift scene first showed: without max-width: none the global
  // img { max-width: 100% } caps the plane, and its left bleed pulls its right edge into view.
  const work = mkdtempSync(join(tmpdir(), "c14-exposed-"));
  try {
    const tree = join(work, "tree");
    cpSync(join(ROOT, "realized/sce-gdr-02/l9-showcase"), tree, { recursive: true });
    const css = join(tree, "src/styles/global.css");
    const text = readFileSync(css, "utf-8");
    const fixed =
      ".scene-layer.scene-image { inset: -6rem; width: calc(100% + 12rem); height: calc(100% + 12rem); max-width: none; object-fit: cover; opacity: 0.18; }";
    assert.ok(text.includes(fixed), "the shell sizes image planes to cover their scene");
    writeFileSync(css, text.replace(fixed, ".scene-image { object-fit: cover; opacity: 0.18; }"));
    const report = await probeMotion({
      dist: await built(tree, work),
      routes: ["/"],
      viewports: DESKTOP,
    });
    assert.equal(report.status, "FAIL");
    assert.ok(
      report.findings.some((finding) => finding.check === "motion-exposed-edge"),
      report.findings.map((finding) => finding.message).join("\n"),
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
