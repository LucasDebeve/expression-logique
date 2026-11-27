'use strict';

/* =========================================================
   Définition des composants
   Coordonnées locales : le corps d'une porte occupe y = 0..40
   ========================================================= */

const AND_PATH = 'M0,0 H28 A20,20 0 0 1 28,40 H0 Z';
const OR_PATH = 'M0,0 C18,0 38,6 50,20 C38,34 18,40 0,40 C9,28 9,12 0,0 Z';
const TWO_INPUTS = [{ x: -14, y: 10 }, { x: -14, y: 30 }];

const TYPES = {
  INPUT: {
    name: 'Entrée',
    inputs: [],
    output: { x: 50, y: 18 },
    box: { x: -4, y: -4, w: 44, h: 44 },
  },
  OUTPUT: {
    name: 'Sortie',
    inputs: [{ x: -14, y: 18 }],
    output: null,
    box: { x: -4, y: -4, w: 44, h: 44 },
  },
  AND: {
    name: 'ET', inputs: TWO_INPUTS, output: { x: 62, y: 20 },
    pinStop: 0, bodyEnd: 48, shape: `<path class="body" d="${AND_PATH}"/>`,
    fn: (a, b) => a && b,
  },
  OR: {
    name: 'OU', inputs: TWO_INPUTS, output: { x: 62, y: 20 },
    pinStop: 8, bodyEnd: 50, shape: `<path class="body" d="${OR_PATH}"/>`,
    fn: (a, b) => a || b,
  },
  NOT: {
    name: 'NON', inputs: [{ x: -14, y: 20 }], output: { x: 56, y: 20 },
    pinStop: 0, bodyEnd: 44,
    shape: '<path class="body" d="M0,2 L36,20 L0,38 Z"/><circle class="body" cx="40" cy="20" r="4"/>',
    fn: (a) => !a,
  },
  NAND: {
    name: 'NON-ET', inputs: TWO_INPUTS, output: { x: 68, y: 20 },
    pinStop: 0, bodyEnd: 56,
    shape: `<path class="body" d="${AND_PATH}"/><circle class="body" cx="52" cy="20" r="4"/>`,
    fn: (a, b) => !(a && b),
  },
  NOR: {
    name: 'NON-OU', inputs: TWO_INPUTS, output: { x: 70, y: 20 },
    pinStop: 8, bodyEnd: 58,
    shape: `<path class="body" d="${OR_PATH}"/><circle class="body" cx="54" cy="20" r="4"/>`,
    fn: (a, b) => !(a || b),
  },
  XOR: {
    name: 'OU-X', inputs: TWO_INPUTS, output: { x: 62, y: 20 },
    pinStop: -1, bodyEnd: 50,
    shape: `<path class="body nofill" d="M-6,0 C3,12 3,28 -6,40"/><path class="body" d="${OR_PATH}"/>`,
    fn: (a, b) => a !== b,
  },
};

const PALETTE = ['INPUT', 'OUTPUT', '|', 'AND', 'OR', 'NOT', 'NAND', 'NOR', 'XOR'];
const GRID = 10;
const STORAGE_KEY = 'portes-logiques:v1';

/* =========================================================
   État
   ========================================================= */

let state = { comps: [], wires: [], nextId: 1 };
let view = { x: 0, y: 0, k: 1 };
let selection = null;          // { kind: 'comp' | 'wire', id }
let values = {};               // id composant -> booléen (valeur de sa sortie)
let drag = null;
let tempWire = null;
let ghost = null;              // aperçu d'un composant glissé depuis la barre d'outils
const history = [];

const $ = (id) => document.getElementById(id);
const svg = $('board');
const world = $('world');

/* =========================================================
   Utilitaires
   ========================================================= */

const snap = (v) => Math.round(v / GRID) * GRID;
const findComp = (id) => state.comps.find((c) => c.id === id);
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (ch) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
));

