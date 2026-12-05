// Solid modelling for the boat, tank and water insert.
// Uses manifold-3d (WASM) so every exported STL is a single watertight,
// manifold solid that slicers accept without repair.
import Module from '../vendor/manifold/manifold.js?v=202612050316';
import { hullPolygon, polyMoments } from './hull.js?v=202612050316';

let M = null;
export async function initGeometry() {
  if (M) return;
  M = await Module();
  M.setup();
}

// --- tiny scoped allocator: every WASM object created through T() is freed
// at the end of the build, so live previews do not leak memory.
let trash = [];
const T = (o) => { trash.push(o); return o; };
function scoped(fn) {
  const saved = trash;
  trash = [];
  try { return fn(); }
  finally { for (const o of trash) { try { o.delete(); } catch (_) { /* already freed */ } } trash = saved; }
}

const SEG = 96;

function rect(x0, x1, y0, y1) {
  return T(T(M.CrossSection.square([x1 - x0, y1 - y0])).translate([x0, y0]));
}
function circle(r, x = 0, y = 0) {
  return T(T(M.CrossSection.circle(r, SEG)).translate([x, y]));
}
function roundedRect(L, W, r) {
  r = Math.max(0, Math.min(r, L / 2 - 0.01, W / 2 - 0.01));
  if (r < 0.05) return T(M.CrossSection.square([L, W], true));
  const core = T(M.CrossSection.square([L - 2 * r, W - 2 * r], true));
  return T(core.offset(r, 'Round', 2, SEG));
}
function extrude(cs, h, z0 = 0) {
  const m = T(cs.extrude(h));
  return z0 ? T(m.translate([0, 0, z0])) : m;
}

function meshOut(man) {
  const mesh = man.getMesh();
  const np = mesh.numProp;
  let vert = mesh.vertProperties;
  if (np !== 3) {
    const n = vert.length / np;
    const v = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { v[i * 3] = vert[i * np]; v[i * 3 + 1] = vert[i * np + 1]; v[i * 3 + 2] = vert[i * np + 2]; }
    vert = v;
  } else {
    vert = new Float32Array(vert);
  }
  return { vert, tri: new Uint32Array(mesh.triVerts) };
}

function meshCentroid({ vert, tri }) {
  let V = 0, cx = 0, cy = 0, cz = 0;
  for (let t = 0; t < tri.length; t += 3) {
    const a = tri[t] * 3, b = tri[t + 1] * 3, c = tri[t + 2] * 3;
    const ax = vert[a], ay = vert[a + 1], az = vert[a + 2];
    const bx = vert[b], by = vert[b + 1], bz = vert[b + 2];
    const qx = vert[c], qy = vert[c + 1], qz = vert[c + 2];
    const v = (ax * (by * qz - bz * qy) - ay * (bx * qz - bz * qx) + az * (bx * qy - by * qx)) / 6;
    V += v; cx += v * (ax + bx + qx) / 4; cy += v * (ay + by + qy) / 4; cz += v * (az + bz + qz) / 4;
  }
  return { volume: V, x: cx / V, y: cy / V, z: cz / V };
}

function bbox({ vert }) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vert.length; i += 3) {
    for (let k = 0; k < 3; k++) { const v = vert[i + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
  }
  return { min: mn, max: mx, size: [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]] };
}

// ---------------------------------------------------------------- BOAT ----

function hullCS(p, grow = 0) {
  let cs = T(new M.CrossSection([hullPolygon(p)], 'Positive'));
  const r = Math.max(0, Math.min(p.cornerRadius || 0, p.beam / 4));
  if (r > 0.01) cs = T(T(cs.offset(-r, 'Round', 2, SEG)).offset(r, 'Round', 2, SEG));
  if (grow > 0) cs = T(cs.offset(grow, 'Round', 2, SEG));
  return cs;
}

