import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { packComputers } from './pack-computers.mjs';

// The ApplyJet window (docs/APPLYJET-WINDOW.md) as a computer of the team gets it: the packed program, a real Chrome for each of three made-up customers, and
// the twelve made-up employers. Each form gets the details of its own customer, sign-ins stay apart and stay, nobody else can give an order, nothing goes
// out before a person presses Submit. Fictional people only, nothing leaves the computer. PICTURES=<folder> keeps pictures of every size.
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
// Two halves at the same time: the forms, and the accounts that stay signed in.
if (!process.env.PART) {
  const codes = await Promise.all(['forms', 'accounts'].map((PART) => new Promise((resolve) => { spawn(process.execPath, [process.argv[1]], { env: { ...process.env, PART }, stdio: 'inherit' }).on('exit', resolve); })));
  process.exit(codes.some((one) => one !== 0) ? 1 : 0);
}
const PART = process.env.PART, born = Date.now(), step = (what) => { if (process.env.TIMES) console.log(PART + ' ' + ((Date.now() - born) / 1000).toFixed(1) + ' s: ' + what); };
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
// The times are those of a quick computer that does nothing else. Beside other checks, or on GitHub, it may take four times as long.
let last = ''; // why something did not work that is tried again
const no = (error) => { last = error.message; return null; };
const until = async (what, look, ms = 25000) => {
  last = '';
  for (const end = Date.now() + ms * 4; Date.now() < end; await wait(150)) { const found = await look(); if (found) return found; }
  throw new Error('Waited too long: ' + (typeof what === 'string' ? what : await what()) + (last && '. ' + last));
};

// ---------- The program, as a computer has it ----------
const folder = await mkdtemp(join(tmpdir(), 'gh-window-')), home = join(folder, 'home'), code = join(folder, 'code');
await writeFile(join(folder, 'app.zip'), packComputers().zip);
execFileSync(python, ['-m', 'zipfile', '-e', join(folder, 'app.zip'), code]);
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
// Claude has a stand-in that reads the facts it is given; what it says is held against them by the real form_answers.py.
await writeFile(join(folder, 'start.py'), `import json, sys
sys.path[:0] = [sys.argv[1]]
import desk
SAYS = {"Have you used Python at work?": ("Yes", "Python"), "Which email marketing tools have you used?": ("Mailchimp", "Mailchimp"), "How many years have you worked in finance?": ("9", "Excel")}
def proven(self, d):
    text = ""
    for n, q in enumerate(d["questions"], 1):
        answer, word = SAYS.get(q["question"], ("Unknown", ""))
        proof = next((x for x in d["facts"].splitlines() if word and word in x), "")
        text += f"[{n}]\\nAnswer: {answer if proof else 'Unknown'}\\nProof: {proof}\\n"
    return self.program("form_answers.py", "check", stdin=json.dumps({**d, "text": text}), timeout=120)[1]
real = desk.Here.proven
desk.Here.proven = lambda self, d: proven(self, d) if (self.trying or self.choice.now())["kind"] == "claude" else real(self, d)
desk.minds.MINDS["local"]["ports"] = (int(sys.argv[3]),)
class Told(list):
    def append(self, x):
        super().append(x)
        with open(sys.argv[2], "a", encoding="utf-8") as f:
            f.write(json.dumps(x) + "\\n")
start = desk.Practice.__init__
def begin(self, tell):
    start(self, tell)
    self.sent, self.seen = Told(), Told()
desk.Practice.__init__ = begin
sys.exit(desk.main(True, False))
`);
const env = { ...process.env, GRADHARBOUR_HOME: home, GRADHARBOUR_HEADLESS: '1', CHROME_PATH: chromePath, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' };
delete env.NODE_OPTIONS;
async function startDesk() {
  const child = spawn(python, ['-X', 'utf8', join(folder, 'start.py'), join(code, 'gradharbour'), join(folder, 'told.txt'), String(model.address().port)], { env, stdio: ['pipe', 'pipe', 'inherit'] }), lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await lines.next()).value).url;
  return { child, first: await next(), more: () => { child.stdin.write('more\n'); return next(); }, end: () => new Promise((resolve) => { const late = setTimeout(() => child.kill(), 40000); child.on('exit', () => { clearTimeout(late); resolve(); }); child.stdin.end(); }) };
}

