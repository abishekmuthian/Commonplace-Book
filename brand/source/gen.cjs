const fs = require('fs');
const rough = require('roughjs/bundled/rough.cjs.js');
const opentype = require('opentype.js');

let INK = '#1f2a44', PAPER = '#fbf6ea', NOTE = '#f6d37a', SOFT = '#8a93a6', BG = null, HOLE = null;
const font = opentype.loadSync(__dirname + '/node_modules/@fontsource/caveat/files/caveat-latin-700-normal.woff');

let seed = 7;
const gen = rough.generator();
function R(drawable) {
  return gen.toPaths(drawable).map(p =>
    `<path d="${p.d}" stroke="${p.stroke}" stroke-width="${p.strokeWidth}" fill="${p.fill || 'none'}" stroke-linecap="round" stroke-linejoin="round"/>`).join('\n');
}
const o = (x = {}) => Object.assign({ stroke: INK, strokeWidth: 5, roughness: 1.3, bowing: 1.2, seed: seed++ }, x);
const path = (d, x) => R(gen.path(d, o(x)));
const line = (a, b, c, d, x) => R(gen.line(a, b, c, d, o(x)));
const poly = (pts, x) => R(gen.polygon(pts, o(x)));

// cursive "handwriting": looping prolate-cycloid with a little jitter
function scribble(x0, y0, w, h, rnd = 1) {
  let s = rnd * 9301;
  const rand = () => ((s = (s * 9301 + 49297) % 233280) / 233280) - 0.5;
  const pts = [];
  const loops = Math.max(3, Math.round(w / (h * 0.9)));
  const N = loops * 24;
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * loops * 2 * Math.PI;
    const amp = h * (0.45 + 0.25 * Math.sin(i * 0.11 + rnd));
    const x = x0 + (t / (loops * 2 * Math.PI)) * w - amp * 0.55 * Math.sin(t);
    const y = y0 - amp * 0.5 * (1 - Math.cos(t)) + rand() * 1.2;
    pts.push([x, y]);
  }
  return 'M' + pts.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L');
}
const hand = (x, y, w, h, r, sw = 4) =>
  `<path d="${scribble(x, y, w, h, r)}" stroke="${INK}" stroke-width="${sw}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;

function text(str, x, y, size, color = INK, anchor = 'middle') {
  const p = font.getPath(str, 0, 0, size);
  const bb = p.getBoundingBox();
  const w = bb.x2 - bb.x1;
  const dx = anchor === 'middle' ? x - w / 2 - bb.x1 : x - bb.x1;
  return `<path transform="translate(${dx.toFixed(1)} ${y})" d="${p.toPathData(2)}" fill="${color}"/>`;
}

function svg(body, w = 512, h = 512) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">\n${body}\n</svg>\n`;
}

// ---------- Concept A: note strip peeling up out of an open book ----------
function conceptA() {
  seed = 11;
  let b = '';
  // pages (filled paper)
  const left = 'M70 330 Q160 300 252 330 L252 450 Q160 420 70 450 Z';
  const right = 'M260 330 Q352 300 442 330 L442 450 Q352 420 260 450 Z';
  b += path(left, { fill: PAPER, fillStyle: 'solid' });
  b += path(right, { fill: PAPER, fillStyle: 'solid' });
  // book cover edge underneath
  b += path('M60 340 L60 462 Q160 432 256 462 Q352 432 452 462 L452 340', { strokeWidth: 5 });
  // printed lines on left page
  for (let i = 0; i < 4; i++) b += line(92, 346 + i * 22, 232, 346 + i * 22 - 2, { stroke: SOFT, strokeWidth: 3, roughness: 0.8 });
  // printed lines on right page, with a gap where the note was
  b += line(282, 346, 422, 344, { stroke: SOFT, strokeWidth: 3, roughness: 0.8 });
  b += line(282, 412, 422, 410, { stroke: SOFT, strokeWidth: 3, roughness: 0.8 });
  // dashed "cut-out" hole left behind
  b += `<rect x="282" y="362" width="140" height="36" rx="4" fill="none" stroke="${HOLE||INK}" stroke-width="3" stroke-dasharray="8 8" opacity=".6"/>`;
  // lifted note strip (tilted, floating up)
  b += `<g transform="rotate(-12 330 210)">`;
  b += path('M230 170 L432 166 L436 246 L226 252 Z', { fill: NOTE, fillStyle: 'solid', strokeWidth: 5 });
  b += hand(250, 204, 150, 26, 3);
  b += hand(250, 236, 110, 22, 5, 3.5);
  b += `</g>`;
  // motion lines connecting hole to strip
  b += path('M300 300 Q294 286 292 272', { strokeWidth: 4 });
  b += path('M352 296 Q352 282 352 266', { strokeWidth: 4 });
  b += path('M404 300 Q410 286 414 270', { strokeWidth: 4 });
  return b;
}

