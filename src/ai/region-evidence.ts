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

/** Approximate bright marker bands for the page prompt. The model still has to read
 * marked print at each location. Skip bands too thin or tall for a highlighted line.
 */
export function highlightBands({ data, width, height }: ImageData): number[][] {
  const bands: number[][] = [];
  let top = 0, bottom = 0, left = width, right = -1;
  const rowGap = Math.max(2, Math.round(height * .012));
  for (let y = 0; y <= height; y++) {
    let start = -1, previous = -1, count = 0;
    let first = width, last = -1, coloured = 0;
    for (let x = 0; y < height && x < width; x += 2) {
      const i = (y * width + x) * 4;
      const high = Math.max(data[i], data[i + 1], data[i + 2]);
      const low = Math.min(data[i], data[i + 1], data[i + 2]);
      if (high < 165 || high - low < 55) continue;
      if (start < 0 || x - previous > width * .035) { start = x; count = 0; }
      previous = x;
      count += 2;
      if (count > coloured) { first = start; last = x; coloured = count; }
    }
    if (coloured >= width * .12 && coloured >= (last - first) * .5) {
      if (right < 0) top = y;
      bottom = y;
      left = Math.min(left, first);
      right = Math.max(right, last);
    } else if (right >= 0 && (y - bottom > rowGap || y === height)) {
      const h = bottom + 1 - top;
      if (h >= 4 && h <= height * .06 && right - left >= h * 4) {
        bands.push([Math.round(1000 * top / height), Math.round(1000 * left / width),
          Math.round(1000 * (bottom + 1) / height), Math.round(1000 * right / width)]);
      }
      right = -1;
      left = width;
    }
  }
  return bands;
}
