// Operations > Workflow > Canvas (docs/superpowers/specs/2026-12-10-workflow-canvas-design.md, section 5.1).
// An n8n-style map of the workflow steps: one node per step with its light (always a word as well as a colour),
// animated lines whose moving dots follow last week's volume, hover cards, a click-through sheet, drag, pan, zoom
// and one shared team layout (GET/PUT /api/staff/workflow/layout). The steps come from staff-workflow.js through the
// gh:workflow-steps event, so the canvas and the table always show the same numbers. Built with DOM calls only.
// Stage 2 (staff-automations.js) adds automation nodes through canvasSetExtras, canvasPorts and canvasOnSheet.
// The layout is read when the Workflow tab opens, not before (QA 23 Dec 2026).
import { api, byId } from '/portal-shared.js';
import { openSheet, closeSheet } from '/dash-detail.js';
import { whenStaffReady, whenViewOpens, el, chip, say, when } from '/staff-crm-kit.js';
import {
  CANVAS_NODE, CANVAS_LANES, CANVAS_MAIN_LANE, CANVAS_EDGES, canvasDefaults, canvasMerge, canvasDots, canvasPath, canvasFit, canvasClamp,
  canvasExtraSpots, canvasExtraPath, canvasCut, canvasAge as age,
} from '/staff-canvas-model.js';

const NS = 'http://www.w3.org/2000/svg';
const { w: W, h: H } = CANVAS_NODE;
const LIGHTS = { green: ['Moving', 'good'], amber: ['Slow', 'warn'], red: ['Stuck', 'bad'], grey: ['Not measured', 'muted'] };
const VIEW_KEY = 'gh-wf-view';
const STEP = 16;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const canHover = matchMedia('(hover: hover)'); // a finger taps a card to open it, so the hover card would only be in the way
// 24 x 24 stroke icons, one per step and one per thing an automation does.
const ICONS = {
  enquiries: 'M4 5h16v11H8l-4 3V5z M8 9h8 M8 12h5',
  'fit-checks': 'M9 4h6v3H9z M7 5H5v15h14V5h-2 M9 13l2 2 4-4',
  'intro-calls': 'M3 7h12v10H3z M15 11l6-3v8l-6-3',
  'sign-ups': 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6 M18 8v6 M15 11h6',
  'cv-uploads': 'M6 3h8l4 4v14H6z M14 3v4h4 M12 17v-6 M9.5 13.5 12 11l2.5 2.5',
  'paid-services': 'M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z',
  'job-search': 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M20 20l-4-4',
  'cv-tailoring': 'M5 21V3h9l4 4v5 M14 3v4h4 M8 11h6 M8 15h3 M14 21l6-6-2-2-6 6v2z',
  matches: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M12 12h.01',
  applications: 'M21 3L3 10.5l7 2.5 2.5 7z M21 3L10 13',
  replies: 'M10 8V4L3 11l7 7v-4c5 0 8 1.5 11 5-1-5.5-4-10-11-11z',
  interviews: 'M4 6h16v14H4z M4 10h16 M8 3v4 M16 3v4 M9 15l2 2 4-4',
  support: 'M4 5h16v11H9l-5 4z M10 9a2 2 0 1 1 2.8 1.8c-.5.3-.8.7-.8 1.2 M12 14h.01',
  mail: 'M3 6h18v12H3z M3 7l9 6 9-6',
  knowledge: 'M4 19a2 2 0 0 1 2-2h13V3H6a2 2 0 0 0-2 2z M4 19a2 2 0 0 0 2 2h13v-4 M8 7h7',
  extra: 'M13 3L5 14h6l-1 7 8-11h-6z',
  task: 'M5 4h14v16H5z M9 12l2 2 4-4',
  webhook: 'M10 8H7a4 4 0 0 0 0 8h3 M14 8h3a4 4 0 0 1 0 8h-3 M9 12h6',
};

const cv = {
  me: null, steps: [], byId: {}, at: null, customer: '', loaded: false,
  saved: {}, version: 0, positions: canvasDefaults(), dirty: false,
  view: { s: 1, tx: 0, ty: 0 }, fitted: false, arrange: false, ports: false,
  extras: { nodes: [], edges: [] }, sheetFns: [], gesture: null, pointers: new Map(), pending: false, painted: false,
};

// ---------- Stage 2 hooks ----------
export function canvasCan() { return { save: Boolean(cv.me?.can.has('workflow')) }; }
// nodes: [{ id: 'rule:<id>', label, action, icon, tone, word, detail, facts: [[name, value]], anchor: '<step id>' }],
// edges: [{ from, to, dashed, active }]
export function canvasSetExtras(nodes = [], edges = []) {
  cv.extras = { nodes, edges };
  placeExtras();
  render();
}
export function canvasPorts(on) { cv.ports = Boolean(on); render(); }
export function canvasOnSheet(fn) { cv.sheetFns.push(fn); }

