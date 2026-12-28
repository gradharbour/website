import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// The colours of both dashboards (dist/dash-colours.css, docs/LOOK.md): every one can be read, light and dark, each day of the week has its own, one that
// is chosen stays, on Operations and on the customer's dashboard, and the website gets none of it.
const read = (name) => readFile(new URL('../dist/' + name, import.meta.url), 'utf8');
// Safari makes a box in the top layer as tall as the screen when it has no height of its own, and pulls its rows apart.
for (const [file, rule] of [['dash.css', '.c-menu[popover] {'], ['staff-customers.css', '.cd-pop { position: fixed'], ['staff-premium.css', '.pick-pop { position: fixed'], ['staff-premium.css', '.s-side:popover-open {\n'], ['staff-work.css', '.nb { position: fixed']]) {
  const css = (await read(file)).replace(/\r\n/g, '\n'), at = css.indexOf(rule);
  assert.ok(at >= 0 && /[ ;{]height: auto;/.test(css.slice(at, css.indexOf('}', at))), file + ' ' + rule + ' has a height of its own');
}
const [css, look, board, side, colours, page, dashboard, home] = await Promise.all(['dash-colours.css', 'staff-look.css', 'customer-board.css', 'dash-colour.js', 'dash-colour-pick.js', 'staff.html', 'dashboard.html', 'index.html'].map(read));

// ---------- The colours themselves ----------
const light = (hex) => { const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [high, low] = [light(a), light(b)].sort((x, y) => y - x); return (high + 0.05) / (low + 0.05); };
const long = (hex) => (hex.length === 4 ? '#' + [...hex.slice(1)].map((c) => c + c).join('') : hex);
const value = (block, name) => long(block.match(new RegExp('--' + name + ': (#[0-9a-f]{3,6})'))?.[1] ?? assert.fail('no --' + name + ' in ' + block.slice(0, 60)));
const block = (start) => { const at = css.indexOf(start); assert.ok(at >= 0, start); return css.slice(at, css.indexOf('}', at)); };
const WEEK = [...side.match(/const WEEK = \[([^\]]+)\]/)[1].matchAll(/'(\w+)'/g)].map(([, name]) => name);
assert.equal(new Set(WEEK).size, 7, 'seven days, seven colours');
const lowest = { fill: 99, text: 99 };
for (const name of WEEK) {
  const dot = block(`:root .lk-dot[data-look="${name}"]`), fill = [...dot.match(/--k-fill: (linear-gradient\([^;]+)/)[1].matchAll(/#[0-9a-f]{6}/g)].map(([hex]) => hex);
  assert.ok(fill.length >= 3, name + ' has a shaded surface');
  // White on the lightest upper edge of blue is for the round sample only: the buttons use --k and --k-press.
  const under = name === 'blue' ? [value(board, 'k'), value(board, 'k-press')] : [...fill, value(dot, 'k'), value(dot, 'k-press')];
  for (const stop of under) { const seen = contrast(stop, value(dot, 'k-ink')); lowest.fill = Math.min(lowest.fill, seen); assert.ok(seen >= 4.5, `${name}: words on ${stop} are ${seen.toFixed(2)}:1`); }
  if (name === 'blue') continue;
  const night = block(`:root[data-theme="dark"][data-look="${name}"]`);
  for (const [words, paper, what] of [[value(dot, 'k-text'), '#ffffff', 'light'], [value(dot, 'k-text'), '#f2f2f4', 'light, on a row'], [value(night, 'k-text'), '#000000', 'dark'], [value(night, 'k-text'), '#2c2c2e', 'dark, on a row']]) {
    const seen = contrast(words, paper);
    lowest.text = Math.min(lowest.text, seen);
    assert.ok(seen >= 4.5, `${name}, ${what}: links are ${seen.toFixed(2)}:1`);
  }
  for (const [where, paper] of [[dot, '#ffffff'], [night, '#1c1c1e']]) for (const part of ['lk-first', 'lk-second']) assert.ok(contrast(value(where, part), paper) >= 3, `${name}: ${part} of a graph on ${paper}`);
}
// The icon tiles: a white drawing on both stops, and initials on the ones that the round faces use.
const icons = await read('staff-icons.js'), faces = [...icons.match(/const TONES = \[([^\]]+)\]/)[1].matchAll(/'(\w+)'/g)].map(([, name]) => name);
for (const [, name, from, to] of look.matchAll(/--ico-(\w+): (#[0-9a-f]{6}), (#[0-9a-f]{6})/g)) for (const stop of [from, to]) assert.ok(contrast(stop, '#ffffff') >= (faces.includes(name) ? 4.5 : 3), `icon tile ${name}: ${stop}`);
const NAMES = Object.fromEntries([...colours.matchAll(/(\w+): \['([\w ]+)', '(\w+)'\]/g)].map(([, name, words, day]) => [name, { words, day }]));
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
assert.deepEqual(WEEK.map((name) => NAMES[name]?.day), DAYS, 'dash-colour.js and dash-colour-pick.js name the same day for each colour');
// The website has its own look, and the icon tiles are for Operations. The customer's dashboard wears the colours only.
assert.doesNotMatch(home, /staff-look|staff-icons|dash-colour/);
assert.doesNotMatch(dashboard, /staff-look|staff-icons/);
for (const text of [page, dashboard]) assert.ok(text.indexOf('/customer-board.css') < text.indexOf('/dash-colours.css') && text.indexOf('/dash-colours.css') < text.indexOf('/glass.css'), 'the order of the styles');
assert.ok(page.indexOf('/dash-colours.css') < page.indexOf('/staff-look.css') && page.indexOf('/staff-look.css') < page.indexOf('/glass.css'), 'the order of the styles of Operations');
console.log(`Passed the colours of the dashboards: words on them at least ${lowest.fill.toFixed(2)}:1, links ${lowest.text.toFixed(2)}:1, seven days in one order.`);

// ---------- In the browser: the day, the choice, the switch ----------
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) { return new Statement(this.query, args); }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  first() { return this.read().results[0] || null; }
  all() { return this.read(); }
  run() { return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32),
  GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin };
const browser = await openBrowser('look of Operations', { worker, env, people: Object.fromEntries(['olga', 'ada'].map((id) => [id, { 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' }])) });
if (!browser) { console.log('look of Operations: no local Chrome, skipped.'); process.exit(0); }
// Another day of the week: the clock of the page is moved on by whole days (0 = the coming Sunday).
const CLOCK = `(() => { const Real = Date; globalThis.dayOfWeek = (day) => { const by = ((day - new Real().getDay() + 7) % 7) * 864e5; globalThis.Date = class extends Real { constructor(...given) { if (given.length) super(...given); else super(Real.now() + by); } static now() { return Real.now() + by; } }; };
  dayOfWeek(Number(new URLSearchParams(location.search).get('day') ?? 1)); })()`;
const rgb = (hex) => `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;
const lookOf = (page) => page.run("document.documentElement.dataset.look || 'blue'");
try {
  const page = await browser.open('olga', '/privacy');
  await page.ask('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK });
  // Each day its colour, there before the page is drawn, and the words of a blue button in the ink of that colour.
  for (const [day, name] of WEEK.entries()) {
    await page.goto('/staff?day=' + day + '#settings');
    await page.sees('#colour-setting summary', NAMES[name].words + ' today, a new colour every day');
    assert.equal(await lookOf(page), name, DAYS[day]);
    const ink = value(block(`:root .lk-dot[data-look="${name}"]`), 'k-ink');
    assert.equal(await page.run("(() => { const button = document.createElement('button'); button.className = 'button primary'; document.querySelector('.customer-content').append(button); const { color } = getComputedStyle(button); button.remove(); return color; })()"), rgb(ink), name + ': the words of a button');
    assert.equal(await page.run("getComputedStyle(document.querySelector('#staff-tabs a[aria-current]')).color"), rgb(ink), name + ': the open page in the menu');
  }
  // A page that stays open past midnight.
  await page.goto('/staff?day=1#settings');
  await page.sees('#colour-setting summary', 'Blue today');
  await page.run("dayOfWeek(2); document.dispatchEvent(new Event('visibilitychange'))");
  await page.sees('#colour-setting summary', 'Green today');
  // A press on a colour keeps it, on every day, and turns the week off.
  await page.click('#colour-setting summary');
  assert.equal(await page.run("document.querySelectorAll('.lk-colours input').length"), 7);
  assert.equal(await page.run("document.querySelector('#colour-daily').checked"), true, 'on from the start');
  await page.click('.lk-colours label', 'Golden');
  await page.sees('#colour-setting summary', 'Golden, every day');
  assert.equal(await page.run("document.querySelector('#colour-daily').checked"), false);
  for (const day of [3, 6]) {
    await page.goto('/staff?day=' + day + '#settings');
    await page.sees('#colour-setting summary', 'Golden, every day');
    assert.equal(await lookOf(page), 'gold', 'kept on ' + DAYS[day]);
  }
  // The switch: on again it is the colour of the day; off again that one stays.
  await page.click('#colour-setting summary');
  await page.click('#colour-daily');
  await page.sees('#colour-setting summary', 'Silver today, a new colour every day');
  const track = await page.run("(({ width, height }) => [width, height])(document.querySelector('#colour-daily').getBoundingClientRect())");
  assert.ok(track[0] >= 48 && track[1] >= 28, 'the switch can be seen: ' + track);
  await page.click('#colour-daily');
  await page.sees('#colour-setting summary', 'Silver, every day');
  await page.goto('/staff?day=1#today');
  await page.sees('#today');
  assert.equal(await lookOf(page), 'silver');
  // The account menu has the same choice, also for a teammate who has no Settings.
  await page.click('#staff-account-button');
  await page.click('[data-colour-open]');
  await page.click('.d-sheet .lk-colours label', 'Purple');
  await page.until("document.documentElement.dataset.look === 'purple'");
  await page.click('.d-sheet-close');
  assert.equal(await page.run('document.activeElement.id'), 'staff-account-button', 'the keyboard is back at the menu');
  // The website knows nothing of it.
  await page.goto('/?day=5');
  await page.until("document.readyState === 'complete'");
  assert.equal(await page.run("document.documentElement.hasAttribute('data-look')"), false, 'the website');
  assert.deepEqual(page.problems, []);
  await page.close();

  // ---------- The customer's dashboard: the same days, the same choice ----------
  const mine = await browser.open('ada', '/privacy', { width: 390, height: 844 });
  await mine.ask('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK });
  const colourOf = (css, what) => mine.run(`getComputedStyle(document.querySelector('${css}')).${what}`);
  for (const [day, name] of WEEK.entries()) {
    await mine.goto('/dashboard?day=' + day);
    await mine.sees('#home-stats .c-stat b, #home-stats .c-stat strong, #home-stats .c-stat');
    assert.equal(await lookOf(mine), name, 'the dashboard on ' + DAYS[day]);
    assert.equal(await colourOf('.c-avatar', 'color'), rgb(value(block(`:root .lk-dot[data-look="${name}"]`), 'k-ink')), name + ': the initials');
  }
  await mine.click('#account-button');
  await mine.click('[data-colour-open]');
  await mine.sees('.d-sheet h2', 'Colour');
  assert.equal(await mine.run("document.querySelector('.d-sheet [role=switch]').checked"), true);
  await mine.click('.d-sheet .lk-colours label', 'Silver');
  await mine.until("document.documentElement.dataset.look === 'silver'");
  assert.equal(await mine.run("document.querySelector('.d-sheet [role=switch]').checked"), false);
  await mine.press('Escape');
  assert.equal(await mine.run('document.activeElement.id'), 'account-button', 'the keyboard is back at the menu');
  await mine.goto('/dashboard?day=2');
  assert.equal(await lookOf(mine), 'silver', 'kept on another day');
  await mine.click('#account-button');
  await mine.click('[data-colour-open]');
  await mine.click('.d-sheet .lk-switch');
  await mine.until("document.documentElement.dataset.look === 'green'");
  assert.deepEqual(mine.problems, []);
  await mine.close();

  // The menu of a phone is as tall as what is in it, and services that began and end on the same days share one line (Akshay's iPhone, 28 Dec 2026).
  const phone = await browser.open('ada', '/dashboard', { width: 390, height: 844, theme: 'light' });
  const answer = await phone.run("fetch('/api/progress').then((r) => r.json())");
  const runs = (label, purchasedOn, expiresOn, daysLeft) => ({ service: label.toLowerCase(), label, purchasedOn, expiresOn, daysLeft, state: 'active', endedOn: null });
  browser.answer('ada', 'GET /api/progress', 200, { ...answer, services: [runs('Application Support', '2026-12-01', '2027-01-10', 13), runs('CV Rewrite', '2026-12-16', '2027-01-16', 19), runs('Interview preparation', '2026-12-16', '2027-01-16', 19)] });
  await phone.goto('/dashboard');
  await phone.until("document.querySelectorAll('#services-body .cp-service-names li').length === 2");
  assert.equal(await phone.run("document.querySelectorAll('#services-body .d-track').length"), 2, 'three services, two bars');
  await phone.click('#account-button');
  const [tall, inside, wide] = await phone.run("(() => { const menu = document.getElementById('account-menu'); return [menu.offsetHeight, [...menu.children].reduce((sum, one) => sum + one.getBoundingClientRect().height, 0), menu.offsetWidth]; })()");
  assert.ok(tall < 400 && tall - inside < 90 && wide <= 260, 'the menu is ' + wide + ' by ' + tall);
  await phone.close();
} finally { await browser.close(); }
console.log('Passed the colour of the day: seven days, midnight, a choice that stays, the switch, Operations and the customer\'s dashboard, and nothing of it on the website.');
