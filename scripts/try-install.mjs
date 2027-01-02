// Adds a computer to GradHarbour for real, as a teammate does it, but to a made-up GradHarbour in this very process: the line from Operations in a real shell, the app that opens by
// itself, LibreOffice and Claude, which it gets there, practice forms, an update from the program that is live now, and everything off again. It says how long each step took and how large
// each download is.
//
//   node scripts/try-install.mjs [<a folder of the website as it is live now, built>]       PICTURES=<folder> keeps pictures, the times and what the programs wrote down
//                                                                                            PART=before tries only a computer that has the program that is live now
//
// CLEAN=1: this computer is there for this test alone (.github/workflows/install.yml). Then all of it is real: the folders of this person, the icon, the start with the system, the window
// on the screen, the installer of Claude's maker. Nobody can log in there, so from the log-in on a stand-in takes Claude's place (applyjet/tests/gradharbour/claude.py).
// A Linux without a screen goes its own way (noScreen): the line in its terminal, no window, and Claude is logged in to there.
// On your own computer everything lies in a temporary folder and nothing is seen on the screen: the icon and the start with the system are only written down, LibreOffice is the one that you
// have, and the stand-in is Claude from the start. What is installed here already stays as it is.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { arch, tmpdir, userInfo } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openBrowser } from './browser-probe.mjs';

const WINDOWS = process.platform === 'win32', MAC = process.platform === 'darwin', LINUX = !WINDOWS && !MAC, SYSTEM = WINDOWS ? 'windows' : MAC ? 'mac' : 'linux', CLEAN = process.env.CLEAN === '1';
const SCREEN = !LINUX || !CLEAN || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
const here = fileURLToPath(new URL('..', import.meta.url)), live = process.argv[2] && resolve(process.argv[2]), KEEP = process.env.PICTURES;
for (const folder of [here, live]) assert.ok(!folder || existsSync(join(folder, 'dist/server/index.js')), folder + ' has no website that was built: node server/build.mjs');
const box = await mkdtemp(join(await realpath(tmpdir()), 'gh-install-')), person = CLEAN ? userInfo().homedir : join(box, 'Zoë Person'); // names have spaces and letters of many languages
const home = join(person, CLEAN ? { windows: 'AppData/Local', mac: 'Library/Application Support', linux: '.local/share' }[SYSTEM] : '', 'GradHarbour');

const wait = (ms) => new Promise((resolve_) => { setTimeout(resolve_, ms); });
async function until(what, look, ms = 60000) {
  let found;
  for (const end = Date.now() + ms; ; await wait(250)) { found = await look(); if (found) return found; if (Date.now() > end) throw new Error('Waited too long: ' + what); }
}
const times = [], sizes = [];
let last = Date.now(), removed = false;
const done = (what, seconds = (Date.now() - last) / 1000) => { times.push([what, seconds]); console.log(`  ok  ${seconds.toFixed(1).padStart(6)} s  ${what}`); last = Date.now(); };
const size = (what, bytes, from) => { sizes.push([what, bytes, from]); console.log(`      ${(bytes / 1e6).toFixed(1).padStart(6)} MB ${what}, from ${from}`); };
const tell = (text) => console.log(text.split(/\r?\n/).filter((one) => one.trim()).map((one) => '                | ' + one).join('\n'));

// ---------- GradHarbour ----------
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
let site = null, zip = 0; // zip: how large our own program is
const show = async (folder) => { await migrate(folder); site = (await import(pathToFileURL(join(folder, 'dist/server/index.js')).href)).default; };
const net = globalThis.fetch, strangers = new Set();
globalThis.fetch = async (url) => { strangers.add(new URL(url).host); return new Response(null, { status: 201 }); }; // nothing of the made-up site leaves this computer
const olga = { 'oai-authenticated-user-id': 'olga', 'oai-authenticated-user-email': 'olga@example.com' };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), BUCKET: { put() {}, get() { return null; }, delete() {} } };
const worker = { async fetch(request, ...more) {
  const answer = await site.fetch(request, ...more);
  if (/^\/api\/agent\/(join\/[^/]+\/)?app$/.test(new URL(request.url).pathname) && answer.ok) zip = (await answer.clone().arrayBuffer()).byteLength;
  return answer;
} };