// ---------- Helpers ----------
function svg(tag, attrs = {}, ...kids) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) if (value != null && value !== false) node.setAttribute(key, String(value));
  node.append(...kids.flat().filter((kid) => kid != null && kid !== false));
  return node;
}

const stage = () => byId('wf-stage');
const world = () => byId('wf-world');
const lightOf = (step) => (step?.team ? ['Team-wide', 'muted'] : LIGHTS[step?.light] || LIGHTS.grey);
// Screens a step opens that are a section inside a tab, so they have no tab of their own to take a name from.
const SCREENS = { '#workflow-library': 'Knowledge library', '#leads': 'Leads', '#funnel': 'Calls and follow-ups' };
const screenName = (hash) => document.querySelector(`.s-tabs a[href="${hash}"] .s-tab-name, nav a[href="${hash}"] .s-tab-name`)?.textContent?.trim()
  || SCREENS[hash] || 'screen';

const isExtra = (id) => id.startsWith('rule:');
// Automation cards keep the place they have on the map, then the one the team saved; a new one goes to free ground
// (canvasExtraSpots). The card of a deleted automation leaves its place.
function placeExtras(saved = cv.saved) {
  const places = Object.entries(cv.positions);
  const steps = Object.fromEntries(places.filter(([id]) => !isExtra(id)));
  const now = Object.fromEntries(places.filter(([id]) => isExtra(id)));
  cv.positions = { ...steps, ...canvasExtraSpots(steps, cv.extras.nodes, { ...saved, ...now }) };
}

function applyView() {
  const { s, tx, ty } = cv.view;
  world()?.setAttribute('transform', `translate(${tx} ${ty}) scale(${s})`);
  const box = stage();
  if (!box) return;
  box.style.setProperty('--wf-s', String(s));
  box.style.setProperty('--wf-x', tx + 'px');
  box.style.setProperty('--wf-y', ty + 'px');
}

function fit() {
  const box = stage()?.getBoundingClientRect();
  if (!box || !box.width || !box.height) return false;
  const shown = Object.fromEntries(Object.entries(cv.positions).filter(([id]) => cv.byId[id] || isExtra(id)));
  const tools = toolsHeight();
  const { scale, tx, ty } = canvasFit(shown, box.width, box.height - tools, 24);
  cv.view = { s: scale, tx, ty: ty + tools };
  applyView();
  cv.fitted = true;
  return true;
}

// The first look at the map. On a phone the whole map is too small to read, so it starts at the first step, large enough
// to read, and the rest is a swipe away. Fit shows all of it.
function firstLook() {
  const box = stage()?.getBoundingClientRect();
  if (!box?.width || box.width >= 600) return fit();
  cv.view = { s: 0.8, tx: 12 - 16 * 0.8, ty: toolsHeight() + 8 - 24 * 0.8 };
  applyView();
  cv.fitted = true;
  return true;
}
const toolsHeight = () => Math.ceil(byId('workflow-canvas').querySelector('.wf-tools').getBoundingClientRect().height) + 12;

function zoomAt(clientX, clientY, next) {
  const box = stage().getBoundingClientRect();
  const s = canvasClamp(next);
  const px = clientX - box.left; const py = clientY - box.top;
  const wx = (px - cv.view.tx) / cv.view.s; const wy = (py - cv.view.ty) / cv.view.s;
  cv.view = { s, tx: px - wx * s, ty: py - wy * s };
  applyView();
}
const zoomCentre = (factor) => {
  const box = stage().getBoundingClientRect();
  zoomAt(box.left + box.width / 2, box.top + box.height / 2, cv.view.s * factor);
};

// Reset and Save stand in the bar only while the map is being arranged or has a change to save.
function paintTools() {
  const shown = canvasCan().save && (cv.arrange || cv.dirty);
  byId('wf-reset-layout').hidden = byId('wf-save-layout').hidden = !shown;
  byId('wf-save-layout').disabled = !cv.dirty;
}
function markDirty() {
  cv.dirty = true;
  paintTools();
  say(byId('wf-canvas-note'), canvasCan().save ? 'Layout changed. Save it to share it with the team.' : 'Layout changed on this screen only.');
}

// ---------- Drawing ----------
function lane([id, label, steps], index) {
  const y = 60 + index * 150;
  const width = (steps.length - 1) * 250 + W + 48;
  const main = id === CANVAS_MAIN_LANE;
  return svg('g', { class: 'wf-lane' + (main ? ' is-main' : ''), 'aria-hidden': 'true' },
    svg('rect', { x: 16, y: y - 36, width, height: H + 58, rx: 18 }),
    svg('text', { x: 32, y: y - 14 }, main ? label + ' · main aim' : label));
}

