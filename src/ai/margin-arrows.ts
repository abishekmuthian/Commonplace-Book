import type { ArrowPoint, PageArrow } from "./prompts";

type Stroke = { top: number; bottom: number; topX: number; bottomX: number };
type Tip = { x: number; y: number; direction: number };

/** Find long bracket-shaped connectors with a distinct chevron in either margin.
 * Other arrow shapes rely on the model. All measurements use the existing 768px image.
 */
export function findMarginArrows({ width, height, data }: ImageData): PageArrow[] {
  const side = Math.min(width, height);
  const mask = new Uint8Array(width * height);
  const radius = Math.max(2, Math.round(side * .008));
  const offsets = [radius, radius * width, (width + 1) * radius, (width - 1) * radius];
  const margin = Math.floor(width * .2);
  // A narrow pen stroke contrasts with paper on both sides, including in shadow.
  for (const left of [radius, width - margin]) {
    const right = left === radius ? margin : width - radius;
    for (let y = radius; y < height - radius; y++) {
      for (let x = left; x < right; x++) {
        const pixel = y * width + x;
        for (const offset of offsets) {
          for (let c = 0; c < 3; c++) {
            const i = 4 * pixel + c;
            if (Math.min(data[i - 4 * offset], data[i + 4 * offset]) - data[i] > 18) {
              mask[pixel] = 1;
              break;
            }
          }
          if (mask[pixel]) break;
        }
      }
    }
  }

  const queue = new Int32Array(mask.length);
  const neighbors = [-width-1, -width, -width+1, -1, 1, width-1, width, width+1];
  const shafts: Stroke[] = [], tips: Tip[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    queue[0] = start;
    mask[start] = 0;
    const top = Math.floor(start / width);
    let bottom = top, left = start % width, right = left, size = 1;
    for (let k = 0; k < size; k++) {
      const i = queue[k], x = i % width, y = Math.floor(i / width);
      bottom = Math.max(bottom, y);
      left = Math.min(left, x);
      right = Math.max(right, x);
      for (const offset of neighbors) {
        const next = i + offset;
        if (mask[next]) { mask[next] = 0; queue[size++] = next; }
      }
    }
    const h = bottom - top, w = right - left;
    if (h > side * .16 && w < h * .25 && size / h < Math.max(5, side * .012)) {
      // Take the inward end of each cap, where a margin note or arrowhead meets it.
      const inward = left < margin ? Math.max : Math.min;
      let topX = start % width, bottomX = left < margin ? left : right;
      for (let k = 0; k < size; k++) {
        const x = queue[k] % width, y = Math.floor(queue[k] / width);
        if (y <= top + radius) topX = inward(topX, x);
        if (y >= bottom - radius) bottomX = inward(bottomX, x);
      }
      shafts.push({ top, bottom, topX, bottomX });
    }
    if (h < 6 || h > side * .075 || w < 4 || w > h * 1.5 || size > (w + 1) * (h + 1) * .72) continue;
    // A chevron projects farther in its middle than at either open end.
    const direction = left < margin ? 1 : -1;
    let upper = -Infinity, lower = -Infinity, middle = -Infinity, tipY = top;
    for (let k = 0; k < size; k++) {
      const i = queue[k], x = direction * (i % width), y = Math.floor(i / width);
      if (y <= top + h * .15) upper = Math.max(upper, x);
      else if (y >= bottom - h * .15) lower = Math.max(lower, x);
      else if (y >= top + h * .25 && y <= bottom - h * .25 && x > middle) {
        middle = x; tipY = y;
      }
    }
    if (middle - Math.max(upper, lower) >= Math.max(2, w * .22)) tips.push({ x: middle * direction, y: tipY, direction });
  }

  const point = (x: number, y: number): ArrowPoint => ({ x: x / width, y: y / height });
  const arrows: PageArrow[] = [];
  for (const shaft of shafts) {
    const candidates = tips.filter(tip => {
      const topEnd = tip.y - shaft.top < shaft.bottom - tip.y;
      const offset = tip.direction * (tip.x - (topEnd ? shaft.topX : shaft.bottomX));
      return Math.abs(tip.y - (topEnd ? shaft.top : shaft.bottom)) <= radius * 1.8 &&
        offset >= 0 && offset < .065 * side;
    });
    if (candidates.length !== 1) continue;
    const [tip] = candidates;
    const tailAtTop = tip.y > (shaft.top + shaft.bottom) / 2;
    arrows.push({ tail: point(tailAtTop ? shaft.topX : shaft.bottomX, tailAtTop ? shaft.top : shaft.bottom),
      head: point(tip.x, tip.y) });
  }
  return arrows;
}