function toWorld(clientX, clientY) {
  const r = svg.getBoundingClientRect();
  return { x: (clientX - r.left - view.x) / view.k, y: (clientY - r.top - view.y) / view.k };
}

function portPos(compId, kind, index) {
  const c = findComp(compId);
  const t = TYPES[c.type];
  const p = kind === 'out' ? t.output : t.inputs[index];
  return { x: c.x + p.x, y: c.y + p.y };
}

function curve(a, b) {
  const dx = Math.max(30, Math.abs(b.x - a.x) / 2);
  return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
}

function nextLabel(type) {
  const used = new Set(state.comps.filter((c) => c.type === type).map((c) => c.label));
  if (type === 'INPUT') {
    for (const l of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') if (!used.has(l)) return l;
    let i = 1; while (used.has('E' + i)) i++; return 'E' + i;
  }
  let i = 1; while (used.has('S' + i)) i++; return 'S' + i;
}

/* =========================================================
   Historique et sauvegarde
   ========================================================= */

const snapshot = () => JSON.stringify(state);

function commit(before) {
  if (before === snapshot()) return;
  history.push(before);
  if (history.length > 100) history.shift();
  save();
}

function undo() {
  if (!history.length) return;
  state = JSON.parse(history.pop());
  selection = null;
  save();
  render();
}

function save() {
  try { localStorage.setItem(STORAGE_KEY, snapshot()); } catch (_) { /* stockage indisponible */ }
}

function isValidState(s) {
  return s && Array.isArray(s.comps) && Array.isArray(s.wires) &&
    s.comps.every((c) => TYPES[c.type] && Number.isFinite(c.x) && Number.isFinite(c.y));
}

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (isValidState(s)) state = s;
  } catch (_) { /* rien à charger */ }
}

/* =========================================================
   Simulation
   ========================================================= */

function simulate() {
  const source = {};
  for (const w of state.wires) source[w.to.c + ':' + w.to.i] = w.from.c;

  values = {};
  for (const c of state.comps) values[c.id] = c.type === 'INPUT' ? !!c.value : false;

  // Propagation jusqu'à stabilité (limite pour les boucles qui oscillent)
  for (let iter = 0; iter < 100; iter++) {
    let changed = false;
    for (const c of state.comps) {
      if (c.type === 'INPUT') continue;
      const t = TYPES[c.type];
      const ins = t.inputs.map((_, i) => {
        const s = source[c.id + ':' + i];
        return s !== undefined ? !!values[s] : false;
      });
      const v = c.type === 'OUTPUT' ? ins[0] : t.fn(...ins);
      if (values[c.id] !== v) { values[c.id] = v; changed = true; }
    }
    if (!changed) break;
  }
}

/* =========================================================
   Rendu
   ========================================================= */

function portMarkup(kind, index, p, on) {
  return `<circle class="port-hit" data-port="${kind}:${index}" cx="${p.x}" cy="${p.y}" r="10"/>` +
         `<circle class="port${on ? ' on' : ''}" cx="${p.x}" cy="${p.y}" r="4"/>`;
}

