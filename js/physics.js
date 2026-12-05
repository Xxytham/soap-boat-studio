// Hydrostatics + Marangoni ("soap boat") propulsion model and optimizer.
// All lengths in mm unless noted; SI internally for forces.
import { hullPolygon, polyMoments } from './hull.js?v=202612050316';

export const MATERIALS = {
  PLA: { density: 1.24, label: 'PLA (1.24 g/cm³)' },
  PETG: { density: 1.27, label: 'PETG (1.27 g/cm³)' },
  ABS: { density: 1.04, label: 'ABS (1.04 g/cm³)' },
  ASA: { density: 1.07, label: 'ASA (1.07 g/cm³)' },
  PP: { density: 0.90, label: 'Polypropylene (0.90 g/cm³)' },
  LWPLA: { density: 0.65, label: 'LW-PLA, foamed (~0.65 g/cm³)' },
  custom: { density: null, label: 'Custom…' },
};

// Surface-tension drop (N/m) between clean water (~0.072) and the propellant.
export const PROPELLANTS = {
  dish: { dg: 0.040, label: 'Dish soap (Δγ ≈ 40 mN/m)' },
  hand: { dg: 0.035, label: 'Liquid hand soap (Δγ ≈ 35 mN/m)' },
  ipa: { dg: 0.028, label: 'Rubbing alcohol (Δγ ≈ 28 mN/m)' },
  camphor: { dg: 0.012, label: 'Camphor (Δγ ≈ 12 mN/m, slow & long-lasting)' },
};

const RHO_W = 998;      // kg/m³
const NU_W = 1.0e-6;    // m²/s
const C_MIN = 0.231;    // m/s, minimum capillary-gravity wave speed

/** Fast analytic approximation of the boat geometry (for the optimizer). */
export function approxSummary(p) {
  const poly = hullPolygon(p, 32);
  const hm = polyMoments([poly]);
  const sw = p.slotWidth, tsw = p.slotWallThickness, tw = p.wallThickness;
  const rw = p.wellDiameter / 2, xw = p.wellPosition * p.length;
  const slotOutside = sw * Math.max(0, xw - rw);
  const A_well = Math.PI * rw * rw;
  const flooded = slotOutside + A_well;
  const A_rim = hm.perimeter * tw - 3 * tw * tw - sw * tw;
  const A_ch = 2 * tsw * Math.max(0, xw - rw - tw) + Math.PI * ((rw + tsw) ** 2 - rw * rw) - sw * tsw;
  const slotRect = sw * xw;
  const baseArea = p.slotThrough ? hm.area - slotRect : hm.area;
  const V_mat = p.baseThickness * baseArea + p.wallHeight * (A_rim + A_ch);
  const A_dry = hm.area - flooded;
  return {
    exact: false,
    L: p.length, W: p.beam, H: p.baseThickness + p.wallHeight, tb: p.baseThickness, hw: p.wallHeight,
    A_hull: hm.area, P_hull: hm.perimeter,
    A_dry, dryCx: hm.cx, IxxDry: hm.IxxC, IyyDry: hm.IyyC,
    A_floor: p.slotThrough ? A_well - sw * rw : flooded, floorCx: xw,
    S_bottom: baseArea, V_mat,
    cg: { x: hm.cx, y: 0, z: (p.baseThickness + p.wallHeight) * 0.35 },
    wellVolume: Math.PI * Math.max(0, rw) ** 2 * p.wallHeight,
    bowLength: p.bowLength, bowShape: p.bowShape,
  };
}

function formDragCoeff(s) {
  const fineness = s.bowLength / Math.max(1, s.W);
  const shape = { ogive: 0.9, wedge: 1.0, elliptical: 1.15 }[s.bowShape] ?? 1;
  return (0.12 + 0.5 / (1 + 2 * fineness)) * shape;
}

function dragN(U, s, d) {
  if (U <= 0) return 0;
  const L = s.L / 1000;
  const S = (s.S_bottom + s.P_hull * d) * 1e-6;          // wetted area m²
  const Af = (s.W * d) * 1e-6;                           // frontal area m²
  const Re = Math.max(1, (U * L) / NU_W);
  const Cf = Re < 5e5 ? 1.328 / Math.sqrt(Re) : 0.074 / Math.pow(Re, 0.2);
  const ramp = Math.min(1, Math.max(0, (U - 0.85 * C_MIN) / (0.35 * C_MIN)));
  const Cw = 0.9 * ramp;                                  // capillary-gravity wave drag
  return 0.5 * RHO_W * U * U * (S * Cf + Af * (formDragCoeff(s) + Cw));
}

/**
 * Hydrostatics & performance for a geometry summary.
 * env: { density (g/cm³), dg (N/m), tankLength (mm, optional) }
 */