// ---------- The computer ----------
// Nothing of this process reaches the shell but what every person's shell has: no Python, no winget, no Homebrew, no Claude, no LibreOffice.
const HIDDEN = /^(python|pip|conda|brew|node|npm|npx|claude|codex|soffice|libreoffice|localc|lowriter)/;
async function pathOf() {
  if (WINDOWS) return ['System32', '', 'System32\\Wbem', 'System32\\WindowsPowerShell\\v1.0'].map((one) => join(process.env.SystemRoot, one)).join(';');
  if (MAC) return '/usr/bin:/bin:/usr/sbin:/sbin';
  const bin = join(box, 'bin');
  await mkdir(bin);
  for (const folder of ['/usr/local/bin', '/usr/bin', '/usr/sbin', '/bin', '/sbin']) for (const name of await readdir(folder).catch(() => [])) if (!HIDDEN.test(name)) await symlink(join(folder, name), join(bin, name)).catch(() => {}); // the first one counts
  return bin;
}
const COMMON = /^(SystemRoot|SystemDrive|windir|ComSpec|PATHEXT|(Common)?Program(Files(\(x86\))?|W6432|Data)|ALLUSERSPROFILE|PUBLIC|OS|COMPUTERNAME|NUMBER_OF_PROCESSORS|PROCESSOR_\w+|LANG|LC_\w+|TMPDIR|DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS)$/i;
const local = join(person, 'AppData/Local'), roams = join(person, 'AppData/Roaming');
const own = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => COMMON.test(name))), PATH: await pathOf(),
  ...(WINDOWS ? { USERPROFILE: person, USERNAME: userInfo().username, LOCALAPPDATA: local, APPDATA: roams, TEMP: join(local, 'Temp'), TMP: join(local, 'Temp') }
    : { HOME: person, USER: userInfo().username, LOGNAME: userInfo().username, SHELL: MAC ? '/bin/zsh' : '/bin/bash', TERM: 'xterm-256color' }),
  ...(CLEAN ? {} : { GRADHARBOUR_HOME: home, GRADHARBOUR_HEADLESS: '1' }) };
for (const folder of [person, ...(WINDOWS ? [own.TEMP, roams] : [])]) await mkdir(folder, { recursive: true });

// Never waits with its hands tied: the website that every program here asks is this very process.
const run = (command, words = [], seconds = 60, { env: more = own, keys = null } = {}) => new Promise((end) => {
  const child = spawn(command, words, { env: more, stdio: [keys ? 'pipe' : 'ignore', 'pipe', 'pipe'], windowsHide: true }), late = setTimeout(() => { child.kill(); }, seconds * 1000);
  let text = '', asked = 0;
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => {
    text += part;
    const now = keys ? text.split(keys).length - 1 : 0; // a program of before: Enter where it asks for it
    if (now > asked) { asked = now; child.stdin.write('\n'); }
  });
  child.stdin?.on('error', () => {});
  child.on('error', (error) => { clearTimeout(late); end({ code: -1, text: String(error) }); });
  child.on('close', (code) => { clearTimeout(late); end({ code, text: text.trim() }); });
});
const powershell = (words, seconds = 60, more = {}) => run('powershell.exe', ['-NoProfile', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-Command', words], seconds, { env: { ...own, ...more } });
const said = async (...words) => (WINDOWS ? await run('cmd.exe', ['/c', join(home, 'gradharbour.cmd'), ...words], 400) : await run(join(home, 'gradharbour'), words, 400)).text;
const version = async () => (await readFile(join(home, 'app/current.txt'), 'utf8')).trim();
const python = () => join(home, WINDOWS ? 'py/Scripts/python.exe' : 'py/bin/python');
// Every program of ours that runs here, in words.
async function ours() {
  const mark = CLEAN ? 'GradHarbour' : box.split(/[\\/]/).at(-1);
  const { text } = WINDOWS ? await powershell("Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like ('*' + $env:GH_LOOK + '*') -and $_.ProcessId -ne $PID -and $_.Name -notlike 'node*' } | ForEach-Object { $_.CommandLine }", 60, { GH_LOOK: mark })
    : await run('/bin/ps', ['-axo', 'command=']);
  return text.split(/\r?\n/).filter((one) => one.includes(mark) && !/try-install|powershell/.test(one)).map((one) => one.trim().slice(0, 300));
}
// The title of our window, as the screen shows it.
async function onScreen() {
  if (!CLEAN) return existsSync(join(home, 'window.on')) && 'ApplyJet, out of sight';
  if (WINDOWS) return (await powershell("Get-Process chrome, msedge -ErrorAction SilentlyContinue | ForEach-Object { $_.MainWindowTitle } | Where-Object { $_ -like 'ApplyJet*' }")).text.split(/\r?\n/)[0];
  if (LINUX) return /"(ApplyJet[^"]*)"/.exec((await run('/usr/bin/xwininfo', ['-root', '-tree'], 20)).text)?.[1];
  const { text } = await run('/usr/bin/osascript', ['-e', 'tell application "System Events" to get name of windows of (processes whose name contains "Chrome")'], 20);
  return text.includes('ApplyJet') ? 'ApplyJet' : (await ours()).some((one) => one.includes('--app=http://127.0.0.1')) && 'a window of Chrome, whose title this Mac does not tell';
}
async function picture(name) {
  if (!KEEP || !CLEAN) return;
  const file = join(KEEP, name + '.png');
  if (WINDOWS) await powershell('Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $p = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($p).CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size); $p.Save($env:GH_FILE)', 60, { GH_FILE: file });
  else await (MAC ? run('/usr/sbin/screencapture', ['-x', file], 30) : run('/usr/bin/import', ['-window', 'root', file], 30));
}

