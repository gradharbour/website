import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Staff Operations page and customer dashboard look (audit item 78), in a real Chrome, light and dark:
// 1. One segmented control style: the staff switches (.crm-seg, .cd-seg, .wf-switch) look like the dashboard's
//    Week / Month / So far control (grey capsule track, the same selected thumb).
// 2. The staff stat tiles keep each label, number and split figure on one line (1280px, 1440px, 1700px and phone width).
// 3. The "Sent each day" chart says so when nothing was sent in the range, instead of showing empty bars.
// 4. A line of Overview opens when it is pressed anywhere, not only on its words, on a wide window and on a phone (QA 23 Dec 2026).
// Synthetic people only (example.com).
const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  .find((path) => path && existsSync(path));
if (!chromePath) {
  if (process.env.CI) throw new Error('No Chrome found for the operations look check: set CHROME_PATH.');
  console.log('ops look: no local Chrome, skipped.');
  process.exit(0);
}

const worker = (await import(new URL('../dist/server/index.js?ops-look', import.meta.url).href)).default;
const sql = new DatabaseSync(':memory:');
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com',
  GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
const people = {
  owner: { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.com' },
  cara: { 'oai-authenticated-user-id': 'cara', 'oai-authenticated-user-email': 'cara.test@example.com' },
  dan: { 'oai-authenticated-user-id': 'dan', 'oai-authenticated-user-email': 'dan.test@example.com' },
};
let ip = 10;
const servers = {};
let over = false; // an open page asks for news by itself (dist/live.js), so a question can still be on its way when everything closes
for (const [who, identity] of Object.entries(people)) {
  const server = createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const origin = 'http://127.0.0.1:' + server.address().port;
      const answer = await worker.fetch(new Request(origin + request.url, { method: request.method,
        headers: { ...request.headers, ...identity, origin, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 200 + 20) },
        body: ['GET', 'HEAD'].includes(request.method) ? undefined : Buffer.concat(chunks) }), env);
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      response.end(Buffer.from(await answer.arrayBuffer()));
    } catch (error) { if (!over) throw error; response.destroy(); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers[who] = server;
}
const base = (who) => 'http://127.0.0.1:' + servers[who].address().port;
for (const who of ['cara', 'dan']) {
  const answer = await fetch(base(who) + '/api/account', { method: 'POST', headers: { origin: base(who) } });
  assert.ok(answer.ok, 'account for ' + who);
}
// Cara has one application sent 40 days ago: nothing this week. Dan has none at all.
const old = new Date(Date.now() - 40 * 86400000).toISOString();
sql.prepare(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at)
  VALUES ('m-c', 'cara', 'Synthetic Co', 'Data Analyst', 'Dublin', 'https://example.com/job', '', 'approved', ?, ?)`).run(old, old);
sql.prepare(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on) VALUES ('a-c', 'm-c', 'submitted', '', '', ?, ?, ?)`).run(old, old, old.slice(0, 10));

const profile = await mkdtemp(join(tmpdir(), 'gh-ops-look-'));
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run',
  '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
