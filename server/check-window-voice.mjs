import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { EAR, speaks } from '../scripts/app-ear.mjs';
import { look } from '../scripts/app-look.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { packComputers } from './pack-computers.mjs';

// Voice control in the ApplyJet app on a computer (docs/VOICE.md): the packed program (applyjet/gradharbour/desk.py) with its made-up customers, in a Chrome that nobody sees. A sentence that
// begins with "computer" goes to the voice program for all windows of this computer (whole.py), a wish for a text to the AI of this computer, and the app has the same address at every start,
// because Chrome remembers for that address that somebody allowed the microphone. The voice program and the AI are stand-ins, no sound is recorded, and nothing is opened.
// PICTURES=<folder> keeps pictures.
const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((path) => path && existsSync(path));
const python = [process.env.PYTHON, 'python3', 'python'].find((name) => name && spawnSync(name, ['-c', 'print(1)']).status === 0);
if (!python || !chromePath) {
  if (process.env.CI) throw new Error('Voice in the window of a computer needs Chrome and Python.');
  console.log('SKIP voice in the window of a computer: no Python or no Chrome here.'); process.exit(0);
}
const folder = await mkdtemp(join(tmpdir(), 'gh-ear-')), file = (name) => join(folder, name), home = file('home'), code = file('code');
await writeFile(file('app.zip'), packComputers().zip); execFileSync(python, ['-m', 'zipfile', '-e', file('app.zip'), code]);

// ---------- The voice program of the whole computer ----------
const KEY = 'made-up-key-0001', heard = [];
const SAYS = { 'open Word': { did: 'Opened Word.' }, 'open nothing': { no: 'I found no program called nothing.', why: 'not_found' }, 'delete the report': { ask: 'Delete report.txt?', id: 'q7', s: 30 }, 'find three hotels in Cork': { doing: 'Thinking about the steps.', id: 't3' } };
let looks = 0;
const whole = createServer(async (ask, answer) => {
  const parts = []; for await (const part of ask) parts.push(part);
  const data = JSON.parse(Buffer.concat(parts).toString() || 'null'), give = (said, status = 200) => { answer.writeHead(status, { 'content-type': 'application/json' }); answer.end(JSON.stringify(said)); };
  if (ask.headers.origin || ask.headers['sec-fetch-site'] || ask.headers.authorization !== 'Bearer ' + KEY) return give({ no: 'Not for you.', why: 'origin' }, 403);
  heard.push([ask.url, data]);
  if (ask.url === '/say') return give(SAYS[data.text] || { no: 'Not understood.', why: 'unknown' });
  if (ask.url.startsWith('/answer')) return give((looks += 1) < 3 ? { doing: 'Thinking about the steps.', id: 't3' } : { did: 'Three hotels are open.' });
  return give(ask.url === '/yes' ? { did: 'Deleted report.txt.' } : { did: 'Left it.' });
});
await new Promise((done) => { whole.listen(0, '127.0.0.1', done); });
const running = () => writeFile(file('say.json'), JSON.stringify({ v: 1, url: 'http://127.0.0.1:' + whole.address().port, key: KEY, pid: 1 }));
await running();

