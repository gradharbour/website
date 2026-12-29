// Adds this Windows computer for real, as a teammate does it, but to a GradHarbour of its own on this computer: the line from Operations in a real PowerShell, the
// older program first, then the update to the program of this folder, practice forms, and everything off again. By hand, before a release that changes the program:
//
//   node scripts/try-install.mjs <a folder of the website as it is live now, built>      PICTURES=<folder> keeps pictures
//
// It has a home of its own (GRADHARBOUR_HOME), so a program that is installed here already stays as it is. Claude is the real one with the log-in of this person: it gets
// one made-up advert. No customer, no key of the live site. What a made-up home cannot show is the start with Windows: look at that on a computer that was added for real.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { openBrowser } from './browser-probe.mjs';

assert.equal(process.platform, 'win32', 'this test is for Windows');
const live = resolve(process.argv[2] || ''), here = resolve(new URL('..', import.meta.url).pathname.slice(1));
assert.ok(process.argv[2] && existsSync(join(live, 'dist/server/index.js')), 'say the folder of the live website, built with node server/build.mjs');
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const until = async (what, look, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(250)) { const found = await look(); if (found) return found; } throw new Error('Waited too long: ' + what); };
let last = Date.now();
const done = (what) => { console.log(`  ok  ${((Date.now() - last) / 1000).toFixed(1).padStart(6)} s  ${what}`); last = Date.now(); };

// ---------- GradHarbour, first as it is live ----------
const sql = new DatabaseSync(':memory:'), ran = new Set();
sql.exec('PRAGMA foreign_keys=ON');
const migrate = async (folder) => { for (const name of (await readdir(join(folder, 'drizzle'))).filter((one) => one.endsWith('.sql')).sort()) if (!ran.has(name)) { sql.exec(await readFile(join(folder, 'drizzle', name), 'utf8')); ran.add(name); } };
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [], query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() { const prepared = sql.prepare(this.query); return prepared.columns().length ? { success: true, results: prepared.all(...this.args) } : { success: true, results: [], meta: prepared.run(...this.args) }; }
  first() { return this.read().results[0] || null; } all() { return this.read(); } run() { return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) { sql.exec('BEGIN'); try { const out = queries.map((query) => query.read()); sql.exec('COMMIT'); return out; } catch (error) { sql.exec('ROLLBACK'); throw error; } } };
const siteOf = async (folder) => (await import(pathToFileURL(join(folder, 'dist/server/index.js')).href)).default;
let site = await siteOf(live);
await migrate(live);
const strangers = [];
globalThis.fetch = async (url) => { strangers.push(String(url)); return new Response(null, { status: 201 }); }; // nothing of the test site leaves this computer
const olga = { 'oai-authenticated-user-id': 'olga', 'oai-authenticated-user-email': 'olga@example.com' };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), BUCKET: { put() {}, get() { return null; }, delete() {} } };
const browser = await openBrowser('install', { worker: { fetch: (...asked) => site.fetch(...asked) }, env, people: { olga, computer: {} } });
const url = browser.base('computer');
const keep = async (page, name) => { if (process.env.PICTURES) { await mkdir(process.env.PICTURES, { recursive: true }); await writeFile(join(process.env.PICTURES, name + '.png'), Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } };

// ---------- The computer ----------
const folder = await mkdtemp(join(tmpdir(), 'gh-install-')), home = join(folder, 'GradHarbour'), keys = join(process.env.USERPROFILE, '.gradharbour/agents');
const own = { ...process.env, GRADHARBOUR_HOME: home }; delete own.NODE_OPTIONS;
const keyFiles = async () => Promise.all((await readdir(keys).catch(() => [])).sort().map(async (name) => name + ' ' + (await stat(join(keys, name))).mtimeMs));
const keysBefore = await keyFiles();
// Never waits with its hands tied: the website that the command asks is this very process.
const said = (words) => new Promise((end, stop) => {
  const child = spawn('cmd', ['/c', join(home, 'gradharbour.cmd'), ...words], { env: own, stdio: ['ignore', 'pipe', 'pipe'] }), late = setTimeout(() => { child.kill(); stop(new Error(words.join(' ') + ' took too long: ' + out)); }, 240000);
  let out = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => { out += part; });
  child.on('close', () => { clearTimeout(late); end(out.trim()); });
});
const tell = (text) => console.log(text.split(/\r?\n/).filter(Boolean).map((one) => '              | ' + one).join('\n'));
const version = async () => (await readFile(join(home, 'app/current.txt'), 'utf8')).trim();
const mine = () => execFileSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like ('*' + $env:GH_LOOK + '*') -and $_.ProcessId -ne $PID } | ForEach-Object { $_.Name }"],
  { env: { ...process.env, GH_LOOK: folder.split('\\').at(-1) }, encoding: 'utf8' }).split(/\s+/).filter(Boolean);
