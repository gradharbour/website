import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// ApplyJet cloud browser provider (server/applydesk-browser.mjs). Part 1 checks the Cloudflare binding calls with a stub.
// Part 2 drives a real local Chrome over the same DevTools protocol against local test forms: fill, the human-check flags,
// no password ever typed, the review state, submit with the CV attached, and the screenshot. Synthetic people only.
const bundle = new URL('../dist/server/index.js', import.meta.url);
const probe = new URL('../dist/server/browser-probe.mjs', import.meta.url);
await writeFile(probe, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  'export const __probe = { provider: applydeskBrowserProvider, cloudflare: applydeskCloudflareBrowser, cvFile: cvFileKey };\nexport default createWorker('));
const { __probe } = await import(probe.href);
await rm(probe);

// Part 1: the binding. No binding, no provider (start then answers 503 "not connected").
assert.equal(__probe.cloudflare({}), null);
const calls = [];
const binding = { async fetch(url, init = {}) {
  calls.push({ url, method: init.method || 'GET', upgrade: init.headers?.Upgrade });
  if (init.method === 'POST') return new Response(JSON.stringify({ sessionId: 'sess-1' }), { status: 200 });
  return { webSocket: null, status: 404 };
} };
const cf = __probe.cloudflare({ BROWSER: binding, BUCKET: { get: () => null } });
for (const name of ['open', 'look', 'fill', 'liveView', 'submit', 'close']) assert.equal(typeof cf[name], 'function', name);
await assert.rejects(cf.open({ url: 'javascript:alert(1)' }), /not a web address/);
assert.equal(calls.length, 0, 'a bad link never starts a browser');
await assert.rejects(cf.open({ url: 'https://jobs.example.com/apply' }), /session has ended/);
assert.equal(calls[0].method, 'POST');
assert.equal(calls[0].url, 'https://fake.host/v1/devtools/browser?keep_alive=1200000', 'keep-alive is the 20-minute maximum');
assert.equal(calls[1].url, 'https://fake.host/v1/devtools/browser/sess-1');
assert.equal(calls[1].upgrade, 'websocket');
// The file store key of the CV the cloud attaches: the Word copy when the cloud input names it (applydeskCloudInput), else the PDF.
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
assert.equal(__probe.cvFile({ id: 'v-1', filename: 'a.pdf' }), 'candidate-cvs/v-1');
assert.equal(__probe.cvFile({ id: 'v-1', filename: 'a.docx', contentType: DOCX_TYPE }), 'candidate-cv-docx/v-1');
const limited = __probe.cloudflare({ BROWSER: { fetch: async () => new Response('limit', { status: 429 }) } });
await assert.rejects(limited.open({ url: 'https://jobs.example.com/apply' }), /limit is reached/);

// Part 2: a real Chrome. CHROME_PATH, else the usual places; the GitHub runner has google-chrome.
const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  .find((path) => path && existsSync(path));
if (!chromePath) {
  if (process.env.CI) throw new Error('No Chrome found for the browser check: set CHROME_PATH.');
  console.log('ApplyJet browser check: binding calls passed; no local Chrome, so the form part was skipped.');
  process.exit(0);
}