function compMarkup(c) {
  const t = TYPES[c.type];
  const on = values[c.id];
  const inputOn = (i) => {
    const w = state.wires.find((w) => w.to.c === c.id && w.to.i === i);
    return w ? !!values[w.from.c] : false;
  };
  let s = '';

  if (c.type === 'INPUT') {
    s += `<rect class="grab" x="-4" y="-24" width="48" height="64"/>`;
    s += `<line class="pin${on ? ' on' : ''}" x1="36" y1="18" x2="50" y2="18"/>`;
    s += `<g class="toggle-zone" data-toggle="1">` +
         `<rect class="body toggle${on ? ' on' : ''}" x="0" y="0" width="36" height="36" rx="8"/>` +
         `<text class="val" x="18" y="24">${on ? 1 : 0}</text></g>`;
    s += `<text class="lbl" data-rename="1" x="18" y="-9">${escapeHtml(c.label)}</text>`;
  } else if (c.type === 'OUTPUT') {
    const v = inputOn(0);
    s += `<rect class="grab" x="-4" y="-24" width="44" height="64"/>`;
    s += `<line class="pin${v ? ' on' : ''}" x1="-14" y1="18" x2="2" y2="18"/>`;
    s += `<circle class="body lamp${on ? ' on' : ''}" cx="18" cy="18" r="16"/>`;
    s += `<text class="val" x="18" y="24">${on ? 1 : 0}</text>`;
    s += `<text class="lbl" data-rename="1" x="18" y="-9">${escapeHtml(c.label)}</text>`;
  } else {
    s += `<rect class="grab" x="-8" y="-4" width="${t.output.x + 4}" height="66"/>`;
    t.inputs.forEach((p, i) => {
      s += `<line class="pin${inputOn(i) ? ' on' : ''}" x1="${p.x}" y1="${p.y}" x2="${t.pinStop}" y2="${p.y}"/>`;
    });
    s += `<line class="pin${on ? ' on' : ''}" x1="${t.bodyEnd}" y1="20" x2="${t.output.x}" y2="20"/>`;
    s += t.shape;
    s += `<text class="name" x="${t.bodyEnd / 2}" y="56">${t.name}</text>`;
  }

  t.inputs.forEach((p, i) => { s += portMarkup('in', i, p, inputOn(i)); });
  if (t.output) s += portMarkup('out', 0, t.output, on);

  const sel = selection && selection.kind === 'comp' && selection.id === c.id;
  let halo = '';
  if (sel) {
    const b = c.type === 'INPUT' || c.type === 'OUTPUT'
      ? { x: -20, y: -28, w: 76, h: 72 }
      : { x: -20, y: -8, w: t.output.x + 28, h: 72 };
    halo = `<rect class="halo" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="8"/>`;
  }

  return `<g class="comp" data-id="${c.id}" transform="translate(${c.x},${c.y})">${halo}${s}</g>`;
}

function render() {
  simulate();

  world.setAttribute('transform', `translate(${view.x},${view.y}) scale(${view.k})`);
  $('grid').setAttribute('patternTransform', `translate(${view.x},${view.y}) scale(${view.k})`);
  $('zoom-reset').textContent = Math.round(view.k * 100) + ' %';

  let html = '';
  for (const w of state.wires) {
    const d = curve(portPos(w.from.c, 'out', 0), portPos(w.to.c, 'in', w.to.i));
    const sel = selection && selection.kind === 'wire' && selection.id === w.id;
    html += `<g class="wire${values[w.from.c] ? ' on' : ''}${sel ? ' sel' : ''}" data-wire="${w.id}">` +
            `<path class="hit" d="${d}"/><path class="line" d="${d}"/></g>`;
  }
  for (const c of state.comps) html += compMarkup(c);
  if (ghost) html += `<g class="ghost">${compMarkup(ghost)}</g>`;
  if (tempWire) {
    html += `<g class="wire temp" style="pointer-events:none"><path class="line" d="${curve(tempWire.a, tempWire.b)}"/></g>`;
  }
  world.innerHTML = html;

  $('empty').hidden = state.comps.length > 0;
  $('btn-delete').disabled = !selection;
  $('btn-undo').disabled = history.length === 0;
}

/* =========================================================
   Actions
   ========================================================= */

// Cherche, en spirale autour du centre, un emplacement qui ne chevauche aucun composant
function freeSpot(cx, cy) {
  const W = 110, H = 90;
  const free = (x, y) => state.comps.every((c) => Math.abs(c.x - x) >= W || Math.abs(c.y - y) >= H);
  for (let ring = 0; ring < 8; ring++) {
    for (let i = -ring; i <= ring; i++) {
      for (let j = -ring; j <= ring; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
        const x = cx + i * W, y = cy + j * H;
        if (free(x, y)) return { x, y };
      }
    }
  }
  return { x: cx, y: cy };
}