// ---------- Concept B: page with handwritten margin note pulled out ----------
function conceptB() {
  seed = 41;
  let b = '';
  // page, slightly rotated
  b += `<g transform="rotate(-4 200 280)">`;
  b += path('M80 90 L300 84 L306 456 L84 462 Z', { fill: PAPER, fillStyle: 'solid' });
  b += path('M100 104 L320 98 L326 470', { strokeWidth: 3, stroke: SOFT });
  for (let i = 0; i < 11; i++) {
    if (i >= 4 && i <= 6) continue;
    b += line(108, 126 + i * 30, 278 - (i % 3) * 18, 125 + i * 30, { stroke: SOFT, strokeWidth: 3, roughness: 0.7 });
  }
  // where the note came from
  b += `<rect x="104" y="232" width="180" height="84" rx="8" fill="none" stroke="${INK}" stroke-width="3" stroke-dasharray="9 8" opacity=".6"/>`;
  b += `</g>`;
  // the extracted note card
  b += `<g transform="rotate(6 340 260)">`;
  b += path('M230 200 L452 196 L456 322 L226 328 Z', { fill: NOTE, fillStyle: 'solid', strokeWidth: 5.5 });
  b += hand(252, 244, 176, 26, 2);
  b += hand(252, 282, 150, 24, 8, 3.5);
  b += hand(252, 312, 80, 20, 4, 3.5);
  b += `</g>`;
  // little arrow
  b += path('M150 196 Q170 150 226 160', { strokeWidth: 4 });
  b += path('M210 146 L228 160 L208 172', { strokeWidth: 4 });
  return b;
}

// ---------- Concept C: book emblem, note slip rising out like a bookmark ----------
function conceptC() {
  seed = 71;
  let b = '';
  // note slip rising out of the top page edge
  b += `<g transform="rotate(10 300 200)">`;
  b += path('M226 60 L352 56 L358 290 L220 296 Z', { fill: NOTE, fillStyle: 'solid', strokeWidth: 5 });
  b += hand(240, 104, 96, 18, 2, 3.5);
  b += hand(240, 138, 100, 18, 6, 3.5);
  b += hand(240, 172, 64, 18, 9, 3.5);
  b += `</g>`;
  // page block (top edge of the pages, seen slightly from above)
  b += path('M150 232 L410 220 Q420 226 418 240 L160 252 Z', { fill: PAPER, fillStyle: 'solid', strokeWidth: 4.5 });
  // back cover peeking
  b += path('M410 222 L424 236 L424 452 L414 458', { strokeWidth: 5 });
  // front cover
  b += path('M150 248 L414 236 L414 458 L150 470 Z', { fill: PAPER, fillStyle: 'solid', strokeWidth: 5.5 });
  // rounded spine on the left
  b += path('M150 232 Q112 236 108 262 L108 446 Q112 472 150 470', { fill: INK, fillStyle: 'hachure', hachureGap: 7, hachureAngle: 80, fillWeight: 2.5, strokeWidth: 5.5 });
  b += path('M150 248 L150 470', { strokeWidth: 5.5 });
  b += line(110, 290, 150, 288, { strokeWidth: 4 });
  b += line(110, 420, 150, 420, { strokeWidth: 4 });
  // cover decoration: hand-drawn frame + title
  b += path('M180 280 L384 270 L386 430 L182 438 Z', { strokeWidth: 3, stroke: SOFT, roughness: 1.6 });
  b += text('CB', 284, 384, 86);
  return b;
}

