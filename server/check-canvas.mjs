import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Operations > Workflow > Canvas (docs/superpowers/specs/2026-12-10-workflow-canvas-design.md, section 5.1).
// Part 1: the layout model in dist/staff-canvas-model.js, which has no imports and no DOM so node can test it.
const {
  CANVAS_NODE, CANVAS_LANES, CANVAS_MAIN_LANE, CANVAS_EDGES, canvasDefaults, canvasMerge, canvasDots, canvasPath, canvasFit, canvasClamp,
  canvasExtraSpots, canvasExtraPath, canvasCut, canvasAge, canvasWaited,
} = await import(new URL('../dist/staff-canvas-model.js', import.meta.url));

assert.deepEqual({ ...CANVAS_NODE }, { w: 190, h: 64 });
assert.deepEqual(CANVAS_LANES.map(([id]) => id), ['leads', 'customers', 'engine', 'comms']);
const d = canvasDefaults();
assert.equal(Object.keys(d).length, 15);
assert.equal(CANVAS_MAIN_LANE, 'engine', 'the auto-apply engine is the main lane');
assert.deepEqual([...CANVAS_LANES[2][2]], ['job-search', 'cv-tailoring', 'matches', 'applications', 'replies', 'interviews'], 'scraper, resume creator, review, apply, replies, interviews');
assert.deepEqual({ ...d.enquiries }, { x: 40, y: 60 });
assert.deepEqual({ ...d.matches }, { x: 540, y: 360 });
assert.equal(CANVAS_EDGES.filter((e) => !e.dashed).length, 11);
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
// A line back to an earlier column runs through the gap between lanes, never diagonally across the steps.
assert.equal(canvasPath({ x: 300, y: 0 }, { x: 0, y: 150 }), 'M 490 32 L 504 32 Q 518 32 518 46 L 518 93 Q 518 107 504 107 L -14 107 Q -28 107 -28 121 L -28 168 Q -28 182 -14 182 L 0 182');
assert.match(canvasPath({ x: 500, y: 450 }, { x: 0, y: 150 }), / 257 /, 'going up, it runs in the gap below the target lane');
assert.match(canvasPath({ x: 500, y: 450 }, { x: 0, y: 450 }), / 557 /, 'same lane, it runs below the lane');

const fit = canvasFit({ a: { x: 0, y: 0 }, b: { x: 1000, y: 400 } }, 600, 400);
assert(fit.scale >= 0.3 && fit.scale <= 1, `fit scale ${fit.scale}`);
assert(Math.abs(fit.tx + (1190 * fit.scale) / 2 - 300) < 1, 'fit centres the box across');
assert.equal(canvasFit({}, 600, 400).scale, 1);
// On a phone the map cannot fit even at the smallest zoom: it starts at its top left (the first step), not centred.
const phone = canvasFit(canvasDefaults(), 312, 460);
assert.equal(phone.scale, 0.3);
assert.equal(phone.tx, 24 - 40 * 0.3);
assert.equal(phone.ty, 24 - 60 * 0.3);
assert.equal(canvasClamp(9), 2);
assert.equal(canvasClamp(0.01), 0.3);
assert.equal(canvasClamp(NaN), 1);

console.log('Passed: canvas model (lanes, 14 lines, defaults, bad saved layout, moving dots, line paths, fit and zoom limits).');

