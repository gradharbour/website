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

// From the right port of a to the left port of b.
export function canvasPath(a, b) {
  const { w, h } = CANVAS_NODE;
  const x1 = a.x + w; const y1 = a.y + h / 2;
  const x2 = b.x; const y2 = b.y + h / 2;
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
  const scale = canvasClamp(Math.min(1, (width - pad * 2) / boxW, (height - pad * 2) / boxH));
  return { scale, tx: (width - boxW * scale) / 2 - minX * scale, ty: (height - boxH * scale) / 2 - minY * scale };
}
