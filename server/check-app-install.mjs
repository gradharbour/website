// How ApplyJet comes onto a computer, as a person sees it (docs/COMPUTERS.md): "This computer" in the app on a computer (applyjet/gradharbour/window/computer.js, needs.py) and
// "Install" in the app in a browser (dist/staff-app-install.js). The line itself runs on clean computers of GitHub: .github/workflows/install.yml.
//   node server/build.mjs && node --no-warnings --import ./scripts/d1-limits.mjs server/check-app-install.mjs
//   PICTURES=<folder> keeps what the windows look like, PART=here, online or words tries one part alone
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { HOW, joins, progress, SYSTEM, systemHere } from '../dist/staff-add-computer.js';
import { look } from '../scripts/app-look.mjs';
import { pressApp } from '../scripts/app-press.mjs';
import { fillApp, PEOPLE } from '../scripts/app-world.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, iso, makeWorld, worker } from '../scripts/data-world.mjs';
import { packComputers } from './pack-computers.mjs';

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// ---------- "This computer", in the program that a computer gets ----------
const python = [process.env.PYTHON, ...(process.platform === 'win32' ? [join(process.env.USERPROFILE || '', '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'), 'python'] : ['python3', 'python'])].find((path) => {
  try { return path && execFileSync(path, ['-c', 'import sys; print(sys.version_info >= (3, 9))'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'True'; } catch { return false; }
});
if (!python && process.env.CI) throw new Error('"This computer" needs Python: set PYTHON.');
async function thisComputer() {
  const folder = await mkdtemp(join(tmpdir(), 'gh-install-')), file = (name) => join(folder, name), code = file('code');
  await writeFile(file('app.zip'), packComputers().zip);
  execFileSync(python, ['-m', 'zipfile', '-e', file('app.zip'), code]);
  // The practice window, with its made-up states eight times as fast. What stands in state.json is shown in their place, and what the window asks for is written down.
  await writeFile(file('start.py'), `import json, pathlib, sys
sys.path[:0] = [sys.argv[1]]
import desk
here, real = pathlib.Path(sys.argv[2]), desk.needs.MadeUp
class Told(real):
    shown = {}
    def since(self, what):
        at = super().since(what)
        return None if at is None else at * 8
    def state(self):
        try: self.shown = json.loads((here / "state.json").read_text(encoding="utf-8"))
        except OSError: pass  # there is none yet, or it is just being changed
        return {**super().state(), **self.shown}
    def do(self, d):
        with open(here / "did.txt", "a", encoding="utf-8") as f:
            f.write(json.dumps(d) + "\\n")
        begun = bool(self.at)
        super().do(d)
        if self.at and not begun:
            self.at["claude"] = self.at["office"] + 10 / 8       # its turn comes sooner too
        return self.state()
desk.needs.MadeUp = Told
sys.exit(desk.main(True, False))
`);
  const env = { ...process.env, GRADHARBOUR_HOME: file('home'), GRADHARBOUR_HEADLESS: '1', GRADHARBOUR_URL: 'http://127.0.0.1:9', GRADHARBOUR_AGENT_KEY: 'dead', USERPROFILE: folder, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' };
  delete env.NODE_OPTIONS;
  const child = spawn(python, ['-X', 'utf8', file('start.py'), join(code, 'gradharbour'), folder], { env, stdio: ['pipe', 'pipe', 'inherit'] }), lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const browser = await openBrowser('"This computer"', { worker: { fetch: async () => new Response('') }, env: {}, people: { here: {} } });
  // What the window asked for since the last time, in its order. A press is on its way for a moment.
  const did = async (...want) => {
    let got = [];
    for (let n = 0; n < 200 && got.length < want.length; n += 1, await wait(50)) got = existsSync(file('did.txt')) ? (await readFile(file('did.txt'), 'utf8')).split('\n').slice(0, -1).map((one) => JSON.parse(one)).filter((one) => one.what !== 'look') : [];
    assert.deepEqual(got, want);
    await rm(file('did.txt'));
  };
  const shown = async (state) => {
    await writeFile(file('state.new'), JSON.stringify(state));
    for (let n = 0; ; n += 1) { try { await rename(file('state.new'), file('state.json')); return; } catch (error) { if (n > 40) throw error; await wait(50); } } // Windows: not while it is being read
  };
  let page = null;
  try {
    const { url } = JSON.parse((await lines.next()).value);
    page = await browser.open('here', '/', { width: 1536, height: 780, phone: false });
    await page.ask('Page.navigate', { url });
    await page.until("Boolean(globalThis.applyjet) && document.querySelectorAll('.room .slot').length > 0", 'the rooms');
    const row = (name) => page.run(`(() => { const one = [...document.querySelectorAll('.this-pc .line')].find((each) => each.querySelector('b').textContent === ${JSON.stringify(name)}); return one ? one.innerText.replace(/\\s+/g, ' ').trim() : ''; })()`);
    const says = (name, words) => page.until(`[...document.querySelectorAll('.this-pc .line')].some((each) => each.querySelector('b').textContent === ${JSON.stringify(name)} && each.innerText.includes(${JSON.stringify(words)}))`, name + ': ' + words);
    // From the first look to the first CV. Nobody is asked for anything before it is time, and nothing jumps while a bar moves.
    assert.equal(await page.run("Boolean(sight('.said', 'write CVs'))"), false, 'nothing is missing before somebody looks');
    await page.click('.top [aria-label="More"]'); await page.click('dialog[open] [aria-label="Open This computer"]');
    await says('LibreOffice', 'Works'); await says('Claude', 'Log in');
    await page.click('.this-pc [aria-label="Log in: Claude"]'); await says('Claude', 'open in your browser'); await says('Claude', '“Help improve Claude” is off');
    await page.click('.this-pc label.pick', '“Help improve Claude” is off'); await says('Claude', 'made-up advert'); await says('Claude', 'Works');
    await page.sees('.this-pc .note.good', 'Ready. It writes CVs and fills in forms.');
    await did({ what: 'login', kind: 'claude' }, { what: 'agree', kind: 'claude' });
    await page.click('dialog[open] [aria-label="Close"]');
    await page.gone('.said', 'write CVs'); await page.sees('.top .doing', 'Ready');

    // Nothing jumps while a bar moves, and it is the same bar from the first to the last byte.
    const places = () => page.run("JSON.stringify([...document.querySelectorAll('.this-pc .line')].map((one) => { const { top, height } = one.getBoundingClientRect(); return [Math.round(top), Math.round(height)]; }))"), loads = { claude: { is: 'waits' }, stops: 'LibreOffice and Claude are on their way' };
    await shown({ ...loads, office: { is: 'comes', step: 'loads', done: 9e6, size: 373121024 } });
    await page.sees('.top .doing', 'Gets ready'); // nobody has to do anything
    await page.click('.said .btn', 'This computer'); await says('LibreOffice', 'Loads it: 9 of 373 MB'); await says('Claude', 'Comes next');
    await page.sees('.this-pc .note', 'No CVs yet: LibreOffice and Claude are on their way. Everything else works already.');
    const before = await places(); await page.run("globalThis.bar = document.querySelector('.this-pc .meter')");
    await look(page, 'here-1-comes');
    for (const [step, done, words] of [['loads', 188e6, 'Loads it: 188 of 373 MB'], ['checks', 373121024, 'Checks it'], ['unpacks', 373121024, 'Unpacks it. This takes a minute'], ['tries', 373121024, 'Tries it']]) {
      await shown({ ...loads, office: { is: 'comes', step, done, size: 373121024 } }); await says('LibreOffice', words);
      assert.equal(await places(), before, 'nothing jumps: ' + words);
    }
    assert.deepEqual(await page.run("[bar.isConnected, bar.style.getPropertyValue('--part')]"), [true, '1']);
    await page.click('dialog[open] [aria-label="Close"]');

    // Every state, and what each button asks for.
    const base = { browser: 'Microsoft Edge', memory: 3, most: 2, disk: 2, starts: true, version: '0123456789ab', welcome: true, office: { is: 'waits', wrong: 'It can not be loaded just now. Is there internet? It goes on by itself' }, claude: { is: 'out', wrong: 'Nobody logged in. Try again' }, chatgpt: { is: 'missing' },
      stops: 'LibreOffice is on its way and nobody is logged in to Claude' };
    await shown(base);
    await page.sees('dialog[open] h2', 'This computer'); // by itself, for whoever pasted the line
    await says('LibreOffice', 'Is there internet?'); await says('Browser', 'Microsoft Edge');
    await look(page, 'here-2-login');
    const presses = [['Try now: LibreOffice', { what: 'get', kind: 'office' }], ['Log in: Claude', { what: 'login', kind: 'claude' }], ['Get it: ChatGPT', { what: 'get', kind: 'chatgpt' }]];
    for (const [name] of presses) await page.click(`.this-pc [aria-label="${name}"]`);
    await page.click('.this-pc .switch'); await page.click('.this-pc .btn', 'Bring up to date now'); await page.sees('#app-toast', 'newest version');
    await did(...presses.map(([, what]) => what), { what: 'starts', on: false }, { what: 'update' });
    await shown({ ...base, welcome: false, office: { is: 'comes', step: 'unpacks', done: 373121024, size: 373121024 }, claude: { is: 'login' }, chatgpt: { is: 'asks' }, stops: 'LibreOffice is on its way' });
    await says('ChatGPT', '“Improve the model for everyone” is off'); await says('LibreOffice', 'Unpacks it');
    await look(page, 'here-3-asks');
    await page.click('.this-pc [aria-label="Open it again: Claude"]'); await page.click('.this-pc [aria-label="Open that page: ChatGPT"]'); await page.click('.this-pc label.pick', 'is off');
    await did({ what: 'login', kind: 'claude' }, { what: 'learning', kind: 'chatgpt' }, { what: 'agree', kind: 'chatgpt' });
    await shown({ ...base, welcome: false, disk: 80, office: { is: 'on' }, claude: { is: 'on', works: null, wrong: 'Claude answered, but not in the right shape. The work begins all the same, and every CV is checked' }, chatgpt: { is: 'on', works: '2026-12-31' }, stops: '' });
    await says('Claude', 'right shape'); await says('ChatGPT', 'Works');
    await look(page, 'here-4-ready');
    await page.click('.this-pc [aria-label="Test again: Claude"]'); await page.click('.this-pc [aria-label="Test again: ChatGPT"]');
    await did({ what: 'test', kind: 'claude' }, { what: 'test', kind: 'chatgpt' });
    assert.match(await row('Memory and disk'), /3 GB of memory are free: it works on up to 2 customers at a time\. 80 GB of the disk are free\./);
    // What stops the writing stands above the pages, with the way to it.
    await page.click('dialog[open] [aria-label="Close"]');
    await shown({ ...base, welcome: false, stops: 'nobody is logged in to Claude' });
    await page.sees('.said.warn', 'This computer can’t write CVs yet: nobody is logged in to Claude.'); await page.sees('.top .doing', 'Needs you');
    await look(page, 'here-5-strip', ['computer', 'phone']);
    await page.click('.said .btn', 'This computer'); await page.sees('dialog[open] h2', 'This computer');
    assert.deepEqual([...page.problems, ...page.dialogs], []);
  } catch (error) {
    if (page) console.error('The page had trouble: ' + [...page.problems, await page.run("document.getElementById('app-toast')?.textContent || ''").catch(() => '')].filter(Boolean).join(' | '));
    throw error;
  } finally {
    child.stdin.end();
    await Promise.race([new Promise((resolve) => { if (child.exitCode !== null) resolve(); child.on('exit', resolve); }), wait(20000).then(() => child.kill())]);
    await browser.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }).catch(() => {});
  }
  console.log('"This computer" passed: what is missing comes with a bar that moves nothing, the log-in, the question about learning and the test, every state on five screens, and every button');
}

// ---------- Adding a computer: the words, without a browser ----------
const WINDOWS_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36', LINUX_PC = WINDOWS_PC.replace(/\(Win[^)]+\)/, '(X11; Linux x86_64)'), MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15',
  PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1', ANDROID = 'Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36';
const DEVICES = { [WINDOWS_PC]: 'windows', [LINUX_PC]: 'linux', [MAC]: 'mac', [PHONE]: '', [ANDROID]: '', [WINDOWS_PC.replace(/\(Win[^)]+\)/, '(X11; CrOS x86_64 14541.0.0)')]: '' };
for (const [userAgent, system] of Object.entries(DEVICES)) assert.equal(systemHere({ userAgent, maxTouchPoints: 0 }), system, userAgent);
assert.equal(systemHere({ userAgent: MAC, maxTouchPoints: 5 }), '', 'an iPad says that it is a Mac');
assert.equal(systemHere({ userAgent: WINDOWS_PC, maxTouchPoints: 10 }), 'windows', 'a Windows PC with a screen for fingers');
for (const system of Object.keys(SYSTEM)) assert.ok(HOW(system, 'tomorrow').length === 3 && HOW(system, 'tomorrow').every((text) => /\.$/.test(text) && !/undefined/.test(text)), system);
{ // How far one line is, for each way it can go.
  const steps = (...names) => Object.fromEntries(names.map((name) => [name, iso(0)])), ALL = ['opened', 'python', 'program', 'joined', 'window', 'office', 'claude', 'login', 'test'], soon = iso(0.02), here = { name: 'pc', label: 'Studio PC' };
  const of = (row, { computers = [], requests = [], until = soon } = {}) => { const now = progress({ joining: row ? [{ id: 'one', name: 'pc', stuck: null, ...row }] : [], computers, requests }, 'one', until); return [now.text, now.steps.map(({ tone }) => ({ good: 'g', now: 'n', wait: '-', warn: '!', bad: 'x' })[tone]).join(''), Boolean(now.bad), Boolean(now.done)]; };
  assert.deepEqual(of(null), ['Waiting for the computer.', '----------', false, false]);
  assert.deepEqual(of(null, { until: iso(-0.01) }), ['This line is over. Make a new one.', '----------', true, true]);
  assert.deepEqual(of({ steps: steps('opened') }), ['It goes on by itself. This takes about a minute.', 'gn--------', false, false]);
  assert.deepEqual(of({ steps: steps('opened', 'python'), stuck: { step: 'program', text: 'The disk is full.' } }).slice(1), ['ggx-------', true, false], 'nothing goes on while it is stopped');
  assert.deepEqual(of({ steps: steps(...ALL.slice(0, 5)) }, { computers: [here] }), ['Studio PC has ApplyJet now. The rest goes on there: More, This computer.', 'gggggn----', false, false]);
  assert.deepEqual(of({ steps: steps(...ALL.slice(0, 7)), stuck: { step: 'login', text: 'Log in there', asks: true } }, { computers: [here] }).slice(1), ['ggggggg!--', false, false], 'it waits for the person there');
  const dark = (...names) => steps(...ALL.filter((name) => name !== 'window' && !names.includes(name)));
  assert.deepEqual([of({ steps: dark('login', 'test'), stuck: { step: 'login', text: 'In its terminal', asks: true } }, { computers: [here] }).slice(0, 2), of({ steps: dark('test') }, { computers: [here] })[1], of({ steps: dark() }, { computers: [{ ...here, lastSeenAt: iso(0) }] }).slice(1)],
    [['That computer waits for you.', 'gggg-gg!--'], 'gggg-gggn-', ['gggg-ggggg', false, true]], 'a computer without a screen has no window');
  assert.deepEqual(of({ steps: steps(...ALL) }, { computers: [here], requests: [{ id: 'one' }] }).slice(1), ['ggg!gggggn', false, true], 'an owner has to allow it');
  assert.deepEqual(of({ steps: steps(...ALL) }, { computers: [{ ...here, lastSeenAt: iso(0) }] }).slice(1), ['gggggggggg', false, true]);
  assert.deepEqual([joins({ steps: steps(...ALL), name: 'pc' }, []), joins({ steps: steps('opened'), name: 'pc' }, []).text, joins({ steps: {}, stuck: { step: 'python', text: 'No internet.' }, name: 'pc' }, []).word], [null, 'Now: Python.', 'Stopped']);
}

