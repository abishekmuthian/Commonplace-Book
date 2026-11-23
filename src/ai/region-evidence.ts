import type { Region } from "./prompts";

/** Reject boxes with blank margins or too little local contrast to contain legible strokes. */
export function hasTextEvidence(image: ImageData, region: Region): boolean {
  const left = Math.round(region.x * image.width);
  const right = Math.round((region.x + region.width) * image.width);
  const top = Math.round(region.y * image.height);
  const bottom = Math.round((region.y + region.height) * image.height);
  const luminance = (x: number, y: number) => {
    const i = 4 * (y * image.width + x);
    return (image.data[i] * 3 + image.data[i + 1] * 6 + image.data[i + 2]) / 10;
  };

  // Several horizontal contrast changes on a row distinguish strokes from a page edge.
  // Allow gaps between lines, but require evidence near both ends of the proposed box.
  let first = bottom, last = top, rows = 0;
  const width = right - left, height = bottom - top;
  for (let y = top; y < bottom; y++) {
    let edges = 0;
    for (let x = left + 2; x < right; x++) {
      if (Math.abs(luminance(x, y) - luminance(x - 2, y)) >= 28) edges++;
    }
    if (edges < Math.max(3, width * .025)) continue;
    first = Math.min(first, y);
    last = y;
    rows++;
  }
  return rows >= Math.max(2, height * .08) && first - top <= height * .25 && bottom - 1 - last <= height * .25;
}
