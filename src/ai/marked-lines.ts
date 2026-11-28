// Geometry is measured on the preview. Crop pixels always come from the original bitmap.
import { parseRegion, type Region } from "./prompts";
import { hasTextEvidence } from "./region-evidence";

export type Mark = { region: Region; baseline?: number[] };
type Run = { left: number; last: number; rows: number[]; coloured: boolean };

function chroma(data: Uint8ClampedArray, i: number) {
  return Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
}

function underline(image: ImageData, run: Run): Mark | undefined {
  const { data, width, height } = image;
  const { left, rows } = run;
  const span = run.last - left + 1;
  if (span < Math.max(24, width * .09)) return;
  // Fit the baseline inside the endpoints so a connected arrow tip can't tilt the crop.
  const middle = (a: number, b: number) => {
    const sample = rows.slice(Math.floor(rows.length * a), Math.ceil(rows.length * b)).sort((x, y) => x - y);
    return sample[Math.floor(sample.length / 2)];
  };
  const start = middle(.15, .25), end = middle(.75, .85);
  const slope = (end - start) / (.6 * span);
  if (Math.abs(slope) > .22) return;
  const near = rows.filter((row, i) => Math.abs(row - start - slope * (i - .2 * span)) <= Math.max(4, height * .009)).length;
  if (near < rows.length * .9) return;
  // A horizontal arrow has ink on both diagonal wings near its tip. The
  // vertical connector sometimes attached to an underline has no such wings.
  const wing = Math.max(4, Math.round(height * .009));
  for (const direction of [1, -1]) {
    const tip = direction === 1 ? left : run.last;
    const tipY = rows[tip - left];
    let paired = 0;
    for (let d = 3; d <= wing + 2; d++) {
      const x = tip + direction * d;
      const wings = [-1, 1].every(side => {
        for (let offset = Math.ceil(.35 * d); offset <= d; offset++) {
          const y = tipY + side * offset;
          if (y <= 0 || y >= height - 1) continue;
          const i = (y * width + x) * 4;
          const paper = (Math.max(0, tipY - 2 * wing) * width + x) * 4;
          if (run.coloured ? chroma(data, i) - chroma(data, paper) > 20 : data[paper + 1] - data[i + 1] > 45) return true;
        }
        return false;
      });
      if (wings) paired++;
    }
    if (paired >= wing * .8) return;
  }
  const baseline = (x: number) => rows[x - left];

  // In baseline-aligned rows, locate the nearest continuous row group with letter strokes.
  // Require strokes spread across the line. A margin arrow on otherwise blank paper fails.
  const limit = Math.max(12, Math.round(height * .05));
  let first = 0, last = 0;
  for (let dy = 2; dy <= limit; dy++) {
    let edges = 0, groups = 0;
    for (let x = left + 2; x <= run.last; x++) {
      const y = baseline(x) - dy;
      if (y < 0 || y >= height) continue;
      const i = 4 * (y * width + x);
      if (Math.abs(data[i + 1] - data[i - 7]) < 27) continue;
      edges++;
      groups |= 1 << Math.min(3, Math.floor(4 * (x - left) / span));
    }
    if (edges >= Math.max(4, span * .045) && (groups & (groups - 1)) !== 0) {
      if (!first) first = dy;
      last = dy;
    } else if (last && dy - last >= 2) break;
  }
  if (!first || first > Math.max(6, height * .011) || last - first < 3 || last === limit) return;
  const top = Math.max(0, Math.min(...rows) - last - 2);
  const bottom = Math.min(height, Math.max(...rows) + 1);
  // A dark edge beneath coloured paper can resemble an underline. Check the
  // background of the putative text line before reading handwriting on that paper.
  let tinted = 0;
  for (let x = left; x <= run.last; x++) {
    const y = Math.max(0, baseline(x) - last);
    const i = (y * width + x) * 4;
    if (chroma(data, i) > 45) tinted++;
  }
  if (tinted > span * .4) return;
  const region = { x: left / width, y: top / height, width: span / width, height: (bottom - top) / height };
  return { region, baseline: rows.map(y => (y + 1) / height) };
}

export function findMarks(image: ImageData, bands: number[][]): Mark[] {
  const { data, width, height } = image;
  const marks: Mark[] = [];
  for (const band of bands) {
    const region = parseRegion(band);
    if (region && hasTextEvidence(image, region)) marks.push({ region });
  }
  // Follow thin continuous ink across columns. Both sides of the stroke must contrast
  // with paper, so filled sticky notes and the edge of a page cannot form a baseline.
  const radius = Math.max(3, Math.round(height * .005));
  let active: Run[] = [];
  for (let x = 0; x <= width; x++) {
    const next: Run[] = [];
    for (let y = radius; x < width && y < height - radius; y++) {
      const i = 4 * (y * width + x) + 1, offset = radius * width * 4;
      const colour = chroma(data, i - 1);
      const coloured = colour - Math.max(chroma(data, i - 1 - offset), chroma(data, i - 1 + offset)) >= 18;
      if (!coloured && Math.min(data[i - offset], data[i + offset]) - data[i] < 45) continue;
      const index = active.findIndex(r => r.coloured === coloured && Math.abs(r.rows[r.rows.length - 1] - y) <= 2);
      if (index >= 0) {
        const [run] = active.splice(index, 1);
        while (run.last < x) { run.rows.push(y); run.last++; }
        next.push(run);
      } else next.push({ left: x, last: x, rows: [y], coloured });
      if (!coloured && y + 1 < height - radius && chroma(data, i - 1 + width * 4) > colour + 10) continue;
      y += radius - 1;
    }
    for (const run of active) {
      if (x < width && run.coloured && x - run.last <= 4) {
        next.push(run);
        continue;
      }
      const mark = underline(image, run);
      if (mark) marks.push(mark);
    }
    active = next;
  }
  return marks;
}

/** Deskew a single marked line. A rectangular page crop would also include adjacent
 * lines near the ends of a slanted underline. */
export function cropMark(bitmap: ImageBitmap, { region, baseline }: Mark) {
  const x = region.x * bitmap.width, y = region.y * bitmap.height;
  const width = region.width * bitmap.width;
  const height = baseline ? (Math.min(...baseline) - region.y) * bitmap.height : region.height * bitmap.height;
  const scale = Math.min(1, 768 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Chrome could not prepare the marked line.");
  if (!baseline) ctx.drawImage(bitmap, x, y, width, height, 0, 0, canvas.width, canvas.height);
  else {
    // Sample the original along the actual stroke, including page curvature.
    for (let col = 0; col < canvas.width; col++) {
      const fraction = col / canvas.width;
      const bottom = baseline[Math.floor(fraction * baseline.length)] * bitmap.height;
      ctx.drawImage(bitmap, x + fraction * width, bottom - height, width / canvas.width, height,
        col, 0, 1, canvas.height);
    }
  }
  return canvas;
}
