// The work of the ApplyJet app on a computer (desk.py): it brings the orders of the form filler to the Chrome of the right customer and takes each form from the
// first page to the last. engine.js is the website's own form filler, so a form is filled in here exactly as in the cloud browser.
//
// Every form has a window of its own, out of sight until somebody wants it. For one customer one form is filled in at a time, several customers go side by side. While a form
// waits for a person the next one begins, as many as this computer has memory for, and whoever has the fewest open comes first: one customer's trouble never stops the others.
// Log-ins, new accounts and codes on career pages are in enter.js, and only where an owner switched them on for the customer. A page that the filler does not know is in pilot.js.
// What the program never does: solve a CAPTCHA, give consent without a person, work on LinkedIn, Indeed or Glassdoor. It presses Submit only for a customer whom an owner switched that on for, and once.
import { enter } from '/enter.js';
import { pilot } from '/pilot.js';
import { BROWSER_PRINT, applydeskBrowserProvider, applydeskCloudCheck, applydeskFormBank, applydeskIsBoard, applydeskSubmitConfirmed, browserEval, browserPage, cdpClient, formForAi, formStranger } from '/engine.js';

// ---------- The program behind the window ----------
export async function ask(path, data) {
  const answer = await fetch('/' + path, data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const said = await answer.json().catch(() => ({ error: 'The program behind this window has ended. Open ApplyJet again.' }));
  if (!answer.ok) throw Object.assign(new Error(said.error || 'That did not work. Try again.'), { status: answer.status, code: said.code });
  return said;
}

// ---------- One line to one Chrome ----------
// Looks like the WebSocket that the form filler knows. Many of them share the one pipe of a customer's Chrome, so each order gets a number of its own.
const asked = new Map();
let number = Math.floor(Math.random() * 1e6) * 1000;
export function line(person, send = (message) => ask('cdp', { person, messages: [message] })) {
  const ears = new EventTarget(), pages = new Set();
  let open = true;
  const hear = (message) => ears.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }));
  // Nobody sees the window of a form while it is filled in, and the keyboard is somewhere else. The page is not to notice: many boxes check what was typed only when they lose it.
  const awake = (sessionId) => send({ id: number += 1, method: 'Emulation.setFocusEmulationEnabled', params: { enabled: true }, sessionId }).catch(() => {});
  const self = {
    addEventListener: (...words) => ears.addEventListener(...words),
    send(text) {
      if (!open) throw new Error('The browser connection closed.');
      const message = JSON.parse(text);
      // The form filler closes its cloud browser when a page does not open. This one is the customer's: it stays.
      if (message.method === 'Browser.close') return void setTimeout(() => hear({ id: message.id, result: {} }));
      const id = number += 1;
      asked.set(id, (said) => {
        if (message.method === 'Target.attachToTarget' && said.result) { if (open) { pages.add(said.result.sessionId); awake(said.result.sessionId); } else leave(said.result.sessionId); }
        if (open) hear({ ...said, id: message.id });
      });
      send({ ...message, id }).catch((error) => { asked.delete(id); hear({ id: message.id, error: { message: error.message } }); });
    },
    close() {
      if (!open) return;
      open = false;
      pages.forEach(leave);
      ears.dispatchEvent(new Event('close'));
    },
  };
  const leave = (sessionId) => { send({ id: number += 1, method: 'Target.detachFromTarget', params: { sessionId } }).catch(() => {}); };
  return self;
}
export function heard(text) {
  let message;
  try { message = JSON.parse(text); } catch { return; }
  const one = message.id !== undefined && asked.get(message.id);
  if (one) { asked.delete(message.id); one(message); }
}