// Claude, as our programs see it: they find it in this folder of the person. Its Python is the one that comes with the line.
const claudes = join(person, '.local/bin'), plan = join(box, 'claude.json');
async function standIn(loggedIn) {
  await mkdir(claudes, { recursive: true });
  await writeFile(plan, JSON.stringify({ heard: join(box, 'heard'), in: loggedIn }));
  const code = join(here, 'applyjet/tests/gradharbour/claude.py');
  for (const name of ['claude', 'claude.exe']) await rm(join(claudes, name), { force: true, recursive: true, maxRetries: 20, retryDelay: 500 }); // Windows lets go of a program that just ended a moment later. "recursive": it tries again only then
  if (WINDOWS) await writeFile(join(claudes, 'claude.cmd'), `@chcp 65001 >nul\r\n@set "FAKE_CLAUDE=${plan}"\r\n@"${python()}" -X utf8 "${code}" %*\r\n`);
  else await writeFile(join(claudes, 'claude'), `#!/bin/sh\nFAKE_CLAUDE='${plan}' exec '${python()}' -X utf8 '${code}' "$@"\n`, { mode: 0o755 });
}
if (!CLEAN) await standIn(false);

await show(here);
const browser = await openBrowser('install', { worker, env, people: { olga, computer: {} } }), url = browser.base('computer');
const staff = (path, body) => net(browser.base('olga') + '/api/staff/' + path, body && { method: 'POST', headers: { 'content-type': 'application/json', origin: browser.base('olga') }, body: JSON.stringify(body) }).then((answer) => answer.json());
if (KEEP) await mkdir(KEEP, { recursive: true });

// ---------- 1. The line, until the app is open ----------
let added = null, joined = 0; // what Operations knows of the line: { id, steps, stuck, name }, and when this computer joined
async function theLine(what = 'the line: from Enter to the open app') {
  const made = await staff('computers/invites', { system: SYSTEM }), line = made.line.replaceAll(browser.base('olga'), url);
  assert.ok(line.includes(url), 'the line names the made-up GradHarbour');
  last = Date.now();
  const begun = last;
  // As a person pastes it: a real shell with a terminal of its own, on Windows with the rule that a new Windows has.
  const { text } = WINDOWS ? await run('powershell.exe', ['-NoProfile', '-NoLogo', '-ExecutionPolicy', 'Restricted', '-Command', line], 900)
    : MAC ? await run('/usr/bin/script', ['-q', '/dev/null', '/bin/zsh', '-c', line], 900) : await run('/usr/bin/script', ['-q', '-e', '-c', line, '/dev/null'], 900);
  tell(text);
  assert.match(text, SCREEN ? /ApplyJet is open\. You can close this window\.$/ : /There is no screen here, so there is no window, and this computer works all the same\.[^]*\/gradharbour'? login$/, 'the line ends with the open app, or with what to do without a screen');
  done(what);
  const names = ['opened', 'python', 'program', 'joined', ...(SCREEN ? ['window'] : [])];
  await until('Operations knows how it ended', async () => { added = (await staff('computers')).joining.find((one) => one.id === made.id); return added?.steps[names.at(-1)] && (SCREEN || added.stuck); }, 10000);
  if (SCREEN) assert.equal(added.stuck, null, 'nothing stops it'); else assert.ok(added.stuck.step === 'login' && added.stuck.asks, 'it waits for the log-in: ' + JSON.stringify(added.stuck));
  const at = names.map((name) => Date.parse(added.steps[name]));
  assert.ok(at.every(Boolean), 'Operations saw every step: ' + JSON.stringify(added.steps));
  console.log('                  ' + ['the shell', ...names.slice(1)].map((name, n) => `${name} ${((at[n] - (n ? at[n - 1] : begun)) / 1000).toFixed(1)} s`).join(', '));
  joined ||= at[3];
  return text;
}
// What the program did after it joined, and when, by the files that it left: this part is long on some computers.
async function since() {
  const files = { 'the start with the system': { windows: 'C:/Windows/System32/Tasks/GradHarbour', mac: join(person, 'Library/LaunchAgents/com.gradharbour.computer.plist'), linux: join(person, '.config/autostart/gradharbour.desktop') }[SYSTEM], 'the icon': ICON, 'the app': join(home, 'window.on') };
  const when = await Promise.all(Object.entries(files).map(async ([name, file]) => [name, await stat(file).then((one) => one.mtimeMs, () => 0)]));
  const starts = Date.parse((await readFile(join(home, 'log/window.log'), 'utf8')).slice(0, 19).replace(' ', 'T')); // its first line: the time of this computer, in whole seconds
  console.log('                  after it joined: ' + [...when, ['the program of the window', starts]].filter(([, ms]) => ms >= joined - 1000).sort((a, b) => a[1] - b[1]).map(([name, ms]) => `${name} ${((ms - joined) / 1000).toFixed(1)} s`).join(', '));
}
async function whatCame() {
  const made = await readFile(join(home, 'py/pyvenv.cfg'), 'utf8');
  assert.ok(made.includes(join(home, 'python')), 'it runs with the Python that came with it:\n' + made);
  const script = await readFile(join(here, 'applyjet/gradharbour/join', WINDOWS ? 'windows.ps1' : 'mac-linux.sh'), 'utf8');
  const release = /release ?= ?'([^']+)'/.exec(script)[1], build = WINDOWS ? 'x86_64-pc-windows-msvc' : { arm64: 'aarch64', x64: 'x86_64' }[arch()] + (MAC ? '-apple-darwin' : '-unknown-linux-gnu');
  const answer = await net(`https://github.com/astral-sh/python-build-standalone/releases/download/${release}-${build}-install_only_stripped.tar.gz`.replaceAll('+', '%2B'), { headers: { range: 'bytes=0-0' } });
  await answer.arrayBuffer();
  size('Python ' + /cpython-([\d.]+)/.exec(release)[1], Number(answer.headers.get('content-range').split('/')[1]), 'github.com/astral-sh/python-build-standalone');
  const wheels = join(box, 'wheels');
  const got = await run(python(), ['-m', 'pip', 'download', '--isolated', '--quiet', '--no-cache-dir', '--disable-pip-version-check', '--only-binary', ':all:', '-d', wheels, '-r', join(home, 'app', await version(), 'requirements.txt')], 300);
  assert.equal(got.code, 0, got.text);
  const files = await readdir(wheels);
  size(files.length + ' packages (' + files.map((one) => one.split('-').slice(0, 2).join(' ')).sort().join(', ') + ')', (await Promise.all(files.map(async (one) => (await stat(join(wheels, one))).size))).reduce((a, b) => a + b, 0), 'pypi.org');
  size('the program of GradHarbour', zip, 'the website itself');
  last = Date.now();
}