/** Build the soap boat. Returns mesh + geometric summary for the physics. */
export function buildBoat(p) {
  return scoped(() => {
    const L = p.length;
    const tb = p.baseThickness, hw = p.wallHeight, tw = p.wallThickness;
    const sw = p.slotWidth, tsw = p.slotWallThickness;
    const rw = p.wellDiameter / 2;
    const xw = p.wellPosition * L;

    const hull = hullCS(p);
    const inner = T(hull.offset(-tw, 'Round', 2, SEG));
    const slot = rect(-1, xw, -sw / 2, sw / 2);
    const well = circle(rw, xw, 0);
    const flooded = T(T(slot.add(well)).intersect(hull));
    const chOuter = T(T(rect(-1, xw, -sw / 2 - tsw, sw / 2 + tsw)).add(circle(rw + tsw, xw, 0)));
    const rim = T(hull.subtract(inner));
    const walls = T(T(rim.add(T(chOuter.intersect(hull)))).subtract(T(slot.add(well))));
    const base = p.slotThrough ? T(hull.subtract(slot)) : hull;

    const solid = T(extrude(base, tb).add(extrude(walls, hw, tb)));
    const mesh = meshOut(solid);
    const cg = meshCentroid(mesh);

    // Regions for hydrostatics
    const dry = T(hull.subtract(flooded));                   // sealed, buoyant footprint
    const floor = p.slotThrough
      ? T(T(well.subtract(slot)).intersect(hull))            // well keeps its floor
      : flooded;                                             // slot & well both floored
    const hullM = polyMoments(hull.toPolygons());
    const dryM = polyMoments(dry.toPolygons());
    const floorM = polyMoments(floor.toPolygons());
    const bottomArea = p.slotThrough ? T(hull.subtract(slot)).area() : hull.area();
    const wellInterior = T(well.intersect(inner)).area();

    // collision check: soap-well wall poking through the outer wall
    const wellOuter = circle(rw + tsw, xw, 0);
    const poke = T(wellOuter.subtract(inner)).area();

    return {
      mesh,
      bbox: bbox(mesh),
      summary: {
        exact: true,
        L, W: p.beam, H: tb + hw, tb, hw,
        A_hull: hullM.area, P_hull: hullM.perimeter,
        A_dry: dryM.area, dryCx: dryM.cx, IxxDry: dryM.IxxC, IyyDry: dryM.IyyC,
        A_floor: floorM.area, floorCx: floorM.cx || 0,
        S_bottom: bottomArea,
        V_mat: solid.volume(),
        cg,
        wellVolume: wellInterior * hw,   // mm³ == µL
        wellPokesThrough: poke > 0.5,
        bowLength: p.bowLength, bowShape: p.bowShape,
      },
    };
  });
}

// ---------------------------------------------------------------- TANK ----

/** Tank: open-top rounded box. Inner (water) dimensions are what you set. */
export function buildTank(t) {
  return scoped(() => {
    const Li = t.innerLength, Wi = t.innerWidth, Di = t.innerDepth;
    const w = t.wallThickness, f = t.floorThickness, ri = t.innerRadius;
    const outer = roundedRect(Li + 2 * w, Wi + 2 * w, ri + w);
    const inner = roundedRect(Li, Wi, ri);
    let tank = T(extrude(outer, Di + f).subtract(extrude(inner, Di + 1, f)));
    if (t.fillLine && t.waterLevel > 1 && t.waterLevel < Di - 1) {
      const gd = Math.min(0.6, w * 0.35), gh = 0.8;
      const groove = T(T(inner.offset(gd, 'Round', 2, SEG)).subtract(inner));
      tank = T(tank.subtract(extrude(groove, gh, f + t.waterLevel - gh / 2)));
    }
    const mesh = meshOut(tank);
    return { mesh, bbox: bbox(mesh), volume: tank.volume() };
  });
}