let removed = false;
try {
  const page = await browser.open('olga', '/staff#team', { width: 1280, height: 900 });
  const made = JSON.parse(await page.run(`fetch('/api/staff/computers/invites', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"system":"windows"}' }).then((r) => r.text())`));
  const line = made.line.replaceAll(browser.base('olga'), url);
  assert.ok(line.includes(url), 'the line names the test site');
  done('Operations gives the line');

  // As a person: PowerShell, the line, Enter, and Enter again where it asks.
  const shell = spawn('powershell', ['-NoProfile', '-NoLogo', '-Command', line], { env: own, stdio: ['pipe', 'pipe', 'pipe'] });
  let words = '';
  for (const stream of [shell.stdout, shell.stderr]) stream.on('data', (part) => { words += part; });
  let asked = 0;
  const enter = setInterval(() => { const now = words.split('Press Enter').length - 1; if (now > asked) { asked = now; shell.stdin.write('\r\n'); } }, 300);
  const code = await new Promise((end) => { const late = setTimeout(() => shell.kill(), 600000); shell.on('exit', (one) => { clearTimeout(late); end(one); }); });
  clearInterval(enter);
  assert.match(words, /Done\. This computer works by itself/, 'the line ends well (' + code + '):\n' + words);
  const first = await version();
  done('PowerShell installed the program that is live now, ' + first);
  tell(words);
  assert.match(words, /Claude works on this computer/, 'Claude answers a made-up advert');
  for (const name of ['py/Scripts/python.exe', 'start.pyw', 'gradharbour.cmd', 'state.json', 'starts.txt']) assert.ok(existsSync(join(home, name)), name + ' is there');
  await until('the computer is on', async () => /: on$/m.test(await said(['status'])));
  const steps = sql.prepare('SELECT COUNT(*) AS n FROM agent_keys WHERE revoked_at IS NULL').get().n;
  assert.equal(steps, 1, 'one computer is on the team');
  done('it works in the background: ' + (await said(['status'])).split(/\r?\n/).join(' / '));

  // The release: the same database, the new website. The computer brings itself up to date.
  await migrate(here);
  site = await siteOf(here);
  tell(await said(['update']));
  await until('the program is the new one', async () => (await version()) !== first, 300000);
  const second = await version();
  await until('it works on with the new program', async () => { const now = await said(['status']); return /: on$/m.test(now) && now.includes(second); }, 240000);
  done('the update to the new program, ' + second + ', by itself');
  await page.ask('Page.reload'); await wait(2500); await keep(page, 'operations-computer');

  // The window: as the Start menu opens it, then the same program with practice forms.
  tell(await said(['open', '--practice']));
  const title = () => execFileSync('powershell', ['-NoProfile', '-Command', "Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like 'ApplyJet*' } | ForEach-Object { $_.MainWindowTitle }"], { encoding: 'utf8' }).trim();
  const shown = await until('the ApplyJet window is on the screen', title);
  done('the window stands on the screen: "' + shown.split(/\r?\n/)[0] + '"');
  await writeFile(join(home, 'practice/window.end'), '');
  await until('the window closes', () => !title(), 45000);
  done('told from outside, the window closes by itself');
  const desk = spawn(join(home, 'py/Scripts/python.exe'), ['-X', 'utf8', join(home, 'app', second, 'gradharbour/desk.py'), '--practice', '--no-window'], { env: { ...own, GRADHARBOUR_HEADLESS: '1' }, stdio: ['pipe', 'pipe', 'inherit'] });
  const address = JSON.parse((await createInterface({ input: desk.stdout })[Symbol.asyncIterator]().next()).value).url;
  const window = await browser.open('olga', '/robots.txt', { width: 460, height: 900 });
  await window.ask('Page.navigate', { url: address });
  await until('the window has its forms', () => window.run('globalThis.applyjet?.jobs().length > 0').catch(() => false));
  for (const name of ['Eva Example', 'Liam Sample', 'Priya Muster']) { await window.click('.person', name); await window.click('#one button', 'Start all'); await window.click('#back'); }
  const states = () => window.run('JSON.stringify(applyjet.jobs().map((j) => [j.person, j.state]))').then(JSON.parse);
  // Filled in, or filled in up to a question that only a person can answer.
  const good = await until('a form of each customer is filled in', async () => { const all = await states(), far = all.filter(([, state]) => ['ready', 'ask'].includes(state)); return new Set(far.map(([who]) => who)).size >= 3 && far.some(([, state]) => state === 'ready') && all; }, 120000);
  await keep(window, 'window-practice');
  const count = {}; for (const [, state] of good) count[state] = (count[state] || 0) + 1;
  done('practice forms for ' + new Set(good.map(([who]) => who)).size + ' customers: ' + Object.entries(count).map(([state, n]) => n + ' ' + state).join(', '));
  desk.stdin.end();
  await new Promise((end) => { desk.on('exit', end); });

  // Taken off while the window is open, as it can happen: nothing of it may stay.
  tell(await said(['open', '--practice']));
  await until('the ApplyJet window is open again', title);
  const last = await said(['remove']);
  tell(last);
  removed = true;
  assert.doesNotMatch(last, /batch file/, 'the last words are ours');
  await until('its folder is gone', () => !existsSync(home), 60000);
  await until('nothing of it runs any more', () => !mine().length, 60000);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM agent_keys WHERE revoked_at IS NULL').get().n, 0, 'GradHarbour does not know the computer any more');
  assert.deepEqual(await keyFiles(), keysBefore, 'the keys that were here before are untouched, and its own is gone');
  done('everything of it is off this computer');
  console.log('This computer was added, brought up to date, used and cleared' + (strangers.length ? '. The site wanted to ask: ' + [...new Set(strangers)].join(', ') : '.'));
} catch (error) {
  console.log('NOT GOOD: ' + error.stack); // before the clearing, which takes a while
  process.exitCode = 1;
} finally {
  if (!removed && existsSync(join(home, 'gradharbour.cmd'))) { try { tell(await said(['remove'])); } catch (error) { console.log('Not cleared: ' + home + ' ' + error.message); } }
  await browser.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch(() => console.log('Still there: ' + folder));
}
