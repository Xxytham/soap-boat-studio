import { initGeometry, buildBoat, buildTank, buildInsert, boatPlacement } from './geometry.js?v=202612050316';
import { analyze, optimize, MATERIALS, PROPELLANTS, printerFeatures } from './physics.js?v=202612050316';
import { Viewer } from './viewer.js?v=202612050316';
import { toBinarySTL, placeOnBed, makeZip, download } from './stl.js?v=202612050316';

// ------------------------------------------------------------ defaults ---
const DEFAULTS = {
  boat: {
    length: 90, beam: 40, bowLength: 32, bowShape: 'ogive', cornerRadius: 1,
    baseThickness: 1.2, wallHeight: 3, wallThickness: 1.2,
    slotWidth: 1.6, slotWallThickness: 1.0, wellDiameter: 18, wellPosition: 0.62, slotThrough: true,
  },
  env: {
    material: 'PLA', customDensity: 1.24, propellant: 'dish',
    lineWidth: 0.45, layerHeight: 0.2, minFreeboard: 2, arMin: 2.0, arMax: 3.2,
  },
  tank: {
    innerLength: 200, innerWidth: 110, innerDepth: 40, wallThickness: 2.4, floorThickness: 2.0,
    innerRadius: 8, fillLine: true,
    waterLevel: 20, insertClearance: 0.3, resolution: 1.0, fingerNotches: true,
    waveAmplitude: 0.7, waveLength: 14, waveDirection: 20, waveRandomness: 0.35, waveChop: 0.3, waveSeed: 7,
    wake: true, wakeStrength: 0.8, wakeLength: 90,
    boatSlot: true, boatX: 0.62, boatY: 0.5, boatHeading: 0, pocketAuto: true, pocketDepth: 2.0, pocketClearance: 0.4,
    bedX: 220, bedY: 220, bedZ: 250,
  },
  view: { boatWater: true, showTank: true, showInsert: true, showBoat: true, showWater: false, exploded: false },
};

const STORE_KEY = 'soap-boat-studio-v1';
const state = loadState();

function loadState() {
  const s = structuredClone(DEFAULTS);
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    for (const k of Object.keys(s)) Object.assign(s[k], saved[k] || {});
  } catch (_) { /* ignore */ }
  return s;
}
let saveTimer = 0;
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => localStorage.setItem(STORE_KEY, JSON.stringify(state)), 300);
}