// Automation cards (QA 23 Dec 2026). They stood under their step, over the next lane's name and the lines in the gap. A card nobody
// placed by hand now stands on free ground: beside a short lane, then in rows under the last one. Never over a step, a lane's name
// or another card, and the line to it runs in the gaps as well.
const { w: cardW, h: cardH } = CANVAS_NODE;
const boxOf = (at) => ({ x: at.x, y: at.y, w: cardW, h: cardH });
const names = CANVAS_LANES.map(([, label], lane) => ({ x: 32, y: 60 + lane * 150 - 26, w: 8 * label.length, h: 16 }));
const touch = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const cardsFor = (anchors) => anchors.map((anchor, index) => ({ id: 'rule:r' + index, anchor }));
// The straight runs of a path, corner by corner, each as a thin box.
const runs = (path) => {
  const points = [...path.matchAll(/([MLQ]) ([-\d.]+) ([-\d.]+)(?: ([-\d.]+) ([-\d.]+))?/g)].flatMap(([, , x, y, x2, y2]) => [[+x, +y], ...(x2 ? [[+x2, +y2]] : [])]);
  return points.slice(1).map(([x, y], index) => ({ x: Math.min(x, points[index][0]), y: Math.min(y, points[index][1]),
    w: Math.abs(x - points[index][0]) || 0.01, h: Math.abs(y - points[index][1]) || 0.01 }));
};
function clear(steps, extras, spots) {
  for (const { id, anchor } of extras) {
    const others = [...Object.entries(steps), ...Object.entries(spots)].filter(([other]) => other !== id);
    for (const [other, at] of others) assert(!touch(boxOf(spots[id]), boxOf(at)), `${id} (${anchor}) covers ${other}`);
    for (const [lane, name] of names.entries()) assert(!touch(boxOf(spots[id]), name), `${id} (${anchor}) covers the name of lane ${lane}`);
    if (!steps[anchor]) continue;
    for (const run of runs(canvasExtraPath(steps[anchor], spots[id]))) {
      for (const [other, at] of others) if (other !== anchor) assert(!touch(run, boxOf(at)), `the line to ${id} (${anchor}) crosses ${other}`);
      for (const [lane, name] of names.entries()) assert(!touch(run, name), `the line to ${id} (${anchor}) crosses the name of lane ${lane}`);
    }
  }
}
// The three starter automations stand beside the lanes, so they do not make the map smaller.
const starters = cardsFor(['all-steps', 'sign-ups', 'mail']);
const starterSpots = canvasExtraSpots(d, starters);
clear(d, starters, starterSpots);
assert.deepEqual({ ...starterSpots['rule:r1'] }, { x: 790, y: 210 }, 'beside its own lane');
assert.deepEqual({ ...starterSpots['rule:r2'] }, { x: 790, y: 510 });
assert.equal(starterSpots['rule:r0'].y, 60, 'an automation for any step stands in the top row');
assert.equal(canvasFit({ ...d, ...starterSpots }, 964, 412).scale, canvasFit(d, 964, 412).scale);
// One for every step, and three more for one step: still nothing covered.
const many = cardsFor([...Object.keys(d), 'job-search', 'job-search', 'enquiries', 'all-steps']);
clear(d, many, canvasExtraSpots(d, many));
// A step someone dragged onto the free ground is avoided too.
const dragged = { ...d, 'intro-calls': { x: 800, y: 80 } };
clear(dragged, starters, canvasExtraSpots(dragged, starters));
// A card placed by hand stays there and the others go around it. The old place under the step was never chosen by hand, but Save layout
// saved it with the rest: such a card moves to the free ground.
const byHand = canvasExtraSpots(d, starters, { 'rule:r0': { x: 800, y: 200 }, 'rule:r1': { x: d['sign-ups'].x + 30, y: d['sign-ups'].y + 84 }, 'rule:r2': { x: 1, y: NaN } });
assert.deepEqual({ ...byHand['rule:r0'] }, { x: 800, y: 200 });
assert.deepEqual({ ...byHand['rule:r1'] }, { x: 1040, y: 210 }, 'moved from its old place, past the card placed by hand');
assert.deepEqual({ ...byHand['rule:r2'] }, { x: 790, y: 510 }, 'a broken saved place is not used');
assert.deepEqual({ ...canvasExtraSpots(d, starters, { 'rule:r2': { x: d.mail.x + 56, y: d.mail.y + 110 } })['rule:r2'] }, { x: 790, y: 510 }, 'the old place of a second card');
// Dragged anywhere, the line still starts at the step and ends at the card.
for (const at of [{ x: 40, y: 240 }, { x: -300, y: 60 }, { x: 45, y: -400 }, { x: 700, y: 900 }, { x: 40, y: 140 }]) {
  const [first, last] = [runs(canvasExtraPath(d.enquiries, at))[0], runs(canvasExtraPath(d.enquiries, at)).at(-1)];
  const near = (run, box) => touch(run, { x: box.x - 1, y: box.y - 1, w: cardW + 2, h: cardH + 2 });
  assert(near(first, d.enquiries) && near(last, at), JSON.stringify(at));
}
// A name wider than its card is cut with a sign that it goes on.
assert.equal(canvasCut('Any step turns red: email the owner', 260, 130), 'Any step turns r…');
assert.equal(canvasCut('Fit checks', 60, 130), 'Fit checks');
// How long something waits, in words and as the end of a sentence. A step nobody has a time for says nothing instead of "for –".
const noon = Date.parse('2026-12-23T12:00:00Z');
assert.deepEqual(['2026-12-23T11:30:00Z', '2026-12-23T10:59:00Z', '2026-12-22T09:00:00Z', '2026-12-20T11:00:00Z', null, 'soon'].map((at) => canvasAge(at, noon)),
  ['Under an hour', '1 hour', '27 hours', '3 days', '–', '–']);
