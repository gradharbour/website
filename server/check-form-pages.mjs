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
const DUTIES = Array.from({ length: 12 }, (_, n) => 'You call ' + (n + 2) + ' customers a day and write down each of the sales.').join(' ');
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
  // As Phenom builds it: the advert holds a form for job alerts, the real one waits behind a link, and the CV goes into a box in front of it.
  '/alerts': `<!doctype html><title>Sales Associate</title><h1>Sales Associate</h1><a href="/alerts/apply?job=1" aria-label="Apply now Sales Associate">Apply now</a><p>You help our customers on the phone.</p>
    <section><h2>Get notified for similar jobs</h2><p>Sign up to receive job alerts</p><form onsubmit="return false"><label for="notified">Email address</label><div><input id="notified" type="email" placeholder="name@email.com" autocomplete="email" aria-required="true"></div><button type="submit">Submit</button></form><a href="#">Manage alerts</a></section>`,
  '/alerts/apply': `<!doctype html><title>Apply today</title><div><div role="group"><span>Upload options</span><div><div><p><span>*</span>Please upload your resume or CV</p></div></div><div><span>OR</span></div><div><input id="front" type="file" style="display:none"><button type="button">Upload resume</button></div></div>
    <form novalidate onsubmit="return false"><fieldset><legend>You are applying for</legend>${[['firstName', 'First Name'], ['lastName', 'Last Name'], ['email', 'Email'], ['phoneNumber', 'Phone']].map(([id, words]) => `<div><label for="${id}">${words}<span class="required" aria-hidden="true">*</span></label><input aria-label="${words}" required id="${id}" type="text" aria-required="true"></div>`).join('')}
    <div><div><label>Cover Letter</label><div><div id="cover_letter"><ul><li><div role="button" tabindex="0"></div></li><li><div>Or</div></li><li><div><label role="presentation"><span>Upload file</span><input id="letter" type="file" style="display:none"></label></div></li></ul></div></div></div></div></fieldset>
    <button type="submit" aria-label="Submit">Submit</button></form></div>
    <footer><h2>Join our talent community</h2><form onsubmit="return false"><label for="news">Email address</label><input id="news" type="email"><button>Send</button></form></footer>
    <div class="widget-loader" role="alert" aria-label="loading" style="display:none;width:40px;height:40px"></div>
    <script>front.onchange = () => { const wheel = document.querySelector('.widget-loader'); wheel.style.display = 'block';
      setTimeout(() => { lastName.value = ''; alert('Thanks for sharing  your information!'); wheel.style.display = 'none'; document.body.dataset.read = 1; }, 4000); };</script>`,
  // No sign-up: the address is the first step of the application itself.
  // Rippling: the cookie box stands in a closed part of the page and hears only a real click, the phone number has a list of codes of its own that begins at the USA and draws only the rows
  // in sight, a search box calls itself "textbox" for a screen reader, and a list stays open until somebody clicks elsewhere.
  '/rippling': `<!doctype html><title>Sales Associate</title><h1>Sales Associate</h1><form novalidate onsubmit="return false">
    ${[['r1', 'First name'], ['r2', 'Last name'], ['r3', 'Email'], ['r4', 'Current company']].map(([id, words]) => `<div><div><span id="${id}-l">${words}</span><span>*</span></div><input id="${id}" aria-required="true" aria-labelledby="${id}-l" placeholder="${words}"></div>`).join('')}
    <div><div><span id="r6-l">Phone number</span><span>*</span></div><div><div><input id="r5" aria-required="true" placeholder="Search" aria-label="Search" role="combobox" aria-autocomplete="list" aria-haspopup="listbox" value="+1 US"></div><div><input id="r6" aria-required="true" placeholder="Phone number" aria-labelledby="r6-l"></div></div></div>
    <div><div><span id="r7-l">Location</span><span>*</span></div><input id="r7" aria-required="true" aria-label="textbox" aria-labelledby="r7-l" aria-autocomplete="list" aria-haspopup="listbox"></div>
    <div><div><p>Are you willing to work from the office 3 days per week?</p></div><div><div id="r8" role="combobox" aria-haspopup="listbox" aria-label="Select" aria-required="true" tabindex="0"><p>Select</p></div></div></div>
    <div><div><p>Are you authorized to work in any of the following regions without requiring sponsorship: United States, Canada, Ireland, Spain or the UK?</p></div><div><div id="r9" role="combobox" aria-haspopup="listbox" aria-label="Select" aria-required="true" tabindex="0"><p>Select</p></div></div></div>
    <button type="submit">Apply</button></form><script>(() => {
      const LISTS = { r5: ['+247 AC - Ascension Island', '+376 AD - Andorra', '+1 AG - Antigua & Barbuda', '+353 IE - Ireland', '+44 GB - United Kingdom', '+1 US - United States'], r7: ['Dublin, Ireland', 'Dublin, CA, USA', 'Dublin, OH, USA', 'Cork, Ireland'], r8: ['Yes', 'No. I am based elsewhere'], r9: ['Yes', 'No'] };
      let open = null;
      const shut = () => { if (open) { open.list.remove(); open.el.removeAttribute('aria-controls'); open = null; } };
      const show = (el, rows, all) => { shut(); const list = document.createElement('ul'); list.setAttribute('role', 'listbox'); list.id = el.id + '-list'; list.style.cssText = 'position:fixed;left:0;top:0;background:#fff';
        for (const text of rows) { const row = document.createElement('li'); row.setAttribute('role', 'option'); row.setAttribute('aria-setsize', all); row.textContent = text;
          row.onclick = () => { if (el.matches('input')) el.value = el.id === 'r5' ? text.split(' - ')[0] : text; else el.firstChild.textContent = text; el.dataset.chosen = text; shut(); }; list.append(row); }
        document.body.append(list); el.setAttribute('aria-controls', list.id); open = { el, list }; };
      const at = (el) => { const find = el.value.toLowerCase(), rows = LISTS[el.id].filter((one) => one.toLowerCase().includes(find)); if (rows.length) show(el, rows.slice(0, 3), rows.length); else shut(); };
      r5.onclick = () => show(r5, LISTS.r5.slice(0, 3), LISTS.r5.length); r5.oninput = () => at(r5); r8.onclick = () => show(r8, LISTS.r8, 2); r9.onclick = () => show(r9, LISTS.r9, 2);
      r7.oninput = () => setTimeout(() => r7.value ? at(r7) : shut(), 300); r6.oninput = () => { r6.value = r6.value.replace(/\\D/g, ''); };
      document.addEventListener('mousedown', (event) => { const was = open; if (was && !was.list.contains(event.target)) setTimeout(() => { if (open === was) shut(); }, 400); });
      const host = document.createElement('div'); host.id = 'made-up-consent-manager'; host.style.cssText = 'position:fixed;z-index:99'; document.documentElement.append(host);
      const box = host.attachShadow({ mode: 'closed' }); box.innerHTML = '<div style="position:fixed;left:0;right:0;bottom:0;height:60vh;background:#eee"><p>Cookies</p><button><span>Accept all</span></button><button><span>Reject all</span></button></div>';
      box.querySelectorAll('button').forEach((one, i) => { one.onclick = (event) => { if (event.isTrusted) { document.body.dataset.cookies = i ? 'rejected' : 'accepted'; host.remove(); } }; });
    })()</script>`,
  '/email-first': `<!doctype html><title>Sales Associate</title><h1>Apply as a Sales Associate</h1><p>We email you updates. Stay in touch.</p><form onsubmit="return false"><label for="first">Email address *</label><input id="first" type="email" required><button type="submit">Next</button></form>`,
  // Adverts that only a real browser gets to see: behind a check of the visitor, behind "Show more", as data for search engines, in the frame of a board, as a whole inside a form.
  '/advert/slow': `<!doctype html><title>Jobs</title><header><nav>Home Jobs About us Contact Press Investors</nav></header><div id="here">Checking your browser</div>${later('here', `<main><h1>Sales Associate, Dublin</h1><p>${DUTIES}</p><button type="button" onclick="this.nextElementSibling.hidden = false">Show more</button><p hidden>At the end stands the pay.</p><form><p>Stay in touch and get our news by email every week</p><input type="email"></form></main><footer>Imprint and privacy of this company</footer>`, 2000)}`,
  '/advert/data': `<!doctype html><title>Jobs</title><script type="application/ld+json">${JSON.stringify({ '@graph': [{ '@type': 'Organization', name: 'Example' }, { '@type': 'JobPosting', title: 'Sales Associate', description: '&lt;p&gt;Research &amp;amp; sales.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;' + DUTIES + '&lt;/li&gt;&lt;/ul&gt;' }] }).replaceAll('<', '\\u003c')}</script><div id="app">Loading</div>`,
  '/advert/in-form': `<!doctype html><title>Sales Associate</title><form id="aspnet"><h1>Sales Associate</h1><p>${DUTIES}</p></form>`,
  '/advert/other': `<!doctype html><title>Our jobs</title><h1>Warehouse driver</h1><p>${DUTIES.replaceAll('sales', 'vans')}</p>`,
  '/advert/short': '<!doctype html><title>Sales Associate</title><h1>Sales Associate</h1><p>Coming soon.</p>',
  '/advert/login': '<!doctype html><title>Sales Associate</title><h1>Sales Associate</h1><p>Please sign in to view this job.</p><input type="password">',
  '/gone': '<!doctype html><title>Careers</title><h1>We couldn’t find this job</h1><p>It may have been filled. Have a look at our other jobs.</p><input type="search" aria-label="Search jobs">',
  '/robots': '<!doctype html><title>Just a moment</title><h1>jobs.example</h1><p>Performing security verification</p><p>This page is displayed while the website verifies you are not a bot.</p>',
});
// Human checks as their makers build them (read from their own test boxes on 31 December 2026): a frame that a person sees, and a hidden field beside it that
// takes the answer. The box stays on the page with its tick. The frame of Turnstile stands where no script of the page finds it.
const answer = (name) => `<textarea name="${name}" style="display:none"></textarea>`;
const googles = `<div style="width:304px;height:78px"><div><iframe title="reCAPTCHA" src="/recaptcha/api2/anchor?k=x" width="304" height="78"></iframe></div>${answer('g-recaptcha-response')}</div>`;
const CHECKS = {
  recaptcha: `<div class="g-recaptcha" data-sitekey="x">${googles}</div>`,
  'recaptcha drawn by a script of the page': `<div id="drawn">${googles}</div>`,
  hcaptcha: `<div class="h-captcha" data-sitekey="x"><iframe title="Widget containing checkbox for hCaptcha security challenge" src="/captcha/v1/static/hcaptcha.html#frame=checkbox" width="302" height="76"></iframe>${answer('g-recaptcha-response') + answer('h-captcha-response')}</div>`,
  'turnstile drawn by a script of the page': `<div id="t"><div style="height:69px"><div id="closed"></div><input type="hidden" name="cf-turnstile-response"></div></div>
    <script>document.getElementById('closed').attachShadow({ mode: 'closed' }).innerHTML = '<iframe width="300" height="65"></iframe>'</script>`,
};
// Nothing that a person has to do: the badge of the invisible kind, a Turnstile without a box, a button that Google's own example gives the class, and the words that stand for a hidden badge.
const UNSEEN = `<div class="grecaptcha-badge" style="position:fixed;right:0;bottom:0;width:256px;height:60px"><iframe title="reCAPTCHA" src="/recaptcha/api2/anchor?k=x" width="256" height="60"></iframe>${answer('g-recaptcha-response')}</div>
  <div class="cf-turnstile" data-sitekey="x"><div><div></div><input type="hidden" name="cf-turnstile-response"></div></div><p>This site is protected by reCAPTCHA and the Google Privacy Policy and Terms of Service apply.</p>`;