// ------------------------------------------------------------- schema ---
const opt = (o) => Object.entries(o).map(([v, x]) => [v, x.label]);
const BOAT_UI = [
  {
    title: 'Optimizer', id: 'optimizer', open: true,
    intro: 'Pick your material, soap and printer, then press <b>Optimize</b>. It keeps your length and bow style and searches beam, bow length, wall height and feature sizes for the fastest boat that still floats with the freeboard you ask for.',
    fields: [
      { o: 'env', k: 'material', label: 'Material', type: 'select', options: opt(MATERIALS) },
      { o: 'env', k: 'customDensity', label: 'Custom density', min: 0.5, max: 2, step: 0.01, unit: 'g/cm³', showIf: () => state.env.material === 'custom' },
      { o: 'env', k: 'propellant', label: 'Propellant', type: 'select', options: opt(PROPELLANTS) },
      { o: 'env', k: 'lineWidth', label: 'Nozzle line width', min: 0.2, max: 1.0, step: 0.01, unit: 'mm', help: 'Extrusion width. Walls are sized to 2 lines, the soap slot to ~3 lines.' },
      { o: 'env', k: 'layerHeight', label: 'Layer height', min: 0.08, max: 0.4, step: 0.02, unit: 'mm' },
      { o: 'env', k: 'minFreeboard', label: 'Min. freeboard', min: 0.5, max: 8, step: 0.1, unit: 'mm', help: 'Height of the walls above the waterline at the lowest point. Too little and ripples swamp the deck.' },
      { o: 'env', k: 'arMin', label: 'Min. length / beam', min: 1.2, max: 4, step: 0.1, unit: '×', help: 'Short, wide boats are fast in theory but tend to spin. 2.0+ tracks straight.' },
      { o: 'env', k: 'arMax', label: 'Max. length / beam', min: 1.5, max: 6, step: 0.1, unit: '×' },
    ],
    actions: [{ id: 'btn-optimize', label: 'Optimize dimensions', cls: 'primary' }, { id: 'btn-reset-boat', label: 'Reset' }],
  },
  {
    title: 'Hull', id: 'hull', open: true,
    fields: [
      { o: 'boat', k: 'length', label: 'Length', min: 30, max: 220, step: 1, unit: 'mm' },
      { o: 'boat', k: 'beam', label: 'Beam (width)', min: 12, max: 120, step: 0.5, unit: 'mm' },
      { o: 'boat', k: 'bowLength', label: 'Bow length', min: 2, max: 120, step: 0.5, unit: 'mm', help: 'Length of the tapered nose section.' },
      { o: 'boat', k: 'bowShape', label: 'Bow shape', type: 'select', options: [['ogive', 'Ogive (pointed, like the photo)'], ['elliptical', 'Elliptical (round)'], ['wedge', 'Wedge (straight)']] },
      { o: 'boat', k: 'cornerRadius', label: 'Corner rounding', min: 0, max: 8, step: 0.1, unit: 'mm' },
    ],
  },
  {
    title: 'Thickness', id: 'thick', open: true,
    fields: [
      { o: 'boat', k: 'baseThickness', label: 'Base (floor)', min: 0.4, max: 5, step: 0.05, unit: 'mm' },
      { o: 'boat', k: 'wallHeight', label: 'Wall height above base', min: 0.5, max: 20, step: 0.05, unit: 'mm' },
      { o: 'boat', k: 'wallThickness', label: 'Outer wall', min: 0.4, max: 4, step: 0.05, unit: 'mm' },
    ],
  },
  {
    title: 'Soap system', id: 'soap', open: true,
    fields: [
      { o: 'boat', k: 'wellDiameter', label: 'Soap well Ø', min: 4, max: 80, step: 0.5, unit: 'mm' },
      { o: 'boat', k: 'wellPosition', label: 'Well position', min: 20, max: 90, step: 0.5, unit: '% L', scale: 100, help: 'Centre of the well, measured from the stern as % of length.' },
      { o: 'boat', k: 'slotWidth', label: 'Slot width', min: 0.6, max: 6, step: 0.05, unit: 'mm', help: 'The channel from the well to the stern. Narrow (1–2 mm) meters soap out slowly for longer runs.' },
      { o: 'boat', k: 'slotWallThickness', label: 'Slot / well wall', min: 0.4, max: 4, step: 0.05, unit: 'mm' },
      { o: 'boat', k: 'slotThrough', label: 'Slot cut through the floor (recommended)', type: 'checkbox', help: 'Water wicks up the slot into the well so the soap meets the water and leaks out of the stern.' },
    ],
  },
];

