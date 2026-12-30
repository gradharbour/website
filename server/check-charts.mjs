import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// The graphs of Operations (dist/staff-charts.js) and the list each bar opens: the number of a bar is the length of its list. First what the server
// counts, then the same in a real Chrome at 1280 and at 390, with the order and the filters of the Pipeline that the graphs use.
// Synthetic people only. SLOW=900 slows the answers, WIDE=1 makes the letters wider.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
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
  async first() { return this.read().results[0] || null; }
  async all() { return this.read(); }
  async run() { return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin, GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32) };
const people = Object.fromEntries(['olga', 'anna', 'alf', 'bea'].map((id) => [id, { 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' }]));
const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
const later = (day, days) => new Date(Date.parse(day + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);
const monday = later(today, -((new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7)), now = new Date().toISOString();
let ip = 1;
async function get(path, status = 200, who = 'olga') {
  const response = await worker.fetch(new Request(origin + path, { headers: { origin, ...people[who], 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1) } }), env);
  const answer = await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(answer).slice(0, 300));
  return answer;
}

// ---------- Two customers, applications in five weeks from three places, and work of two people ----------
for (const [who, role, access] of [['anna', 'admin', ''], ['alf', 'bookings', 'applications'], ['bea', 'bookings', '']]) put('booking_access', { email: who + '@example.com', enabled: 1, role, access, updated_at: now });
for (const [id, name, lead] of [['ada', 'Ada Demo', 'anna@example.com'], ['ben', 'Ben Demo', null]]) {
  put('candidates', { id, email: id + '@example.com', created_at: later(today, -90) + 'T09:00:00.000Z', lead_email: lead });
  put('candidate_profiles', { candidate_id: id, name, location: 'Dublin', education_level: 'MSc', target_roles: 'Analyst', skills: 'SQL', employment_preferences: 'Full time', updated_at: now });
  put('customer_services', { id: 's-' + id, candidate_id: id, service: 'application-support', purchased_on: later(today, -80), expires_on: later(today, 80), note: '', granted_by: 'olga@example.com', granted_at: now, updated_by: 'olga@example.com', updated_at: now });
}
let changed = 0;
function sent(id, who, day, source, more = {}) {
  put('matches', { id: 'm-' + id, candidate_id: who, company: 'Company ' + id, role: 'Analyst', location: 'Dublin', url: 'https://jobs.example/' + id, notes: '', decision: 'approved', created_at: later(day, -1) + 'T09:00:00.000Z', source });
  put('applications', { id, match_id: 'm-' + id, status: 'submitted', notes: '', evidence_url: '', submitted_on: day, created_at: now, updated_at: new Date(Date.now() - 3600000 * (changed += 1)).toISOString(), ...more });
}
const wrote = (id, who, category, meeting = null) => put('application_updates', { id: 'u-' + id, application_id: id, candidate_id: who, source: 'team', category, received_at: now, added_by: 'anna@example.com', created_at: now, meeting_json: meeting && JSON.stringify(meeting) });
const week = (ago, days = 0) => later(monday, days - 7 * ago);
sent('now', 'ben', monday, 'linkedin'); //                                                      this week
sent('one-a', 'ada', week(1), 'linkedin'); sent('one-b', 'ada', week(1, 3), 'linkedin'); sent('one-c', 'ada', week(1, 6), 'company-site'); // last week, Monday to Sunday
sent('three-a', 'ada', week(3, 1), 'company-site', { status: 'interview', first_interview_at: now }); sent('three-b', 'ben', week(3, 6), null);
sent('seven', 'ben', week(7), 'linkedin'); sent('eight', 'ben', week(8, 6), 'linkedin'); //      the oldest week of the graph, and the Sunday before it
wrote('three-a', 'ada', 'interview', { start: later(today, 1) + 'T11:00:00.000Z', timeZone: 'Europe/Dublin' }); wrote('one-a', 'ada', 'info'); wrote('one-b', 'ada', 'received'); wrote('seven', 'ben', 'rejection'); // an answer, a receipt, and a no: a receipt is no answer
for (const [id, who, more] of [['t1', 'anna', {}], ['t2', 'anna', {}], ['t3', 'olga', {}], ['t4', null, {}], ['t5', 'olga', { status: 'done', done_at: now, done_by: 'anna@example.com' }], ['t6', 'olga', { status: 'done', done_at: now, done_by: 'olga@example.com' }]]) {
  put('staff_tasks', { id, title: 'Task ' + id, status: 'todo', priority: 'normal', assignee_email: who && who + '@example.com', due_on: today, created_by: 'olga@example.com', created_at: now, updated_at: now, ...more });
}
// An old message from the website that Anna answers today is on her column Done, so it is in her number too.
put('public_enquiries', { id: 'e-old', reply_email: 'visitor@example.org', customer_name: 'Vera Visitor', message: 'Do you help with visas?', created_at: later(today, -40) + 'T09:00:00.000Z', workflow_status: 'replied', replied_at: now, replied_by: 'anna@example.com' });

// ---------- 1. What the server counts is what the list holds ----------
const list = (asked) => get('/api/staff/overview?' + new URLSearchParams(asked));
const overview = await get('/api/staff/overview');
assert.deepEqual(overview.weeks.map(({ sent, answered }) => sent + ' ' + answered), ['1 1', '0 0', '0 0', '0 0', '2 1', '0 0', '3 1', '1 0']);
assert.deepEqual([overview.weeks[0].from, overview.weeks[7].from, overview.weeks[7].to], [week(7), monday, later(monday, 6)]);
for (const { from, to, sent: all, answered } of overview.weeks) for (const [reply, number] of [['', all], ['yes', answered], ['no', all - answered]]) {
  const { pipeline, pipelineTotal } = await list({ sent: from + '..' + to, ...(reply && { reply }) });
  assert.deepEqual([pipeline.length, pipelineTotal], [number, number], from + ' ' + reply);
}
const report = await get('/api/staff/reporting?' + new URLSearchParams({ from: week(3), to: today }));
assert.deepEqual(report.sources.map(({ name, sent, answered }) => [name, sent, answered]), [['linkedin', 3, 1], ['company-site', 2, 1], [null, 1, 0]]);
for (const { name, sent: all, answered } of report.sources) for (const [reply, number] of [['', all], ['yes', answered]]) {
  assert.equal((await list({ sent: week(3) + '..' + today, source: name || 'none', ...(reply && { reply }) })).pipelineTotal, number, name + ' ' + reply);
}
assert.deepEqual((await list({ customer: 'ada', reply: 'yes' })).pipeline.map(({ id }) => id).sort(), ['one-a', 'three-a'], 'two filters together');
for (const wrong of [{ sent: 'x' }, { sent: today }, { sent: today + '..' + later(today, -1) }, { sent: '2026-02-30..2026-03-01' }, { sent: today + '..' }, { reply: 'maybe' }, { source: 'x'.repeat(61) }]) await get('/api/staff/overview?' + new URLSearchParams(wrong), 422);
await get('/api/staff/overview?customer=nobody', 404);
for (const who of ['alf', 'bea']) { await get('/api/staff/overview?sent=' + today + '..' + today, 403, who); await get('/api/staff/reporting', 403, who); }
// The team: "finished today" of a person is their column Done on the board.
{
  const of = Object.fromEntries((await get('/api/staff/work/team')).people.map(({ email, open, done }) => [email.split('@')[0], [open, done || 0]]));
  assert.deepEqual([of.anna, of.olga], [[2, 2], [1, 1]], 'who ticked the task finished it, not who had it');
  const board = await get('/api/staff/work/board?person=anna@example.com');
  assert.deepEqual(board.columns.done.items.map(({ id }) => id).sort(), ['e-old', 't5']);
}
console.log('Passed the numbers: every week, every source and every person has the list it counts.');

// ---------- 2. The pages ----------
const browser = await openBrowser('charts', { worker, env, people });
if (!browser) { console.log('Skipped the screens of the graphs: no Chrome on this computer.'); process.exit(0); }
const start = async (who, path, shape) => {
  const page = await browser.open(who, path, shape);
  if (process.env.WIDE) await page.run("const wide = new CSSStyleSheet(); wide.replaceSync('* { letter-spacing: .45px !important; }'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, wide]; 1");
  return page;
};
const rows = (page) => page.run("[...document.querySelectorAll('#cc-pipeline tr[data-id]')].map((row) => row.dataset.id)");
const listIs = (page, ids, what) => page.until(`[...document.querySelectorAll('#cc-pipeline tr[data-id]')].map((row) => row.dataset.id).join() === '${ids}'`, what + ': ' + ids);
const said = (page) => page.run("new URL(location.href).searchParams.toString()");
const fits = async (page, css, phone) => {
  assert.equal(await page.run('document.documentElement.scrollWidth <= innerWidth'), true, css + ' scrolls sideways');
  if (phone) assert.deepEqual(await page.run(`[...document.querySelectorAll('${css} :is(button, summary, select)')].filter((node) => node.checkVisibility() && node.getBoundingClientRect().height < 43.5).map((node) => node.className + ' ' + node.textContent.slice(0, 40))`), [], 'too small for a finger');
};
try {
  for (const [size, shape] of Object.entries({ desk: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } })) {
    const phone = size === 'phone', W = '#cc-weeks', bar = (at) => `${W} .ch-plot li:nth-child(${at}) .ch-cell`;
    const page = await start('olga', '/staff#today', shape);
    // ---------- Overview ----------
    await page.sees(W + ' h2', 'Applications and answers by week');
    assert.equal(await page.text(W + ' .ch-keys'), '7 sent 3 answered');
    assert.equal(await page.text(W + ' .ch-says'), '1 sent this week, 3 last week');
    assert.equal(await page.run(`document.querySelectorAll('${W} .ch-plot li').length`), 8);
    assert.equal(await page.run(`document.querySelectorAll('${W} .ch-plot button').length`), 4, 'a week is one button, and a week at zero is none');
    assert.equal(await page.run(`document.querySelectorAll('${W} .ch-none').length`), 4, 'an empty week is a quiet mark');
    assert.equal(await page.text(W + ' .is-now .ch-label'), 'This week');
    assert.match(await page.run(`document.querySelector('${bar(7)}').getAttribute('aria-label')`), /^Week of .* · 3 sent · 1 answered · 33%\. Open the list$/);
    // Taller means more, and what is answered is a part of its column: a third of the three of last week. The bars grow in first.
    await page.run(`document.querySelector('${W} .ch-plot').scrollIntoView({ block: 'center' })`);
    await page.until(`!document.querySelector('${W} .is-waiting') && !document.querySelector('${W} .ch-plot').getAnimations({ subtree: true }).length`, 'the bars grew in');
    const tall = (css) => page.run(`[5, 7, 8].map((at) => document.querySelector('${W} .ch-plot li:nth-child(' + at + ') ${css}')?.getBoundingClientRect().height || 0)`);
    const [high, part] = [await tall('.ch-bar'), await tall('.ch-part')];
    assert.ok(high[1] > high[0] && high[0] > high[2] && high[2] > 10 && Math.abs(part[1] / high[1] - 1 / 3) < .02 && part[2] === 0, JSON.stringify([high, part]));
    await fits(page, W, phone);
    // The keyboard: one stop, then the arrows, Home and End.
    await page.quiet();
    await page.run(`document.querySelector('${W} .ch-plot button').focus()`);
    const at = () => page.run('document.activeElement.getAttribute("aria-label")');
    assert.equal(await page.run(`document.querySelectorAll('${W} .ch-plot button[tabindex="0"]').length`), 1);
    await page.press('ArrowRight'); assert.match(await at(), / · 2 sent · 1 answered/, 'over the empty weeks to the next one');
    await page.sees('.d-tip:not([hidden])', ' · 2 sent · 1 answered · 50%'); // it comes a moment after the key
    assert.match(await page.text('.d-tip:not([hidden])'), /^Week of .* · 2 sent · 1 answered · 50%$/, 'the small card for the keyboard');
    await page.run("dispatchEvent(new Event('resize'))"); // the address bar of a phone comes or goes
    assert.equal(await page.run("Boolean(document.querySelector('.d-tip:not([hidden])'))"), true, 'the small card stays when the page changes its height');
    await page.press('End'); assert.match(await at(), / · 1 sent · 0 answered/);
    await page.press('ArrowRight'); assert.match(await at(), / · 1 sent · 0 answered/, 'the last one stays');
    await page.press('ArrowLeft'); assert.match(await at(), / · 3 sent/);
    await page.press('Enter'); await listIs(page, 'one-a,one-b,one-c', 'Enter opens the week'); await page.run('history.back()'); await page.sees('#today.is-active');
    await page.run(`document.querySelector('${W} .ch-plot button').focus()`);
    await page.press('Home'); assert.match(await at(), / · 1 sent · 1 answered/);
    // The same numbers as a list.
    assert.equal(await page.run(`document.querySelector('${W} .ch-switch').getAttribute('aria-label')`), 'Show as a list: Applications and answers by week');
    await page.click(W + ' .ch-switch');
    await page.sees(W + ' .ch-scroll table');
    assert.deepEqual(await page.run(`[...document.querySelectorAll('${W} .ch-scroll tbody tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent).join(' '))`), ['1 1', '0 0', '0 0', '0 0', '2 1', '0 0', '3 1', '1 0']);
    await fits(page, W, phone);
    await page.click(`${W} .ch-scroll tbody tr:nth-child(7) td:nth-child(2) button`);
    await page.sees('#pipeline.is-active');
    await listIs(page, 'one-a,one-b,one-c', 'the three of last week, the answer that waits first');
    await page.run('history.back()');
    await page.sees('#today.is-active');
    await page.sees(W + ' .ch-scroll table'); // it stays a list until somebody turns it back
    await page.click(`${W} .ch-scroll tbody tr:nth-child(7) td:nth-child(3) button`);
    await listIs(page, 'one-a', 'the one with an answer');
    assert.equal(await said(page), new URLSearchParams({ sent: week(1) + '..' + week(1, 6), reply: 'yes' }).toString());
    await page.sees('#cc-pipeline tr[data-id="one-a"]', 'Answer to read');
    await page.click('#cc-pipeline .s-chips button', 'Answered');
    await listIs(page, 'one-a,one-b,one-c', 'without the filter "Answered"');
    await page.click('#cc-pipeline .s-chips button', 'Sent ');
    // The legend opens a part of the whole graph, and a press on a column its week.
    await page.goto('/staff#today');
    await page.sees(W + ' .ch-scroll table');
    await page.click(W + ' .ch-switch');
    for (const [press, ids] of [[() => page.click(W + ' .ch-key', 'answered'), 'three-a,one-a,seven'], [() => page.click(W + ' .ch-key', 'sent'), 'three-a,one-a,seven,now,one-b,one-c,three-b'], [() => page.click(bar(7)), 'one-a,one-b,one-c']]) {
      await page.sees(W + ' .ch-plot'); await press(); await listIs(page, ids, 'from the graph'); await page.run('history.back()'); await page.sees('#today.is-active');
    }
    if (!phone) { // the mouse: the small card at once, and the others go paler
      await page.run(`document.querySelector('${bar(7)}').scrollIntoView({ block: 'center' })`);
      const [x, y] = await page.run(`(() => { const box = document.querySelector('${bar(7)}').getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]; })()`);
      await page.wheel(x, y, 1);
      await page.sees('.d-tip', '3 sent · 1 answered · 33%');
      await page.until(`getComputedStyle(document.querySelector('${bar(5)} .ch-bar')).opacity === '0.45' && getComputedStyle(document.querySelector('${bar(7)} .ch-bar')).opacity === '1'`, 'the others go paler');
    }
    await page.goto('/staff#pipeline');
    // ---------- Pipeline: "Do first" on top, and every choice in the address ----------
    await listIs(page, 'three-a,one-a,seven,now,one-b,one-c,three-b,eight', 'do first: the interview tomorrow, the answers to read, then the newest change');
    assert.equal(await page.run("document.querySelector('#cc-sort').selectedOptions[0].text"), 'Do first');
    await page.pick('#cc-sort', 'oldest');
    await listIs(page, 'eight,seven,three-a,three-b,one-a,one-b,one-c,now', 'the oldest first');
    await page.click('#cc-pipeline button.cd-drop', 'Filters');
    await fits(page, '#cc-pipeline .cd-drop-box', phone);
    const rare = async (label, value) => { await page.run(`(() => { const box = [...document.querySelectorAll('#cc-pipeline .cd-drop-box label')].find((node) => node.firstChild.textContent === '${label}').querySelector('select'); box.value = '${value}'; box.dispatchEvent(new Event('change', { bubbles: true })); })()`); };
    await rare('Waiting for an answer', '14');
    await listIs(page, 'eight,three-b', 'two weeks without an answer');
    assert.equal(await page.run('document.querySelector("#cc-pipeline .cd-drop-box .cd-pop").matches(":popover-open")'), true, 'the box stays open for the next choice');
    await rare('Lead', 'none');
    await listIs(page, 'eight,three-b', 'and nobody leads them');
    assert.match(await page.text('#cc-pipeline button.cd-drop'), /Filters 2/);
    assert.equal(await said(page), 'sort=oldest&wait=14&lead=none');
    await page.reload();
    await listIs(page, 'eight,three-b', 'the address keeps the order and the filters');
    assert.equal(await page.run("document.querySelector('#cc-sort').value"), 'oldest');
    await page.goto('/staff?lead=anna%40example.com&score=none&sort=sent#pipeline');
    await listIs(page, 'one-c,one-b,one-a,three-a', 'the customers Anna leads');
    await page.goto('/staff?sort=nonsense&wait=3&score=x&sent=yesterday#pipeline');
    await listIs(page, 'three-a,one-a,seven,now,one-b,one-c,three-b,eight', 'what nobody knows is no filter');
    await fits(page, '#cc-pipeline .d-toolbar', phone);
    // ---------- The founder report ----------
    await page.goto('/staff#operations-reporting');
    await page.sees('#operations-reporting .ch', 'Answers by where the job was found');
    await page.run(`(() => { const [from, to] = document.querySelectorAll('#operations-reporting input[type=date]'); from.value = '${week(3)}'; to.value = '${today}'; from.form.requestSubmit(); })()`);
    await page.until("[...document.querySelectorAll('#operations-reporting .ch.is-lying .ch-plot li')].map((node) => node.innerText.replace(/\\s+/g, ' ').trim()).join() === 'linkedin 3 33% answered,company-site 2 50% answered,Not recorded 1 none answered'", 'the three sources');
    await fits(page, '#operations-reporting', phone);
    await page.click('#operations-reporting .ch.is-lying .ch-plot li:nth-child(3) button');
    await listIs(page, 'three-b', 'the one without a source');
    await page.sees('#cc-pipeline .s-chips', 'Found on: not recorded');
    // ---------- Team ----------
    await page.goto('/staff#my-work');
    await page.click('.wk-switch button', 'Team');
    const T = '#team-work .tw-graph';
    await page.sees(T + ' h3', 'Open and finished work');
    assert.deepEqual(await page.run(`[...document.querySelectorAll('${T} .ch-plot li')].map((node) => node.innerText.replace(/\\s+/g, ' ').trim())`), ['Without a person 1', 'Anna 2 2', 'Olga (you) 1 1'], 'somebody with nothing is not in it');
    assert.doesNotMatch(await page.text(T), /\b0\b/, 'nobody is told that they did nothing');
    await fits(page, T, phone);
    // Two things that hold nothing of each other stay two bars, each with its own list, under or beside the name.
    assert.deepEqual(await page.run(`(() => { const row = [...document.querySelectorAll('${T} .ch-plot li')][1], name = row.querySelector('.ch-label').getBoundingClientRect(), bars = [...row.querySelectorAll('button')].map((node) => node.getBoundingClientRect()); return [bars.length, bars[1].top >= bars[0].bottom, name.left <= bars[0].left + 1 && (name.bottom <= bars[0].top + 1 || name.right <= bars[0].left + 1), bars[0].width > row.getBoundingClientRect().width * .6]; })()`), [2, true, true, true]);
    await page.click(T + ' .ch-plot button[aria-label^="Anna"][aria-label*="finished"]');
    await page.until("document.querySelector('#work-board .wb-col[data-stage=done] .crm-col-count')?.textContent === '2'", 'the column Done of Anna');
    await page.sees('#work-board .wb-col[data-stage="done"]', 'Task t5');
    await page.click('.wk-switch button', 'Team');
    await page.click(T + ' .ch-plot button[aria-label^="Anna"][aria-label*="open"]');
    await page.sees('#my-work', 'Task t1');
    await page.sees('#my-work', 'Task t2');
    await page.gone('#my-work', 'Task t3');
    assert.deepEqual(page.problems, []);
    await page.close();
    // ---------- Applications and Bookings: no graph of a page they may not open ----------
    for (const who of ['alf', 'bea']) {
      const other = await start(who, '/staff#today', shape);
      await other.sees('.s-view.is-active');
      await other.quiet();
      assert.deepEqual(await other.run("[...document.querySelectorAll('.ch')].map((node) => node.textContent)"), [], who);
      assert.equal(other.requests.filter((line) => /api\/staff\/(overview|reporting|work\/team)/.test(line)).join(), '', who + ' asks for nothing they may not see');
      assert.deepEqual(other.problems, []);
      await other.close();
    }
  }
  // ---------- One week alone is a graph too, a thousand fits over its column, and only nothing at all is a sentence ----------
  sql.exec("DELETE FROM application_updates; DELETE FROM applications WHERE id NOT IN ('now')");
  const page = await start('olga', '/staff#today', { width: 390, height: 844 });
  await page.sees('#cc-weeks .ch-says', '1 sent this week, 1 more than last week');
  assert.equal(await page.run("document.querySelectorAll('#cc-weeks .ch-plot button').length"), 1);
  assert.equal(await page.run("matchMedia('(hover: none)').matches && document.querySelector('.d-tip:not([hidden])')"), null, 'no small card in the way of a finger');
  await page.click('#cc-weeks .ch-plot button');
  await listIs(page, 'now', 'the one of this week');
  sql.exec('DELETE FROM applications');
  await page.goto('/staff#today');
  await page.sees('#cc-weeks .ch-few', 'No application was sent in the last 8 weeks.');
  await page.run(`(async () => { const { chart } = await import('/staff-charts.js'); const box = document.querySelector('#cc-weeks');
    box.replaceChildren(chart({ id: 'thousand', title: 'A big week', parts: [{ name: 'Sent' }, { name: 'Answered' }], open: () => {}, rows: [7, 0, 0, 12, 300, 0, 640, 1000].map((sent, at) => ({ name: 'Week ' + at, label: '1' + at + ' Nov', n: [sent, at === 7 ? 1 : 0] })) }),
      chart({ id: 'single', title: 'One row', lying: true, parts: [{ name: 'Sent' }, { name: 'Answered' }], open: () => {}, rows: [{ name: 'A place with a very long name that never ends anywhere', n: [1000, 1000] }] })); })()`);
  await page.sees('#cc-weeks .ch-plot li:nth-child(8) b', '1,000');
  assert.deepEqual(await page.run("[...document.querySelectorAll('#cc-weeks .ch-lines span')].map((node) => node.textContent)"), ['500', '1,000']);
  assert.equal(await page.run("(() => { const [a, b] = [7, 8].map((at) => document.querySelector('#cc-weeks .ch-plot li:nth-child(' + at + ') b').getBoundingClientRect()), number = document.querySelector('#cc-weeks .ch-lines').getBoundingClientRect(); return b.right <= number.right && b.width > 20; })()"), true);
  assert.equal(await page.text('#cc-weeks .ch.is-lying .ch-share'), '100% answered');
  await fits(page, '#cc-weeks', true);
  assert.deepEqual(page.problems, []);
} finally { await browser.close(); }
console.log('Passed the graphs and the Pipeline in a real Chrome, at 1280 and at 390.');