// ---------- The forms ----------
export const WAITS = new Set(['ask', 'you', 'ready', 'paused', 'stop']);
const GOES_ON = 'The form goes on by itself.';
const YOU = {
  captcha: ['The page asks whether you are human', 'Do that on the page. ' + GOES_ON],
  code: ['The page asks for a code from an email', 'Type the code into the page. ' + GOES_ON],
  account: ['This employer wants an account', 'Make it on the page, or sign in. ' + GOES_ON],
  'sign-in': ['The page asks you to sign in', 'Sign in on the page. ' + GOES_ON + ' Next time this customer is still signed in.'],
  board: ['This is a job site', 'A person applies there, in the customer’s own browser.'],
};
// The words for what every form asks. A question of an employer is shown as the employer wrote it.
const FIELDS = { 'first-name': 'First name', 'last-name': 'Last name', 'full-name': 'Name', email: 'Email', phone: 'Phone', linkedin: 'LinkedIn', portfolio: 'Website', city: 'City', 'current-employer': 'Employer now', 'current-title': 'Job title now',
  'notice-period': 'Notice period', 'expected-pay': 'Expected pay', cv: 'CV', 'cover-letter': 'Cover letter' };
// The email addresses that stand in the boxes of a page.
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const MOST_OPEN = 5; // so many forms of one customer are begun by themselves and wait. The next one begins when one of them is sent
const STOPPED = 'stopped by a person', TURN = 'Waits for its turn', HELD = 'Paused. It goes on after Start', FILE_MOST = 2.8e6; // a file goes to the browser as text, a third longer, and desk.py takes 4 MB in one piece
const SENT_MS = 20000, IDLE_MS = 60000, ASK_MS = 15000, OLD_MS = 90000; // when the page of a form that was sent goes, the browser of a customer without a form, and a page that nobody looks at while others wait: of a question first, its answers are kept and the form is filled in again in seconds

