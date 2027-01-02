import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { freemem, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { packComputers } from './pack-computers.mjs';

// The ApplyJet app on a computer (docs/APPLYJET-WINDOW.md) as a computer of the team gets it: the packed program, real browsers for each of three made-up customers, and the seventeen made-up
// employers. Everything a person does is a real press. New accounts, log-ins and codes are the program's (its rules there: check-window-login.mjs), and the AI reads the pages that our filler
// does not know (check-form-pilot.mjs). PART=forms: the way of every job through the rooms, each form with the details of its own customer, nothing goes out before a
// person presses Submit. PART=rooms: every button of the rooms and of a form, and how it looks on every screen. PART=accounts: sign-ins stay apart and stay, nobody else can give an order,
// a small computer, another AI, a new version. Fictional people only, nothing leaves the computer and no window opens on it.
//   TIMES=1            says what happens when, and what it needs             PICTURES=<folder>   keeps pictures of every size
const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((path) => path && existsSync(path));
const python = [process.env.PYTHON, ...(process.platform === 'win32' ? [join(process.env.USERPROFILE || '', '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'), 'python'] : ['python3', 'python'])].find((path) => {
  try { return path && execFileSync(path, ['-c', 'import sys; print(sys.version_info >= (3, 9))'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'True'; } catch { return false; }
});
if (!chromePath || !python) {
  if (process.env.CI) throw new Error('The ApplyJet window needs ' + (chromePath ? 'Python: set PYTHON.' : 'Chrome: set CHROME_PATH.'));
  console.log('ApplyJet window: skipped, there is no ' + (chromePath ? 'Python' : 'Chrome') + ' on this computer.');
  process.exit(0);
}
// The three parts at the same time, or one after the other where there is little memory.
const PARTS = ['forms', 'rooms', 'accounts'];
if (!PARTS.includes(process.env.PART)) {
  const part = (PART) => new Promise((resolve) => { spawn(process.execPath, [...process.execArgv, process.argv[1]], { env: { ...process.env, PART }, stdio: 'inherit' }).on('exit', resolve); }), codes = [];
  if (freemem() > 4e9) codes.push(...await Promise.all(PARTS.map(part))); else for (const one of PARTS) codes.push(await part(one));
  process.exit(codes.some((one) => one !== 0) ? 1 : 0);
}
const PART = process.env.PART, born = Date.now(), seconds = (since = born) => ((Date.now() - since) / 1000).toFixed(1), step = (what) => { if (process.env.TIMES) console.log(PART + ' ' + seconds() + ' s: ' + what); };
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }), q = JSON.stringify;
// The times are those of a quick computer that does nothing else. Beside other checks, or on GitHub, it may take four times as long.
let last = ''; // why something did not work that is tried again
const no = (error) => { last = error.message; return null; };
const until = async (what, look, ms = 25000) => {
  last = '';
  for (const end = Date.now() + ms * 4; Date.now() < end; await wait(150)) { const found = await look(); if (found) return found; }
  throw new Error('Waited too long: ' + (typeof what === 'string' ? what : await what()) + (last && '. ' + last));
};

// ---------- The program, as a computer has it ----------
const folder = await mkdtemp(join(tmpdir(), 'gh-window-')), home = join(folder, 'home'), code = join(folder, 'code'), file = (name) => join(folder, name);
await writeFile(file('app.zip'), packComputers().zip);
execFileSync(python, ['-m', 'zipfile', '-e', file('app.zip'), code]);
// A model on this computer, as Ollama or LM Studio offers it: it knows the exam, and one of the two says yes to everything.
const model = createServer(async (request, response) => {
  let body = ''; for await (const part of request) body += part;
  const give = (data) => { const text = JSON.stringify(data); response.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) }); response.end(text); };
  if (request.url === '/v1/models') return give({ data: [{ id: 'reads-well' }, { id: 'says-yes' }] });
  const { model: name, messages } = JSON.parse(body), page = messages.at(-1).content, facts = page.split('\n').filter((line) => line.startsWith('- '));
  const KNOWS = { SQL: 'Yes', 'these tools': 'Excel\nPower BI', 'email marketing tool': 'Mailchimp', "master's": 'Yes', 'programming language': 'Python', Python: 'Yes' };
  const PROOF = { SQL: 'SQL', 'these tools': 'Power BI', 'email marketing tool': 'Mailchimp', "master's": 'MSc', 'programming language': 'Python', Python: 'Python' };
  const answers = [...page.matchAll(/^\[(\d+)\] .*\n\| (.*)$/gm)].map(([, n, question]) => {
    const key = Object.keys(KNOWS).find((word) => question.includes(word)), proof = facts.find((line) => key && line.includes(PROOF[key]));
    return '[' + n + ']\nAnswer: ' + (name === 'says-yes' ? 'Yes' : proof ? KNOWS[key] : 'Unknown') + '\nProof: ' + (proof && name !== 'says-yes' ? proof.slice(2) : '');
  });
  give({ choices: [{ message: { role: 'assistant', content: '=== ANSWERS ===\n' + answers.join('\n\n') + '\n=== END ===' } }] });
});
await new Promise((resolve) => { model.listen(0, '127.0.0.1', resolve); });
// Claude has a stand-in that reads the facts it is given; what it says is held against them by the real form_answers.py. Another one reads the pages that our filler does not know
// (applyjet/tests/gradharbour/says.py). What the program would open on this computer is written down and
// not opened. A file with one of these names changes what it finds: "hold", the AI thinks and thinks; "beside", a screen where a form can stand beside the app; "newer", a new version.
await writeFile(file('start.py'), `import json, pathlib, sys, threading, time, urllib.request
sys.path[:0] = [sys.argv[1]]
import desk
sys.path.append(sys.argv[4])
import says
here = pathlib.Path(sys.argv[2])
wants = lambda name: (here / name).exists()
one = threading.Lock()  # two forms that arrive in the same moment: on Windows the second line would take the place of the first
def told(name, what):
    with one, open(here / (name + ".txt"), "a", encoding="utf-8") as f:
        f.write(json.dumps(what) + "\\n")
    return True
SAYS = {"Have you used Python at work?": ("Yes", "Python"), "Which email marketing tools have you used?": ("Mailchimp", "Mailchimp"), "How many years have you worked in finance?": ("9", "Excel")}
def proven(self, d):
    while wants("hold"):
        time.sleep(0.05)
    text = ""
    for n, q in enumerate(d["questions"], 1):
        answer, word = SAYS.get(q["question"], ("Unknown", ""))
        proof = next((x for x in d["facts"].splitlines() if word and word in x), "")
        text += f"[{n}]\\nAnswer: {answer if proof else 'Unknown'}\\nProof: {proof}\\n"
    return self.program("form_answers.py", "check", stdin=json.dumps({**d, "text": text}), timeout=120)[1]
real, flags, place, start = desk.Here.proven, desk.Chrome.flags, desk.Desk.place, desk.Practice.__init__
desk.Here.proven = lambda self, d: proven(self, d) if (self.trying or self.choice.now())["kind"] == "claude" else real(self, d)
desk.pilot.Pilot.steps = lambda self, whose, gpt, d: {**json.loads(says.pilot(desk.pilot.told(d))), "by": "Claude"}
desk.minds.MINDS["local"]["ports"] = (int(sys.argv[3]),)
desk.webbrowser.open = lambda url: told("opened", url)
desk.pc.launch = lambda *words: told("launched", words)
desk.Chrome.flags = lambda self, box=None, alone=False: [*flags(self, box, alone), *(["--remote-debugging-port=0"] if box else [])]     # by hand: this check signs in there as a person does
# Here a Chrome has no window whose title could be read (mails.py). Its pages say the same title.
folders, hand = {}, desk.Chrome.hand
def by_hand(self, url, box, alone=False):
    hand(self, url, box, alone)
    if self.child:
        folders[self.child.pid] = self.folder
def titles(pid):
    port = (folders[pid] / "DevToolsActivePort").read_text().split()[0]
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=5) as r:
        return [x["title"] for x in json.loads(r.read()) if x["type"] == "page"]
desk.Chrome.hand, desk.mails.LATE = by_hand, 3
desk.screen.tells, desk.screen.titles, desk.screen.quiet, desk.screen.close = (lambda: True), titles, (lambda pid: None), (lambda pid: told("visited", folders[pid].name))
desk.screen.aside = lambda: [-3200, 40, 1180, 860] if wants("beside") else None
desk.Desk.place = lambda self, who, how: told("placed", [who, how]) and ({"box": [413, 0, 1100, 860] if wants("beside") else None} if how == "beside" else place(self, who, how))
desk.Desk.newer = lambda self: wants("newer")
do = desk.Desk.do
desk.Desk.do = lambda self, what, d: (what == "renew" and told("renewed", what), do(self, what, d))[1]
class Told(list):
    def __init__(self, name):
        super().__init__()
        self.name = name
    def append(self, x):
        super().append(x)
        told(self.name, x)
def begin(self, tell):
    start(self, tell)
    self.sent, self.seen = Told("sent"), Told("seen")
desk.Practice.__init__ = begin
sys.exit(desk.main(True, False))
`);
const told = async (name) => (existsSync(file(name + '.txt')) ? (await readFile(file(name + '.txt'), 'utf8')).split('\n').filter(Boolean).map((one) => JSON.parse(one)) : []);
const put = (name) => writeFile(file(name), ''), drop = (name) => rm(file(name), { force: true });
const env = { ...process.env, GRADHARBOUR_HOME: home, GRADHARBOUR_HEADLESS: '1', GRADHARBOUR_MOST: PART === 'accounts' ? '2' : '6', CHROME_PATH: chromePath, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' };
delete env.NODE_OPTIONS;
async function startDesk() {
  const child = spawn(python, ['-X', 'utf8', file('start.py'), join(code, 'gradharbour'), folder, String(model.address().port), fileURLToPath(new URL('../applyjet/tests/gradharbour', import.meta.url))], { env, stdio: ['pipe', 'pipe', 'inherit'] }), lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await lines.next()).value).url;
  return { child, first: await next(), more: () => { child.stdin.write('more\n'); return next(); }, end: () => new Promise((resolve) => { if (child.exitCode !== null || child.signalCode) return void resolve(); const late = setTimeout(() => child.kill(), 40000); child.on('exit', () => { clearTimeout(late); resolve(); }); child.stdin.end(); }) };
}