// ---------- A Chrome that shows the window ----------
const viewer = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + join(folder, 'viewer'), '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=460,900',
  ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
const [port, path] = await until('Chrome starts', async () => { try { return (await readFile(join(folder, 'viewer', 'DevToolsActivePort'), 'utf8')).trim().split('\n'); } catch { return null; } });
const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`), answers = new Map(), problems = [];
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
socket.onmessage = (event) => {
  const said = JSON.parse(event.data);
  if (said.id) { answers.get(said.id)(said); answers.delete(said.id); }
  if (said.method === 'Runtime.exceptionThrown') problems.push(said.params.exceptionDetails.exception?.description || said.params.exceptionDetails.text);
  if (said.method === 'Log.entryAdded' && said.params.entry.level === 'error' && !/\b409\b|ERR_CONNECTION|ERR_INCOMPLETE|ERR_EMPTY_RESPONSE|ERR_CONTENT_LENGTH/.test(said.params.entry.text)) problems.push(said.params.entry.text); // what a page says of a program that has ended
};
let number = 0, page;
const send = (method, params = {}, sessionId = page) => new Promise((resolve, reject) => {
  const id = ++number, late = setTimeout(() => reject(new Error('No answer to ' + method + ' ' + JSON.stringify(params).slice(0, 300))), 60000);
  answers.set(id, (said) => { clearTimeout(late); if (said.error) reject(new Error(method + ': ' + said.error.message)); else resolve(said.result); });
  socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
const { targetInfos } = await send('Target.getTargets', {}, null);
page = (await send('Target.attachToTarget', { targetId: targetInfos.find((one) => one.type === 'page').targetId, flatten: true }, null)).sessionId;
await Promise.all(['Page.enable', 'Runtime.enable', 'Log.enable'].map((one) => send(one)));
const look = async (expression) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
  return result.value;
};
// A click as a person makes it: on what can be seen.
const click = (words, inside = 'body') => look(`(() => { const one = [...document.querySelector(${JSON.stringify(inside)}).querySelectorAll('button, summary')].find((x) => (x.getAttribute('aria-label') || x.textContent).trim().startsWith(${JSON.stringify(words)}) && x.offsetParent && !x.disabled);
  if (!one) return false; one.click(); return true; })()`);
const mustClick = async (words, inside) => { assert.ok(await until('the button ' + words, () => click(words, inside), 8000)); await wait(120); };
const jobs = () => look(`applyjet.jobs().map((j) => ({ id: j.id, person: j.person, role: j.role, tab: j.tab, state: j.state, note: j.note, reason: j.reason, asks: j.asks, typed: [...j.typed.values()].map((t) => ({ label: t.label, value: t.value, by: t.by, proof: t.proof })), steps: j.steps.map((s) => s.text) }))`);
// What stands in the Chrome of a customer, and what a person does there. It goes the way of the window's own orders.
const inChrome = (person, tab, expression) => look(`(async () => { const { cdpClient, browserPage, browserEval } = await import('/engine.js'), { line } = await import('/work.js');
  const cdp = cdpClient(line(${JSON.stringify(person)})); try { return await browserEval(cdp, (await browserPage(cdp, ${JSON.stringify(tab)})).sessionId, ${JSON.stringify(expression)}); } finally { await cdp.close(); } })()`);
const press = (person, tab, css) => look(`(async () => { const { cdpClient, browserPage, browserEval } = await import('/engine.js'), { line } = await import('/work.js');
  const cdp = cdpClient(line(${JSON.stringify(person)})); try { const { sessionId } = await browserPage(cdp, ${JSON.stringify(tab)}), box = await browserEval(cdp, sessionId, ${JSON.stringify("(({ left, top, width, height }) => ({ x: left + width / 2, y: top + height / 2 }))(document.querySelector('" + css + "').getBoundingClientRect())")});
    for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...box, button: 'left', clickCount: 1 }, sessionId); } finally { await cdp.close(); } })()`);
const post = (what, data) => look(`fetch('/${what}', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(data))} }).then(async (r) => ({ status: r.status, ...(await r.json().catch(() => ({}))) }))`);
const picture = async (name) => { if (process.env.PICTURES) { await mkdir(process.env.PICTURES, { recursive: true }); await writeFile(join(process.env.PICTURES, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } };

let desk = await startDesk();
try {
  await send('Page.navigate', { url: desk.first });
  await until('the customers', () => look(`document.querySelectorAll('.person').length === 3`));
  assert.equal(await look(`document.getElementById('mode').hidden`), false, 'it says that this is practice');
  const PEOPLE = { 'practice-eva': 'Eva Example', 'practice-liam': 'Liam Sample', 'practice-priya': 'Priya Muster' };
  const choose = async (name) => { await until(name, () => look(`(() => { const one = [...document.querySelectorAll('.person')].find((x) => x.textContent.includes(${JSON.stringify(name)})); one?.click(); return Boolean(one); })()`)); await wait(150); };
  const told = async () => (existsSync(join(folder, 'told.txt')) ? (await readFile(join(folder, 'told.txt'), 'utf8')).trim().split('\n').filter(Boolean).map((one) => JSON.parse(one)) : []);
  const job = async (person, role) => (await jobs()).find((one) => one.id === person + '/' + role);
  step('open');
  if (PART === 'forms') {
  // ---------- Three customers, twelve forms each ----------
  for (const name of Object.values(PEOPLE)) { await choose(name); await mustClick('Start all', '#one'); }
  // Stop works in the middle of a form. What a person writes meanwhile stays when it goes on.
  await choose('Liam Sample');
  const first = await until('the first form of Liam', async () => { const one = (await jobs()).find((x) => x.person === 'practice-liam' && x.state === 'work' && x.steps.length); return one?.role === 'aldermoor' && one; });
  await mustClick('Stop', '#one .head');
  await until('Liam stops', async () => (await jobs()).filter((one) => one.person === 'practice-liam').every((one) => ['paused', 'ask'].includes(one.state)), 8000);
  await inChrome('practice-liam', first.tab, `(() => { const box = document.querySelector('[name=first]'); box.value = 'Liam J.'; box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await mustClick('Go on with', '#one .head');
  const SAID = { 'Why would you like to work at Brindlewick?': 'I like how you treat your customers.', 'How many years have you worked in finance?': '2', 'Postal code': 'D02 X285', 'Which days can you work?': 'Weekdays\nSaturdays',
    'Do you have the right to work in the UK?': 'No', 'Do you need sponsorship to work in the United Kingdom?': 'Yes, I do', 'Expected salary (GBP)': '36000', 'Which email marketing tools have you used?': 'Dotdigital', 'Do you have your own car?': 'No', 'Have you used Python at work?': 'No', 'What is your notice period?': 'Less than 1 month',
    'What is your level of English?': 'Advanced' };
  const CODES = { everleigh: '482913', fennimore: '730164' }, asked = {}, most = { work: 0 }, typedCode = new Set(), ticked = new Set();
  const began = Date.now();
  // Somebody of the team: answers what is asked, types the codes, and nothing else.
  await until(async () => 'all the forms. ' + (await jobs()).filter((job) => job.state !== 'ready').map((job) => [job.id, job.state, job.note, ...job.steps.slice(-3)].join(' | ')).join('\n'), async () => {
    const all = await jobs();
    most.work = Math.max(most.work, new Set(all.filter((job) => job.state === 'work').map((job) => job.person)).size);
    for (const job of all) {
      assert.notEqual(job.state, 'stop', job.id + ': ' + job.note);
      if (job.state === 'you' && job.reason === 'code' && !typedCode.has(job.id)) {
        typedCode.add(job.id);
        assert.match(await until('the code in the window', () => look(`document.getElementById('notes').textContent`)), new RegExp(CODES[job.role]));
        await inChrome(job.person, job.tab, `(() => { const code = ${JSON.stringify(CODES[job.role])}, boxes = [...document.querySelectorAll('input')].filter((x) => x.offsetParent);
          if (boxes.length > 1) boxes.forEach((x, n) => { x.value = code[n]; x.dispatchEvent(new Event('input', { bubbles: true })); }); else { boxes[0].value = code; boxes[0].dispatchEvent(new Event('input', { bubbles: true })); }
          [...document.querySelectorAll('button')].find((x) => x.offsetParent && /verify|continue|confirm|check/i.test(x.textContent))?.click(); })()`);
      } else if (job.state === 'you' && job.reason === 'captcha' && job.role === 'kestrel-bay') {
        if (!ticked.has(job.id)) { ticked.add(job.id); await press(job.person, job.tab, '#human'); } // the human check: a real press, as a person makes it
      } else if (job.state === 'you' && job.reason !== 'code') throw new Error(job.id + ' waits for ' + job.reason + ': ' + job.note);
      if (job.state === 'ask') {
        for (const one of job.asks) {
          (asked[job.person] ||= []).push(one.question);
          assert.ok(one.kind === 'consent' || SAID[one.question] && (one.kind !== 'choice' || one.options.includes(SAID[one.question])), job.id + ' asks what nobody expected: ' + JSON.stringify(one));
        }
        await look(`(async () => { const j = applyjet.jobs().find((x) => x.id === ${JSON.stringify(job.id)}); applyjet.answer(j, ${JSON.stringify(SAID)}); })()`);
      }
    }
    return all.every((job) => job.state === 'ready');
  }, 60000);
  assert.equal(ticked.size, 3, 'a human check waits for a person, each time');
  const took = ((Date.now() - began) / 1000).toFixed(0);
  assert.equal(most.work, 3, 'three customers at the same time');
  assert.ok(!asked['practice-eva'].some((one) => /Python|email marketing/.test(one)), 'what the facts prove is answered without a person');
  assert.ok((await job('practice-eva', 'aldermoor')).typed.some((one) => one.by === 'AI' && /Python/.test(one.proof)), 'and the window shows the proof');
  assert.ok(asked['practice-liam'].includes('Have you used Python at work?') && asked['practice-liam'].includes('How many years have you worked in finance?'), 'what they do not prove is asked, also when the AI says 9 years');
  for (const [person, list] of Object.entries(asked)) assert.equal(list.filter((one) => one === 'Postal code').length, 1, person + ' is asked the same thing once for all forms');

  step('filled');
  // A human check at the end of a form is a person's, like Submit: the form is filled in and waits for both. Every other form waits for Submit alone.
  for (const one of await jobs()) assert.deepEqual([one.role, one.reason || null, one.note], one.role === 'larkspur-mills' ? [one.role, 'captcha', 'Filled in. Read it, do the human check, then press Submit yourself'] : [one.role, null, 'Filled in. Read it, then press Submit yourself']);
  // Every form holds the details of its own customer, and no word of another.
  const WHO = { 'practice-eva': { first: 'Eva', last: 'Example', phone: '1', town: 'Dublin, County Dublin, Ireland', python: 'Yes', notice: ['month', '1 month'], pay: '42000', move: 'Yes', visa: 'Stamp 1G', school: 'Fictional University', year: '2022', tools: 'Mailchimp', english: 'Advanced', licence: 'Yes', title: 'Data Assistant' },
    'practice-liam': { first: 'Liam', last: 'Sample', phone: '2', town: 'Cork, Ireland', python: 'No', notice: ['short', '2 weeks'], pay: '47000', move: 'Yes', visa: 'EU/EEA/UK citizen', school: 'Made-up College', year: '2019', tools: 'Dotdigital', english: 'Native', licence: 'Yes', title: 'Accounts Assistant' },
    'practice-priya': { first: 'Priya', last: 'Muster', phone: '3', town: 'Galway, Ireland', python: 'Yes', notice: ['long', '3 months'], pay: '55000', move: 'No', visa: 'Stamp 4', school: 'Example Institute', year: '2020', tools: 'Dotdigital', english: 'Advanced', licence: 'No', title: 'Support Engineer' } };
  await Promise.all((await jobs()).map(async (one) => {
    const has = await inChrome(one.person, one.tab, 'window.filled()'), me = WHO[one.person], full = me.first + ' ' + me.last, mail = me.first.toLowerCase() + '@example.com', phone = '+353 85 000 000' + me.phone, cv = me.first + '-' + me.last + '-CV.pdf';
    const want = { aldermoor: { first: me.first === 'Liam' ? 'Liam J.' : me.first, last: me.last, email: mail, phone, cv, dial: 'Ireland +353', town: me.town, letter: me.first + '-' + me.last + '-Letter.pdf', right: 'Yes', sponsor: 'No', python: me.python },
      brindlewick: { full, email: mail, phone, cv, linkedin: 'https://www.linkedin.com/in/' + (me.first + '-' + me.last).toLowerCase(), notice: me.notice[0], why: SAID['Why would you like to work at Brindlewick?'], consent: true },
      'calder-finch': { right: 'Yes', without: 'Yes', python: me.python, adult: 'Yes', move: me.move }, dunmarrow: { first: me.first, last: me.last, email: mail, phone, cv, title: me.title, years: '2', pay: me.pay }, everleigh: { full, email: mail, phone, cv, country: 'Ireland' },
      fennimore: { first: me.first, last: me.last, email: mail, cv, right: 'Yes', visa: me.visa, adult: 'Yes', heard: 'Job posting' }, glenhaven: { first: me.first, last: me.last, email: mail, phone, cv, country: 'Ireland', post: 'D02 X285', school: me.school, year: me.year }, harrowgate: { full, email: mail, cv, adult: 'yes', days: ['week', 'sat'], consent: true },
      'larkspur-mills': { full, email: mail, phone, cv }, isleworth: { first: me.first, last: me.last, email: mail, phone, cv, right: 'No', sponsor: 'Yes, I do', pay: '36000', notice: me.notice[1] }, 'juniper-lane': { full, email: mail, again: mail, cv, trap: '', promo: '', post: 'D02 X285', tools: me.tools, english: me.english, licence: me.licence }, 'kestrel-bay': { full, email: mail, cv } }[one.role];
    for (const [field, value] of Object.entries(want)) assert.deepEqual(has[field], value, one.id + ', ' + field);
    for (const other of Object.values(WHO)) if (other !== me) assert.doesNotMatch(JSON.stringify(has), new RegExp(other.first + '|' + other.last + '\\b(?! *Institute)|000000' + other.phone), one.id + ' has nothing of ' + other.first);
  }));
  const eva = (await job('practice-eva', 'aldermoor')).typed.map((one) => one.label + ' = ' + one.value);
  for (const line of ['First name = Eva', 'Email = eva@example.com', 'CV = Eva-Example-CV.pdf']) assert.ok(eva.includes(line), 'the window shows what it filled in: ' + line + ' in ' + eva.join('; '));
  assert.deepEqual(await told(), [], 'nothing went out: only a person presses Submit');

  step('compared');
  // A person presses Submit in the browser of the customer, and the window sees it.
  const aldermoor = await job('practice-eva', 'aldermoor');
  await inChrome('practice-eva', aldermoor.tab, `document.querySelector('button[type=submit]').click()`);
  await until('Sent', async () => (await job('practice-eva', 'aldermoor')).state === 'sent', 15000);
  assert.deepEqual(await told(), ['aldermoor']);

  step('sent');
  // ---------- What the window may not do ----------
  for (const method of ['Network.getAllCookies', 'Storage.getCookies', 'Browser.close', 'Browser.setDownloadBehavior', 'Target.exposeDevToolsProtocol', 'Page.addScriptToEvaluateOnNewDocument', undefined])
    assert.equal((await post('cdp', { person: 'practice-eva', messages: [{ id: 1, method }] })).status, 409, String(method));
  for (const url of ['https://www.linkedin.com/jobs/view/1', 'https://ie.indeed.com/', 'https://glassdoor.co.uk/x']) for (const method of ['Page.navigate', 'Target.createTarget']) assert.equal((await post('cdp', { person: 'practice-eva', messages: [{ id: 1, method, params: { url } }] })).status, 409, url);
  assert.equal((await post('cdp', { person: 'somebody', messages: [{ id: 1, method: 'Target.getTargets' }] })).status, 409);
  for (const data of [{ person: 'practice-eva', site: 'https://evil.example' }, { person: 'practice-eva', role: '../x' }, { person: 'somebody', site: 'network' }]) assert.equal((await post('hand', data)).status, 409);

  // ---------- Every size, upright and sideways, light and dark ----------
  const fits = `(() => { const wide = innerWidth, out = [], seen = (x) => x.offsetParent && getComputedStyle(x).visibility !== 'hidden';
    if (document.documentElement.scrollWidth > wide) out.push('the page slides sideways');
    for (const x of document.querySelectorAll('body *')) if (seen(x) && !x.closest('svg')) { const r = x.getBoundingClientRect(); if (r.right > wide + 1 || r.left < -1) out.push(x.tagName + '.' + x.className + ' stands out: ' + Math.round(r.right)); }
    for (const x of document.querySelectorAll('button')) if (seen(x) && (x.getBoundingClientRect().height < 34 || x.scrollWidth > x.clientWidth + 1)) out.push('button ' + x.textContent);
    for (const x of document.querySelectorAll('.person b, h1, .job .top b')) if (seen(x) && x.scrollWidth > x.clientWidth + 1) out.push('cut off: ' + x.textContent);
    if (/undefined|null|NaN|object Object/.test(document.body.innerText)) out.push('a word that no person writes');
    if (document.querySelectorAll('.person[aria-current=true]').length !== 1 && document.body.classList.contains('in')) out.push('who is chosen can not be seen');
    for (const x of document.querySelectorAll('.people, .one')) if (seen(x) && x.clientHeight < 250) out.push(x.className + ' has ' + x.clientHeight + ' px');
    return { out: out.slice(0, 5), people: Boolean(document.querySelector('.people').offsetParent), one: Boolean(document.querySelector('.one').offsetParent) }; })()`;
  await choose('Eva Example'); await mustClick('What it filled in', '#one'); await look(`document.querySelectorAll('.note button').forEach((x) => x.click())`);
  const SIZES = { window: [460, 900], phone: [390, 844], 'phone-sideways': [844, 390], ipad: [820, 1180], 'ipad-sideways': [1180, 820], tablet: [1024, 768], computer: [1366, 768], small: [320, 640] };
  for (const [name, [width, height]] of Object.entries(SIZES)) for (const scheme of ['light', 'dark']) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await wait(260);
    const said = await look(fits);
    assert.deepEqual(said, { out: [], people: width >= 740, one: true }, name + ', ' + scheme);
    await picture(name + '-' + scheme);
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await mustClick('All customers', '.bar');
  assert.deepEqual(await look(fits), { out: [], people: true, one: false }, 'back to the customers on a phone');
  await picture('phone-customers');
  await send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 1, mobile: false });

  step('sizes');
  console.log('ApplyJet window, forms passed: 36 forms for three customers in ' + took + ' s, each with its own details, one sent by a person; ' + Object.keys(SIZES).length + ' screens, light and dark.');
  } else {
  // ---------- Only our own window ----------
  const base = new URL(desk.first).origin, host = new URL(desk.first).host;
  const raw = (at, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const ask = request(base + at, { method, headers }, (answer) => { answer.resume(); resolve({ status: answer.statusCode, cookie: answer.headers['set-cookie']?.[0] }); });
    ask.on('error', reject); ask.end(body);
  });
  for (const at of ['/', '/state', '/events', '/window.js', '/engine.js', '/start', '/start?code=wrong']) assert.equal((await raw(at)).status, 403, at + ' is shut for everybody else');
  const second = await desk.more(), opened = await raw(second.slice(base.length)), key = opened.cookie.split(';')[0];
  assert.match(opened.cookie, /HttpOnly; SameSite=Strict/);
  assert.equal((await raw(second.slice(base.length))).status, 403, 'the address opens the window once');
  assert.equal((await raw('/state', { headers: { cookie: key } })).status, 200);
  assert.equal((await raw('/state', { headers: { cookie: key, host: 'evil.example:' + host.split(':')[1] } })).status, 403, 'another name that leads to this computer');
  for (const origin of [undefined, 'https://evil.example', 'http://localhost:' + host.split(':')[1]]) assert.equal((await raw('/shut', { method: 'POST', headers: { cookie: key, ...(origin ? { origin } : {}) }, body: '{}' })).status, 403, 'an order from ' + origin);
  assert.equal((await raw('/people.json', { headers: { cookie: key } })).status, 404);

  // ---------- Many accounts, each in its own browser, and they stay ----------
  const mailOf = (person) => person.slice(9) + '@example.com', sites = (await look(`fetch('/state').then((r) => r.json())`)).sites, network = new URL(sites[0].url);
  for (const said of await Promise.all(Object.keys(PEOPLE).map((person) => post('work', { person })))) assert.equal(said.status, 200);
  await Promise.all(Object.keys(PEOPLE).flatMap((person) => sites.map(async (site) => {
    const tab = await look(`(async () => { const { cdpClient } = await import('/engine.js'), { line } = await import('/work.js'); const cdp = cdpClient(line(${JSON.stringify(person)}));
      try { return (await cdp.send('Target.createTarget', { url: ${JSON.stringify(site.url)} })).targetId; } finally { await cdp.close(); } })()`);
    await until('the sign-in of ' + site.label, () => inChrome(person, tab, `Boolean(document.querySelector('input[name=email]') && document.readyState === 'complete')`).catch(no));
    await inChrome(person, tab, `document.querySelector('input[name=email]').value = '${mailOf(person)}'; document.querySelector('form').submit()`).catch(() => {});
    assert.equal(await until('signed in', () => inChrome(person, tab, `document.getElementById('who')?.textContent`).catch(no)), mailOf(person));
  })));
  for (const name of Object.values(PEOPLE)) { await choose(name); await mustClick('I am signed in: Practice network', '#one'); await until('the date', () => look(`document.getElementById('one').textContent.includes('Signed in since')`)); }
  await picture('accounts');
  // What the AI writes by. This computer is not connected, so it shows the texts it has and cannot open Operations.
  await choose('Eva Example');
  const card = () => look(`document.querySelector('.writing')?.innerText || ''`);
  await until('the card', async () => /CV template: GradHarbour/.test(await card()));
  assert.match(await card(), /The one for everybody[\s\S]*Inspiration CV[\s\S]*The standard ones[\s\S]*Read the prompts \(5\)/);
  await mustClick('Read the prompts', '.writing');
  const texts = await look(`document.querySelector('.writing .list').innerText`);
  for (const words of ['Reading an advert', 'Human wording', 'Answers in forms', 'Never round up', 'exactly [skill groups] groups']) assert.ok(texts.includes(words), words);
  assert.doesNotMatch(texts, /[{}]|\bnull\b/);
  for (const [name, width, height] of [['prompts-phone', 390, 844], ['prompts-phone-sideways', 844, 390], ['prompts-ipad', 820, 1180], ['prompts-ipad-sideways', 1180, 820], ['prompts-tablet-sideways', 1024, 768], ['prompts-small', 320, 640]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await look(`document.querySelector('.writing').scrollIntoView()`); await wait(200); await picture(name);
    assert.equal(await look(`(() => { const one = document.getElementById('one'); return one.scrollWidth <= one.clientWidth && document.documentElement.scrollWidth <= innerWidth; })()`), true, name + ' fits');
    assert.equal(await look(`[...document.querySelectorAll('.writing :is(button, summary)')].every((x) => x.getBoundingClientRect().height >= 36)`), true, name + ' can be pressed');
  }
  await mustClick('Change the prompts', '.writing'); await until('why not', () => look(`/not connected to GradHarbour/.test(document.getElementById('toast').textContent)`));
  assert.equal(await look(`document.querySelector('.writing details').open`), true, 'what is open stays open');
  const people = join(home, 'practice', 'people'), before = await readdir(people);
  assert.equal(before.length, 3);
  assert.doesNotMatch(before.join() + await readFile(join(home, 'practice', 'desk.json'), 'utf8'), /eva|liam|priya|example/i, 'no name in the names of the folders, and none in the list');
  step('six sign-ins');
  // Another AI: a model on this computer. It is tested first, and one that does not know what the facts say is not used.
  const dialog = () => look(`document.getElementById('mind').innerText`);
  await mustClick('AI: Claude'); await until('the choice', async () => /Which AI helps/.test(await dialog()));
  if (process.env.PICTURES) for (const [name, width, height] of [['ai-phone', 390, 844], ['ai-ipad', 820, 1180], ['ai-ipad-sideways', 1180, 820], ['ai-phone-sideways', 844, 390]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await wait(200); await picture(name);
    assert.equal(await look(`(() => { const d = document.getElementById('mind'), r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && d.scrollWidth <= d.clientWidth; })()`), true, name + ' fits');
  }
  const pick = (kind) => look(`document.querySelector('#mind input[value=${kind}]').click()`);
  await pick('gpt'); await until('a box for the key', async () => /made-up customers only/i.test(await dialog()) && await look(`document.querySelector('#mind input[type=password]') !== null`));
  await pick('local'); await until('the two models', () => look(`document.querySelectorAll('#mind select option').length === 2`));
  await look(`(() => { const list = document.querySelector('#mind select'); list.value = 'says-yes'; list.dispatchEvent(new Event('change')); })()`);
  await mustClick('Test and use', '#mind'); assert.match(await until('it is refused', async () => /Not used/.test(await dialog()) && dialog()), /0 of 8|1 of 8|2 of 8|3 of 8/);
  await look(`(() => { const list = document.querySelector('#mind select'); list.value = 'reads-well'; list.dispatchEvent(new Event('change')); })()`);
  await mustClick('Test and use', '#mind'); await until('it is used', async () => /Passed: 8 of 8/.test(await dialog()));
  if (process.env.PICTURES) await picture('ai-passed');
  await mustClick('Done', '#mind'); await until('the window says so', () => look(`document.getElementById('mind-open').textContent === 'AI: On this computer'`));
  const byModel = await post('answers', { person: 'practice-eva', role: 'aldermoor', questions: [{ id: 'q', question: 'Have you used Python at work?', kind: 'choice', options: ['Yes', 'No'] }] });
  assert.deepEqual(byModel.answers.map((one) => one.answer), ['Yes'], 'the chosen AI answers the forms');
  step('another AI');
  // The program ends and starts again, as after a night or an update. Now by hand, with no program connected to the browser.
  await desk.end();
  step('ended');
  await until('the window says that the program is gone', () => look(`document.getElementById('notes').textContent.includes('has ended')`));
  step('it says so');
  await writeFile(join(folder, 'told.txt'), '');
  desk = await startDesk();
  await send('Page.navigate', { url: desk.first });
  step('started');
  await until('the customers again', () => look(`window.applyjet && document.querySelectorAll('.person').length === 3`));
  for (const name of Object.values(PEOPLE)) { await choose(name); await mustClick('Open Practice network', '#one'); }
  await until('three accounts side by side', async () => new Set((await told()).map(([, who]) => who)).size >= 3);
  assert.deepEqual([...new Set((await told()).map(([site, who]) => site + ' ' + who))].sort(), Object.keys(PEOPLE).map((person) => 'network ' + mailOf(person)).sort(), 'every browser is still signed in, as its own customer');
  const open = async () => Object.fromEntries((await look(`fetch('/state').then((r) => r.json())`)).people.map((one) => [one.id, one.open]));
  assert.deepEqual(await open(), { 'practice-eva': 'hand', 'practice-liam': 'hand', 'practice-priya': 'hand' });
  assert.equal((await post('cdp', { person: 'practice-eva', messages: [{ id: 1, method: 'Target.getTargets' }] })).status, 409, 'a browser that is open by hand takes no order');
  step('again, by hand');
  // Another start finds the browsers that stayed open, and closes them before a form is filled in.
  await desk.end();
  desk = await startDesk();
  await send('Page.navigate', { url: desk.first });
  await until('the customers a third time', () => look(`window.applyjet && document.querySelectorAll('.person').length === 3`));
  assert.deepEqual(await open(), { 'practice-eva': 'hand', 'practice-liam': 'hand', 'practice-priya': 'hand' }, 'what is open by hand stays open');
  assert.equal((await post('work', { person: 'practice-eva' })).status, 200);
  assert.equal((await post('shut', { person: 'practice-liam' })).status, 200);
  assert.deepEqual(await open(), { 'practice-eva': 'work', 'practice-liam': null, 'practice-priya': 'hand' });
  step('found again');
  // Sign out everywhere: the browser of this customer goes, the others stay.
  await choose('Priya Muster'); await mustClick('Delete', '#one'); await mustClick('Yes, delete', '#one');
  await until(async () => 'one folder less. The page says: ' + await look(`document.body.innerText.slice(-600)`), async () => (await readdir(people)).length === 2, 20000);
  assert.equal(Object.keys((await look(`fetch('/state').then((r) => r.json())`)).people.find((one) => one.id === 'practice-priya').sites).length, 0);
  console.log('ApplyJet window, accounts passed: six accounts stay signed in side by side, nobody else can open the window or give an order.');
  }
  assert.deepEqual(problems, [], 'no error on the page');
} finally {
  await writeFile(join(home, 'practice', 'window.end'), ''); // the browsers that are open by hand close too: nothing of this check stays behind
  await desk.end();
  viewer.kill();
  model.close(); model.closeAllConnections();
  await wait(500);
  await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
}
