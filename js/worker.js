// Builds the tank and the water insert off the main thread so the UI stays responsive.
import { initGeometry, buildTank, buildInsert } from './geometry.js?v=20261205170223';

const ready = initGeometry();
self.onmessage = async (e) => {
  const { id, tank, boat, pocketDepth, printer } = e.data;
  try {
    await ready;
    const tk = buildTank(tank, printer);
    const ins = buildInsert(tank, boat, pocketDepth, printer);
    self.postMessage({ id, ok: true, tank: tk, insert: ins },
      [tk.mesh.vert.buffer, tk.mesh.tri.buffer, ins.mesh.vert.buffer, ins.mesh.tri.buffer]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message || err) });
  }
};