const PDF = Buffer.from('%PDF-1.4\n% synthetic test CV\n%%EOF\n');
let posted = null;
const pages = {
  '/form': `<!doctype html><title>Apply</title><header><button onclick="return false">Apply</button>
    <label>Search jobs <input name="q"></label></header><form method="post" action="/done" enctype="multipart/form-data">
    <label for="fn">First name</label><input id="fn" name="first_name" required>
    <label for="ln">Last name</label><input id="ln" name="last_name" required>
    <label>Email <input type="email" name="email" required></label>
    <label>Phone <input type="tel" name="phone"></label>
    <label>LinkedIn profile <input name="urls[LinkedIn]"></label>
    <label>Company name of your referrer <input name="referrer_company"></label>
    <label>Account password <input type="password" name="pw"></label>
    <label>Emergency contact name <input name="emergency_name"></label>
    <label>Enter the code we emailed to your email <input name="mail_code"></label>
    <label>Resume/CV <input type="file" name="resume" required></label>
    <label>Cover letter <input type="file" name="cover"></label>
    <label><input type="checkbox" name="consent"> I agree to the privacy notice</label>
    <button type="submit">Submit application</button></form>`,
  '/captcha': `<!doctype html><title>Check</title><div class="g-recaptcha" data-sitekey="x" style="width:304px;height:78px"></div><button>Submit</button>`,
  // Google's invisible reCAPTCHA: a corner badge, an invisible anchor frame and a hidden challenge frame. A person never sees a challenge.
  '/captcha-invisible': `<!doctype html><title>Apply</title><div class="grecaptcha-badge" style="position:fixed;right:0;bottom:0;width:256px;height:60px">
    <iframe src="/recaptcha/enterprise/anchor?size=invisible&k=x" style="width:256px;height:60px"></iframe></div>
    <div style="visibility:hidden;opacity:0;position:absolute;left:-10000px"><iframe src="/recaptcha/enterprise/bframe?k=x" style="width:400px;height:580px"></iframe></div>
    <form onsubmit="return false"><label>Email <input name="email" required></label><label>Phone <input name="phone" required></label>
    <button type="submit">Submit application</button></form>`,
  '/captcha-checkbox': `<!doctype html><title>Apply</title><iframe src="/recaptcha/api2/anchor?k=x" style="width:304px;height:78px"></iframe><button>Continue</button>`,
  '/captcha-text': `<!doctype html><title>Apply</title><p>Please verify you are human</p><button>Continue</button>`,
  '/login': `<!doctype html><title>Sign in</title><label>Email <input name="e"></label><label>Password <input type="password" name="p"></label><button>Sign in</button>`,
  '/apply-only': `<!doctype html><title>Sales role</title><h1>Sales role</h1><p>Join us.</p><button>Apply now</button>`,
  '/stuck': `<!doctype html><title>Apply</title><form onsubmit="return false"><label>Email <input name="email" required></label>
    <label>Phone <input name="phone" required></label><button type="submit">Submit application</button></form>`,
  '/one-name': `<!doctype html><title>Apply</title><form onsubmit="return false"><label>First name <input name="f" required></label>
    <label>Last name <input name="l" required></label><button type="submit">Submit</button></form>`,
  // Cookie banners (founder rule: reject or accept, get rid of it). window.__c records what was clicked.
  '/cookie-both': `<!doctype html><title>Apply</title><div id="cookie-banner" style="position:fixed;bottom:0"><p>We use cookies</p>
    <button onclick="window.__c='accept';document.getElementById('cookie-banner').remove()">Accept all</button>
    <button onclick="window.__c='reject';document.getElementById('cookie-banner').remove()">Reject all</button></div>
    <form onsubmit="return false"><label>First name <input name="f" required></label><label>Last name <input name="l" required></label>
    <label>Email <input name="email" required></label><button type="submit">Submit application</button></form>`,
  '/cookie-accept-only': `<!doctype html><title>Apply</title><div id="onetrust-banner-sdk"><p>Cookies</p>
    <button onclick="window.__c='accept';document.getElementById('onetrust-banner-sdk').remove()">Accept all</button></div><p>Sales role</p>`,
  '/cookie-frame': `<!doctype html><title>Apply</title><iframe srcdoc="<div class='cookie-notice'><button onclick='parent.__c=&quot;frame&quot;'>Reject</button></div>"></iframe><p>Role</p>`,
  // As Teamtailor does it: the page takes a file the moment it is chosen, shows its name and empties the box again. Its banner has words of its own.
  '/takes-file': `<!doctype html><title>Apply</title><div id="tt"><p>This site uses cookies</p><button onclick="window.__c='accept'">Accept all cookies</button>
    <button onclick="window.__c='reject';document.getElementById('tt').remove()">Decline all non-necessary cookies</button></div>
    <form onsubmit="return false"><label>First name <input name="f" required></label><label>Email <input name="email" required></label>
    <label for="up">Upload CV*</label><p id="name">Drop your file</p><input id="up" type="file" onchange="window.__up=(window.__up||0)+1;document.getElementById('name').textContent=this.files[0].name;this.value=''">
    <button type="submit">Submit application</button></form>`,
  '/parts': `<!doctype html><title>Apply</title><form onsubmit="return false"><label>Email <input name="email" required></label><label>Your file <input type="file" id="one"></label><button type="submit">Submit application</button></form>`,
  // A list that takes no letters and stays empty: only the hidden box beside it says that an answer is needed.
  '/closed-list': `<!doctype html><title>Apply</title><form onsubmit="return false"><label>First name <input name="f" required></label><label>Email <input name="email" required></label>
    <div><span>*</span><span id="q">Which of our shops is next to you?</span><div><label><input role="combobox" aria-haspopup="listbox" aria-labelledby="q" placeholder="Select an option…" readonly></label>
    <input name="shop" required aria-hidden="true" tabindex="-1" style="position:absolute;opacity:0;width:1px;height:1px"></div></div><button type="submit">Submit application</button></form>`,
  // A list that asks its own server while somebody types, as the towns of Greenhouse: what it does not know, it does not show.
  '/towns': `<!doctype html><title>Apply</title><form onsubmit="return false"><label>First name <input name="f" required></label><label>Email <input name="email" required></label>
    <label for="town">Location (City) *</label><div id="box"><span id="chosen"></span><input id="town" role="combobox" aria-autocomplete="list" aria-required="true"></div><button type="submit">Submit application</button></form>
    <script>const town = document.getElementById('town'), box = document.getElementById('box'); let list = null; const shut = () => { list?.remove(); list = null; };
    town.addEventListener('input', () => setTimeout(() => { shut(); const said = town.value.toLowerCase(), found = said ? ['Cork, Ireland', 'Dublin, Ireland'].filter((one) => one.toLowerCase().startsWith(said)) : []; list = Object.assign(document.createElement('div'), { id: 'list' }); list.setAttribute('role', 'listbox'); town.setAttribute('aria-controls', 'list');
      for (const one of found) { const row = Object.assign(document.createElement('div'), { textContent: one }); row.setAttribute('role', 'option'); row.onclick = () => { document.getElementById('chosen').className = 'select__single-value'; document.getElementById('chosen').textContent = one; town.value = ''; shut(); }; list.append(row); } box.append(list); }, 120)); town.addEventListener('blur', shut);</script>`,
  '/accept-outside': `<!doctype html><title>Apply</title><button type="button" onclick="window.__c='bad'">Accept</button>
    <form onsubmit="return false"><label>Email <input name="email" required></label><label>Phone <input name="phone" required></label>
    <button type="button" onclick="window.__c='bad'">Accept</button><button type="submit">Submit application</button></form>`,
  // Greenhouse gh_jid: the employer page only embeds the board (script kept inert with type=text/plain so the check stays offline).
  '/careers': `<!doctype html><title>Job</title><h1>Sales role</h1><script type="text/plain" src="https://boards.greenhouse.io/embed/job_board/js?for=acme"></script><button>Apply now</button>`,
  '/careers-eu': `<!doctype html><title>Job</title><h1>Role</h1><a href="https://job-boards.eu.greenhouse.io/euco/jobs/1">Open</a>`,
  '/careers-form': `<!doctype html><title>Job</title><script type="text/plain" src="https://boards.greenhouse.io/embed/job_board/js?for=acme"></script>
    <form onsubmit="return false"><label>Email <input name="email" required></label><label>Phone <input name="phone" required></label><button type="submit">Submit application</button></form>`,
  '/gh-form': `<!doctype html><title>Greenhouse form</title><form onsubmit="return false"><label>Email <input name="email" required></label>
    <label>Phone <input name="phone" required></label><button type="submit">Submit application</button></form>`,
  '/steps': `<!doctype html><title>Step 1</title><label>Email <input name="email" required></label><button>Next</button>`,
  // Audit item 43: what counts as a confirmed submit. item 42: the cover letter box.
  '/cover-form': `<!doctype html><title>Apply</title><form method="post" action="/done" enctype="multipart/form-data"><label>Email <input name="email" required></label>
    <label>Phone <input name="phone" required></label><label>Cover letter <textarea name="cover_text"></textarea></label>
    <label>Anything else? <textarea name="other"></textarea></label><button type="submit">Submit application</button></form>`,
  '/invalid': `<!doctype html><title>Apply</title><form method="post" action="/invalid-post"><label>Email <input name="email" required></label>
    <label>Phone <input name="phone" required></label><button type="submit">Submit application</button></form>`,
  '/to-status': `<!doctype html><title>Apply</title><form method="post" action="/application/submitted"><label>Email <input name="email" required></label>
    <label>Phone <input name="phone" required></label><button type="submit">Submit application</button></form>`,
  '/goes-away': `<!doctype html><title>Apply</title><main><form onsubmit="event.preventDefault(); this.replaceWith(Object.assign(document.createElement('p'), { textContent: 'We will be in touch.' }))">
    <label>Email <input name="email" required></label><label>Phone <input name="phone" required></label><button type="submit">Submit application</button></form></main>`,
};
const server = createServer((request, response) => {
  if (request.method === 'POST' && request.url === '/done') {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      posted = Buffer.concat(chunks).toString('latin1');
      response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Thanks</title><h1>Thank you for applying</h1>');
    });
    return;
  }
  if (request.method === 'POST' && request.url === '/invalid-post') {
    request.resume();
    response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Apply</title><p role="alert">Please enter a valid phone number.</p>
      <form method="post" action="/invalid-post"><label>Email <input name="email" required></label><label>Phone <input name="phone" required aria-invalid="true"></label>
      <button type="submit">Submit application</button></form>`);
    return;
  }
  if (request.method === 'POST' && request.url === '/application/submitted') {
    request.resume();
    response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Status</title><h1>Status</h1><p>Reference 4821.</p>');
    return;
  }
  const body = pages[request.url.split('?')[0]];
  response.writeHead(body ? 200 : 404, { 'content-type': 'text/html' }).end(body || 'not found');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;

const profile = await mkdtemp(join(tmpdir(), 'gh-browser-check-'));
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run',
  '--no-default-browser-check', '--disable-gpu', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
let socketUrl = null;
for (let i = 0; i < 400 && !socketUrl; i++) {
  await new Promise((resolve) => setTimeout(resolve, 200));
  try { const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); socketUrl = `ws://127.0.0.1:${port}${path}`; } catch { /* starting */ }
}
assert.ok(socketUrl, 'Chrome started');
const connect = () => new Promise((resolve, reject) => {
  const socket = new WebSocket(socketUrl);
  socket.addEventListener('open', () => resolve(socket), { once: true });
  socket.addEventListener('error', () => reject(new Error('no connection')), { once: true });
});
const DOCX = Buffer.from('PK\x03\x04 synthetic Word CV word/document.xml');
const mapped = [];
const local = __probe.provider({ acquire: async () => 'local', connect,
  // Offline stand-in for the Greenhouse board: the provider says where it wants to go, the check sends it to a local page.
  mapUrl: (url) => { mapped.push(url); return origin + '/gh-form'; } },
  async (cv) => (cv.id === 'v-1' ? new Uint8Array(PDF) : cv.id === 'v-2' ? new Uint8Array(DOCX) : null));