// ---------- The program of the app ----------
await writeFile(file('start.py'), `import json, pathlib, sys
sys.path[:0] = [sys.argv[1]]
import desk
here = pathlib.Path(sys.argv[2])
def told(name, what):
    with open(here / (name + ".txt"), "a", encoding="utf-8") as f:
        f.write(json.dumps(what) + "\\n")
    return True
desk.webbrowser.open = lambda url: told("opened", url)
desk.pc.launch = lambda *words: told("launched", words)
desk.wishes.Wishes.ready = lambda self, *a, **k: told("ready", [a[0] if a else ""])
desk.wishes.Wishes.answer = lambda self, d, gpt=False, papers=None: (told("wishes", d), {"state": "done", "text": "Sales assistant who likes numbers", "doubts": [], "by": "ChatGPT"})[1]
desk.pilot.Pilot.steps = lambda self, *page: {"none": "Nobody is logged in to an AI here"}
sys.exit(desk.main(True, False))
`);
const told = async (name) => (existsSync(file(name + '.txt')) ? (await readFile(file(name + '.txt'), 'utf8')).split('\n').filter(Boolean).map((one) => JSON.parse(one)) : []);
const env = { ...process.env, GRADHARBOUR_HOME: home, GRADHARBOUR_HEADLESS: '1', GRADHARBOUR_URL: 'http://127.0.0.1:9', GRADHARBOUR_AGENT_KEY: 'dead', CHROME_PATH: chromePath, FREEFALL_SAY_FILE: file('say.json'), PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' };
delete env.NODE_OPTIONS;
async function startDesk() {
  const child = spawn(python, ['-X', 'utf8', file('start.py'), join(code, 'gradharbour'), folder], { env, stdio: ['pipe', 'pipe', 'inherit'] }), lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return { url: JSON.parse((await lines.next()).value).url, end: () => new Promise((done) => { if (child.exitCode !== null) return void done(); const late = setTimeout(() => child.kill(), 20000); child.once('exit', () => { clearTimeout(late); done(); }); child.stdin.end(); }) };
}
const view = await openBrowser('voice in the window', { worker: { fetch: async () => new Response('') }, env: {}, people: { here: {} } });
let desk = await startDesk();
try {
  const page = speaks(await view.open('here', '/', { width: 1536, height: 780, phone: false })), show = async () => { await page.ask('Page.navigate', { url: desk.url }); await page.until("Boolean(globalThis.applyjet) && document.querySelectorAll('.strip .goal').length === 4", 'the app'); await page.sees('.ear'); await page.quiet(); };
  await page.ask('Page.addScriptToEvaluateOnNewDocument', { source: EAR }); await show();
  await page.run("ear.pack = 'available'; localStorage.setItem('gh-voice', JSON.stringify({ known: true, lang: 'en-IE' })); 1"); await page.reload(); await page.sees('.ear'); await page.quiet(); await page.run("ear.pack = 'available'; 1"); await page.click('.ear'); await page.sees('.voice');

  // ---------- The whole computer ----------
  await page.say('computer open Word', 'Opened Word.'); assert.deepEqual(heard.at(-1), ['/say', { text: 'open Word' }]);
  await page.say('computer, open nothing', 'I found no program called nothing.');
  await page.say('hey computer delete the report', 'Delete report.txt? Say yes or no.'); await page.say('no', 'Left it.'); assert.deepEqual(heard.at(-1), ['/no', { id: 'q7' }]);
  await page.say('computer delete the report', 'Delete report.txt?'); await page.say('yes', 'Deleted report.txt.'); assert.deepEqual(heard.at(-1), ['/yes', { id: 'q7' }]);
  await page.say('computer find three hotels in Cork', 'Three hotels are open.'); assert.ok(looks >= 3, 'it was asked until the end');
  await rm(file('say.json')); await page.say('computer open Word', 'Start Freefall, then say it again.'); await running();
  const all = heard.length; await page.say('open Eva', 'Eva Example'); await page.at('#c/practice-eva/jobs'); assert.equal(heard.length, all, 'without its name it hears nothing');

  // ---------- A wish: the AI of this computer writes, and it is warmed up when a text is opened (what is said for it: check-app-voice-texts.mjs) ----------
  const wish = (one) => page.run(`applyjet.app.wish(${JSON.stringify(one)})`), about = { what: 'text', customer: 'practice-eva', kind: 'linkedin', name: 'Headline', text: 'Sales assistant', wish: 'say that she likes numbers', most: 220 };
  assert.deepEqual(await wish(about), { state: 'done', text: 'Sales assistant who likes numbers', doubts: [], by: 'ChatGPT' });
  assert.deepEqual((await told('wishes')).map(({ customer, name, wish: said }) => [customer, name, said]), [['practice-eva', 'Headline', 'say that she likes numbers']]);
  await look(page, 'window-voice', ['computer']);

  // ---------- The same address at the next start ----------
  const { origin } = new URL(desk.url); await page.ask('Page.navigate', { url: 'about:blank' }); await desk.end(); desk = await startDesk(); assert.equal(new URL(desk.url).origin, origin, 'Chrome remembers the microphone for this address'); await show();
  assert.deepEqual([page.problems.filter((problem) => !/robots/.test(problem)), page.dialogs], [[], []]);
  console.log('Voice in the window of a computer passed: orders for the whole computer, wishes for a text, and the same address at every start.');
} finally { await desk.end(); await view.close(); whole.close(); await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {}); }