export function analyze(s, env) {
  const massG = (s.V_mat / 1000) * env.density;                 // g
  const Vreq = (massG / (RHO_W / 1000)) * 1000;                 // mm³ of water to displace
  const Vd = (d) => s.A_dry * d + s.A_floor * Math.min(d, s.tb);
  const VH = Vd(s.H);
  let d;
  const v1 = (s.A_dry + s.A_floor) * s.tb;
  if (Vreq <= v1) d = Vreq / (s.A_dry + s.A_floor);
  else d = (Vreq - s.A_floor * s.tb) / Math.max(1e-6, s.A_dry);
  const sinks = Vreq > VH || s.A_dry <= 0;

  // Stability (transverse metacentric height) and trim
  const KB = d / 2;
  const BM = s.IxxDry / Math.max(1e-6, Vreq);
  const GM = KB + BM - s.cg.z;
  const xB = (s.A_dry * d * s.dryCx + s.A_floor * Math.min(d, s.tb) * s.floorCx) / Math.max(1e-6, Vreq);
  const GML = KB + s.IyyDry / Math.max(1e-6, Vreq) - s.cg.z;
  const theta = (s.cg.x - xB) / Math.max(1e-6, GML);           // + = bow down (rad)
  const dStern = d + theta * (0 - s.dryCx);
  const dBow = d + theta * (s.L - s.dryCx);
  const dMax = Math.max(d, dStern, dBow);
  const freeboard = s.H - dMax;

  // Propulsion
  const F = env.dg * (s.W / 1000);                             // N
  let lo = 0, hi = 3;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (dragN(mid, s, d) > F) hi = mid; else lo = mid; }
  const U = sinks ? 0 : lo;
  const Re = (U * s.L / 1000) / NU_W;
  const payloadG = ((VH - Vreq) / 1000) * (RHO_W / 1000);

  return {
    massG, draft: d, dStern, dBow, freeboard, sinks,
    payloadG, reserve: VH / Vreq - 1,
    GM, trimDeg: (theta * 180) / Math.PI,
    thrustmN: F * 1000, speed: U, Re,
    wavesMakingDrag: U > 0.85 * C_MIN,
    crossTime: env.tankLength ? (env.tankLength - s.L) / 1000 / Math.max(U, 1e-6) : null,
    wellUL: s.wellVolume,
    filamentM: (s.V_mat / (Math.PI * 0.875 * 0.875)) / 1000,
  };
}

/** Derived feature sizes from printer settings. */
export function printerFeatures(env) {
  const lw = env.lineWidth, lh = env.layerHeight;
  return {
    wall: +(2 * lw).toFixed(2),                       // 2 perimeters
    slotWall: +(2 * lw).toFixed(2),
    base: +Math.max(0.8, Math.ceil(0.8 / lh) * lh).toFixed(2),
    slot: +Math.min(2.0, Math.max(1.2, 3 * lw)).toFixed(2),
  };
}

/** Choose a well size/position that fits inside the hull. */
function fitWell(p) {
  const R = p.beam / 2;
  const Lb = p.bowLength;
  const xs = p.length - Lb;
  const rw = Math.max(3, Math.min(0.24 * p.beam, R - p.wallThickness - p.slotWallThickness - 1.5));
  // centre the well near the bow shoulder, but keep it inside the parallel body
  const xw = Math.min(xs + rw * 0.2, p.length - Lb * 0.35 - rw) ;
  return { wellDiameter: +(2 * rw).toFixed(1), wellPosition: +(Math.max(0.35 * p.length, xw) / p.length).toFixed(3) };
}

/**
 * Search hull proportions and wall height for maximum predicted speed,
 * subject to freeboard and course-keeping (length/beam) constraints.
 */
export function optimize(base, env, c) {
  const feat = printerFeatures(env);
  let best = null;
  const tried = { n: 0 };
  for (let ar = c.arMin; ar <= c.arMax + 1e-9; ar += 0.1) {
    for (let bf = 0.2; bf <= 0.5 + 1e-9; bf += 0.05) {
      const p = {
        ...base,
        beam: +(base.length / ar).toFixed(1),
        bowLength: +(base.length * bf).toFixed(1),
        baseThickness: feat.base,
        wallThickness: feat.wall,
        slotWallThickness: feat.slotWall,
        slotWidth: feat.slot,
        slotThrough: true,
      };
      Object.assign(p, fitWell(p));
      for (let hw = 2.0; hw <= 14; hw += 0.25) {
        p.wallHeight = +hw.toFixed(2);
        tried.n++;
        const r = analyze(approxSummary(p), env);
        if (r.sinks) continue;
        // generous margin because the fast model ignores trim
        if (r.freeboard < c.minFreeboard * 1.15) continue;
        const score = r.speed;
        if (!best || score > best.score + 1e-6) best = { score, params: { ...p }, result: r };
        break; // taller walls only add weight: first feasible height is best
      }
    }
  }
  return best ? { ...best, tried: tried.n } : null;
}