// Sans position : placé au centre de la vue, sur une place libre
function addComponent(type, at) {
  const before = snapshot();
  let spot = at;
  if (!spot) {
    const r = svg.getBoundingClientRect();
    const center = toWorld(r.left + r.width / 2, r.top + r.height / 2);
    spot = freeSpot(center.x - 30, center.y - 20);
  }
  const c = { id: state.nextId++, type, x: snap(spot.x), y: snap(spot.y) };
  if (type === 'INPUT') { c.label = nextLabel('INPUT'); c.value = false; }
  if (type === 'OUTPUT') c.label = nextLabel('OUTPUT');
  state.comps.push(c);
  selection = { kind: 'comp', id: c.id };
  commit(before);
  render();
}

function deleteSelection() {
  if (!selection) return;
  const before = snapshot();
  if (selection.kind === 'comp') {
    state.comps = state.comps.filter((c) => c.id !== selection.id);
    state.wires = state.wires.filter((w) => w.from.c !== selection.id && w.to.c !== selection.id);
  } else {
    state.wires = state.wires.filter((w) => w.id !== selection.id);
  }
  selection = null;
  commit(before);
  render();
}

function connect(outComp, inComp, inIndex) {
  if (outComp === inComp) return;
  state.wires = state.wires.filter((w) => !(w.to.c === inComp && w.to.i === inIndex));
  state.wires.push({ id: state.nextId++, from: { c: outComp }, to: { c: inComp, i: inIndex } });
}

function rename(c) {
  const name = prompt('Nouveau nom :', c.label);
  if (name === null) return;
  const clean = name.trim().slice(0, 12);
  if (!clean) return;
  const before = snapshot();
  c.label = clean;
  commit(before);
  render();
}

function zoomAt(factor, clientX, clientY) {
  const r = svg.getBoundingClientRect();
  const sx = clientX - r.left, sy = clientY - r.top;
  const k = Math.min(3, Math.max(0.3, view.k * factor));
  view.x = sx - ((sx - view.x) / view.k) * k;
  view.y = sy - ((sy - view.y) / view.k) * k;
  view.k = k;
  render();
}

function zoomCenter(factor) {
  const r = svg.getBoundingClientRect();
  zoomAt(factor, r.left + r.width / 2, r.top + r.height / 2);
}

/* =========================================================
   Interactions sur le plan de travail
   ========================================================= */

function parsePort(el) {
  const g = el.closest('[data-id]');
  const [kind, i] = el.dataset.port.split(':');
  return { c: Number(g.dataset.id), kind, i: Number(i) };
}

svg.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  const target = e.target;
  const w0 = toWorld(e.clientX, e.clientY);
  const before = snapshot();
  const portEl = target.closest('[data-port]');
  const wireEl = target.closest('[data-wire]');
  const compEl = target.closest('[data-id]');

  if (portEl) {
    let p = parsePort(portEl);
    if (p.kind === 'in') {
      // Reprendre un fil déjà branché sur cette entrée
      const existing = state.wires.find((w) => w.to.c === p.c && w.to.i === p.i);
      if (existing) {
        state.wires = state.wires.filter((w) => w !== existing);
        p = { c: existing.from.c, kind: 'out', i: 0 };
      }
    }
    const anchor = portPos(p.c, p.kind, p.i);
    drag = { mode: 'wire', from: p, before };
    tempWire = p.kind === 'out' ? { a: anchor, b: w0 } : { a: w0, b: anchor };
  } else if (wireEl) {
    selection = { kind: 'wire', id: Number(wireEl.dataset.wire) };
    drag = null;
  } else if (compEl) {
    const c = findComp(Number(compEl.dataset.id));
    selection = { kind: 'comp', id: c.id };
    // Mettre le composant au premier plan
    state.comps = state.comps.filter((x) => x !== c).concat(c);
    drag = {
      mode: 'move', comp: c, before, moved: false,
      dx: w0.x - c.x, dy: w0.y - c.y,
      sx: e.clientX, sy: e.clientY,
      toggle: !!target.closest('[data-toggle]'),
    };
  } else {
    selection = null;
    drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
    svg.classList.add('panning');
  }

  if (drag) svg.setPointerCapture(e.pointerId);
  render();
});

