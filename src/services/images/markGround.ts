// L9_META: layer=service, role=mark_ground, status=active, version=1.0.0
//
// What a logo file is drawn on, read from its own pixels: the design cannot see the file, and a logo
// on white set over a dark page (or on black over a light one) is a box, not a mark.
import sharp from "sharp";

/** A value of visual_system.brand_mark.ground: what keeps the file's own ground from showing. */
export type MarkGround = "none" | "paper" | "ink";

/** The share of the outermost pixels that must agree; compression leaves a few that do not. */
const AGREE = 0.95;

/** `none` for a file that is transparent at its edge or drawn on any other colour. */
export async function markGroundOf(file: string): Promise<MarkGround> {
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  let [white, black, edge] = [0, 0, 0];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (y > 0 && y < height - 1 && x > 0 && x < width - 1) continue;
      const at = (y * width + x) * channels;
      const [r = 0, g = 0, b = 0, alpha = 0] = data.subarray(at, at + channels);
      edge++;
      if (alpha < 250) continue;
      if (Math.min(r, g, b) >= 240) white++;
      if (Math.max(r, g, b) <= 24) black++;
    }
  if (white >= edge * AGREE) return "paper";
  return black >= edge * AGREE ? "ink" : "none";
}
