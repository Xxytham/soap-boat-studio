// Turns text into closed 2D contours (mm) using a vendored Roboto Bold font.
import { parse } from '../vendor/opentype/opentype.module.js?v=20261205170223';

let font = null;
export async function loadFont() {
  if (font) return;
  const url = new URL('../vendor/fonts/roboto-latin-700-normal.woff', import.meta.url);
  let buf;
  if (typeof process !== 'undefined' && process.versions?.node && url.protocol === 'file:') {
    const fs = await import('node:fs');
    const b = fs.readFileSync(url);
    buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  } else {
    buf = await (await fetch(url)).arrayBuffer();
  }
  font = parse(buf);
}

/**
 * Contours for one line of text, cap height = 1 unit, baseline at y = 0,
 * starting at x = 0 (y up). Returns { contours, width }.
 */
function lineContours(str) {
  const size = 1 / 0.711;                        // Roboto cap height ≈ 0.711 em
  const path = font.getPath(str, 0, 0, size);
  const contours = [];
  let cur = null, px = 0, py = 0;
  const push = (x, y) => { cur.push([x, -y]); px = x; py = y; };
  for (const c of path.commands) {
    if (c.type === 'M') { if (cur && cur.length > 2) contours.push(cur); cur = []; push(c.x, c.y); }
    else if (c.type === 'L') push(c.x, c.y);
    else if (c.type === 'Q') {
      const x0 = px, y0 = py;
      for (let i = 1; i <= 6; i++) {
        const t = i / 6, u = 1 - t;
        push(u * u * x0 + 2 * u * t * c.x1 + t * t * c.x, u * u * y0 + 2 * u * t * c.y1 + t * t * c.y);
      }
    } else if (c.type === 'C') {
      const x0 = px, y0 = py;
      for (let i = 1; i <= 8; i++) {
        const t = i / 8, u = 1 - t;
        push(u * u * u * x0 + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t * t * t * c.x,
          u * u * u * y0 + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t * t * t * c.y);
      }
    } else if (c.type === 'Z') { if (cur && cur.length > 2) contours.push(cur); cur = null; }
  }
  if (cur && cur.length > 2) contours.push(cur);
  return { contours, width: font.getAdvanceWidth(str, size) };
}

/**
 * Contours for (possibly multi-line) text, cap height `h` mm, centred on the
 * origin. `mirror` flips it left-right so it reads correctly from below.
 */
export function textContours(lines, h, mirror = false) {
  const gap = 0.55;                                // line gap, in cap heights
  const out = [];
  const n = lines.length;
  let maxW = 0;
  lines.forEach((ln, i) => {
    const { contours, width } = lineContours(ln);
    maxW = Math.max(maxW, width);
    const yOff = ((n - 1) / 2 - i) * (1 + gap) - 0.5;   // centre the block vertically
    for (const c of contours) {
      out.push(c.map(([x, y]) => {
        const X = (x - width / 2) * h, Y = (y + yOff) * h;
        return [mirror ? -X : X, Y];
      }));
    }
  });
  return { contours: out, width: maxW * h, height: (n + (n - 1) * gap) * h };
}

export function fontReady() { return !!font; }