// slots: forms filled in at the same time. most: forms open at the same time. aside: where a window stands out of sight, or null. sent: a form has just gone.
export function office({ changed, slots = () => 3, most = () => 4, aside = () => null, sent = () => {} }) {
  const jobs = new Map(), kept = new Map(), hands = new Map(), idle = new Map(), back = new Set(); // hands: customer -> the form that is filled in just now. idle: customer -> since when their browser has nothing to do. back: forms whose person is done and that want to go on
  let shown = null, holds = false; // shown: the form whose window stands beside the app. holds: this computer is paused
  const all = () => [...jobs.values()], mine = (person) => all().filter((job) => job.person === person);
  const keptOf = (person) => { if (!kept.has(person)) kept.set(person, new Map()); return kept.get(person); };
  const set = (job, state, note = '', more = {}) => { if (job.state !== state) job.since = Date.now(); Object.assign(job, { state, note, asks: [], help: '', reason: null, ...more }); changed(); };
  const did = (job, text) => { job.steps.push({ at: new Date(), text }); changed(); };
  const forgetPage = (job) => { job.tab = null; job.session = null; };

  // The CV or the letter of a role, as bytes.
  async function paperOf(job, kind) {
    const answer = await fetch('/file?' + new URLSearchParams({ person: job.person, role: job.role, kind })), name = kind === 'cv' ? 'The CV' : 'The cover letter';
    // An error in words is no file: the employer would get it as the CV.
    if (!answer.ok) throw new Error(name + ' did not arrive. ' + ((await answer.json().catch(() => null))?.error || 'Is this computer online?'));
    const bytes = new Uint8Array(await answer.arrayBuffer());
    if (!bytes.length || bytes.length > FILE_MOST) throw new Error(name + (bytes.length ? ' is too large for a form: ' + (bytes.length / 1e6).toFixed(1) + ' MB.' : ' is empty.') + ' Make a new one in Operations.');
    return bytes;
  }
  function browser(job) {
    const connect = async () => { const one = line(job.person); job.lines.add(one); one.addEventListener('close', () => job.lines.delete(one)); return one; };
    return applydeskBrowserProvider({
      // A window for each form.
      async acquire() {
        const cdp = cdpClient(await connect());
        try {
          const box = aside() || [440 + (jobs.size % 6) * 28, (jobs.size % 6) * 28, 1100, 860];
          job.tab = (await cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true, background: true, left: box[0], top: box[1], width: box[2], height: box[3] })).targetId;
          await ask('place', { person: job.person, how: 'quiet' });
          return 'chrome|' + job.tab;
        } finally { await cdp.close(); }
      },
      connect,
    }, ({ kind }) => paperOf(job, kind), FILE_MOST);
  }
  // One order to the window of a form, outside of the form filler.
  async function inTab(job, work) {
    if (!job.tab) throw new Error('The page of this form is closed.');
    const cdp = cdpClient(line(job.person));
    try { return await work(cdp, job.tab); } finally { await cdp.close(); }
  }
  const inPage = (job, script, ms = 5000) => inTab(job, async (cdp, tab) => browserEval(cdp, (await browserPage(cdp, tab)).sessionId, script, ms));
  const there = (job) => (job.tab ? inTab(job, async (cdp, tab) => (await cdp.send('Target.getTargets')).targetInfos.some((one) => one.targetId === tab)).catch(() => false) : Promise.resolve(false));
  const stand = (job, box) => inTab(job, async (cdp, tab) => {
    const { windowId } = await cdp.send('Browser.getWindowForTarget', { targetId: tab });
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
    if (box) await cdp.send('Browser.setWindowBounds', { windowId, bounds: { left: box[0], top: box[1], width: box[2], height: box[3] } });
  });
  // One after the other: who opens a form and leaves it at once gets both, in this order.
  let moves = Promise.resolve();
  const inTurn = (work) => { const done = moves.then(work); moves = done.catch(() => {}); return done; };
  async function away(job) {
    if (shown === job) shown = null;
    const box = aside();
    if (!box || !job.tab) return;
    await stand(job, box).catch(() => {});
    await ask('place', { person: job.person, how: 'quiet' }).catch(() => {});
  }
  async function shut(job) {
    const tab = job.tab;
    if (shown === job) shown = null;
    if (tab) await inTab(job, (cdp) => cdp.send('Target.closeTarget', { targetId: tab })).catch(() => {});
    forgetPage(job);
  }

  // For the made-up customers. Of a real role GradHarbour sends the same, ready to fill in.
  function fieldsOf({ profile, name, email }) {
    const bank = applydeskFormBank(profile), words = name.trim().split(/\s+/);
    const fields = { 'first-name': words[0], 'last-name': words.slice(1).join(' '), 'full-name': name, email, phone: profile.phone, linkedin: profile.linkedin, portfolio: profile.portfolio, city: profile.city,
      'current-employer': profile.currentEmployer, 'current-title': profile.currentTitle, 'notice-period': bank.notice, 'expected-pay': profile.expectedPay };
    return { bank, fields: Object.entries(fields).filter(([, value]) => value).map(([key, value]) => ({ key, value: String(value) })) };
  }

  // What a form asks and the saved details do not say. First the AI, from the confirmed facts, each answer with its proof. Then a person.
  async function questions(job, asks) {
    const tries = asks.filter((one) => !job.tried.has(one.key) && formForAi(one));
    if (tries.length) {
      if (job.stopped) throw new Error(STOPPED); // the AI is asked after Start, or after Go on
      tries.forEach((one) => job.tried.add(one.key));
      job.note = tries.length === 1 ? 'Looks in the facts for an answer' : 'Looks in the facts for ' + tries.length + ' answers'; changed();
      const known = [...keptOf(job.person).entries()].map(([, one]) => ({ question: one.question, answer: one.answer }));
      const { answers, why } = await ask('answers', { person: job.person, role: job.role, known, questions: tries.map(({ key, question, kind, options }) => ({ id: key, question, kind, options })) });
      for (const { id, answer, proof } of answers) { job.own.set(id, answer); job.proofs.set(id, proof); did(job, 'Answered from the facts: ' + tries.find((one) => one.key === id).question + ' ' + answer.split('\n').join(', ')); }
      if (why) did(job, 'The AI did not answer: ' + why);
      if (job.stopped) throw new Error(STOPPED); // not before: what it found counts after Go on
      if (answers.length) return true;
    }
    set(job, 'ask', asks.length === 1 ? 'One question for you' : asks.length + ' questions for you', { asks });
    return false;
  }

  async function form(job) {
    const filler = browser(job), stop = () => { if (job.stopped) throw new Error(STOPPED); };
    let paper;
    // First of all it is this computer's, or somebody else has it already. Of one that began by itself nobody has to hear that, but always of papers that are not its own (424).
    try { paper = await ask('role?' + new URLSearchParams({ person: job.person, role: job.role })); } catch (error) {
      if (!job.itself || job.stopped || error.status === 424) throw error;
      job.go = false;
      return set(job, 'new', error.message);
    }
    stop();
    const { bank, fields } = paper.fields ? paper : fieldsOf(paper);
    set(job, 'work', 'Opens the page');
    await ask('work', { person: job.person });
    // What somebody of the team answered for this customer before.
    for (const [key, answer] of paper.given?.own || []) if (!job.own.has(key)) job.own.set(key, answer);
    const before = new Map(paper.given?.kept || []);
    stop();
    if (!job.session || !await there(job)) {
      forgetPage(job);
      Object.assign(job, { began: new Date().toISOString(), entered: null, pilot: null });
      job.session = (await filler.open({ url: job.url })).sessionId;
      did(job, 'Opened the page of ' + job.company);
    }
    const given = () => ({ own: job.own, kept: new Map([...before, ...[...keptOf(job.person)].map(([key, one]) => [key, one.answer])]), company: job.company });
    const typed = (key, field, value, by = 'details') => job.typed.set(key + '|' + field, { label: FIELDS[key] || field, value: String(value ?? ''), by: job.proofs.has(key) ? 'AI' : job.said.has(key) ? job.said.get(key) : by, proof: job.proofs.get(key) });
    // What enter.js needs to get into a form that stands behind a log-in. fields: the details that every form asks for. began: no code is older than that.
    const tools = { stop, fields, began: job.began, look: () => filler.look(job.session), page: (work) => inTab(job, work), send: (what, data) => ask(what, { person: job.person, role: job.role, ...data }), say: (text) => { if (!job.stopped) { job.note = text; changed(); } },
      did: (text) => did(job, text), person: (reason, over, note) => person(job, filler, reason, { over, note }), again: () => filler.open({ url: job.url, sessionId: job.session }),
      // And pilot.js on a page that our filler does not know.
      questions: (asks) => questions(job, asks), typed: (key, field, value) => typed(key, field, value, 'pilot'), open: (url) => filler.open({ url, sessionId: job.session }),
      details: () => ({ fields, bank, ...given(), past: paper.past, files: { cv: paper.files.cv?.name, letter: paper.files.letter?.name }, letter: paper.letter }),
      file: async (kind) => { const bytes = await paperOf(job, kind), { name: filename, type } = paper.files[kind]; let text = ''; for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return { kind, filename, type, base64: btoa(text) }; } };
    let rounds = 12; // of our own filler. What the AI does in between is counted in pilot.js
    // Before a person has to come, the AI of this computer tries. When it can not go on either, all is as it was, and the person reads what was tried.
    const stuck = async (note, more) => {
      const { on, asked, said } = await pilot(job, tools);
      if (on) rounds++; else if (!asked) set(job, 'you', note, { ...more, help: more.help + (said ? ' ' + said : '') });
      return Boolean(on);
    };
    for (;;) {
      if (rounds-- <= 0 && !await stuck('Have a look at the page', { help: 'It asks the same thing again and again.', reason: 'look' })) return;
      stop();
      const page = await filler.look(job.session);
      if (applydeskIsBoard(null, page.url)) return set(job, 'you', YOU.board[0], { help: YOU.board[1], reason: 'board' });
      const reason = applydeskCloudCheck(page);
      if (reason) { if (!await enter(job, reason, tools)) await person(job, filler, reason); continue; }
      if (page.gone) return set(job, 'you', "The employer's page says that this job is gone", { help: 'Look at the page. If it is gone, press "Job is closed".', reason: 'gone' });
      if (!page.form && await enter(job, null, tools)) continue; // a choice of ways, or the email address first
      stop();
      job.note = 'Fills in the form'; changed();
      const kind = (name) => paper.files[name] && { kind: name, filename: paper.files[name].name, contentType: paper.files[name].type };
      const done = await filler.fill(job.session, { fields, bank, cv: kind('cv'), letter: kind('letter'), coverLetter: paper.letter, given: given() });
      for (const one of done.typed) typed(one.key, one.field, one.value);
      for (const text of done.said || []) if (!job.steps.some((one) => one.text === 'The page said: ' + text)) did(job, 'The page said: ' + text);
      if (done.typed.length) did(job, 'Filled in ' + done.typed.length + (done.typed.length === 1 ? ' box' : ' boxes'));
      stop();
      // A page where somebody else is signed in fills in their address, name and phone by itself: that form is never sent.
      const other = formStranger(await filler.who(job.session).catch(() => []), fields, [...job.own.values(), ...job.right, ...before.values(), ...[...job.typed.values()].map((one) => one.value)]);
      if (other) return set(job, 'stop', `Another ${other.what} stands in this form: ${other.text}`, { help: `It has to be ${other.right}. Put it right on the page, or sign out there, then press Go on.`, reason: 'mixed', other: other.what === 'email address' ? '' : other.text });
      const after = await filler.look(job.session);
      if (applydeskCloudCheck(after)) continue;
      if (done.unanswered.length) { if (await questions(job, done.unanswered)) continue; return; }
      if (done.byHand.length) { if (await stuck('Only you can fill this in: ' + done.byHand.join('; '), { help: 'Do it on the page. Then press Go on.', reason: 'by-hand' })) continue; return; }
      // Its own human check stands in the way to the next page. At the end it comes last, with Submit: a tick is good for about two minutes only.
      if (!after.atReview && after.human) { await person(job, filler, 'captcha', { own: true }); continue; }
      if (!after.atReview && !after.form && await enter(job, null, tools)) continue;
      if (!after.atReview) { if (await stuck('Have a look at the page', { help: job.why ? job.why + ' Then press Go on.' : 'Something on it is not as expected. Put it right there. Then press Go on.', reason: 'look' })) continue; return; }
      job.print = await inPage(job, BROWSER_PRINT);
      did(job, 'Everything is filled in');
      if (after.human) return set(job, 'ready', 'Filled in. Read it, do the human check, then press Submit yourself', { help: 'The tick is good for about two minutes, so read first.', reason: 'captcha' });
      if (paper.sends === true && !job.pressed && !done.busy) return sendIt(job, filler);
      return set(job, 'ready', 'Filled in. Read it, then press Submit yourself');
    }
  }
  // An owner lets ApplyJet send for this customer. GradHarbour says yes once for a role (windowSend, server/window-link.mjs). Without a clear thank-you of the employer a person looks: it is never pressed twice.
  async function sendIt(job, filler) {
    try { await ask('send', { person: job.person, role: job.role }); } catch (error) { return set(job, 'ready', 'Filled in. Read it, then press Submit yourself', { help: error.message }); }
    if (job.stopped) throw new Error(STOPPED);
    job.pressed = true; job.note = 'Presses Submit'; changed();
    let sure = false;
    // Words of thanks or the address of such a page, as when a person pressed it. That the form is gone is not enough here.
    try { await filler.submit(job.session); sure = applydeskSubmitConfirmed(job.print, await inPage(job, BROWSER_PRINT)); } catch { /* a person looks */ }
    if (sure) { did(job, 'ApplyJet sent it. The employer has it'); set(job, 'sent', 'Sent'); return sent(job); }
    did(job, 'Submit was pressed, and the page did not say thank you');
    set(job, 'you', 'Submit was pressed. Look whether the employer has it', { help: 'The page did not say thank you. Put right what it asks for, or do its human check, and press Submit there yourself.', reason: 'look' });
  }
  // A step that is a person's. Nothing is typed or read out of a box meanwhile: only whether the page still asks for it. own: the form's own human check.
  // Until it is done the customer's next form goes on. over and note, from enter.js: what else ends it, and what to do in this case.
  async function person(job, filler, reason, { own = false, over = async () => !applydeskCloudCheck(await filler.look(job.session), own), note = '' } = {}) {
    let calm = holds; // a form that somebody started by hand on a paused computer
    set(job, 'you', YOU[reason][0], { help: note || job.why || YOU[reason][1], reason });
    job.why = '';
    did(job, YOU[reason][0]);
    leave(job);
    for (let clear = 0; clear < 2;) {
      await wait(1500);
      if (job.stopped) throw new Error(STOPPED);
      calm &&= holds;
      if (holds && !calm) { clear = 0; continue; } // Pause: what a person does meanwhile counts after Start
      try { clear = await over() ? clear + 1 : 0; } catch (error) { if (job.stopped || !await there(job)) throw error; clear = 0; }
    }
    did(job, 'Done, it goes on');
    // Before any other form begins: a tick is good for about two minutes only.
    back.add(job);
    if (hands.has(job.person) || hands.size >= slots()) { Object.assign(job, { note: 'Done. ' + TURN, help: '' }); changed(); } // nobody does it twice meanwhile
    try { while (hands.has(job.person) || hands.size >= slots()) { await wait(300); if (job.stopped) throw new Error(STOPPED); } } finally { back.delete(job); }
    hands.set(job.person, job);
    set(job, 'work', 'Goes on');
  }

  const leave = (job) => { if (hands.get(job.person) === job) hands.delete(job.person); next(); };
  async function begin(job) {
    hands.set(job.person, job); idle.delete(job.person);
    job.stopped = false; job.running = true;
    try { await form(job); } catch (error) {
      const closed = ['The browser connection closed.', 'The browser is closed.', 'The page of this form is closed.', 'The application tab has closed.'].includes(error.message);
      if (job.stopped && job.held) { job.held = holds; set(job, 'queue', holds ? HELD : TURN); } // Start may have come before it had stopped
      else if (job.stopped) set(job, 'paused', 'Stopped. What is filled in stays');
      else set(job, 'stop', closed ? 'The page of this form was closed' : error.message, { help: 'Press Go on to try again.' });
      did(job, job.note);
    } finally {
      job.lines.forEach((one) => one.close());
      job.running = false;
      changed();
      leave(job);
    }
  }
  // ---------- Adverts that no program can read ----------
  // The page of such an advert is opened in the customer's own browser, out of sight, and its text goes to GradHarbour as if a person had pasted it (window-link.mjs). One page
  // at a time, beside the forms. A page that did not open is tried three times; what it says instead of an advert is told, and then it is a person's.
  const READ_TRIES = 3, READ_AGAIN_MS = 60000, readTries = new Map();
  let toRead = [], reads = null;
  async function readNext() {
    if (reads || holds) return;
    const one = toRead.find((role) => (readTries.get(role.id)?.after || 0) <= Date.now());
    if (!one) return;
    const n = (readTries.get(one.id)?.n || 0) + 1, page = { person: one.person, role: one.id, lines: new Set(), tab: null, session: null };
    readTries.set(one.id, { n, after: n < READ_TRIES ? Date.now() + READ_AGAIN_MS * n : Infinity });
    reads = one; idle.delete(one.person); changed();
    let said = null;
    try { await ask('work', { person: one.person }); said = await browser(page).read({ url: one.url, role: one.role }); } catch { if (n >= READ_TRIES) said = { no: 'The page did not open.' }; } finally {
      page.lines.forEach((line) => line.close());
      await shut(page);
    }
    if (said) try { await ask('advert', { person: one.person, role: one.id, ...said }); readTries.set(one.id, { n, after: Infinity }); } catch { /* without a connection it is read again */ }
    reads = null; changed();
    if (!mine(one.person).some((job) => job.running || job.tab)) idle.set(one.person, Date.now());
    readNext();
  }
  // Who is next. After the forms whose person is done, the one that has its page open already. A new one needs room, and the customer with the fewest forms open comes first.
  const open = (job) => job.running || (job.tab && ['queue', 'ask', 'you', 'ready'].includes(job.state));
  function next() {
    for (;;) {
      const soon = [...back], free = slots() - hands.size - soon.filter((job) => !hands.has(job.person)).length, room = all().filter(open).length < most();
      const waits = all().filter((job) => job.state === 'queue' && !job.held && !job.running && !hands.has(job.person) && !soon.some((other) => other.person === job.person));
      const one = free > 0 && (waits.find((job) => job.tab) || (room && waits.map((job) => [job, mine(job.person).filter(open).length]).sort((a, b) => a[1] - b[1])[0]?.[0]));
      if (!one) return;
      begin(one);
    }
  }
  const queue = (job, itself = false) => { Object.assign(job, { itself, held: false }); set(job, 'queue', TURN); next(); };
  const halt = (job) => { job.stopped = true; job.note = 'Stops'; job.lines.forEach((one) => one.close()); changed(); }; // at once, or as soon as the AI has answered

  // ---------- What goes on beside the filling in ----------
  // Somebody pressed Submit: the page says thank you, and the form counts as sent. A page that somebody closed is noticed. What nobody needs any more goes.
  async function watch() {
    for (;;) {
      await wait(2000);
      const filled = (one) => one.print && (['ready', 'stop'].includes(one.state) || (one.pressed && one.state === 'you')), crowded = () => all().some((job) => job.state === 'queue' && !job.held && !job.tab) && all().filter(open).length >= most(); // asked anew for each page: only as many close as others need
      for (const job of all().filter((one) => one.tab && !one.running)) {
        if (filled(job)) {
          const now = await inPage(job, BROWSER_PRINT).catch(() => null);
          if (filled(job) && now && applydeskSubmitConfirmed(job.print, now)) { did(job, 'You sent it. The employer has it'); set(job, 'sent', 'Sent'); sent(job); continue; }
          if (now) continue;
        }
        const old = Date.now() - job.since;
        if (job.running) continue;
        if (job.state === 'sent' ? old > SENT_MS : job !== shown && (job.state === 'ask' ? old > ASK_MS : old > OLD_MS && (['paused', 'stop'].includes(job.state) || ['gone', 'board'].includes(job.reason))) && crowded()) await shut(job);
        else if (!await there(job) && !job.running) {
          forgetPage(job); if (shown === job) shown = null;
          if (['you', 'ready'].includes(job.state)) { set(job, 'stop', 'The page of this form was closed', { help: 'Go on opens it again and fills it in again.' }); did(job, job.note); }
        }
      }
      next(); readNext();
      for (const [person, since] of idle) if (Date.now() - since > IDLE_MS) { idle.delete(person); ask('shut', { person, use: 'work' }).catch(() => {}); }
      for (const person of new Set(all().map((job) => job.person))) {
        const busy = mine(person).some((job) => job.running || job.tab || job.state === 'queue');
        if (busy) idle.delete(person); else if (!idle.has(person) && mine(person).some((job) => job.steps.length && !job.rested)) { mine(person).forEach((job) => { job.rested = true; }); idle.set(person, Date.now()); }
      }
    }
  }
  watch();

  return {
    jobs: mine, all,
    // The roles as the program gives them. What is under way stays as it is.
    roles(people) {
      for (const person of people) for (const role of person.roles) {
        const id = person.id + '/' + role.id;
        if (jobs.get(id)?.state === 'new') jobs.get(id).go = Boolean(role.go);
        if (!jobs.has(id)) jobs.set(id, { go: Boolean(role.go), itself: false, id, person: person.id, role: role.id, company: role.company, title: role.role, url: role.url, board: applydeskIsBoard(null, role.url), state: 'new', since: Date.now(), note: '', help: '', asks: [], steps: [], fresh: [],
          typed: new Map(), own: new Map(), right: new Set(), said: new Map(), tried: new Set(), proofs: new Map(), lines: new Set(), watch: new Map(), entered: {}, session: null, tab: null });
      }
      for (const [id, job] of jobs) {
        const person = people.find((one) => one.id === job.person);
        // Not begun, and not on the list any more: a colleague has it, or its approval was taken back.
        if (person ? job.state === 'new' && !person.roles.some((role) => role.id === job.role) : !job.running) jobs.delete(id);
      }
    },
    // After Approve a form begins by itself (go: server/window-link.mjs), but never one that a person stopped.
    itself(people) {
      for (const { id } of people) {
        const own = mine(id), room = MOST_OPEN - own.filter((job) => ['queue', 'work', 'ask', 'you', 'ready'].includes(job.state)).length;
        for (const job of own.filter((one) => one.go && one.state === 'new' && !one.board).slice(0, Math.max(0, room))) { did(job, 'Begins by itself, because the role was approved'); queue(job, true); }
      }
    },
    // The adverts to read, as the program gives them. reading: the one that is read just now.
    read(list) { toRead = list; readNext(); },
    reading: () => reads,
    start(list) { for (const job of list) if ((job.held || ['new', 'paused', 'stop', 'you'].includes(job.state)) && !job.board && !job.running) { job.rested = false; queue(job); } },
    // Stops at once, in the middle of a form too. What stands in the form stays, and Go on fills in the rest.
    pause(list) {
      for (const job of list) {
        job.held = false;
        if (job.running) halt(job); else if (job.state === 'queue') set(job, 'paused', 'Stopped before it began');
      }
    },
    // Pause and Start of the whole computer. What is filled in just now stops, stays as it is and stands in the line until Start, also when the app was closed meanwhile. What waits for a
    // person waits on, also when they are done with it, and a form that somebody starts by hand is filled in all the same.
    hold(on) {
      if (on === holds) return;
      holds = on;
      for (const job of all().filter((one) => (on ? ['queue', 'work'].includes(one.state) || back.has(one) : one.held && !one.running))) {
        job.held = on;
        if (job.running) halt(job); else set(job, 'queue', on ? HELD : TURN);
      }
      if (!on) next();
    },
    // Somebody looked at the other name or phone number in a form, and it belongs to this customer: a middle name, a second number. An email address of somebody else never does.
    right(job) { if (job.reason !== 'mixed' || !job.other) return; job.right.add(job.other); did(job, 'You said that this is right: ' + job.other); this.start([job]); },
    // A form that waits for somebody is not wanted any more. If they send it all the same, in the page that still stands there, that is noticed (watch).
    off(job, why) { set(job, 'stop', why, { help: 'Close its page and do not send it.' }); },
    answer(job, answers, from = '') {
      for (const { ask: one, answer } of answers) {
        job.own.set(one.key, answer); job.said.set(one.key, from || 'you');
        if (one.keep) keptOf(job.person).set(one.key, { question: one.question, answer });
        if (!from) job.fresh.push({ ...one, answer }); // Operations hears it too (link.js): the next form of this customer has it, on another day as well
        did(job, (from ? 'Answered in ' + from + ': ' : 'You said: ') + one.question + ' ' + answer.split('\n').join(', '));
      }
      queue(job);
    },
    // The window of a form beside the app, which goes to the left side of the screen. Before that whichever form stood there goes out of sight again.
    show: (job) => inTurn(async () => {
      if (!await there(job)) { forgetPage(job); throw new Error('The page of this form is closed. Press Go on: it opens again.'); }
      const last = shown, { box } = await ask('place', { how: 'beside' });
      shown = job;
      await stand(job, box);
      await ask('place', { person: job.person, how: 'front' });
      if (last && last !== job) await away(last);
      return box;
    }),
    hide: (job) => inTurn(() => away(job)),
    shown: () => shown,
    // What the page looks like now, as the address of a picture. null: there is no page.
    async picture(job) {
      if (!job.tab) return null;
      const { data } = await inTab(job, async (cdp, tab) => cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 45, optimizeForSpeed: true }, (await browserPage(cdp, tab)).sessionId, 5000));
      return 'data:image/jpeg;base64,' + data;
    },
    note: did,
    tab: inTab,
    // Somebody looks at this form from another device (look.js). end: closes that look.
    watched(job, by, on, end) {
      if (on) { job.watch.get(by)?.('You opened it on another device.'); job.watch.set(by, end); } else if (job.watch.get(by) === end) job.watch.delete(by); else return;
      did(job, by + (on ? ' looks at this form live' : ' has closed the live look'));
    },
  };
}