// ---------- "Install", in the app in a browser ----------
async function online() {
  const site = await makeWorld(['use']), { env, call, put, rows } = site;
  await fillApp(site, PEOPLE.filter((one) => ['aoife', 'eva'].includes(one.id)));
  put('DELETE FROM agent_keys');
  const browser = await openBrowser('"Install" online', { worker, env, people: { owner: as('owner'), admin: as('admin') } });
  if (!browser) { console.log('Skipped "Install": no Chrome on this computer.'); return; }
  const app = pressApp(browser), { press, copied } = app, by = (label) => `dialog[open] [aria-label="${label}"]`, close = (page) => press(page, 'dialog[open] [aria-label="Close"]');
  const more = async (page) => { await press(page, '.top [aria-label="More"]'); await press(page, by('Open Install')); await page.sees('dialog[open] h2', 'Install'); };
  // When Chrome offers to install the app it is made up here: the real offer comes when it likes, so it is kept away.
  const noOffer = (page) => page.ask('Page.addScriptToEvaluateOnNewDocument', { source: "addEventListener('beforeinstallprompt', (event) => { if (event.isTrusted) event.stopImmediatePropagation(); }, true)" });
  const asks = (page) => page.requests.filter((one) => one === 'GET /api/staff/computers').length;
  try {
    // ---- No computer at all: the first room that is empty offers one.
    const page = await app.open('owner', 'rooms', 'computer', '.strip .goal');
    await page.sees('.room .none', 'No computer yet'); assert.equal(await app.count(page, '.room .none .btn'), 1, 'one offer, not one in each room');
    await look(page, 'online-1-rooms', ['computer', 'phone']);
    await press(page, '.room .none .btn', 'Add a computer'); await page.sees('dialog[open] h2', 'Install'); await close(page);
    await press(page, '.top [aria-label="More"]'); assert.equal(await page.run("document.querySelector('dialog[open] .line b').textContent"), 'Install', 'the first row of "More"');
    await press(page, by('Open What runs by itself')); await press(page, by('Add a computer')); await page.sees('dialog[open] h2', 'Install');

    // ---- On this device.
    await noOffer(page); await app.again(page); await more(page);
    assert.deepEqual((await page.ask('Page.getInstallabilityErrors')).installabilityErrors, [], 'Chrome finds nothing missing in what the website says about its app');
    const offers = (outcome) => page.run(`(() => { const event = new Event('beforeinstallprompt', { cancelable: true }); event.prompt = async () => { window.asked = (window.asked || 0) + 1; }; event.userChoice = Promise.resolve({ outcome: '${outcome}' }); dispatchEvent(event); return event.defaultPrevented; })()`);
    const says = await page.run(`import('/staff-app-install.js').then(({ onThisDevice }) => ${JSON.stringify([[WINDOWS_PC], [WINDOWS_PC + ' Edg/153.0.0.0'], [WINDOWS_PC.replace(/AppleWebKit.*/, 'Gecko/20100101 Firefox/150.0')], [MAC], [MAC, 5], [PHONE], [ANDROID]])}
      .map(([userAgent, maxTouchPoints = 0]) => onThisDevice({}, { userAgent, maxTouchPoints })).concat([{ inside: true }, { there: true }, { there: true, offered: true }].map((state) => onThisDevice(state))).map(({ is, text }) => is + ': ' + text))`);
    for (const [index, words] of [/^hand: .*menu of Chrome/, /^hand: .*menu of Edge/, /^hand: .*Chrome or Edge.*Firefox it works/, /^hand: .*Safari.*“Add to Dock”/, /^hand: .*Share.*“Add to Home Screen”/, /^hand: .*Share.*“Add to Home Screen”/, /^hand: .*“Add to Home screen”/, /^inside: /, /^there: /, /^press: /].entries())
      assert.match(says[index], words);
    await page.sees('.install', 'Open the menu of Chrome'); assert.equal(await app.count(page, by('Install on this device')), 0);
    await look(page, 'online-2-install');
    assert.equal(await offers('dismissed'), true, 'the browser asks nothing by itself'); await page.sees('.install', 'A window of its own, with an icon.');
    await press(page, by('Install on this device')); await page.sees('.install', 'Open the menu of Chrome'); assert.equal(await page.run('window.asked'), 1);
    await offers('accepted'); await press(page, by('Install on this device')); await page.sees('.install .chip', 'Installed'); await page.sees('.install', 'Open ApplyJet as you open any other app here.');
    await app.again(page); await more(page); await page.sees('.install .chip', 'Installed'); // this browser remembers it
    await offers('dismissed'); await page.sees(by('Install on this device')); // somebody took it off: the browser offers it again
    await page.run("dispatchEvent(new Event('appinstalled'))"); await page.sees('.install .chip', 'Installed'); // with the browser's own menu

    // ---- Let a computer work: the system of this one is chosen already.
    const mine = { win32: 'Windows', darwin: 'Mac' }[process.platform] || 'Linux', other = mine === 'Mac' ? 'Linux' : 'Mac', chosen = () => page.run("document.querySelector('.install [role=tab][aria-selected=true], .install [aria-pressed=true]')?.textContent"), lineOf = () => page.run("document.querySelector('.install textarea').value");
    assert.equal(await chosen(), mine); await page.sees('.install', 'It needs no administrator.');
    await press(page, '.install .btn', 'Make the line'); await page.sees('.joins .note', 'Waiting for the computer.');
    const line = await lineOf(), ticket = /join\/([\w-]{43})\//.exec(line)[1], tell = (step, more = {}) => call(`/api/agent/join/${ticket}/step`, { who: null, data: { step, ...more } });
    assert.ok(line.endsWith({ Windows: '/windows | iex', Mac: '/mac | bash', Linux: ') | bash' }[mine]), line);
    await press(page, '.install .btn', 'Copy the line', 'Copied. Paste it there.'); assert.equal(await copied(page), line);
    await look(page, 'online-3-line');
    // Another system has its own line, and the first one stays.
    await press(page, '.install .tabs *', other); await page.sees('.install .btn', 'Make the line'); assert.equal(await app.count(page, '.joins li'), 0);
    await press(page, '.install .btn', 'Make the line'); assert.notEqual(await lineOf(), line);
    await press(page, '.install .tabs *', mine); assert.equal(await lineOf(), line); assert.deepEqual(rows('SELECT system FROM agent_invites ORDER BY made_at').map((one) => one.system), [mine, other].map((one) => (one === 'Linux' ? 'mac' : one.toLowerCase())));
    // Each step shows by itself.
    const step = (words, tone) => page.sees(`.joins li[data-tone=${tone}]`, words);
    await call(new URL(/https?:[^ ;]+/.exec(line)[0]).pathname, { who: null }); await step('The line was started there', 'good');
    await tell('python'); await step('Python', 'good'); await step('The program of GradHarbour', 'now'); await page.sees('.joins .note', 'It goes on by itself.');
    await tell('program', { stuck: 'The disk is full: 200 MB are free, and it takes 500.' }); await step('The disk is full', 'bad'); await page.sees('.joins .note.stop', 'It stopped.');
    await look(page, 'online-4-stopped');
    await tell('program');
    const key = 'a'.repeat(64), system = mine.toLowerCase();
    await call('/api/agent/join/' + ticket, { who: null, data: { code: key, label: 'Studio PC', app: 'made-up', system } }, 201); await tell('window');
    await page.sees('.joins .note', 'Studio PC has ApplyJet now. The rest goes on there'); await tell('office'); await tell('claude'); await tell('login', { stuck: 'Log in to Claude there, with your own account', asks: true }); await step('Log in to Claude there', 'warn');
    await look(page, 'online-5-there');
    await tell('login'); await tell('test'); put('UPDATE agent_keys SET last_seen_at = ?', iso(0)); await page.sees('.joins .note.good', 'Studio PC is added and works. You can close this window.');
    await page.quiet(); const asked = asks(page); await wait(5000); assert.equal(asks(page), asked, 'it is done, and nothing is asked any more');
    await close(page); await page.gone('.room .none', 'No computer yet'); assert.equal(await app.count(page, '.room .none .btn'), 0, 'the offer goes when a computer is on');
    // On is not enough. Nobody is logged in to an AI there: the bar says whose turn it is and the line under it what to do, by themselves, and no press says that it starts now.
    const stuck = (problem) => put('UPDATE agent_keys SET last_seen_at = ?, problem_json = ?', iso(0), problem && JSON.stringify({ text: null, until: null, at: iso(0), ...problem })), words = (css) => page.run(`[...document.querySelectorAll('${css}')].map((one) => one.innerText.trim()).filter(Boolean).join(' / ')`);
    stuck(null); await app.again(page); await page.sees('.doing', 'Ready'); assert.equal(await words('.notes .said'), '');
    stuck({ code: 'claude-signed-out', text: 'Nobody is logged in to Claude. In ApplyJet on that computer: More, This computer' });
    await page.sees('.doing', 'Studio PC needs you'); await page.sees('.notes .said.warn', 'Studio PC writes no CVs now. Nobody is logged in to Claude. In ApplyJet on that computer: More, This computer.');
    await look(page, 'online-8-needs');
    await press(page, '.top .btn', 'Run now', 'Ordered. It waits until the computer can write.');
    await page.goto('/staff/app#customers'); await page.sees('.line', 'Nobody is logged in to Claude'); assert.match(await words('.line .chip'), /Needs you/); assert.match(await words('.side .chip'), /Needs you/);
    // An AI at its limit goes on by itself: nobody is called for.
    stuck({ code: 'claude-limit', until: iso(0.05) }); await page.sees('.doing', 'Rests until '); assert.equal(await words('.notes .said'), ''); assert.match(await words('.line .chip'), /Rests/);
    stuck(null); await page.sees('.doing', 'Ready'); assert.match(await words('.line .chip'), /\bOn\b/); await page.goto('/staff/app#rooms');
    put('UPDATE agent_keys SET last_seen_at = ?', iso(-3)); await app.again(page); await page.sees('.room .none', 'No computer is on');
    // A window that was closed asks nothing any more either.
    await more(page); await press(page, '.install .btn', 'Make the line'); await page.sees('.joins .note', 'Waiting'); await close(page); await page.quiet(); { const before = asks(page); await wait(5000); assert.equal(asks(page), before); }

    // ---- An admin adds one, and an owner allows it. A phone shows no line: nobody can paste it there. And somebody who may not add one reads who can.
    const admin = await app.open('admin', 'rooms', 'phone', '.strip .goal');
    await more(admin); await admin.sees('.install', 'An owner allows it before it begins.'); await look(admin, 'online-6-admin', ['phone'], { after: 'phone' });
    await noOffer(admin); await admin.ask('Emulation.setUserAgentOverride', { userAgent: PHONE }); await app.again(admin); await more(admin);
    await admin.sees('.install', 'Press Share, then “Add to Home Screen”.'); await admin.sees('.install', 'Do this on that computer'); assert.equal(await app.count(admin, '.install .tabs'), 0);
    await press(admin, '.install .btn', 'Copy the address'); assert.match(await copied(admin), /^http.*\/staff\/app$/);
    await look(admin, 'online-7-phone', ['phone'], { after: 'phone' }); await close(admin);
    browser.answer('admin', 'GET /api/staff/computers', 403, { error: 'No.' }); await more(admin); await admin.sees('.install .note', 'Only owners and admins add a computer. Ask one of them.'); assert.equal(await app.count(admin, '.install .btn:not([aria-label])'), 0);
    assert.deepEqual(app.faults().filter((one) => !/status of 403/.test(one)), []);
  } finally { await browser.close(); }
  console.log('"Install" passed: the app on this device as each browser does it, a line for each system with its steps live, the offer in the empty rooms, an admin, a phone, and every button');
}

const part = process.env.PART;
if (!part || part === 'here') { if (python) await thisComputer(); else console.log('"This computer": skipped, there is no Python on this computer.'); }
if (!part || part === 'online') await online();