assert.equal(canvasWaited('2026-12-23T04:00:00Z', noon), ', for 8 hours');
assert.equal(canvasWaited(null, noon), '');

console.log('Passed: automation cards (free ground beside the lanes, lines in the gaps, places kept by hand, long names cut) and waiting times in words.');

// Part 2: one shared team layout in crm_settings key workflow_canvas, versioned so a stale save is refused.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  first() { return sql.prepare(this.query).get(...this.args) || null; }
  all() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.all()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example' };
const origin = 'https://gradharbour.example';
const as = (id, email) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner', 'owner@example.com');
const admin = as('mate', 'mate@example.com');
let ip = 0;
async function request(path, { method = 'GET', data, headers = owner } = {}) {
  return worker.fetch(new Request(origin + path, { method, body: data ? JSON.stringify(data) : undefined,
    headers: { origin, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}), ...headers } }), env);
}
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const text = await response.text();
  assert.equal(response.status, status, path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
const bookingStaff = as('staff', 'bookings@example.com');
env.HIREBRIDGE_STAFF_EMAILS = 'bookings@example.com';
await call('/api/staff/access', { method: 'PUT', data: { email: 'mate@example.com', role: 'admin', enabled: true } });
const layoutPath = '/api/staff/workflow/layout';
const saveLayout = (data, headers = owner, status = 200) => call(layoutPath, { method: 'PUT', data, headers }, status);

const empty = await call(layoutPath);
assert.equal(empty.version, 0);
assert.deepEqual({ ...empty.nodes }, {});
await saveLayout({ version: 3, nodes: {} }, owner, 409);
assert.equal((await call(layoutPath)).version, 0, 'a save from an unknown version never creates the layout');
const first = await saveLayout({ version: 0, nodes: { enquiries: { x: 100, y: 80 }, 'rule:r0a1b2c3d4e5f6a7b8c9d': { x: 10, y: 400 } } });
assert.equal(first.version, 1);
assert.equal(first.updatedBy, 'owner@example.com');
const second = await saveLayout({ version: 1, nodes: { enquiries: { x: 120, y: 90 } } }, admin);
assert.equal(second.version, 2);
assert.equal(second.updatedBy, 'mate@example.com');
const stale = await request(layoutPath, { method: 'PUT', data: { version: 1, nodes: { enquiries: { x: 1, y: 1 } } } });
assert.equal(stale.status, 409);
assert.match(await stale.text(), /Someone else saved the layout\. Reload to see it\./);
assert.deepEqual({ ...(await call(layoutPath, { headers: admin })).nodes.enquiries }, { x: 120, y: 90 }, 'the stale save changed nothing');
assert.equal((await call(layoutPath)).version, 2);
await saveLayout({ version: 5, nodes: {} }, owner, 409);

await call(layoutPath, { headers: bookingStaff }, 403);
await saveLayout({ version: 2, nodes: {} }, bookingStaff, 403);

const badText = /Layout: up to 200 positions, each a known node with x and y between -5000 and 5000\./;
for (const nodes of [{ enquiries: { x: 'a', y: 1 } }, { enquiries: { x: 1, y: 6000 } }, { 'Bad Id': { x: 1, y: 1 } }, { 'rule:r-1': { x: 1, y: 1 } }, [], 'x', null,
  Object.fromEntries(Array.from({ length: 201 }, (_, i) => ['rule:r' + i, { x: i, y: i }]))]) {
  const refused = await request(layoutPath, { method: 'PUT', data: { version: 2, nodes } });
  assert.equal(refused.status, 422, JSON.stringify(nodes).slice(0, 60));
  assert.match(await refused.text(), badText);
}
await saveLayout({ version: 'x', nodes: {} }, owner, 422);
assert.equal((await call(layoutPath)).version, 2, 'refused saves changed nothing');
assert(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Saved workflow layout'").get().n >= 2, 'each save is in the activity log');

console.log('Passed: shared layout (empty, owner and admin saves, stale save refused, bookings refused, bad positions refused, activity).');