try {
  let socketUrl = null;
  for (let i = 0; i < 100 && !socketUrl; i++) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    try { const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); socketUrl = `ws://127.0.0.1:${port}${path}`; } catch { /* starting */ }
  }
  assert.ok(socketUrl, 'Chrome started');
  const socket = await new Promise((resolve, reject) => {
    const ws = new WebSocket(socketUrl);
    ws.addEventListener('open', () => resolve(ws), { once: true });
    ws.addEventListener('error', () => reject(new Error('no connection to Chrome')), { once: true });
  });
  let next = 0;
  const waiting = new Map();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message); waiting.delete(message.id); }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++next;
    waiting.set(id, (message) => (message.error ? reject(new Error(method + ': ' + message.error.message)) : resolve(message.result)));
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  // Opens a page and waits until wanted() (a page expression) is true; returns run(expression) for that tab.
  async function open(who, path, { theme, width, height = 900, motion = 'reduce' }, wanted) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 500 }, sessionId);
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: motion }, { name: 'prefers-color-scheme', value: theme }] }, sessionId);
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('hirebridge-theme', '${theme}'); } catch {}` }, sessionId);
    await send('Page.navigate', { url: base(who) + path }, sessionId);
    const run = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)).result.value;
    let ready = false;
    for (let i = 0; i < 150 && !ready; i++) { await new Promise((resolve) => setTimeout(resolve, 100)); ready = await run(wanted).catch(() => false); }
    assert.ok(ready, `${who} ${path}: the page did not finish loading (${wanted})`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const press = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, sessionId); };
    return { run, press, close: () => send('Target.closeTarget', { targetId }) };
  }
  const segment = (track) => `(() => {
    const track = document.querySelector(${JSON.stringify(track)});
    if (!track || !track.getClientRects().length) return null;
    const on = track.querySelector('button[aria-pressed="true"]'), off = track.querySelector('button[aria-pressed="false"]');
    const t = getComputedStyle(track), b = getComputedStyle(on), box = track.getBoundingClientRect(), bbox = on.getBoundingClientRect();
    return { theme: document.documentElement.dataset.theme, track: t.backgroundColor, trackRound: parseFloat(t.borderTopLeftRadius) >= box.height / 2 - 1, border: t.borderTopWidth,
      thumb: b.backgroundColor, ink: b.color, thumbRound: parseFloat(b.borderTopLeftRadius) >= bbox.height / 2 - 1,
      offBackground: off ? getComputedStyle(off).backgroundColor : 'rgba(0, 0, 0, 0)' };
  })()`;
  const oneLine = `(() => {
    const lines = (node) => { const range = document.createRange(); range.selectNodeContents(node); return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size; };
    const bad = [];
    for (const tile of document.querySelectorAll('.s-band .d-kpi')) {
      for (const part of tile.querySelectorAll('dt, .d-num, .d-base, .d-split b')) if (part.textContent.trim() && (lines(part) > 1 || part.scrollWidth > part.clientWidth + 1)) bad.push(part.className || part.tagName, part.textContent.trim());
      for (const span of tile.querySelectorAll('.d-split span')) { const text = [...span.childNodes].find((n) => n.nodeType === 3); if (text && lines(text) > 1) bad.push('split label', text.textContent.trim()); }
    }
    for (const tile of document.querySelectorAll('.s-band .d-kpi')) if (tile.scrollWidth > tile.clientWidth + 1) bad.push('tile overflows', tile.textContent.trim());
    if (document.documentElement.scrollWidth > innerWidth) bad.push('page scrolls sideways');
    return { tiles: document.querySelectorAll('.s-band .d-kpi').length, bad };
  })()`;
  // The row of numbers moves sideways, so it cuts off what stands out of it: the ring of the keyboard has to fit inside.
  const ring = `(() => {
    const row = document.querySelector('.s-band'), tile = row.querySelector('.d-kpi');
    tile.focus();
    const [box, edge, look] = [tile.getBoundingClientRect(), row.getBoundingClientRect(), getComputedStyle(tile)];
    return { ring: look.outlineStyle, reach: parseFloat(look.outlineWidth) + parseFloat(look.outlineOffset), room: Math.min(box.top - edge.top, edge.bottom - box.bottom, box.left - edge.left) };
  })()`;
  let views = 0;
  // The chart of the dashboard is drawn after its buttons, so a busy computer needs this wait.
  const chart = `Boolean(document.querySelector('.c-range [aria-pressed="true"]') && document.querySelector('.c-act-body .d-empty, .c-act-body .c-bars li'))`;
  for (const theme of ['light', 'dark']) {
    // 1. The dashboard's range control is the model.
    const dash = await open('dan', '/dashboard', { theme, width: 1280 }, chart);
    const model = await dash.run(segment('.c-range'));
    assert.ok(model?.trackRound && model.thumbRound, `${theme}: the dashboard range control is a capsule`);
    assert.equal(model.theme, theme, 'the page uses the theme picked');
    // 3. Dan has sent nothing: the week chart says so.
    const empty = await dash.run(`({ message: document.querySelector('.c-act-body .d-empty')?.textContent.trim() || '', bars: document.querySelectorAll('.c-act-body .c-bars li').length })`);
    assert.match(empty.message, /No applications sent yet/, `${theme}: an empty week chart has a message`);
    await dash.close();
    const cara = await open('cara', '/dashboard', { theme, width: 1280 }, chart);
    const caraWeek = await cara.run(`document.querySelector('.c-act-body .d-empty')?.textContent.trim() || ''`);
    assert.match(caraWeek, /None sent this week/, `${theme}: a week with nothing sent has a message even with older applications`);
    await cara.close();
    views += 2;
    // 1. Each staff switch matches it.
    for (const [hash, track] of [['#pipeline', '.crm-seg'], ['#customers', '.cd-seg'], ['#workflow', '.wf-switch']]) {
      const staff = await open('owner', '/staff' + hash, { theme, width: 1280 }, `Boolean(document.querySelector('${track} [aria-pressed="true"]')?.getClientRects().length)`);
      const look = await staff.run(segment(track));
      assert.ok(look, `${theme} ${track}: shown`);
      assert.deepEqual({ track: look.track, trackRound: look.trackRound, thumb: look.thumb, ink: look.ink, thumbRound: look.thumbRound, offBackground: look.offBackground },
        { track: model.track, trackRound: true, thumb: model.thumb, ink: model.ink, thumbRound: true, offBackground: model.offBackground }, `${theme} ${track}: the same segmented control as the dashboard`);
      await staff.close();
      views++;
    }
    // 2. Staff stat tiles on one line.
    for (const width of [1280, 1440, 1700, 390]) {
      const staff = await open('owner', '/staff#today', { theme, width }, `document.querySelectorAll('.s-band .d-kpi').length > 5`);
      const result = await staff.run(oneLine);
      assert.deepEqual(result.bad, [], `${theme} ${width}px: a stat tile breaks onto two lines`);
      const seen = await staff.run(ring);
      assert.ok(seen.ring === 'solid' && seen.room >= seen.reach, `${theme} ${width}px: the ring of the keyboard around a stat tile is cut off: ${JSON.stringify(seen)}`);
      await staff.close();
      views++;
    }
    // Settings on a phone and on a wide window, each row open once: a reply template with a long name stays in its card and its fields stand
    // apart, a support day has its two times beside it, and the names of the sheets fit their list (QA 23 Dec 2026). Sizes only, so once.
    if (theme === 'light') for (const width of [390, 1280]) {
      const staff = await open('owner', '/staff#settings', { theme, width }, `Boolean(document.querySelector('#setting-support') && document.querySelector('#setting-export'))`);
      const fits = await staff.run(`(() => {
        const bad = [], box = (node) => node.getBoundingClientRect(), only = (id) => { for (const row of document.querySelectorAll('.set-list details.set-row')) row.open = row.id === id; };
        only('setting-templates');
        const card = document.querySelector('.crm-template'), name = card.querySelector('input');
        card.open = true; name.value = 'Donaudampfschifffahrtselektrizitaetenhauptbetriebswerkbaute'; name.dispatchEvent(new Event('input'));
        for (const node of card.querySelectorAll('*')) if (box(node).width && box(node).right > box(card).right) bad.push('template: ' + node.tagName + ' stands ' + Math.round(box(node).right - box(card).right) + 'px outside its card');
        const parts = [...card.children].filter((node) => box(node).height).map(box);
        for (let i = 1; i < parts.length; i++) if (parts[i].top - parts[i - 1].bottom < 8) bad.push('template: field ' + i + ' sticks to the one above it');
        only('setting-support');
        for (const day of document.querySelectorAll('.set-day')) { const middles = [...day.children].map((node) => (box(node).top + box(node).bottom) / 2); if (Math.max(...middles) - Math.min(...middles) > 3) bad.push('support: ' + day.textContent.trim() + ' takes two lines'); }
        only('setting-export');
        const pick = document.getElementById('export-sheet'), style = getComputedStyle(pick), pen = document.createElement('canvas').getContext('2d');
        pen.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
        const room = pick.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 16; // 16: the arrow
        for (const one of pick.options) if (pen.measureText(one.text).width > room) bad.push('export: "' + one.text + '" is cut off');
        if (document.documentElement.scrollWidth > innerWidth) bad.push('the page scrolls sideways');
        return { days: document.querySelectorAll('.set-day').length, bad };
      })()`);
      assert.deepEqual(fits, { days: 7, bad: [] }, `Settings at ${width}px`);
      await staff.close();
      views++;
    }
    // On a wide window two panels stand beside each other: no row in them is cut off, a call keeps room for its words beside its two buttons,
    // lines are as long as the words over them, and the map is as wide as its frame (QA 23 Dec 2026).
    if (theme === 'light') for (const width of [1440, 1920]) {
      const staff = await open('owner', '/staff#growth', { theme, width }, `Boolean(document.querySelector('#growth.is-active #funnel .growth-pair')?.getClientRects().length)`);
      const bad = await staff.run(`(async () => {
        const bad = [], wide = (selector) => document.querySelector(selector).getBoundingClientRect().width;
        document.getElementById('older-engine-fold').open = true; // the older engine is folded in Control
        for (const tab of ['growth', 'control', 'workflow']) {
          location.hash = tab;
          for (let i = 0; i < 40 && !(document.querySelector('#' + tab + '.is-active') && (tab !== 'control' || document.querySelector('#older-engine .d-hit') && document.getElementById('service-sources-summary').textContent)); i++) await new Promise((done) => setTimeout(done, 100));
          for (const line of document.querySelectorAll('#' + tab + ' .set-row > summary > .crm-summary')) if (line.scrollWidth > line.clientWidth + 1 && getComputedStyle(line).overflowX !== 'visible') bad.push(tab + ': "' + line.textContent + '" is cut off');
        }
        if (wide('#wf-stage') < document.getElementById('workflow-canvas').clientWidth - 1) bad.push('the map is ' + Math.round(wide('#wf-stage')) + 'px wide in a frame of ' + document.getElementById('workflow-canvas').clientWidth);
        location.hash = 'control'; await new Promise((done) => setTimeout(done, 300));
        for (const row of document.querySelectorAll('#older-engine .d-hit')) if (parseFloat(getComputedStyle(row).marginLeft) < 0 && getComputedStyle(row).clipPath === 'none') bad.push('engine: the line of "' + row.textContent.trim().slice(0, 30) + '" is longer than the others');
        location.hash = 'growth'; await new Promise((done) => setTimeout(done, 300));
        if (wide('#funnel .growth-pair > div') < 420) bad.push('growth: the calls have ' + Math.round(wide('#funnel .growth-pair > div')) + 'px');
        if (document.documentElement.scrollWidth > innerWidth) bad.push('the page scrolls sideways');
        return bad;
      })()`);
      assert.deepEqual(bad, [], `Growth, Engine and Workflow at ${width}px`);
      await staff.close();
      views++;
    }
    // The header gets lower once the page is scrolled and the page moves up by as much: after a small scroll the two went to and fro
    // for ever, about 30 times a second (QA 23 Dec 2026). The staff console and the dashboard share the header.
    if (theme === 'light') for (const [who, path, wanted] of [['owner', '/staff#settings', `Boolean(document.querySelector('#setting-export'))`],
      ['cara', '/dashboard', `Boolean(document.querySelector('.c-range [aria-pressed="true"]'))`]]) {
      const page = await open(who, path, { theme, width: 1280, height: 600 }, wanted); // low: the customer's Overview fits a window of 900 and would not scroll
      const still = await page.run(`(async () => {
        const wait = (ms) => new Promise((done) => setTimeout(done, ms)), header = document.querySelector('.c-top'), high = header.offsetHeight, trembles = [];
        let turns = 0;
        new MutationObserver((list) => { turns += list.length; }).observe(header, { attributeFilter: ['class'] });
        for (const to of [9, 12, 20, 40]) {
          scrollTo(0, 0); await wait(500); scrollTo(0, to); await wait(600);
          turns = 0; await wait(700);
          if (header.offsetHeight !== high) trembles.push('scrolled by ' + to + 'px: ' + header.offsetHeight + 'px high, was ' + high);
          if (turns) trembles.push('scrolled by ' + to + 'px: ' + turns + ' changes in 0.7 s');
        }
        const lower = header.classList.contains('is-scrolled'); // also says that the page was long enough to scroll
        scrollTo(0, 0); await wait(500);
        return { lower, back: !header.classList.contains('is-scrolled'), trembles };
      })()`);
      assert.deepEqual(still, { lower: true, back: true, trembles: [] }, `${who} ${path}: the page stands still after a small scroll`);
      await page.close();
      views++;
    }
  }
  // 4. A line of "For the firm" on Overview. It is pressed on its mark, just after its words and at its end. With motion, because only then a
  // pressed button moves.
  sql.prepare(`INSERT INTO funnel_leads (id, name, email, country, visa_type, target_role, blocker, recommended_service, score, consent_version, created_at, updated_at)
    VALUES ('l-4', 'Lead', 'lead@example.com', 'IE', 'Stamp 1G', 'Analyst', 'other', 'cv', 50, 'v1', ?, ?)`).run(old, old);
  const places = `(() => {
    const words = [...document.querySelectorAll('#cc-firm .d-action-link')].find((node) => /new lead/.test(node.textContent));
    const [line, text] = [words.closest('li').getBoundingClientRect(), words.getBoundingClientRect()];
    return [['its mark', line.left + 11, (line.top + line.bottom) / 2], ['after its words', text.right + 8, (text.top + text.bottom) / 2], ['its end', line.right - 6, (line.top + line.bottom) / 2]];
  })()`;
  for (const width of [1280, 390]) for (const at of [0, 1, 2]) {
    const today = await open('owner', '/staff#today', { theme: 'light', width, motion: 'no-preference' }, `[...document.querySelectorAll('#cc-firm .d-action-link')].some((node) => /new lead/.test(node.textContent))`);
    const [place, x, y] = (await today.run(places))[at];
    await today.press(x, y);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(await today.run('location.hash'), '#growth', `${width}px: a press on ${place} opens the line`);
    await today.close();
    views++;
  }
  // 5. A message that names somebody by a long address keeps its Undo on a phone.
  const address = 'siobhan.ni-dhomhnaill.marketing2026@student.universityofgalway.ie';
  sql.prepare(`INSERT INTO public_enquiries (id, reply_email, message, created_at) VALUES ('e-5', ?, 'Booked', ?)`).run(address, old);
  sql.prepare(`INSERT INTO intro_calls (id, enquiry_id, name, email, starts_at, duration_min, status, created_at, kind, assignee_email)
    VALUES ('c-5', 'e-5', ?, ?, ?, 30, 'booked', ?, 'intro', 'owner@example.com')`).run(address, address, new Date(Date.now() - 86400000).toISOString(), old);
  const showedUp = `[...document.querySelectorAll('#my-work button')].find((node) => node.textContent === 'Showed up')`;
  const phone = await open('owner', '/staff', { theme: 'light', width: 390 }, `Boolean(${showedUp})`);
  const [undo, message] = await phone.run(`(() => { ${showedUp}.click(); return ['.wk-undo', '.wk-toast'].map((name) => Math.round(document.querySelector(name).getBoundingClientRect().right)); })()`);
  assert.ok(undo < message && message <= 390, `390px: the Undo of a message about a long address is off the screen: it ends at ${undo}, the message at ${message}`);
  await phone.close();
  views++;
  socket.close();
  console.log(`ops look: one segmented control, stat tiles on one line, empty chart message, a line that opens wherever it is pressed, Undo in view; ${views} views in Chrome`);
} finally {
  over = true;
  chrome.kill();
  for (const server of Object.values(servers)) server.close();
  await new Promise((resolve) => setTimeout(resolve, 500));
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
