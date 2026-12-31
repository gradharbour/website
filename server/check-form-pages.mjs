// Forms the way Ashby, BambooHR, Lever and Recruitee build them, in a real Chrome: the form comes a moment after the page, a question stands
// in a <div> beside its box, the star is drawn by the style sheet, a box out of sight is there to catch programs, and the form waits behind "Apply".
// The employers, their questions and the person are made up. Nothing is sent.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((path) => path && existsSync(path));
if (!chromePath) {
  if (process.env.CI) throw new Error('No Chrome found for the form pages check: set CHROME_PATH.');
  console.log('SKIP form pages: no Chrome on this computer');
  process.exit(0);
}
const probe = new URL('../dist/server/form-pages-probe.mjs', import.meta.url);
await writeFile(probe, (await readFile(new URL('../dist/server/index.js', import.meta.url), 'utf8')).replace('export default createWorker(',
  'export const inside = { provider: applydeskBrowserProvider, bank: applydeskFormBank, questions: BROWSER_QUESTIONS, check: applydeskCloudCheck };\nexport default createWorker('));
const { inside } = await import(probe.href);
await rm(probe);

// ---------- The pages ----------
const later = (id, html, ms) => `<script>setTimeout(() => { document.getElementById('${id}').innerHTML = ${JSON.stringify(html)}; }, ${ms});</script>`;
const title = (words, needed, id = 'none') => `<label class="_heading_1 ${needed ? '_required_1 ' : ''}question-title" for="${id}">${words}</label>`;
const option = (id, words) => `<div class="_option_1"><span><input type="checkbox" id="${id}" name="${words}"></span><label for="${id}">${words}</label></div>`;
const ashby = `<h2>Personal details</h2>
  <div class="_fieldEntry_1">${title('First and last name', true, 'n')}<div><input id="n" name="n" placeholder="Type here..." required></div></div>
  <div class="_fieldEntry_1">${title('Email', true, 'e')}<input id="e" type="email" name="e" placeholder="hello@example.com..." required></div>
  <div class="_fieldEntry_1">${title('Resume', true, 'r')}<div><button type="button">Upload File</button><input id="r" type="file" style="display:none" required></div></div>
  <h2>Work contract</h2>
  <div class="_fieldEntry_1">${title('Are you legally authorised to work in Ireland?', true)}<div role="group"><button type="button" aria-pressed="false">Yes</button><button type="button" aria-pressed="false">No</button></div></div>
  <div class="_fieldEntry_1">${title('Have you worked in retail?', false)}<div role="group"><button type="button" aria-pressed="false">Yes</button><button type="button" aria-pressed="false">No</button></div></div>
  <div><fieldset>${title('Where could you work?', true)}<div><p>Tick all that fit.</p></div>${option('w1', 'Dublin office')}${option('w2', 'Cork office')}${option('w3', 'From home')}</fieldset></div>
  <div><fieldset>${title('How much have you sold on the phone?', true)}${['Nothing yet', 'A little', 'Every day'].map((words, i) => `<div><span><input type="radio" id="s${i}" name="s"></span><label for="s${i}">${words}</label></div>`).join('')}</fieldset></div>
  <div class="_fieldEntry_1">${title('Which town would you work from?', true)}<div class="_description_1"><p>We have three offices.</p></div><div><input role="combobox" placeholder="Start typing..." autocomplete="off"></div></div>
  <div><fieldset>${title('Who are you? (you may leave this out)', false)}${option('d1', 'Parent')}${option('d2', 'Veteran')}</fieldset></div>
  <button type="button">Submit Application</button>`;
const bamboo = `<form id="job-application-form" novalidate>
  <div aria-hidden="true" style="position:absolute;left:-9999px;top:-9999px"><label for="nickname_x">Please leave this field blank</label><input id="nickname_x" name="nickname_x" type="text"></div>
  <div><label for="a1">First Name *</label><input id="a1" name="firstName"></div><div><label for="a2">Last Name *</label><input id="a2" name="lastName"></div>
  <div><label for="a3">Email *</label><input id="a3" name="email"></div><div><label for="a4">Phone *</label><input id="a4" name="phone"></div>
  <div><div><p>Cover Letter</p><div><div><button type="button">Choose file</button><p>No file selected</p><input type="file" name="file-input" aria-label="file-input" style="display:none"></div></div></div></div>
  <div><div><p>Resume*</p><div><div><button type="button">Choose file</button><p>No file selected</p><input type="file" name="file-input" style="display:none"></div></div></div></div>
  <button type="submit">Submit Application</button></form>`;
