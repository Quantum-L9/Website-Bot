// L9_META: layer=test, role=mark_ground, status=active, version=1.0.0
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import { markGroundOf } from "../../src/services/images/markGround.js";

test("a logo's ground is read from the edge of its file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mark-ground-"));
  const ink = { r: 200, g: 20, b: 20, alpha: 1 };
  const drawn = async (background: object, name: string) => {
    const file = join(dir, name);
    const letter = await sharp({ create: { width: 20, height: 10, channels: 4, background: ink } })
      .png()
      .toBuffer();
    await sharp({ create: { width: 60, height: 30, channels: 4, background: background as never } })
      .composite([{ input: letter }])
      .extend({ top: 4, bottom: 4, left: 4, right: 4, background: background as never })
      .toFile(file);
    return markGroundOf(file);
  };
  try {
    assert.equal(await drawn({ r: 255, g: 255, b: 255, alpha: 1 }, "white.jpg"), "paper");
    assert.equal(await drawn({ r: 0, g: 0, b: 0, alpha: 1 }, "black.jpg"), "ink");
    assert.equal(await drawn({ r: 0, g: 0, b: 0, alpha: 0 }, "clear.png"), "none");
    assert.equal(await drawn({ r: 30, g: 90, b: 160, alpha: 1 }, "blue.png"), "none");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
