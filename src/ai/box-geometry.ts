import type { Region } from "./prompts";

/** Normalized dimensions before rotating clockwise around the center in photo pixels. */
export type BoxRegion = Region & { angle?: number };
type Point = { x: number; y: number };
type Size = { width: number; height: number };
export type Corner = "nw" | "ne" | "sw" | "se";
export const corners: Corner[] = ["nw", "ne", "se", "sw"];
export const radians = (degrees: number) => degrees * Math.PI / 180;
const degrees = (rad: number) => rad * 180 / Math.PI;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export function center(r: Region, size: Size): Point {
  return { x: (r.x + r.width / 2) * size.width, y: (r.y + r.height / 2) * size.height };
}

export function turn(p: Point, angle: number): Point {
  const cos = Math.cos(radians(angle)), sin = Math.sin(radians(angle));
  return { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos };
}

export function vertices(r: BoxRegion, size: Size): Point[] {
  const c = center(r, size);
  return corners.map(corner => {
    const offset = turn({
      x: (corner.endsWith("w") ? -.5 : .5) * r.width * size.width,
      y: (corner.startsWith("n") ? -.5 : .5) * r.height * size.height,
    }, r.angle ?? 0);
    return { x: c.x + offset.x, y: c.y + offset.y };
  });
}

export function moveBox(r: BoxRegion, dx: number, dy: number, size: Size): BoxRegion {
  const points = vertices(r, size);
  const xs = points.map(p => p.x / size.width), ys = points.map(p => p.y / size.height);
  return { ...r, x: r.x + clamp(dx, -Math.min(...xs), 1 - Math.max(...xs)),
    y: r.y + clamp(dy, -Math.min(...ys), 1 - Math.max(...ys)) };
}

/** Stop at the first page edge crossed along the arc, even if its endpoint fits again. */
export function rotateBox(r: BoxRegion, delta: number, size: Size): BoxRegion {
  const c = center(r, size);
  const direction = Math.sign(delta);
  let arc = Math.abs(radians(delta));
  for (const p of vertices(r, size)) {
    const dx = p.x - c.x, dy = p.y - c.y;
    const radius = Math.hypot(dx, dy);
    const phase = Math.atan2(dy, dx);
    const edges = [size.width - c.x, size.height - c.y, c.x, c.y];
    edges.forEach((distance, i) => {
      if (distance >= radius) return;
      // At entry the corner's projection onto the outward normal first exceeds distance.
      const entry = direction * (i * Math.PI / 2 - phase) - Math.acos(clamp(distance / radius, -1, 1));
      const tau = 2 * Math.PI;
      const travel = ((entry % tau) + tau) % tau;
      arc = Math.min(arc, travel > tau - 1e-8 ? 0 : travel);
    });
  }
  const angle = (r.angle ?? 0) + direction * degrees(arc);
  return { ...r, angle: ((angle + 180) % 360 + 360) % 360 - 180 };
}

/** The opposite corner stays fixed. All four vertices move linearly with drag progress. */
export function resizeBox(r: BoxRegion, corner: Corner, dx: number, dy: number, size: Size): BoxRegion {
  const angle = r.angle ?? 0;
  const local = turn({ x: dx, y: dy }, -angle);
  const sx = corner.endsWith("w") ? -1 : 1, sy = corner.startsWith("n") ? -1 : 1;
  const points = vertices(r, size);
  let progress = 1;
  for (const [i, name] of corners.entries()) {
    const step = turn({
      x: name[1] === corner[1] ? local.x : 0,
      y: name[0] === corner[0] ? local.y : 0,
    }, angle);
    const p = points[i];
    if (step.x > 0) progress = Math.min(progress, (size.width - p.x) / step.x);
    if (step.x < 0) progress = Math.min(progress, -p.x / step.x);
    if (step.y > 0) progress = Math.min(progress, (size.height - p.y) / step.y);
    if (step.y < 0) progress = Math.min(progress, -p.y / step.y);
  }
  progress = Math.max(0, progress);
  const width = Math.abs(r.width + sx * local.x * progress / size.width);
  const height = Math.abs(r.height + sy * local.y * progress / size.height);
  return { ...r, x: r.x + (r.width - width + dx * progress / size.width) / 2,
    y: r.y + (r.height - height + dy * progress / size.height) / 2, width, height };
}

export function pointDistance(r: BoxRegion, p: Point, size: Size) {
  const c = center(r, size);
  const local = turn({ x: p.x * size.width - c.x, y: p.y * size.height - c.y }, -(r.angle ?? 0));
  return Math.hypot(Math.max(0, Math.abs(local.x) - r.width * size.width / 2),
    Math.max(0, Math.abs(local.y) - r.height * size.height / 2));
}

/** Minimum horizontal or vertical travel until the actual rectangles touch.
 * Project onto both rectangles' axes and intersect the allowed translation intervals. */
export function alignedDistance(a: BoxRegion, b: BoxRegion, size: Size) {
  if (!a.angle && !b.angle) {
    const x = size.width * Math.max(0, a.x - b.x - b.width, b.x - a.x - a.width);
    const y = size.height * Math.max(0, a.y - b.y - b.height, b.y - a.y - a.height);
    return x > 0 && y > 0 ? Infinity : Math.max(x, y);
  }
  const av = vertices(a, size), bv = vertices(b, size);
  const ranges = [[-Infinity, Infinity], [-Infinity, Infinity]];
  for (const box of [a, b]) {
    for (const axis of [{ x: 1, y: 0 }, { x: 0, y: 1 }]) {
      const n = turn(axis, box.angle ?? 0);
      const project = (p: Point) => p.x * n.x + p.y * n.y;
      const ap = av.map(project), bp = bv.map(project);
      const lo = Math.min(...bp) - Math.max(...ap), hi = Math.max(...bp) - Math.min(...ap);
      [n.x, n.y].forEach((speed, i) => {
        if (Math.abs(speed) < 1e-10) {
          if (lo > 1e-8 || hi < -1e-8) ranges[i][0] = Infinity;
        } else {
          ranges[i][0] = Math.max(ranges[i][0], Math.min(lo / speed, hi / speed));
          ranges[i][1] = Math.min(ranges[i][1], Math.max(lo / speed, hi / speed));
        }
      });
    }
  }
  return Math.min(...ranges.map(([lo, hi]) => lo <= hi ? Math.max(0, lo, -hi) : Infinity));
}