// ------------------------------------------------------- WATER INSERT ----

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Returns a function h(x,y) -> height offset (mm) for the water texture. */
export function waterField(t, placement) {
  const rnd = mulberry32(Math.floor(t.waveSeed) * 9973 + 17);
  const comps = [];
  const n = 7;
  const dir0 = (t.waveDirection * Math.PI) / 180;
  let ampSum = 0;
  for (let i = 0; i < n; i++) {
    const lam = t.waveLength * (0.55 + 0.9 * rnd());
    const th = dir0 + (rnd() * 2 - 1) * Math.PI * t.waveRandomness;
    const a = Math.pow(lam / t.waveLength, 1.2) * (0.6 + 0.4 * rnd());
    comps.push({ k: (2 * Math.PI) / lam, cx: Math.cos(th), cy: Math.sin(th), ph: rnd() * Math.PI * 2, a });
    ampSum += a;
  }
  const A = t.waveAmplitude / (ampSum * 0.62); // normalise so typical crest ≈ amplitude
  const chop = t.waveChop;

  const wake = t.wake && placement;
  const alpha = (19.47 * Math.PI) / 180;
  const tanA = Math.tan(alpha);
  const lamW = Math.max(4, t.waveLength * 0.8);
  const decay = Math.max(20, t.wakeLength);
  const Aw = t.wakeStrength;
  const sDiv = Math.sin((35 * Math.PI) / 180), cDiv = Math.cos((35 * Math.PI) / 180);

  return (x, y) => {
    let h = 0;
    for (const c of comps) {
      let s = Math.sin(c.k * (x * c.cx + y * c.cy) + c.ph);
      // "choppiness": sharpen crests, flatten troughs (trochoid-ish)
      if (chop > 0) s = (1 - chop) * s + chop * (2 * Math.pow((s + 1) / 2, 2.2) - 0.55);
      h += c.a * s;
    }
    h *= A;
    if (wake) {
      const dx = x - placement.sternX, dy = y - placement.sternY;
      const u = -(dx * placement.dirX + dy * placement.dirY);      // distance behind stern
      if (u > 0) {
        const v = Math.abs(-dx * placement.dirY + dy * placement.dirX); // lateral offset
        const env = Math.exp(-u / decay) * (1 - Math.exp(-u / 4));
        const edge = u * tanA + placement.halfBeam;
        // transverse waves inside the Kelvin wedge
        if (v < edge) {
          const q = v / edge;
          h += Aw * 0.45 * env * Math.cos((2 * Math.PI * u) / lamW) * (1 - q * q);
        }
        // divergent waves along the wedge edges
        const sig = 0.35 * lamW + 0.04 * u;
        const g = Math.exp(-Math.pow((v - edge) / sig, 2));
        h += Aw * env * g * Math.cos((2 * Math.PI * (u * cDiv + v * sDiv)) / (lamW * 0.8));
      }
    }
    return h;
  };
}

