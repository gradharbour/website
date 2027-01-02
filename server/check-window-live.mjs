import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { faultsOf } from '../scripts/page-faults.mjs';
import { durable, seen, wires } from '../scripts/socket-stand-in.mjs';
import worker, { LiveLine } from '../dist/server/index.js';
import { packComputers } from './pack-computers.mjs';

// The whole way from a form on a computer of the team to a phone and back: the packed program with a real Chrome for a made-up customer, the website, and
// Operations on a "phone" in another Chrome. A question is answered on the phone and the form goes on. A human check is done by hand in the live view, and so is
// Submit: in front of a form, and at the end of one, from the email to Submit. An alert opens the right form, live and after a log-in (every button of the window "Your alerts": check-your-alerts.mjs). Fictional people and employers only, nothing leaves the computer. PICTURES=<folder> keeps pictures of every size.
const python = [process.env.PYTHON, ...(process.platform === 'win32' ? [join(process.env.USERPROFILE || '', '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'), 'python'] : ['python3', 'python'])].find((path) => {
  try { return path && execFileSync(path, ['-c', 'import sys; print(sys.version_info >= (3, 9))'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'True'; } catch { return false; }
});
if (!python) { if (process.env.CI) throw new Error('The live view needs Python: set PYTHON.'); console.log('Live view: skipped, there is no Python on this computer.'); process.exit(0); }
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const born = Date.now(), step = (what) => { if (process.env.TIMES) console.log(((Date.now() - born) / 1000).toFixed(1) + ' s: ' + what); };
const until = async (what, look, ms = process.env.QUICK ? 15000 : 60000) => {
  let last = '';
  for (const end = Date.now() + ms; Date.now() < end; await wait(120)) { try { const found = await look(); if (found) return found; } catch (error) { last = error.message; } }
  throw new Error('Waited too long: ' + (typeof what === 'string' ? what : await what()) + (last && '. ' + last));
};

// ---------- The website, with an owner and the computer of that owner ----------
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [], query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() { const prepared = sql.prepare(this.query); return prepared.columns().length ? { success: true, results: prepared.all(...this.args) } : { success: true, results: [], meta: prepared.run(...this.args) }; }
  first() { return this.read().results[0] || null; } all() { return this.read(); } run() { return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const pushes = [], strangers = [], telegram = [], mails = [];
globalThis.fetch = async (url, options) => { // nothing leaves the check
  if (String(url).startsWith('https://api.telegram.org/')) { telegram.push([String(url).split('/').pop(), JSON.parse(options.body)]); return Response.json({ ok: true, result: String(url).endsWith('getMe') ? { username: 'made_up_bot' } : true }); }
  if (String(url) === 'https://api.resend.com/emails') { mails.push(JSON.parse(options.body)); return Response.json({ id: 'e' }); }
  if (String(url).includes('/v1/turn/keys/')) return Response.json({ iceServers: [{ urls: ['stun:127.0.0.1:9'] }] });
  (String(url).startsWith('https://fcm.googleapis.com/') ? pushes : strangers).push(String(url));
  return new Response(null, { status: 201 });
};
const olga = { 'oai-authenticated-user-id': 'olga', 'oai-authenticated-user-email': 'olga@example.com' };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_RESEND_KEY: 're_' + 'a'.repeat(30), GRADHARBOUR_MAIL_FROM: 'updates@example.com', GRADHARBOUR_TURN_KEY_ID: 'k', GRADHARBOUR_TURN_TOKEN: 't', LINE: durable(LiveLine), BUCKET: { put() {}, get() { return null; }, delete() {} } };
// Windows shows a notification itself and Chrome then waits for it, so a test on Windows takes the ones that Chrome draws.
const phone = await openBrowser('live view', { worker, env, people: { olga, computer: {} }, flags: ['--disable-features=NativeNotifications,SystemNotifications'] });
if (!phone) { console.log('Live view: skipped, there is no Chrome on this computer.'); process.exit(0); }
// Until a live picture is there: both sides collect their addresses (2.5 s each) and the window asks Operations every 4 seconds, so 10 seconds can be too short.
const LINE = 30000;
const desk = await openBrowser('window of the computer', { worker, env, people: { computer: {} }, flags: ['--disable-features=WebRtcHideLocalIpsWithMdns'] }); // as the program opens it (desk.py, window)
const site = (base, path, data) => {
  const address = base + path;
  return new Promise((resolve, reject) => {
    const ask = request(address, { method: 'POST', headers: { origin: new URL(address).origin, 'content-type': 'application/json' } }, (answer) => { let text = ''; answer.on('data', (part) => { text += part; }); answer.on('end', () => (answer.statusCode < 300 ? resolve(JSON.parse(text)) : reject(new Error(answer.statusCode + ' ' + text)))); });
    ask.on('error', reject); ask.end(JSON.stringify(data));
  });
};

// ---------- The program, as a computer has it ----------
const folder = await mkdtemp(join(tmpdir(), 'gh-live-')), home = join(folder, 'home'), code = join(folder, 'code'), url = phone.base('computer'), key = 'gha_' + 'k'.repeat(43);
await writeFile(join(folder, 'app.zip'), packComputers().zip);
execFileSync(python, ['-m', 'zipfile', '-e', join(folder, 'app.zip'), code]);
const { line } = await site(phone.base('olga'), '/api/staff/computers/invites', { system: 'windows' });
const joined = await site(url, '/api/agent/join/' + line.match(/join\/([A-Za-z0-9_-]{43})\//)[1], { code: createHash('sha256').update(key).digest('hex'), label: 'Desk', app: 'v1' });
await mkdir(home); await mkdir(join(folder, 'keys'));
await writeFile(join(home, 'state.json'), JSON.stringify({ url, name: joined.name }));
await writeFile(join(folder, 'keys', joined.name + '.env'), `GRADHARBOUR_URL=${url}\nGRADHARBOUR_AGENT_KEY=${key}\n`);
// The AI knows nothing here, so that every question goes to a person.
await writeFile(join(folder, 'start.py'), `import json, pathlib, sys
sys.path[:0] = [sys.argv[1]]
import desk
desk.pc.keys = lambda: pathlib.Path(sys.argv[2])
desk.webbrowser.open = desk.pc.launch = lambda *words: True      # nothing opens on this computer
desk.Here.proven = lambda self, d: self.program("form_answers.py", "check", stdin=json.dumps({**d, "text": "".join(f"[{n}]\\nAnswer: Unknown\\nProof: \\n" for n in range(1, len(d["questions"]) + 1))}), timeout=120)[1]
desk.pilot.Pilot.steps = lambda self, *page: {"none": "Nobody is logged in to an AI here"}
sys.exit(desk.main(True, False))
`);
const child = spawn(python, ['-X', 'utf8', join(folder, 'start.py'), join(code, 'gradharbour'), join(folder, 'keys')], { stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, NODE_OPTIONS: '', GRADHARBOUR_HOME: home, GRADHARBOUR_HEADLESS: '1', GRADHARBOUR_MOST: '6', PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' } });
const over = new Promise((resolve) => { child.on('exit', resolve); });

try {
  const address = JSON.parse((await createInterface({ input: child.stdout })[Symbol.asyncIterator]().next()).value).url;
  const there = await desk.open('computer', '/robots.txt', { width: 1536, height: 780, phone: false });
  await there.ask('Page.navigate', { url: address });
  await there.sees('[data-room="cv"] .slot', 'Eva Example');
  // A hand moves between two presses, and the rooms count on it: when another job came under a pointer at rest, a press in the same half second does not count. Nor does one in the first half second of the page.
  const press_ = there.click; there.click = async (css, text) => { await there.ask('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 }); await press_(css, text); };
  await there.until('performance.now() > 600');
  const job = (role) => there.run(`(({ state, note, tab, typed, watch, steps }) => ({ state, note, tab, watch: [...watch.keys()], typed: [...typed.values()].map((t) => [t.label, t.value, t.by]), steps: steps.map((s) => s.text) }))(applyjet.jobs().find((j) => j.id === 'practice-eva/${role}'))`);
  // Through the rooms, as a person does: a job that was only found gets its CV first, and after Approve its form begins by itself.
  const card = (room, role) => `[data-room="${room}"] [data-job="practice-eva/${role}"]`;
  const start = async (role) => {
    if (await there.run(`Boolean(document.querySelector('.form-view')?.checkVisibility())`)) await there.click('.form-head [aria-label="Back to all customers"]');
    // A job that moves under the pointer in this very moment: such a press does not count (dist/staff-app-rooms.js), and a person presses again.
    const asks = () => there.run(`[...document.querySelectorAll(${JSON.stringify(card('found', role) + ' button')})].some((one) => one.textContent.includes('Write a CV'))`);
    for (let n = 0; n < 4 && await asks(); n += 1) { await there.click(card('found', role) + ' button', 'Write a CV'); for (let look = 0; look < 8 && await asks(); look += 1) await wait(250); }
    await there.click(card('cv', role) + ' button', 'Approve');
  };
  const inForm = (tab, expression) => there.run(`(async () => { const { cdpClient, browserPage, browserEval } = await import('/engine.js'), { line } = await import('/work.js');
    const cdp = cdpClient(line('practice-eva')); try { return await browserEval(cdp, (await browserPage(cdp, ${JSON.stringify(tab)})).sessionId, ${JSON.stringify(expression)}); } finally { await cdp.close(); } })()`);
  const shown = async (role, state) => until(async () => role + ' ' + state + ': ' + JSON.stringify(await job(role)), async () => { const one = await job(role); return one.state === state && one; });
  const pictures = process.env.PICTURES; if (pictures) await mkdir(pictures, { recursive: true });
  const picture = async (page, name) => { if (pictures) await writeFile(join(pictures, name + '.png'), Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  step('open');

  // ---------- A question: asked on the computer, answered on the phone ----------
  await start('juniper-lane');
  await shown('juniper-lane', 'ask');
  const page = await phone.open('olga', '/staff#apply-queue', { width: 390, height: 844 });
  const CARD = '#apply-queue .fw .fq-card', cardOf = (company) => page.run(`[...document.querySelectorAll('${CARD}')].find((one) => one.textContent.includes('${company}'))?.dataset.form`);
  const juniper = `${CARD}[data-form="${await until('the form on the phone', () => cardOf('Juniper Lane'))}"]`;
  assert.match(await page.text(juniper + ' summary'), /Juniper Lane.*Eva Example · Marketing Executive.*Practice.*Has a question/);
  await page.sees(juniper + ' .fq-form', 'Which email marketing tools have you used?');
  step('on the phone');
  await picture(page, 'question-phone');
  assert.equal(await page.run(`document.querySelector('${juniper} button[type=submit]').disabled`), true, 'nothing goes back before every question has an answer');
  const box = (words) => page.run(`[...document.querySelectorAll('${juniper} label.fq-ask')].find((one) => one.textContent.includes('${words}')).querySelector('input, textarea').name`);
  await page.click(juniper + ' .fq-options label', 'No');
  await page.type(`${juniper} [name="${await box('Postcode')}"]`, 'D02 X285');
  await page.type(`${juniper} [name="${await box('Which email marketing tools')}"]`, 'Mailchimp');
  await page.click(juniper + ' button', 'Save and go on');
  const done = await shown('juniper-lane', 'ready');
  assert.deepEqual([await inForm(done.tab, 'window.filled().tools'), done.typed.find(([label]) => /marketing/.test(label)).slice(1)], ['Mailchimp', ['Mailchimp', 'Operations']], 'the answer stands in the form, and the window says where it came from');
  await page.sees(juniper + ' summary', 'Ready to submit');
  step('answered');

  // ---------- A human check: by hand, in the live view on the phone ----------
  await start('kestrel-bay');
  const stuck = await shown('kestrel-bay', 'you');
  const kestrel = `${CARD}[data-form="${await until('the human check on the phone', () => cardOf('Kestrel Bay'))}"]`;
  await page.sees(kestrel + ' summary', 'Needs a person');
  if (!await page.run(`document.querySelector('${kestrel}').open`)) await page.click(kestrel + ' summary');
  await picture(page, 'human-check-phone');
  // By the link of an alert. login.js keeps the place while the person logs in (check-email-login.mjs), and then the form is there, live.
  await page.run(`sessionStorage.setItem('gh-place-staff', '#apply-queue?live=${await cardOf('Kestrel Bay')}')`);
  await page.goto('/staff');
  await page.until(`document.querySelector('.ll canvas')?.width > 300 && document.querySelector('.ll-over').hidden`, 'the live picture', LINE);
  assert.equal(await page.run('location.hash'), '#apply-queue', 'the link did its work: loading the page again does not open the form a second time');
  assert.deepEqual((await job('kestrel-bay')).watch, ['olga'], 'the computer says who looks');
  await there.sees('.seen', 'olga looks at the form of Kestrel Bay live');
  step('live');
  // Where something of the page stands in the picture on the phone. The page there and the picture here slide under a finger, as a person does it, until it is in sight.
  let tab = stuck.tab;
  const stands = (css) => inForm(tab, `(({ left, top, width, height }) => ({ x: (left + width / 2) / innerWidth, y: (top + height / 2) / innerHeight }))(document.querySelector('${css}').getBoundingClientRect())`);
  const finger = (type, y) => page.ask('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: 195, y }] });
  const slide = async (from, to) => { await finger('touchStart', from); for (let n = 1; n <= 8; n += 1) { await finger('touchMove', from + (to - from) * n / 8); await wait(30); } await finger('touchEnd'); await wait(600); };
  const spot = async (css) => {
    let at = await stands(css);
    for (let n = 0; n < 9 && (at.y < 0.04 || at.y > 0.96); n += 1) { await slide(...(at.y > 0.96 ? [620, 240] : [240, 620])); at = await stands(css); }
    const { x, y } = at;
    assert.ok(y > 0 && y < 1, css + ' does not come into the picture: ' + y);
    return page.run(`(() => { const stage = document.querySelector('.ll-stage'), canvas = stage.querySelector('canvas');
      stage.scrollLeft = ${x} * canvas.clientWidth - stage.clientWidth / 2; stage.scrollTop = ${y} * canvas.clientHeight - stage.clientHeight / 2;
      const box = canvas.getBoundingClientRect(); return { x: box.left + ${x} * box.width, y: box.top + ${y} * box.height }; })()`);
  };
  const tap = async (css) => { const at = await spot(css); await page.ask('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }); await page.ask('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); };
  const fits = `(() => { const wide = innerWidth, out = [], all = [...document.querySelectorAll('.ll, .ll *')].filter((x) => x.checkVisibility() && !x.matches('canvas, .ll-dot'));
    for (const x of all) { const r = x.getBoundingClientRect(); if (r.right > wide + 1 || r.left < -1 || r.bottom > innerHeight + 1 || r.top < -1) out.push(x.tagName + '.' + x.className + ' stands out: ' + [r.left, r.top, r.right, r.bottom].map(Math.round)); }
    for (const x of document.querySelectorAll('.ll button')) if (x.checkVisibility() && (x.getBoundingClientRect().height < 34 || x.scrollWidth > x.clientWidth + 1)) out.push('button ' + x.textContent);
    if (document.querySelector('.ll-stage').clientHeight < 190) out.push('the picture has ' + document.querySelector('.ll-stage').clientHeight + ' px');
    if (/undefined|null|NaN|object Object/.test(document.querySelector('.ll').innerText)) out.push('a word that no person writes');
    return out; })()`;
  const SIZES = { phone: [390, 844], 'phone-sideways': [844, 390], ipad: [820, 1180], 'ipad-sideways': [1180, 820], tablet: [1024, 768], small: [320, 640], computer: [1366, 768] };
  const resize = async ([width, height], scheme = 'light') => {
    await page.ask('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    await page.ask('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: scheme }] });
    await wait(200);
  };
  assert.equal(await page.text('.ll-help'), 'The page asks whether you are human. Do it here in the picture. The form goes on by itself.');
  for (const [name, size] of Object.entries(SIZES)) for (const scheme of ['light', 'dark']) {
    await resize(size, scheme);
    assert.deepEqual(await page.run(fits), [], 'live view, ' + name + ', ' + scheme);
    assert.equal(await page.run("document.querySelector('.ll-stage').scrollTop"), 0, 'after turning to ' + name + ' the top of the form is still in sight');
    if (scheme === 'light' || name === 'phone') await picture(page, 'live-' + name + '-' + scheme);
  }
  await resize(SIZES.phone);
  step('live sizes');
  assert.equal(await inForm(stuck.tab, "document.getElementById('form').hidden"), true, 'only a person does the human check');
  await tap('#human');
  await shown('kestrel-bay', 'ready'); // it goes on by itself
  await page.sees('.ll-state', 'Ready to submit');
  step('human check done');
  // What a person types on the phone stands in the form on the computer.
  await tap('[name=full]');
  await until('the box', () => inForm(stuck.tab, "document.activeElement?.name === 'full'"));
  await page.type('.ll-words', ' Jr');
  await page.click('.ll-foot button', 'Type it');
  assert.equal(await until('the typed words', () => inForm(stuck.tab, "/Jr/.test(window.filled().full) && window.filled().full")), 'Eva Example Jr');
  for (let n = 0; n < 3; n += 1) await page.click('.ll-foot button', 'Delete');
  await until('the deleted letters', () => inForm(stuck.tab, "window.filled().full === 'Eva Example'"));
  // A password goes in at the computer only.
  await inForm(stuck.tab, "Object.assign(document.querySelector('[name=full]'), { type: 'password' })");
  await page.type('.ll-words', 'secret'); await page.click('.ll-foot button', 'Type it');
  await page.until("/never here/.test(document.querySelector('.ll-help').textContent)", 'no password from a phone');
  assert.equal(await inForm(stuck.tab, "document.querySelector('[name=full]').value"), 'Eva Example');
  await inForm(stuck.tab, "Object.assign(document.querySelector('[name=full]'), { type: 'text' })");
  await picture(page, 'live-ready-phone');
  await tap('button[type=submit]'); // Submit, by a person, on the phone
  await shown('kestrel-bay', 'sent');
  await page.until("/Sent/.test(document.querySelector('.ll-help').textContent)", 'Sent, on the phone');
  await page.click('.ll-top button', 'Close');
  await until('the end of the look', async () => !(await job('kestrel-bay')).watch.length);
  assert.equal((await job('juniper-lane')).state, 'ready', 'the other form was not sent');
  step('sent');

  // ---------- The whole way: the email, its button, the form live, the human check at its end, Submit ----------
  await start('larkspur-mills');
  ({ tab } = await shown('larkspur-mills', 'ready'));
  const LONG = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 minute')", answer = "document.querySelector('[name=g-recaptcha-response]').value";
  await until('the form at the website', () => sql.prepare("SELECT 1 FROM window_forms WHERE company = 'Larkspur Mills' AND state = 'ready'").get());
  // It waits longer than a moment. The forms before it were written about long ago, however slow this computer is: they would stand in the same email else, and the day has its number of them.
  sql.exec(`UPDATE window_forms SET state_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-20 minutes'), mailed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-19 minutes');
    UPDATE window_forms SET state_at = ${LONG}, mailed_at = NULL WHERE company = 'Larkspur Mills'; UPDATE staff_alerts SET mails = 0`);
  const mail = await until('the email', () => mails.find(({ subject }) => /Larkspur/.test(subject)));
  assert.deepEqual([mail.to, mail.subject], [['olga@example.com'], 'Practice, Larkspur Mills: the form is filled in, its human check is left']);
  const button = new URL(mail.html.match(/href="([^"]+#form\/[^"]+)"/)[1]);
  assert.equal(button.pathname, '/staff/app', 'it opens in the ApplyJet app');
  await page.run(`sessionStorage.setItem('gh-place-app', ${JSON.stringify(button.hash)})`); // as login.js keeps it during the log-in
  await page.goto('/staff/app');
  await page.until(`document.querySelector('.ll canvas')?.width > 300 && document.querySelector('.ll-over').hidden`, 'the form of the email, live', LINE);
  assert.equal(await page.text('.ll-help'), 'Filled in. Read it, do the human check, then press Submit yourself. Both here in the picture. A tick is good for about two minutes.');
  assert.deepEqual([await inForm(tab, 'window.filled().full'), await inForm(tab, answer)], ['Eva Example', ''], 'filled in, and the check is left to a person');
  await tap('button[type=submit]');
  await until('the words of the employer', () => inForm(tab, "!document.getElementById('first').hidden"));
  assert.equal((await job('larkspur-mills')).state, 'ready', 'without the check nothing goes out');
  await tap('gh-human iframe');
  await until('the tick, in the frame of another site', () => inForm(tab, answer));
  await wait(700); await picture(page, 'live-last-check-phone');
  await tap('button[type=submit]');
  await shown('larkspur-mills', 'sent');
  await page.until("/Sent/.test(document.querySelector('.ll-help').textContent)", 'Sent, on the phone');
  await page.click('.ll-top button', 'Close');
  step('from the email to Submit');
  await page.goto('/staff#apply-queue'); await page.until(`document.querySelector('${juniper} summary')?.checkVisibility()`, 'Operations again');

  // ---------- The person at the computer ends a look. A job site is never shown. ----------
  await page.click(juniper + ' summary').catch(() => {});
  if (!await page.run(`document.querySelector('${juniper}').open`)) await page.click(juniper + ' summary');
  // The first try does not work: it says why, and the second begins from the start.
  await page.run("(() => { const real = window.fetch; window.fetch = (path, more) => (String(path).includes('/looks/') ? (window.fetch = real, Promise.resolve(Response.json({ no: 'This form has no page open just now.' }))) : real(path, more)); })()");
  await page.click(juniper + ' button', 'See it live');
  await page.sees('.ll-over', 'no page open just now');
  await picture(page, 'live-again-phone');
  assert.deepEqual(await page.run(fits), [], 'live view with Try again');
  await page.click('.ll-news button', 'Try again');
  await page.until(`document.querySelector('.ll canvas')?.width > 300 && document.querySelector('.ll-over').hidden && !document.querySelector('.ll-news button').checkVisibility()`, 'the second live picture', LINE);
  await there.click('.seen button', 'End it');
  await page.until("/has ended/.test(document.querySelector('.ll-over').textContent)", 'the end, on the phone');
  await page.click('.ll-top button', 'Close');
  assert.deepEqual(seen.length, 0, 'where the direct line stands, no picture goes over the server');
  step('the direct line');
  // Mobile data: no direct line. Neither side hears an address of the other one, and the look goes over our server, which can read nothing of it.
  await page.run(`(() => { const all = RTCPeerConnection.prototype, real = all.setRemoteDescription, mine = Object.getOwnPropertyDescriptor(all, 'localDescription').get, bare = (sdp) => sdp.replace(/a=candidate.*\\r\\n/g, '');
    all.setRemoteDescription = function (one) { return real.call(this, { ...one, sdp: bare(one.sdp) }); };
    Object.defineProperty(all, 'localDescription', { configurable: true, get() { const one = mine.call(this); return one && { type: one.type, sdp: bare(one.sdp) }; } }); })()`);
  const pictured = "document.querySelector('.ll canvas')?.width > 300 && document.querySelector('.ll-over').hidden";
  await page.click(juniper + ' button', 'See it live');
  await page.until(pictured, 'the picture over our server', LINE);
  await picture(page, 'live-over-the-server-phone');
  const form = tab = (await job('juniper-lane')).tab, types = async (text) => {
    await tap('[name=full]'); await until('the box', () => inForm(form, "document.activeElement?.name === 'full'"));
    await page.type('.ll-words', text); await page.click('.ll-foot button', 'Type it'); await until('the typed words', () => inForm(form, `window.filled().full.includes(${JSON.stringify(text)})`));
  };
  await types(' over the server');
  assert.ok(wires.size >= 2, 'one line for each side');
  assert.ok(seen.length > 4 && seen.some((one) => one.length > 5000), 'the picture went this way');
  assert.ok(!seen.some((one) => one.includes('"t"') || one.includes('over the server') || one.includes(Buffer.from([0xff, 0xd8, 0xff]))), 'and the server could read none of it');
  step('over the server');
  // The line breaks, as between two networks: the look comes back by itself, and the hand works as before.
  for (const one of [...wires]) one.destroy();
  await page.until("/line broke/.test(document.querySelector('.ll-over').textContent)", 'the broken line is told');
  await page.until(pictured, 'the picture again, without a press', LINE);
  await types(' again');
  await until('one look, not two', async () => (await job('juniper-lane')).watch.length === 1 && wires.size === 2);
  await there.click('.seen button', 'End it');
  await page.until("/has ended/.test(document.querySelector('.ll-over').textContent)", 'the end over the server');
  await wait(1500); assert.ok(await page.run("/has ended/.test(document.querySelector('.ll-over').textContent)"), 'what was ended there does not come back');
  await page.click('.ll-top button', 'Close'); await until('no line is left', () => !wires.size);
  step('the line broke and came back');
  assert.deepEqual(await there.run(`(async () => {
    const { lookAt, gathered } = await import('/look.js'), asked = [], heard = [], peer = new RTCPeerConnection(), channel = peer.createDataChannel('look');
    channel.onmessage = ({ data }) => heard.push(typeof data === 'string' ? JSON.parse(data).t : 'picture');
    const cdp = { async send(method) { asked.push(method); return method === 'Target.attachToTarget' ? { sessionId: 's' } : method === 'Target.getTargets' ? { targetInfos: [{ targetId: 't', type: 'page' }] }
      : method === 'Runtime.evaluate' ? { result: { value: { w: 800, h: 600, url: 'https://ie.linkedin.com/jobs/view/1', title: 'x' } } } : {}; } };
    await peer.setLocalDescription(await peer.createOffer()); await gathered(peer);
    const sdp = await lookAt({ tab: 't', state: 'you', note: '', help: '' }, { offer: peer.localDescription.sdp, by: 'x' }, [], { watched() {}, tab: (job, work) => work(cdp, 't'), start() {} });
    await peer.setRemoteDescription({ type: 'answer', sdp });
    for (let n = 0; n < 100 && !heard.includes('hidden'); n += 1) await new Promise((done) => setTimeout(done, 100));
    channel.send(JSON.stringify({ t: 'tap', x: 0.5, y: 0.5 })); await new Promise((done) => setTimeout(done, 1300)); peer.close();
    return [heard.includes('hidden'), heard.includes('picture'), asked.some((one) => /Input|captureScreenshot/.test(one))]; })()`), [true, false, false], 'LinkedIn is neither shown nor touched');
  // An owner switches real customers off: the window stops its forms and ends the looks at them.
  assert.deepEqual(await there.run(`(async () => {
    const { link } = await import('/link.js'), real = window.fetch, said = [], watch = new Map([['olga', () => said.push('look ended')]]);
    const calls = []; // and as long as a form is under way, the computer is asked to stay awake
    const job = { id: 'x/made-up-1', role: 'made-up-1', person: 'x', company: 'x', title: 'x', state: 'work', note: '', asks: [], watch };
    window.fetch = (path, more) => (path === '/link' && more.body.includes('made-up-1') ? (calls.push(JSON.parse(more.body).awake), Promise.resolve(Response.json({ on: true, live: false, refused: [], answers: [], looks: [] }))) : real(path, more));
    link({ all: () => [job], pause: ([one]) => { said.push('stopped ' + one.role); one.state = 'new'; }, note() {}, answer() {} }, { names: () => 'x', practice: () => false, changed() {} });
    for (let n = 0; n < 100 && said.length < 2; n += 1) await new Promise((done) => setTimeout(done, 100));
    window.fetch = real; return [...said, ...calls]; })()`), ['stopped made-up-1', 'look ended', true]);
  // Only one of two customers: the form of that one stops, the other goes on.
  assert.deepEqual(await there.run(`(async () => {
    const { link } = await import('/link.js'), real = window.fetch, said = [];
    const jobs = ['made-up-2', 'made-up-3'].map((role) => ({ id: 'x/' + role, role, person: role, company: 'x', title: 'x', state: 'work', note: '', asks: [], watch: new Map([['olga', () => said.push('look at ' + role + ' ended')]]) }));
    window.fetch = (path, more) => (path === '/link' && more.body.includes('made-up-2') ? Promise.resolve(Response.json({ on: true, live: true, refused: [{ form: 'made-up-2', why: 'Off.' }], answers: [], looks: [] })) : real(path, more));
    link({ all: () => jobs, pause: ([one]) => { said.push('stopped ' + one.role); one.state = 'new'; }, note: (one, text) => said.push(one.role + ': ' + text), answer() {} }, { names: () => 'x', practice: () => false, changed() {} });
    for (let n = 0; n < 100 && said.length < 3; n += 1) await new Promise((done) => setTimeout(done, 100));
    window.fetch = real; return [...said, jobs[1].state]; })()`), ['made-up-2: Operations: Off.', 'stopped made-up-2', 'look at made-up-2 ended', 'work']);
  step('ended');

  // ---------- An alert ----------
  await start('brindlewick');
  const waits = await shown('brindlewick', 'ask');
  assert.ok(waits.note);
  await page.ask('Browser.grantPermissions', { permissions: ['notifications'], origin: phone.base('olga') });
  // Google's part has a stand-in: this Chrome gets an address, and the alert is handed to it below.
  await page.ask('Page.addScriptToEvaluateOnNewDocument', { source: `let kept = null; PushManager.prototype.getSubscription = async () => kept;
    PushManager.prototype.subscribe = async (options) => { globalThis.pushKey = options.applicationServerKey.length; return kept = { endpoint: 'https://fcm.googleapis.com/fcm/send/made-up', unsubscribe: async () => { kept = null; return true; } }; };` });
  await page.reload();
  const brindle = await until('the third form on the phone', () => cardOf('Brindlewick'));
  await page.click('.fw-head button', 'Your alerts');
  await page.click('.ph button', 'Turn on here');
  await page.sees('.ph', 'Alerts are on');
  assert.equal(await page.run('pushKey'), 65);
  // The bot, once for everybody, and then her own Telegram. What the bot says to the server is done by hand here. Every button of this window: check-your-alerts.mjs.
  await page.click('.ph button', 'Set it up'); await page.type('#ph-token', '123456789:' + 'Ab_-'.repeat(9)); await page.click('.ph-bot button', 'Save');
  await page.sees('.ph', 'The bot @made_up_bot is ready');
  await page.click('.ph button', 'Connect Telegram'); await page.sees('.ph', 'press Start there');
  const linked = new URL(await page.run("document.querySelector('.ph a').href")).searchParams.get('start'), secret = telegram.find(([method]) => method === 'setWebhook')[1].secret_token;
  await page.run(`fetch('/api/telegram/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': '${secret}' }, body: JSON.stringify({ message: { chat: { id: 5, type: 'private', first_name: 'Olga' }, text: '/start ${linked}' } }) }).then((one) => one.json())`);
  await page.sees('.ph', 'Telegram is connected'); assert.match(await page.run(`document.querySelector('.ph [data-way="telegram"] .cd-ws-sub').textContent`), /^To Olga, since/);
  await page.click('.ph summary', 'The bot for everybody');
  const wide = `(() => { const out = [], wide = innerWidth; if (document.documentElement.scrollWidth > wide) out.push('the page slides sideways');
    for (const x of document.querySelectorAll('.fw *, .ph *')) if (x.checkVisibility() && !x.closest('svg') && x.getClientRects().length) { const r = x.getBoundingClientRect(); if (r.right > wide + 1 || r.left < -1) out.push(x.tagName + '.' + x.className + ' stands out: ' + Math.round(r.left) + ' ' + Math.round(r.right)); }
    for (const x of document.querySelectorAll('.fw button, .ph button')) if (x.checkVisibility() && x.scrollWidth > x.clientWidth + 1) out.push('button ' + x.textContent);
    if (/undefined|null|NaN|object Object/.test([...document.querySelectorAll('.fw, .ph')].map((x) => x.innerText).join())) out.push('a word that no person writes');
    return out.slice(0, 5); })()`;
  for (const [name, size] of Object.entries(SIZES)) for (const scheme of ['light', 'dark']) {
    await resize(size, scheme);
    assert.deepEqual([...await page.run(wide), ...await page.run(faultsOf('.ph'))], [], 'alerts, ' + name + ', ' + scheme);
    if (scheme === 'light') await picture(page, 'alerts-' + name);
  }
  await resize(SIZES.phone);
  await page.press('Escape');
  await page.gone('.ph');
  for (const [name, size] of Object.entries(SIZES)) for (const scheme of ['light', 'dark']) {
    await resize(size, scheme);
    await page.run(`document.querySelector('.fw').scrollIntoView()`);
    assert.deepEqual(await page.run(wide), [], 'forms, ' + name + ', ' + scheme);
    if (scheme === 'light' || name === 'ipad') await picture(page, 'forms-' + name + '-' + scheme);
  }
  await resize(SIZES.phone);
  step('sizes');
  // The form waits longer than a moment: the server sends, and the phone shows what it is about, without the name of the customer.
  pushes.length = 0;
  sql.exec("UPDATE window_forms SET told_at = NULL, state_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 minute') WHERE company = 'Brindlewick'; UPDATE window_forms SET told_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-10 minutes'), state_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE company <> 'Brindlewick'");
  await until('the alert', () => pushes.length === 1);
  const registrationId = await page.registration();
  await page.ask('ServiceWorker.deliverPushMessage', { origin: phone.base('olga'), registrationId, data: '' });
  const alert = await until('the words of the alert', () => page.run("navigator.serviceWorker.getRegistration('/staff').then((one) => one.getNotifications()).then((all) => all.map((one) => ({ title: one.title, body: one.body, url: one.data.url })))").then((all) => all[0]));
  assert.match(alert.title, /^(\d forms wait for a person|Brindlewick asks something)$/);
  assert.match(alert.body, /Brindlewick|Open it and answer/);
  assert.doesNotMatch(JSON.stringify(alert), /Eva/);
  assert.equal(alert.url, '/staff/app#form/' + brindle);
  const message = await until('the message on Telegram', () => telegram.find(([method]) => method === 'sendMessage')?.[1]);
  assert.deepEqual([message.chat_id, message.text, message.reply_markup.inline_keyboard[0][0].url.split('/staff')[1]], ['5', 'Brindlewick: the form has a question.', '/app#form/' + brindle]);
  // It opens in the ApplyJet app, and a question is answered there. The link of before leads to the same form in Operations.
  await page.goto('/staff/app?from=alert' + alert.url.slice(alert.url.indexOf('#'))); await page.sees('dialog[open]', 'Brindlewick asks'); await page.quiet();
  assert.equal(await page.run("document.querySelector('.ll') === null"), true, 'a question needs no live view');
  await picture(page, 'from-the-alert-app');
  await page.goto('/staff'); await page.goto('/staff#apply-queue?live=' + brindle);
  await page.until(`document.querySelector('${CARD}[data-form="${brindle}"]')?.open && [...document.querySelectorAll('${CARD}')].filter((one) => one.open).length === 1`, 'the form of the alert, open');
  await page.until(`!document.querySelector('.is-coming') && (({ top }) => top >= 0 && top < innerHeight / 2)(document.querySelector('${CARD}[data-form="${brindle}"]').getBoundingClientRect())`, 'and in sight');
  assert.equal(await page.run("document.querySelector('.ll') === null"), true, 'a question is answered here, without the live view');
  await picture(page, 'from-the-alert');
  step('alert');

  // ---------- The computer is off when somebody comes by a link ----------
  // What the window says while its program ends is no fault: it still asks for a browser that is closed already.
  assert.deepEqual(there.problems.filter((one) => !/robots|ERR_INCOMPLETE|ERR_CONNECTION/.test(one)), []);
  child.stdin.end(); await Promise.race([over, wait(40000)]);
  sql.exec("UPDATE window_forms SET seen_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')");
  await page.goto('/staff'); await page.goto('/staff#apply-queue?live=' + brindle);
  await page.sees('#apply-queue', 'The ApplyJet window is closed on Desk');
  sql.exec('DELETE FROM window_looks; DELETE FROM window_forms');
  await page.goto('/staff'); await page.goto('/staff#apply-queue?live=' + brindle);
  await page.sees('#apply-queue', 'This form does not wait any more');
  step('nobody there');

  assert.deepEqual(strangers, [], 'nothing went to anybody else');
  assert.deepEqual(page.problems, []);
  console.log('Live view passed: a question answered on the phone, a human check and Submit by hand in the live view, the whole way from the email to Submit, an alert that opens its form after a log-in, every way of alerts set up; ' + Object.keys(SIZES).length + ' screens, light and dark.');
} finally {
  child.stdin.end();
  const late = setTimeout(() => child.kill(), 40000);
  await over; clearTimeout(late);
  await Promise.all([phone.close(), desk.close()]);
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 }).catch(() => {});
}