function edgeTip(edge) {
  const from = cv.byId[edge.from]; const to = cv.byId[edge.to];
  if (!from || !to) return '';
  if (edge.dashed) return `${from.name} supports ${to.name}`;
  return `${from.name} → ${to.name}: ${to.week ?? 0} in the last 7 days`;
}

function edgeNode(edge, index) {
  const a = cv.positions[edge.from]; const b = cv.positions[edge.to];
  if (!a || !b) return null;
  const to = cv.byId[edge.to];
  const extra = isExtra(edge.from) || isExtra(edge.to);
  const stuck = !extra && to?.light === 'red';
  const d = extra ? canvasExtraPath(a, b) : canvasPath(a, b);
  const pathId = 'wf-e-' + index;
  const week = extra ? (edge.active ? 1 : 0) : (edge.dashed ? 0 : Number(to?.week || 0));
  const dots = reduceMotion.matches ? 0 : canvasDots(week);
  const length = extra ? Math.abs(b.x - a.x) + Math.abs(b.y - a.y) + 60 : Math.hypot(b.x - a.x - W, b.y - a.y) + 60;
  const dur = Math.min(6, Math.max(2, length / 90));
  return svg('g', { class: 'wf-edge' + (edge.dashed ? ' is-dashed' : '') + (stuck ? ' is-stuck' : '') + (extra ? ' is-extra' : ''),
    'data-from': edge.from, 'data-to': edge.to, 'data-tip-text': extra ? null : edgeTip(edge) },
  svg('path', { class: 'wf-edge-line', id: pathId, d, 'marker-end': stuck ? 'url(#wf-arrow-bad)' : extra ? 'url(#wf-arrow-extra)' : 'url(#wf-arrow)' }),
  svg('path', { class: 'wf-edge-hit', d }),
  Array.from({ length: dots }, (_, k) => svg('circle', { class: 'wf-dot', r: 3.2 },
    svg('animateMotion', { dur: dur.toFixed(2) + 's', repeatCount: 'indefinite', begin: (-(k / dots) * dur).toFixed(2) + 's' },
      svg('mpath', { href: '#' + pathId })))));
}

function nodeBody({ id, name, tone, word, detail, icon }) {
  const live = cv.ports && !isExtra(id);
  return svg('g', { class: 'wf-node-body' },
    svg('rect', { class: 'wf-card', width: W, height: H, rx: 12 }),
    svg('rect', { class: 'wf-icon-tile', x: 10, y: 16, width: 32, height: 32, rx: 9 }),
    svg('path', { class: 'wf-icon', d: ICONS[icon] || ICONS.extra, transform: 'translate(17 23) scale(0.75)' }),
    svg('text', { class: 'wf-name', x: 52, y: 28 }, name),
    svg('text', { class: 'wf-line', x: 52, y: 47 }, svg('tspan', { class: 'wf-word' }, word), detail ? svg('tspan', { class: 'wf-detail' }, ' · ' + detail) : null),
    // Lines between steps go in at the left and out at the right. An automation is the end of its line, so it has no ports.
    isExtra(id) ? null : svg('circle', { class: 'wf-port is-in', cx: 0, cy: H / 2, r: 5 }),
    isExtra(id) ? null : svg('circle', { class: 'wf-port is-out' + (live ? ' is-live' : ''), cx: W, cy: H / 2, r: 5,
      tabindex: live ? '0' : null, role: live ? 'button' : null, 'aria-label': live ? 'Add an automation after ' + name : null }),
    // The port is a few pixels wide at fit zoom: an invisible ring around it is what the pointer grabs.
    live ? svg('circle', { class: 'wf-port is-out is-live is-hit', cx: W, cy: H / 2, r: 16, 'aria-hidden': 'true' }) : null);
}

// A text wider than its card is first set smaller, then cut with "…". The hover card, the sheet and the label for screen
// readers have all of it. Zero while the map is hidden, so opening the map draws it again.
function shorten(text, room) {
  const width = () => text.getComputedTextLength?.() || 0;
  while (width() > room && text.textContent.length > 2) text.textContent = canvasCut(text.textContent.replace(/…$/, ''), width(), room);
}
function fitTexts(root) {
  const room = W - 62;
  for (const text of root.querySelectorAll('.wf-name')) {
    if (text.getComputedTextLength?.() > room) text.classList.add('is-long');
    shorten(text, room);
  }
  for (const text of root.querySelectorAll('.wf-detail')) shorten(text, room - (text.previousSibling?.getComputedTextLength?.() || 0));
}

