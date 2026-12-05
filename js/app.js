import { initGeometry, buildBoat, buildTank, buildInsert, boatPlacement, slickMask, SEA_STATES } from './geometry.js?v=20261205170223';
import { analyze, optimize, resolveBoat, printerFeatures, MATERIALS, PROPELLANTS, PRINTERS } from './physics.js?v=20261205170223';
import { Viewer } from './viewer.js?v=20261205170223';
import { boatDiagram, tankDiagram } from './diagram.js?v=20261205170223';
import { toBinarySTL, placeOnBed, makeZip, download } from './stl.js?v=20261205170223';

// ------------------------------------------------------------ defaults ---
const { label: _pl, ...MK4S } = PRINTERS.mk4s;
const { label: _sl, ...OCEAN } = SEA_STATES.ocean;
const DEFAULTS = {
  printer: { preset: 'mk4s', ...MK4S },
  boat: {
    // optimizer output for a 90 mm PLA boat on a Prusa MK4S
    length: 90, beam: 45, bowLength: 45, bowShape: 'ogive', cornerRadius: 1, wallHeight: 3.5,
    slotThrough: true, autoWell: true, wellDiameter: 18, wellPosition: 0.62,
    autoFeatures: true, baseThickness: 1.0, wallThickness: 1.35, slotWidth: 1.35, slotWallThickness: 1.35,
  },
  env: { material: 'PLA', customDensity: 1.24, propellant: 'dish', minFreeboard: 2, arMin: 2.0, arMax: 3.2 },
  tank: {
    innerLength: 238, innerWidth: 165, innerDepth: 35, wallThickness: 2.25, floorThickness: 2.0,
    innerRadius: 8, fillLine: true,
    waterLevel: 18, seaState: 'ocean', ...OCEAN, waveDirection: -30, waveSeed: 7,
    resolution: 0.8, fingerNotches: true,
    boatSlot: true, wake: true, wakeStrength: 1.4, wakeLength: 140,
    slick: true, slickLength: 110, slickAngle: 8, slickRidge: 0.45,
    pocketText: 'Boat Enclosed', storage: true, nameText: 'Ethan Rapoport',
  },
  view: { boatWater: true, showTank: true, showInsert: true, showBoat: true, showWater: false, exploded: false },
};

const STORE_KEY = 'soap-boat-studio-v3';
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

const printer = () => state.printer;
const boatP = () => resolveBoat(state.boat, printer());
const n = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '—');

// ------------------------------------------------------------- schema ---
const opt = (o) => Object.entries(o).map(([v, x]) => [v, x.label]);
const isCustomPrinter = () => state.printer.preset === 'custom';

const PRINTER_SECTION = {
  title: 'Printer', id: 'printer', open: false,
  fields: [
    { o: 'printer', k: 'preset', label: 'Printer', type: 'select', options: opt(PRINTERS) },
    {
      type: 'info', html: () => {
        const p = printer(), f = printerFeatures(p);
        return `Bed ${p.bedX} × ${p.bedY} × ${p.bedZ} mm · ${p.lineWidth} mm lines · ${p.layerHeight} mm layers<br>
          Fit gap ${p.fitClearance} mm/side · boat pocket gap ${p.pocketClearance} mm<br>
          Boat walls ${f.wall} mm (3 lines) · base ${f.base} mm · slot ${f.slot} mm`;
      },
    },
    { o: 'printer', k: 'bedX', label: 'Bed X', min: 80, max: 600, step: 1, unit: 'mm', showIf: isCustomPrinter },
    { o: 'printer', k: 'bedY', label: 'Bed Y', min: 80, max: 600, step: 1, unit: 'mm', showIf: isCustomPrinter },
    { o: 'printer', k: 'bedZ', label: 'Max height', min: 50, max: 600, step: 1, unit: 'mm', showIf: isCustomPrinter },
    { o: 'printer', k: 'lineWidth', label: 'Line width', min: 0.2, max: 1.2, step: 0.01, unit: 'mm', showIf: isCustomPrinter, desc: 'Extrusion width. Walls are 3 lines, the soap slot ≈ 3 lines.' },
    { o: 'printer', k: 'layerHeight', label: 'Layer height', min: 0.05, max: 0.4, step: 0.01, unit: 'mm', showIf: isCustomPrinter },
    { o: 'printer', k: 'fitClearance', label: 'Insert fit gap', min: 0, max: 1, step: 0.05, unit: 'mm', showIf: isCustomPrinter, desc: 'Per side, between the water insert and the tank wall.' },
    { o: 'printer', k: 'pocketClearance', label: 'Boat pocket gap', min: 0, max: 1.5, step: 0.05, unit: 'mm', showIf: isCustomPrinter, desc: 'Per side, between the boat and its pocket in the insert.' },
  ],
};