function heightfieldManifold(x0, x1, y0, y1, res, zfun) {
  const nx = Math.max(2, Math.ceil((x1 - x0) / res));
  const ny = Math.max(2, Math.ceil((y1 - y0) / res));
  const nTop = (nx + 1) * (ny + 1);
  // perimeter loop (CCW seen from above) of top-vertex indices
  const per = [];
  for (let i = 0; i <= nx; i++) per.push(i);                       // y = y0
  for (let j = 1; j <= ny; j++) per.push(j * (nx + 1) + nx);       // x = x1
  for (let i = nx - 1; i >= 0; i--) per.push(ny * (nx + 1) + i);   // y = y1
  for (let j = ny - 1; j >= 1; j--) per.push(j * (nx + 1));        // x = x0
  const nPer = per.length;
  const nV = nTop + nPer + 1;
  const vp = new Float32Array(nV * 3);
  for (let j = 0; j <= ny; j++) {
    const y = y0 + ((y1 - y0) * j) / ny;
    for (let i = 0; i <= nx; i++) {
      const x = x0 + ((x1 - x0) * i) / nx;
      const k = (j * (nx + 1) + i) * 3;
      vp[k] = x; vp[k + 1] = y; vp[k + 2] = zfun(x, y);
    }
  }
  for (let k = 0; k < nPer; k++) {
    const s = per[k] * 3, d = (nTop + k) * 3;
    vp[d] = vp[s]; vp[d + 1] = vp[s + 1]; vp[d + 2] = 0;
  }
  const C = nTop + nPer;
  vp[C * 3] = (x0 + x1) / 2; vp[C * 3 + 1] = (y0 + y1) / 2; vp[C * 3 + 2] = 0;

  const nT = nx * ny * 2 + nPer * 2 + nPer;
  const tv = new Uint32Array(nT * 3);
  let w = 0;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + (nx + 1), d = c + 1;
      tv[w++] = a; tv[w++] = b; tv[w++] = d;
      tv[w++] = a; tv[w++] = d; tv[w++] = c;
    }
  }
  for (let k = 0; k < nPer; k++) {
    const k2 = (k + 1) % nPer;
    const Ta = per[k], Tb = per[k2], Ba = nTop + k, Bb = nTop + k2;
    tv[w++] = Ta; tv[w++] = Ba; tv[w++] = Bb;
    tv[w++] = Ta; tv[w++] = Bb; tv[w++] = Tb;
    tv[w++] = C; tv[w++] = Bb; tv[w++] = Ba;
  }
  return T(new M.Manifold(new M.Mesh({ numProp: 3, vertProperties: vp, triVerts: tv })));
}

/** Where the boat sits inside the insert (insert/tank centred at origin). */
export function boatPlacement(t, boat) {
  const Lx = t.innerLength - 2 * t.insertClearance;
  const Wy = t.innerWidth - 2 * t.insertClearance;
  const cx = (t.boatX - 0.5) * Lx;
  const cy = (t.boatY - 0.5) * Wy;
  const h = (t.boatHeading * Math.PI) / 180;
  const dirX = Math.cos(h), dirY = Math.sin(h);
  return {
    cx, cy, heading: t.boatHeading, dirX, dirY,
    sternX: cx - dirX * boat.length / 2, sternY: cy - dirY * boat.length / 2,
    halfBeam: boat.beam / 2,
  };
}

/**
 * Water-surface insert that drops into the tank in place of real water.
 * @param t tank / insert settings
 * @param boat boat params (for the pocket)
 * @param pocketDepth depth of the boat pocket below the mean surface (mm)
 */
export function buildInsert(t, boat, pocketDepth) {
  return scoped(() => {
    const c = t.insertClearance;
    const Lx = t.innerLength - 2 * c, Wy = t.innerWidth - 2 * c;
    const r = Math.max(0, t.innerRadius - c);
    const level = t.waterLevel;
    const pl = boatPlacement(t, boat);
    const hf = waterField(t, pl);
    const minTop = 1.0;
    const field = heightfieldManifold(-Lx / 2 - 1, Lx / 2 + 1, -Wy / 2 - 1, Wy / 2 + 1, t.resolution,
      (x, y) => Math.max(minTop, level + hf(x, y)));
    const outline = roundedRect(Lx, Wy, r);
    let ins = T(field.intersect(extrude(outline, level + 50, -1)));

    const floorZ = Math.max(0.6, level - pocketDepth);
    if (t.boatSlot) {
      const pocket2d = T(T(T(hullCS(boat, t.pocketClearance).translate([-boat.length / 2, 0]))
        .rotate(pl.heading)).translate([pl.cx, pl.cy]));
      ins = T(ins.subtract(extrude(pocket2d, level + 60, floorZ)));
    }
    if (t.fingerNotches) {
      const rn = Math.min(9, Wy / 6);
      const notch = T(T(circle(rn, -Lx / 2, 0)).add(circle(rn, Lx / 2, 0)));
      ins = T(ins.subtract(extrude(notch, level + 60, -5)));
    }
    const mesh = meshOut(ins);
    return { mesh, bbox: bbox(mesh), volume: ins.volume(), floorZ, placement: pl };
  });
}