svg.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const w = toWorld(e.clientX, e.clientY);

  if (drag.mode === 'move') {
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
    drag.moved = true;
    drag.comp.x = snap(w.x - drag.dx);
    drag.comp.y = snap(w.y - drag.dy);
  } else if (drag.mode === 'wire') {
    if (drag.from.kind === 'out') tempWire.b = w; else tempWire.a = w;
  } else if (drag.mode === 'pan') {
    view.x = drag.vx + e.clientX - drag.sx;
    view.y = drag.vy + e.clientY - drag.sy;
  }
  render();
});

function endDrag(e) {
  if (!drag) return;
  const d = drag;
  drag = null;
  svg.classList.remove('panning');

  if (d.mode === 'move') {
    if (!d.moved && d.toggle && d.comp.type === 'INPUT') d.comp.value = !d.comp.value;
    commit(d.before);
  } else if (d.mode === 'wire') {
    tempWire = null;
    const el = e.type === 'pointerup' && document.elementFromPoint(e.clientX, e.clientY);
    const portEl = el && el.closest && el.closest('[data-port]');
    if (portEl) {
      const p = parsePort(portEl);
      if (d.from.kind === 'out' && p.kind === 'in') connect(d.from.c, p.c, p.i);
      else if (d.from.kind === 'in' && p.kind === 'out') connect(p.c, d.from.c, d.from.i);
    }
    commit(d.before);
  }
  render();
}

svg.addEventListener('pointerup', endDrag);
svg.addEventListener('pointercancel', endDrag);

svg.addEventListener('dblclick', (e) => {
  const lbl = e.target.closest('[data-rename]');
  if (!lbl) return;
  const c = findComp(Number(lbl.closest('[data-id]').dataset.id));
  if (c) rename(c);
});

svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
}, { passive: false });

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea')) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); }
  else if (e.key === 'Escape') { selection = null; render(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
});

/* =========================================================
   Barre d'outils
   ========================================================= */

function paletteIcon(type) {
  const t = TYPES[type];
  if (type === 'INPUT') {
    return `<svg viewBox="-4 -4 62 44"><line class="pin" x1="36" y1="18" x2="52" y2="18"/>` +
           `<rect class="body" x="0" y="0" width="36" height="36" rx="8"/>` +
           `<text class="val" x="18" y="25" text-anchor="middle">1</text></svg>`;
  }
  if (type === 'OUTPUT') {
    return `<svg viewBox="-18 -4 62 44"><line class="pin" x1="-16" y1="18" x2="2" y2="18"/>` +
           `<circle class="body" cx="18" cy="18" r="16"/></svg>`;
  }
  let pins = '';
  t.inputs.forEach((p) => { pins += `<line class="pin" x1="${p.x}" y1="${p.y}" x2="${t.pinStop}" y2="${p.y}"/>`; });
  pins += `<line class="pin" x1="${t.bodyEnd}" y1="20" x2="${t.output.x}" y2="20"/>`;
  return `<svg viewBox="-16 -4 ${t.output.x + 20} 48">${pins}${t.shape}</svg>`;
}

/* Glisser-déposer depuis la barre d'outils */

let paletteDragged = false;

// Point du composant qui suit le curseur (son centre visuel)
function grabOffset(type) {
  if (type === 'INPUT' || type === 'OUTPUT') return { x: 18, y: 18 };
  return { x: TYPES[type].bodyEnd / 2, y: 20 };
}

