// Layout model for Operations > Workflow > Canvas. No imports and no DOM, so server/check-canvas.mjs can test it in node.

export const CANVAS_NODE = Object.freeze({ w: 190, h: 64 });

// [lane id, label, step ids left to right]
export const CANVAS_LANES = Object.freeze([
  ['leads', 'Leads', ['enquiries', 'fit-checks', 'intro-calls']],
  ['customers', 'Customers', ['sign-ups', 'cv-uploads', 'paid-services']],
  ['engine', 'Auto-apply engine', ['job-search', 'cv-tailoring', 'matches', 'applications', 'replies', 'interviews']],
  ['comms', 'Support and mail', ['support', 'mail', 'knowledge']],
]);

// The main aim: scrape jobs, create a tailored resume, review, apply, follow replies to interviews.
export const CANVAS_MAIN_LANE = 'engine';

const CHAIN = ['enquiries', 'fit-checks', 'intro-calls', 'sign-ups', 'cv-uploads', 'paid-services', 'job-search', 'cv-tailoring', 'matches', 'applications', 'replies', 'interviews'];

export const CANVAS_EDGES = Object.freeze([
  ...CHAIN.slice(1).map((to, index) => ({ from: CHAIN[index], to, dashed: false })),
  { from: 'support', to: 'sign-ups', dashed: true },
  { from: 'mail', to: 'enquiries', dashed: true },
  { from: 'knowledge', to: 'support', dashed: true },
]);

const LIMIT = 5000;
const point = (value) => (value && typeof value === 'object'
  && typeof value.x === 'number' && typeof value.y === 'number'
  && Number.isFinite(value.x) && Number.isFinite(value.y)
  && Math.abs(value.x) <= LIMIT && Math.abs(value.y) <= LIMIT);

const spot = (lane, column) => ({ x: 40 + column * 250, y: 60 + lane * 150 });
export function canvasDefaults() {
  const positions = {};
  CANVAS_LANES.forEach(([, , steps], lane) => steps.forEach((id, column) => { positions[id] = spot(lane, column); }));
  return positions;
}

// Saved positions win only for known ids with finite numbers inside the limit; everything else keeps the default.
export function canvasMerge(defaults, saved, extraIds = []) {
  const merged = {};
  for (const [id, at] of Object.entries(defaults)) merged[id] = { x: at.x, y: at.y };
  const nodes = saved && typeof saved === 'object' && saved.nodes && typeof saved.nodes === 'object' ? saved.nodes : {};
  const known = new Set([...Object.keys(defaults), ...extraIds]);
  for (const [id, at] of Object.entries(nodes)) {
    if (known.has(id) && point(at)) merged[id] = { x: at.x, y: at.y };
  }
  return merged;
}

export function canvasDots(week) {
  if (!(week > 0)) return 0;
  return Math.min(5, 1 + Math.floor(Math.log2(week)));
}

// Axis-aligned points joined by straight runs with rounded corners.
function rounded(points, radius = 14) {
  const sign = Math.sign;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [a, p, b] = [points[i - 1], points[i], points[i + 1]];
    const r = Math.min(radius, Math.hypot(a.x - p.x, a.y - p.y) / 2, Math.hypot(b.x - p.x, b.y - p.y) / 2);
    d += ` L ${p.x + sign(a.x - p.x) * r} ${p.y + sign(a.y - p.y) * r} Q ${p.x} ${p.y} ${p.x + sign(b.x - p.x) * r} ${p.y + sign(b.y - p.y) * r}`;
  }
  const end = points.at(-1);
  return `${d} L ${end.x} ${end.y}`;
}