const TANK_UI = [
  {
    title: 'Tank', id: 'tank', open: true,
    intro: 'Dimensions are the <b>inside</b> of the tank (the water area).',
    fields: [
      { o: 'tank', k: 'innerLength', label: 'Inner length', min: 60, max: 500, step: 1, unit: 'mm' },
      { o: 'tank', k: 'innerWidth', label: 'Inner width', min: 30, max: 400, step: 1, unit: 'mm' },
      { o: 'tank', k: 'innerDepth', label: 'Inner depth', min: 8, max: 150, step: 1, unit: 'mm' },
      { o: 'tank', k: 'wallThickness', label: 'Wall thickness', min: 0.8, max: 8, step: 0.1, unit: 'mm' },
      { o: 'tank', k: 'floorThickness', label: 'Floor thickness', min: 0.8, max: 8, step: 0.1, unit: 'mm' },
      { o: 'tank', k: 'innerRadius', label: 'Inner corner radius', min: 0, max: 40, step: 0.5, unit: 'mm' },
      { o: 'tank', k: 'fillLine', label: 'Engrave a fill line at water level', type: 'checkbox' },
    ],
    actions: [{ id: 'btn-fit-bed', label: 'Fit tank to my print bed' }],
  },
  {
    title: 'Water-surface insert', id: 'insert', open: true,
    intro: 'A solid "water" block that drops into the dry tank. It matches the tank\'s inside minus the fit clearance, with a wave-textured top and a pocket for the boat.',
    fields: [
      { o: 'tank', k: 'waterLevel', label: 'Water level (insert height)', min: 3, max: 140, step: 0.5, unit: 'mm' },
      { o: 'tank', k: 'insertClearance', label: 'Fit clearance per side', min: 0, max: 2, step: 0.05, unit: 'mm', help: '0.2–0.4 mm is a snug slip fit on most printers.' },
      { o: 'tank', k: 'waveAmplitude', label: 'Wave height', min: 0, max: 5, step: 0.05, unit: 'mm' },
      { o: 'tank', k: 'waveLength', label: 'Wavelength', min: 3, max: 80, step: 0.5, unit: 'mm' },
      { o: 'tank', k: 'waveDirection', label: 'Wave direction', min: -180, max: 180, step: 1, unit: '°' },
      { o: 'tank', k: 'waveRandomness', label: 'Randomness', min: 0, max: 1, step: 0.01, unit: '' },
      { o: 'tank', k: 'waveChop', label: 'Choppiness', min: 0, max: 1, step: 0.01, unit: '' },
      { o: 'tank', k: 'waveSeed', label: 'Pattern seed', min: 1, max: 9999, step: 1, unit: '', dice: true },
      { o: 'tank', k: 'resolution', label: 'Surface detail (grid)', min: 0.4, max: 3, step: 0.1, unit: 'mm', help: 'Smaller = smoother surface, bigger STL, slower preview.' },
      { o: 'tank', k: 'fingerNotches', label: 'Finger notches for lifting it out', type: 'checkbox' },
    ],
  },
  {
    title: 'Wake', id: 'wake', open: false,
    fields: [
      { o: 'tank', k: 'wake', label: 'Kelvin wake behind the boat', type: 'checkbox' },
      { o: 'tank', k: 'wakeStrength', label: 'Wake height', min: 0, max: 4, step: 0.05, unit: 'mm' },
      { o: 'tank', k: 'wakeLength', label: 'Wake fade length', min: 20, max: 400, step: 5, unit: 'mm' },
    ],
  },
  {
    title: 'Boat slot', id: 'slot', open: true,
    fields: [
      { o: 'tank', k: 'boatSlot', label: 'Cut a pocket for the boat', type: 'checkbox' },
      { o: 'tank', k: 'boatX', label: 'Position along length', min: 0, max: 100, step: 0.5, unit: '%', scale: 100 },
      { o: 'tank', k: 'boatY', label: 'Position across width', min: 0, max: 100, step: 0.5, unit: '%', scale: 100 },
      { o: 'tank', k: 'boatHeading', label: 'Heading', min: -180, max: 180, step: 1, unit: '°' },
      { o: 'tank', k: 'pocketAuto', label: 'Pocket depth = boat\'s calculated draft', type: 'checkbox', help: 'The boat then sits in the insert exactly as deep as it would float in water.' },
      { o: 'tank', k: 'pocketDepth', label: 'Pocket depth', min: 0.3, max: 30, step: 0.1, unit: 'mm', showIf: () => !state.tank.pocketAuto },
      { o: 'tank', k: 'pocketClearance', label: 'Pocket clearance', min: 0, max: 2, step: 0.05, unit: 'mm' },
    ],
  },
  {
    title: 'Printer bed', id: 'bed', open: false,
    fields: [
      { o: 'tank', k: 'bedX', label: 'Bed X', min: 80, max: 600, step: 1, unit: 'mm' },
      { o: 'tank', k: 'bedY', label: 'Bed Y', min: 80, max: 600, step: 1, unit: 'mm' },
      { o: 'tank', k: 'bedZ', label: 'Max Z', min: 50, max: 600, step: 1, unit: 'mm' },
    ],
  },
];

// ------------------------------------------------------------- form UI ---
const $ = (s, r = document) => r.querySelector(s);
const fmt = (v, step) => {
  const dec = step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step) - 1e-9));
  return (+v).toFixed(dec);
};