// The entrance stagger is set through CSSOM (the site's CSP refuses style attributes).
const staggered = (node, index) => { node.style.setProperty('--i', String(index)); return node; };

// A customer's journey marks on a node: a "Now here" flag above the current step, a tick on steps already done.
function progressMark(progress) {
  if (progress === 'now') {
    return svg('g', { class: 'wf-now-flag', transform: `translate(${W - 78} -26)`, 'aria-hidden': 'true' },
      svg('rect', { width: 78, height: 20, rx: 10 }), svg('text', { x: 39, y: 14 }, 'Now here'));
  }
  if (progress === 'done') {
    return svg('g', { class: 'wf-done-mark', transform: `translate(${W - 12} 12)`, 'aria-hidden': 'true' },
      svg('circle', { r: 8 }), svg('path', { d: 'M-3.5 0l2.5 2.5 4.5-5' }));
  }
  return null;
}

function stepNode(step, index) {
  const [word, tone] = lightOf(step);
  const at = cv.positions[step.id];
  const detail = step.errors ? step.errors + ' failed' : step.waiting ? step.waiting + ' waiting' : step.waiting === 0 && step.light !== 'grey' ? '0 waiting' : '';
  const label = step.team ? `${step.name}: team-wide, not counted per customer`
    : `${step.name}: ${word}, ${step.waiting === null ? 'waiting not measured' : (step.waiting || 0) + ' waiting'}${step.errors ? ', ' + step.errors + ' failed' : ''}`;
  const where = { now: ', current stage', waiting: ', waiting', done: ', done', 'not-yet': ', not reached yet' }[step.progress] || '';
  return staggered(svg('g', { class: 'wf-node' + (cv.painted ? '' : ' is-new') + (step.team ? ' is-team' : '') + (step.progress ? ' is-' + step.progress : ''),
    'data-id': step.id, 'data-tone': tone, 'data-light': step.light,
    transform: `translate(${at.x} ${at.y})`, tabindex: '0', role: 'button', 'aria-label': label + where, 'aria-current': step.progress === 'now' ? 'step' : null },
  nodeBody({ id: step.id, name: step.name, tone, word, detail, icon: step.id }), progressMark(step.progress)), index);
}

function extraNode(node, index) {
  const at = cv.positions[node.id];
  if (!at) return null;
  return staggered(svg('g', { class: 'wf-node wf-extra' + (cv.painted ? '' : ' is-new'), 'data-id': node.id, 'data-tone': node.tone || 'muted',
    transform: `translate(${at.x} ${at.y})`, tabindex: '0', role: 'button', 'aria-label': `${node.action}: ${node.label}: ${node.word}` },
  nodeBody({ id: node.id, name: node.label, tone: node.tone, word: node.word, detail: node.detail || '', icon: node.icon })), index + 15);
}

function render() {
  const root = world();
  if (!root || !cv.steps.length) return;
  if (cv.gesture) { cv.pending = true; return; }
  const edges = [...CANVAS_EDGES, ...cv.extras.edges];
  const here = root.contains(document.activeElement) ? document.activeElement.closest('.wf-node')?.dataset.id : null; // who is on a card stays on it
  root.replaceChildren(
    svg('g', { class: 'wf-lanes' }, CANVAS_LANES.map(lane)),
    svg('g', { class: 'wf-edges' }, edges.map(edgeNode)),
    svg('g', { class: 'wf-nodes' }, CANVAS_LANES.flatMap(([, , ids]) => ids).map((id) => cv.byId[id]).filter(Boolean).map(stepNode),
      cv.extras.nodes.map(extraNode)));
  if (here) root.querySelector(`.wf-node[data-id="${CSS.escape(here)}"]`)?.focus({ preventScroll: true });
  cv.painted = true;
  fitTexts(root);
  if (!cv.fitted) firstLook();
  applyView();
  centreNow();
}

// In one customer's workflow the map moves to their current step once per customer, so it is in view even on a phone.
// Back on the whole team it fits the map again.
function centreNow() {
  const id = cv.stage?.now || null;
  if (id === cv.centredOn) return;
  const box = stage()?.getBoundingClientRect();
  if (!box || !box.width || !box.height) return;
  cv.centredOn = id;
  if (!id || !cv.positions[id]) { firstLook(); return; }
  const tools = toolsHeight();
  const at = cv.positions[id];
  // Already fully in view (for example the whole map fits in full screen): leave the view as it is.
  const x = at.x * cv.view.s + cv.view.tx; const y = at.y * cv.view.s + cv.view.ty;
  if (cv.view.s >= 0.5 && x >= 8 && y >= tools && x + W * cv.view.s <= box.width - 8 && y + H * cv.view.s <= box.height - 8) return;
  const s = Math.max(cv.view.s, 0.6);
  cv.view = { s, tx: box.width / 2 - (at.x + W / 2) * s, ty: tools + (box.height - tools) / 2 - (at.y + H / 2) * s };
  applyView();
}

