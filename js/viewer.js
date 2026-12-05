// Small three.js viewer: Z-up CAD-style preview with orbit controls.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

// Ocean colour ramp by height: deep water in troughs, foam on the highest crests.
const RAMP = [
  [-2.5, [0.03, 0.16, 0.30]],
  [-1.0, [0.05, 0.28, 0.50]],
  [0.0, [0.10, 0.45, 0.72]],
  [0.55, [0.25, 0.66, 0.86]],
  [0.9, [0.70, 0.90, 0.97]],
  [1.15, [0.97, 0.99, 1.00]],
];
const SOAP = [0.80, 0.93, 0.72];   // preview-only tint for the soap slick
function heightColors(vert, { level, amp, tint }) {
  const n = vert.length / 3, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const t = (vert[i * 3 + 2] - level) / Math.max(0.2, amp);
    let k = 0;
    while (k < RAMP.length - 2 && t > RAMP[k + 1][0]) k++;
    const [t0, c0] = RAMP[k], [t1, c1] = RAMP[k + 1];
    const f = Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
    const m = tint && Math.abs(vert[i * 3 + 2] - level) < amp * 2.5 ? 0.32 * tint(vert[i * 3], vert[i * 3 + 1]) : 0;
    for (let j = 0; j < 3; j++) {
      const c = c0[j] + (c1[j] - c0[j]) * f;
      col[i * 3 + j] = c + (SOAP[j] - c) * m;
    }
  }
  return new THREE.BufferAttribute(col, 3);
}

export class Viewer {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0xeef3f8, 1);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.5, 5000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(-160, -220, 160);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.addEventListener('change', () => this.requestRender());

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(-1, -2, 3);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xffffff, 0.6);
    rim.position.set(2, 1, 1.5);
    this.scene.add(rim);

    this.grid = new THREE.GridHelper(1000, 100, 0xb7c6d6, 0xd6e0ea); // 10 mm cells
    this.grid.rotation.x = Math.PI / 2;
    this.grid.position.z = -0.05;
    this.scene.add(this.grid);

    this.parts = new Map();
    this.extras = new Map();
    this._needs = true;
    this._framed = false;

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      if (!this.isVisible()) return;
      const moved = this.controls.update();
      if (this._needs || moved) { this._needs = false; this.renderer.render(this.scene, this.camera); }
    };
    loop();
  }

  isVisible() { return this.container.offsetParent !== null; }
  requestRender() { this._needs = true; }

  resize() {
    const w = this.container.clientWidth || 1, h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  /** Add or replace a named part from {vert, tri}. */
  setPart(name, mesh, opts = {}) {
    this.removePart(name);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(mesh.vert, 3));
    geo.setIndex(new THREE.BufferAttribute(mesh.tri, 1));
    if (opts.heightColors) geo.setAttribute('color', heightColors(mesh.vert, opts.heightColors));
    const shaded = toCreasedNormals(geo, (opts.crease ?? 30) * Math.PI / 180);
    const mat = new THREE.MeshStandardMaterial({
      color: opts.heightColors ? 0xffffff : (opts.color ?? 0x8fb6d8),
      vertexColors: !!opts.heightColors,
      roughness: opts.roughness ?? 0.55,
      metalness: 0.0,
      transparent: (opts.opacity ?? 1) < 1,
      opacity: opts.opacity ?? 1,
      side: THREE.DoubleSide,
      depthWrite: (opts.opacity ?? 1) >= 1,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    });
    const group = new THREE.Group();
    const m = new THREE.Mesh(shaded, mat);
    m.renderOrder = opts.renderOrder ?? 0;
    group.add(m);
    if (opts.edges) {
      const eg = new THREE.EdgesGeometry(geo, opts.edgeAngle ?? 25);
      const lines = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: 0x1d2b3a, transparent: true, opacity: opts.edgeOpacity ?? 0.85 }));
      group.add(lines);
    }
    geo.dispose();
    if (opts.position) group.position.set(...opts.position);
    if (opts.rotationZ) group.rotation.z = opts.rotationZ;
    group.visible = opts.visible ?? true;
    this.scene.add(group);
    this.parts.set(name, group);
    this.requestRender();
    return group;
  }

  removePart(name) {
    const g = this.parts.get(name);
    if (!g) return;
    this.scene.remove(g);
    g.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    this.parts.delete(name);
    this.requestRender();
  }

  setVisible(name, v) { const g = this.parts.get(name); if (g) { g.visible = v; this.requestRender(); } }
  setPosition(name, pos) { const g = this.parts.get(name); if (g) { g.position.set(...pos); this.requestRender(); } }

  /** A translucent box of "water" (or a waterline plane). */
  setWater(name, { sizeX, sizeY, height, center = [0, 0], z0 = 0, color = 0x3d8fd6, opacity = 0.28, visible = true }) {
    this.removePart(name);
    if (height <= 0) return;
    const g = new THREE.Group();
    const geo = new THREE.BoxGeometry(sizeX, sizeY, height);
    const mat = new THREE.MeshStandardMaterial({ color, transparent: true, opacity, roughness: 0.15, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(center[0], center[1], z0 + height / 2);
    m.renderOrder = 5;
    g.add(m);
    g.visible = visible;
    g.userData.noFrame = true;
    this.scene.add(g);
    this.parts.set(name, g);
    this.requestRender();
  }

  /** Fit the camera to everything visible (only the first time unless forced). */
  frame(force = false) {
    if (this._framed && !force) return;
    const box = new THREE.Box3();
    for (const [name, g] of this.parts) if (g.visible && !g.userData.noFrame) box.expandByObject(g);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(size.x, size.y, size.z * 2) * 0.5;
    const dist = r / Math.tan((this.camera.fov * Math.PI) / 360) * 1.35;
    const dir = new THREE.Vector3(-0.55, -0.95, 0.75).normalize();
    this.camera.position.copy(c).addScaledVector(dir, dist);
    this.camera.near = dist / 100; this.camera.far = dist * 20;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(c);
    this.controls.update();
    this._framed = true;
    this.requestRender();
  }

  snapshotPNG() { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL('image/png'); }
}