const BOXES = `<label for="h1">First name *</label><input id="h1" name="first" required><label for="h2">Last name *</label><input id="h2" name="last" required><label for="h3">Email *</label><input id="h3" type="email" name="email" required>`;
const RESUME = '<label for="h4">CV *</label><input id="h4" type="file" name="cv" required>';
const checked = (inside) => `<!doctype html><title>Sales Associate</title><h1>Sales Associate</h1><p>You help our customers on the phone. Before your first day you pass a security check.</p><form method="post" action="/sent">${inside}</form>`;
// The next step comes only with the answer of the check.
const steps = (first, second) => checked(`<div id="one">${first}${CHECKS.recaptcha}<button type="button" onclick="if (document.querySelector('[name=g-recaptcha-response]').value) { one.hidden = true; two.hidden = false; }">Next</button></div><div id="two" hidden>${second}<button type="submit">Submit application</button></div>`);
Object.entries(CHECKS).forEach(([, check], n) => { pages['/check/' + n] = checked(BOXES + RESUME + check + '<button type="submit">Submit application</button>'); });
Object.assign(pages, {
  '/check/unseen': checked(BOXES + RESUME + UNSEEN + '<button type="submit" class="g-recaptcha" data-sitekey="x" data-callback="go">Submit application</button>'),
  '/check/before': steps(BOXES, RESUME + '<label for="h5">City *</label><input id="h5" name="city" required>'),
  '/check/between': steps(BOXES + RESUME, '<label for="h5">City *</label><input id="h5" name="city" required><label for="h6">Phone *</label><input id="h6" name="phone" type="tel" required>'),
  '/check/wall': `<!doctype html><title>One moment</title><h1>jobs.example</h1><p>One more step before you go on.</p>${CHECKS.recaptcha}<button type="button">Go on</button>`,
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
for (let i = 0; i < 400 && !socketUrl; i += 1) {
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
  await test('a box for job alerts is no form: "Apply now" is followed, the CV goes into the box in front of the form, and nothing into the sign-up boxes', async () => {
    const { sessionId, asks } = await seen('/alerts');
    assert.ok(asks.includes('text* First Name') && asks.some((ask) => /^file.*resume or CV/i.test(ask)) && !asks.some((ask) => /Email address/.test(ask)), asks.join(' | '));
    const done = await provider.fill(sessionId, PERSON);
    assert.deepEqual([done.cv, done.unanswered, done.byHand], [true, [], []]);
    assert.deepEqual(await peek(sessionId, "[...['firstName', 'lastName', 'email', 'phoneNumber', 'news'].map((id) => document.getElementById(id).value), ...['front', 'letter'].map((id) => document.getElementById(id).files[0]?.name || '')]"),
      ['Eva', 'Example', 'eva@example.com', '+353 85 000 0001', '', 'Eva-Example.docx', '']);
    assert.equal((await provider.look(sessionId)).atReview, true);
    // The page reads the CV for four seconds, empties a box and says thank you in a window of its own, which would hold everything up until somebody presses OK.
    assert.equal(await peek(sessionId, 'document.body.dataset.read'), '1', 'the page has read the CV before the form counts as filled in');
    assert.deepEqual(done.said, ['Thanks for sharing your information!'], 'what the page said in a window of its own is kept for the person');
    assert.equal(done.typed.filter((one) => one.key === 'last-name').length, 1, 'a box that the page emptied is filled in again, and told once');
  });
  await test('a phone number gets the code of its country, a search box gets the town, no list takes the answers of another, and a cookie box in a closed part of the page goes away', async () => {
    const { sessionId, asks } = await seen('/rippling');
    assert.ok(asks.includes('combobox* Location'), 'what the page says to a screen reader about the kind of a box is no part of the question: ' + asks.join(' | '));
    assert.equal(await peek(sessionId, 'document.body.dataset.cookies'), 'rejected');
    const bank = inside.bank({ authorised: 'yes', sponsorship: 'no', visaType: 'stamp-1g', city: 'Dublin 9', phone: '+353 85 000 0001' });
    const done = await provider.fill(sessionId, { ...PERSON, fields: [...PERSON.fields, { key: 'current-employer', value: 'Example Shop' }], bank });
    assert.deepEqual(await peek(sessionId, "['r5', 'r6', 'r7'].map((id) => document.getElementById(id).value)"), ['+353 IE', '850000001', 'Dublin, Ireland']);
    assert.deepEqual(done.unanswered.map((ask) => [ask.question, ask.options]), [['Are you willing to work from the office 3 days per week?', ['Yes', 'No. I am based elsewhere']],
      ['Are you authorized to work in any of the following regions without requiring sponsorship: United States, Canada, Ireland, Spain or the UK?', ['Yes', 'No']]]);
    assert.deepEqual(done.byHand, []);
    // What a person says to them goes into the form, and nothing is asked a second time.
    const answered = await provider.fill(sessionId, { ...PERSON, bank, given: { own: new Map(done.unanswered.map((ask) => [ask.key, 'Yes'])), kept: new Map() } });
    assert.deepEqual([answered.unanswered, await peek(sessionId, "['r8', 'r9'].map((id) => document.getElementById(id).textContent)")], [[], ['Yes', 'Yes']]);
    // A list without this country: nothing goes on with a number that belongs to somebody in America.
    const other = await seen('/rippling');
    const wrong = await provider.fill(other.sessionId, { ...PERSON, fields: PERSON.fields.map((field) => (field.key === 'phone' ? { ...field, value: '+49 151 0000001' } : field)), bank: null });
    assert.ok(wrong.byHand.some((words) => /code of the country/.test(words)), JSON.stringify(wrong.byHand));
  });
  await test('a message of the page is a person’s again as soon as the form is filled in, and counts after Submit', async () => {
    const { sessionId } = await seen('/alerts');
    await peek(sessionId, "window.alert = (text) => { document.body.dataset.own = text; }");
    await provider.fill(sessionId, PERSON);
    await peek(sessionId, "alert('Is this your phone?')");
    assert.equal(await peek(sessionId, 'document.body.dataset.own'), 'Is this your phone?', 'the window of the page itself, not ours');
    await peek(sessionId, "document.querySelector('form').onsubmit = () => { setTimeout(() => alert('Thank you for applying'), 500); return false; }");
    assert.equal((await provider.submit(sessionId)).confirmed, true);
  });
  await test('an address that an application asks for first is no sign-up', async () => {
    const { sessionId } = await seen('/email-first');
    await provider.fill(sessionId, PERSON);
    assert.equal(await peek(sessionId, "document.getElementById('first').value"), 'eva@example.com');
  });
  await test('a job that is gone is named so, an advert with its form is not', async () => {
    assert.equal((await provider.look((await seen('/gone')).sessionId)).gone, true);
    assert.equal((await provider.look((await seen('/lever')).sessionId)).gone, false);
  });
  await test('an advert is read as a person sees it, and nothing else of its page', async () => {
    const read = (path, role = 'Sales Associate (Inbound)') => provider.read({ url: site + path, role });
    const slow = (await read('/advert/slow')).text;
    assert.ok(slow?.startsWith('Sales Associate, Dublin') && slow.includes('You call 13 customers') && slow.includes('At the end stands the pay.'), slow);
    assert.ok(!/Checking|Press Investors|Imprint|Stay in touch/.test(slow), slow);
    const data = (await read('/advert/data')).text;
    assert.ok(data?.startsWith('Sales Associate\n\nResearch & sales.\n') && data.includes('- You call 2 customers'), data);
    assert.match((await read('/advert/in-form')).text, /You call 13 customers/);
  });
  const NONE = { '/advert/other': 'The page does not name this job.', '/advert/short': 'The page shows no advert.', '/advert/login': 'The page asks for a log-in.', '/gone': 'The page says that this job is gone.', '/robots': 'The page asks whether you are human.' };
  await test('a page without the advert is not taken for one, and says why', async () => {
    for (const [path, no] of Object.entries(NONE)) assert.deepEqual(await provider.read({ url: site + path, role: 'Sales Associate' }), { no }, path);
    assert.deepEqual(await provider.read({ url: 'javascript:alert(1)', role: 'x' }), { no: 'Its link is not a web address.' });
  });
  await test('a page that looks for robots waits for a person', async () => {
    const { sessionId } = await seen('/robots');
    assert.equal(inside.check(await provider.look(sessionId)), 'captcha');
  });
  // The answer comes as from a person's tick: into the hidden field, and the box stays.
  const tick = (sessionId) => peek(sessionId, `document.querySelectorAll('[name="g-recaptcha-response"], [name="h-captcha-response"], [name="cf-turnstile-response"]').forEach((one) => { one.value = 'a-made-up-answer'; })`);
  const stands = (sessionId) => peek(sessionId, "['h1', 'h2', 'h3', 'h4'].map((id) => { const one = document.getElementById(id); return one.type === 'file' ? one.files.length : one.value; })");
  for (const [n, maker] of Object.keys(CHECKS).entries()) await test('a form with a human check is filled in first, the check is left for a person: ' + maker, async () => {
    const { sessionId, asks } = await seen('/check/' + n);
    assert.deepEqual(asks.toSorted(), ['file* CV', 'text* Email', 'text* First name', 'text* Last name'].toSorted(), 'the box of the check is no question');
    assert.equal(inside.check(await provider.look(sessionId)), null, 'the form can be filled in');
    const done = await provider.fill(sessionId, PERSON);
    assert.deepEqual([done.unanswered, done.byHand, await stands(sessionId)], [[], [], ['Eva', 'Example', 'eva@example.com', 1]]);
    const left = await provider.look(sessionId);
    assert.deepEqual([left.atReview, left.human, inside.check(left), inside.check(left, true)], [true, true, null, 'captcha'], 'filled in, and the check is left');
    await tick(sessionId);
    const after = await provider.look(sessionId);
    assert.deepEqual([after.atReview, after.human, inside.check(after, true)], [true, false, null], 'done, although the box is still there');
  });
  await test('what no person sees is no human check, nor are the words about one', async () => {
    const { sessionId } = await seen('/check/unseen');
    assert.equal(inside.check(await provider.look(sessionId)), null);
    await provider.fill(sessionId, PERSON);
    const page = await provider.look(sessionId);
    assert.deepEqual([page.atReview, page.human, inside.check(page, true)], [true, false, null]);
    for (const text of ['Before your first day you pass a security check.', 'Apply here\nThis site is protected by reCAPTCHA.\nPrivacy', 'This site is protected by hCaptcha and its Privacy Policy and Terms of Service apply.']) assert.equal(inside.check({ flags: [], text }), null, text);
    for (const text of ['Please complete the security check to access jobs.example', 'Our systems have detected unusual traffic from your computer network.', 'Verify you are human by completing the action below.']) assert.equal(inside.check({ flags: [], text }), 'captcha', text);
  });
  await test('a step that needs the check before it goes on: a person first, then the rest', async () => {
    for (const path of ['/check/before', '/check/between']) {
      const { sessionId } = await seen(path);
      if (path.endsWith('before')) assert.equal(inside.check(await provider.look(sessionId)), 'captcha', 'no form of an application yet: a person first');
      else {
        await provider.fill(sessionId, PERSON);
        const stuck = await provider.look(sessionId);
        assert.deepEqual([stuck.atReview, stuck.human, await stands(sessionId)], [false, true, ['Eva', 'Example', 'eva@example.com', 1]], 'this step is filled in, and it waits');
      }
      await tick(sessionId);
      assert.equal(inside.check(await provider.look(sessionId), true), null);
      const done = await provider.fill(sessionId, PERSON);
      assert.deepEqual([done.unanswered, await peek(sessionId, "document.getElementById('h5').value")], [[], 'Dublin'], path);
      assert.equal((await provider.look(sessionId)).atReview, true, path);
    }
  });
  await test('a check in front of everything waits for a person, and is done with the tick', async () => {
    const { sessionId } = await seen('/check/wall');
    assert.equal(inside.check(await provider.look(sessionId)), 'captcha');
    await tick(sessionId);
    assert.equal(inside.check(await provider.look(sessionId)), null);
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