const fieldEls = [];
function renderForm(container, sections, onChange) {
  for (const sec of sections) {
    const det = document.createElement('details');
    det.className = 'section';
    det.open = sec.open;
    det.innerHTML = `<summary>${sec.title}</summary>`;
    const body = document.createElement('div');
    body.className = 'section-body';
    if (sec.intro) body.insertAdjacentHTML('beforeend', `<p class="intro">${sec.intro}</p>`);
    for (const f of sec.fields) {
      const row = document.createElement('div');
      row.className = 'field' + (f.type === 'checkbox' ? ' check' : '');
      const id = `${f.o}-${f.k}`;
      const help = f.help ? `<span class="help" tabindex="0" data-tip="${f.help.replace(/"/g, '&quot;')}">?</span>` : '';
      if (f.type === 'select') {
        row.innerHTML = `<label for="${id}">${f.label}${help}</label><select id="${id}">${f.options.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;
      } else if (f.type === 'checkbox') {
        row.innerHTML = `<label><input type="checkbox" id="${id}"> <span>${f.label}</span>${help}</label>`;
      } else {
        const sc = f.scale || 1;
        row.innerHTML = `<label for="${id}">${f.label}${help}</label>
          <div class="ctl"><input type="range" min="${f.min}" max="${f.max}" step="${f.step}" aria-label="${f.label}">
          <input type="number" id="${id}" min="${f.min}" max="${f.max}" step="${f.step}">
          <span class="unit">${f.unit}</span>${f.dice ? '<button type="button" class="dice" title="Random pattern">🎲</button>' : ''}</div>`;
        const range = row.querySelector('input[type=range]');
        const num = row.querySelector('input[type=number]');
        const set = (v, from) => {
          if (!Number.isFinite(v)) return;
          state[f.o][f.k] = v / sc;
          if (from !== range) range.value = v;
          if (from !== num) num.value = fmt(v, f.step);
          onChange(f);
        };
        range.addEventListener('input', () => set(+range.value, range));
        num.addEventListener('change', () => set(+num.value, num));
        if (f.dice) row.querySelector('.dice').addEventListener('click', () => set(1 + Math.floor(Math.random() * 9998), null));
      }
      if (f.type === 'select') row.querySelector('select').addEventListener('change', (e) => { state[f.o][f.k] = e.target.value; onChange(f); });
      if (f.type === 'checkbox') row.querySelector('input').addEventListener('change', (e) => { state[f.o][f.k] = e.target.checked; onChange(f); });
      body.appendChild(row);
      fieldEls.push({ f, row });
    }
    if (sec.actions) {
      const bar = document.createElement('div');
      bar.className = 'actions';
      bar.innerHTML = sec.actions.map((a) => `<button type="button" id="${a.id}" class="${a.cls || ''}">${a.label}</button>`).join('');
      body.appendChild(bar);
    }
    det.appendChild(body);
    container.appendChild(det);
  }
}

function syncForm() {
  for (const { f, row } of fieldEls) {
    const v = state[f.o][f.k];
    if (f.type === 'select') row.querySelector('select').value = v;
    else if (f.type === 'checkbox') row.querySelector('input').checked = !!v;
    else {
      const sv = v * (f.scale || 1);
      row.querySelector('input[type=range]').value = sv;
      row.querySelector('input[type=number]').value = fmt(sv, f.step);
    }
    row.hidden = f.showIf ? !f.showIf() : false;
  }
}

// --------------------------------------------------------------- model ---
function envFor() {
  const m = MATERIALS[state.env.material];
  return {
    ...state.env,
    density: m && m.density ? m.density : state.env.customDensity,
    dg: PROPELLANTS[state.env.propellant].dg,
    tankLength: state.tank.innerLength,
  };
}

let boatViewer, tankViewer;
let boatModel = null;      // { mesh, bbox, summary }
let boatResult = null;
let tankModel = null, insertModel = null;
let tankDirty = true;

function pocketDepth() {
  if (state.tank.pocketAuto && boatResult && !boatResult.sinks) return Math.max(0.3, +boatResult.draft.toFixed(2));
  return state.tank.pocketDepth;
}

function rebuildBoat() {
  boatModel = buildBoat(state.boat);
  boatResult = analyze(boatModel.summary, envFor());
  boatViewer.setPart('boat', boatModel.mesh, { color: 0x8fb6d8, edges: true, edgeAngle: 30 });
  const b = state.boat;
  boatViewer.setWater('water', {
    sizeX: b.length * 1.5, sizeY: b.beam * 2.6, center: [b.length / 2, 0], z0: -6,
    height: boatResult.sinks ? 6 + boatModel.summary.H + 1 : 6 + boatResult.draft, visible: state.view.boatWater,
  });
  boatViewer.frame();
  renderBoatResults();
  tankDirty = true;
}

function transformMesh(mesh, { dx = 0, dy = 0, dz = 0, rot = 0, pre = [0, 0] }) {
  const c = Math.cos(rot), s = Math.sin(rot);
  const v = new Float32Array(mesh.vert.length);
  for (let i = 0; i < v.length; i += 3) {
    const x = mesh.vert[i] + pre[0], y = mesh.vert[i + 1] + pre[1];
    v[i] = c * x - s * y + dx; v[i + 1] = s * x + c * y + dy; v[i + 2] = mesh.vert[i + 2] + dz;
  }
  return { vert: v, tri: mesh.tri };
}

function boatInTankMesh() {
  const t = state.tank;
  const pl = boatPlacement(t, state.boat);
  const z = t.boatSlot ? Math.max(0.6, t.waterLevel - pocketDepth()) : t.waterLevel - pocketDepth();
  return transformMesh(boatModel.mesh, { pre: [-state.boat.length / 2, 0], rot: (pl.heading * Math.PI) / 180, dx: pl.cx, dy: pl.cy, dz: z });
}

function rebuildTank() {
  const t = state.tank;
  tankModel = buildTank(t);
  insertModel = buildInsert(t, state.boat, pocketDepth());
  tankViewer.setPart('tank', tankModel.mesh, { color: 0xe9eef3, opacity: 0.45, edges: true, edgeAngle: 30, edgeOpacity: 0.5, renderOrder: 2 });
  tankViewer.setPart('insert', insertModel.mesh, { color: 0x4f9bd9, roughness: 0.3, crease: 50 });
  tankViewer.setPart('boat', boatInTankMesh(), { color: 0xf0a04b, edges: true, edgeAngle: 30 });
  applyTankView();
  tankViewer.frame();
  tankDirty = false;
  renderTankResults();
}

function applyTankView() {
  const v = state.view, t = state.tank;
  const f = t.floorThickness;
  const ex = v.exploded;
  tankViewer.setVisible('tank', v.showTank);
  tankViewer.setVisible('insert', v.showInsert && !v.showWater);
  tankViewer.setVisible('boat', v.showBoat);
  tankViewer.setPosition('tank', [0, 0, 0]);
  tankViewer.setPosition('insert', [0, 0, f + (ex ? t.innerDepth + 15 : 0)]);
  // with real water the boat floats at the same height as in the insert pocket
  tankViewer.setPosition('boat', [0, 0, f + (ex ? t.innerDepth + 15 + t.waterLevel + 25 : 0)]);
  tankViewer.setWater('realwater', {
    sizeX: t.innerLength - 0.2, sizeY: t.innerWidth - 0.2, height: t.waterLevel, z0: f, visible: v.showWater,
  });
}

// ------------------------------------------------------------- results ---
const n = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '—');

function boatWarnings(r, s) {
  const b = state.boat, e = state.env, w = [];
  if (r.sinks) w.push(['bad', 'This boat will swamp and sink. Raise the walls, thin the base, or make it wider.']);
  else if (r.freeboard < e.minFreeboard) w.push(['warn', `Freeboard is ${n(r.freeboard, 2)} mm, below your ${e.minFreeboard} mm minimum. Ripples may wash over the deck.`]);
  if (s.wellPokesThrough) w.push(['warn', 'The soap well wall runs into the outer wall. Make the well smaller or move it aft.']);
  if (b.slotWidth < 2 * e.lineWidth) w.push(['warn', `A ${b.slotWidth} mm slot is under 2 line widths and may print closed.`]);
  if (b.wallThickness < 2 * e.lineWidth - 0.01) w.push(['warn', 'The outer wall is thinner than 2 perimeters and may leak or break.']);
  if (b.baseThickness < 3 * e.layerHeight - 0.001) w.push(['warn', 'The base is under 3 layers. It may leak through gaps in the first layer.']);
  const ar = b.length / b.beam;
  if (ar < 1.8) w.push(['info', `Length/beam is ${n(ar, 2)}. Boats this short and wide tend to spin instead of going straight.`]);
  if (b.bowShape === 'ogive' && b.bowLength < b.beam / 2) w.push(['info', 'The bow is too short for a tangent ogive, so an elliptical nose is used.']);
  if (b.wellPosition * b.length + b.wellDiameter / 2 > b.length - 2) w.push(['warn', 'The soap well extends past the bow.']);
  if (b.length > state.tank.innerLength / 2.5) w.push(['info', 'The boat is long compared with the tank, so runs will be short. Make the tank longer or the boat smaller.']);
  if (r.wavesMakingDrag && !r.sinks) w.push(['info', 'The predicted speed is near 23 cm/s, the minimum speed of capillary ripples. Above it the boat spends energy making waves, so the predicted speed levels off near there.']);
  return w;
}

function card(label, value, sub = '', cls = '') {
  return `<div class="card ${cls}"><div class="card-label">${label}</div><div class="card-value">${value}</div>${sub ? `<div class="card-sub">${sub}</div>` : ''}</div>`;
}

function renderBoatResults() {
  const r = boatResult, s = boatModel.summary, b = state.boat;
  const fbCls = r.sinks ? 'bad' : r.freeboard < state.env.minFreeboard ? 'warn' : 'good';
  const trimTxt = Math.abs(r.trimDeg) < 0.05 ? 'level' : r.trimDeg > 0 ? `bow down ${n(r.trimDeg, 2)}°` : `bow up ${n(-r.trimDeg, 2)}°`;
  const drops = s.wellVolume / 50;
  $('#boat-results').innerHTML = [
    card('Predicted top speed', r.sinks ? 'sinks' : `${n(r.speed * 100, 1)} cm/s`, r.crossTime ? `crosses the ${state.tank.innerLength} mm tank in ≈ ${n(r.crossTime, 1)} s` : '', r.sinks ? 'bad' : ''),
    card('Thrust', `${n(r.thrustmN, 2)} mN`, `Δγ × beam (${PROPELLANTS[state.env.propellant].label.split(' (')[0]})`),
    card('Draft', `${n(r.draft, 2)} mm`, `stern ${n(r.dStern, 2)} / bow ${n(r.dBow, 2)} mm`),
    card('Freeboard', r.sinks ? '—' : `${n(r.freeboard, 2)} mm`, `total height ${n(s.H, 2)} mm`, fbCls),
    card('Mass', `${n(r.massG, 2)} g`, `${n(r.filamentM, 2)} m of 1.75 mm filament`),
    card('Extra payload', r.sinks ? '—' : `${n(r.payloadG, 1)} g`, 'it can carry this much more before it swamps'),
    card('Stability (GM)', `${n(r.GM, 0)} mm`, `${r.GM > 20 ? 'very stable' : r.GM > 3 ? 'stable' : 'tippy'}; trim ${trimTxt}`),
    card('Soap well', `${n(s.wellVolume, 0)} µL`, `≈ ${n(drops, 0)} drops`),
    card('Size', `${n(boatModel.bbox.size[0], 1)} × ${n(boatModel.bbox.size[1], 1)} × ${n(boatModel.bbox.size[2], 2)}`, 'mm (L × W × H)'),
  ].join('');
  const warns = boatWarnings(r, s);
  $('#boat-warnings').innerHTML = warns.map(([c, t]) => `<li class="${c}">${t}</li>`).join('');
}

function surfaceArea({ vert, tri }) {
  let A = 0;
  for (let t = 0; t < tri.length; t += 3) {
    const a = tri[t] * 3, b = tri[t + 1] * 3, c = tri[t + 2] * 3;
    const ux = vert[b] - vert[a], uy = vert[b + 1] - vert[a + 1], uz = vert[b + 2] - vert[a + 2];
    const vx = vert[c] - vert[a], vy = vert[c + 1] - vert[a + 1], vz = vert[c + 2] - vert[a + 2];
    A += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return A;
}

function fitsBed(size) {
  const t = state.tank;
  const [x, y, z] = size;
  return z <= t.bedZ && ((x <= t.bedX && y <= t.bedY) || (x <= t.bedY && y <= t.bedX));
}

function renderTankResults() {
  const t = state.tank, dens = envFor().density;
  const ts = tankModel.bbox.size, is = insertModel.bbox.size, bs = boatModel.bbox.size;
  const insA = surfaceArea(insertModel.mesh);
  const shell = Math.min(insertModel.volume, insA * 1.0);
  const insPrintVol = shell + 0.15 * (insertModel.volume - shell);
  const waterML = (t.innerLength * t.innerWidth * t.waterLevel) / 1000;
  const pd = pocketDepth();
  const fit = (s) => (fitsBed(s) ? '<span class="ok">fits bed ✓</span>' : '<span class="no">too big for bed ✗</span>');
  $('#tank-results').innerHTML = [
    card('Tank (outer)', `${n(ts[0], 1)} × ${n(ts[1], 1)} × ${n(ts[2], 1)}`, `mm · ${fit(ts)} · ≈ ${n(tankModel.volume / 1000 * dens, 0)} g`),
    card('Water to fill', `${n(waterML, 0)} mL`, `to the ${t.waterLevel} mm fill line`),
    card('Water insert', `${n(is[0], 1)} × ${n(is[1], 1)} × ${n(is[2], 1)}`, `mm · ${fit(is)} · ≈ ${n(insPrintVol / 1000 * dens, 0)} g at 15% infill`),
    card('Boat pocket', t.boatSlot ? `${n(pd, 2)} mm deep` : 'off', t.boatSlot ? `+${t.pocketClearance} mm clearance around the hull` : ''),
    card('Boat', `${n(bs[0], 1)} × ${n(bs[1], 1)} × ${n(bs[2], 2)}`, `mm · ${fit(bs)}`),
  ].join('');
  const w = [];
  if (t.waterLevel > t.innerDepth - 4) w.push(['warn', 'The water level is within 4 mm of the rim, so water may slosh out. Raise the tank depth.']);
  if (t.boatSlot && pd >= t.waterLevel - 0.8) w.push(['warn', 'The boat pocket is almost as deep as the insert. Raise the water level.']);
  const pl = boatPlacement(t, state.boat);
  const h = (t.boatHeading * Math.PI) / 180;
  const ex = Math.abs(Math.cos(h)) * state.boat.length / 2 + Math.abs(Math.sin(h)) * state.boat.beam / 2;
  const ey = Math.abs(Math.sin(h)) * state.boat.length / 2 + Math.abs(Math.cos(h)) * state.boat.beam / 2;
  const Lx = t.innerLength - 2 * t.insertClearance, Wy = t.innerWidth - 2 * t.insertClearance;
  if (Math.abs(pl.cx) + ex > Lx / 2 - 1 || Math.abs(pl.cy) + ey > Wy / 2 - 1) w.push(['warn', 'The boat pocket runs off the edge of the insert. Move the boat or enlarge the tank.']);
  if (t.innerWidth < state.boat.beam * 1.6) w.push(['info', 'The tank is narrow for this boat, so it will rub the walls.']);
  if (!fitsBed(ts)) w.push(['bad', `The tank (${n(ts[0], 0)} × ${n(ts[1], 0)} mm) is bigger than your ${t.bedX} × ${t.bedY} mm bed.`]);
  if (!fitsBed(is)) w.push(['bad', 'The insert is bigger than your print bed.']);
  if (t.insertClearance < 0.15) w.push(['info', 'With under 0.15 mm clearance the insert may not drop in. Most printers need 0.2–0.4 mm.']);
  $('#tank-warnings').innerHTML = w.map(([c, x]) => `<li class="${c}">${x}</li>`).join('');
}

// -------------------------------------------------------------- update ---
let boatTimer = 0, tankTimer = 0;
function setBusy(id, on) { $(id).classList.toggle('on', on); }

function scheduleBoat() {
  clearTimeout(boatTimer);
  boatTimer = setTimeout(() => {
    try { rebuildBoat(); } catch (e) { showError(e); }
    if (activeTab === 'tank') scheduleTank();
  }, 60);
}
function scheduleTank(delay = 180) {
  clearTimeout(tankTimer);
  setBusy('#tank-busy', true);
  tankTimer = setTimeout(() => {
    requestAnimationFrame(() => setTimeout(() => {
      try { rebuildTank(); } catch (e) { showError(e); }
      setBusy('#tank-busy', false);
    }, 0));
  }, delay);
}
function showError(e) {
  console.error(e);
  const el = $('#toast');
  el.textContent = 'Geometry error: ' + (e.message || e);
  el.classList.add('on');
  setTimeout(() => el.classList.remove('on'), 5000);
}
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('on'), 4500);
}

// ---------------------------------------------------------------- tabs ---
let activeTab = 'boat';
function showTab(name) {
  activeTab = name;
  for (const b of document.querySelectorAll('.tab')) b.classList.toggle('active', b.dataset.tab === name);
  for (const p of document.querySelectorAll('.panel')) p.hidden = p.id !== `panel-${name}`;
  if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
  if (name === 'boat') boatViewer.resize();
  if (name === 'tank') { tankViewer.resize(); if (tankDirty) scheduleTank(0); }
}

// ---------------------------------------------------------------- main ---
async function main() {
  renderForm($('#boat-form'), BOAT_UI, (f) => {
    syncForm();
    saveState();
    if (f.o === 'env' && f.k !== 'material' && f.k !== 'customDensity' && f.k !== 'propellant') { renderBoatResults(); return; }
    scheduleBoat();
  });
  renderForm($('#tank-form'), TANK_UI, (f) => {
    syncForm();
    saveState();
    if (['bedX', 'bedY', 'bedZ'].includes(f.k)) { renderTankResults(); return; }
    if (f.k === 'innerLength' && boatResult) { boatResult = analyze(boatModel.summary, envFor()); renderBoatResults(); }
    scheduleTank();
  });
  syncForm();

  boatViewer = new Viewer($('#boat-view'));
  tankViewer = new Viewer($('#tank-view'));

  for (const b of document.querySelectorAll('.tab')) b.addEventListener('click', () => showTab(b.dataset.tab));

  // view toggles
  for (const el of document.querySelectorAll('[data-view]')) {
    const k = el.dataset.view;
    el.checked = !!state.view[k];
    el.addEventListener('change', () => {
      state.view[k] = el.checked;
      saveState();
      if (k === 'boatWater') boatViewer.setVisible('water', el.checked);
      else applyTankView();
    });
  }
  $('#boat-frame').addEventListener('click', () => boatViewer.frame(true));
  $('#tank-frame').addEventListener('click', () => tankViewer.frame(true));

  // optimizer
  $('#btn-optimize').addEventListener('click', () => {
    const env = envFor();
    if (state.env.arMin > state.env.arMax) { toast('Min. length/beam must be ≤ max.'); return; }
    const res = optimize(state.boat, env, state.env);
    if (!res) { toast('No design met the constraints. Lower the min. freeboard or use a lighter material.'); return; }
    const p = res.params;
    // verify with the exact solid model; raise the walls until the freeboard target is met
    for (let i = 0; i < 40; i++) {
      const r = analyze(buildBoat(p).summary, env);
      if (!r.sinks && r.freeboard >= state.env.minFreeboard) break;
      p.wallHeight = +(p.wallHeight + 0.25).toFixed(2);
    }
    Object.assign(state.boat, p);
    syncForm(); saveState(); rebuildBoat();
    boatViewer.frame(true);
    toast(`Optimized: tried ${res.tried} designs. Best predicted speed is ${n(boatResult.speed * 100, 1)} cm/s.`);
  });
  $('#btn-reset-boat').addEventListener('click', () => {
    Object.assign(state.boat, structuredClone(DEFAULTS.boat));
    Object.assign(state.env, structuredClone(DEFAULTS.env));
    syncForm(); saveState(); rebuildBoat(); boatViewer.frame(true);
  });
  $('#btn-fit-bed').addEventListener('click', () => {
    const t = state.tank;
    const big = Math.max(t.bedX, t.bedY), small = Math.min(t.bedX, t.bedY);
    t.innerLength = Math.floor(big - 2 * t.wallThickness - 6);
    t.innerWidth = Math.floor(Math.min(small - 2 * t.wallThickness - 6, Math.max(90, state.boat.beam * 3)));
    syncForm(); saveState(); scheduleTank(0); tankViewer._framed = false;
  });

  // downloads
  const stl = (mesh, name) => toBinarySTL(placeOnBed(mesh), name);
  const ensureTank = () => { if (tankDirty || !insertModel) rebuildTank(); };
  $('#dl-boat').addEventListener('click', () => download(stl(boatModel.mesh, 'boat'), 'soap-boat.stl'));
  $('#dl-boat2').addEventListener('click', () => download(stl(boatModel.mesh, 'boat'), 'soap-boat.stl'));
  $('#dl-tank').addEventListener('click', () => { ensureTank(); download(stl(tankModel.mesh, 'tank'), 'soap-boat-tank.stl'); });
  $('#dl-insert').addEventListener('click', () => { ensureTank(); download(stl(insertModel.mesh, 'water-insert'), 'soap-boat-water-insert.stl'); });
  $('#dl-all').addEventListener('click', () => {
    ensureTank();
    const zip = makeZip([
      { name: 'soap-boat.stl', data: stl(boatModel.mesh, 'boat') },
      { name: 'soap-boat-tank.stl', data: stl(tankModel.mesh, 'tank') },
      { name: 'soap-boat-water-insert.stl', data: stl(insertModel.mesh, 'water-insert') },
      { name: 'settings.json', data: new TextEncoder().encode(JSON.stringify({ boat: state.boat, env: state.env, tank: state.tank }, null, 2)) },
    ]);
    download(zip, 'soap-boat-kit.zip');
  });

  $('#loading-msg').textContent = 'Loading geometry engine…';
  await initGeometry();
  document.body.classList.add('ready');
  rebuildBoat();
  const start = location.hash.replace('#', '');
  showTab(['boat', 'tank', 'about'].includes(start) ? start : 'boat');
}

main().catch((e) => {
  console.error(e);
  $('#loading-msg').textContent = 'Failed to start: ' + (e.message || e);
});
