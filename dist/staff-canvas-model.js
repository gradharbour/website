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

export function canvasDefaults() {
  const positions = {};
  CANVAS_LANES.forEach(([, , steps], lane) => steps.forEach((id, column) => {
    positions[id] = { x: 40 + column * 250, y: 60 + lane * 150 };
  }));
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
