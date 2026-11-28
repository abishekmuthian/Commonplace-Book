import type { Region } from "./prompts";

export type TabCandidate = { region: Region; colour: string; position: string };

function colourName(r: number, g: number, b: number) {
  const hi = Math.max(r, g, b), chroma = hi - Math.min(r, g, b);
  const sector = hi === r ? (g - b) / chroma : hi === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma;
  const hue = (360 + 60 * sector) % 360;
  if (hue < 15 || hue > 345) return g > 120 && b > 120 ? "pink" : "red";
  if (hue < 45) return "orange";
  if (hue < 70) return "yellow";
  if (hue < 165) return "green";
  if (hue < 195) return "turquoise";
  if (hue < 255) return "blue";
  return hue < 300 ? "purple" : "pink";
}

/** Find rectangular colour patches bridging light paper and its darker surroundings.
 * Interior highlights lack the continuing paper edge on either side of a tab.
 */
export function findEdgeTabs(photo: HTMLCanvasElement): TabCandidate[] {
  const scale = Math.min(1, 192 / Math.max(photo.width, photo.height));
  const small = document.createElement("canvas");
  const w = small.width = Math.max(1, Math.round(photo.width * scale));
  const h = small.height = Math.max(1, Math.round(photo.height * scale));
  const ctx = small.getContext("2d");
  if (!ctx) return [];
  ctx.drawImage(photo, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) {
    const r = pixels[4 * i], g = pixels[4 * i + 1], b = pixels[4 * i + 2];
    const hi = Math.max(r, g, b);
    if (hi > 75 && hi - Math.min(r, g, b) > Math.max(36, hi * .26)) mask[i] = 1;
  }
  function light(x: number, y: number) {
    const i = 4 * (Math.round(y) * w + Math.round(x));
    return .3 * pixels[i] + .6 * pixels[i + 1] + .1 * pixels[i + 2];
  }
  const matches: TabCandidate[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const stack = [i];
    mask[i] = 0;
    let left = w, right = 0, top = h, bottom = 0, count = 0, r = 0, g = 0, b = 0;
    while (stack.length) {
      const p = stack.pop()!, x = p % w, y = Math.floor(p / w);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      count++; r += pixels[4 * p]; g += pixels[4 * p + 1]; b += pixels[4 * p + 2];
      for (const n of [x > 0 ? p - 1 : -1, x + 1 < w ? p + 1 : -1, p - w, p + w]) {
        if (mask[n]) { mask[n] = 0; stack.push(n); }
      }
    }
    const width = right - left + 1, height = bottom-top + 1;
    if (width < 4 || height < 3 || width > w * .24 || height > h * .24 || count < width * height * .62) continue;
    let position = "";
    if (width >= height && top > 2 && bottom + 3 < h) {
      const inner = left + .15 * (width - 1), outer = right - .15 * (width - 1);
      const above = light(inner, top - 2) - light(outer, top - 2);
      const below = light(inner, bottom + 2) - light(outer, bottom + 2);
      if (left > w * .65 && Math.min(above, below) > 40) position = "right edge";
      if (right < w * .35 && Math.max(above, below) < -40) position = "left edge";
    } else if (height > width && left > 2 && right + 3 < w) {
      const upper = top + .15 * (height - 1), lower = bottom - .15 * (height - 1);
      const before = light(left - 2, upper) - light(left - 2, lower);
      const after = light(right + 2, upper) - light(right + 2, lower);
      if (top > h * .65 && Math.min(before, after) > 40) position = "bottom";
      if (bottom < h * .35 && Math.max(before, after) < -40) position = "top";
    }
    if (position) matches.push({ position, colour: colourName(r / count, g / count, b / count),
      region: { x: left / w, y: top / h, width: width / w, height: height / h } });
  }
  return matches;
}