const BOAT_UI = [
  PRINTER_SECTION,
  {
    title: 'Optimizer', id: 'optimizer', open: true,
    intro: 'Choose material and soap, then press <b>Optimize</b>. It keeps your length and bow style and finds the beam, bow length and wall height that give the highest predicted speed while keeping your minimum freeboard.',
    fields: [
      { o: 'env', k: 'material', label: 'Material', type: 'select', options: opt(MATERIALS) },
      { o: 'env', k: 'customDensity', label: 'Custom density', min: 0.5, max: 2, step: 0.01, unit: 'g/cm³', showIf: () => state.env.material === 'custom' },
      { o: 'env', k: 'propellant', label: 'Soap / propellant', type: 'select', options: opt(PROPELLANTS) },
      { o: 'env', k: 'minFreeboard', label: 'Min. freeboard', min: 0.5, max: 8, step: 0.1, unit: 'mm', desc: 'Wall height above the waterline. Too little and ripples wash over the deck.' },
      { o: 'env', k: 'arMin', label: 'Min. length ÷ beam', min: 1.2, max: 4, step: 0.1, unit: '×', desc: 'Short, wide boats are faster on paper but spin. 2 or more tracks straight.' },
      { o: 'env', k: 'arMax', label: 'Max. length ÷ beam', min: 1.5, max: 6, step: 0.1, unit: '×' },
    ],
    actions: [{ id: 'btn-optimize', label: 'Optimize dimensions', cls: 'primary' }, { id: 'btn-reset-boat', label: 'Reset boat' }],
  },
  {
    title: 'Hull shape', id: 'hull', open: true,
    fields: [
      { o: 'boat', k: 'length', label: 'Length', min: 30, max: 220, step: 1, unit: 'mm', desc: 'Stern to bow tip. Shorter boats are quicker; longer ones carry more.' },
      { o: 'boat', k: 'beam', label: 'Beam (width)', min: 12, max: 120, step: 0.5, unit: 'mm', desc: 'Thrust is proportional to beam: wider stern, more push.' },
      { o: 'boat', k: 'bowLength', label: 'Bow length', min: 2, max: 150, step: 0.5, unit: 'mm', desc: 'Length of the tapered nose. Longer = finer bow, less drag.' },
      { o: 'boat', k: 'bowShape', label: 'Bow shape', type: 'select', options: [['ogive', 'Ogive (pointed, like the photo)'], ['elliptical', 'Elliptical (rounded)'], ['wedge', 'Wedge (straight sides)']] },
      { o: 'boat', k: 'cornerRadius', label: 'Corner rounding', min: 0, max: 8, step: 0.1, unit: 'mm' },
    ],
  },
  {
    title: 'Height', id: 'height', open: true,
    fields: [
      { o: 'boat', k: 'wallHeight', label: 'Wall height', min: 0.5, max: 20, step: 0.05, unit: 'mm', desc: 'Height of the walls above the floor. Taller = more freeboard but heavier and slower.' },
    ],
  },
  {
    title: 'Soap system', id: 'soap', open: true,
    fields: [
      { o: 'boat', k: 'slotThrough', label: 'Slot cut through the floor (recommended)', type: 'checkbox', desc: 'Water wicks up the slot to the soap, and soapy water leaks out of the stern.' },
      { o: 'boat', k: 'autoWell', label: 'Size the soap well automatically', type: 'checkbox', keys: 'wellDiameter wellPosition', desc: 'Fits the largest sensible well just behind the bow taper.' },
      { type: 'info', showIf: () => state.boat.autoWell, html: () => { const p = boatP(); return `Well Ø ${p.wellDiameter} mm, centred ${n(p.wellPosition * 100, 0)}% from the stern`; } },
      { o: 'boat', k: 'wellDiameter', label: 'Soap well Ø', min: 4, max: 80, step: 0.5, unit: 'mm', showIf: () => !state.boat.autoWell },
      { o: 'boat', k: 'wellPosition', label: 'Well position', min: 20, max: 90, step: 0.5, unit: '% of L', scale: 100, showIf: () => !state.boat.autoWell, desc: 'Centre of the well, measured from the stern.' },
    ],
  },
  {
    title: 'Print details', id: 'print', open: false,
    fields: [
      { o: 'boat', k: 'autoFeatures', label: 'Size walls, base and slot for my printer', type: 'checkbox', keys: 'baseThickness wallThickness slotWidth slotWallThickness' },
      { type: 'info', showIf: () => state.boat.autoFeatures, html: () => { const f = printerFeatures(printer()); return `Base ${f.base} mm · outer wall ${f.wall} mm · slot ${f.slot} mm · slot/well walls ${f.slotWall} mm`; } },
      { o: 'boat', k: 'baseThickness', label: 'Base (floor)', min: 0.4, max: 5, step: 0.05, unit: 'mm', showIf: () => !state.boat.autoFeatures },
      { o: 'boat', k: 'wallThickness', label: 'Outer wall', min: 0.4, max: 4, step: 0.05, unit: 'mm', showIf: () => !state.boat.autoFeatures },
      { o: 'boat', k: 'slotWidth', label: 'Slot width', min: 0.6, max: 6, step: 0.05, unit: 'mm', showIf: () => !state.boat.autoFeatures, desc: 'Narrow (1–2 mm) meters the soap out slowly for longer runs.' },
      { o: 'boat', k: 'slotWallThickness', label: 'Slot / well wall', min: 0.4, max: 4, step: 0.05, unit: 'mm', showIf: () => !state.boat.autoFeatures },
    ],
  },
];