// ---------- 2. The window, the icon, the start with the system ----------
const ICON = CLEAN ? { windows: join(roams, 'Microsoft/Windows/Start Menu/Programs/ApplyJet.lnk'), mac: join(person, 'Applications/ApplyJet.app'), linux: join(person, '.local/share/applications/applyjet.desktop') }[SYSTEM] : join(home, 'icon.txt');
const uid = userInfo().uid, entry = async (file) => /^Exec=(.*)$/m.exec(await readFile(file, 'utf8'))[1]; // what a click on an entry of Linux starts
async function close() {
  await writeFile(join(home, 'window.end'), '');
  await until('the window closes', async () => !existsSync(join(home, 'window.end')) && !(await onScreen()), 60000);
}
// How the window started and what took how long there (desk.py log).
const itsStart = async () => { const all = (await readFile(join(home, 'log/window.log'), 'utf8')).trim().split(/\r?\n/); tell(all.slice(all.findLastIndex((one) => / starts$/.test(one))).map((one) => one.slice(20).trim()).join('\n')); };
async function itStaysThere() {
  const title = await until('the ApplyJet window is on the screen', onScreen, 45000);
  await wait(CLEAN ? 3000 : 0); await picture('1-the-app-is-open');
  done('the window is there: "' + title + '"');
  await itsStart();
  await until('its icon: ' + ICON, () => existsSync(ICON), 90000);
  if (CLEAN) await since();
  await until('it works', async () => /: on$/m.test(await said('status')), 60000);

  // Closed, and opened again as a person does it, with the icon.
  await close();
  const opened = !CLEAN ? await run(python(), ['-X', 'utf8', join(home, 'start.pyw'), 'open']) : WINDOWS ? await powershell('Invoke-Item -LiteralPath $env:GH_ICON', 60, { GH_ICON: ICON }) : MAC ? await run('/usr/bin/open', [ICON]) : await run('/bin/sh', ['-c', await entry(ICON)]);
  await until('the icon opens the window: ' + opened.text, onScreen, 60000);
  done('closed, and opened again with the icon');
  await close();

  // The work ends, and every entry of the system starts it again, as after a restart.
  const system = (...words) => run('systemctl', ['--user', ...words]);
  const ways = WINDOWS ? { 'the log-in to Windows': () => powershell((CLEAN ? "$line = (Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').GradHarbour" : '$line = Get-Content -Raw -Encoding UTF8 -LiteralPath $env:GH_STARTS')
    + `; if ($line -notmatch '^"(.+?)" (.+)$') { throw "not a line: $line" }; Start-Process $Matches[1] $Matches[2]`, 60, { GH_STARTS: join(home, 'starts.txt') }),
    ...(process.env.SECOND || !CLEAN ? {} : { 'the planner of Windows': () => run('schtasks.exe', ['/Run', '/TN', 'GradHarbour']) }) } // SECOND: somebody who does not sit at the screen. It starts nothing for them
    : !CLEAN ? { 'a person': () => run(join(home, 'gradharbour'), ['start']) } : MAC ? { launchd: () => run('/bin/launchctl', ['kickstart', `gui/${uid}/com.gradharbour.computer`]) }
      : { systemd: () => system('start', 'gradharbour.service'), 'the log-in to the desktop': async () => run('/bin/sh', ['-c', await entry(join(person, '.config/autostart/gradharbour.desktop')) + ' > /dev/null 2>&1 &']) };
  if (LINUX && CLEAN) assert.equal((await system('is-active', 'gradharbour.timer')).code, 0, 'systemd looks after it again and again');
  for (const [name, start] of Object.entries(ways)) {
    assert.match(await said('stop'), /Stopped\./);
    await rm(join(home, 'stopped'));
    // launchd starts nothing while the old work is still ending: it takes the order, and nothing comes of it.
    if (MAC && CLEAN) await until('the old work has ended', async () => !(await run('/bin/ps', ['-axo', 'command='])).text.includes('start.pyw run'), 30000);
    const { code, text } = await start();
    assert.equal(code, 0, name + ': ' + text);
    let is = '';
    await until(name + ' starts the work', async () => { is = await said('status'); return /: on$/m.test(is); }, 60000)
      .catch(async (error) => { tell([text, is, ...await ours(), 'In its folder: ' + (await readdir(home)).join(', ')].join('\n')); throw error; });
  }
  if (MAC && CLEAN) {
    const work = (await run('/bin/ps', ['-axo', 'pri=,command='])).text.split('\n').filter((one) => one.includes('start.pyw run'));
    assert.ok(work.length && work.every((one) => parseInt(one, 10) > 10), 'the Mac does not hold the work back: ' + work.join(' | '));
    tell('its priority on this Mac: ' + work.map((one) => parseInt(one, 10)).join(', '));
  }
  done('started again by ' + Object.keys(ways).join(', and by '));
}