function moveEdges(id) {
  for (const group of world().querySelectorAll(`.wf-edge[data-from="${CSS.escape(id)}"], .wf-edge[data-to="${CSS.escape(id)}"]`)) {
    const d = (group.classList.contains('is-extra') ? canvasExtraPath : canvasPath)(cv.positions[group.dataset.from], cv.positions[group.dataset.to]);
    for (const path of group.querySelectorAll('path')) path.setAttribute('d', d);
  }
}

function moveNode(id, x, y) {
  cv.positions[id] = { x: Math.round(Math.max(-5000, Math.min(5000, x))), y: Math.round(Math.max(-5000, Math.min(5000, y))) };
  world().querySelector(`.wf-node[data-id="${CSS.escape(id)}"]`)?.setAttribute('transform', `translate(${cv.positions[id].x} ${cv.positions[id].y})`);
  moveEdges(id);
}

// ---------- Hover card ----------
function showTip(target, lines, clientX, clientY) {
  const tip = byId('wf-tip');
  const box = stage().getBoundingClientRect();
  let x; let y;
  if (target) {
    const r = target.getBoundingClientRect();
    x = r.left + r.width / 2 - box.left; y = r.top - box.top;
  } else { x = clientX - box.left; y = clientY - box.top - 6; }
  tip.replaceChildren(...lines);
  tip.hidden = false;
  const below = y < 150;
  tip.classList.toggle('is-below', below);
  if (below && target) y = target.getBoundingClientRect().bottom - box.top;
  const half = tip.offsetWidth / 2 + 8; // its middle stands over x, and all of it stays on the map
  tip.style.left = Math.round(Math.max(half, Math.min(box.width - half, x))) + 'px';
  tip.style.top = Math.round(y) + 'px';
}
const hideTip = () => { const tip = byId('wf-tip'); if (tip) tip.hidden = true; };

const tipCard = (name, word, tone, rows) => [el('p', { class: 'wf-tip-head' }, el('strong', { text: name }), chip(word, tone)),
  el('dl', {}, rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])),
  el('p', { class: 'wf-tip-foot', text: 'Click for details' })];
// The hover card of a step or an automation, by the id of its card on the map.
function tipFor(id) {
  const step = cv.byId[id];
  if (!step) {
    const node = cv.extras.nodes.find((item) => item.id === id);
    return node ? tipCard(node.label, node.word, node.tone === 'off' ? 'muted' : node.tone, node.facts || []) : [];
  }
  return tipCard(step.name, ...lightOf(step), [['Last 7 days', String(step.week ?? 0)], ['Waiting', step.waiting === null ? 'Not measured' : String(step.waiting ?? 0)],
    ['Oldest wait', step.waiting ? age(step.oldestAt) : '–'], ['Failed in 24 h', String(step.errors || 0)], ['Last activity', step.lastAt ? when(step.lastAt) : '–']]);
}