const card = (words, needed, control) => `<li class="application-question"><div><div class="application-label full-width"><div class="text">${words}${needed ? '<span class="required">✱</span>' : ''}</div></div><div class="application-field${needed ? ' required-field' : ''}">${control}</div></div></li>`;
const pages = {
  '/ashby': '<!doctype html><title>Sales Associate</title><h1>Sales Associate</h1><p>You help our customers on the phone.</p><a href="/ashby/application">Apply for this Job</a>',
  '/ashby/application': `<!doctype html><title>Sales Associate</title><style>[class*="_required_"]::after { content: "*"; }</style><div id="root"></div>${later('root', ashby, 2600)}`,
  '/bamboo': `<!doctype html><title>Sales Associate</title><h1>Sales Associate</h1><button type="button" onclick="setTimeout(() => { document.body.innerHTML = window.form; }, 1900)">Apply for This Job</button>
    <label>Link to This Job <input value="http://127.0.0.1/careers/438"></label><script>window.form = ${JSON.stringify(bamboo)};</script>`,
  '/lever': `<!doctype html><title>Sales Associate</title><form method="post" action="/sent"><ul>
    <li><label><div class="application-label">Full name<span class="required">✱</span></div><div class="application-field"><input name="name" required></div></label></li>
    <li><label><div class="application-label">Email<span class="required">✱</span></div><div class="application-field"><input type="email" name="email" required></div></label></li>
    <li><label><div class="application-label">Current location<span class="required">✱</span></div><div class="application-field"><input name="location" required><div style="display:none"><div>No location found. Try entering a different location</div><div>Loading</div></div></div></label></li>
    ${card('Where did you first hear about this job?', true, '<select name="cards[0e0cf60a][field0]" required><option value="">Select...</option><option>LinkedIn</option><option>Company website</option></select>')}
    ${card('Which tools do you use at work?', true, '<input type="text" class="card-field-input" name="cards[a9dc56ae][field0]" placeholder="Type your response" required>')}
    ${card('Anything else?', false, '<textarea name="cards[a9dc56ae][field1]" placeholder="Type your response"></textarea>')}</ul><button type="submit">Submit application</button></form>`,
  '/recruitee': `<!doctype html><title>Sales Associate</title><div class="cookies" id="cookies"><p>We use cookies.</p><button type="button" onclick="said('some')">Agree to necessary</button><button type="button" onclick="said('all')">Agree to all</button></div>
    <h1>Sales Associate</h1><div role="tablist"><button type="button" role="tab" onmousedown="document.getElementById('advert').hidden = true; document.getElementById('form').hidden = false">Apply</button></div><div id="advert"><p>You help our customers on the phone.</p></div>
    <div id="form" hidden><form><label for="c1">Full name *</label><input id="c1" name="candidate.name" required><label for="c2">Email address *</label><input id="c2" type="email" name="candidate.email" required>
    <label for="c4">Phone number *</label><input id="c4" type="tel" name="candidate.phone" value="+353" required>
    <div><label for="c3">CV or resume *</label><input id="c3" type="file" name="candidate.cv" required></div><button type="submit">Send</button></form></div>
    <script>function said(what) { window.cookies = what; document.getElementById('cookies').remove(); }</script>`,
};
Object.assign(pages, {
  '/framed': '<!doctype html><title>Sales Associate</title><h1>Sales Associate</h1><button type="button" aria-haspopup="listbox">Ireland</button><a href="/framed/apply">Apply now</a>',
  '/framed/apply': '<!doctype html><title>Sales Associate</title><h1>Apply for this job</h1><iframe src="https://job-boards.greenhouse.io/embed/job_app?for=madeup" width="700" height="900"></iframe>',
  '/board': pages['/lever'],
  '/staff-box': `<!doctype html><title>Sales Associate</title><h1>Sales Associate</h1><button type="button" onclick="document.getElementById('form').hidden = false">Apply for this job</button><p>Do you work here? <input name="connect" aria-label="Email address without domain"></p>
    <div id="form" hidden>${bamboo}</div>`,
  '/gone': '<!doctype html><title>Careers</title><h1>We couldn’t find this job</h1><p>It may have been filled. Have a look at our other jobs.</p><input type="search" aria-label="Search jobs">',
  '/robots': '<!doctype html><title>Just a moment</title><h1>jobs.example</h1><p>Performing security verification</p><p>This page is displayed while the website verifies you are not a bot.</p>',
});
let sent = 0;
const server = createServer((request, response) => {
  if (request.method !== 'GET') sent += 1;
  const body = pages[request.url.split('?')[0]];
  response.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(body || 'not found');
});
await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
const site = 'http://127.0.0.1:' + server.address().port;