// ---------- The app in a Chrome that nobody sees ----------
const view = await openBrowser('ApplyJet window', { worker: { fetch: async () => new Response('') }, env: {}, people: { here: {} } }), page = await view.open('here', '/', { width: 1536, height: 780, phone: false });
// A hand moves between two presses, and the rooms count on it: when another job came under a pointer at rest, a press in the same half second does not count.
const press_ = page.click; page.click = async (css, text) => { await page.ask('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 }); await press_(css, text); if (/strip|goal/.test(css)) await wait(120); }; // the row of customers is drawn anew a moment after a press in it, and its buttons move: a hand is slower than that
const PEOPLE = { 'practice-eva': 'Eva Example', 'practice-liam': 'Liam Sample', 'practice-priya': 'Priya Muster' }, everybody = Object.keys(PEOPLE);
const show = async (url) => { await page.ask('Page.navigate', { url }); await until('the rooms of three customers', () => page.run(`Boolean(globalThis.applyjet) && document.querySelectorAll('.strip .goal').length === 4 && document.querySelectorAll('.room .slot').length > 0 && performance.now() > 600`).catch(no)); }; // nobody presses in the first half second, and the rooms do not count it
const jobs = () => page.run(`applyjet.jobs().map((j) => ({ id: j.id, person: j.person, role: j.role, company: j.company, tab: j.tab, state: j.state, note: j.note, reason: j.reason, help: j.help, asks: j.asks, open: j.running || Boolean(j.tab && ['queue', 'ask', 'you', 'ready'].includes(j.state)),
  typed: [...j.typed.values()].map((t) => ({ label: t.label, value: t.value, by: t.by, proof: t.proof })), steps: j.steps.map((s) => s.text) }))`);
const job = async (id) => (await jobs()).find((one) => one.id === id), becomes = (id, state, ms) => until(async () => { const one = await job(id); return `${id}: ${state}. It is ${one.state}, ${one.note}. ${one.steps.slice(-4).join(' | ')}`; }, async () => { const one = await job(id); return one.state === state && one; }, ms);
const forms = (script) => page.run(`(async () => { const job = (id) => applyjet.jobs().find((one) => one.id === id); ${script} })()`);
// The rooms: how many stand in each, and a card in one of them.
const rooms = () => page.run(`Object.fromEntries([...document.querySelectorAll('.room')].map((one) => [one.dataset.room, Number(one.querySelector('.count').textContent)]))`), stands = (room, id) => `[data-room="${room}"] [data-job="${id}"]`;
const counted = async (wanted) => { let now; await until(() => 'the rooms: ' + q(wanted) + ', they say ' + q(now), async () => { now = await rooms(); return Object.entries(wanted).every(([room, count]) => now[room] === count); }, 5000); };
const named = (label) => `[aria-label="${label}"]`, says = (words) => page.sees('.form-say b', words), press = (words, inside = '.form-card') => page.click(inside + ' :is(button, summary)', words), toasted = (words) => page.sees('#app-toast', words), shutSheet = () => page.click('dialog[open] header ' + named('Close'));
const state = () => page.run(`fetch('/state').then((r) => r.json())`), post = (what, data) => page.run(`fetch('/${what}', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${q(q(data))} }).then(async (r) => ({ status: r.status, ...(await r.json().catch(() => ({}))) }))`);
const refused = async (what, data, words) => { const said = await post(what, data); assert.equal(said.status, 409, what + ' ' + q(data)); if (words) assert.match(said.error, words, what + ' ' + q(data)); };
// What stands in the page of a form, and what a person does there. It goes the way of the app's own orders.
const inLine = (person, work) => page.run(`(async () => { const { cdpClient, browserPage, browserEval } = await import('/engine.js'), { line } = await import('/work.js'), cdp = cdpClient(line(${q(person)})); try { ${work} } finally { await cdp.close(); } })()`);
const inChrome = (person, tab, script) => inLine(person, `return await browserEval(cdp, (await browserPage(cdp, ${q(tab)})).sessionId, ${q(script)});`);
const mouse = (person, tab, one) => inLine(person, `const { sessionId } = await browserPage(cdp, ${q(tab)}), box = await browserEval(cdp, sessionId, ${q(`(() => { const one = ${one}; one.scrollIntoView({ block: 'center', behavior: 'instant' }); const { left, top, width, height } = one.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; })()`)});
  for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...box, button: 'left', clickCount: 1 }, sessionId);`);
const windowOf = (person, tab) => inLine(person, `const { left, top, width, height } = (await cdp.send('Browser.getWindowForTarget', { targetId: ${q(tab)} })).bounds; return [left, top, width, height];`);
// A person reads the form and presses Submit, in the page itself.
async function submit({ person, tab, role }) {
  if (role === 'larkspur-mills') { await mouse(person, tab, `document.querySelector('gh-human iframe')`); await until('the human check', () => inChrome(person, tab, `Boolean(document.querySelector('[name=g-recaptcha-response]')?.value)`)); }
  try { await mouse(person, tab, `[...document.querySelectorAll('button')].find((one) => one.offsetParent && /^(Submit|Send)( application)?$/i.test(one.textContent.trim()))`); } catch (error) {
    throw new Error(`Submit of ${person}/${role} can not be pressed: ${error.message} The page says: ` + await inChrome(person, tab, `location.pathname + ' ' + document.body.innerText.replace(/\\s+/g, ' ').slice(0, 900)`).catch((each) => each.message));
  }
}
// All three have an account at Northolme. Where the password that is saved does not fit, a person signs in, and the page says how.
const signIn = ({ person, tab }) => inChrome(person, tab, `(() => { const seen = (css) => [...document.querySelectorAll(css)].find((x) => x.offsetParent), box = seen('#password [name=password]');
  if (box) { box.value = 'Practice-1234'; box.form.requestSubmit(); } else seen('#register a')?.click(); })()`);
const SAID = { 'Why would you like to work at Brindlewick?': 'I like how you treat your customers.', 'How many years have you worked in finance?': '2', 'Postal code': 'D02 X285', 'Which days can you work?': 'Weekdays\nSaturdays',
  'Do you have the right to work in the UK?': 'No', 'Do you need sponsorship to work in the United Kingdom?': 'Yes, I do', 'Expected salary (GBP)': '36000', 'Which email marketing tools have you used?': 'Dotdigital', 'Do you have your own car?': 'No', 'Have you used Python at work?': 'No', 'What is your notice period?': 'Less than 1 month',
  'What is your level of English?': 'Advanced' }, MAIL = 'Practice email from Everleigh: your code is 482913';
// Somebody answers in the app: a press on a choice, words in a box.
async function answer({ id, company, asks }) {
  await forms(`applyjet.open(job(${q(id)}));`); await page.sees('.form-card h1', company);
  for (const [n, { question }] of asks.entries()) {
    const at = `.form-asks > :nth-child(${n + 1})`, words = (SAID[question] ?? 'Yes').split('\n'), kind = await page.run(`(() => { const one = document.querySelector(${q(at)}); return ['label.pick', 'select', 'input, textarea'].find((css) => one.querySelector(css)); })()`);
    if (kind === 'label.pick') for (const word of words) {
      const index = await page.run(`[...document.querySelectorAll(${q(at + ' label.pick')})].findIndex((x) => x.textContent.trim() === ${q(word)})`);
      assert.notEqual(index, -1, question + ' offers ' + word); await page.click(`${at} label.pick:nth-of-type(${index + 1})`);
      await page.until(`document.querySelectorAll(${q(at + ' label.pick')})[${index}].querySelector('input').checked`, question + ' takes ' + word);
    } else if (kind === 'select') await page.pick(at + ' select', words[0]); else await page.type(`${at} :is(input, textarea)`, words.join(' '));
  }
  await press('Fill it in');
  const last = 'You said: ' + asks.at(-1).question;
  await until(async () => `the answers of ${id} arrive. The app says: ${await page.text('.toast')}`, async () => (await job(id)).steps.some((step) => step.startsWith(last)));
}
// Every form holds the details of its own customer, and no word of another.
const WHO = { 'practice-eva': { first: 'Eva', last: 'Example', phone: '1', town: 'Dublin, County Dublin, Ireland', python: 'Yes', notice: ['month', '1 month', '1 month', 'One month'], pay: '42000', move: 'Yes', visa: 'Stamp 1G', school: 'Fictional University', year: '2022', tools: 'Mailchimp', english: 'Advanced', licence: 'Yes', title: 'Data Assistant' },
  'practice-liam': { first: 'Liam', last: 'Sample', phone: '2', town: 'Cork, Ireland', python: 'No', notice: ['short', '2 weeks', 'Less than 1 month', 'Two weeks'], pay: '47000', move: 'Yes', visa: 'EU/EEA/UK citizen', school: 'Made-up College', year: '2019', tools: 'Dotdigital', english: 'Native', licence: 'Yes', title: 'Accounts Assistant' },
  'practice-priya': { first: 'Priya', last: 'Muster', phone: '3', town: 'Galway, Ireland', python: 'Yes', notice: ['long', '3 months', '3 months', 'Three months'], pay: '55000', move: 'No', visa: 'Stamp 4', school: 'Example Institute', year: '2020', tools: 'Dotdigital', english: 'Advanced', licence: 'No', title: 'Support Engineer' } };
async function compare(one) {
  const has = await inChrome(one.person, one.tab, 'window.filled()'), me = WHO[one.person], full = me.first + ' ' + me.last, mail = me.first.toLowerCase() + '@example.com', phone = '+353 85 000 000' + me.phone, cv = me.first + '-' + me.last + '-CV.pdf', start = new Date(Date.now() + 45 * 86400000);
  const want = { aldermoor: { first: me.first === 'Liam' ? 'Liam Quentin' : me.first, last: me.last, email: mail, phone, cv, dial: 'Ireland +353', town: me.town, letter: me.first + '-' + me.last + '-Letter.pdf', right: 'Yes', sponsor: 'No', python: me.python },
    brindlewick: { full, email: mail, phone, cv, linkedin: 'https://www.linkedin.com/in/' + (me.first + '-' + me.last).toLowerCase(), notice: me.notice[0], why: SAID['Why would you like to work at Brindlewick?'], consent: true },
    'calder-finch': { right: 'Yes', without: 'Yes', python: me.python, adult: 'Yes', move: me.move }, dunmarrow: { first: me.first, last: me.last, email: mail, phone, cv, title: me.title, years: '2', pay: me.pay }, everleigh: { full, email: mail, phone, cv, country: 'Ireland' },
    fennimore: { first: me.first, last: me.last, email: mail, cv, right: 'Yes', visa: me.visa, adult: 'Yes', heard: 'Job posting' }, glenhaven: { first: me.first, last: me.last, email: mail, phone, cv, country: 'Ireland', post: 'D02 X285', school: me.school, year: me.year }, harrowgate: { full, email: mail, cv, adult: 'yes', days: ['week', 'sat'], consent: true },
    'larkspur-mills': { full, email: mail, phone, cv }, isleworth: { first: me.first, last: me.last, email: mail, phone, cv, right: 'No', sponsor: 'Yes, I do', pay: '36000', notice: me.notice[1] }, 'juniper-lane': { full, email: mail, again: mail, cv, trap: '', promo: '', post: 'D02 X285', tools: me.tools, english: me.english, licence: me.licence }, 'kestrel-bay': { full, email: mail, cv },
    merrowdale: { country: 'Ireland', first: me.first, last: me.last, phone, cv, title: me.title }, northolme: { full, email: mail, phone, cv, right: 'Yes' }, 'osprey-quay': { first: me.first, last: me.last, phone, cv, notice: me.notice[2] },
    'pinder-moss': { first: me.first, last: me.last, email: mail, phone, paper: cv, more: '', notice: me.notice[3], day: String(start.getDate()).padStart(2, '0'), month: String(start.getMonth() + 1).padStart(2, '0'), year: String(start.getFullYear()), right: 'Yes', pay: me.pay }, quillmere: { full, email: mail, phone, pool: false, cv, notice: me.notice[1], right: 'Yes' } }[one.role];
  for (const [field, value] of Object.entries(want)) assert.deepEqual(has[field], value, one.id + ', ' + field);
  assert.equal(one.steps.some((text) => /^The AI read the page/.test(text)), ['pinder-moss', 'quillmere'].includes(one.role), one.id + ': the AI reads only the pages that our filler does not know');
  if (one.role === 'quillmere') assert.deepEqual(await inChrome(one.person, one.tab, 'window.touched'), [], one.id + ': no trap is touched');
  for (const other of Object.values(WHO)) if (other !== me) assert.doesNotMatch(JSON.stringify(has), new RegExp(other.first + '|' + other.last + '\\b(?! *Institute)|000000' + other.phone), one.id + ' has nothing of ' + other.first);
}

// ---------- How it looks ----------
const SIZES = { laptop: [1536, 780], computer: [1366, 768], 'ipad-sideways': [1180, 820], tablet: [1024, 768], 'phone-sideways': [844, 390], ipad: [820, 1180], beside: [420, 780], window: [460, 900], phone: [390, 844], small: [320, 640] }, faults = [];
const shape = ([width, height], theme = 'light') => Promise.all([page.ask('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
  page.ask('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: theme }] })]);
// Nothing stands out at the side, nothing is cut off or lies under something else, everything can be read and pressed, and no word is one of the program's own.
const MEASURE = `(() => {
  const wide = innerWidth, high = innerHeight, root = document.querySelector('dialog[open]') ?? document.body, out = [], add = (one, what) => out.push(one.tagName.toLowerCase() + '.' + String(one.className.baseVal ?? one.className).trim().replace(/\\s+/g, '.') + ' "' + (one.getAttribute('aria-label') || one.textContent).trim().replace(/\\s+/g, ' ').slice(0, 40) + '" ' + what);
  const parts = (text) => { const all = (text.match(/[\\d.]+/g) || []).map(Number), many = /^color/.test(text) ? 255 : 1; return [all[0] * many, all[1] * many, all[2] * many, all[3] ?? 1]; }, over = ([r, g, b, a], under) => [r, g, b].map((one, n) => one * a + under[n] * (1 - a));
  const ground = (one) => { const all = []; for (let at = one; at; at = at.parentElement) all.unshift(parts(getComputedStyle(at).backgroundColor)); return all.reduce((under, color) => over(color, under), [255, 255, 255]); };
  const light = (color) => { const [r, g, b] = color.map((one) => one / 255).map((one) => (one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const slides = (one) => { for (let at = one.parentElement; at; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowX) && at.scrollWidth > at.clientWidth + 1) return true; return false; }; // a row that a finger moves sideways
  // A button is looked at where it stands when somebody has scrolled to it: what stays in its place, like the bar of a phone, covers only what has not come up yet.
  const covers = (one) => { const { left, top, width, height } = one.getBoundingClientRect(), over = document.elementFromPoint(left + width / 2, top + height / 2); return over && !one.contains(over) && !over.contains(one) ? over : null; };
  const lies = (one) => {
    if (!covers(one)) return null;
    const rolled = []; for (let at = one.parentElement; at; at = at.parentElement) rolled.push([at, at.scrollLeft, at.scrollTop]);
    one.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); const over = covers(one);
    for (const [at, left, top] of rolled) at.scrollTo({ left, top, behavior: 'instant' });
    return over;
  };
  if (document.documentElement.scrollWidth > wide) out.push('the page slides sideways: ' + document.documentElement.scrollWidth + ' by ' + [...document.body.querySelectorAll('*')].filter((one) => one.checkVisibility() && one.getBoundingClientRect().right > wide + 1 && !slides(one)).slice(0, 4).map((one) => one.tagName + '.' + (one.className.baseVal ?? one.className)).join(', '));
  for (const one of root.querySelectorAll('*')) {
    if (!one.checkVisibility({ visibilityProperty: true }) || !one.getClientRects().length || one.closest('svg, .paper, .screen, .toast')) continue;
    const box = one.getBoundingClientRect(), look = getComputedStyle(one), words = [...one.childNodes].some((kid) => kid.nodeType === 3 && kid.data.trim());
    if (box.width && (box.right > wide + 1 || box.left < -1) && !slides(one)) add(one, 'stands out: ' + Math.round(box.left) + ' to ' + Math.round(box.right));
    if (one.matches('button, select, input:not([type=checkbox], [type=radio]), textarea, summary') && box.height < 24 && !one.closest('.stepper, .switch')) add(one, 'is ' + Math.round(box.height) + ' high'); // a switch can be pressed around it as well
    if (one.matches('.btn') && (box.height > 64 || box.width > 460)) add(one, 'is stretched: ' + Math.round(box.width) + ' x ' + Math.round(box.height));
    if ((words ? look.textOverflow !== 'ellipsis' && !one.querySelector('.switch') && !one.closest('.bars') : one.matches('.btn')) && one.scrollWidth > one.clientWidth + 1 && look.display !== 'inline') add(one, 'is cut off'); // three dots say that there is more
    if (one.matches('button') && box.top >= 0 && box.bottom <= high && box.left >= 0 && box.right <= wide) { const over = lies(one); if (over) add(one, 'lies under ' + over.tagName + '.' + (over.className.baseVal ?? over.className)); }
    if (words && !one.closest(':disabled, [aria-disabled=true], .face')) { const under = ground(one), [x, y] = [light(over(parts(look.color), under)), light(under)].sort((a, b) => b - a), much = (x + 0.05) / (y + 0.05); if (much < 4.4) add(one, 'is hard to read: ' + much.toFixed(2)); }
  }
  if (/\\b(?:undefined|null|NaN)\\b|\\[object/.test(root.innerText)) out.push('a word that no person writes');
  if (root.querySelector('[placeholder]')) out.push('a box with an example in it');
  if (root.querySelector('.strip')?.checkVisibility() && root.querySelectorAll('.strip [aria-pressed=true]').length !== 1) out.push('who is chosen can not be seen');
  for (const one of root.querySelectorAll('.room ul, .form-body')) if (one.checkVisibility() && one.clientHeight < 200 && one.scrollHeight > one.clientHeight + 1) add(one, 'has only ' + one.clientHeight + ' px');
  return [...new Set(out)].slice(0, 12);
})()`;
const picture = async (name) => { if (process.env.PICTURES) { await mkdir(process.env.PICTURES, { recursive: true }); await writeFile(join(process.env.PICTURES, name + '.png'), Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } };
// Every size, light and dark, and with wider letters than those of this computer: other systems have them.
async function looks(name, sizes = Object.keys(SIZES)) {
  for (const size of sizes) for (const theme of ['light', 'dark']) {
    await shape(SIZES[size], theme); await page.run(`new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 40)); })`);
    faults.push(...(await page.run(MEASURE)).map((one) => `${name}, ${size}, ${theme}: ${one}`));
    await picture(name + '-' + size + (theme === 'dark' ? '-dark' : ''));
    if (theme === 'light') faults.push(...(await page.run(`(() => { const wide = new CSSStyleSheet(); wide.replaceSync('* { font-family: Verdana, DejaVu Sans, sans-serif !important; letter-spacing: .45px !important; }'); document.adoptedStyleSheets = [wide]; const said = ${MEASURE}; document.adoptedStyleSheets = []; return said; })()`)).map((one) => `${name}, ${size}, wide letters: ${one}`));
  }
  await shape(SIZES.laptop);
}

if (PART !== 'forms') await put('beside');
let desk = await startDesk(), passed = '';
try {
  await show(desk.first);
  step('open');
  if (PART === 'forms') {
  // ---------- From found to sent, one job ----------
  await page.sees('header.top .chip', 'Practice');
  assert.deepEqual(await rooms(), { found: 39, cv: 12, apply: 0, you: 0, sent: 0 }, 'seventeen jobs of each customer: four have their CV');
  const start = await jobs();
  for (const person of everybody) assert.equal(start.filter((one) => one.person === person).length, 17);
  // Stop works in the middle of a form. What a person writes meanwhile stays when it goes on.
  const liam = 'practice-liam/aldermoor', pressed = Date.now();
  await put('hold');
  await page.click(stands('cv', liam) + ' button', 'Approve');
  await page.click(stands('apply', liam) + ' button', 'Open the form');
  await page.sees('.form-card h1', 'Aldermoor'); await page.sees('.form-who', 'Liam Sample'); await page.sees('.form-who', 'liam@example.com');
  await until('the AI is asked', async () => /^Looks in the facts/.test((await job(liam)).note));
  await press('Stop'); await says('Stops'); await drop('hold');
  const stopped = await becomes(liam, 'paused', 8000);
  await says('Stopped. What is filled in stays');
  await inChrome('practice-liam', stopped.tab, `(() => { const box = document.querySelector('[name=first]'); box.value = 'Liam Quentin'; box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await press('Go on');
  // Another name than the customer's stops the form. Somebody who knows that it is theirs, a second name, says so, and it goes on.
  const second = await becomes(liam, 'stop'); assert.deepEqual([second.reason, second.note], ['mixed', 'Another name stands in this form: Liam Quentin']); await page.sees('.form-say .small', 'It has to be Liam Sample.'); await press('This is right');
  // What no fact proves is asked here, and only a whole answer goes into the form.
  assert.deepEqual((await becomes(liam, 'ask')).asks.map((one) => one.question), ['Have you used Python at work?']);
  await press('Fill it in'); await toasted('Every question needs an answer.');
  await answer(await job(liam));
  const ready = await becomes(liam, 'ready');
  await says('Filled in. Read it, then press Submit yourself');
  step('one form is filled in, ' + seconds(pressed) + ' s after Approve');
  // Nothing can stand beside the app here: the page shows as a picture. What was filled in is open to read, and stays open.
  await page.until(`document.querySelector('.form-shot img')?.naturalWidth > 200`, 'the picture of the page');
  await press('What it filled in', '.form-view'); await page.sees('.form-list li', 'liam@example.com'); await page.sees('.form-list li', 'Liam-Sample-CV.pdf');
  await compare(ready);
  assert.deepEqual(await told('sent'), [], 'nothing went out: only a person presses Submit');
  // A person presses Submit in the browser of the customer, and the app sees it.
  await submit(ready);
  await becomes(liam, 'sent', 15000); await says('Sent');
  assert.equal(await page.run(`document.querySelector('.form-view details').open`), true, 'the list that somebody reads stays open');
  assert.deepEqual(await told('sent'), ['aldermoor']);
  await toasted('Sent. No other form waits for you.'); await page.gone('.form-view');
  await counted({ apply: 0, you: 0, sent: 1 }); await page.sees(stands('sent', liam));
  step('and sent, ' + seconds(pressed) + ' s after Approve');

  // ---------- A code from an email ----------
  // The employer emails it, and the app types it into the page by itself.
  const code = 'practice-eva/everleigh';
  await page.click(stands('found', code) + ' button', 'Write a CV'); await toasted('On the list. Its CV comes next.');
  await page.click(stands('cv', code) + ' button', 'Approve');
  await page.sees('.notes .said.news', MAIL); await page.click('.notes button', 'Done'); await page.gone('.notes .said');
  assert.ok((await becomes(code, 'ready')).steps.includes('Typed the code from the email'), 'nobody has to type a code');
  await page.click(stands('you', code) + ' button', 'Open the form'); await says('Filled in. Read it, then press Submit yourself');
  await page.click('.form-head ' + named('Back to all customers')); await page.gone('.form-view');
  step('a code');

  // ---------- The two doors and the goal of the day ----------
  const rule = (name) => page.click('dialog[open] .switch' + named(name)), rules = () => page.click('.strip ' + named('Goals and rules'));
  await rules(); await rule('Best jobs get a CV for Eva Example'); await toasted('The best jobs get a CV by themselves.'); await shutSheet();
  await counted({ found: 26, cv: 23 });
  await page.click('header.top button', 'Run now'); await toasted('It starts now.'); await counted({ found: 0, cv: 49 });
  await page.sees('[data-room="found"] .none', 'No job waits here'); await page.sees('[data-room="cv"] .room-end', '25 more. Choose a customer to see all.');
  // One customer: from 85 on a CV goes to its form by itself, up to the goal. The others wait for Approve.
  const own = async (person) => (await jobs()).filter((one) => one.person === person && one.state !== 'new').length;
  await rules(); await rule('85+ goes to the form for Eva Example'); await toasted('From 85 on a CV goes to its form by itself'); await shutSheet();
  await until('five forms of Eva', async () => await own('practice-eva') === 5);
  assert.deepEqual(await Promise.all(everybody.map(own)), [5, 1, 0], 'only hers begin, and five are the goal of her day');
  // Everybody, at the door itself.
  await page.until(`document.querySelector('[data-room="cv"] .switch').getAttribute('aria-checked') === 'mixed'`, 'the door is open for one of three');
  await page.click('[data-room="cv"] .switch'); await page.click('dialog[open] button', 'Switch on for all');
  await until('five forms of each', async () => (await Promise.all(everybody.map(own))).every((count) => count === 5));
  await page.click('.strip button.open', 'Priya Muster'); await page.until(`[...document.querySelectorAll('.room .slot')].every((one) => one.dataset.customer === 'practice-priya')`, 'only the jobs of the customer that is chosen');
  await page.sees('[data-room="cv"] .slot', 'The goal is covered');
  await page.click('.strip button.open', 'All customers');
  step('the doors');

  // Somebody of the team: answers what is asked, signs in where no password fits, does the human checks, reads each form and presses Submit. Codes and new accounts are the program's.
  const asked = {}, most = { work: 0, open: 0 }, byHand = {}, ticked = new Set(), sent = new Map(), kinds = new Set(), began = Date.now();
  async function serve() {
    const all = await jobs();
    most.work = Math.max(most.work, new Set(all.filter((one) => one.state === 'work').map((one) => one.person)).size); most.open = Math.max(most.open, all.filter((one) => one.open).length);
    for (const one of all) {
      assert.notEqual(one.state, 'stop', one.id + ': ' + one.note);
      if (one.state === 'you' && one.reason === 'sign-in' && one.role === 'northolme') { byHand[one.person] ||= one.help; await signIn(one).catch(no); }
      else if (one.state === 'you' && one.reason === 'captcha' && one.role === 'kestrel-bay') {
        if (!ticked.has(one.id)) { ticked.add(one.id); await mouse(one.person, one.tab, `document.querySelector('#human')`); } // the human check: a real press, as a person makes it
      } else if (one.state === 'you') throw new Error(one.id + ' waits for ' + one.reason + ': ' + one.note + '. ' + one.help);
      if (one.state === 'ask') {
        for (const each of one.asks) {
          (asked[one.person] ||= []).push(each.question);
          assert.ok(each.kind === 'consent' || SAID[each.question] && (each.kind !== 'choice' || each.options.includes(SAID[each.question])), one.id + ' asks what nobody expected: ' + q(each));
        }
        // Each kind of question once by hand in the app, the others quickly.
        if (one.asks.some((each) => !kinds.has(each.kind))) { one.asks.forEach((each) => kinds.add(each.kind)); await answer(one); } else await forms(`applyjet.answer(job(${q(one.id)}), ${q(SAID)});`);
      }
    }
    await Promise.all(all.filter((one) => one.state === 'ready' && !sent.has(one.id)).map(async (one) => {
      sent.set(one.id, one);
      // A human check at the end of a form is a person's, like Submit: the form is filled in and waits for both. Every other form waits for Submit alone.
      assert.deepEqual([one.role, one.reason || null, one.note], one.role === 'larkspur-mills' ? [one.role, 'captcha', 'Filled in. Read it, do the human check, then press Submit yourself'] : [one.role, null, 'Filled in. Read it, then press Submit yourself']);
      await compare(one); await submit(one);
    }));
    return all;
  }
  const trouble = async () => 'all the forms. ' + (await jobs()).filter((one) => !['new', 'sent'].includes(one.state)).map((one) => [one.id, one.state, one.note, ...one.steps.slice(-3)].join(' | ')).join('\n');
  await until(trouble, async () => (await serve()).filter((one) => one.state === 'sent').length === 15, 60000);
  await page.sees('.strip .all', '15 of 15 sent today'); await page.sees('.strip button.open', '5 of 5 sent');
  await page.sees('[data-room="cv"] .slot', 'The goal is covered');
  assert.deepEqual(await Promise.all(everybody.map(own)), [5, 5, 5], 'not one form more than the goal');
  step('five of each');
  // A higher goal, pressed here for one customer and set for the others: the next ones begin.
  for (let n = 0; n < 12; n++) await page.click('.strip ' + named('One more a day for Eva Example'));
  await toasted('Saved: 17 applications a day for Eva.');
  await page.run(`applyjet.app.api('PUT', 'app/rooms', { customers: ['practice-liam', 'practice-priya'], goal: 17 })`);
  await until(trouble, async () => (await serve()).every((one) => one.state === 'sent'), 60000);
  const took = seconds(began);
  step('all of them');
  await counted({ found: 0, cv: 0, apply: 0, you: 0, sent: 51 }); await page.sees('.strip .all', '51 of 51 sent today');
  assert.equal(ticked.size, 3, 'a human check waits for a person, each time');
  // Northolme knows all three. For Eva the right password is saved, for Liam none, for Priya an old one.
  assert.deepEqual(Object.keys(byHand).sort(), ['practice-liam', 'practice-priya'], 'a person signs in where no password fits, and nowhere else');
  assert.match(byHand['practice-liam'], /there is an account with this email address already/); assert.match(byHand['practice-priya'], /refused the password/);
  assert.equal(most.work, 3, 'three customers at the same time');
  assert.ok(most.open <= 6, 'never more forms open than this computer has room for: ' + most.open);
  assert.ok(!asked['practice-eva'].some((one) => /Python|email marketing/.test(one)), 'what the facts prove is answered without a person');
  const eva = sent.get('practice-eva/aldermoor').typed;
  assert.ok(eva.some((one) => one.by === 'AI' && /Python/.test(one.proof)), 'and the app shows the proof');
  for (const line of ['First name = Eva', 'Email = eva@example.com', 'CV = Eva-Example-CV.pdf']) assert.ok(eva.some((one) => one.label + ' = ' + one.value === line), 'the app shows what it filled in: ' + line);
  assert.ok(asked['practice-liam'].includes('How many years have you worked in finance?'), 'what they do not prove is asked, also when the AI says 9 years');
  for (const [person, list] of Object.entries(asked)) assert.equal(list.filter((one) => one === 'Postal code').length, 1, person + ' is asked the same thing once for all forms');
  const went = await told('sent');
  assert.deepEqual(Object.entries(Object.groupBy(went, (one) => one)).map(([name, all]) => [name, all.length]).sort(), [...new Set(start.map((one) => one.role))].sort().map((name) => [name, 3]), 'each employer has one application of each customer');

  // ---------- What the app may not do ----------
  await post('work', { person: 'practice-eva' });
  for (const method of ['Network.getAllCookies', 'Storage.getCookies', 'Browser.close', 'Browser.getVersion', 'Browser.setDownloadBehavior', 'Emulation.setUserAgentOverride', 'Target.exposeDevToolsProtocol', 'Page.addScriptToEvaluateOnNewDocument', 'DOM.setFileInputFiles', undefined])
    await refused('cdp', { person: 'practice-eva', messages: [{ id: 1, method }] }, /not allowed/);
  for (const url of ['https://www.linkedin.com/jobs/view/1', 'https://ie.indeed.com/', 'https://glassdoor.co.uk/x']) for (const method of ['Page.navigate', 'Target.createTarget']) await refused('cdp', { person: 'practice-eva', messages: [{ id: 1, method, params: { url } }] }, /a person applies/);
  await refused('cdp', { person: 'somebody', messages: [{ id: 1, method: 'Target.getTargets' }] }, /customer is not on the list/);
  // Only the web, and never an address that carries a name and a password.
  const shop = (await state()).people[0].roles[0].url;
  assert.match(shop, /^http:\/\/aldermoor\.localhost:\d+\/job$/);
  for (const url of ['http://jobs.example.com/1', 'https://eva:secret@jobs.example.com/', 'javascript:alert(1)', 'file:///c:/windows/win.ini', 'https:///x', shop.replace('.localhost', '.example'), 7]) for (const what of ['open', 'hand']) await refused(what, { person: 'practice-eva', url }, /can not be opened/);
  for (const data of [{ person: 'practice-eva', site: 'https://evil.example' }, { person: 'practice-eva', role: '../x' }]) await refused('hand', data, /can not be opened/);
  await refused('hand', { person: 'somebody', site: 'network' }, /customer is not on the list/);
  for (const url of ['https://jobs.example.com/1?a=b', shop]) assert.equal((await post('open', { url })).status, 200);
  assert.deepEqual(await told('opened'), ['https://jobs.example.com/1?a=b', shop]);
  assert.ok((await readdir(join(home, 'practice', 'people'))).every((name) => name.endsWith('-work')), 'and no browser was opened by hand');
  // What it asks of GradHarbour: a plain place there, nothing else. This computer is not connected, and says so.
  for (const path of ['../x', 'app/%2e%2e/%2E%2e/agent', '//evil.example', 'https://evil.example', 'app\\x', 'app#x', ' app', '', 7]) await refused('as', { method: 'GET', path }, /page is not on the list/);
  await refused('as', { method: 'TRACE', path: 'app' }, /not on the list/); await refused('as', { method: 'GET', path: 'app/rooms?customer=practice-eva' }, /not connected to GradHarbour/);
  for (const [path, words] of [['../x', /not on the list/], ['candidates/c-1/cv/x', /not connected/]]) assert.match(await page.run(`fetch('/as?path=' + ${q(encodeURIComponent(path))}).then(async (r) => r.status + ' ' + (await r.json()).error)`), new RegExp('^409 .*' + words.source));
  // The day of the real customers, somebody who is no customer, a browser that there is not.
  for (const what of ['pause', 'start', 'wake']) await refused('day', { what }, /for real customers/);
  await refused('place', { person: 'somebody', how: 'front' }); await refused('shut', { person: 'practice-eva', use: 'both' }); await refused('rm', {});
  assert.deepEqual(await post('place', { how: 'beside' }), { status: 200, box: null }, 'where nothing can stand beside the app');
  passed = '51 forms for three customers from found to sent, 49 of them in ' + took + ' s, each with its own details, with log-ins, new accounts and codes, and sent by a person.';
  } else if (PART === 'rooms') {
  const SOME = ['laptop', 'ipad', 'beside', 'phone-sideways', 'small'], [EVA, LIAM, PRIYA] = everybody, [works, line, halted, done] = ['aldermoor', 'dunmarrow', 'brindlewick', 'calder-finch'].map((role) => EVA + '/' + role), [asks, later] = [LIAM + '/brindlewick', LIAM + '/dunmarrow'], [ready, mixed, signs] = [PRIYA + '/everleigh', PRIYA + '/aldermoor', PRIYA + '/northolme'];
  const approve = async (id) => { await page.click(stands('cv', id) + ' button', 'Approve').catch(async (error) => { const one = (await jobs()).find((each) => each.id === id); throw new Error(`${error.message}. It is ${one ? one.state + ', ' + one.note : 'no job with a form'}. In the room ${await page.run(`document.querySelector('[data-job="${id}"]')?.closest('[data-room]')?.dataset.room`)}. The rooms: ${q(await rooms())}. The page says: ${await page.run(`document.querySelector('#app-toast')?.innerText`)}`); }); await page.gone(stands('cv', id)); }, thinks = (id) => until('the AI is asked for ' + id, async () => { const one = await job(id); return /^Looks in the facts/.test(one.note) && one; }), rules = (customers, change) => page.run(`applyjet.app.api('PUT', 'app/rooms', ${q({ customers, ...change })})`);
  const writes = ({ person, tab }, name, value) => inChrome(person, tab, `(() => { const box = document.querySelector('[name=${name}]'); box.value = ${q(value)}; box.dispatchEvent(new Event('input', { bubbles: true })); })()`), show_ = async (id) => { await forms(`applyjet.open(job(${q(id)}));`); await page.sees('.form-card h1', (await job(id)).company); };
  const toRooms = () => page.click('.views button', 'Rooms'), back = async () => { await page.click('.form-head ' + named('Back to all customers')); await page.gone('.form-view'); };
  // ---------- One customer, or all ----------
  await page.click('.strip ' + named('One more a day for Priya Muster')); await toasted('Saved: 6 applications a day for Priya.');
  await page.click('.strip ' + named('One less a day for Priya Muster')); await toasted('Saved: 5 applications a day for Priya.');
  await page.click('.strip button.open', 'Liam Sample'); await counted({ found: 13, cv: 4 }); await page.sees('.goal.here', 'Liam Sample');
  await page.click('.goal.here ' + named('Work for Liam Sample')); await toasted('Off. Nothing more is done for Liam.'); await page.sees('.strip button.open', 'Switched off');
  await rules([LIAM], { pass: 'auto' }); assert.ok((await jobs()).every((one) => one.state === 'new'), 'no form begins for a customer who is switched off'); await rules([LIAM], { pass: 'person' });
  await page.click('.goal.here ' + named('Work for Liam Sample')); await toasted('On. The computer works for Liam now.');
  await page.click('.goal.here ' + named('Real forms for Liam Sample')); await toasted('That is for real customers.');
  await page.click('.strip button.open', 'All customers'); await counted({ found: 39, cv: 12 }); await page.gone('.goal.here');
  await page.click(stands('found', LIAM + '/kestrel-bay') + ' button', 'Skip'); await toasted('Skipped: '); await counted({ found: 38 });
  // The CV and its advert side by side: one press approves one CV, and the next one is there.
  await page.click(stands('cv', done) + ' button', 'Read'); await page.sees('dialog[open] h2', 'Calder Finch'); await page.sees('dialog[open] .advert', 'A made-up job of a made-up employer');
  await page.until(`document.querySelector('dialog[open] .paper canvas')?.width > 100`, 'the page of the CV');
  await looks('read', SOME);
  await page.click('dialog[open] footer button', 'Approve'); await toasted('Approved. The form opens by itself on the computer.');
  await page.until(`!document.querySelector('dialog[open] h2').textContent.includes('Calder Finch')`, 'the next CV'); await shutSheet();
  step('one customer, or all');

  // ---------- A form in every state ----------
  await approve(asks); await page.click('.strip button.open', 'Priya Muster');
  for (const id of [ready, signs]) { await page.click(stands('found', id) + ' button', 'Write a CV'); await approve(id); }
  await page.click('.strip button.open', 'All customers');
  await submit(await becomes(done, 'ready')); await becomes(done, 'sent', 15000); await becomes(ready, 'ready'); await becomes(asks, 'ask'); await until('a person has to sign in', async () => (await job(signs)).reason === 'sign-in');
  // The page has filled in the address of somebody else, who is signed in there: such a form is never sent.
  await put('hold'); await approve(mixed); await writes(await thinks(mixed), 'email', 'somebody@example.net'); await drop('hold');
  const wrong = await becomes(mixed, 'stop');
  assert.deepEqual([wrong.reason, wrong.note], ['mixed', 'Another email address stands in this form: somebody@example.net']); await page.sees(stands('you', mixed), 'Have a look');
  // One is filled in, one waits for its turn, and one was stopped before it began.
  await put('hold'); await approve(works); await approve(line); await approve(halted); await thinks(works); assert.deepEqual((await jobs()).filter((one) => one.state === 'work').map((one) => [one.id, one.note]), [[works, (await job(works)).note]], 'one form at work'); await page.sees('header.top .doing', 'Fills in a form');
  await page.click('.views button', 'Customers'); await page.click('.tile' + named('Brindlewick, Eva Example: In line. Open it')); await press('Stop'); await says('Stopped before it began'); await back();
  await forms(`applyjet.desk.watched(job(${q(asks)}), 'Olga Owner', true, () => { globalThis.ended = true; });`); await page.sees('.notes .said', 'Olga Owner looks at the form of Brindlewick live');
  await page.sees('.notes .said', MAIL);
  step('a form in every state');

  // ---------- Every page on every screen ----------
  await looks('customers'); await page.click('.who button.open' + named('Open Eva Example')); await page.sees('#person h1', 'Eva Example'); await page.sees('#jobs-list .job', 'Everleigh Systems'); await looks('customer', SOME);
  await toRooms(); await counted({ apply: 3, you: 4, sent: 1 }); await looks('rooms');
  await page.click('.strip button.open', 'Eva Example'); await page.sees('.goal.here', 'Eva Example'); await looks('rooms-one', SOME); await page.click('.strip button.open', 'All customers');
  for (const [name, text] of [['turn', 'Your turn'], ['live', 'Live']]) { await shape(SIZES.phone); await page.click('.dock button', text); await looks(name, ['ipad', 'beside', 'phone-sideways', 'phone', 'small']); }
  await toRooms();
  for (const id of [asks, ready, signs, mixed, works]) { await show_(id); await page.sees('.form-say', id === works ? 'Looks in the facts' : 'stands'); await looks('form-' + (await job(id)).state, ['beside', 'window']); }
  // Where nothing can stand beside the app, the page shows as a picture: that of the form that is open, however late the one of the customer before comes.
  await drop('beside');
  await page.run(`(() => { const { desk } = applyjet, shoot = desk.picture, image = document.querySelector('.form-shot img'); globalThis.strange = [];
    desk.picture = async (one) => { const data = await shoot.call(desk, one); await new Promise((done) => { setTimeout(done, 300); }); return data && data + '#' + encodeURIComponent(one.company); };
    setInterval(() => { const of = decodeURIComponent(image.src.split('#')[1] || ''), open = document.querySelector('.form-card h1')?.textContent; if (of && of !== open) globalThis.strange.push(of + ' in ' + open); }, 10); })()`);
  for (const id of [asks, ready, signs, mixed]) { await show_(id); await page.until(`document.querySelector('.form-shot img')?.naturalWidth > 200`, 'the picture of the page'); await looks('picture-' + (await job(id)).state, SOME); }
  assert.deepEqual(await page.run('strange'), []);
  await put('beside'); await back();
  await page.click('.strip ' + named('Goals and rules')); await page.sees('dialog[open] h2', 'Goals and rules'); await looks('rules', SOME); await shutSheet();
  await page.click('header.top ' + named('More')); await page.sees('dialog[open] h2', 'More'); await looks('more', SOME); await shutSheet();
  await page.click('header.top ' + named('On your phone')); await page.sees('dialog[open] h2', 'On your phone'); await looks('phone', SOME); await shutSheet();
  step('every page on every screen');

  // ---------- The page of a form beside the app ----------
  const HERE = [413, 0, 1100, 860], AWAY = [-3200, 40, 1180, 860], at = async (id) => { const { person, tab } = await job(id); return windowOf(person, tab); }, stood = (id, place) => until(async () => id + ' at ' + place + ', it is at ' + await at(id), async () => String(await at(id)) === String(place), 5000);
  for (const id of [ready, asks, signs, mixed, works]) assert.deepEqual(await at(id), AWAY, id + ' is out of sight');
  await page.click(stands('you', ready) + ' button', 'Open the form'); await page.sees('.form-card h1', 'Everleigh Systems'); await page.sees('.form-say', 'The page stands beside this window. Submit is yours.');
  await stood(ready, HERE); await stood(asks, AWAY); assert.equal(await page.run(`document.querySelector('.form-shot').hidden`), true, 'no picture of a page that stands there');
  // The next one: first those of the same customer, they stand in the same browser.
  await page.click('.form-head button', 'Next, 3 wait'); await page.sees('.form-card h1', 'Northolme Institute'); await stood(signs, HERE); await stood(ready, AWAY);
  await page.click('.form-head button', 'Next, 3 wait'); await page.sees('.form-card h1', 'Everleigh Systems');
  // The wrong address is put right in the page, and Go on takes the form to its end.
  await show_(mixed); await page.sees('.form-say', 'It has to be priya@example.com.'); await writes(await job(mixed), 'email', 'priya@example.com'); await press('Go on');
  await compare(await becomes(mixed, 'ready')); await stood(mixed, HERE);
  // Sent: the next form that waits comes by itself, the same customer's first.
  await submit(await job(mixed)); await says('Sent'); await page.sees('.form-card h1', 'Everleigh Systems'); await stood(ready, HERE);
  await submit(await job(ready)); await says('Sent'); await page.sees('.form-card h1', 'Northolme Institute'); await stood(signs, HERE);
  // Its page is closed by hand: the app says so, and Go on opens it again.
  const { tab } = await job(signs); await inLine(PRIYA, `await cdp.send('Target.closeTarget', { targetId: ${q(tab)} });`);
  await becomes(signs, 'stop'); await says('The page of this form was closed'); await press('Go on'); await until('a person has to sign in again', async () => (await job(signs)).reason === 'sign-in'); assert.notEqual((await job(signs)).tab, tab);
  await stood(signs, HERE);
  // The app has the whole screen again, and Escape leaves a form as well.
  await page.click('header.top ' + named('Give the app the whole screen')); await page.gone('.form-view'); await stood(signs, AWAY); await until('the app has the screen', async () => String((await told('placed')).at(-1)) === ',whole');
  await page.gone('header.top ' + named('Give the app the whole screen'));
  await page.click(stands('you', asks) + ' button', 'Open the form'); await page.sees('.form-card h1', 'Brindlewick'); await page.press('Escape'); await page.gone('.form-view'); await stood(asks, AWAY);
  // Opened and left again at once, before its page has come beside the app: the page goes back out of sight, and the app has the whole screen.
  for (const pause of [0, 40, 150]) {
    await page.run(`(async () => { const [open] = [...document.querySelectorAll(${q(stands('you', asks) + ' button')})].filter((one) => one.textContent.trim() === 'Open the form'); open.click(); await new Promise((done) => setTimeout(done, ${pause})); dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); })()`);
    await page.gone('.form-view'); await wait(600); await stood(asks, AWAY); await until('the app has the screen', async () => String((await told('placed')).at(-1)) === ',whole' || String((await told('placed')).at(-1)).endsWith(',quiet'));
    await page.gone('header.top ' + named('Give the app the whole screen'));
  }
  // Somebody looks at a form from another device: whoever sits here can end it.
  await page.click('.notes button' + named('End the live look of Olga Owner')); assert.equal(await page.run('globalThis.ended'), true);
  // The page comes beside the app in the very moment in which somebody presses an answer. The app gets another shape then, but not under the finger: the press counts. (First the answer is brought to its place, a hand needs longer than that: what came under the mouse a moment ago is not pressed.)
  await forms(`const show = applyjet.desk.show; applyjet.desk.show = (job) => new Promise((done) => { globalThis.comes = async () => { applyjet.desk.show = show; done(await show(job)); }; }); applyjet.open(job(${q(asks)}));`);
  await page.sees('.form-asks label.pick', 'Less than 1 month'); await page.sees('.form-say', 'A picture of the page stands below.'); await wait(400);
  const pick = "[...document.querySelectorAll('.form-asks label.pick')].find((one) => one.textContent.trim() === 'Less than 1 month')", aim = await page.run(`(async () => { ${pick}.scrollIntoView({ block: 'center' }); await new Promise((done) => setTimeout(done, 400)); const { left, top, height } = ${pick}.getBoundingClientRect(); return { x: left + 24, y: top + height / 2 }; })()`), mouse = (type) => page.ask('Input.dispatchMouseEvent', { type, ...aim, button: 'left', clickCount: 1 });
  await page.ask('Input.dispatchMouseEvent', { type: 'mouseMoved', ...aim }); await mouse('mousePressed'); await page.run('comes()'); await wait(250); await mouse('mouseReleased');
  await page.sees('.form-say', 'The page stands beside this window.'); assert.equal(await page.run(`${pick}.querySelector('input').checked`), true, 'an answer that was pressed while the page came beside the app');
  await answer(await job(asks)); await becomes(asks, 'ready'); await back();
  step('beside the app');

  // ---------- Pause and Start ----------
  // Pause holds what is filled in just now, what stands in the line and what is approved meanwhile, and no door opens.
  await page.click('header.top button', 'Pause'); await page.sees('header.top .doing', 'Paused'); assert.equal((await job(works)).note, 'Stops');
  await page.click('.views button', 'Customers'); await page.click('.who button.open' + named('Open Liam Sample')); await page.click('#jobs-list .filter button', 'To approve'); await page.click('#jobs-list ' + named('Approve: Dunmarrow')); await toasted('Approved.'); await toRooms();
  await page.sees(stands('apply', later), 'Next in line'); await rules([PRIYA], { pass: 'auto' }); await rules([PRIYA], { pass: 'person' });
  await drop('hold'); await until('it stands in the line', async () => { const one = await job(works); return one.state === 'queue' && one.note === 'Paused. It goes on after Start'; });
  // A form that somebody starts by hand is filled in all the same.
  await page.click(stands('apply', halted) + ' button', 'Open the form'); await press('Go on'); await becomes(halted, 'ask'); await back();
  assert.deepEqual((await jobs()).filter((one) => ['queue', 'work'].includes(one.state)).map((one) => [one.id, one.state]), [[works, 'queue'], [line, 'queue']]); assert.equal((await job(later)).state, 'new');
  await page.click('header.top button', 'Start'); await toasted('It starts now.');
  // It goes on where it was: what the AI found before it had stopped counts.
  const again = await becomes(works, 'ready'); await compare(again); assert.ok(again.typed.some((one) => one.by === 'AI' && /Python/.test(one.proof))); assert.equal(again.steps.filter((one) => /^Opened the page/.test(one)).length, 1);
  await becomes(line, 'ask'); await becomes(later, 'ask'); assert.deepEqual((await told('sent')).sort(), ['aldermoor', 'calder-finch', 'everleigh']);
  passed = 'every button of the rooms and of a form does what it says, and every page fits ' + Object.keys(SIZES).length + ' screens, light and dark.';
  } else {
  const [EVA, LIAM, PRIYA] = everybody, first = (person) => PEOPLE[person].split(' ')[0], mailOf = (person) => person.slice(9) + '@example.com', short = (person) => createHash('sha256').update('gradharbour:' + person).digest('hex').slice(0, 20), people = join(home, 'practice', 'people');
  const refresh = () => post('signed', { person: EVA, site: 'board', yes: false }), opened = async () => Object.fromEntries((await state()).people.map((one) => [one.id, [one.open.hand && 'hand', one.open.work && 'work'].filter(Boolean).join()]));
  // ---------- Only our own window ----------
  const { origin: base, host, port } = new URL(desk.first);
  const raw = (at, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const ask = request(base + at, { method, headers }, (answer) => { answer.resume(); resolve({ status: answer.statusCode, cookie: answer.headers['set-cookie']?.[0] }); });
    ask.on('error', reject); ask.end(body);
  });
  for (const at of ['/', '/state', '/events', '/window.js', '/engine.js', '/as?path=app', '/start', '/start?code=wrong']) assert.equal((await raw(at)).status, 403, at + ' is shut for everybody else');
  const second = (await desk.more()).slice(base.length), let_in = await raw(second), key = let_in.cookie.split(';')[0];
  assert.match(let_in.cookie, /HttpOnly; SameSite=Strict/);
  assert.equal((await raw(second)).status, 403, 'the address opens the window once');
  assert.equal((await raw('/state', { headers: { cookie: key } })).status, 200);
  assert.equal((await raw('/state', { headers: { cookie: key, host: 'evil.example:' + port } })).status, 403, 'another name that leads to this computer');
  for (const origin of [undefined, 'https://evil.example', 'http://localhost:' + port]) for (const at of ['/shut', '/as', '/day']) assert.equal((await raw(at, { method: 'POST', headers: { cookie: key, ...(origin ? { origin } : {}) }, body: '{}' })).status, 403, 'an order from ' + origin);
  assert.equal((await raw('/people.json', { headers: { cookie: key } })).status, 404);

  // ---------- A small computer: two forms stand open at most ----------
  const one = LIAM + '/brindlewick', two = EVA + '/brindlewick', three = PRIYA + '/calder-finch';
  await page.run(`setInterval(() => { globalThis.most = Math.max(globalThis.most || 0, applyjet.jobs().filter((j) => j.running || (j.tab && ['queue', 'ask', 'you', 'ready'].includes(j.state))).length); }, 50)`);
  for (const id of [one, two]) { await page.click(stands('cv', id) + ' button', 'Approve'); await page.gone(stands('cv', id)); }
  await becomes(one, 'ask'); await becomes(two, 'ask');
  await page.click(stands('cv', three) + ' button', 'Approve'); await page.sees(stands('apply', three), 'Next in line');
  // A question waits without its page: what was filled in is kept, and the page is open again in seconds. So one customer's question never stops another customer's form.
  await becomes(three, 'ready');
  const [asks, ...others] = (await jobs()).filter((each) => each.state === 'ask' && !each.tab), other = asks.id === one ? two : one;
  assert.deepEqual(others, [], 'only as many pages close as others need');
  await answer(asks); await becomes(asks.id, 'ready');
  // Now two are filled in and wait for Submit: their pages never close, and the third waits until one of them is sent.
  assert.equal((await job(other)).tab, null); await answer(await job(other)); await wait(3000); assert.equal((await job(other)).state, 'queue');
  await submit(await job(three)); await becomes(three, 'sent', 15000); await compare(await becomes(other, 'ready'));
  assert.equal(await page.run('globalThis.most'), 2);
  await page.click('.form-head ' + named('Back to all customers')); for (const person of everybody) assert.equal((await post('shut', { person, use: 'work' })).status, 200);
  step('a small computer');

  // ---------- Many accounts, each in its own browser, and they stay ----------
  // A browser that is open by hand takes no order from the app. This check sits in front of it as its person does.
  const byHand = async (person, path, method = 'GET') => (await fetch(`http://127.0.0.1:${(await readFile(join(people, short(person), 'DevToolsActivePort'), 'utf8')).split('\n')[0]}/json/${path}`, { method })).json();
  async function sits(person, { url }, script) {
    const there = (await byHand(person, 'list')).find((each) => each.type === 'page' && each.url.startsWith(url));
    if (!there) throw new Error(first(person) + ' has no page of ' + url);
    const wire = new WebSocket(there.webSocketDebuggerUrl);
    try {
      return await new Promise((resolve, reject) => {
        wire.onopen = () => wire.send(q({ id: 1, method: 'Runtime.evaluate', params: { expression: script, returnByValue: true } })); wire.onerror = () => reject(new Error('That page has gone.')); wire.onmessage = ({ data }) => resolve(JSON.parse(data).result?.result?.value);
      });
    } finally { wire.close(); }
  }
  const { sites } = await state(), [network, board, post_] = sites, sheetOf = async (person) => { await page.click('.views button', 'Customers'); await page.click('.who button.open' + named('Open ' + PEOPLE[person])); await page.click('#person ' + named('The browser of ' + PEOPLE[person])); await page.sees('dialog[open] h2', 'The browser of ' + first(person)); };
  const opens = async (person, site) => { await sheetOf(person); await page.click('dialog[open] ' + named('Open ' + site.label)); await page.gone('dialog[open]'); };
  const mailIs = async (person) => (await state()).people.find((one) => one.id === person).mail?.is || null, signsIn = (person, site, address) => sits(person, site, `document.querySelector('input[name=email]').value = '${address}'; document.querySelector('form').submit();`).catch(no);
  for (const person of everybody) for (const site of sites) {
    await opens(person, site); await page.sees('header.top ' + named('Give the app the whole screen'));
    if (site !== network) await byHand(person, 'new?' + encodeURIComponent(site.url), 'PUT'); // a Chrome with a window takes a second page from a second start. One without a window refuses that, so the person opens it here
    await until('the sign-in of ' + site.label, () => sits(person, site, `document.readyState === 'complete' && Boolean(document.querySelector('input[name=email]'))`).catch(no));
    // Beside the Gmail stands what the person has to do, with the address and the password to copy.
    if (site === post_) { await page.sees('.notes', 'Sign in to Gmail as ' + mailOf(person) + ', once.'); await page.click('.notes ' + named('Copy the Gmail address')); await toasted('Email copied'); await page.click('.notes ' + named('Copy the Gmail password')); await toasted('Password copied'); }
    await signsIn(person, site, mailOf(person));
    assert.equal(await until('signed in', () => sits(person, site, `document.getElementById('who')?.textContent`).catch(no)), mailOf(person));
  }
  const signed = Date.now();
  // Nobody has to say that the Gmail is signed in: the title of its window does. The next step stands there at once.
  for (const person of everybody) await until('the Gmail of ' + first(person), async () => await mailIs(person) === 'in');
  await page.sees('.notes', 'Let GradHarbour read the answers and codes of Priya by itself, day and night?'); await page.click('.notes ' + named('Connect the Gmail')); await toasted('Practice: it is connected.'); await page.gone('.notes [aria-label="Connect the Gmail"]');
  const gmails = async () => { await page.click('header.top ' + named('More')); await page.click('dialog[open] ' + named('Open Gmail accounts')); await page.sees('dialog[open] h2', 'Gmail accounts'); }, gmail = (person, part) => `dialog[open] .gmail[data-customer="${person}"] [data-part=${part}]`;
  await gmails(); await page.sees('#gmail-said', '2 of 3 read by themselves, day and night. 3 of 3 signed in on this computer.'); await looks('gmail', ['laptop', 'ipad', 'beside', 'phone-sideways', 'small']);
  await page.click('dialog[open] ' + named('Connect the Gmail of Liam Sample')); await page.sees('#gmail-said', '3 of 3 read by themselves'); await shutSheet();
  // Somebody else's account in Liam's browser, and then nobody's: both are seen, and said above every page.
  await sits(LIAM, post_, `document.querySelector('form').submit();`).catch(no); await until('the sign-in of the mail', () => sits(LIAM, post_, `Boolean(document.querySelector('input[type=password]'))`).catch(no)); await until('signed out', async () => await mailIs(LIAM) === 'out', 15000);
  await page.sees('.notes', 'Gmail wants a new sign-in: Liam.'); await signsIn(LIAM, post_, 'priya@example.com'); await until('another account', async () => await mailIs(LIAM) === 'other');
  await page.click('.notes ' + named('Show the Gmail accounts')); await page.sees(gmail(LIAM, 'here'), 'Another account'); await page.sees(gmail(LIAM, 'here'), 'priya@example.com'); assert.equal(await page.run(`document.querySelector('dialog[open] .gmail[data-customer]').dataset.customer`), LIAM, 'what needs a person stands first'); await shutSheet();
  await sits(LIAM, post_, `document.querySelector('form').submit();`).catch(no); await until('the sign-in of the mail', () => sits(LIAM, post_, `Boolean(document.querySelector('input[type=password]'))`).catch(no)); await signsIn(LIAM, post_, mailOf(LIAM));
  await until('Liam again', async () => await mailIs(LIAM) === 'in'); await page.gone('.notes [aria-label="Show the Gmail accounts"]');
  assert.doesNotMatch(await readFile(join(home, 'practice', 'desk.json'), 'utf8'), /@|example/, 'no address is written down');
  step('three Gmail accounts');
  for (const person of everybody) { await sheetOf(person); await page.click('dialog[open] ' + named('I am signed in: Practice network')); await page.sees('dialog[open] .line', 'Signed in since'); await shutSheet(); }
  await sheetOf(EVA); await looks('browser', ['laptop', 'ipad', 'beside', 'phone-sideways', 'small']);
  await page.click('dialog[open] ' + named('I am signed in: Practice job board')); await page.click('dialog[open] ' + named('Not signed in any more: Practice job board')); await page.sees('dialog[open] ' + named('I am signed in: Practice job board')); await shutSheet();
  assert.deepEqual((await readdir(people)).sort(), everybody.flatMap((person) => [short(person), short(person) + '-work']).sort());
  assert.doesNotMatch((await readdir(people)).join() + await readFile(join(home, 'practice', 'desk.json'), 'utf8'), /eva|liam|priya|example/i, 'no name in the names of the folders, and none in the list');
  // The other browser of the same customer, in which the forms are filled in, stands beside it and knows none of these accounts.
  assert.equal((await post('cdp', { person: EVA, messages: [{ id: 1, method: 'Target.getTargets' }] })).error, 'The browser is closed.', 'a browser that is open by hand takes no order');
  assert.equal((await post('work', { person: EVA })).status, 200); assert.deepEqual(await opened(), { [EVA]: 'hand,work', [LIAM]: 'hand', [PRIYA]: 'hand' });
  const own = await inLine(EVA, `return (await cdp.send('Target.createTarget', { url: ${q(network.url)} })).targetId;`);
  await until('a sign-in page', () => inChrome(EVA, own, `document.readyState === 'complete' && Boolean(document.querySelector('input[name=email]'))`).catch(no));
  assert.equal((await post('shut', { person: EVA, use: 'work' })).status, 200); assert.deepEqual(await opened(), { [EVA]: 'hand', [LIAM]: 'hand', [PRIYA]: 'hand' });
  step('nine sign-ins');

  // ---------- More ----------
  const more = async (title) => { await page.click('header.top ' + named('More')); await page.click('dialog[open] ' + named('Open ' + title)); };
  for (const title of ['Operations', 'Your alerts', 'Computers']) { await more(title); await toasted('This computer is not connected to GradHarbour. Add it in Operations, Team, Computers.'); await page.run(`document.getElementById('app-toast').hidden = true`); }
  assert.deepEqual(await told('opened'), []);
  // What the AI writes by. Without a connection these are the texts that this program has. People read and change them in Operations.
  const { template, prompts } = await post('writing', { person: EVA }), texts = prompts.map((each) => each.label + '\n' + each.text).join('\n');
  assert.deepEqual([template.name, prompts.length], ['GradHarbour', 5]);
  for (const words of ['Reading an advert', 'Human wording', 'Answers in forms', 'Never round up', 'exactly {skill_groups} groups']) assert.ok(texts.includes(words), words);
  assert.doesNotMatch(texts, /\bnull\b/);
  // Another AI: a model on this computer. It is tested first, and one that does not know what the facts say is not used.
  const mind = (kind) => page.click(`dialog[open] label.pick:has(input[value=${kind}])`), test = async (name) => { await page.pick('dialog[open] select', name); await page.click('dialog[open] button', 'Test and use'); };
  await more('AI for the forms'); await page.sees('dialog[open] h2', 'Which AI answers the forms?');
  await mind('gpt'); await page.sees('dialog[open] .note', 'For made-up customers and those an owner allowed every linked AI for'); await page.sees('dialog[open] input[type=password]'); await looks('ai', ['laptop', 'ipad', 'beside', 'phone-sideways', 'small']);
  await mind('local'); await page.until(`document.querySelectorAll('dialog[open] select option').length === 2`, 'the two models');
  await test('says-yes'); await page.sees('dialog[open] .result.stop', 'Not used:'); assert.match(await page.text('dialog[open] .result.stop'), /Not used: [0-3] of 8 right/);
  await test('reads-well'); await page.sees('dialog[open] .result.good', 'Passed: 8 of 8 right'); await shutSheet();
  await page.click('header.top ' + named('More')); await page.sees('dialog[open] .line', 'In use: On this computer'); assert.doesNotMatch(await page.text('dialog[open]'), /Practice/, 'practice has no way into practice'); await shutSheet();
  const byModel = await post('answers', { person: EVA, role: 'aldermoor', questions: [{ id: 'q', question: 'Have you used Python at work?', kind: 'choice', options: ['Yes', 'No'] }] });
  assert.deepEqual(byModel.answers.map((each) => each.answer), ['Yes'], 'the chosen AI answers the forms');
  // The picture for a phone. A camera has read this pattern once (OpenCV), and it leads to the app.
  assert.equal(createHash('sha256').update(await page.run(`import('/qr.js').then(({ squares }) => squares('https://gradharbour.com/staff/app').map((row) => row.map(Number).join('')).join('/'))`)).digest('hex'), 'b87f03ca36aaf4e15ef9a6e4c89accb1fd6249ce9708b3a1f8f1cb25208e1b97');
  step('another AI');

  // ---------- The program ends and starts again, as after a night or an update ----------
  await wait(Math.max(0, signed + 32000 - Date.now())); // Chrome writes a sign-in down within half a minute. Here it is ended at once, because it has no window that could be closed
  for (const person of everybody) { await sheetOf(person); await page.click('dialog[open] ' + named('Close the browser')); await page.sees('dialog[open] .line', 'It is closed.'); await shutSheet(); }
  assert.deepEqual(await opened(), { [EVA]: '', [LIAM]: '', [PRIYA]: '' });
  // "Check all": every Gmail is looked at out of sight, one after the other, and is signed in still.
  const kept = () => readFile(join(home, 'practice', 'desk.json'), 'utf8').then(JSON.parse), before = await kept(); await gmails(); await page.click('dialog[open] ' + named('Check all sign-ins on this computer'));
  await until('all three are looked at', async () => (await told('visited')).length === 3 && !(await state()).mailing, 60000); await shutSheet();
  const after = await kept(); assert.deepEqual((await told('visited')).sort(), everybody.map(short).sort()); for (const person of everybody) { assert.equal(after[short(person)].mail.is, 'in', first(person)); assert.ok(after[short(person)].mail.at >= before[short(person)].mail.at); }
  assert.deepEqual(await opened(), { [EVA]: '', [LIAM]: '', [PRIYA]: '' }, 'and closed again');
  step('looked at out of sight');
  await desk.end(); await page.sees('.notes .said', 'The program behind this window has ended. Close it and open ApplyJet again.');
  step('ended');
  await rm(file('seen.txt')); desk = await startDesk(); await show(desk.first);
  for (const person of everybody) await opens(person, network);
  await until('three accounts side by side', async () => new Set((await told('seen')).map(([, who]) => who)).size >= 3);
  assert.deepEqual([...new Set((await told('seen')).map((each) => each.join(' ')))].sort(), everybody.map((person) => 'network ' + mailOf(person)).sort(), 'every browser is still signed in, as its own customer');
  // Another start finds the browsers that are open by hand. They stay as they are, also while forms are filled in beside them.
  await desk.end(); desk = await startDesk(); await show(desk.first);
  assert.deepEqual(await opened(), { [EVA]: 'hand', [LIAM]: 'hand', [PRIYA]: 'hand' });
  assert.equal((await post('work', { person: EVA })).status, 200); assert.equal((await post('shut', { person: LIAM, use: 'hand' })).status, 200);
  assert.deepEqual(await opened(), { [EVA]: 'hand,work', [LIAM]: '', [PRIYA]: 'hand' });
  // Sign out everywhere: both browsers of this customer go, the others stay.
  await sheetOf(PRIYA); await page.click('dialog[open] ' + named('Delete the browser')); await page.click('dialog.small-sheet button', 'Delete'); await toasted('Deleted.');
  assert.deepEqual((await readdir(people)).sort(), [EVA, LIAM].flatMap((person) => [short(person), short(person) + '-work']).sort());
  assert.deepEqual((await state()).people.map((each) => [Object.keys(each.sites).length, each.kept]), [[2, true], [2, true], [0, false]]); await shutSheet();
  step('found again');

  // ---------- One window at a time, and a new version ----------
  const jobs_ = await page.run('applyjet.jobs().length'), again = await view.open('here', '/', { width: 1536, height: 780, phone: false }); await again.ask('Page.navigate', { url: await desk.more() });
  await page.sees('.notes .said', 'ApplyJet is open in another window. Close this one.'); await again.until(`globalThis.applyjet?.jobs().length === ${jobs_}`, 'the app in the other window'); await again.close();
  await show(await desk.more());
  // A new version: the window hears of it by itself, also when nothing else happens. It starts again on the same page when nobody is in the middle of something.
  const renewals = async () => (await told('renewed')).length, old = await page.run('location.hash');
  await page.run("location.hash = '#customers'"); await put('newer'); await page.sees('.notes .said', 'A new version is here. It starts by itself when no form is under way and nobody uses this window.');
  await page.run(`const one = document.createElement('textarea'); one.id = 'made-up'; document.body.append(one); one.value = 'half a sentence'; one.dispatchEvent(new Event('input', { bubbles: true })); globalThis.clock = Date.now; Date.now = () => clock() + 11 * 60000; 1`);
  await wait(6000); assert.equal(await renewals(), 0, 'not while words stand there that were not saved');
  await page.run("document.getElementById('made-up').remove()"); await until('it starts again by itself', async () => (await renewals()) === 1, 12000);
  assert.equal(await readFile(join(home, 'practice', 'window.at'), 'utf8'), '#customers', 'and the next window opens on the same page');
  await page.run(`Date.now = clock; location.hash = ${JSON.stringify(old)}`); await drop('newer'); await page.gone('.notes .said', 'A new version is here'); await show(await desk.more());
  // It waits for the forms that are under way.
  await page.click(stands('cv', LIAM + '/dunmarrow') + ' button', 'Approve'); await becomes(LIAM + '/dunmarrow', 'ask');
  const before_ = await renewals(); await put('newer'); await page.sees('.notes .said', 'A new version is here.'); await page.run('globalThis.clock = Date.now; Date.now = () => clock() + 11 * 60000; 1'); await wait(6000); assert.equal(await renewals(), before_, 'a form is under way');
  await page.run('Date.now = clock; 1'); await page.click('.notes button', 'Start it now'); await until('it starts again', async () => (await renewals()) > before_); assert.deepEqual(await told('launched'), []);
  await desk.end(); assert.deepEqual(await told('launched'), [['window', '--practice']], 'the new one opens when this one has ended');
  passed = 'nine accounts stay signed in side by side, each Gmail says itself who is signed in, nobody else can open the window or give an order, and two forms at most stand open on a small computer.';
  }
  assert.deepEqual(faults, [], 'how it looks');
  assert.deepEqual(page.problems.filter((one) => !/\b409\b|ERR_CONNECTION|ERR_INCOMPLETE|ERR_EMPTY_RESPONSE|ERR_CONTENT_LENGTH/.test(one)), [], 'no error on the page'); // what a page says of a program that has ended
  console.log('ApplyJet window, ' + PART + ' passed: ' + passed);
} catch (error) {
  await picture('trouble').catch(() => {});
  if (faults.length) console.log('How it looks:\n' + faults.join('\n'));
  throw error;
} finally {
  await writeFile(join(home, 'practice', 'window.end'), '').catch(() => {}); // the browsers that are open by hand close too: nothing of this check stays behind
  await desk.end();
  // A program that made room for a new version leaves its browsers open for it. Here nobody comes for them.
  await Promise.all((await readdir(join(home, 'practice', 'people')).catch(() => [])).map(async (one) => {
    const [port, path] = (await readFile(join(home, 'practice', 'people', one, 'DevToolsActivePort'), 'utf8').catch(() => '')).trim().split('\n');
    if (path) await new Promise((done) => { const wire = new WebSocket('ws://127.0.0.1:' + port + path); wire.onopen = () => wire.send('{"id":1,"method":"Browser.close"}'); wire.onclose = wire.onerror = done; setTimeout(done, 4000).unref(); });
  }));
  await view.close();
  model.close(); model.closeAllConnections();
  await wait(500);
  await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
}