// ---------- Sheet ----------
function openStep(id) {
  const step = cv.byId[id];
  if (!step) return;
  hideTip();
  const [word, tone] = lightOf(step);
  const facts = el('dl', { class: 'wf-facts' }, [['Last 7 days', String(step.week ?? 0)],
    ['Waiting', step.waiting === null ? 'Not measured' : String(step.waiting ?? 0)], ['Oldest wait', step.waiting ? age(step.oldestAt) : '–'],
    ['Failed in the last 24 hours', String(step.errors || 0)], ['Last activity', step.lastAt ? when(step.lastAt) : '–']]
    .flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })]));
  const open = el('a', { class: 'button primary', href: step.opens, text: 'Open ' + screenName(step.opens), onclick: () => closeSheet() });
  const more = cv.sheetFns.map((fn) => { try { return fn(step); } catch (error) { console.error(error); return null; } });
  openSheet({ kicker: cv.customerLabel ? 'Workflow step · ' + cv.customerLabel : 'Workflow step', title: step.name, body: [el('p', {}, chip(word, tone)), facts, el('div', { class: 'portal-actions' }, open, more)],
    closed: () => world()?.querySelector(`.wf-node[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }) });
}

function openNode(id) {
  hideTip();
  if (isExtra(id)) document.dispatchEvent(new CustomEvent('gh:canvas-open', { detail: { id } }));
  else openStep(id);
}
const port = (step) => document.dispatchEvent(new CustomEvent('gh:canvas-port', { detail: { step } }));

// ---------- Pointer and keyboard ----------
function toWorld(clientX, clientY) {
  const box = stage().getBoundingClientRect();
  return { x: (clientX - box.left - cv.view.tx) / cv.view.s, y: (clientY - box.top - cv.view.ty) / cv.view.s };
}

function pointerDown(event) {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  const svgEl = byId('wf-svg');
  cv.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  svgEl.setPointerCapture(event.pointerId);
  hideTip();
  if (cv.pointers.size === 2) {
    const [p, q] = [...cv.pointers.values()];
    cv.gesture = { kind: 'pinch', d0: Math.hypot(p.x - q.x, p.y - q.y) || 1, s0: cv.view.s };
    return;
  }
  const target = event.target instanceof Element ? event.target : null;
  const live = target?.closest('.wf-port.is-live');
  const node = target?.closest('.wf-node');
  // A finger that starts on a card moves the map, because on a phone the cards cover most of it. Only while the map is being arranged it
  // moves the card, or draws a line from its port (QA 23 Dec 2026: a swipe changed the layout). A tap opens the card in both cases.
  const holds = event.pointerType !== 'touch' || cv.arrange;
  if (live && node && holds) {
    const at = cv.positions[node.dataset.id];
    cv.gesture = { kind: 'wire', id: node.dataset.id, x0: event.clientX, y0: event.clientY, from: { x: at.x + W, y: at.y + H / 2 }, moved: false };
  } else if (node && holds) {
    node.focus({ preventScroll: true });
    cv.gesture = { kind: 'node', id: node.dataset.id, x0: event.clientX, y0: event.clientY, origin: { ...cv.positions[node.dataset.id] }, moved: false, node };
  } else {
    cv.gesture = { kind: 'pan', x0: event.clientX, y0: event.clientY, tx0: cv.view.tx, ty0: cv.view.ty, moved: false, tap: node && { id: node.dataset.id, port: Boolean(live) } };
    stage().classList.add('is-panning');
  }
}

function pointerMove(event) {
  if (!cv.pointers.has(event.pointerId)) return;
  cv.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  const g = cv.gesture;
  if (!g) return;
  if (g.kind === 'pinch' && cv.pointers.size === 2) {
    const [p, q] = [...cv.pointers.values()];
    zoomAt((p.x + q.x) / 2, (p.y + q.y) / 2, g.s0 * (Math.hypot(p.x - q.x, p.y - q.y) / g.d0));
    return;
  }
  const dx = event.clientX - g.x0; const dy = event.clientY - g.y0;
  if (!g.moved && Math.hypot(dx, dy) < 4) return;
  if (!g.moved) hideTip(); // the press put the focus on the card, which shows its hover card
  g.moved = true;
  if (g.kind === 'pan') {
    cv.view = { ...cv.view, tx: g.tx0 + dx, ty: g.ty0 + dy };
    applyView();
  } else if (g.kind === 'node') {
    g.node.classList.add('is-dragging');
    moveNode(g.id, g.origin.x + dx / cv.view.s, g.origin.y + dy / cv.view.s);
  } else if (g.kind === 'wire') {
    const to = toWorld(event.clientX, event.clientY);
    if (!g.wire) { g.wire = svg('path', { class: 'wf-wire' }); world().append(g.wire); }
    g.wire.setAttribute('d', canvasPath({ x: g.from.x - W, y: g.from.y - H / 2 }, { x: to.x, y: to.y - H / 2 }));
  }
}

function pointerUp(event) {
  cv.pointers.delete(event.pointerId);
  const g = cv.gesture;
  if (cv.pointers.size) { if (g?.kind === 'pinch') cv.gesture = null; return; }
  cv.gesture = null; // after two fingers it is gone already, and what waited is still drawn below
  stage().classList.remove('is-panning');
  if (g?.kind === 'node') {
    g.node.classList.remove('is-dragging');
    if (g.moved) { markDirty(); render(); } else if (event.type === 'pointerup') openNode(g.id);
  } else if (g?.kind === 'wire') {
    g.wire?.remove();
    if (event.type === 'pointerup') port(g.id);
  } else if (g?.tap && !g.moved && event.type === 'pointerup') {
    if (g.tap.port) port(g.tap.id); else openNode(g.tap.id);
  }
  if (cv.pending) { cv.pending = false; render(); }
}

function keyDown(event) {
  const node = event.target instanceof Element ? event.target.closest('.wf-node') : null;
  if (!node) return;
  if (event.target.classList?.contains('is-live') && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); port(node.dataset.id); return; }
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openNode(node.dataset.id); return; }
  const move = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[event.key];
  if (!move || !cv.arrange) return;
  event.preventDefault();
  const at = cv.positions[node.dataset.id];
  moveNode(node.dataset.id, at.x + move[0], at.y + move[1]);
  markDirty();
}

function hover(event) {
  if (cv.gesture || !canHover.matches) return;
  const target = event.target instanceof Element ? event.target : null;
  const node = target?.closest('.wf-node');
  if (node) { showTip(node, tipFor(node.dataset.id)); return; }
  const edge = target?.closest('.wf-edge');
  if (edge?.dataset.tipText && target.classList.contains('wf-edge-hit')) { showTip(null, [el('strong', { text: edge.dataset.tipText })], event.clientX, event.clientY); return; }
  hideTip();
}

// ---------- Layout ----------
async function loadLayout() {
  try {
    const data = await api('/api/staff/workflow/layout');
    cv.saved = data.nodes || {};
    cv.version = data.version || 0;
  } catch (error) {
    say(byId('wf-canvas-note'), error.message, true);
  }
  cv.positions = canvasMerge(canvasDefaults(), { nodes: cv.saved });
  placeExtras();
  cv.loaded = true;
  render();
}

async function saveLayout() {
  const button = byId('wf-save-layout');
  const note = byId('wf-canvas-note');
  button.disabled = true;
  try {
    const data = await api('/api/staff/workflow/layout', { method: 'PUT', data: { version: cv.version, nodes: cv.positions } });
    cv.version = data.version;
    cv.saved = data.nodes;
    cv.dirty = false;
    say(note, 'Layout saved for the whole team.');
    paintTools();
    // Save goes away with the change it saved: the keyboard goes on at Arrange.
    byId('wf-arrange').focus({ preventScroll: true });
  } catch (error) {
    button.disabled = false;
    // A teammate saved first (409): their layout is one press away, instead of a reload of the page.
    say(note, error.status === 409 ? 'Someone else saved the layout first.' : error.message, true);
    if (error.status === 409) {
      note.append(' ', el('button', { type: 'button', class: 'wf-tool', text: 'Show their layout', onclick: async () => {
        cv.dirty = false;
        cv.fitted = false;
        say(note, '');
        await loadLayout();
        paintTools();
        byId('wf-arrange').focus({ preventScroll: true });
      } }));
    }
  }
}

// Every step and every automation back to its own place, also those the team saved somewhere else.
function resetLayout() {
  cv.positions = canvasDefaults();
  placeExtras({});
  cv.fitted = false;
  render();
  markDirty();
}

// ---------- View switch ----------
// Expand: the map fills the work area of this screen. The top bar with the logo and the left menu stay in view, and the
// browser itself never goes full screen. Escape, the button or switching to the table leaves it. A title names whose
// workflow it is.
function paintFullTitle() {
  const title = byId('wf-full-title');
  if (!title) return;
  const now = cv.stage && cv.byId[cv.stage.now];
  title.textContent = cv.customerLabel ? cv.customerLabel + (now ? ' · at ' + now.name : '') : 'Whole team';
  title.hidden = !cv.full;
}

// The expanded map sits below the top bar and beside the left menu, measured each time the layout changes
// (the menu can be collapsed, the window resized, or the top bar wrap on a narrow screen).
function placeFull() {
  const box = byId('workflow-canvas');
  if (!cv.full || !box) return;
  const top = document.querySelector('.s-top')?.getBoundingClientRect();
  const side = byId('staff-side')?.getBoundingClientRect();
  const main = byId('main')?.getBoundingClientRect();
  // The menu counts only when it sits beside the work area (on a narrow screen it stacks above it or slides over it).
  const sideShown = side && main && side.width > 0 && side.right > 0 && side.right <= main.left + 1;
  box.style.setProperty('--wf-full-top', Math.max(0, Math.round(top ? top.bottom : 0)) + 'px');
  box.style.setProperty('--wf-full-left', (sideShown ? Math.round(side.right) : 0) + 'px');
}

function setFull(on) {
  if (Boolean(cv.full) === on) return;
  cv.full = on;
  const box = byId('workflow-canvas');
  // A parent of the map is transformed (the view entrance), which would trap a fixed overlay inside it: while full, the
  // map moves to <body> and a placeholder keeps its place.
  if (on) {
    cv.fullSpot = document.createComment('workflow map');
    box.before(cv.fullSpot);
    document.body.append(box);
  } else if (cv.fullSpot) {
    cv.fullSpot.replaceWith(box);
    cv.fullSpot = null;
  }
  box.classList.toggle('is-full', on);
  document.documentElement.classList.toggle('wf-full-open', on);
  const button = byId('wf-full');
  button.setAttribute('aria-pressed', String(on));
  button.textContent = on ? 'Collapse' : 'Expand';
  paintFullTitle();
  if (on) placeFull();
  requestAnimationFrame(() => { cv.fitted = false; cv.centredOn = undefined; firstLook(); centreNow(); button.focus({ preventScroll: true }); });
  if (!on) box.scrollIntoView({ block: 'nearest' });
}

function setView(view, remember = true) {
  const canvas = view === 'canvas';
  if (!canvas) setFull(false);
  byId('workflow-canvas').hidden = !canvas;
  byId('workflow-table').hidden = canvas;
  byId('wf-view-canvas').setAttribute('aria-pressed', String(canvas));
  byId('wf-view-table').setAttribute('aria-pressed', String(!canvas));
  if (remember) sessionStorage.setItem(VIEW_KEY, view);
  // Drawn again now that it is on screen: only then the browser can measure the texts.
  if (canvas && cv.loaded) requestAnimationFrame(render);
}

document.addEventListener('gh:workflow-steps', (event) => {
  // What was said about the last map ("Automation deleted.") does not belong to another customer's.
  const customer = event.detail?.customer || '';
  if (customer !== cv.customer) say(byId('wf-canvas-note'), '');
  cv.customer = customer;
  cv.steps = event.detail?.steps || [];
  cv.at = event.detail?.at || null;
  cv.customerLabel = event.detail?.customerLabel || '';
  cv.stage = event.detail?.stage || null;
  paintFullTitle();
  cv.byId = Object.fromEntries(cv.steps.map((step) => [step.id, step]));
  if (cv.loaded) render();
});

whenStaffReady((session) => {
  cv.me = session;
  if (!session.can.has('workflow')) return;
  const saved = sessionStorage.getItem(VIEW_KEY);
  setView(saved === 'canvas' || saved === 'table' ? saved : matchMedia('(min-width: 768px)').matches ? 'canvas' : 'table', false);
  byId('wf-view-canvas').addEventListener('click', () => setView('canvas'));
  byId('wf-view-table').addEventListener('click', () => setView('table'));
  byId('wf-zoom-in').addEventListener('click', () => zoomCentre(1.2));
  byId('wf-zoom-out').addEventListener('click', () => zoomCentre(1 / 1.2));
  byId('wf-fit').addEventListener('click', fit);
  byId('wf-full').addEventListener('click', () => setFull(!cv.full));
  window.addEventListener('hashchange', () => setFull(false)); // an Open link goes to another screen
  window.addEventListener('resize', placeFull);
  if (window.ResizeObserver) {
    const watch = new ResizeObserver(placeFull);
    for (const part of [document.querySelector('.s-top'), byId('staff-side')]) if (part) watch.observe(part);
  }
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && cv.full && !event.defaultPrevented) setFull(false); });
  const arrange = byId('wf-arrange');
  arrange.addEventListener('click', () => {
    cv.arrange = !cv.arrange;
    arrange.setAttribute('aria-pressed', String(cv.arrange));
    paintTools();
    say(byId('wf-canvas-note'), cv.arrange ? 'Drag a card, or select it and press the arrow keys.' + (canvasCan().save ? ' Save layout shares the map with the team.' : '') : '');
  });
  byId('wf-save-layout').addEventListener('click', saveLayout);
  byId('wf-reset-layout').addEventListener('click', resetLayout);
  paintTools();
  const svgEl = byId('wf-svg');
  svgEl.addEventListener('pointerdown', pointerDown);
  svgEl.addEventListener('pointermove', pointerMove);
  svgEl.addEventListener('pointerup', pointerUp);
  svgEl.addEventListener('pointercancel', pointerUp);
  svgEl.addEventListener('keydown', keyDown);
  svgEl.addEventListener('pointerover', hover);
  svgEl.addEventListener('pointerleave', hideTip);
  svgEl.addEventListener('focusin', (event) => {
    const node = event.target instanceof Element ? event.target.closest('.wf-node') : null;
    if (node && event.target === node && node.matches(':focus-visible')) showTip(node, tipFor(node.dataset.id));
  });
  svgEl.addEventListener('focusout', hideTip);
  // The page scrolls with the wheel; Ctrl or a trackpad pinch zooms the map.
  svgEl.addEventListener('wheel', (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoomAt(event.clientX, event.clientY, cv.view.s * Math.exp(-event.deltaY * 0.0025));
  }, { passive: false });
  new ResizeObserver(() => { if (!cv.fitted && cv.steps.length) firstLook(); }).observe(stage());
  reduceMotion.addEventListener('change', render);
  whenViewOpens(byId('workflow'), loadLayout);
});