let searchBox = null;
// Reads one value from the tab with its own short connection (the check's view; the provider has no such method).
const peek = async (sessionId, expression) => {
  const socket = await connect();
  const reply = (id) => new Promise((resolve) => socket.addEventListener('message', function on(event) {
    const message = JSON.parse(event.data); if (message.id === id) { socket.removeEventListener('message', on); resolve(message.result); } }));
  socket.send(JSON.stringify({ id: 1, method: 'Target.attachToTarget', params: { targetId: sessionId.split('|')[1], flatten: true } }));
  const { sessionId: page } = await reply(1);
  socket.send(JSON.stringify({ id: 2, method: 'Runtime.evaluate', params: { expression, returnByValue: true }, sessionId: page }));
  const value = (await reply(2)).result.value;
  socket.close();
  return value;
};
const input = { fields: [{ key: 'email', value: 'alex.tester@example.com' }, { key: 'first-name', value: 'Alex' }, { key: 'last-name', value: 'Tester' },
  { key: 'full-name', value: 'Alex Tester' }, { key: 'phone', value: '+353 1 555 0100' }, { key: 'linkedin', value: 'https://www.linkedin.com/in/alex-tester-example' }],
  cv: { id: 'v-1', filename: 'Alex_Tester_CV.pdf' }, coverLetter: null };
