// L9_META: layer=test, role=judge_views, status=active, version=1.0.0
//
// The judge once reported a heading as clipped that only the screenshot had cut (Campaign 16). The
// screens after the first are cut from one long page, so they are cut where nothing is drawn.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import {
  AESTHETIC_RUBRIC,
  aggregate,
  BASELINE_RUBRIC,
  hasCriticalDefect,
  judgeViews,
  normalizeTrial,
  withinLimit,
} from "../../src/validation/blind-judge.js";

const [WIDTH, SCREEN] = [390, 844];

/** A white page with dark bars at the given rows, as [top, height]. */
async function page(dir: string, height: number, bars: [number, number][]): Promise<string> {
  const file = join(dir, `page-${height}.png`);
  await sharp({ create: { width: WIDTH, height, channels: 3, background: "#fff" } })
    .composite(
      bars.map(([top, tall]) => ({
        input: { create: { width: 200, height: tall, channels: 3, background: "#111" } },
        top,
        left: 20,
      })),
    )
    .png()
    .toFile(file);
  return file;
}

/** The first and last rows of an image that hold anything but white. */
async function edges(file: string): Promise<[number, number]> {
  const { data, info } = await sharp(file).greyscale().raw().toBuffer({ resolveWithObject: true });
  const step = info.width * info.channels;
  const dark = (row: number) => data.subarray(row * step, (row + 1) * step).some((v) => v < 128);
  return [Number(dark(0)), Number(dark(info.height - 1))];
}

test("the screens after the first are cut between things, and the first ends at the fold", async () => {
  const dir = mkdtempSync(join(tmpdir(), "judge-views-"));
  try {
    const across = [SCREEN - 20, SCREEN * 3 - 40].map((top): [number, number] => [top, 60]);
    const [first, next, last] = await judgeViews(
      await page(dir, SCREEN * 5, across),
      "iphone_14",
      AESTHETIC_RUBRIC.views,
    );
    assert.equal((await sharp(first).metadata()).height, SCREEN);
    assert.deepEqual(await edges(next as string), [0, 0], "neither edge runs through a bar");
    assert.ok(
      ((await sharp(last).metadata()).height ?? 0) >= SCREEN,
      "the end is shown at its size",
    );
    const photo = await page(dir, SCREEN * 4, [[0, SCREEN * 4]]);
    const [, whole] = await judgeViews(photo, "iphone_14", AESTHETIC_RUBRIC.views);
    assert.equal((await sharp(whole).metadata()).height, SCREEN * 2, "nowhere to cut: cut anyway");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a page longer than the provider takes is scaled to its limit, and no other is touched", async () => {
  const dir = mkdtempSync(join(tmpdir(), "judge-views-"));
  try {
    const long = await page(dir, 9000, []);
    const whole = (await judgeViews(long, "iphone_14", AESTHETIC_RUBRIC.views)).at(-1);
    assert.equal((await sharp(whole).metadata()).height, 8192);
    assert.equal((await sharp(await withinLimit(long)).metadata()).height, 8192);
    assert.deepEqual(await judgeViews(long, "iphone_14", BASELINE_RUBRIC.views), [long]);
    const short = await page(dir, SCREEN * 2, []);
    assert.equal((await judgeViews(short, "iphone_14", AESTHETIC_RUBRIC.views)).at(-1), short);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scores that contradict the preference are left out of the means; the vote still counts", () => {
  const reply = (preference: string, score: number) =>
    JSON.stringify({
      preference,
      dimensions: { typography: score },
      critical_defects_a: [],
      critical_defects_b: [],
    });
  const trials = [reply("A", -1), reply("A", 2)].map((raw, index) => ({
    pair: "/::iphone_14",
    trial: index + 1,
    ...normalizeTrial(raw, "A", ["typography"]),
  }));
  const { candidate_wins, mean_delta } = aggregate(trials, ["typography"]);
  assert.equal(candidate_wins, 2);
  assert.deepEqual(mean_delta, { typography: 1 });
});

test("a critical defect is one most looks at a page agree on; without that rule any flag is", () => {
  const looks = (pair: string, ...flags: string[][]) =>
    flags.map((candidate_critical_defects) => ({ pair, candidate_critical_defects }));
  const agreed = looks("/::iphone_14", ["TEXT_CLIPPING"], ["ILLEGIBLE_TEXT"], []);
  const scattered = [
    ...looks("/::iphone_14", ["TEXT_CLIPPING"], [], []),
    ...looks("/::desktop_1440", [], ["BROKEN_IMAGE"], []),
  ];
  assert.ok(hasCriticalDefect(agreed, 3, AESTHETIC_RUBRIC));
  assert.ok(!hasCriticalDefect(scattered, 3, AESTHETIC_RUBRIC));
  assert.ok(hasCriticalDefect(looks("/", ["BROKEN_IMAGE"]), 1, AESTHETIC_RUBRIC), "a lone look");
  assert.ok(hasCriticalDefect(scattered, 3, BASELINE_RUBRIC));
});