function overBoard(clientX, clientY) {
  const r = svg.getBoundingClientRect();
  return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
}

let paletteDrag = null;         // nettoyage du glisser-déposer en cours

function startPaletteDrag(e, button, type) {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  if (paletteDrag) paletteDrag(null);
  // Évite la sélection de texte et le glisser natif du navigateur
  if (e.pointerType === 'mouse') e.preventDefault();

  const pointerId = e.pointerId;
  const sx = e.clientX, sy = e.clientY;
  const off = grabOffset(type);
  let started = false;
  paletteDragged = false;

  const place = (ev) => {
    const w = toWorld(ev.clientX, ev.clientY);
    return { x: snap(w.x - off.x), y: snap(w.y - off.y) };
  };

  const move = (ev) => {
    if (ev.pointerId !== pointerId) return;
    if (!started && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
    started = paletteDragged = true;
    document.body.classList.add('dragging');
    ghost = overBoard(ev.clientX, ev.clientY) ? { type, ...place(ev) } : null;
    if (ghost && (type === 'INPUT' || type === 'OUTPUT')) ghost.label = nextLabel(type);
    render();
  };

  const end = (ev) => {
    if (ev && ev.pointerId !== pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('blur', cancel);
    paletteDrag = null;
    document.body.classList.remove('dragging');
    ghost = null;
    if (started && ev && ev.type === 'pointerup' && overBoard(ev.clientX, ev.clientY)) {
      addComponent(type, place(ev));
    } else {
      render();
    }
  };
  const cancel = () => end(null);

  // Écoute sur toute la fenêtre : le relâchement est capté même si
  // le navigateur ne transmet plus les événements au bouton.
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('blur', cancel);
  paletteDrag = end;
}

function buildPalette() {
  const nav = $('palette');
  for (const type of PALETTE) {
    if (type === '|') {
      const s = document.createElement('span');
      s.className = 'sep';
      nav.appendChild(s);
      continue;
    }
    const b = document.createElement('button');
    b.className = 'tool';
    b.title = 'Ajouter : ' + TYPES[type].name;
    b.innerHTML = paletteIcon(type) + `<span>${TYPES[type].name}</span>`;
    b.addEventListener('click', () => {
      if (paletteDragged) { paletteDragged = false; return; }
      addComponent(type);
    });
    b.addEventListener('pointerdown', (e) => startPaletteDrag(e, b, type));
    b.addEventListener('dragstart', (e) => e.preventDefault());
    nav.appendChild(b);
  }
}

$('btn-delete').addEventListener('click', deleteSelection);
$('btn-undo').addEventListener('click', undo);

$('btn-clear').addEventListener('click', () => {
  if (!state.comps.length) return;
  if (!confirm('Effacer tout le schéma ?')) return;
  const before = snapshot();
  state = { comps: [], wires: [], nextId: 1 };
  selection = null;
  commit(before);
  render();
});

$('btn-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'schema-logique.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$('btn-import').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const s = JSON.parse(await file.text());
    if (!isValidState(s)) throw new Error('format');
    const before = snapshot();
    const ids = new Set(s.comps.map((c) => c.id));
    s.wires = s.wires.filter((w) => ids.has(w.from.c) && ids.has(w.to.c));
    s.nextId = Math.max(s.nextId || 1, ...s.comps.map((c) => c.id + 1), ...s.wires.map((w) => w.id + 1));
    state = s;
    selection = null;
    commit(before);
    render();
  } catch (_) {
    alert('Ce fichier ne contient pas un schéma valide.');
  }
});

$('zoom-in').addEventListener('click', () => zoomCenter(1.2));
$('zoom-out').addEventListener('click', () => zoomCenter(1 / 1.2));
$('zoom-reset').addEventListener('click', () => { view = { x: 0, y: 0, k: 1 }; render(); });

/* =========================================================
   Démarrage
   ========================================================= */

buildPalette();
load();
render();
