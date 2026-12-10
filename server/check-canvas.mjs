import assert from 'node:assert/strict';

// Operations > Workflow > Canvas (docs/superpowers/specs/2026-12-10-workflow-canvas-design.md, section 5.1).
// Part 1: the layout model in dist/staff-canvas-model.js, which has no imports and no DOM so node can test it.
const {
  CANVAS_NODE, CANVAS_LANES, CANVAS_EDGES, canvasDefaults, canvasMerge, canvasDots, canvasPath, canvasFit, canvasClamp,
} = await import(new URL('../dist/staff-canvas-model.js', import.meta.url));

assert.deepEqual({ ...CANVAS_NODE }, { w: 190, h: 64 });
assert.deepEqual(CANVAS_LANES.map(([id]) => id), ['leads', 'customers', 'engine', 'comms']);
const d = canvasDefaults();
assert.equal(Object.keys(d).length, 14);
assert.deepEqual({ ...d.enquiries }, { x: 40, y: 60 });
assert.deepEqual({ ...d.matches }, { x: 290, y: 360 });
assert.equal(CANVAS_EDGES.filter((e) => !e.dashed).length, 10);
assert.deepEqual(CANVAS_EDGES.filter((e) => e.dashed).map((e) => `${e.from}>${e.to}`), ['support>sign-ups', 'mail>enquiries', 'knowledge>support']);
for (const edge of CANVAS_EDGES) assert(edge.from in d && edge.to in d, `edge ${edge.from}>${edge.to} uses known steps`);

// bad saved layout: unknown ids, NaN and far-off positions fall back to the defaults
const merged = canvasMerge(d, { nodes: { enquiries: { x: 500, y: 70 }, nope: { x: 1, y: 1 }, matches: { x: NaN, y: 2 }, mail: { x: 99999, y: 0 }, support: { x: '5', y: 5 } } });
assert.deepEqual({ ...merged.enquiries }, { x: 500, y: 70 });
assert.equal('nope' in merged, false);
assert.deepEqual({ ...merged.matches }, { ...d.matches });
assert.deepEqual({ ...merged.mail }, { ...d.mail });
assert.deepEqual({ ...merged.support }, { ...d.support });
assert.deepEqual(JSON.parse(JSON.stringify(canvasMerge(d, null))), JSON.parse(JSON.stringify(d)));
assert.deepEqual(JSON.parse(JSON.stringify(canvasMerge(d, 'junk'))), JSON.parse(JSON.stringify(d)));
assert.deepEqual({ ...canvasMerge(d, { nodes: { 'rule:r1': { x: 10, y: 20 } } }, ['rule:r1'])['rule:r1'] }, { x: 10, y: 20 });
assert.equal('rule:r2' in canvasMerge(d, { nodes: { 'rule:r2': { x: 10, y: 20 } } }, ['rule:r1']), false);
assert.equal(d.enquiries.x, 40, 'merging never changes the defaults it was given');

assert.deepEqual([0, -2, 1, 3, 8, 500].map(canvasDots), [0, 0, 1, 2, 4, 5]);
assert.equal(canvasPath({ x: 0, y: 0 }, { x: 300, y: 0 }), 'M 190 32 C 245 32, 245 32, 300 32');
assert.equal(canvasPath({ x: 0, y: 0 }, { x: 200, y: 100 }), 'M 190 32 C 230 32, 160 132, 200 132');

const fit = canvasFit({ a: { x: 0, y: 0 }, b: { x: 1000, y: 400 } }, 600, 400);
assert(fit.scale >= 0.3 && fit.scale <= 1, `fit scale ${fit.scale}`);
assert(Math.abs(fit.tx + (1190 * fit.scale) / 2 - 300) < 1, 'fit centres the box across');
assert.equal(canvasFit({}, 600, 400).scale, 1);
assert.equal(canvasClamp(9), 2);
assert.equal(canvasClamp(0.01), 0.3);
assert.equal(canvasClamp(NaN), 1);

console.log('Passed: canvas model (lanes, 13 lines, defaults, bad saved layout, moving dots, line paths, fit and zoom limits).');