// ---------- Chrome ----------
const profile = await mkdtemp(join(tmpdir(), 'gh-form-pages-'));
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--host-resolver-rules=MAP *.greenhouse.io 127.0.0.1:9',
  ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
let socketUrl = null;
for (let i = 0; i < 150 && !socketUrl; i += 1) {
  await new Promise((resolve) => { setTimeout(resolve, 200); });
  try { const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); socketUrl = `ws://127.0.0.1:${port}${path}`; } catch { /* starting */ }
}
assert.ok(socketUrl, 'Chrome started');
const connect = () => new Promise((resolve, reject) => {
  const socket = new WebSocket(socketUrl);
  socket.addEventListener('open', () => resolve(socket), { once: true });
  socket.addEventListener('error', () => reject(new Error('no connection')), { once: true });
});
const CV = Buffer.from('PK a made-up Word file word/document.xml');
const provider = inside.provider({ acquire: async () => 'local', connect, mapUrl: (url) => (url.includes('for=madeup') ? site + '/board' : url) }, async () => new Uint8Array(CV));
const peek = async (sessionId, expression) => {
  const socket = await connect();
  const ask = (id, method, params, session) => new Promise((resolve) => {
    socket.addEventListener('message', function on(event) { const message = JSON.parse(event.data); if (message.id === id) { socket.removeEventListener('message', on); resolve(message.result); } });
    socket.send(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }));
  });
  const { sessionId: page } = await ask(1, 'Target.attachToTarget', { targetId: sessionId.split('|')[1], flatten: true });
  const { result } = await ask(2, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, page);
  socket.close();
  return result.value;
};