// From the right port of a to the left port of b. A line back to an earlier column runs out, along the gap between
// lanes (above the target lane going down, below it going up or along the same lane) and back in, never diagonally
// across the steps.
export function canvasPath(a, b) {
  const { w, h } = CANVAS_NODE;
  const x1 = a.x + w; const y1 = a.y + h / 2;
  const x2 = b.x; const y2 = b.y + h / 2;
  if (x2 < x1) {
    const mid = y2 > y1 ? y2 - 75 : y2 + 75;
    return rounded([{ x: x1, y: y1 }, { x: x1 + 28, y: y1 }, { x: x1 + 28, y: mid }, { x: x2 - 28, y: mid }, { x: x2 - 28, y: y2 }, { x: x2, y: y2 }]);
  }
  const dx = Math.max(40, (x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

// ---------- Automation cards ----------
// A card nobody placed by hand stands on free ground: beside a short lane, then in rows under the last lane, as near to its step as
// it can. Under the step, where cards stood before, it covered the next lane's name and the lines in the gap (QA 23 Dec 2026).
const COLUMNS = Math.max(...CANVAS_LANES.map(([, , steps]) => steps.length));
const covers = (a, b) => Math.abs(a.x - b.x) < CANVAS_NODE.w + 12 && Math.abs(a.y - b.y) < CANVAS_NODE.h + 12;
// Nearer rows first, a row above a little later than one below, then nearer columns.
const reach = (at, from) => Math.abs(at.y - from.y) / 150 + (at.y < from.y ? 0.5 : 0) + Math.abs(at.x - from.x) / 1250;
// The old place: under the step, each further card 26 lower and to the right. "Save layout" saved those places with the rest, so a
// card at one of them was not placed by hand.
function oldPlace(at, step = spot(0, 0)) {
  const nth = (at.x - step.x - 30) / 26;
  return Number.isInteger(nth) && nth >= 0 && at.y === step.y + 84 + nth * 26;
}
// steps: { id: { x, y } } as drawn now. extras: [{ id, anchor }], the anchor is the step's id; an automation for any step has none and
// stands at the end of the first lane. saved: the places the team saved.
export function canvasExtraSpots(steps, extras, saved = {}) {
  const spots = {};
  const taken = Object.values(steps);
  const put = (id, at) => { spots[id] = { x: at.x, y: at.y }; taken.push(spots[id]); };
  for (const { id, anchor } of extras) if (point(saved[id]) && !oldPlace(saved[id], steps[anchor])) put(id, saved[id]);
  const free = [];
  for (let lane = 0; lane < CANVAS_LANES.length + extras.length + taken.length; lane += 1) {
    for (let column = CANVAS_LANES[lane]?.[2].length ?? 0; column < COLUMNS; column += 1) {
      const under = lane - CANVAS_LANES.length;
      free.push(under < 0 ? spot(lane, column) : { x: spot(0, column).x, y: spot(CANVAS_LANES.length, 0).y + under * 100 });
    }
  }
  for (const { id, anchor } of extras) {
    if (spots[id]) continue;
    const from = steps[anchor] || spot(0, COLUMNS - 1);
    put(id, free.filter((at) => !taken.some((other) => covers(at, other))).reduce((best, at) => (reach(at, from) < reach(best, from) - 1e-9 ? at : best)));
  }
  return spots;
}

// From a step to its automation: out at the bottom of the step, through the gap between the lanes (a little above the lines that run
// there), and into the card from the side it is reached from. A card further away is entered at its left, past what stands between.
export function canvasExtraPath(a, b) {
  const { w, h } = CANVAS_NODE;
  const [out, middle, side] = [a.x + w / 2, b.x + w / 2, { x: b.x, y: b.y + h / 2 }];
  const below = b.y - (a.y + h);
  const above = a.y - (b.y + h);
  const line = (start, gap, near, edge) => rounded(near
    ? [{ x: out, y: start }, { x: out, y: gap }, { x: middle, y: gap }, { x: middle, y: edge }]
    : [{ x: out, y: start }, { x: out, y: gap }, { x: side.x - 16, y: gap }, { x: side.x - 16, y: side.y }, side]);
  if (above >= 0) return line(a.y, a.y - Math.min(57, above * 2 / 3), above <= 120, b.y + h);
  if (below >= 0) return line(a.y + h, a.y + h + Math.min(29, below / 2), below <= 120, b.y);
  return line(a.y + h, Math.max(a.y, b.y) + h + 29, true, b.y + h);
}

// A name wider than its card is cut with a sign that it goes on. width: what the browser measured for the whole text.
export function canvasCut(text, width, room) {
  if (!(width > room)) return text;
  return text.slice(0, Math.max(1, Math.floor(text.length * room / width) - 1)).trimEnd() + '…';
}

// ---------- Waiting, in words ----------
// How long something waits. A dash when nobody has a time for it.
export function canvasAge(value, now = Date.now()) {
  const ms = now - Date.parse(value || '');
  if (!Number.isFinite(ms)) return '–';
  const hours = Math.max(0, Math.floor(ms / 3600000));
  if (hours < 1) return 'Under an hour';
  if (hours < 48) return hours + (hours === 1 ? ' hour' : ' hours');
  return Math.floor(hours / 24) + ' days';
}
// The same as the end of a sentence: ", for 8 hours", or nothing (QA 23 Dec 2026).
export const canvasWaited = (value, now) => { const age = canvasAge(value, now); return age === '–' ? '' : ', for ' + age.toLowerCase(); };

export function canvasClamp(scale) {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(2, Math.max(0.3, scale));
}

export function canvasFit(positions, width, height, pad = 24) {
  const points = Object.values(positions || {});
  if (!points.length) return { scale: 1, tx: 0, ty: 0 };
  const { w, h } = CANVAS_NODE;
  const minX = Math.min(...points.map((at) => at.x));
  const minY = Math.min(...points.map((at) => at.y));
  const boxW = Math.max(...points.map((at) => at.x)) + w - minX;
  const boxH = Math.max(...points.map((at) => at.y)) + h - minY;
  const wanted = Math.min(1, (width - pad * 2) / boxW, (height - pad * 2) / boxH);
  const scale = canvasClamp(wanted);
  // Too big even at the smallest zoom (a phone): start at the top left, where the process starts.
  if (wanted < scale) return { scale, tx: pad - minX * scale, ty: pad - minY * scale };
  return { scale, tx: (width - boxW * scale) / 2 - minX * scale, ty: (height - boxH * scale) / 2 - minY * scale };
}