const WAVE_KEYS = ['waveHeight', 'swellLength', 'windLength', 'choppiness', 'ripples', 'spread'];
const TANK_UI = [
  PRINTER_SECTION,
  {
    title: 'Tank', id: 'tank', open: true,
    intro: 'Sizes are the <b>inside</b> of the tank (the water).',
    fields: [
      { o: 'tank', k: 'innerLength', label: 'Inner length', min: 60, max: 590, step: 1, unit: 'mm' },
      { o: 'tank', k: 'innerWidth', label: 'Inner width', min: 30, max: 590, step: 1, unit: 'mm' },
      { o: 'tank', k: 'innerDepth', label: 'Inner depth', min: 8, max: 200, step: 1, unit: 'mm' },
      { o: 'tank', k: 'wallThickness', label: 'Wall thickness', min: 0.8, max: 8, step: 0.05, unit: 'mm', desc: '2.25 mm = 5 lines on a 0.4 mm nozzle: stiff and watertight.' },
      { o: 'tank', k: 'floorThickness', label: 'Floor thickness', min: 0.8, max: 8, step: 0.1, unit: 'mm' },
      { o: 'tank', k: 'innerRadius', label: 'Inner corner radius', min: 0, max: 40, step: 0.5, unit: 'mm' },
      { o: 'tank', k: 'fillLine', label: 'Engrave a fill line at the water level', type: 'checkbox' },
    ],
    actions: [{ id: 'btn-fit-bed', label: 'Make tank as big as my bed allows' }],
  },
  {
    title: 'Ocean surface (water insert)', id: 'ocean', open: true,
    intro: 'The insert is a printed "sea" that drops into the dry tank, with a pocket the boat sits in at its real waterline.',
    fields: [
      { o: 'tank', k: 'seaState', label: 'Sea state', type: 'select', options: [...opt(SEA_STATES), ['custom', 'Custom']] },
      { o: 'tank', k: 'waterLevel', label: 'Water level', min: 4, max: 190, step: 0.5, unit: 'mm', desc: 'Mean surface height above the tank floor = insert height.' },
      { o: 'tank', k: 'waveHeight', label: 'Wave height (Hs)', min: 0, max: 8, step: 0.05, unit: 'mm', desc: 'Significant height: crest-to-trough of the bigger waves.' },
      { o: 'tank', k: 'swellLength', label: 'Swell wavelength', min: 20, max: 300, step: 1, unit: 'mm', desc: 'Long, rolling waves from a distant storm.' },
      { o: 'tank', k: 'windLength', label: 'Wind-wave wavelength', min: 6, max: 80, step: 0.5, unit: 'mm', desc: 'The shorter, choppier waves made by local wind.' },
      { o: 'tank', k: 'waveDirection', label: 'Wind direction', min: -180, max: 180, step: 1, unit: '°', desc: '0° blows along the tank, 90° across it.' },
      { o: 'tank', k: 'choppiness', label: 'Choppiness', min: 0, max: 0.95, step: 0.01, unit: '', desc: 'Sharpens crests and flattens troughs, like real wind waves.' },
      { o: 'tank', k: 'ripples', label: 'Ripples', min: 0, max: 1.5, step: 0.01, unit: '', desc: 'Small wind ripples in patches across the surface.' },
      { o: 'tank', k: 'waveSeed', label: 'Pattern', min: 1, max: 9999, step: 1, unit: '', dice: true, desc: 'Roll the dice for a different sea with the same settings.' },
    ],
  },
  {
    title: 'Boat & wake', id: 'wake', open: true,
    fields: [
      { o: 'tank', k: 'boatSlot', label: 'Cut a pocket for the boat', type: 'checkbox', desc: 'The boat sits near the far end, heading down the tank. Pocket depth = the boat\'s draft.' },
      { o: 'tank', k: 'wake', label: 'Bow wave and V-shaped wake', type: 'checkbox' },
      { o: 'tank', k: 'wakeStrength', label: 'Wake height', min: 0, max: 4, step: 0.05, unit: 'mm', showIf: () => state.tank.wake },
      { o: 'tank', k: 'wakeLength', label: 'Wake length', min: 20, max: 500, step: 5, unit: 'mm', showIf: () => state.tank.wake, desc: 'Distance over which the wake fades out.' },
      { o: 'tank', k: 'slick', label: 'Soap slick behind the boat', type: 'checkbox', desc: 'Where the soap has lowered the surface tension. Soap damps ripples, so the slick is a smooth trail edged by a small raised rim (a "Reynolds ridge"), with two swirls at the stern.' },
      { o: 'tank', k: 'slickLength', label: 'Slick length', min: 10, max: 400, step: 5, unit: 'mm', showIf: () => state.tank.slick },
      { o: 'tank', k: 'slickAngle', label: 'Slick spread', min: 0, max: 35, step: 0.5, unit: '°', showIf: () => state.tank.slick, desc: 'How fast the soapy trail widens behind the boat.' },
      { o: 'tank', k: 'slickRidge', label: 'Edge ridge height', min: 0, max: 1.5, step: 0.05, unit: 'mm', showIf: () => state.tank.slick },
    ],
  },
  {
    title: 'Labels & boat storage', id: 'labels', open: true,
    fields: [
      { o: 'tank', k: 'nameText', label: 'Name on the bottom of the tank and insert', type: 'text', desc: 'Engraved into the underside, mirrored so it reads correctly when you flip the part over. The boat stays blank.' },
      { o: 'tank', k: 'pocketText', label: 'Text in the boat pocket', type: 'text', desc: 'Engraved into the flat floor of the pocket. Shown when the boat is stored under the insert.' },
      { o: 'tank', k: 'storage', label: 'Boat storage recess under the insert', type: 'checkbox', desc: 'A boat-shaped hollow in the insert\'s underside, right below the pocket. The boat rides between the tank floor and the insert, so the insert still sits flush. Its roof prints as a bridge, so no supports are needed.' },
    ],
  },
  {
    title: 'Surface detail & extras', id: 'extras', open: false,
    fields: [
      { o: 'tank', k: 'spread', label: 'Wave direction spread', min: 0, max: 1, step: 0.01, unit: '', desc: '0 = all waves aligned (swell-like), 1 = confused sea.' },
      { o: 'tank', k: 'resolution', label: 'Surface grid', min: 0.4, max: 3, step: 0.1, unit: 'mm', desc: 'Smaller = finer ripples, bigger STL, slower preview.' },
      { o: 'tank', k: 'fingerNotches', label: 'Finger notches for lifting the insert out', type: 'checkbox' },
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
function renderForm(container, prefix, sections, onChange) {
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
      if (f.type === 'info') {
        row.className = 'info-line';
        body.appendChild(row);
        fieldEls.push({ f, row });
        continue;
      }
      row.className = 'field' + (f.type === 'checkbox' ? ' check' : '');
      row.dataset.keys = [f.k, f.keys || ''].join(' ').trim();
      const id = `${prefix}-${f.o}-${f.k}`;
      const desc = f.desc ? `<div class="desc">${f.desc}</div>` : '';
      if (f.type === 'select') {
        row.innerHTML = `<label for="${id}">${f.label}</label><select id="${id}">${f.options.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>${desc}`;
        row.querySelector('select').addEventListener('change', (e) => { state[f.o][f.k] = e.target.value; onChange(f); });
      } else if (f.type === 'text') {
        row.innerHTML = `<label for="${id}">${f.label}</label><input type="text" class="text-in" id="${id}" maxlength="40" spellcheck="false">${desc}`;
        const inp = row.querySelector('input');
        inp.addEventListener('change', () => { state[f.o][f.k] = inp.value; onChange(f); });
      } else if (f.type === 'checkbox') {
        row.innerHTML = `<label><input type="checkbox" id="${id}"> <span>${f.label}</span></label>${desc}`;
        row.querySelector('input').addEventListener('change', (e) => { state[f.o][f.k] = e.target.checked; onChange(f); });
      } else {
        const sc = f.scale || 1;
        row.innerHTML = `<label for="${id}">${f.label}</label>
          <div class="ctl"><input type="range" min="${f.min}" max="${f.max}" step="${f.step}" aria-label="${f.label}">
          <input type="number" id="${id}" min="${f.min}" max="${f.max}" step="${f.step}">
          <span class="unit">${f.unit}</span>${f.dice ? '<button type="button" class="dice" title="New random pattern">🎲</button>' : ''}</div>${desc}`;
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
      row.addEventListener('mouseenter', () => highlight(f.k));
      row.addEventListener('mouseleave', () => highlight(null));
      row.addEventListener('focusin', () => highlight(f.k));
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
    row.hidden = f.showIf ? !f.showIf() : false;
    if (row.hidden) continue;
    if (f.type === 'info') { row.innerHTML = f.html(); continue; }
    const v = state[f.o][f.k];
    if (f.type === 'select') row.querySelector('select').value = v;
    else if (f.type === 'checkbox') row.querySelector('input').checked = !!v;
    else if (f.type === 'text') { const inp = row.querySelector('input'); if (document.activeElement !== inp) inp.value = v; }
    else {
      const sv = v * (f.scale || 1);
      row.querySelector('input[type=range]').value = sv;
      row.querySelector('input[type=number]').value = fmt(sv, f.step);
    }
  }
}

// diagram <-> control highlighting
let hlKey = null;
function highlight(k) {
  hlKey = k;
  for (const el of document.querySelectorAll('.hl')) el.classList.remove('hl');
  if (!k) return;
  for (const el of document.querySelectorAll(`.diagram [data-key="${k}"], .field[data-keys~="${k}"]`)) el.classList.add('hl');
}
function wireDiagram(el) {
  el.addEventListener('mouseover', (e) => { const d = e.target.closest('[data-key]'); if (d) highlight(d.dataset.key); });
  el.addEventListener('mouseleave', () => highlight(null));
  el.addEventListener('click', (e) => {
    const d = e.target.closest('[data-key]');
    if (!d) return;
    const panel = el.closest('.panel');
    const row = [...panel.querySelectorAll(`.field[data-keys~="${d.dataset.key}"]`)].find((r) => !r.hidden);
    if (!row) return;
    row.closest('details').open = true;
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    (row.querySelector('input[type=number], select, input') || row).focus({ preventScroll: true });
  });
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
let boatModel = null, boatResult = null, prevResult = null;
let tankModel = null, insertModel = null;
let tankDirty = true;

function pocketDepth() {
  return boatResult && !boatResult.sinks ? Math.max(0.3, +boatResult.draft.toFixed(2)) : 2;
}

function rebuildBoat() {
  const p = boatP();
  prevResult = boatResult;
  boatModel = buildBoat(p);
  boatResult = analyze(boatModel.summary, envFor());
  boatViewer.setPart('boat', boatModel.mesh, { color: 0x8fb6d8, edges: true, edgeAngle: 30 });
  boatViewer.setWater('water', {
    sizeX: p.length * 1.5, sizeY: p.beam * 2.6, center: [p.length / 2, 0], z0: -6,
    height: boatResult.sinks ? 6 + boatModel.summary.H + 1 : 6 + boatResult.draft, visible: state.view.boatWater,
  });
  boatViewer.setPart('slick', slickFan(p, boatResult.sinks ? 0 : boatResult.draft), { color: 0xc8e89a, opacity: 0.6, renderOrder: 6, visible: state.view.boatWater });
  boatViewer.parts.get('slick').userData.noFrame = true;
  boatViewer.frame();
  renderBoatResults();
  tankDirty = true;
}

// soapy, low-surface-tension trail behind the stern (same shape as on the insert)
function slickFan(p, z) {
  const N = 40, Ls = p.length * 1.1, tanS = Math.tan((state.tank.slickAngle * Math.PI) / 180);
  const w0 = p.slotWidth / 2 + 1.5;
  const vert = new Float32Array((N + 1) * 2 * 3), tri = new Uint32Array(N * 6);
  for (let i = 0; i <= N; i++) {
    const u = (Ls * i) / N;
    const w = w0 + (p.beam / 2) * 0.8 * (1 - Math.exp(-u / 12)) + u * tanS;
    vert.set([-u, w, z + 0.05, -u, -w, z + 0.05], i * 6);
    if (i < N) tri.set([2 * i, 2 * i + 1, 2 * i + 3, 2 * i, 2 * i + 3, 2 * i + 2], i * 6);
  }
  return { vert, tri };
}

function transformMesh(mesh, dx, dy, dz) {
  const v = new Float32Array(mesh.vert.length);
  for (let i = 0; i < v.length; i += 3) { v[i] = mesh.vert[i] + dx; v[i + 1] = mesh.vert[i + 1] + dy; v[i + 2] = mesh.vert[i + 2] + dz; }
  return { vert: v, tri: mesh.tri };
}

// --- tank/insert are built in a Web Worker (falls back to the main thread)
let worker = null, workerBusy = false, pendingJob = null, jobId = 0, waiters = [];
try {
  worker = new Worker(new URL('./worker.js?v=20261205170223', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => onTankBuilt(e.data);
  worker.onerror = (e) => { console.warn('worker failed, using main thread', e); worker = null; workerBusy = false; if (pendingJob) runJob(pendingJob); };
} catch (_) { worker = null; }

function tankJob() {
  return { id: ++jobId, tank: { ...state.tank }, boat: boatP(), pocketDepth: pocketDepth(), printer: { ...state.printer } };
}
function runJob(job) {
  pendingJob = null;
  workerBusy = true;
  setBusy('#tank-busy', true);
  if (worker) { worker.postMessage(job); return; }
  setTimeout(() => {
    try {
      onTankBuilt({ id: job.id, ok: true, tank: buildTank(job.tank, job.printer), insert: buildInsert(job.tank, job.boat, job.pocketDepth, job.printer) });
    } catch (err) { onTankBuilt({ id: job.id, ok: false, error: err.message }); }
  }, 30);
}
function requestTank() {
  const job = tankJob();
  tankDirty = false;
  if (workerBusy) pendingJob = job; else runJob(job);
  return new Promise((res) => waiters.push(res));
}
function onTankBuilt(msg) {
  workerBusy = false;
  if (pendingJob) { runJob(pendingJob); return; }       // a newer request is waiting: skip this stale one
  setBusy('#tank-busy', false);
  if (!msg.ok) { showError(msg.error); return; }
  tankModel = msg.tank;
  insertModel = msg.insert;
  const t = state.tank;
  tankViewer.setPart('tank', tankModel.mesh, { color: 0xe9eef3, opacity: 0.45, edges: true, edgeAngle: 30, edgeOpacity: 0.5, renderOrder: 2 });
  const pl = boatPlacement(t, boatP(), state.printer.fitClearance);
  const tint = t.slick && t.boatSlot ? slickMask(t, boatP(), pl).mask : null;
  tankViewer.setPart('insert', insertModel.mesh, { heightColors: { level: t.waterLevel, amp: Math.max(0.4, t.waveHeight / 2), tint }, roughness: 0.35, crease: 60 });
  const bz = t.boatSlot ? insertModel.floorZ : t.waterLevel - pocketDepth();
  tankViewer.setPart('boat', transformMesh(boatModel.mesh, pl.sternX, pl.cy, bz), { color: 0xf0a04b, edges: true, edgeAngle: 30 });
  applyTankView();
  tankViewer.frame();
  renderTankResults();
  const w = waiters; waiters = [];
  w.forEach((r) => r());
}

function applyTankView() {
  const v = state.view, t = state.tank;
  const f = t.floorThickness;
  const ex = v.exploded;
  tankViewer.setVisible('tank', v.showTank);
  tankViewer.setVisible('insert', v.showInsert && !v.showWater);
  tankViewer.setVisible('boat', v.showBoat);
  tankViewer.setPosition('insert', [0, 0, f + (ex ? t.innerDepth + 15 : 0)]);
  tankViewer.setPosition('boat', [0, 0, f + (ex ? t.innerDepth + 15 + t.waterLevel + 25 : 0)]);
  tankViewer.setWater('realwater', { sizeX: t.innerLength - 0.2, sizeY: t.innerWidth - 0.2, height: t.waterLevel, z0: f, visible: v.showWater });
}

// ------------------------------------------------------------- results ---
function boatWarnings(r, s, p) {
  const e = state.env, pr = printer(), w = [];
  if (r.sinks) w.push(['bad', 'This boat will swamp and sink. Raise the walls, make it wider, or pick a lighter material.']);
  else if (r.freeboard < e.minFreeboard) w.push(['warn', `Freeboard is ${n(r.freeboard, 2)} mm, below your ${e.minFreeboard} mm minimum. Ripples may wash over the deck.`]);
  if (s.wellPokesThrough) w.push(['warn', 'The soap well wall runs into the outer wall. Make the well smaller or move it aft.']);
  if (p.slotWidth < 2 * pr.lineWidth) w.push(['warn', `A ${p.slotWidth} mm slot is under 2 line widths and may print closed.`]);
  if (p.wallThickness < 2 * pr.lineWidth - 0.01) w.push(['warn', 'The outer wall is thinner than 2 lines and may leak.']);
  if (p.baseThickness < 3 * pr.layerHeight - 0.001) w.push(['warn', 'The base is under 3 layers and may leak through gaps in the first layer.']);
  const ar = p.length / p.beam;
  if (ar < 1.8) w.push(['info', `Length ÷ beam is ${n(ar, 2)}. Boats this short and wide tend to spin instead of going straight.`]);
  if (p.bowShape === 'ogive' && p.bowLength < p.beam / 2) w.push(['info', 'The bow is too short for an ogive, so an elliptical nose is used.']);
  if (p.wellPosition * p.length + p.wellDiameter / 2 > p.length - 2) w.push(['warn', 'The soap well extends past the bow.']);
  if (p.length > state.tank.innerLength / 2.5) w.push(['info', 'The boat is long compared with the tank, so runs will be short.']);
  if (r.wavesMakingDrag && !r.sinks) w.push(['info', 'The predicted speed is near 23 cm/s, the slowest speed at which ripples can travel. Above it the boat spends energy making waves, so the speed levels off near there.']);
  return w;
}

// dir: +1 = higher is better, -1 = lower is better, 0 = neutral
function delta(key, digits, dir, unit = '', scale = 1) {
  if (!prevResult || !boatResult || prevResult.sinks || boatResult.sinks) return '';
  const dv = (boatResult[key] - prevResult[key]) * scale;
  if (Math.abs(dv) < 0.5 * 10 ** -digits) return '';
  const cls = dir === 0 ? 'neu' : dv * dir > 0 ? 'up' : 'down';
  return `<span class="delta ${cls}">${dv > 0 ? '▲' : '▼'} ${Math.abs(dv).toFixed(digits)}${unit}</span>`;
}
function card(label, value, sub = '', cls = '', d = '') {
  return `<div class="card ${cls}"><div class="card-label">${label}</div><div class="card-value">${value}${d}</div>${sub ? `<div class="card-sub">${sub}</div>` : ''}</div>`;
}

function renderBoatResults() {
  const r = boatResult, s = boatModel.summary, p = boatP();
  const fbCls = r.sinks ? 'bad' : r.freeboard < state.env.minFreeboard ? 'warn' : 'good';
  const trimTxt = Math.abs(r.trimDeg) < 0.05 ? 'level' : r.trimDeg > 0 ? `bow down ${n(r.trimDeg, 2)}°` : `bow up ${n(-r.trimDeg, 2)}°`;
  $('#boat-results').innerHTML = [
    card('Predicted top speed', r.sinks ? 'sinks' : `${n(r.speed * 100, 1)} cm/s`, r.crossTime ? `crosses the ${state.tank.innerLength} mm tank in ≈ ${n(r.crossTime, 1)} s` : '', r.sinks ? 'bad' : '', delta('speed', 1, 1, '', 100)),
    card('Thrust', `${n(r.thrustmN, 2)} mN`, `soap: ${PROPELLANTS[state.env.propellant].label.split(' (')[0]}`, '', delta('thrustmN', 2, 1)),
    card('Draft', `${n(r.draft, 2)} mm`, `stern ${n(r.dStern, 2)} / bow ${n(r.dBow, 2)} mm`, '', delta('draft', 2, 0)),
    card('Freeboard', r.sinks ? '—' : `${n(r.freeboard, 2)} mm`, `total height ${n(s.H, 2)} mm`, fbCls, delta('freeboard', 2, 1)),
    card('Mass', `${n(r.massG, 2)} g`, `${n(r.filamentM, 2)} m of 1.75 mm filament`, '', delta('massG', 2, -1)),
    card('Extra payload', r.sinks ? '—' : `${n(r.payloadG, 1)} g`, 'more weight it can carry before swamping', '', delta('payloadG', 1, 1)),
    card('Stability (GM)', `${n(r.GM, 0)} mm`, `${r.GM > 20 ? 'very stable' : r.GM > 3 ? 'stable' : 'tippy'}; trim ${trimTxt}`, '', delta('GM', 0, 1)),
    card('Soap well', `${n(s.wellVolume, 0)} µL`, `≈ ${n(s.wellVolume / 50, 0)} drops`),
    card('Size', `${n(boatModel.bbox.size[0], 1)} × ${n(boatModel.bbox.size[1], 1)} × ${n(boatModel.bbox.size[2], 2)}`, 'mm (L × W × H)'),
  ].join('');
  $('#boat-warnings').innerHTML = boatWarnings(r, s, p).map(([c, t]) => `<li class="${c}">${t}</li>`).join('');
  $('#boat-diagram').innerHTML = boatDiagram(p, r, state.env.minFreeboard);
  renderEquations();
  if (hlKey) highlight(hlKey);
}

// ----------------------------------------------------------- equations ---
function eqRow(name, formula, values, note = '') {
  return `<div class="eq"><div class="eq-name">${name}</div><div class="eq-f">${formula}</div><div class="eq-v">${values}</div>${note ? `<div class="eq-note">${note}</div>` : ''}</div>`;
}
const v = (s, sub) => `<i>${s}</i>${sub ? `<sub>${sub}</sub>` : ''}`;
function renderEquations() {
  const r = boatResult, e = r.eq;
  const d = r.draft, U = r.speed;
  const cm3 = (mm3) => n(mm3 / 1000, 2);
  const draftLine = d <= e.tb
    ? `${v('d')} = ${v('V', 'd')} / (${v('A', 'dry')} + ${v('A', 'floor')}) = ${n(e.Vreq, 0)} / (${n(e.A_dry, 0)} + ${n(e.A_floor, 0)}) = <b>${n(d, 2)} mm</b>`
    : `${v('d')} = (${v('V', 'd')} − ${v('A', 'floor')}·${v('t', 'b')}) / ${v('A', 'dry')} = (${n(e.Vreq, 0)} − ${n(e.A_floor, 0)}×${n(e.tb, 2)}) / ${n(e.A_dry, 0)} = <b>${n(d, 2)} mm</b>`;
  const html = [
    `<p class="intro">Every number on this page comes from these equations, evaluated live for the current design. Lengths in mm unless shown; ρ<sub>w</sub> = ${e.rhoW} kg/m³, ν = ${e.nu * 1e6}×10⁻⁶ m²/s.</p>`,
    '<h4>Floating</h4>',
    eqRow('Mass', `${v('m')} = ρ<sub>mat</sub> · ${v('V', 'mat')}`, `= ${e.rhoMat} g/cm³ × ${cm3(e.Vmat)} cm³ = <b>${n(r.massG, 2)} g</b>`, 'V<sub>mat</sub> is the exact volume of the printed solid.'),
    eqRow('Water to displace', `${v('V', 'd')} = ${v('m')} / ρ<sub>w</sub>`, `= <b>${cm3(e.Vreq)} cm³</b> (${n(e.Vreq, 0)} mm³)`),
    eqRow('Displacement at draft d', `${v('V')}(${v('d')}) = ${v('A', 'dry')}·${v('d')} + ${v('A', 'floor')}·min(${v('d')}, ${v('t', 'b')})`, `${v('A', 'dry')} = ${n(e.A_dry, 0)} mm², ${v('A', 'floor')} = ${n(e.A_floor, 0)} mm², ${v('t', 'b')} = ${n(e.tb, 2)} mm`, 'A<sub>dry</sub>: sealed footprint (hull minus the flooded slot and well). A<sub>floor</sub>: the well floor, which displaces water only up to the base thickness.'),
    eqRow('Draft', `solve ${v('V')}(${v('d')}) = ${v('V', 'd')}`, r.sinks ? '<b>no solution: sinks</b>' : draftLine),
    eqRow('Trim', `θ ≈ (${v('x', 'G')} − ${v('x', 'B')}) / ${v('GM', 'L')}`, `= (${n(e.xG, 1)} − ${n(e.xB, 1)}) / ${n(e.GML, 0)} = ${n(r.trimDeg, 3)}° → stern ${n(r.dStern, 2)}, bow ${n(r.dBow, 2)} mm`),
    eqRow('Freeboard', `${v('f')} = ${v('H')} − max(${v('d', 'stern')}, ${v('d', 'bow')})`, `= ${n(e.H, 2)} − ${n(Math.max(r.dStern, r.dBow, d), 2)} = <b>${n(r.freeboard, 2)} mm</b>`),
    eqRow('Extra payload', `Δ${v('m')} = ρ<sub>w</sub>·${v('V')}(${v('H')}) − ${v('m')}`, `= ${cm3(e.VH)} cm³ × 0.998 g/cm³ − ${n(r.massG, 2)} g = <b>${n(r.payloadG, 1)} g</b>`),
    eqRow('Stability', `${v('GM')} = ${v('KB')} + ${v('I', 'T')}/${v('V', 'd')} − ${v('KG')}`, `= ${n(e.KB, 2)} + ${n(e.IT, 0)}/${n(e.Vreq, 0)} − ${n(e.KG, 2)} = <b>${n(r.GM, 1)} mm</b>`, 'I<sub>T</sub>: second moment of the waterplane about the centreline. KB = d/2, KG = height of the centre of mass.'),
    '<h4>Moving</h4>',
    eqRow('Thrust', `${v('F')} = Δγ · ${v('B')}`, `= ${n(e.dg * 1000, 0)} mN/m × ${n(e.W / 1000, 4)} m = <b>${n(r.thrustmN, 2)} mN</b>`, 'Δγ: drop in surface tension behind the stern (clean water ≈ 72 mN/m). Assumes the soap spreads across the whole stern.'),
    eqRow('Reynolds number', `Re = ${v('U')}·${v('L')} / ν`, `= ${n(U, 3)} m/s × ${n(e.L / 1000, 3)} m / ${e.nu} = ${n(r.Re, 0)} (laminar)`),
    eqRow('Skin friction', `${v('C', 'f')} = 1.328 / √Re`, `= <b>${n(e.Cf, 4)}</b> (Blasius flat plate)`),
    eqRow('Wetted / frontal area', `${v('S')} = ${v('S', 'bottom')} + ${v('P')}·${v('d')},&nbsp; ${v('A', 'f')} = ${v('B')}·${v('d')}`, `${v('S')} = ${n(e.Sb, 0)} + ${n(e.P, 0)}×${n(d, 2)} = ${n(e.S, 0)} mm²,&nbsp; ${v('A', 'f')} = ${n(e.Af, 0)} mm²`),
    eqRow('Form drag coefficient', `${v('C', 'd')} = (0.12 + 0.5/(1 + 2·${v('L', 'bow')}/${v('B')}))·${v('k', 'shape')}`, `= <b>${n(e.Cd, 3)}</b>`, 'k<sub>shape</sub>: ogive 0.9, wedge 1.0, elliptical 1.15.'),
    eqRow('Wave drag coefficient', `${v('C', 'w')} = 0.9 · clamp((${v('U')} − 0.85·${v('c', 'min')}) / (0.35·${v('c', 'min')}), 0, 1)`, `= <b>${n(e.Cw, 3)}</b>`, `c<sub>min</sub> = ${e.cMin} m/s is the slowest a capillary-gravity ripple can travel. Below it the boat makes no waves.`),
    eqRow('Drag', `${v('D')}(${v('U')}) = ½ρ<sub>w</sub>${v('U')}²·[${v('S')}·${v('C', 'f')} + ${v('A', 'f')}·(${v('C', 'd')} + ${v('C', 'w')})]`, `at ${v('U')} = ${n(U, 3)} m/s: ${v('D')} = <b>${n(r.thrustmN, 2)} mN</b> = ${v('F')}`),
    eqRow('Top speed', `${v('F')} = ${v('D')}(${v('U')}) → ${v('U')}`, r.sinks ? '—' : `<b>${n(U * 100, 1)} cm/s</b> (solved by bisection)`),
    e.tankLength ? eqRow('Time to cross the tank', `${v('t')} = (${v('L', 'tank')} − ${v('L')}) / ${v('U')}`, r.sinks ? '—' : `= (${e.tankLength} − ${n(e.L, 0)}) mm / ${n(U * 1000, 0)} mm/s = <b>${n(r.crossTime, 1)} s</b>`) : '',
  ].join('');
  $('#boat-equations').innerHTML = html;
}

// ---------------------------------------------------------- tank stats ---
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
  const p = printer();
  const [x, y, z] = size;
  return z <= p.bedZ && ((x <= p.bedX && y <= p.bedY) || (x <= p.bedY && y <= p.bedX));
}

function renderTankResults() {
  const t = state.tank, dens = envFor().density, pr = printer();
  const ts = tankModel.bbox.size, is = insertModel.bbox.size, bs = boatModel.bbox.size;
  const insA = surfaceArea(insertModel.mesh);
  const shell = Math.min(insertModel.volume, insA * 1.0);
  const insPrintVol = shell + 0.15 * (insertModel.volume - shell);
  const waterML = (t.innerLength * t.innerWidth * t.waterLevel) / 1000;
  const fit = (s) => (fitsBed(s) ? '<span class="ok">fits bed ✓</span>' : '<span class="no">too big for bed ✗</span>');
  $('#tank-results').innerHTML = [
    card('Tank (outer)', `${n(ts[0], 1)} × ${n(ts[1], 1)} × ${n(ts[2], 1)}`, `mm · ${fit(ts)} · ≈ ${n(tankModel.volume / 1000 * dens, 0)} g`),
    card('Water to fill', `${n(waterML, 0)} mL`, `to the ${t.waterLevel} mm fill line`),
    card('Ocean insert', `${n(is[0], 1)} × ${n(is[1], 1)} × ${n(is[2], 1)}`, `mm · ${fit(is)} · ≈ ${n(insPrintVol / 1000 * dens, 0)} g at 15% infill`),
    card('Waves', `${n(insertModel.zMax - insertModel.zMin, 1)} mm`, `highest crest to deepest trough (${n(insertModel.zMin, 1)}–${n(insertModel.zMax, 1)} mm)`),
    card('Boat pocket', t.boatSlot ? `${n(pocketDepth(), 2)} mm deep` : 'off', t.boatSlot ? `= the boat's draft, +${pr.pocketClearance} mm gap per side` : ''),
    card('Boat', `${n(bs[0], 1)} × ${n(bs[1], 1)} × ${n(bs[2], 2)}`, `mm · ${fit(bs)}`),
    card('Boat storage', !t.storage || !t.boatSlot ? 'off' : insertModel.storage?.ok ? `${n(insertModel.storage.height, 1)} mm recess` : 'no room',
      !t.storage || !t.boatSlot ? '' : insertModel.storage?.ok ? `under the insert, roof ${n(insertModel.storage.roof, 1)} mm thick` : 'raise the water level to make room', insertModel.storage && !insertModel.storage.ok ? 'warn' : ''),
    card('Engraving', t.nameText?.trim() ? `"${t.nameText.trim()}"` : 'no name', [
      tankModel.nameH ? `tank bottom ${n(tankModel.nameH, 0)} mm tall` : '', insertModel.nameH ? `insert bottom ${n(insertModel.nameH, 0)} mm` : '',
      insertModel.pocketTextH ? `pocket text ${n(insertModel.pocketTextH, 1)} mm` : ''].filter(Boolean).join(' · ')),
  ].join('');
  const w = [];
  if (t.waterLevel + t.waveHeight / 2 > t.innerDepth - 4) w.push(['warn', 'The water surface is within 4 mm of the rim, so real water may slosh out. Make the tank deeper.']);
  if (t.boatSlot && pocketDepth() >= t.waterLevel - 0.8) w.push(['warn', 'The boat pocket is almost as deep as the insert. Raise the water level.']);
  if (insertModel.zMin <= 1.01) w.push(['warn', 'The wave troughs reach the bottom of the insert. Raise the water level or lower the wave height.']);
  const p = boatP();
  if (t.boatSlot && t.innerLength < p.length * 1.6) w.push(['warn', 'The tank is too short to fit the boat comfortably.']);
  if (t.innerWidth < p.beam * 1.6) w.push(['info', 'The tank is narrow for this boat, so it will rub the walls.']);
  if (!fitsBed(ts)) w.push(['bad', `The tank (${n(ts[0], 0)} × ${n(ts[1], 0)} mm) is bigger than the ${pr.bedX} × ${pr.bedY} mm bed.`]);
  if (!fitsBed(is)) w.push(['bad', 'The insert is bigger than the print bed.']);
  if (t.storage && t.boatSlot && insertModel.storage && !insertModel.storage.ok) w.push(['warn', `There isn't enough height under the boat pocket for the storage recess. It needs about ${n(insertModel.storage.height + 1.6 + 0.6, 1)} mm below the pocket floor. Raise the water level.`]);
  if (t.nameText?.trim() && (!tankModel.nameH || !insertModel.nameH)) w.push(['info', 'The name did not fit on every part. Shorten it or enlarge the tank.']);
  if (t.pocketText?.trim() && t.boatSlot && !insertModel.pocketTextH) w.push(['info', 'The pocket text did not fit in the pocket floor. Shorten it or make the boat bigger.']);
  $('#tank-warnings').innerHTML = w.map(([c, x]) => `<li class="${c}">${x}</li>`).join('');
  $('#tank-diagram').innerHTML = tankDiagram(t, p, pr, pocketDepth());
  if (hlKey) highlight(hlKey);
}

// -------------------------------------------------------------- update ---
let boatTimer = 0, tankTimer = 0;
function setBusy(id, on) { $(id).classList.toggle('on', on); }

function scheduleBoat() {
  clearTimeout(boatTimer);
  boatTimer = setTimeout(() => {
    try { rebuildBoat(); } catch (e) { showError(e); }
    if (activeTab === 'tank') scheduleTank();
  }, 40);
}
function scheduleTank(delay = 120) {
  clearTimeout(tankTimer);
  tankDirty = true;
  if (activeTab !== 'tank') return;
  setBusy('#tank-busy', true);
  tankTimer = setTimeout(() => requestTank(), delay);
}
function showError(e) {
  console.error(e);
  toast('Geometry error: ' + (e && e.message || e));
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
  const onPrinter = (f) => {
    if (f.k === 'preset' && state.printer.preset !== 'custom') {
      const { label, ...vals } = PRINTERS[state.printer.preset];
      Object.assign(state.printer, vals);
    }
    syncForm(); saveState();
    scheduleBoat(); scheduleTank();
  };
  renderForm($('#boat-form'), 'b', BOAT_UI, (f) => {
    if (f.o === 'printer') return onPrinter(f);
    syncForm(); saveState();
    if (f.o === 'env' && ['minFreeboard', 'arMin', 'arMax'].includes(f.k)) { prevResult = boatResult; renderBoatResults(); return; }
    scheduleBoat();
  });
  renderForm($('#tank-form'), 't', TANK_UI, (f) => {
    if (f.o === 'printer') return onPrinter(f);
    if (f.k === 'seaState' && state.tank.seaState !== 'custom') {
      const { label, ...vals } = SEA_STATES[state.tank.seaState];
      Object.assign(state.tank, vals);
    } else if (WAVE_KEYS.includes(f.k)) state.tank.seaState = 'custom';
    syncForm(); saveState();
    if (f.k === 'innerLength' && boatResult) { prevResult = boatResult; boatResult = analyze(boatModel.summary, envFor()); renderBoatResults(); }
    scheduleTank();
  });
  syncForm();

  boatViewer = new Viewer($('#boat-view'));
  tankViewer = new Viewer($('#tank-view'));
  window.__soapBoat = { boatViewer, tankViewer };   // handy for debugging / automated checks
  wireDiagram($('#boat-diagram'));
  wireDiagram($('#tank-diagram'));

  for (const b of document.querySelectorAll('.tab')) b.addEventListener('click', () => showTab(b.dataset.tab));

  for (const el of document.querySelectorAll('[data-view]')) {
    const k = el.dataset.view;
    el.checked = !!state.view[k];
    el.addEventListener('change', () => {
      state.view[k] = el.checked;
      saveState();
      if (k === 'boatWater') { boatViewer.setVisible('water', el.checked); boatViewer.setVisible('slick', el.checked); }
      else applyTankView();
    });
  }
  $('#boat-frame').addEventListener('click', () => boatViewer.frame(true));
  $('#tank-frame').addEventListener('click', () => tankViewer.frame(true));

  $('#btn-optimize').addEventListener('click', () => {
    const env = envFor();
    if (state.env.arMin > state.env.arMax) { toast('Min. length ÷ beam must be ≤ max.'); return; }
    const res = optimize(state.boat, printer(), env, state.env);
    if (!res) { toast('No design met the constraints. Lower the minimum freeboard or pick a lighter material.'); return; }
    const raw = res.params;
    // verify with the exact solid model; raise the walls until the freeboard target is met
    for (let i = 0; i < 40; i++) {
      const r = analyze(buildBoat(resolveBoat(raw, printer())).summary, env);
      if (!r.sinks && r.freeboard >= state.env.minFreeboard) break;
      raw.wallHeight = +(raw.wallHeight + 0.25).toFixed(2);
    }
    Object.assign(state.boat, raw);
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
    const t = state.tank, p = printer();
    const big = Math.max(p.bedX, p.bedY), small = Math.min(p.bedX, p.bedY);
    t.innerLength = Math.floor(big - 2 * t.wallThickness - 7);
    t.innerWidth = Math.floor(small - 2 * t.wallThickness - 7);
    t.innerDepth = Math.min(t.innerDepth, p.bedZ - t.floorThickness);
    syncForm(); saveState(); tankViewer._framed = false; scheduleTank(0);
  });

  // downloads
  const stl = (mesh, name) => toBinarySTL(placeOnBed(mesh), name);
  const ensureTank = async () => { if (tankDirty || !insertModel || workerBusy) await requestTank(); };
  $('#dl-boat').addEventListener('click', () => download(stl(boatModel.mesh, 'boat'), 'soap-boat.stl'));
  $('#dl-boat2').addEventListener('click', () => download(stl(boatModel.mesh, 'boat'), 'soap-boat.stl'));
  $('#dl-tank').addEventListener('click', async () => { await ensureTank(); download(stl(tankModel.mesh, 'tank'), 'soap-boat-tank.stl'); });
  $('#dl-insert').addEventListener('click', async () => { await ensureTank(); download(stl(insertModel.mesh, 'ocean-insert'), 'soap-boat-ocean-insert.stl'); });
  $('#dl-all').addEventListener('click', async () => {
    await ensureTank();
    const zip = makeZip([
      { name: 'soap-boat.stl', data: stl(boatModel.mesh, 'boat') },
      { name: 'soap-boat-tank.stl', data: stl(tankModel.mesh, 'tank') },
      { name: 'soap-boat-ocean-insert.stl', data: stl(insertModel.mesh, 'ocean-insert') },
      { name: 'settings.json', data: new TextEncoder().encode(JSON.stringify({ printer: state.printer, boat: boatP(), env: state.env, tank: state.tank }, null, 2)) },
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