try {
  for (const round of [1, 2]) {
    posted = null;
    const { sessionId } = await local.open({ url: origin + '/form' });
    assert.match(sessionId, /^local\|[0-9A-F]+$/, 'the session id pins the tab');
    let page = await local.look(sessionId);
    assert.equal(page.atReview, false, 'required fields are empty: not ready');
    assert.ok(page.flags.includes('password-field'), 'a password box is reported');
    const result = await local.fill(sessionId, input);
    if (round === 1) searchBox = await peek(sessionId, "document.querySelector('[name=q]').value");
    assert.equal(result.cv, true, 'the CV is attached');
    assert.ok(result.filled >= 5, 'ordinary fields are filled: ' + result.filled);
    page = await local.look(sessionId);
    assert.equal(page.atReview, true, 'every required field has a value and a submit button shows');
    const { screenshot, confirmed } = await local.submit(sessionId);
    assert.equal(confirmed, true, 'a thank-you page is a confirmed submit');
    assert.ok(posted, 'the form was sent');
    assert.match(posted, /name="first_name"\r\n\r\nAlex\r\n/);
    assert.match(posted, /name="last_name"\r\n\r\nTester\r\n/);
    assert.match(posted, /name="email"\r\n\r\nalex\.tester@example\.com\r\n/);
    assert.match(posted, /name="urls\[LinkedIn\]"\r\n\r\nhttps:\/\/www\.linkedin\.com\/in\/alex-tester-example\r\n/);
    assert.match(posted, /name="pw"\r\n\r\n\r\n/, 'a password box is never typed into');
    assert.match(posted, /name="referrer_company"\r\n\r\n\r\n/, 'a company name box is not taken for the person\'s name');
    assert.ok(!/name="consent"/.test(posted), 'a consent box is never ticked by software');
    assert.match(posted, /name="emergency_name"\r\n\r\n\r\n/, 'an emergency contact box is not the person\'s name');
    assert.match(posted, /name="mail_code"\r\n\r\n\r\n/, 'a code box is never typed into, even when its label says email');
    assert.match(posted, /name="cover"; filename=""/, 'the CV never goes into a cover letter box');
    assert.match(posted, /filename="Alex_Tester_CV\.pdf"[\s\S]*%PDF-1\.4/, 'the tailored CV went with the form');
    assert.match(posted, /filename="Alex_Tester_CV\.pdf"\r\nContent-Type: application\/pdf\r\n/, 'a PDF goes as a PDF');
    assert.deepEqual([...screenshot.subarray(0, 3)], [0xff, 0xd8, 0xff], 'the confirmation screenshot is a JPEG (round ' + round + ')');
    assert.match((await local.look(sessionId)).text, /Thank you for applying/);
  }
  // The Word CV (founder rule: forms get the .docx) goes with its own name and type.
  posted = null;
  const word = await local.open({ url: origin + '/form' });
  assert.equal((await local.fill(word.sessionId, { ...input, cv: { id: 'v-2', filename: 'Alex_Tester_CV.docx', contentType: DOCX_TYPE } })).cv, true);
  await local.submit(word.sessionId);
  assert.match(posted, /filename="Alex_Tester_CV\.docx"\r\nContent-Type: application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document\r\n\r\nPK/,
    'the Word CV went with the form as a Word file');
  assert.ok((await local.look((await local.open({ url: origin + '/captcha' })).sessionId)).flags.includes('captcha'), 'a CAPTCHA is reported');
  assert.ok((await local.look((await local.open({ url: origin + '/captcha-checkbox' })).sessionId)).flags.includes('captcha'), 'a visible reCAPTCHA checkbox is reported');
  assert.ok((await local.look((await local.open({ url: origin + '/captcha-text' })).sessionId)).flags.includes('captcha'), 'a visible "verify you are human" is reported');
  const invisible = await local.open({ url: origin + '/captcha-invisible' });
  assert.ok(!(await local.look(invisible.sessionId)).flags.includes('captcha'), 'the invisible reCAPTCHA badge is not a human check');
  await local.fill(invisible.sessionId, input);
  assert.equal((await local.look(invisible.sessionId)).atReview, true, 'a form with an invisible reCAPTCHA is filled');
  const login = await local.look((await local.open({ url: origin + '/login' })).sessionId);
  assert.ok(login.flags.includes('password-field') && /sign in/i.test(login.text), 'a sign-in page is reported');
  assert.equal(searchBox, '', 'a search box outside the form is left alone');
  const applyOnly = await local.open({ url: origin + '/apply-only' });
  await local.fill(applyOnly.sessionId, input);
  assert.equal((await local.look(applyOnly.sessionId)).atReview, false, 'an Apply now button with no form is not a filled form');
  await assert.rejects(local.submit(applyOnly.sessionId), /No submit button/);
  const stuck = await local.open({ url: origin + '/stuck' });
  await local.fill(stuck.sessionId, input);
  assert.equal((await local.look(stuck.sessionId)).atReview, true);
  await assert.rejects(local.submit(stuck.sessionId), /did not change/, 'a submit that sends nothing is not recorded as sent');
  const oneName = await local.open({ url: origin + '/one-name' });
  await local.fill(oneName.sessionId, { fields: [{ key: 'first-name', value: 'Alex' }, { key: 'full-name', value: 'Alex' }], cv: null });
  const named = await local.look(oneName.sessionId);
  assert.equal(named.atReview, false, 'a one-word name leaves the last-name box for a person');
  // Cookie banners: reject first, accept only inside a cookie container, never a button outside one, frames too.
  const both = await local.open({ url: origin + '/cookie-both' });
  assert.equal(await peek(both.sessionId, 'window.__c'), 'reject', 'Reject is clicked when the banner offers both');
  assert.equal(await peek(both.sessionId, "Boolean(document.getElementById('cookie-banner'))"), false, 'the banner is gone');
  await local.fill(both.sessionId, input);
  assert.equal((await local.look(both.sessionId)).atReview, true, 'the form is filled once the banner is gone');
  const acceptOnly = await local.open({ url: origin + '/cookie-accept-only' });
  assert.equal(await peek(acceptOnly.sessionId, 'window.__c'), 'accept', 'Accept is clicked inside a #onetrust-banner-sdk with no reject');
  const framed = await local.open({ url: origin + '/cookie-frame' });
  assert.equal(await peek(framed.sessionId, 'window.__c'), 'frame', 'a same-origin cookie frame is cleared');
  // A page that takes the CV and empties the box again gets it once, also when the filler comes back with the answers of a person.
  const takes = await local.open({ url: origin + '/takes-file' });
  assert.equal(await peek(takes.sessionId, 'window.__c'), 'reject', 'the words of Teamtailor for "reject" are known');
  assert.equal((await local.look(takes.sessionId)).atReview, false, 'no CV yet: not ready');
  assert.equal((await local.fill(takes.sessionId, input)).cv, true, 'the CV is attached');
  assert.equal((await local.look(takes.sessionId)).atReview, true, 'the page shows the name of the CV: that box is not empty');
  await local.fill(takes.sessionId, input);
  assert.equal(await peek(takes.sessionId, 'window.__up'), 1, 'the CV went up once');
  // A form in parts: "Anything else?" does not get the CV too, on a computer and in the cloud. A page that is loaded anew has lost the CV and gets it again.
  const parts = await local.open({ url: origin + '/parts' }), once = async (box) => { await local.fill(parts.sessionId, input); return peek(parts.sessionId, `document.getElementById('${box}').files.length`); };
  assert.equal(await once('one'), 1, 'the only file box gets the CV');
  await peek(parts.sessionId, `document.querySelector('form').innerHTML = '<label>Anything else? <input type="file" id="two"></label>'`);
  assert.equal(await once('two'), 0, 'the next part does not get it too');
  await local.open({ url: origin + '/parts', sessionId: parts.sessionId });
  assert.equal(await once('one'), 1, 'loaded anew: it gets the CV again');
  const closed = await local.open({ url: origin + '/closed-list' }), left = await local.fill(closed.sessionId, input);
  assert.equal((await local.look(closed.sessionId)).atReview, false, 'a needed list without an answer: never "filled in"');
  assert.deepEqual([...left.byHand, ...left.unanswered.map((one) => one.question)], ['Which of our shops is next to you?'], 'and a person hears of it');
  // What somebody answered and the list does not show is asked again, with the words that it does not know: nobody writes the same a second time.
  const town = await local.open({ url: origin + '/towns' }), where = async (own) => (await local.fill(town.sessionId, { ...input, given: { own: new Map(own) } }));
  const [first] = (await where([])).unanswered;
  assert.deepEqual([first.question, first.kind, first.missed], ['Location (City)', 'text', undefined], 'nobody said anything yet');
  const [again] = (await where([[first.key, 'Pune']])).unanswered;
  assert.deepEqual([again.key, again.kind, again.missed], [first.key, 'text', 'Pune'], 'the list has no such town');
  const [some] = (await where([[first.key, 'Dublin']])).unanswered;
  assert.deepEqual([some.kind, some.options], ['choice', ['Dublin, Ireland']], 'what the list shows for these words is offered, and nothing is taken that only looks like it');
  const went = await where([[first.key, 'Dublin, Ireland']]);
  assert.deepEqual([went.unanswered, went.typed.find((one) => one.key === first.key)?.value], [[], 'Dublin, Ireland']);
  const outside = await local.open({ url: origin + '/accept-outside' });
  await local.look(outside.sessionId);
  await local.fill(outside.sessionId, input);
  assert.equal(await peek(outside.sessionId, 'window.__c'), undefined, 'an Accept button outside a cookie container is never clicked');
  // Greenhouse gh_jid: no form on the employer page, an embedded board token, so go to the board's own job page.
  mapped.length = 0;
  const gh = await local.open({ url: origin + '/careers?gh_jid=4567' });
  assert.deepEqual(mapped, ['https://job-boards.greenhouse.io/acme/jobs/4567'], 'the board job page is opened from the embed token');
  assert.equal(await peek(gh.sessionId, 'location.pathname'), '/gh-form');
  mapped.length = 0;
  await local.open({ url: origin + '/careers-eu?gh_jid=89' });
  assert.deepEqual(mapped, ['https://job-boards.eu.greenhouse.io/euco/jobs/89'], 'an EU board link keeps the EU host');
  mapped.length = 0;
  await local.open({ url: origin + '/careers' });
  await local.open({ url: origin + '/careers-form?gh_jid=4567' });
  await local.open({ url: origin + '/careers?gh_jid=abc' });
  assert.deepEqual(mapped, [], 'no gh_jid, a form already on the page, or a bad gh_jid never redirects');
  const steps = await local.open({ url: origin + '/steps' });
  await local.fill(steps.sessionId, input);
  assert.equal((await local.look(steps.sessionId)).atReview, false, 'a Next step is not the final review');
  await assert.rejects(local.submit(steps.sessionId), /No submit button/, 'software never presses Next or any other button');
  // Audit item 42: the cover letter goes into the empty cover letter box only, never another text box.
  posted = null;
  const cover = await local.open({ url: origin + '/cover-form' });
  const covered = await local.fill(cover.sessionId, { ...input, coverLetter: 'Dear team,\nI would like to apply.' });
  assert.equal(covered.coverLetter, true, 'the cover letter box is filled');
  assert.equal(await peek(cover.sessionId, "document.querySelector('[name=cover_text]').value"), 'Dear team,\nI would like to apply.');
  assert.equal(await peek(cover.sessionId, "document.querySelector('[name=other]').value"), '', 'another text box is left alone');
  const noLetter = await local.open({ url: origin + '/cover-form' });
  assert.equal((await local.fill(noLetter.sessionId, input)).coverLetter, false, 'no cover letter: the box stays empty');
  assert.equal(await peek(noLetter.sessionId, "document.querySelector('[name=cover_text]').value"), '');
  // Audit item 43: a page that changed is not proof by itself.
  const invalid = await local.open({ url: origin + '/invalid' });
  await local.fill(invalid.sessionId, input);
  const refused = await local.submit(invalid.sessionId);
  assert.equal(refused.confirmed, false, 'the form back with a field error is not a confirmed submit');
  assert.ok(refused.screenshot && refused.screenshot.length > 3, 'the screenshot is still taken for the team');
  const status = await local.open({ url: origin + '/to-status' });
  await local.fill(status.sessionId, input);
  assert.equal((await local.submit(status.sessionId)).confirmed, true, 'a new address naming the submit is a confirmation');
  const away = await local.open({ url: origin + '/goes-away' });
  await local.fill(away.sessionId, input);
  assert.equal((await local.submit(away.sessionId)).confirmed, true, 'the form gone with no errors is a confirmation');
  await local.close('local');
  console.log('ApplyJet browser check passed: binding calls, fill, human checks, review, submit with CV, screenshot.');
} finally {
  chrome.kill();
  server.close();
  await new Promise((resolve) => setTimeout(resolve, 500));
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