const PERSON = { fields: [{ key: 'email', value: 'eva@example.com' }, { key: 'first-name', value: 'Eva' }, { key: 'last-name', value: 'Example' }, { key: 'full-name', value: 'Eva Example' },
  { key: 'phone', value: '+353 85 000 0001' }, { key: 'city', value: 'Dublin' }], cv: { id: 'v', filename: 'Eva-Example.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
bank: inside.bank({ authorised: 'yes', sponsorship: 'no', visaType: 'stamp-1g' }) };
const failed = [];
const test = async (name, work) => { try { await work(); } catch (error) { failed.push(name + ': ' + String(error.message).slice(0, 900)); } };
const seen = async (path) => {
  const { sessionId } = await provider.open({ url: site + path });
  const { questions } = await peek(sessionId, inside.questions);
  return { sessionId, asks: questions.map((one) => `${one.kind}${one.required ? '*' : ''} ${one.label.replace(/^[\s*✱]+|[\s*✱]+$/g, '')}${one.options.length ? ' [' + one.options.join(', ') + ']' : ''}`) };
};
try {
  await test('a form that comes late, with its questions beside the boxes and the star in the style sheet', async () => {
    const { sessionId, asks } = await seen('/ashby');
    assert.deepEqual(asks.toSorted(), ['buttons Have you worked in retail? [Yes, No]', 'buttons* Are you legally authorised to work in Ireland? [Yes, No]', 'checkboxes Who are you? (you may leave this out) [Parent, Veteran]',
      'checkboxes* Where could you work? [Dublin office, Cork office, From home]', 'combobox* Which town would you work from?', 'file* Resume', 'radio* How much have you sold on the phone? [Nothing yet, A little, Every day]',
      'text* Email', 'text* First and last name'].toSorted());
    const done = await provider.fill(sessionId, PERSON);
    assert.equal(done.cv, true, 'the CV is attached');
    assert.deepEqual(done.unanswered.map((ask) => ask.question).toSorted(), ['How much have you sold on the phone?', 'Where could you work?', 'Which town would you work from?'], 'what the form insists on and nobody answered is asked');
    assert.equal(done.typed.find((one) => one.key === 'right-to-work')?.value, 'Yes');
    assert.equal(await peek(sessionId, "document.getElementById('n').value"), 'Eva Example', 'the whole name in the one box for it');
  });
  await test('a box to copy the address from is no form, a box out of sight stays empty, and a file box is known by the words beside it', async () => {
    const { sessionId, asks } = await seen('/bamboo');
    assert.deepEqual(asks.toSorted(), ['file Cover Letter', 'file* Resume', 'text* Email', 'text* First Name', 'text* Last Name', 'text* Phone'].toSorted());
    const done = await provider.fill(sessionId, PERSON);
    assert.equal(done.cv, true, 'the CV is attached');
    assert.deepEqual(await peek(sessionId, `[document.getElementById('nickname_x').value, ...[...document.querySelectorAll('input[type=file]')].map((el) => el.files.length)]`), ['', 0, 1], 'the CV at Resume, nothing at Cover Letter, nothing in the trap');
    assert.deepEqual([done.unanswered, done.byHand], [[], []]);
  });
  await test('the question of a box that has no label, without the hidden words of the page', async () => {
    const { sessionId, asks } = await seen('/lever');
    assert.deepEqual(asks.toSorted(), ['select* Where did you first hear about this job? [LinkedIn, Company website]', 'text Anything else?', 'text* Current location', 'text* Email', 'text* Full name', 'text* Which tools do you use at work?'].toSorted());
    const done = await provider.fill(sessionId, PERSON);
    assert.deepEqual(done.unanswered.map((ask) => ask.question), ['Which tools do you use at work?']);
    assert.equal(await peek(sessionId, "document.querySelector('select').value"), 'Company website');
  });
  await test('a form behind "Apply", under a cookie banner', async () => {
    const { sessionId, asks } = await seen('/recruitee');
    assert.equal(await peek(sessionId, 'window.cookies'), 'some', 'only the cookies that are needed');
    assert.deepEqual(asks.toSorted(), ['file* CV or resume', 'text* Email address', 'text* Full name', 'text* Phone number'].toSorted());
    assert.equal((await provider.look(sessionId)).atReview, false, 'nothing is filled in yet');
    const nobody = await provider.fill(sessionId, { ...PERSON, fields: PERSON.fields.filter((field) => field.key !== 'phone') });
    assert.deepEqual(nobody.unanswered.map((ask) => ask.question), ['Phone number'], 'the code of the country alone is no number: it is asked');
    const done = await provider.fill(sessionId, PERSON);
    assert.deepEqual([done.unanswered, done.byHand], [[], []]);
    assert.deepEqual(await peek(sessionId, "['c1', 'c2', 'c4'].map((id) => document.getElementById(id).value)"), ['Eva Example', 'eva@example.com', '+353 85 000 0001']);
    const page = await provider.look(sessionId);
    assert.deepEqual([page.atReview, page.gone], [true, false], 'the last button is called "Send", and everything before it is filled in');
  });
  await test('a form in a frame of the page behind "Apply"', async () => {
    const { asks } = await seen('/framed');
    assert.ok(asks.includes('text* Which tools do you use at work?'), asks.join(' | '));
  });
  await test('one box for the staff is no form: "Apply" is pressed', async () => {
    const { asks } = await seen('/staff-box');
    assert.ok(asks.includes('text* First Name') && asks.includes('file* Resume'), asks.join(' | '));
  });
  await test('a job that is gone is named so, an advert with its form is not', async () => {
    assert.equal((await provider.look((await seen('/gone')).sessionId)).gone, true);
    assert.equal((await provider.look((await seen('/lever')).sessionId)).gone, false);
  });
  await test('a page that looks for robots waits for a person', async () => {
    const { sessionId } = await seen('/robots');
    assert.equal(inside.check(await provider.look(sessionId)), 'captcha');
  });
  assert.equal(sent, 0, 'nothing is sent');
} finally {
  chrome.kill();
  server.close();
  await new Promise((resolve) => { setTimeout(resolve, 500); });
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
if (failed.length) throw new Error('Form pages: ' + failed.length + ' failed\n' + failed.join('\n\n'));
console.log('PASS forms as four job sites build them: found, read and filled, and nothing sent');
