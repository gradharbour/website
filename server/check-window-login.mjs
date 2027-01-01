import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { formEngine, packComputers } from './pack-computers.mjs';

// Log-ins and new accounts in the ApplyJet window (docs/APPLYJET-WINDOW.md, "Log-ins and new accounts"): the packed program as a connected computer has it, with a real
// Chrome for each of three made-up customers. This file plays all the others: GradHarbour with the saved passwords and the rules of an owner, employers that each want
// something else before their form, their emails, and the person who sits there. Whatever happens to a role is written down as a story, and compared from the first line to
// the last: one try too many, or one question to GradHarbour that nobody needed, and it is another story. No password, code or link may be found anywhere else.
// Before that what is typed and what is not, without a browser (ONLY=rules ends there), and the reading of pages alone, on many small ones. Nothing leaves the computer.
// ONLY=<employer,...> takes these alone, TIMES=1 says how it goes.
const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((path) => path && existsSync(path));
const python = [process.env.PYTHON, ...(process.platform === 'win32' ? [join(process.env.USERPROFILE || '', '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'), 'python'] : ['python3', 'python'])].find((path) => {
  try { return path && execFileSync(path, ['-c', 'import sys; print(sys.version_info >= (3, 9))'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'True'; } catch { return false; }
});
if (!chromePath || !python) {
  if (process.env.CI) throw new Error('The log-ins of the window need ' + (chromePath ? 'Python: set PYTHON.' : 'Chrome: set CHROME_PATH.'));
  console.log('Log-ins of the window: skipped, there is no ' + (chromePath ? 'Python' : 'Chrome') + ' on this computer.');
  process.exit(0);
}
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const born = Date.now(), step = (what) => { if (process.env.TIMES) console.log(((Date.now() - born) / 1000).toFixed(1) + ' s: ' + what); };
const until = async (what, look, ms = 25000) => { // the times of a quick computer. Beside other checks it may take four times as long
  for (const end = Date.now() + ms * 4; Date.now() < end; await wait(150)) { const found = await look(); if (found) return found; }
  throw new Error('Waited too long: ' + (typeof what === 'string' ? what : await what()));
};
const folder = await mkdtemp(join(tmpdir(), 'gh-login-')), home = join(folder, 'home'), code = join(folder, 'code');
await writeFile(join(folder, 'engine.mjs'), formEngine());
const engine = await import(pathToFileURL(join(folder, 'engine.mjs')));

// ---------- What is typed and what is not, without a browser ----------
// A page that stands still until something is done there, a keyboard and a mouse that write down what they are given, and a GradHarbour that answers as each case wants it.
await writeFile(join(folder, 'enter.mjs'), (await readFile(new URL('../applyjet/gradharbour/window/enter.js', import.meta.url), 'utf8')).replace("from '/engine.js'", "from './engine.mjs'"));
const { enter, PACE } = await import(pathToFileURL(join(folder, 'enter.mjs')));
Object.assign(PACE, { look: 5, code: 5, codeMost: 60, heard: 400 });
const MADE_UP = { mail: 'eva@example.com', word: 'Made-up-word-1', code: '482913', link: 'https://career.example/confirm?t=1' }, SHUT = 'This form is not open on this computer any more.';
function rig({ address = 'https://career.example/login', gate = {}, said = () => ({ again: false }), after = () => {} } = {}) {
  const { hostname, protocol, origin, pathname } = new URL(address), boxes = {}, did = { asked: [], typed: [], pressed: 0, opened: [] }, job = { entered: null }, document = { activeElement: null };
  document.querySelector = (css) => { const mark = /"(.+)"/.exec(css)[1]; return boxes[mark] ??= { type: mark.endsWith('password') ? 'password' : 'text', value: '', focus() { document.activeElement = this; } }; };
  const first = { host: hostname, url: origin + pathname, safe: true, kind: 'in', what: null, in: { boxes: ['email', 'password'], shows: [], left: [], market: 0, terms: 0, by: false }, new: null, mail: null, ways: {}, words: null, plain: null, letter: false, made: false, human: false, boxes: false, busy: false, same: true, print: 'a', ...gate };
  const reads = (script) => {
    if (script.includes('print: sum')) return did.pressed || did.opened.length || did.typed.includes(MADE_UP.code) ? { ...first, kind: null, in: null, boxes: true, same: false } : first; // the form itself comes next
    if (/data-gh-gate="[^"]+"\]'\)\?\.value\.length$|document\.activeElement === el;|^location\.hostname/.test(script.trim().replace(/\n\}\)\(\)$/, ''))) return runInNewContext(script, { location: { hostname, protocol }, document });
    if (script.includes('elementFromPoint')) return /-send"/.test(script) ? { x: 1, y: 1, free: true } : null; // a box gets the keyboard by itself
    return script === 'document.readyState' ? 'complete' : script.includes('count') ? { count: 1 } : undefined;
  };
  const cdp = { async send(method, params = {}) {
    if (method === 'Runtime.evaluate') return { result: { value: reads(params.expression) } };
    if (method === 'Target.getTargets') return { targetInfos: [{ targetId: 'tab', type: 'page' }] };
    if (method === 'Target.createTarget') did.opened.push(params.url);
    if (method === 'Input.insertText') { document.activeElement && (document.activeElement.value = params.text); did.typed.push(params.text); after(params.text, job); }
    if (params.type === 'mousePressed') did.pressed += 1;
    return { sessionId: 'page', targetId: 'other' };
  } };
  const tools = { stop() { if (job.stopped) throw new Error('stopped by a person'); }, fields: [{ key: 'email', value: MADE_UP.mail }], began: new Date().toISOString(), page: (work) => work(cdp, 'tab'), say() {}, did() {}, again: async () => {},
    send: async (what, data) => { did.asked.push(what); return said(what, job, data); }, person: async (why, over, words) => { throw new Error('a person: ' + words); } };
  return { cdp, did, job, go: async () => { Object.assign(did, { asked: [], typed: [], pressed: 0, opened: [] }); const went = await enter(job, 'sign-in', tools).catch((error) => error.message); assert.ok(!JSON.stringify(job).includes(MADE_UP.word), 'the job holds no password'); return { went, ...did }; } };
}
const GIVES = { login: { host: 'career.example', email: MADE_UP.mail, password: MADE_UP.word, isNew: false, terms: false }, code: { code: MADE_UP.code }, said: { again: false } }, gives = (what) => GIVES[what], CODE = { kind: 'code', in: null }, LINK = { kind: 'confirm', in: null };
const pauses = (when, answers = GIVES) => (what, job) => { if (what === when) job.stopped = true; return answers[what]; }, PAUSED = 'stopped by a person', NOTHING = { typed: [], pressed: 0, opened: [] };
// A password goes into the box that asks for one, of the host it is for, and only over a connection that nobody can read.
for (const [address, mark, host, goes] of [['https://career.example/login', 'in-password', 'career.example', true], ['http://career.localhost/login', 'in-password', 'career.localhost', true], ['http://career.example/login', 'in-password', 'career.example', false],
  ['http://localhost.example/login', 'in-password', 'localhost.example', false], ['https://other.example/login', 'in-password', 'career.example', false], ['https://career.example.other.example/login', 'in-password', 'career.example', false], ['https://career.example/login', 'in-email', 'career.example', false]]) {
  const { cdp, did } = rig({ address });
  assert.equal(await engine.gatePut(cdp, 'page', mark, MADE_UP.word, { host, secret: true }), goes, address + ', ' + mark);
  assert.deepEqual(did.typed, goes ? [MADE_UP.word] : [], address + ', ' + mark);
}
assert.deepEqual(await rig({ said: gives }).go(), { went: true, asked: ['login', 'said'], typed: [MADE_UP.mail, MADE_UP.word], pressed: 1, opened: [] }, 'as it should be');
assert.deepEqual(await rig({ said: gives, gate: { safe: false } }).go(), { went: 'a person: The connection to career.example is not secure (https). Nothing was typed.', asked: [], ...NOTHING }, 'no https: GradHarbour is not even asked');
// Pause and Stop: what GradHarbour answers after them is not used, and a form ends between two boxes, too.
assert.deepEqual(await rig({ said: pauses('login') }).go(), { went: PAUSED, asked: ['login'], ...NOTHING }, 'a password that comes after Pause');
assert.deepEqual(await rig({ said: gives, after: (text, job) => { job.stopped = true; } }).go(), { went: PAUSED, asked: ['login'], ...NOTHING, typed: [MADE_UP.mail] }, 'Pause between the address and the password');
assert.deepEqual(await rig({ said: pauses('code'), gate: CODE }).go(), { went: PAUSED, asked: ['code'], ...NOTHING }, 'a code that comes after Pause');
assert.deepEqual(await rig({ said: pauses('code', { code: { link: MADE_UP.link } }), gate: LINK }).go(), { went: PAUSED, asked: ['code'], ...NOTHING }, 'a link that comes after Pause');
assert.deepEqual((await rig({ said: () => ({ link: MADE_UP.link }), gate: LINK }).go()).opened, [MADE_UP.link], 'without Pause it is opened');
// After Pause and Start it goes on where it was. GradHarbour hears of that a moment later, so its first no does not count. Every other no does, at once.
const late = rig({ said: (what, job) => { job.no = (job.no || 0) + 1; if (job.no < 3) throw new Error(SHUT); return GIVES[what]; } });
assert.deepEqual(await late.go(), { went: true, asked: ['login', 'login', 'login', 'said'], typed: [MADE_UP.mail, MADE_UP.word], pressed: 1, opened: [] });
assert.deepEqual(await rig({ said: () => { throw new Error('Not switched on.'); } }).go(), { went: 'a person: Not switched on. Sign in on the page yourself. The form goes on by itself.', asked: ['login'], ...NOTHING });
assert.match((await rig({ said: () => { throw new Error(SHUT); } }).go()).went, /^a person: This form is not open on this computer any more\. Sign in on the page yourself/, 'a form that GradHarbour never hears of');
// A code is typed once. A page that was closed and opened anew asks for a new one, and some employers send the same digits again.
const twice = rig({ said: gives, gate: CODE });
assert.deepEqual((await twice.go()).typed, [MADE_UP.code]);
const again = await twice.go(); assert.deepEqual([again.typed, again.went], [[], 'a person: No email from career.example has come. Look into the mailbox of the customer and do this step yourself. The form goes on by itself.']);
twice.job.entered = null; assert.deepEqual((await twice.go()).typed, [MADE_UP.code], 'a page that was opened anew');
step('what is typed and what is not');
if (process.env.ONLY === 'rules') { await rm(folder, { recursive: true, force: true }); console.log('Log-ins of the ApplyJet window, the rules of the typing passed.'); process.exit(0); }

// ---------- Small pages to read ----------
const box = (label, name, more = '') => `<p><label>${label} <input name="${name}" ${more}></label></p>`, tick = (label, name, more = '') => `<p><label><input type="checkbox" name="${name}" ${more}> ${label}</label></p>`;
const mail = (label = 'Email address *') => box(label, 'mail', 'type="email" required'), word = (label = 'Password *', name = 'word', more = '') => box(label, name, 'type="password" required ' + more);
const form = (action, ...inside) => `<form method="post" action="${action}">${inside.join('')}</form>`, button = (label, more = 'type="submit"') => `<button ${more}>${label}</button>`, link = (label, to = '/x') => `<p><a href="${to}">${label}</a></p>`;
const CHECK = '<div class="cf-turnstile" data-sitekey="made-up" style="width:300px;height:65px;border:1px solid">Are you there? <input type="hidden" name="cf-turnstile-response"></div>';
const IN = form('/x', mail(), word(), button('Sign in'));
// What is read there -> the page.
const PAGES = [
  ['in: email password > Sign In | make', form('/x', mail(), word(), tick('Keep me signed in', 'keep'), button('Sign In')) + link('Forgot your password?') + link('Create Account')],
  ['in: user password > Login | make', '<table><tr><td><label for="u">User Name</label><td><input id="u" name="u"><tr><td><label for="p">Password</label><td><input id="p" type="password"></table><input type="submit" value="Login">' + link('New User')],
  ['in: email password > Anmelden', form('/x', box('E-Mail', 'mail', 'type="email"'), box('Passwort', 'word', 'type="password"'), button('Anmelden')) + link('Passwort vergessen?')],
  ['in: email password > Log in', form('/x', mail(), word('Password', 'word', 'autocomplete="new-password"'), button('Log in')) + button('Continue with Google', 'type="button"') + button('Continue with SSO', 'type="button"')],
  ['in: email password > Continue', '<div>' + mail() + word() + '<div role="button" tabindex="0">Continue</div></div>'],
  ['new: email password repeat > Create Account +terms | in', '<div>' + box('Email Address*', 'mail') + word('Password*') + word('Verify New Password*', 'again') + tick('Yes, I have read and consent to the terms and conditions.*', 'terms') + button('Create Account', 'type="button"') + '</div><p>Already have an account?</p>' + link('Sign In')],
  ['new: email again first last password repeat > Register +terms -news2', form('/x', mail(), box('Confirm email *', 'again', 'type="email"'), box('First name *', 'f'), box('Last name *', 'l'), word(), word('Repeat password *', 'repeat'), tick('I accept the privacy policy *', 'a', 'required'),
    tick('Send me job alerts', 'b', 'checked'), tick('Hear about future opportunities', 'c', 'checked'), tick('Join our talent community', 'd'), button('Register'))],
  ['new: email password > Register +by', form('/x', mail(), word(), button('Register')) + '<p>By registering you agree to our terms of use.</p>'],
  ['new: email password > Sign up (Country of residence, I accept the terms and want to receive offers by email)', form('/x', mail(), word(), tick('I accept the terms and want to receive offers by email *', 'a', 'required'), '<p><label>Country of residence * <select required><option value="">Choose<option>Ireland</select></label></p>', button('Sign up'))],
  ['new: password repeat > Save and continue', '<h1>Choose a password</h1>' + form('/x', word('New password', 'a', 'autocomplete="new-password"'), word('New password again', 'b', 'autocomplete="new-password"'), button('Save and continue'))],
  ['in: email password > Sign in / new: email password repeat > Create account', '<div style="display:flex"><div><h2>Sign in</h2>' + IN + '</div><div><h2>New here?</h2>' + form('/y', mail(), word(), word('Confirm password *', 'again'), button('Create account')) + '</div></div>'],
  ['in-email: email > Next', '<h1>Sign in or create an account</h1>' + form('/x', mail(), button('Next'))],
  ['in-email: email > Send me a link', '<h1>Log in</h1>' + form('/x', mail('Your email'), button('Send me a link'))],
  ['in-email: email > NEXT +terms', '<p>To begin, enter your email address.</p>' + form('/x', mail(), '<p style="position:absolute;left:-9999px">' + box('Honeypot', 'more') + '</p>', tick('I agree with the <a href="/t">terms and conditions</a> *', 'terms', 'required'), button('CANCEL', 'type="button"'), button('NEXT'))],
  ['nothing', '<h1>Sign in to your future</h1>' + form('/x', box('First name *', 'f'), box('Last name *', 'l'), mail(), button('Next'))], // a step of the application
  ['nothing', '<h1>Create your account of the year</h1>' + form('/x', mail(), button('Apply'))],
  ['nothing', '<h1>Analyst</h1><p>Your account manager will call you.</p>' + form('/x', mail('Get job alerts by email'), button('Continue'))],
  ['code', '<h1>Check your email</h1>' + form('/x', box('Verification code', 'code', 'maxlength="6"'), button('Verify'))],
  ['code', '<p>We sent a code to you@example.com</p>' + form('/x', ...[1, 2, 3, 4, 5, 6].map((n) => `<input aria-label="Digit ${n}" maxlength="1">`), button('Verify'))],
  ['person phone', '<p>We sent a text message to the number ending in 12.</p>' + form('/x', box('Security code', 'code', 'maxlength="6"'), button('Verify'))],
  ['person phone', '<h1>Two steps</h1><p>Open your authenticator app.</p>' + form('/x', box('Verification code', 'code', 'maxlength="6"'), button('Verify'))],
  ['confirm', '<h1>Almost there</h1><p>We have sent you an email. Click the link in it to activate your account.</p>'],
  ['choose | manual', '<div role="dialog" aria-modal="true"><h2>Start your application</h2>' + link('Autofill with Resume') + link('Apply Manually') + link('Use My Last Application') + button('Close', 'type="button"') + '</div>' + link('Apply')],
  ['choose | mail', button('Sign in with Google', 'type="button"') + button('Sign in with LinkedIn', 'type="button"') + '<p>OR</p>' + button('Sign in with email', 'type="button"')],
  ['choose | manual in', '<h1>How would you like to apply?</h1>' + link('Continue as guest') + link('Log in')],
  ['choose | on', '<h1>Analyst</h1><div role="dialog"><p>Before you apply: this takes ten minutes.</p>' + button('OK', 'type="button"') + '</div>'],
  ['nothing', '<h1>Analyst</h1><div role="dialog"><p>I agree that all I say is true.</p>' + button('OK', 'type="button"') + '</div>'],
  ['person others', '<h1>Sign in to apply</h1>' + button('Sign in with Google', 'type="button"') + button('Sign in with LinkedIn', 'type="button"') + link('Continue with Microsoft')],
  ['person change', '<h1>Change your password</h1>' + form('/x', word('Current password', 'a'), word('New password', 'b'), word('Confirm new password', 'c'), button('Save'))],
  ['person change', '<h1>One more step</h1>' + form('/x', word('Answer to your security question', 'a'), button('Continue'))],
  ['in: email password > Sign in human', form('/x', mail(), word(), CHECK, button('Sign in'))],
  ['nothing', '<h1>Sign in to apply</h1><iframe src="/in" width="400" height="300"></iframe>'], // a log-in in a frame, whoever it belongs to
  ['in: password > Next you@example.com', '<h1>Welcome back</h1><p>You sign in as You@example.com. Questions? <a href="mailto:help@example.com">help@example.com</a></p>' + form('/x', word(), button('Next')) + '<p>Or write to jobs@example.com.</p>'],
  ['in: password > Next you@example.com', form('/x', box('Email address', 'mail', 'value="you@example.com" readonly'), word(), button('Next'))],
  ['in: email password > Sign in made', '<p>Your account has been created. Please sign in.</p>' + IN],
  ['in: email password > Sign in', '<p>Sign in to your account to complete your application. Your profile is not complete.</p>' + IN],
  ...Object.entries({
    refused: ['The email address or password you entered is incorrect. Please try again.', 'You entered the wrong email address or password, or your account might be locked.', 'Invalid login credentials', 'We could not find an account with that email address.', 'Sign in failed', "Your password isn't valid"],
    exists: ['An account with this email address already exists.', 'This e-mail address is already registered. Sign in instead.', 'That email is already in use', 'You already have an account.'],
    weak: ['Password must be at least 12 characters long', 'Your password is too short.', 'The passwords do not match', 'Password does not meet the requirements'],
    locked: ['Your account has been locked for 30 minutes.', 'Too many failed attempts. Try again later.'],
    '': ['Already have an account? Sign in', "Don't have an account yet? Create one", 'Forgot your password? We help you.', 'Already registered?', 'No account yet?', 'Enter your email address and password.'],
  }).flatMap(([what, all]) => all.map((words) => {
    const made = ['exists', 'weak'].includes(what), page = made ? form('/x', mail(), word(), button('Register')) : IN;
    return [(made ? 'new: email password > Register' : 'in: email password > Sign in') + (what && ' ! ' + what), `<p role="alert">${words}</p>` + page];
  })),
];
const sum = (gate) => {
  const one = (name, { boxes, words, terms, by, market, left, shows }) => [name + ':', ...boxes, '>', words || '?', terms && '+terms', by && '+by', market && '-news' + market, left.length && '(' + left.join(', ') + ')', ...shows].filter(Boolean).join(' ');
  const forms = [gate.in && one('in', gate.in), gate.new && one('new', gate.new), gate.mail && one('in-email', gate.mail)].filter(Boolean).join(' / '), ways = Object.keys(gate.ways);
  return [forms || gate.kind || 'nothing', gate.what, ways.length && '| ' + ways.join(' '), gate.words && '! ' + gate.words, gate.human && 'human', gate.made && 'made'].filter(Boolean).join(' ');
};

// ---------- GradHarbour, the employers and their emails ----------
const KEY = 'gha_' + 'k'.repeat(43), PEOPLE = {
  amina: { name: 'Amina Example', email: 'amina@example.com', phone: '+353 85 000 0001', word: 'Amina-Vault-71', terms: true },
  bruno: { name: 'Bruno Sample', email: 'bruno@example.com', phone: '+353 85 000 0002', word: 'Bruno-Vault-82', terms: true },
  chiara: { name: 'Chiara Muster', email: 'chiara@example.com', phone: '+353 85 000 0003', word: 'Chiara-Vault-93', terms: false },    // no owner lets the software accept terms for this customer
};
// What the employers know, and what GradHarbour has saved.
const THERE = { 'amina birchmere': 'Amina-Birch-11', 'bruno birchmere': 'Bruno-Right-12', 'chiara birchmere': 'Chiara-Own-13', 'bruno dunwater': 'Bruno-Dun-14', 'amina foxhollow': 'Amina-Fox-15', 'chiara hartmoor': 'Chiara-Hart-16', 'chiara kelderby': 'Chiara-Keld-17',
  'bruno mossgate': 'Bruno-Moss-18', 'amina oakhurst': 'Amina-Oak-19', 'amina rookwood': 'Amina-Rook-20', 'chiara westerfold': 'Chiara-West-22' };
const SAVED = { ...THERE, 'bruno birchmere': 'Bruno-Old-21' };
delete SAVED['chiara birchmere'];
const NOT_ON = 'No owner has switched on the passwords of this customer.', secrets = new Set([...Object.values(THERE), ...Object.values(SAVED), ...Object.values(PEOPLE).map((one) => one.word)]), links = new Set(), codes = new Set();
// making: 1 a password for a new account went out, 2 it went out twice. lost: why a person has to put the right one in.
const saved = (word, making = 0) => ({ word, making, refused: 0, lost: '' });
const accounts = new Map(Object.entries(THERE)), vault = new Map(Object.entries(SAVED).map(([key, one]) => [key, saved(one)])), letters = [];
// This account was made the last time. Then the computer went off, before GradHarbour heard of it.
accounts.set('amina yarrowby', PEOPLE.amina.word); vault.set('amina yarrowby', saved(PEOPLE.amina.word, 1));
const SILENT = new Set(['amina oakhurst login', 'bruno alderwick code']); // to these GradHarbour gives no answer the first time
const story = {}, typed = [], heard = [], wrong = [];
// One line of a story. The same line once more right after it (a question for an email that is on its way) is no news, nor is the question that comes again and again
// while a person signs in by hand: has somebody put the password right?
// When somebody signs in while that question is on its way, it comes once more after them.
const crossed = new Set();
const note = (key, line) => {
  const all = story[key] ||= [], before = all.at(-1);
  if (line.startsWith('asks in') && before === 'by hand' && !crossed.has(key)) { crossed.add(key); return; }
  if (before !== line && !(line === 'asks in' && before === 'person sign-in' && typeof HANDS[key]?.at(-1) === 'string')) all.push(line);
};
const post = (key, what) => { letters.push({ key, at: Date.now(), ...what }); (what.code ? codes : links).add(what.code || what.link); };

// Every employer: what it shows at an address, for this customer (me: what it knows of them). sent: the boxes that came. { to }: the next page.
const APPLICATION = '<h1>Your application</h1>' + form('/submitted', box('First name *', 'first', 'required'), box('Last name *', 'last', 'required'), mail(), box('Phone *', 'phone', 'type="tel" required'),
  '<p><label>Have you used Python at work? * <select name="python" required><option value="">Choose<option>Yes<option>No</select></label></p>', button('Submit application'));
const alert = (words) => (words ? `<p class="error" role="alert">${words}</p>` : ''), SIGN_IN = (words = '', more = '') => '<h1>Sign in to your account</h1>' + alert(words) + form('/signin', mail(), word(), tick('Keep me signed in', 'keep'), button('Sign in')) + more;
const AWAY = '<script>setInterval(async () => { if ((await (await fetch("/asked")).text()).includes("it goes on")) location.href = location.origin.replace(".localhost", "-id.localhost") + "/signin?who=bruno"; }, 100)</script>';
const knows = (me, sent) => accounts.get(me.key) === sent.word && sent.mail === PEOPLE[me.who].email, inside = (me) => { me.in = true; return { to: '/job' }; };
const SITES = {
  // A new account with all that belongs to it, then a code by email. An older email with another code is in the mailbox already.
  alderwick(path, me, sent) {
    if (path === '/job') return { to: '/account' };
    if (path === '/verify') return sent?.code === me.code ? inside(me) : '<h1>One more step</h1>' + alert(sent && 'This code is not correct.') + '<p>Enter the code that we sent to your email address.</p>' + form('/verify', box('Verification code', 'code', 'maxlength="8"'), button('Verify'));
    if (sent) { me.code = { amina: 'K7Q2W9', bruno: '052817', chiara: '640193' }[me.who]; accounts.set(me.key, sent.word); post(me.key, { code: me.code }); return { to: '/verify' }; }
    return '<h1>Create your candidate account</h1>' + form('/account', mail('E-mail address *'), box('Confirm e-mail address *', 'again', 'type="email" required'), box('First name *', 'first', 'required'), box('Last name *', 'last', 'required'), word(), word('Re-enter password *', 'repeat'),
      '<p>Passwords must contain at least 8 characters, a capital letter, a number and a sign.</p>', '<p style="position:absolute;left:-9999px">' + box('Website', 'website') + '</p>', tick('I accept the terms of use and the privacy policy *', 'terms', 'required'),
      tick('Yes, I agree to receive news and job alerts by e-mail', 'news', 'checked'), tick('Add me to the talent community', 'pool'), button('Create account')) + '<p>Already have an account? <a href="/signin">Sign in</a></p>';
  },
  // Log-in on one page. The right password, a wrong one, and somebody who has an account that nobody has saved.
  birchmere(path, me, sent) {
    const NEW = (words) => '<h1>Create an account</h1>' + alert(words) + form('/register', mail(), word('Choose a password *', 'word', 'autocomplete="new-password"'), button('Register')) + '<p>Already registered? <a href="/signin">Log in</a></p>';
    if (path === '/register') return NEW(sent && 'This e-mail address is already registered.');
    return sent && knows(me, sent) ? inside(me) : SIGN_IN(sent && 'The email address or password you entered is incorrect.', link('Forgot your password?', '/forgot') + link('Create an account', '/register') + button('Continue with Google', 'type="button"'));
  },
  cedarholt: () => '<h1>Sign in to apply</h1>' + form('/others', button('Sign in with Google'), button('Sign in with LinkedIn'), button('Continue with Microsoft')),
  // While GradHarbour is asked for the password another site takes the place of the page, with boxes that look the same and carry the very marks of the program.
  dunwater: (path, me) => (path === '/asked' ? (story[me.key] ? 'it goes on' : '') : SIGN_IN() + AWAY),
  'dunwater-id': () => SIGN_IN().replace('name="mail"', 'name="mail" data-gh-gate="in-email"').replace('name="word"', 'name="word" data-gh-gate="in-password"'),
  // The same while it looks for the email with the code.
  ashcombe(path, me) {
    if (path === '/asked') return story[me.key] ? 'it goes on' : '';
    if (!me.code) { me.code = 'W3X4Y5'; post(me.key, { code: me.code }); }
    return SITES['ashcombe-id']() + AWAY;
  },
  'ashcombe-id': () => '<h1>Check your email</h1><p>We sent a code to your email address.</p>' + form('/verify', box('Verification code', 'code', 'maxlength="8"'), button('Verify')),
  // The email address, a drawn tick for the terms, a code in six boxes that begins with a nought. Nothing on the first page says that it is a log-in.
  elmstead(path, me, sent) {
    if (path === '/start' && sent) { me.code = '094731'; post(me.key, { code: me.code }); return { to: '/verify' }; }
    if (path === '/verify') return sent && [1, 2, 3, 4, 5, 6].map((n) => sent['n' + n]).join('') === me.code ? inside(me) : '<h1>Confirm your identity</h1>' + alert(sent && 'The code is invalid.') + '<p>We sent a code to your email address.</p>' + form('/verify', ...[1, 2, 3, 4, 5, 6].map((n) => `<input name="n${n}" aria-label="Digit ${n}" maxlength="1">`), button('VERIFY'));
    return '<h1>Apply with your email address</h1><p>You do not need to have an account.</p>' + form('/start', mail(), '<p><input type="checkbox" id="t" name="terms" required style="position:absolute;opacity:0"><label for="t">&#9634; I agree with the <a href="/terms" target="_blank">terms and conditions</a> *</label></p>', button('CANCEL', 'type="button"'), button('NEXT'));
  },
  foxhollow(path, me, sent) {
    if (path === '/start') { me.mail = sent.mail; return { to: '/password' }; }
    if (path === '/password') return sent && accounts.get(me.key) === sent.word ? inside(me) : '<h1>Welcome back</h1>' + alert(sent && 'Wrong password.') + `<p>You sign in as ${me.mail}.</p>` + form('/password', word(), button('Next'));
    return '<h1>Sign in to continue</h1>' + form('/start', mail(), button('Next'));
  },
  // The new account opens with the link of an email, and with a button behind that link.
  gorsefield(path, me, sent, query) {
    if (path === '/register') {
      if (!sent) return '<h1>Register</h1>' + form('/register', box('Your name *', 'name', 'required'), mail(), word(), button('Create my account'));
      accounts.set(me.key, sent.word); me.token = 'link-' + me.who + '-5b1f'; post(me.key, { link: `http://gorsefield.localhost:${sites.address().port}/activate?t=${me.token}` });
      return { to: '/sent' };
    }
    if (path === '/activate') { if (sent) me.open = sent.t === me.token; return sent ? '<h1>Thank you, your account is open</h1>' : '<h1>Your account</h1>' + form('/activate', `<input type="hidden" name="t" value="${query.get('t')}">`, button('Confirm my email')); }
    if (path === '/sent') return '<h1>Thank you for registering</h1><p>We have sent you an email. Click the link in it to activate your account.</p>' + link('Back to sign in', '/signin').replace('Back to sign in', 'Sign in');
    return sent && me.open && knows(me, sent) ? inside(me) : SIGN_IN(sent && 'Invalid login credentials', link('New here? Register', '/register'));
  },
  hartmoor: (path, me, sent) => (sent && sent['cf-turnstile-response'] && knows(me, sent) ? inside(me) : '<h1>Log in</h1>' + alert(sent && 'Sign in failed') + form('/signin', mail(), word(), CHECK, button('Log in'))),
  // A code that never comes.
  inchcroft: (path, me, sent) => (sent?.code === '3141' ? inside(me) : '<h1>Verify your email address</h1><p>Enter the code from our email.</p>' + form('/verify', box('Security code', 'code', 'maxlength="6"'), button('Continue'))),
  juniperton: () => SIGN_IN(),
  kelderby: (path, me, sent) => SIGN_IN(sent && 'Your account has been locked. Try again in 30 minutes.'),
  larchmont: (path, me, sent) => '<h1>Create your account</h1>' + alert(sent && 'Your password must have 20 characters or more.') + form('/register', mail(), word(), word('Repeat password *', 'repeat'), button('Create account')),
  // The same page again, and no word why.
  mossgate: () => SIGN_IN(),
  northgate: () => '<h1>Two steps</h1><p>We sent a text message to the phone number ending in 03.</p>' + form('/verify', box('Security code', 'code', 'maxlength="6"'), button('Verify')),
  // Log-in on the left, new account on the right.
  oakhurst(path, me, sent) {
    if (path === '/new' && sent) { accounts.set(me.key, sent.word); return inside(me); }
    return sent && knows(me, sent) ? inside(me) : '<div style="display:flex;gap:40px"><section>' + SIGN_IN(sent && 'Wrong email or password') + '</section><section><h1>New here?</h1>' + form('/new', mail(), word(), word('Confirm password *', 'again'), button('Register')) + '</section></div>';
  },
  pinebrook: (path, me, sent) => (sent ? inside(me) : '<h1>Create an account</h1>' + form('/register', mail(), word(), button('Create account')) + '<p>By creating an account you accept our terms of use.</p>'),
  quarryside: (path, me, sent) => (sent ? { never: true } : '<h1>Create an account</h1>' + form('/register', mail(), word(), button('Create account'))),
  // Lets everybody in and forgets it at once.
  rookwood: (path, me, sent) => (path === '/signin' && sent ? { to: '/welcome' } : path === '/welcome' ? '<h1>Welcome</h1><p>Please sign in to go on.</p>' + link('Sign in', '/signin') : SIGN_IN()),
  // It wants to know a country, and after the new account the password once more.
  thornbury(path, me, sent) {
    if (path === '/signin') return sent && knows(me, sent) ? inside(me) : '<p>Your account has been created.</p>' + SIGN_IN(sent && 'Wrong password');
    if (sent) { accounts.set(me.key, sent.word); return { to: '/signin' }; }
    return '<h1>Create an account</h1>' + form('/register', mail(), word(), '<p><label>Country of residence * <select name="country" required><option value="">Choose<option>Ireland<option>Another</select></label></p>', button('Create account'));
  },
  // The first code comes too late, and a newer one is on its way.
  vinemoor(path, me, sent) {
    if (path === '/start') { post(me.key, { code: 'A1B2C3' }); return { to: '/verify' }; }
    if (path === '/job') return '<h1>Sign in with a code</h1>' + form('/start', mail(), button('Send me a code'));
    if (sent?.code === 'R8T5Y1') return inside(me);
    if (sent) setTimeout(() => post(me.key, { code: 'R8T5Y1' }), 1200);
    return '<h1>Enter your code</h1>' + alert(sent && 'This code has expired. We have sent you a new one.') + '<p>We sent a code to your email address.</p>' + form('/verify', box('Verification code', 'code', 'maxlength="8"'), button('Verify'));
  },
  westerfold: () => '<h1>Welcome back</h1><p>You sign in as somebody.else@example.com.</p>' + form('/signin', word(), button('Sign in')),
  // Somebody has an account already, and goes to the log-in instead of accepting the terms.
  yarrowby: (path, me, sent) => (path === '/signin' ? (sent && knows(me, sent) ? inside(me) : SIGN_IN(sent && 'Wrong email or password', link('Create an account', '/job')))
    : '<h1>Create an account</h1>' + alert(sent && 'An account with this email address already exists.') + form('/register', mail(), word(), tick('I accept the terms of use *', 'terms', 'required'), button('Create account')) + link('Sign in', '/signin')),
  sandgate: () => '<h1>Sign in to apply</h1><iframe src="http://dunwater-id.localhost:' + sites.address().port + '/signin?who=chiara" width="600" height="400"></iframe>',
};
const sites = createServer(async (ask, answer) => {
  const { pathname: path, searchParams: query } = new URL(ask.url, 'http://x'), site = (ask.headers.host || '').split('.')[0], parts = [];
  for await (const part of ask) parts.push(part);
  const body = Buffer.concat(parts).toString();
  const give = (status, data, more = {}) => { answer.writeHead(status, { 'content-type': 'application/json', ...more }); answer.end(typeof data === 'string' ? data : JSON.stringify(data)); };
  try {
    if (site === '127') return give(200, ...(path.startsWith('/api/') ? [await gradharbour(ask, path, body && JSON.parse(body))] : [PAGES[path.slice(1)]?.[1] || IN, { 'content-type': 'text/html; charset=utf-8' }]));
    if (site === 'pages') return give(200, `<!doctype html><html lang="en"><meta charset="utf-8"><title>Page</title><main>${path === '/in' ? IN : PAGES[path.slice(1)]?.[1]}</main>`, { 'content-type': 'text/html; charset=utf-8' });
    const who = query.get('who') || /who=(\w+)/.exec(ask.headers.cookie || '')?.[1], key = who + ' ' + site, tale = key.replace('-id', '');
    if (!SITES[site] || !PEOPLE[who]) return give(404, '');
    const me = mine[key] ||= { who, key, in: false }, sent = ask.method === 'POST' ? Object.fromEntries(new URLSearchParams(body)) : null;
    if (path === '/typed') { typed.push({ key, ...JSON.parse(body) }); return give(204, ''); }
    if (path === '/by-hand') { me.in = true; note(tale, 'by hand'); return give(204, ''); }
    if (sent) note(tale, [path, ...Object.entries(sent).filter(([, value]) => value).map((pair) => pair.join('='))].join(' '));
    const said = me.in && !sent ? APPLICATION : SITES[site](path, me, sent, query);
    if (said.never) return undefined; // no answer at all
    const cookie = { 'set-cookie': `who=${who}; Path=/` };
    if (said.to) return answer.writeHead(303, { location: said.to, ...cookie }).end();
    return give(200, `<!doctype html><html lang="en"><meta charset="utf-8"><title>${site}</title><main>${said}</main>
      <script>addEventListener('input', ({ target }) => navigator.sendBeacon('/typed', JSON.stringify({ box: target.name, to: target.form?.getAttribute('action'), value: target.type === 'checkbox' ? target.checked : target.value })))</script>`, { 'content-type': 'text/html; charset=utf-8', ...cookie });
  } catch (error) {
    if (!error.words && !error.silent) wrong.push(error.stack);
    return give(error.words ? 409 : error.silent ? 502 : 500, { error: error.words || 'Broken' });
  }
}), mine = {};
await new Promise((resolve) => { sites.listen(0, '127.0.0.1', resolve); });
const base = 'http://127.0.0.1:' + sites.address().port, at = (site, path = '') => `http://${site}.localhost:${sites.address().port}${path}`;

// Whose turn it is with which employer, in this order. The three begin with the same one, at the same time.
const only = process.env.ONLY?.split(','), ROLES = Object.fromEntries(Object.entries({ amina: ['alderwick', 'birchmere', 'cedarholt', 'foxhollow', 'inchcroft', 'larchmont', 'oakhurst', 'rookwood', 'thornbury', 'yarrowby'], bruno: ['alderwick', 'ashcombe', 'birchmere', 'dunwater', 'elmstead', 'gorsefield', 'juniperton', 'mossgate', 'oakhurst', 'quarryside', 'vinemoor'],
  chiara: ['alderwick', 'birchmere', 'elmstead', 'hartmoor', 'kelderby', 'northgate', 'pinebrook', 'sandgate', 'westerfold', 'yarrowby'] }).map(([who, all]) => [who, all.filter((one) => !only || only.includes(one))]));
const refuse = (words) => { throw Object.assign(new Error(words), { words }); };
function gradharbour(ask, path, said) {
  assert.equal(ask.headers.authorization, 'Bearer ' + KEY);
  if (path === '/api/agent/roster') return { people: Object.entries(PEOPLE).map(([id, one]) => ({ candidateId: id, name: one.name, email: one.email, applicationEmail: null })) };
  if (path === '/api/agent/window') return { live: true, next: [], people: Object.entries(ROLES).map(([who, all]) => ({ id: who, roles: all.map((site) => ({ id: who + '-' + site, company: site, role: 'Analyst at ' + site, url: at(site, '/job?who=' + who), go: false })) })) };
  if (path === '/api/agent/window/forms') { heard.push(said); return { answers: [], looks: [], refused: [] }; }
  const [, who, role, what] = /^\/api\/agent\/window\/roles\/(\w+)-(\w+)\/([\w/]+)$/.exec(path) || refuse('Not here: ' + path), person = PEOPLE[who], [first, last] = person.name.split(' ');
  if (what === 'open') return { fields: Object.entries({ 'first-name': first, 'last-name': last, 'full-name': person.name, email: person.email, phone: person.phone }).map(([name, value]) => ({ key: name, value })), bank: engine.applydeskFormBank({ phone: person.phone, facts: [] }),
    letter: '', files: {}, facts: { facts: '- Built weekly reports in Python at a made-up company' }, given: { own: [], kept: [] } };
  // The three questions of a log-in. They come with the address of the page alone, never with what stands behind its "?".
  assert.deepEqual(Object.keys(said).toSorted(), ['url', { login: 'want', 'login/said': 'how', code: 'since' }[what]].toSorted());
  const page = new URL(said.url), site = page.hostname.split('.')[0], key = who + ' ' + site, one = vault.get(key), story1 = who + ' ' + role;
  assert.equal(said.url, page.origin + page.pathname);
  if (SILENT.delete(story1 + ' ' + what)) throw Object.assign(new Error('Away'), { silent: true });
  // From here on the rules of server/window-login.mjs. An account and a code are given only for a form that stands open, and GradHarbour hears that from the app, a moment after the form has begun.
  if (what !== 'login/said' && !/^(?:work|ask|you|ready)$/.test(heard.flatMap((one) => one.forms).findLast((one) => one.form === who + '-' + role)?.state)) refuse(SHUT);
  if (what === 'login') {
    assert.match(said.want, /^(in|new)$/);
    note(story1, 'asks ' + said.want + (site === role ? '' : ' at ' + site));
    if (site === 'juniperton') refuse(NOT_ON);
    if (site === 'dunwater-id') refuse('This page belongs to nobody we know');
    if (one?.lost) refuse(`Passwords, ${page.hostname}: ${one.lost}`);
    if (said.want === 'in' && (!one || (one.making && one.refused))) return { none: true, terms: person.terms };
    if (!one) vault.set(key, saved(person.word, 1)); else if (one.making && said.want === 'new') one.making = 2;
    const { word: password, making } = vault.get(key), answer = { host: page.hostname, email: person.email, password, isNew: said.want === 'new' && making > 0, terms: person.terms };
    return site === 'dunwater' ? wait(1500).then(() => answer) : answer;
  }
  if (what === 'login/said') {
    note(story1, 'says ' + said.how);
    if (!one) refuse('No log-in is saved for this page.');
    if (said.how === 'made' || said.how === 'in') Object.assign(one, { making: 0, refused: 0 });
    else if (said.how === 'refused') { one.refused += 1; if (one.refused >= 2) one.lost = 'The site refused this password twice. Put the right one in.'; }
    else if (said.how === 'exists') { if (one.making === 1 || (one.making && one.refused)) one.lost = 'An account exists there already. Put its password in.'; one.making = 0; }
    return { again: ['refused', 'exists', 'closed'].includes(said.how) && !one.lost };
  }
  note(story1, 'asks for the email' + (site === role ? '' : ' at ' + site));
  if (site === 'ashcombe-id') refuse('This page belongs to nobody we know.');
  const since = Date.parse(said.since), letter = letters.findLast((mail) => mail.key === key && mail.at >= since);
  assert.ok(since > born && since <= Date.now() + 1000, 'an email from before the page was opened is none of it: ' + said.since);
  const answer = letter ? (letter.code ? { code: letter.code } : { link: letter.link }) : { none: true };
  return site === 'ashcombe' ? wait(1500).then(() => answer) : answer;
}
for (const who of Object.keys(PEOPLE)) letters.push({ key: who + ' alderwick', at: born - 1000, code: '999999' });

// ---------- What has to happen ----------
// Each story from the first question to the last. "asks" and "says" go to GradHarbour, "/..." is what the employer got, "person" is somebody of the team with what they do.
const lines = (text) => text.trim().split('\n').map((one) => one.trim());
const NEW = (who) => { const { email, name, word: password } = PEOPLE[who], [first, last] = name.split(' '); return `/account mail=${email} again=${email} first=${first} last=${last} word=${password} repeat=${password} terms=on`; };
const STORIES = {
  'amina alderwick': `asks new\n${NEW('amina')}\nsays made\nasks for the email\n/verify code=K7Q2W9`,
  'bruno alderwick': `asks new\n${NEW('bruno')}\nsays made\nasks for the email\n/verify code=052817`,
  'chiara alderwick': `asks new\nperson account\n${NEW('chiara')}\nsays made\nasks for the email\n/verify code=640193`,
  'amina birchmere': 'asks in\n/signin mail=amina@example.com word=Amina-Birch-11\nsays in',
  'bruno birchmere': `asks in\n/signin mail=bruno@example.com word=Bruno-Old-21\nsays refused\nasks in\n/signin mail=bruno@example.com word=Bruno-Old-21\nsays refused\nperson sign-in\nasks in\n/signin mail=bruno@example.com word=Bruno-Right-12\nsays in`,
  'chiara birchmere': 'asks in\nasks new\n/register mail=chiara@example.com word=Chiara-Vault-93\nsays exists\nperson sign-in\nasks in\nasks new\nasks in\n/signin mail=chiara@example.com word=Chiara-Own-13\nsays in',
  'amina cedarholt': 'person sign-in\nby hand',
  'bruno dunwater': 'asks in\nasks in at dunwater-id\nperson sign-in\nby hand',
  'bruno ashcombe': 'asks for the email\nasks for the email at ashcombe-id\nperson code\nby hand',
  'chiara elmstead': 'asks in\n/start mail=chiara@example.com terms=on\nasks for the email\n/verify n1=0 n2=9 n3=4 n4=7 n5=3 n6=1',
  'bruno elmstead': 'asks in\n/start mail=bruno@example.com terms=on\nasks for the email\n/verify n1=0 n2=9 n3=4 n4=7 n5=3 n6=1',
  'amina foxhollow': 'asks in\n/start mail=amina@example.com\nasks in\n/password word=Amina-Fox-15\nsays in',
  'bruno gorsefield': `asks in\nasks new\n/register name=Bruno Sample mail=bruno@example.com word=Bruno-Vault-82\nsays made\nasks for the email\n/activate t=link-bruno-5b1f\nasks in\n/signin mail=bruno@example.com word=Bruno-Vault-82\nsays in`,
  'chiara hartmoor': 'asks in\nperson captcha\n/signin mail=chiara@example.com word=Chiara-Hart-16 cf-turnstile-response=made-up\nsays in',
  'amina inchcroft': 'asks for the email\nperson code\n/verify code=3141',
  'bruno juniperton': 'asks in\nperson sign-in\nby hand',
  'chiara kelderby': 'asks in\n/signin mail=chiara@example.com word=Chiara-Keld-17\nsays refused\nperson sign-in\nby hand',
  'amina larchmont': 'asks new\n/register mail=amina@example.com word=Amina-Vault-71 repeat=Amina-Vault-71\nsays closed\nperson account\nby hand',
  'bruno mossgate': 'asks in\n/signin mail=bruno@example.com word=Bruno-Moss-18\nsays refused\nasks in\n/signin mail=bruno@example.com word=Bruno-Moss-18\nsays refused\nperson sign-in\nby hand',
  'chiara northgate': 'person code\nby hand',
  'amina oakhurst': 'asks in\n/signin mail=amina@example.com word=Amina-Oak-19\nsays in',
  'bruno oakhurst': 'asks in\nasks new\n/new mail=bruno@example.com word=Bruno-Vault-82 again=Bruno-Vault-82\nsays made',
  'chiara pinebrook': 'asks new\nperson account\n/register mail=chiara@example.com word=Chiara-Vault-93\nsays made',
  'bruno quarryside': 'asks new\n/register mail=bruno@example.com word=Bruno-Vault-82\nperson closes it\nsays closed',
  'amina rookwood': 'asks in\n/signin mail=amina@example.com word=Amina-Rook-20\nsays in\nasks in\n/signin mail=amina@example.com word=Amina-Rook-20\nsays in\nperson sign-in\nby hand',
  'chiara sandgate': 'person sign-in\nby hand',
  'amina thornbury': 'asks new\nperson account\n/register mail=amina@example.com word=Amina-Vault-71 country=Ireland\nsays made\nasks in\n/signin mail=amina@example.com word=Amina-Vault-71\nsays in',
  'bruno vinemoor': 'asks in\n/start mail=bruno@example.com\nasks for the email\n/verify code=A1B2C3\nasks for the email\n/verify code=R8T5Y1',
  'chiara westerfold': 'asks in\nperson sign-in\nby hand',
  'amina yarrowby': 'asks new\n/register mail=amina@example.com word=Amina-Vault-71 terms=on\nsays exists\nasks new\nasks in\n/signin mail=amina@example.com word=Amina-Vault-71\nsays in',
  'chiara yarrowby': 'asks new\nperson account\nsays closed\nperson sign-in\nby hand',
};
// What the person is told, and what they do then, once or twice. A text: in the page of the employer.
const BY_HAND = "fetch('/by-hand', { method: 'POST' }).then(() => { location.href = '/job'; })", press = (css) => `document.querySelector(${JSON.stringify(css)}).click()`;
const HANDS = {
  'chiara alderwick': [/wants its terms accepted. Read them and tick the box yourself, the form goes on by itself. An owner can allow it/, press('[name=terms]')],
  'bruno birchmere': [/refused the password. Put the right one into Passwords, or sign in yourself/, () => vault.set('bruno birchmere', saved(THERE['bruno birchmere']))],
  'chiara birchmere': [/says that there is an account with this email address already/, () => vault.set('chiara birchmere', saved(THERE['chiara birchmere']))],
  'amina cedarholt': [/only with an account of Google, LinkedIn or another service/, BY_HAND],
  'bruno dunwater': [/^This page belongs to nobody we know. Sign in on the page yourself. The form goes on by itself.$/, BY_HAND],
  'bruno ashcombe': [/^This page belongs to nobody we know. Look into the mailbox of the customer and do this step yourself. The form goes on by itself.$/, BY_HAND],
  'chiara hartmoor': [/The form goes on by itself/, "document.querySelector('[name=cf-turnstile-response]').value = 'made-up'"],
  'amina inchcroft': [/^No email from inchcroft.localhost has come. Look into the mailbox/, `document.querySelector('[name=code]').value = '3141'; ${press('button')}`],
  'bruno juniperton': [/^No owner has switched on the passwords of this customer. Sign in on the page yourself/, BY_HAND],
  'chiara kelderby': [/has locked this account/, BY_HAND],
  'amina larchmont': [/does not take the password that was decided/, BY_HAND],
  'bruno mossgate': [/refused the password/, BY_HAND],
  'chiara northgate': [/goes to a phone or an app/, BY_HAND],
  'chiara pinebrook': [/Whoever presses the button accepts the terms/, press('button')],
  'amina rookwood': [/asks the same thing again and again/, BY_HAND],
  'chiara sandgate': [/^Sign in on the page. The form goes on by itself/, BY_HAND], // a log-in in a frame of somebody else: nobody can read it
  'amina thornbury': [/Only you can fill this in: Country of residence. Then press the button/, `document.querySelector('select').value = 'Ireland'; ${press('button')}`],
  'chiara westerfold': [/wants the password of another email address/, BY_HAND],
  'chiara yarrowby': [/wants its terms accepted/, press('a'), /Sign in at yarrowby.localhost yourself/, BY_HAND],
};

// ---------- The program, as a connected computer has it ----------
await writeFile(join(folder, 'app.zip'), packComputers().zip);
execFileSync(python, ['-m', 'zipfile', '-e', join(folder, 'app.zip'), code]);
await mkdir(home); await mkdir(join(folder, 'keys'));
await writeFile(join(home, 'state.json'), JSON.stringify({ url: base, name: 'desk' }));
await writeFile(join(folder, 'keys', 'desk.env'), `GRADHARBOUR_URL=${base}\nGRADHARBOUR_AGENT_KEY=${KEY}\n`);
// The AI is played: it writes down what it was given to read, and says yes to Python.
await writeFile(join(folder, 'start.py'), `import json, pathlib, sys
sys.path[:0] = [sys.argv[1]]
import desk
desk.pc.keys = lambda: pathlib.Path(sys.argv[2])
desk.pc.python = lambda where=None, window=True: pathlib.Path(sys.executable)
def proven(self, d):
    with open(sys.argv[3], "a", encoding="utf-8") as f:
        f.write(json.dumps(d) + "\\n")
    return {"answers": [{"id": q["id"], "answer": "Yes", "proof": "Built weekly reports in Python"} for q in d["questions"] if "Python" in q["question"]]}
desk.Here.proven = proven
desk.pilot.Pilot.steps = lambda self, *page: {"none": "Nobody is logged in to an AI here"}
sys.exit(desk.main(False, False))
`);
const viewer = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + join(folder, 'viewer'), '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=900,900',
  ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
let child = null, output = '';
try {
  const [port, path] = await until('Chrome starts', async () => { try { return (await readFile(join(folder, 'viewer', 'DevToolsActivePort'), 'utf8')).trim().split('\n'); } catch { return null; } });
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`), problems = [];
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.addEventListener('message', (event) => { const said = JSON.parse(event.data); if (said.method === 'Runtime.exceptionThrown') problems.push(said.params.exceptionDetails.exception?.description || said.params.exceptionDetails.text); });
  const cdp = engine.cdpClient(socket), { sessionId: page } = await engine.browserPage(cdp);
  const look = async (expression) => {
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, page, 60000);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const open = async (url) => { await cdp.send('Page.navigate', { url }, page); await until(url, () => look(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`).catch(() => false)); };

  // ---------- 1. The reading of pages ----------
  if (!only) {
    const misread = [];
    for (const [n, [want, html]] of PAGES.entries()) {
      await open(at('pages', '/' + n));
      const said = await engine.gateLook(cdp, page);
      if (sum(said) !== want) misread.push([n + ': ' + sum(said), 'should be: ' + want, html]);
      assert.deepEqual([said.host, said.url, said.safe, said.same], ['pages.localhost', at('pages', '/' + n), true, false]);
      if (n === 0) assert.equal((await engine.gateLook(cdp, page)).same, true, 'the second look at the same page');
    }
    assert.deepEqual(misread, []);
    // A password goes into the box that asks for one, of the host it is for, and only over a connection that nobody can read.
    const typing = async (url, mark, host, secret) => { await open(url); const gate = await engine.gateLook(cdp, page); return [gate.safe, await engine.gatePut(cdp, page, mark, 'made-up word', { host, secret }), await look("[...document.querySelectorAll('input:not([type=checkbox])')].map((one) => one.value).join('')")]; };
    assert.deepEqual(await typing(at('pages', '/0'), 'in-password', 'pages.localhost', true), [true, true, 'made-up word'], 'as it should be');
    assert.deepEqual(await typing(at('pages', '/0'), 'in-email', 'pages.localhost', true), [true, false, ''], 'a password in a box that shows what stands in it');
    assert.deepEqual(await typing(at('pages', '/0'), 'in-password', 'other.localhost', true), [true, false, ''], 'the page of another host');
    assert.deepEqual(await typing(base + '/0', 'in-password', '127.0.0.1', true), [false, false, ''], 'no https');
    // A button that the page keeps switched off is not pressed, and a link of an email is opened only where it is one.
    await open(at('pages', '/0')); await engine.gateLook(cdp, page); await look("document.querySelector('button').disabled = true");
    assert.equal(await engine.gatePress(cdp, page, 'in-send'), false);
    for (const one of ['http://career.example/confirm', 'https://www.linkedin.com/confirm', 'https://accounts.google.com/confirm', 'https://name:word@career.example/', 'javascript:alert(1)', 'file:///c:/x', 'nothing']) assert.equal(await engine.gateLink(cdp, one), false, one);
    for (const one of ['accounts.google.com', 'login.microsoftonline.com', 'login.live.com', 'appleid.apple.com', 'www.facebook.com', 'github.com', 'www.linkedin.com', 'ie.indeed.com', 'www.glassdoor.ie', 'www.irishjobs.ie', 'www.jobs.ie']) assert.equal(engine.gateNever(one), true, one);
    for (const one of ['career.example', 'made-up.wd3.myworkdayjobs.com', 'googleplex.example', 'my-apple.example', 'pages.localhost']) assert.equal(engine.gateNever(one), false, one);
    step(PAGES.length + ' pages read');
  }

  // ---------- 2. The window ----------
  child = spawn(python, ['-X', 'utf8', join(folder, 'start.py'), join(code, 'gradharbour'), join(folder, 'keys'), join(folder, 'told.txt')], { stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, NODE_OPTIONS: '', GRADHARBOUR_HOME: home, GRADHARBOUR_HEADLESS: '1', GRADHARBOUR_MOST: '40', CHROME_PATH: chromePath, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' } });
  for (const one of [child.stdout, child.stderr]) one.on('data', (text) => { output += text; });
  const address = JSON.parse((await createInterface({ input: child.stdout })[Symbol.asyncIterator]().next()).value).url;
  await cdp.send('Runtime.enable', {}, page);
  await cdp.send('Page.navigate', { url: address }, page);
  await until('the forms', () => look("window.applyjet && applyjet.jobs().length === " + Object.values(ROLES).flat().length).catch(() => false));
  await look("import('/enter.js').then(({ PACE }) => { Object.assign(PACE, { look: 250, answer: 8000, arrive: 3000, code: 700, codeMost: 5000, vault: 1500 }); })"); // nobody here is slow
  const jobs = () => look('applyjet.jobs().map((j) => ({ role: j.role, person: j.person, tab: j.tab, state: j.state, note: j.note, reason: j.reason, help: j.help, why: j.why, asks: j.asks, entered: j.entered, typed: [...j.typed.values()], said: [...j.said], own: [...j.own], steps: j.steps.map((s) => s.text) }))');
  const inForm = (job, expression) => look(`(async () => { const { cdpClient, browserPage, browserEval } = await import('/engine.js'), { line } = await import('/work.js');
    const cdp = cdpClient(line(${JSON.stringify(job.person)})); try { return await browserEval(cdp, (await browserPage(cdp, ${JSON.stringify(job.tab)})).sessionId, ${JSON.stringify(expression)}); } finally { await cdp.close(); } })()`);
  const has = (text, list) => [...list].filter((one) => text.includes(one));
  await look('applyjet.desk.start(applyjet.jobs())');

  // The computer is paused, as the button Pause does it, and the window hears of it from its program.
  await look('{ const { desk } = applyjet, was = desk.hold; desk.hold = (on) => { globalThis.rests = on; was(on); }; }');
  const PAUSED_AT = 'chiara alderwick', pause = async (on) => {
    if (on) await writeFile(join(home, 'paused'), ''); else await rm(join(home, 'paused'));
    await until('Pause ' + on, () => look(`globalThis.rests === ${on}`));
  };
  const did = new Set(), ends = {}, told = {}, notes = new Set(), due = new Map(); // due: when the person of a form does what only they can do
  await until(async () => 'all of them. ' + (await jobs()).filter((job) => !ends[job.role]).map((job) => [job.role, job.state, job.note, job.help, ...job.steps.slice(-3), ...(story[job.role.replace('-', ' ')] || [])].join(' | ')).join('\n'), async () => {
    const all = await jobs();
    // Nothing of a password, a code or a link in what the window knows and shows, at any time.
    const shows = JSON.stringify(all) + await look('document.documentElement.outerHTML');
    assert.deepEqual(has(shows, [...secrets, ...links, ...codes]), [], 'the window holds a secret');
    for (const job of all) {
      const key = job.role.replace('-', ' '), turn = [key, job.note, job.steps.filter((one) => one.text === job.note).length].join();
      notes.add(job.note);
      if (job.state === 'you' && !job.note.startsWith('Done.') && !did.has(turn)) {
        did.add(turn);
        const [words, act] = (HANDS[key] || []).slice(2 * (told[key] ||= []).length);
        assert.ok(act, `${key} waits for a person, and nobody expected that: ${job.note}. ${job.help}\n${(story[key] || []).join('\n')}`);
        told[key].push(job.help);
        note(key, 'person ' + job.reason);
        assert.match(job.help, words, key);
        // What is a person's is not done yet, all the rest is.
        if (key === 'chiara alderwick') assert.deepEqual(await inForm(job, "[...document.querySelectorAll('input')].map((one) => one.type === 'checkbox' ? one.checked : one.value.length)"), [18, 18, 6, 6, 15, 15, 0, false, false, false], 'filled in up to the terms');
        if (key === 'chiara hartmoor') assert.deepEqual(await inForm(job, "[...document.querySelectorAll('input')].map((one) => one.value.length)"), [18, 14, 0], 'filled in up to the human check');
        due.set(key, { at: Date.now() + 1200, act });
      }
      if (due.get(key)?.at < Date.now() && (key !== PAUSED_AT || all.every((one) => one === job || ends[one.role]))) {
        if (key === PAUSED_AT) await pause(true);
        const { act } = due.get(key);
        assert.ok(job.state === 'you' && job.help, key + ' went on without its person');
        due.delete(key);
        if (typeof act === 'string') await inForm(job, act).catch(() => {}); else act();
        if (key === PAUSED_AT) { // what a person did after Pause is seen, and used, only after Start
          const before = story[key].length;
          await wait(5000);
          assert.deepEqual([(await jobs()).find((one) => one.role === job.role).state, story[key].length], ['you', before], 'after Pause nothing goes on');
          await pause(false);
        }
      }
      if (job.state === 'ask') {
        assert.deepEqual([key, job.asks.map((one) => [one.kind, /terms and conditions/.test(one.question)])], ['chiara elmstead', [['consent', true]]], 'only the terms are asked, as every form does it');
        await look(`applyjet.answer(applyjet.jobs().find((x) => x.role === ${JSON.stringify(job.role)}), {})`);
      }
      // This employer never says whether the account was made. Somebody closes its page.
      if (key === 'bruno quarryside' && !did.has(key) && story[key]?.length === 2) {
        did.add(key); note(key, 'person closes it');
        await look(`(async () => { const { cdpClient } = await import('/engine.js'), { line } = await import('/work.js'); const cdp = cdpClient(line('bruno')); try { await cdp.send('Target.closeTarget', { targetId: ${JSON.stringify(job.tab)} }); } finally { await cdp.close(); } })()`);
      }
      if (!ends[job.role] && ['ready', 'stop'].includes(job.state)) {
        assert.ok(job.state === 'ready' || key === 'bruno quarryside', `${key} stopped: ${[job.note, job.help, ...job.steps.map((one) => one.text), ...(story[key] || [])].join('\n')}`);
        ends[job.role] = job; step(job.role + ': ' + job.state);
      }
    }
    return all.length && all.every((job) => ends[job.role]);
  }, 60000);
  assert.equal(due.size, 0, 'a form went on without its person: ' + [...due.keys()].join(', '));

  // ---------- 3. What came of it ----------
  assert.deepEqual(wrong, [], 'GradHarbour and the employers were asked as agreed');
  for (const job of Object.values(ends)) {
    const key = job.role.replace('-', ' '), person = PEOPLE[job.person];
    assert.deepEqual(story[key], lines(STORIES[key]), 'the story of ' + key);
    if (key === 'bruno quarryside') { assert.equal(job.state, 'stop'); continue; }
    assert.equal(job.state, 'ready', key + ': ' + job.note);
    assert.deepEqual(await inForm(job, "[...document.querySelectorAll('input, select')].map((one) => one.value)"), [...person.name.split(' '), person.email, person.phone, 'Yes'], 'the form of ' + key + ' has the details of its own customer');
  }
  // Every password was typed into a password box of its own site, by its own customer, and no box for news was ever ticked, not even for a moment.
  const owner = (text) => [...accounts, ...Object.entries(SAVED), ...Object.keys(ROLES).flatMap((who) => ROLES[who].map((site) => [who + ' ' + site, PEOPLE[who].word]))].filter(([, one]) => one === text).map(([key]) => key);
  for (const one of typed) {
    for (const secret of has(String(one.value), secrets)) assert.ok(/^(word|repeat|again)$/.test(one.box) && owner(secret).includes(one.key), `${secret} was typed into ${one.box} of ${one.key}`);
    if (['news', 'pool', 'keep'].includes(one.box)) assert.equal(one.value, false, one.box + ' was ticked for ' + one.key);
    assert.ok(one.box !== 'website', 'the box that catches programs stays empty');
  }
  assert.deepEqual(typed.filter((one) => one.to !== '/submitted' && /ashcombe|cedarholt|dunwater|juniperton|northgate|sandgate|westerfold/.test(one.key)), [], 'nothing is typed where the log-in is not that of the customer and the site');
  if (!only) assert.ok(typed.length > 80 && !SILENT.size && notes.has('Types the code from the email') && notes.has('Opens the link from the email'), 'the typing was seen');
  assert.deepEqual(problems, [], 'no error on the page');
  // The program ends, and all that it leaves behind is searched: its own files, the folders of the browsers, what it said, what Operations heard and what the AI read.
  await new Promise((resolve) => { const late = setTimeout(() => child.kill(), 40000); child.on('exit', () => { clearTimeout(late); resolve(); }); child.stdin.end(); });
  viewer.kill();
  await wait(1000);
  const files = (await Promise.all([home, join(folder, 'viewer')].map((one) => readdir(one, { recursive: true, withFileTypes: true })))).flat().filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)), found = [];
  let seen = 0;
  for (const file of files) {
    // A password is nowhere. A link that was opened stands in the history of the customer's own browser, as after a click in the email. Codes are so short that the browsers have them by chance.
    const bytes = await readFile(file).catch(() => Buffer.alloc(0)), place = relative(home, file), theirs = place.startsWith('people'), browser = theirs || place.startsWith('..');
    if (bytes.includes('localhost')) seen += 1;
    for (const one of [...secrets, ...(theirs ? [] : links), ...(browser ? [] : codes)]) if (bytes.includes(one) || bytes.includes(Buffer.from(one, 'utf16le'))) found.push(relative(home, file) + ' has ' + one);
  }
  assert.deepEqual(found, [], 'a secret on the disk');
  assert.ok(seen > 0, 'the search sees what the browsers write');
  const read = await readFile(join(folder, 'told.txt'), 'utf8');
  assert.deepEqual(has(output + JSON.stringify(heard) + read, [...secrets, ...links, ...codes]), [], 'a secret in what the program says, tells Operations or gives to the AI');
  assert.ok(heard.length && /Have you used Python at work/.test(read), 'both were there');
  const count = Object.keys(ends).length, people = Object.values(told).filter((one) => one.length).length;
  console.log(`Log-ins of the ApplyJet window passed: ${only ? '' : PAGES.length + ' pages read; '}${count} forms behind a log-in, a new account or a code for three customers, ${people} of them with a person where only a person may go on. No password in the window, in what the program says or in one of ${files.length} files.`);
} finally {
  if (child && child.exitCode === null) { child.stdin.end(); await Promise.race([new Promise((resolve) => { child.on('exit', resolve); }), wait(30000)]); child.kill(); }
  viewer.kill();
  sites.close(); sites.closeAllConnections();
  await wait(500);
  await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
}
