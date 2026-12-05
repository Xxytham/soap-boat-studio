// Shared 2D hull math (plain JS, no WASM) used by both the geometry
// builder and the fast physics optimizer.
//
// Boat frame: stern at x = 0, bow tip at x = L, centreline on y = 0, z up.

/** Half-width of the hull at station x (mm). */
export function halfWidthAt(p, x) {
  const L = p.length;
  const R = p.beam / 2;
  const Lb = Math.min(Math.max(p.bowLength, 0.01), L * 0.95);
  const xs = L - Lb;
  if (x <= xs) return R;
  if (x >= L) return 0;
  const t = (x - xs) / Lb;          // 0 at shoulder, 1 at tip
  const fromTip = L - x;            // distance from tip
  switch (p.bowShape) {
    case 'wedge':
      return R * (1 - t);
    case 'elliptical':
      return R * Math.sqrt(Math.max(0, 1 - t * t));
    case 'ogive':
    default: {
      if (Lb < R) return R * Math.sqrt(Math.max(0, 1 - t * t)); // too stubby for a tangent ogive
      const rho = (R * R + Lb * Lb) / (2 * R);
      const v = rho * rho - (Lb - fromTip) * (Lb - fromTip);
      return Math.max(0, Math.sqrt(Math.max(0, v)) + R - rho);
    }
  }
}

/** Closed CCW outline of the hull as [[x,y], ...] (no corner rounding). */
export function hullPolygon(p, bowSegs = 64) {
  const L = p.length;
  const R = p.beam / 2;
  const Lb = Math.min(Math.max(p.bowLength, 0.01), L * 0.95);
  const xs = L - Lb;
  const lower = [];
  for (let i = 0; i <= bowSegs; i++) {
    const x = xs + (Lb * i) / bowSegs;
    lower.push([x, -halfWidthAt(p, x)]);
  }
  const pts = [[0, -R]];
  for (const q of lower) pts.push(q);
  // tip
  pts[pts.length - 1] = [L, 0];
  for (let i = lower.length - 2; i >= 0; i--) pts.push([lower[i][0], -lower[i][1]]);
  pts.push([0, R]);
  // drop consecutive duplicates
  return pts.filter((q, i) => i === 0 || Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 1e-6);
}

/** Area / first & second moments of a set of contours (holes CW). */
export function polyMoments(contours) {
  let A = 0, Sx = 0, Sy = 0, Ixx = 0, Iyy = 0, P = 0;
  for (const c of contours) {
    const n = c.length;
    for (let i = 0; i < n; i++) {
      const [x0, y0] = c[i];
      const [x1, y1] = c[(i + 1) % n];
      const cr = x0 * y1 - x1 * y0;
      A += cr / 2;
      Sx += (x0 + x1) * cr / 6;        // ∫x dA
      Sy += (y0 + y1) * cr / 6;        // ∫y dA
      Ixx += (y0 * y0 + y0 * y1 + y1 * y1) * cr / 12; // ∫y² dA
      Iyy += (x0 * x0 + x0 * x1 + x1 * x1) * cr / 12; // ∫x² dA
      P += Math.hypot(x1 - x0, y1 - y0);
    }
  }
  const cx = A ? Sx / A : 0;
  const cy = A ? Sy / A : 0;
  return {
    area: A, perimeter: P, cx, cy,
    IxxC: Ixx - A * cy * cy,   // about the centroidal x-axis (roll)
    IyyC: Iyy - A * cx * cx,   // about the centroidal y-axis (pitch)
  };
}