// wordmark lockup (horizontal)
function lockup(markFn, name) {
  const mark = markFn();
  const body = `<g transform="translate(10 10) scale(0.9)">${mark}</g>` +
    text('Commonplace', 510, 250, 120, INK, 'start') +
    text('Book', 515, 380, 120, INK, 'start') +
    `<path d="M512 400 Q700 388 900 402" stroke="${NOTE}" stroke-width="10" fill="none" stroke-linecap="round"/>`;
  return svg(body, 1100, 480);
}


const out = process.argv[2];
const PALETTES = {
  '1-ink-and-mustard':  { INK: '#1f2a44', PAPER: '#fbf6ea', NOTE: '#f6d37a', SOFT: '#8a93a6' },
  '2-sepia-terracotta': { INK: '#3b2a1e', PAPER: '#fdf4e1', NOTE: '#e98a6b', SOFT: '#a8957f' },
  '3-forest-sage':      { INK: '#1e3a2f', PAPER: '#f5f2e8', NOTE: '#a9d6b5', SOFT: '#8fa397' },
  '4-fountain-blue':    { INK: '#1d3f8f', PAPER: '#ffffff', NOTE: '#ffc98b', SOFT: '#9aabcf' },
  '5-plum-blush':       { INK: '#3a1f3d', PAPER: '#fcf5f0', NOTE: '#f4a6b7', SOFT: '#a6909f' },
  '6-highlighter-mono': { INK: '#111111', PAPER: '#ffffff', NOTE: '#fff04d', SOFT: '#9a9a9a' },
  '7-teal-coral':       { INK: '#0f3d46', PAPER: '#f4fbfa', NOTE: '#ff8f70', SOFT: '#86a9ad' },
  '8-dark-mode':        { INK: '#f1e9d6', PAPER: '#2b303b', NOTE: '#f6d37a', SOFT: '#7d8597', BG: '#171a21', HOLE: '#f1e9d6', NOTEINK: '#1f2a44' },
};
const VB = '46 112 420 380';
const dir = out + '/a-colors'; fs.mkdirSync(dir, { recursive: true });
for (const [k, p] of Object.entries(PALETTES)) {
  ({ INK, PAPER, NOTE, SOFT } = p); BG = p.BG || null; HOLE = p.HOLE || null;
  let mark = conceptA();
  if (p.NOTEINK) { // handwriting on the light note stays dark in dark mode
    const g0 = mark.indexOf('<g transform="rotate(-12'), g1 = mark.indexOf('</g>', g0);
    mark = mark.slice(0, g0) + mark.slice(g0, g1).split(INK).join(p.NOTEINK) + mark.slice(g1);
  }
  const bg = BG ? `<rect x="-1000" y="-1000" width="3000" height="3000" fill="${BG}"/>` : '';
  fs.writeFileSync(`${dir}/logo-a-${k}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${VB}" width="512" height="463">\n${bg}${mark}\n</svg>\n`);
  const lk = (BG ? `<rect width="1120" height="440" fill="${BG}"/>` : '') +
    `<svg x="20" y="30" width="420" height="380" viewBox="${VB}">${mark}</svg>` +
    text('Commonplace', 470, 215, 120, INK, 'start') +
    text('Book', 475, 345, 120, INK, 'start') +
    `<path d="M472 368 Q680 356 880 370" stroke="${NOTE}" stroke-width="10" fill="none" stroke-linecap="round"/>`;
  fs.writeFileSync(`${dir}/lockup-a-${k}.svg`, svg(lk, 1120, 440));
}
console.log(Object.keys(PALETTES).join(' '));
