// Live, labelled SVG drawings. Every dimension carries data-key="<setting>"
// so hovering a control highlights its dimension (and vice versa).
import { hullPolygon } from './hull.js?v=20261205170223';

const n = (v, d = 1) => (+v).toFixed(d).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

// ids must be unique per drawing: url(#id) into a hidden panel can fail to render
const scope = (svg, pf) => svg.replace(/id="(arr|hatch|hullclip)"/g, `id="${pf}$1"`).replace(/url\(#(arr|hatch|hullclip)\)/g, `url(#${pf}$1)`);

const DEFS = `<defs>
  <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0,1 L10,5 L0,9 z" fill="context-stroke"/></marker>
  <pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
    <rect width="5" height="5" fill="#dfe8f1"/><line x1="0" y1="0" x2="0" y2="5" stroke="#9fb3c8" stroke-width="2"/></pattern>
</defs>`;

function dimH(x1, x2, y, label, key, ey1, ey2) {
  const ext = [ey1 != null ? `<line class="ext" x1="${x1}" y1="${ey1}" x2="${x1}" y2="${y}"/>` : '',
    ey2 != null ? `<line class="ext" x1="${x2}" y1="${ey2}" x2="${x2}" y2="${y}"/>` : ''].join('');
  return `<g class="dim" data-key="${key}">${ext}<line class="dl" x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" marker-start="url(#arr)" marker-end="url(#arr)"/>
    <text x="${(x1 + x2) / 2}" y="${y - 5}" text-anchor="middle">${esc(label)}</text><rect class="hit" x="${Math.min(x1, x2)}" y="${y - 16}" width="${Math.abs(x2 - x1)}" height="22"/></g>`;
}
function dimV(x, y1, y2, label, key, ex1, ex2, side = 'left') {
  const ext = [ex1 != null ? `<line class="ext" x1="${ex1}" y1="${y1}" x2="${x}" y2="${y1}"/>` : '',
    ex2 != null ? `<line class="ext" x1="${ex2}" y1="${y2}" x2="${x}" y2="${y2}"/>` : ''].join('');
  const tx = side === 'left' ? x - 6 : x + 6;
  return `<g class="dim" data-key="${key}">${ext}<line class="dl" x1="${x}" y1="${y1}" x2="${x}" y2="${y2}" marker-start="url(#arr)" marker-end="url(#arr)"/>
    <text x="${tx}" y="${(y1 + y2) / 2 + 4}" text-anchor="${side === 'left' ? 'end' : 'start'}">${esc(label)}</text>
    <rect class="hit" x="${side === 'left' ? x - 70 : x - 4}" y="${Math.min(y1, y2)}" width="74" height="${Math.max(8, Math.abs(y2 - y1))}"/></g>`;
}
function leader(px, py, tx, ty, label, key) {
  const anchor = tx < px ? 'end' : 'start';
  const lx = tx + (anchor === 'end' ? -4 : 4);
  return `<g class="dim" data-key="${key}"><line class="dl" x1="${tx}" y1="${ty}" x2="${px}" y2="${py}" marker-end="url(#arr)"/>
    <circle class="dot" cx="${tx}" cy="${ty}" r="1.5"/><text x="${lx}" y="${ty + 4}" text-anchor="${anchor}">${esc(label)}</text>
    <rect class="hit" x="${anchor === 'end' ? lx - 110 : lx}" y="${ty - 10}" width="110" height="18"/></g>`;
}

/** Top view + side section of the boat. p = resolved boat params, r = analysis. */
export function boatDiagram(p, r, minFreeboard) {
  const L = p.length, B = p.beam;
  const s = Math.min(360 / L, 150 / B);
  const x0 = 125, top = 92, yc = top + (B / 2) * s;
  const W = x0 + L * s + 115;
  const X = (x) => x0 + x * s, Y = (y) => yc - y * s;
  const poly = hullPolygon(p, 48);
  const path = 'M' + poly.map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join('L') + 'Z';
  const tw = p.wallThickness, sw = p.slotWidth, tsw = p.slotWallThickness, rw = p.wellDiameter / 2, xw = p.wellPosition * L;
  const Lb = Math.min(p.bowLength, L * 0.95);

  let g = `<clipPath id="hullclip"><path d="${path}"/></clipPath>`;
  g += `<path d="${path}" fill="#eaf2fa"/>`;
  g += `<path d="${path}" fill="none" stroke="#7d98b3" stroke-width="${2 * tw * s}" clip-path="url(#hullclip)"/>`;
  g += `<g clip-path="url(#hullclip)">
    <rect x="${X(-1)}" y="${Y(sw / 2 + tsw)}" width="${(xw + 1) * s}" height="${(sw + 2 * tsw) * s}" fill="#7d98b3"/>
    <circle cx="${X(xw)}" cy="${Y(0)}" r="${(rw + tsw) * s}" fill="#7d98b3"/>
    <circle cx="${X(xw)}" cy="${Y(0)}" r="${rw * s}" fill="#cfe3f5"/>
    <rect x="${X(-1)}" y="${Y(sw / 2)}" width="${(xw + 1) * s}" height="${sw * s}" fill="#fff"/></g>`;
  g += `<path d="${path}" fill="none" stroke="#2b4560" stroke-width="1.2"/>`;
  g += `<text class="cap" x="${X(xw)}" y="${Y(0) + 4}" text-anchor="middle">soap</text>`;
  g += `<text class="cap" x="${X(0) + 4}" y="${Y(-B / 2) - 6}" >stern</text><text class="cap" x="${X(L) - 2}" y="${Y(0) - 8}" text-anchor="end">bow</text>`;

  // dimensions
  const yBot = Y(-B / 2);
  g += dimH(X(0), X(L), yBot + 24, `length ${n(L)}`, 'length', yBot + 2, Y(0));
  g += dimV(X(0) - 22, Y(B / 2), Y(-B / 2), `beam ${n(B)}`, 'beam', X(0) - 2, X(0) - 2);
  // rows above the hull: bow (−16), well centre (−42), leader labels (−70)
  g += dimH(X(L - Lb), X(L), top - 16, `bow ${n(Lb)}`, 'bowLength', Y(B / 2) - 2, Y(0) - 2);
  g += dimH(X(0), X(xw), top - 42, `well centre ${n(xw)} (${n(p.wellPosition * 100, 0)}%)`, 'wellPosition', Y(B / 2) - 2, Y(rw + tsw) - 2);
  const a = Math.PI / 4;
  g += leader(X(xw) + Math.cos(a) * rw * s, Y(0) - Math.sin(a) * rw * s, X(xw) + rw * s + 22, top - 70, `well Ø ${n(p.wellDiameter)}`, 'wellDiameter');
  g += leader(X(xw * 0.3), Y(0), X(xw * 0.3) - 12, top - 70, `slot ${n(sw, 2)}`, 'slotWidth');
  g += leader(X(xw * 0.55), Y(sw / 2 + tsw / 2), X(xw * 0.55) + 12, top - 70, `slot wall ${n(tsw, 2)}`, 'slotWallThickness');
  g += leader(X(L * 0.3), Y(-B / 2 + tw / 2), X(L * 0.3) - 14, yBot + 48, `wall ${n(tw, 2)}`, 'wallThickness');
  if (p.cornerRadius > 0.05) g += leader(X(p.cornerRadius * 0.3), Y(B / 2 - p.cornerRadius * 0.3), X(0) - 34, top - 16, `r ${n(p.cornerRadius)}`, 'cornerRadius');

  // side section (heights exaggerated)
  const H = p.baseThickness + p.wallHeight;
  const sz = Math.max(s, 62 / H);
  const z0 = yBot + 92 + H * sz;
  const Z = (z) => z0 - z * sz;
  const d = r.sinks ? H : r.draft;
  g += `<text class="cap" x="${X(L / 2)}" y="${Z(H) - 10}" text-anchor="middle">side section, heights ×${n(sz / s, 1)}</text>`;
  g += `<rect x="${X(-L * 0.03)}" y="${Z(d)}" width="${L * 1.06 * s}" height="${d * sz + 12}" fill="#bcdcf3" opacity=".7"/>`;
  g += `<line x1="${X(-L * 0.03)}" y1="${Z(d)}" x2="${X(L * 1.03)}" y2="${Z(d)}" stroke="#2f7fd0" stroke-dasharray="5 3"/>`;
  g += `<text class="cap water" x="${X(L / 2)}" y="${Z(d) - 4}" text-anchor="middle">waterline</text>`;
  g += `<path d="M${X(0)},${Z(0)} H${X(L)} V${Z(H)} H${X(L - tw)} V${Z(p.baseThickness)} H${X(tw)} V${Z(H)} H${X(0)} Z" fill="url(#hatch)" stroke="#2b4560" stroke-width="1.2"/>`;
  g += dimV(X(L) + 24, Z(p.baseThickness), Z(H), `walls ${n(p.wallHeight, 2)}`, 'wallHeight', X(L) + 2, X(L) + 2, 'right');
  g += dimV(X(L) + 24, Z(0), Z(p.baseThickness), `base ${n(p.baseThickness, 2)}`, 'baseThickness', X(L) + 2, null, 'right');
  if (!r.sinks) {
    g += dimV(X(0) - 22, Z(d), Z(H), `freeboard ${n(r.freeboard, 2)}`, 'minFreeboard', X(0) - 2, X(0) - 2);
    g += dimV(X(0) - 22, Z(0), Z(d), `draft ${n(d, 2)}`, 'draft', null, null);
  }
  const h = Z(0) + 18;
  return scope(`<svg viewBox="0 0 ${W} ${h}" class="diagram-svg" role="img" aria-label="Boat dimensions">${DEFS}${g}</svg>`, 'b-');
}

/** Section through the tank along its length + a small top view. */
export function tankDiagram(t, boat, pr, pocketDepth) {
  const Lo = t.innerLength + 2 * t.wallThickness;
  const Ho = t.innerDepth + t.floorThickness;
  const s = 400 / Lo;
  const sz = Math.max(s, 90 / Ho);
  const x0 = 120, z0 = 66 + Ho * sz;
  const W = x0 + 400 + 110;
  const X = (x) => x0 + (x + Lo / 2) * s, Z = (z) => z0 - z * sz;
  const wt = t.wallThickness, ft = t.floorThickness, Li = t.innerLength;
  const gap = Math.max(2.5, pr.fitClearance * s);             // exaggerated for visibility
  let g = '';
  g += `<text class="cap" x="${x0}" y="14">section along the length, heights ×${n(sz / s, 1)}, gaps exaggerated</text>`;
  // tank walls + floor
  g += `<path d="M${X(-Lo / 2)},${Z(0)} H${X(Lo / 2)} V${Z(Ho)} H${X(Li / 2)} V${Z(ft)} H${X(-Li / 2)} V${Z(Ho)} H${X(-Lo / 2)} Z" fill="url(#hatch)" stroke="#2b4560" stroke-width="1.2"/>`;
  // insert with a wavy top
  const lvl = ft + t.waterLevel;
  const amp = t.waveHeight / 2;
  const xa = X(-Li / 2) + gap, xb = X(Li / 2) - gap;
  const pts = [];
  const lam = t.windLength, lamS = t.swellLength;
  const bx0 = Li / 2 - Math.max(Math.min(9, t.innerWidth / 6) + 8, 0.1 * Li) - boat.length;   // stern x of the boat (auto placement)
  for (let i = 0; i <= 160; i++) {
    const xm = -Li / 2 + (Li * i) / 160;
    let h = amp * (0.6 * Math.sin((2 * Math.PI * xm) / lam + 1) + 0.4 * Math.sin((2 * Math.PI * xm) / lamS));
    if (t.boatSlot && xm > bx0 - 7 && xm < bx0 + boat.length + 7) h *= 0.15;
    pts.push(`${(xa + ((xb - xa) * i) / 160).toFixed(1)},${Z(lvl + h).toFixed(1)}`);
  }
  g += `<path d="M${xa},${Z(ft)} L${pts.join(' L')} L${xb},${Z(ft)} Z" fill="#3f8fd2" opacity=".85"/>`;
  if (t.boatSlot) {
    const bs = X(bx0), be = X(bx0 + boat.length), bz = Z(lvl - pocketDepth);
    g += `<rect x="${bs}" y="${Z(lvl) - 1}" width="${be - bs}" height="${bz - Z(lvl) + 1}" fill="#fff"/>`;
    const H = boat.baseThickness + boat.wallHeight;
    g += `<rect x="${bs + 1}" y="${Z(lvl - pocketDepth + H)}" width="${be - bs - 2}" height="${H * sz}" fill="#f0a04b" stroke="#a86416"/>`;
    if (t.storage) {
      const sh = H + 0.8;
      g += `<rect x="${bs - 1}" y="${Z(ft + sh)}" width="${be - bs + 2}" height="${sh * sz}" fill="#fff" stroke="#2b4560" stroke-dasharray="3 2"/>`;
      g += `<rect x="${bs + 2}" y="${Z(ft + H)}" width="${be - bs - 4}" height="${H * sz}" fill="#f0a04b" opacity=".45"/>`;
      g += leader(bs + 20, Z(ft + sh / 2), bs - 12, Z(0) + 20, 'boat stored here', 'storage');
    }
    g += leader((bs + be) / 2, Z(lvl + H) - 1, (bs + be) / 2 + 2, Z(Ho) + 16, `pocket ${n(pocketDepth, 2)} = draft`, 'boatSlot');
  }
  g += `<line x1="${X(-Lo / 2) - 10}" y1="${Z(lvl)}" x2="${xa + 30}" y2="${Z(lvl)}" stroke="#2f7fd0" stroke-dasharray="4 3"/>`;
  // dims
  g += dimH(X(-Li / 2), X(Li / 2), Z(Ho) - 12, `inner length ${n(Li)}`, 'innerLength', Z(Ho) - 2, Z(Ho) - 2);
  g += dimV(X(Lo / 2) + 26, Z(ft), Z(Ho), `depth ${n(t.innerDepth)}`, 'innerDepth', X(Lo / 2) + 2, X(Lo / 2) + 2, 'right');
  g += dimV(X(-Lo / 2) - 18, Z(ft), Z(lvl), `water ${n(t.waterLevel)}`, 'waterLevel', X(-Lo / 2) - 2, X(-Lo / 2) - 2);
  g += leader(X(-Lo / 2 + wt / 2), Z(Ho * 0.85), X(-Lo / 2) - 14, Z(Ho) - 6, `wall ${n(wt, 2)}`, 'wallThickness');
  g += leader(X(-Li / 4), Z(ft / 2), X(-Li / 4) - 20, Z(0) + 20, `floor ${n(ft, 2)}`, 'floorThickness');
  g += leader(xb + gap / 2, Z(ft + t.waterLevel * 0.5), xb - 30, Z(0) + 38, `fit gap ${n(pr.fitClearance, 2)} mm/side (printer)`, 'fitClearance');
  const cx = X(-Li * 0.12);
  g += leader(cx, Z(lvl + amp * 0.9), cx + 30, Z(Ho) + 14 - 30 + 30, `waves Hs ${n(t.waveHeight, 1)}`, 'waveHeight');

  // top view
  const sT = Math.min(s * 0.55, 95 / (t.innerWidth + 2 * wt));
  const tx0 = x0, ty0 = z0 + 52;
  const lo = Lo * sT, wo = (t.innerWidth + 2 * wt) * sT, ro = (t.innerRadius + wt) * sT;
  const li = Li * sT, wi = t.innerWidth * sT, ri = t.innerRadius * sT;
  g += `<text class="cap" x="${tx0}" y="${ty0 - 8}">top view</text>`;
  g += `<rect x="${tx0}" y="${ty0}" width="${lo}" height="${wo}" rx="${ro}" fill="url(#hatch)" stroke="#2b4560"/>`;
  g += `<rect x="${tx0 + wt * sT}" y="${ty0 + wt * sT}" width="${li}" height="${wi}" rx="${ri}" fill="#3f8fd2"/>`;
  if (t.boatSlot) {
    const bx = tx0 + wt * sT + (bx0 + Li / 2) * sT, by = ty0 + wo / 2;
    const bl = boat.length * sT, bb = boat.beam * sT;
    g += `<path d="M${bx},${by - bb / 2} h${bl * 0.55} q${bl * 0.45},0 ${bl * 0.45},${bb / 2} q0,${bb / 2} ${-bl * 0.45},${bb / 2} h${-bl * 0.55} z" fill="#f0a04b" stroke="#a86416"/>`;
    const w0 = bx, w1 = tx0 + wt * sT + 6;
    if (t.wake) g += `<path d="M${w0},${by} L${Math.max(w1, w0 - 120)},${by - Math.min(wi / 2 - 4, 40)} M${w0},${by} L${Math.max(w1, w0 - 120)},${by + Math.min(wi / 2 - 4, 40)}" stroke="#e6f6ff" stroke-width="1.5" stroke-dasharray="3 3"/>`;
  }
  g += dimV(tx0 + lo + 22, ty0 + wt * sT, ty0 + wt * sT + wi, `inner width ${n(t.innerWidth)}`, 'innerWidth', tx0 + lo + 2, tx0 + lo + 2, 'right');
  g += leader(tx0 + wt * sT + ri * 0.3, ty0 + wt * sT + ri * 0.3, tx0 - 12, ty0 + 10, `corner r ${n(t.innerRadius)}`, 'innerRadius');
  const h = ty0 + wo + 12;
  return scope(`<svg viewBox="0 0 ${W} ${h}" class="diagram-svg" role="img" aria-label="Tank dimensions">${DEFS}${g}</svg>`, 't-');
}