// ---------- 3. "This computer": LibreOffice and Claude come by themselves ----------
const came = []; // what came, and how long each part of it took: { what, step, at, till, size }
const watching = setInterval(() => readFile(join(home, 'get.json'), 'utf8').then(JSON.parse).then(({ what, step, at, size: large = 0 }) => {
  if (came.at(-1)?.what !== what || came.at(-1).step !== step) came.push({ what, step, at, till: at, size: 0 });
  came.at(-1).till = at; came.at(-1).size = Math.max(came.at(-1).size, large);
}).catch(() => {}), 300);
const NAME = { office: 'LibreOffice', claude: 'Claude', chatgpt: 'ChatGPT' };
function whatOf(what, from) {
  const mine = came.filter((one) => one.what === what), large = Math.max(0, ...mine.map((one) => one.size));
  if (large) size(NAME[what], large, from);
  if (mine.length) done(NAME[what] + ' came by itself: ' + mine.map((one, n) => `${one.step} ${((mine[n + 1]?.at ?? one.till) - one.at).toFixed(0)} s`).join(', '), mine.at(-1).till - mine[0].at);
}
const shot = async (window, name) => { if (KEEP) await writeFile(join(KEEP, name + '.png'), Buffer.from((await window.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
// The app itself without its window: a page of our own opens it, so that every button can be pressed.
async function app(words, work) {
  const desk = spawn(python(), ['-X', 'utf8', join(home, 'app', await version(), 'gradharbour/desk.py'), '--no-window', ...words], { env: { ...own, GRADHARBOUR_HEADLESS: '1', GRADHARBOUR_MOST: '6' }, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const over = new Promise((end) => { desk.on('exit', end); }), { value } = await createInterface({ input: desk.stdout })[Symbol.asyncIterator]().next();
  assert.ok(value, 'the app starts without its window');
  const window = await browser.open('olga', '/robots.txt', { width: 1280, height: 860 });
  try {
    await window.ask('Page.navigate', { url: JSON.parse(value).url });
    await window.until('Boolean(globalThis.applyjet)', 'the app', 30000);
    await work(window);
  } catch (error) { await shot(window, 'the-app-at-the-end'); throw error; } finally { desk.stdin.end(); await over; await window.close(); }
}
// What takes long says once a minute how far it is: a machine that is stopped from outside tells where it stood.
async function says(window, name, words, seconds = 30) {
  const row = `[...document.querySelectorAll('.this-pc .line')].find((one) => one.querySelector('b').textContent === ${JSON.stringify(name)})?.innerText.replace(/\\s+/g, ' ')`;
  for (let past = 0; ; past += 60) {
    try { return await window.until(`${row}?.includes(${JSON.stringify(words)})`, name + ': ' + words, Math.min(seconds - past, 60) * 1000); }
    catch (error) { if (seconds - past <= 60) throw error; tell(`${past / 60 + 1} min: ${await window.run(row)}`); }
  }
}
// The page of a maker's log-in is open and waits for the person. Nobody is one here.
async function logInWaits(window, name) {
  await window.click(`[aria-label="Log in: ${name}"]`);
  await says(window, name, 'open in your browser'); await wait(10000); await says(window, name, 'open in your browser', 1);
}
const A_PDF = `import os, pathlib, subprocess, sys, tempfile
code = pathlib.Path(sys.argv[1])
sys.path.insert(0, str(code / "gradharbour"))
import docx, pc
with tempfile.TemporaryDirectory() as box:
    page = docx.Document()
    page.add_paragraph("A made-up CV")
    page.save(box + "/cv.docx")
    print(pc.office(), flush=True)
    sys.exit(subprocess.run([sys.executable, "-X", "utf8", str(code / "tools/pagecount.py"), box + "/cv.docx"], env=pc.reach(os.environ), cwd=code).returncode)
`;
// Does the system start the work with the computer?
const starts = async () => (CLEAN && WINDOWS ? (await powershell("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').GradHarbour")).text.includes('start.pyw')
  : existsSync(!CLEAN ? join(home, 'starts.txt') : join(person, MAC ? 'Library/LaunchAgents/com.gradharbour.computer.plist' : '.config/autostart/gradharbour.desktop')));
async function aPdf() {
  await writeFile(join(box, 'a_pdf.py'), A_PDF);
  const { code, text } = await run(python(), ['-X', 'utf8', join(box, 'a_pdf.py'), join(home, 'app', await version())], 400);
  assert.ok(code === 0 && text.includes('1 page(s)') && (!CLEAN || text.includes(join(home, 'office'))), 'our tools find it and make a PDF:\n' + text);
  done('a PDF made with it, ' + text.split(/\r?\n/)[0]);
}
async function itWorks() {
  let now = '';
  await until('the work has no trouble', async () => { now = (await said('status')).replaceAll('\r', ''); return /^[^:]+: on\nLast sign.*\nProgram/.test(now); }, 130000).catch((error) => { throw new Error(error.message + '\n' + now); });
}
async function thisComputer() {
  await app([], async (window) => {
    await window.sees('dialog[open] h2', 'This computer'); // by itself, for whoever pasted the line
    await says(window, 'LibreOffice', 'Works', 1500);
    whatOf('office', 'download.documentfoundation.org');
    await aPdf();
    for (const on of [false, true]) {
      await window.click('[aria-label="Starts with the computer"]');
      await window.until(`document.querySelector('[aria-label="Starts with the computer"]').ariaChecked === '${on}'`, 'the switch: ' + on, 20000); // it is drawn anew: only then it is pressed again
      await until('it starts with the computer: ' + on, async () => (await starts()) === on);
      assert.match(await said('status'), /: on$/m, 'the work of today goes on');
    }
    done('the switch “Starts with the computer”, off and on');
    if (!CLEAN) return;
    await says(window, 'Claude', 'Log in', 1500);
    whatOf('claude', 'downloads.claude.ai, by the installer of its maker');
    const its = join(claudes, WINDOWS ? 'claude.exe' : 'claude'), { text: about } = await run(its, ['--version']);
    size('Claude on the disk, ' + about, (await stat(its)).size, 'its maker');
    await logInWaits(window, 'Claude'); await picture('2-the-log-in-of-claude');
    done('the page for the log-in to Claude is open, and waits');
    await window.click('[aria-label="Get it: ChatGPT"]'); await says(window, 'ChatGPT', 'Log in', 900);
    whatOf('chatgpt', 'github.com/openai/codex');
    await logInWaits(window, 'ChatGPT');
    done('the page for the log-in to ChatGPT is open, and waits');
  });
  // Nobody can log in here: from here on somebody stands in for Claude.
  if (CLEAN) { await standIn(false); await said('stop'); await said('start'); }
  await app([], async (window) => {
    await window.click('[aria-label="Log in: Claude"]');
    await says(window, 'Claude', '“Help improve Claude” is off'); await shot(window, '3-logged-in');
    await window.click('.this-pc label.pick', '“Help improve Claude” is off');
    await says(window, 'Claude', 'Works', 200);
    await window.sees('.this-pc .note.good', 'Ready. It writes CVs and fills in forms.'); await shot(window, '4-ready');
  });
  const { steps, stuck } = (await staff('computers')).joining.find((one) => one.id === added.id);
  assert.ok(['office', 'claude', 'login', 'test'].every((name) => steps[name]) && !stuck, 'Operations saw the rest: ' + JSON.stringify({ steps, stuck }));
  await itWorks();
  done('logged in (a stand-in), asked about learning, tested: it writes CVs');
}

// ---------- The same without a screen: no window, and the log-in to Claude in the terminal ----------
async function noScreen() {
  await until('LibreOffice and Claude come by themselves', async () => { const { gets, wrong } = JSON.parse(await readFile(join(home, 'needs.json'), 'utf8')); assert.deepEqual(wrong, {}); return !gets.length; }, 1500000);
  whatOf('office', 'download.documentfoundation.org');
  whatOf('claude', 'downloads.claude.ai, by the installer of its maker');
  await aPdf();
  const row = async () => (await staff('computers')).joining.find((one) => one.id === added.id);
  await until('Operations says once more what it waits for', async () => { const { steps, stuck } = await row(); return steps.office && steps.claude && stuck?.step === 'login'; }, 10000);
  await standIn(false); await said('stop'); await said('start');
  const { text } = await run(join(home, 'gradharbour'), ['login'], 400, { keys: 'Press Enter' });
  tell(text);
  assert.match(text, /Claude works on this computer\.$/);
  const { steps, stuck } = await row();
  assert.ok(steps.login && steps.test && !stuck, 'Operations saw the rest: ' + JSON.stringify({ steps, stuck }));
  await itWorks();
  done('logged in to Claude in the terminal (a stand-in), asked about learning, tested: it writes CVs');
}

// ---------- 4. Forms, for made-up customers of made-up employers ----------
async function forms() {
  await app(['--practice'], async (window) => {
    await window.until(`document.querySelectorAll('[data-room="cv"] .slot').length > 0`, 'the rooms');
    const all = async () => JSON.parse(await window.run('JSON.stringify(applyjet.jobs().filter((one) => one.state !== "new").map(({ id, state, note, typed }) => ({ id: id.slice(9), state, note, typed: typed.size })))'));
    // Two employers for each of three customers.
    for (const role of ['aldermoor', 'calder-finch']) for (const who of ['eva', 'liam', 'priya']) await until('it was approved', async () => {
      const there = async () => (await all()).some((one) => one.id === who + '/' + role);
      if (await there()) return true;
      await window.click(`[data-room="cv"] [data-job="practice-${who}/${role}"] button`, 'Approve'); // does not count while the cards move (dist/staff-app-rooms.js): then once more, as anybody does
      await wait(1500);
      return there();
    });
    let now = [];
    const come = (what, fits) => until(what, async () => { now = await all(); return now.length === 6 && fits(); }, 240000).catch((error) => { throw new Error(error.message + ' ' + JSON.stringify(now)); });
    await come('the forms are filled in', () => now.every(({ state, typed }) => ['ready', 'ask'].includes(state) && typed > 0));
    // What the facts do not say is asked in the app. After the answer the form waits for nothing but Submit.
    await window.run(`for (const one of applyjet.jobs()) if (one.role === 'calder-finch' && one.state === 'ask') applyjet.answer(one, { 'How many years have you worked in finance?': '2' })`);
    await come('three of them wait for Submit', () => now.filter(({ state }) => state === 'ready').length === 3);
    await shot(window, '5-forms');
    done('six forms for three customers: ' + now.map(({ id, state, typed }) => `${id} ${state}, ${typed} filled in`).join('; '));
  });
}

// ---------- 5. A computer that was added before: a Python that was there, and the program that is live now ----------
async function fromBefore() {
  removed = false;
  await show(live);
  await standIn(true);
  const { line } = await staff('computers/invites', { system: LINUX ? 'mac' : SYSTEM }), ticket = /\/api\/agent\/join\/([^/ |]+)/.exec(line)[1], first = join(box, 'first'), archive = join(box, 'first.zip');
  await writeFile(archive, Buffer.from(await (await net(`${url}/api/agent/join/${ticket}/app`)).arrayBuffer()));
  const tool = process.env.TOOL_PYTHON || process.env.PATH.split(delimiter).map((folder) => join(folder, WINDOWS ? 'python.exe' : 'python3')).find((path) => existsSync(path) && !/WindowsApps/i.test(path));
  assert.ok(tool, 'a Python of this computer, or its path in TOOL_PYTHON');
  const unpacked = await run(tool, ['-m', 'zipfile', '-e', archive, first]);
  assert.equal(unpacked.code, 0, unpacked.text);
  const { text } = await run(tool, ['-X', 'utf8', join(first, 'gradharbour/pc.py'), 'setup', '--url', url, '--zip', archive], 900, { env: { ...own, GRADHARBOUR_TICKET: ticket }, keys: 'Press Enter' });
  tell(text);
  assert.match(text, /This computer works by itself while it is on|ApplyJet is open/);
  await until('it works', async () => /: on$/m.test(await said('status')));
  const before = await version(), its = await readFile(join(home, 'py/pyvenv.cfg'), 'utf8'), needs = join(home, 'app', before, 'gradharbour');
  // Its person said long ago that the AI does not learn from customers' texts. After an update nobody is asked that again: then the work would stand still (itWorks).
  if (existsSync(join(needs, 'needs.py'))) {
    const told = await run(python(), ['-X', 'utf8', '-c', "import pathlib, sys; sys.path.insert(0, sys.argv[1]); import needs; needs.agrees(pathlib.Path(sys.argv[2]), 'claude')", needs, home]);
    assert.equal(told.code, 0, told.text);
  }
  done('a computer as people have them now, with version ' + before);

  await show(here);
  if ((await staff('computers')).newest === before) { console.log('                  This program is live already: there is nothing to bring up to date.'); return; }
  await until('it brings itself up to date', async () => (await version()) !== before, 600000);
  await itWorks();
  const nothingNew = async () => {
    await until('what is there already was only looked at', () => !existsSync(join(home, 'get.json')));
    assert.equal(await readFile(join(home, 'py/pyvenv.cfg'), 'utf8'), its, 'its own Python stays');
    for (const name of ['python', 'office', 'codex']) assert.ok(!existsSync(join(home, name)), 'nothing is installed there: ' + name);
  };
  await nothingNew();
  tell(await said('open'));
  await until('the app opens', onScreen);
  await until('it asks for its first page', () => existsSync(join(home, 'window.on')));
  // The window of the version before is still open. By itself it begins anew when nobody touched it for two minutes, and for ten while its welcome stands open, as here
  // (dist/newer.js, check-apply-window.mjs). Nobody waits that long here: it is closed and opened again, as a person does it.
  const after = await version(), all = async () => (await readFile(join(home, 'log/window.log'), 'utf8')).trim().split(/\r?\n/);
  const fresh = (lines) => { const at = lines.findLastIndex((one) => / starts$/.test(one)); return lines[at].includes('version ' + after) && lines.slice(at); };
  if (!fresh(await all())) { await close(); tell(await said('open')); await until('the app opens again', onScreen); }
  await until('the app of the new version is there', async () => (fresh(await all()) || []).some((one) => one.endsWith('the app is there')));
  await itsStart();
  await close();
  done('it brought itself up to date, to version ' + (await version()) + ', and the app opens');

  assert.match(await theLine('the line on a computer that is on the team'), /This computer is on the team already\. It was brought up to date\./);
  await itsStart();
  await close();
  await nothingNew();
}

// ---------- Everything off again ----------
async function off() {
  tell(await said('remove'));
  removed = true;
  await until('its folder is gone', () => !existsSync(home), 90000);
  assert.ok(!existsSync(ICON), 'the icon is gone');
  await until('nothing of it runs any more: ' + (await ours()).join('\n'), async () => !(await ours()).length, 60000);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM agent_keys WHERE revoked_at IS NULL').get().n, 0, 'GradHarbour does not know the computer any more');
  assert.deepEqual(await readdir(join(person, '.gradharbour/agents')).catch(() => []), [], 'its key is gone');
  if (CLEAN) {
    const starts = WINDOWS ? [['reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'GradHarbour']], ['schtasks.exe', ['/Query', '/TN', 'GradHarbour']]] : MAC ? [['/bin/launchctl', ['print', `gui/${uid}/com.gradharbour.computer`]]]
      : existsSync('/run/systemd/system') ? [['systemctl', ['--user', 'is-active', 'gradharbour.timer']]] : [];
    for (const [command, words] of starts) assert.notEqual((await run(command, words)).code, 0, 'the start with the system is gone: ' + words.join(' '));
  }
  done('everything of it is off this computer');
}

try {
  console.log(`${SYSTEM} ${arch()}, ${CLEAN ? 'a clean computer' : 'out of sight'}, ${person}`);
  if (process.env.PART !== 'before') {
    await theLine(SCREEN ? undefined : 'the line, on a computer without a screen');
    await whatCame();
    if (SCREEN) { await itStaysThere(); await thisComputer(); await forms(); } else await noScreen();
    // LibreOffice stays for the next part, as one that was there before: on a Mac among the programs, for what the system starts there does not know our PATH.
    const [its, office] = MAC ? [join(home, 'office', 'LibreOffice.app'), '/Applications/LibreOffice.app'] : [join(home, 'office'), join(person, 'LibreOffice')];
    if (live && CLEAN) {
      await until('LibreOffice can be moved', () => rename(its, office).then(() => true, () => false));
      if (!MAC) own.PATH += delimiter + join(office, 'program');
    }
    await off();
  }
  if (live) {
    await fromBefore();
    await off();
  }
  console.log('The line was tried' + (strangers.size ? '. The made-up site wanted to ask: ' + [...strangers].join(', ') : '.'));
} catch (error) {
  console.log('NOT GOOD: ' + error.stack); // before the clearing, which takes a while
  for (const name of await readdir(join(home, 'log')).catch(() => [])) { console.log('---- ' + name); tell((await readFile(join(home, 'log', name), 'utf8')).slice(-3000)); }
  await picture('at-the-end');
  process.exitCode = 1;
} finally {
  if (KEEP) {
    await cp(join(home, 'log'), join(KEEP, 'log'), { recursive: true }).catch(() => {});
    await writeFile(join(KEEP, 'result.md'), ['', '| Step | Seconds |', '|---|---:|', ...times.map(([what, seconds]) => `| ${what} | ${seconds.toFixed(1)} |`), '', '| Download | MB | From |', '|---|---:|---|', ...sizes.map(([what, bytes, from]) => `| ${what} | ${(bytes / 1e6).toFixed(1)} | ${from} |`), ''].join('\n'));
  }
  clearInterval(watching);
  if (!removed && existsSync(home)) tell(await said('remove'));
  await browser.close();
  await rm(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch(() => console.log('Still there: ' + box));
}
