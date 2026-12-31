// The work of the ApplyJet window (desk.py): it brings the orders of the form filler to the Chrome of the right customer and takes each form from the
// first page to the last. engine.js is the website's own form filler, so a form is filled in here exactly as in the cloud browser.
//
// One customer has one form at a time in hand, several customers go side by side. While a form waits for an answer the customer's next one begins. What the
// program never does: type a password or a code, solve a CAPTCHA, give consent without a person, work on LinkedIn, Indeed or Glassdoor, press Submit.
import { BROWSER_PRINT, applydeskBrowserProvider, applydeskCloudCheck, applydeskFormBank, applydeskIsBoard, applydeskSubmitConfirmed, browserEval, browserPage, cdpClient, formForAi } from '/engine.js';

// ---------- The program behind the window ----------
export async function ask(path, data) {
  const answer = await fetch('/' + path, data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const said = await answer.json().catch(() => ({ error: 'The program behind this window has ended. Open ApplyJet again.' }));
  if (!answer.ok) throw new Error(said.error || 'That did not work. Try again.');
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
  const self = {
    addEventListener: (...words) => ears.addEventListener(...words),
    send(text) {
      if (!open) throw new Error('The browser connection closed.');
      const message = JSON.parse(text);
      // The form filler closes its cloud browser when a page does not open. This one is the customer's: it stays.
      if (message.method === 'Browser.close') return void setTimeout(() => hear({ id: message.id, result: {} }));
      const id = number += 1;
      asked.set(id, (said) => {
        if (message.method === 'Target.attachToTarget' && said.result) { if (open) pages.add(said.result.sessionId); else leave(said.result.sessionId); }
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
const YOU = {
  captcha: ['The page asks whether you are human', 'Do that in the window of the customer. The form goes on by itself.'],
  code: ['The page asks for a code from an email', 'Type the code into the window of the customer. The form goes on by itself.'],
  account: ['This employer wants an account', 'Make it in the window of the customer, or sign in. The form goes on by itself.'],
  'sign-in': ['The page asks you to sign in', 'Sign in yourself, in the window of the customer. The form goes on by itself, and next time you are still signed in.'],
  board: ['This is a job site', 'A person applies there. Do it in the window of the customer.'],
};
// The words for what every form asks. A question of an employer is shown as the employer wrote it.
const FIELDS = { 'first-name': 'First name', 'last-name': 'Last name', 'full-name': 'Name', email: 'Email', phone: 'Phone', linkedin: 'LinkedIn', portfolio: 'Website', city: 'City', 'current-employer': 'Employer now', 'current-title': 'Job title now',
  'notice-period': 'Notice period', 'expected-pay': 'Expected pay', cv: 'CV', 'cover-letter': 'Cover letter' };
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const MOST_OPEN = 5; // so many forms of one customer stand open and wait. The next one begins by itself when one of them is sent
const STOPPED = 'stopped by a person', FILE_MOST = 2.8e6; // a file goes to the browser as text, a third longer, and desk.py takes 4 MB in one piece

export function office({ changed, box, slots = () => 3 }) {
  const jobs = new Map(), kept = new Map(), hands = new Map(); // hands: customer -> the form that has their browser just now
  const mine = (person) => [...jobs.values()].filter((job) => job.person === person);
  const keptOf = (person) => { if (!kept.has(person)) kept.set(person, new Map()); return kept.get(person); };
  const set = (job, state, note = '', more = {}) => { Object.assign(job, { state, note, asks: [], help: '', reason: null, ...more }); changed(); };
  const did = (job, text) => { job.steps.push({ at: new Date(), text }); changed(); };

  function browser(job) {
    const connect = async () => { const one = line(job.person); job.lines.add(one); one.addEventListener('close', () => job.lines.delete(one)); return one; };
    return applydeskBrowserProvider({
      // A tab for each form: the empty one Chrome began with, or a new one.
      async acquire() {
        const cdp = cdpClient(await connect());
        try {
          const taken = new Set(mine(job.person).map((one) => one.tab)), { targetInfos = [] } = await cdp.send('Target.getTargets');
          job.tab = targetInfos.find((one) => one.type === 'page' && one.url === 'about:blank' && !taken.has(one.targetId))?.targetId || (await cdp.send('Target.createTarget', { url: 'about:blank' })).targetId;
          return 'chrome|' + job.tab;
        } finally { await cdp.close(); }
      },
      connect,
    }, async ({ kind }) => {
      const answer = await fetch('/file?' + new URLSearchParams({ person: job.person, role: job.role, kind })), name = kind === 'cv' ? 'The CV' : 'The cover letter';
      // An error in words is no file: the employer would get it as the CV.
      if (!answer.ok) throw new Error(name + ' did not arrive. ' + ((await answer.json().catch(() => null))?.error || 'Is this computer online?'));
      const bytes = new Uint8Array(await answer.arrayBuffer());
      if (!bytes.length || bytes.length > FILE_MOST) throw new Error(name + (bytes.length ? ' is too large for a form: ' + (bytes.length / 1e6).toFixed(1) + ' MB.' : ' is empty.') + ' Make a new one in Operations.');
      return bytes;
    }, FILE_MOST);
  }
  // One order to the tab of a form, outside of the form filler.
  async function inTab(job, work) {
    const cdp = cdpClient(line(job.person));
    try { return await work(cdp, job.tab); } finally { await cdp.close(); }
  }
  const there = (job) => inTab(job, async (cdp, tab) => (await cdp.send('Target.getTargets')).targetInfos.some((one) => one.targetId === tab)).catch(() => false);
  const front = (job) => inTab(job, (cdp, tab) => cdp.send('Target.activateTarget', { targetId: tab }));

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
      tries.forEach((one) => job.tried.add(one.key));
      job.note = tries.length === 1 ? 'Looks in the facts for an answer' : 'Looks in the facts for ' + tries.length + ' answers'; changed();
      const known = [...keptOf(job.person).entries()].map(([, one]) => ({ question: one.question, answer: one.answer }));
      const { answers, why } = await ask('answers', { person: job.person, role: job.role, known, questions: tries.map(({ key, question, kind, options }) => ({ id: key, question, kind, options })) });
      if (job.stopped) throw new Error(STOPPED);
      for (const { id, answer, proof } of answers) { job.own.set(id, answer); job.proofs.set(id, proof); did(job, 'Answered from the facts: ' + tries.find((one) => one.key === id).question + ' ' + answer.split('\n').join(', ')); }
      if (why) did(job, 'The AI did not answer: ' + why);
      if (answers.length) return true;
    }
    set(job, 'ask', asks.length === 1 ? 'One question for you' : asks.length + ' questions for you', { asks });
    return false;
  }

  async function form(job) {
    const filler = browser(job), stop = () => { if (job.stopped) throw new Error(STOPPED); };
    let paper;
    // First of all it is this computer's, or somebody else has it already. Of one that began by itself nobody has to hear that.
    try { paper = await ask('role?' + new URLSearchParams({ person: job.person, role: job.role })); } catch (error) {
      if (!job.itself || job.stopped) throw error;
      job.go = false;
      return set(job, 'new', error.message);
    }
    stop();
    const { bank, fields } = paper.fields ? paper : fieldsOf(paper);
    set(job, 'work', 'Opens the page');
    await ask('work', { person: job.person, box: box(job.person) });
    // What somebody of the team answered for this customer before.
    for (const [key, answer] of paper.given?.own || []) if (!job.own.has(key)) job.own.set(key, answer);
    const before = new Map(paper.given?.kept || []);
    stop();
    if (!job.session || !await there(job)) {
      job.session = (await filler.open({ url: job.url })).sessionId;
      did(job, 'Opened the page of ' + job.company);
    }
    await front(job);
    for (let round = 0; round < 12; round++) {
      stop();
      const page = await filler.look(job.session);
      if (applydeskIsBoard(null, page.url)) return set(job, 'you', YOU.board[0], { help: YOU.board[1], reason: 'board' });
      const reason = applydeskCloudCheck(page);
      if (reason) { await person(job, filler, reason); continue; }
      if (page.gone) return set(job, 'you', "The employer's page says that this job is gone", { help: 'Look at it in the window of the customer. If it is gone, press "Mark job closed" at the role in the Apply queue.', reason: 'look' });
      stop();
      job.note = 'Fills in the form'; changed();
      const kind = (name) => paper.files[name] && { kind: name, filename: paper.files[name].name, contentType: paper.files[name].type };
      const done = await filler.fill(job.session, { fields, bank, cv: kind('cv'), letter: kind('letter'), coverLetter: paper.letter,
        given: { own: job.own, kept: new Map([...before, ...[...keptOf(job.person)].map(([key, one]) => [key, one.answer])]), company: job.company } });
      for (const one of done.typed) job.typed.set(one.key + '|' + one.field, { label: FIELDS[one.key] || one.field, value: String(one.value ?? ''), by: job.proofs.has(one.key) ? 'AI' : job.said.has(one.key) ? job.said.get(one.key) : 'details', proof: job.proofs.get(one.key) });
      if (done.typed.length) did(job, 'Filled in ' + done.typed.length + (done.typed.length === 1 ? ' box' : ' boxes'));
      stop();
      const after = await filler.look(job.session);
      if (applydeskCloudCheck(after)) continue;
      if (done.unanswered.length) { if (await questions(job, done.unanswered)) continue; return; }
      if (done.byHand.length) return set(job, 'you', 'Only you can fill this in: ' + done.byHand.join('; '), { help: 'Do it in the window of the customer. Then press Go on.', reason: 'by-hand' });
      // Its own human check stands in the way to the next page. At the end it comes last, with Submit: a tick is good for about two minutes only.
      if (!after.atReview && after.human) { await person(job, filler, 'captcha', true); continue; }
      if (!after.atReview) return set(job, 'you', 'Have a look at the page', { help: 'Something on it is not as expected. Put it right in the window of the customer. Then press Go on.', reason: 'look' });
      job.print = await inTab(job, async (cdp, tab) => browserEval(cdp, (await browserPage(cdp, tab)).sessionId, BROWSER_PRINT));
      did(job, 'Everything is filled in');
      if (after.human) return set(job, 'ready', 'Filled in. Read it, do the human check, then press Submit yourself', { help: 'It is in the window of the customer. The tick is good for about two minutes, so read first.', reason: 'captcha' });
      return set(job, 'ready', 'Filled in. Read it, then press Submit yourself', { help: 'It is in the window of the customer.' });
    }
    set(job, 'you', 'Have a look at the page', { help: 'It asks the same thing again and again.', reason: 'look' });
  }
  // A step that is a person's. Nothing is typed or read out of a box meanwhile: only whether the page still asks for it. own: the form's own human check.
  async function person(job, filler, reason, own = false) {
    set(job, 'you', YOU[reason][0], { help: YOU[reason][1], reason });
    did(job, YOU[reason][0]);
    for (let clear = 0; clear < 2;) {
      await wait(1500);
      if (job.stopped) throw new Error(STOPPED);
      try { clear = applydeskCloudCheck(await filler.look(job.session), own) ? 0 : clear + 1; } catch (error) { if (job.stopped || !await there(job)) throw error; clear = 0; }
    }
    did(job, 'Done, it goes on');
    set(job, 'work', 'Goes on');
  }

  async function begin(job) {
    hands.set(job.person, job);
    job.stopped = false;
    try { await form(job); } catch (error) {
      if (job.stopped) set(job, 'paused', 'Stopped. What is filled in stays');
      else set(job, 'stop', error.message === 'The browser connection closed.' || error.message === 'The browser is closed.' ? 'The window of the customer was closed' : error.message, { help: 'Press Go on to try again.' });
      did(job, job.note);
    } finally {
      job.lines.forEach((one) => one.close());
      hands.delete(job.person);
      changed();
      next();
    }
  }
  // Who is next: one form for each customer, as many customers as there are slots.
  function next() {
    for (const job of jobs.values()) {
      if (hands.size >= slots()) return;
      if (job.state === 'queue' && !hands.has(job.person)) begin(job);
    }
  }
  const queue = (job, itself = false) => { job.itself = itself; set(job, 'queue', 'Waits for its turn'); next(); };

  // Somebody pressed Submit in the window of the customer: the page says thank you, and the form counts as sent.
  async function watch() {
    for (;;) {
      await wait(2000);
      const filled = (one) => one.print && ['ready', 'stop'].includes(one.state);
      for (const job of [...jobs.values()].filter(filled)) {
        const now = await inTab(job, async (cdp, tab) => browserEval(cdp, (await browserPage(cdp, tab)).sessionId, BROWSER_PRINT, 5000)).catch(() => null);
        if (filled(job) && now && applydeskSubmitConfirmed(job.print, now)) { did(job, 'You sent it. The employer has it'); set(job, 'sent', 'Sent'); }
      }
    }
  }
  watch();

  return {
    jobs: mine,
    all: () => [...jobs.values()],
    // The roles as the program gives them. What is under way stays as it is.
    roles(people) {
      for (const person of people) for (const role of person.roles) {
        const id = person.id + '/' + role.id;
        if (jobs.get(id)?.state === 'new') jobs.get(id).go = Boolean(role.go);
        if (!jobs.has(id)) jobs.set(id, { go: Boolean(role.go), itself: false, id, person: person.id, role: role.id, company: role.company, title: role.role, url: role.url, board: applydeskIsBoard(null, role.url), state: 'new', note: '', help: '', asks: [], steps: [], fresh: [],
          typed: new Map(), own: new Map(), said: new Map(), tried: new Set(), proofs: new Map(), lines: new Set(), watch: new Map(), session: null, tab: null });
      }
      for (const [id, job] of jobs) {
        const person = people.find((one) => one.id === job.person);
        // Not begun, and not on the list any more: a colleague has it, or its approval was taken back.
        if (person ? job.state === 'new' && !person.roles.some((role) => role.id === job.role) : !hands.has(job.person)) jobs.delete(id);
      }
    },
    // After Approve a form begins by itself (go: server/window-link.mjs). Not while somebody has the customer's browser open by hand, and never one that a person stopped.
    itself(people) {
      for (const { id, open } of people) {
        if (open === 'hand') continue;
        const all = mine(id), room = MOST_OPEN - all.filter((job) => ['queue', 'work', 'ask', 'you', 'ready'].includes(job.state)).length;
        for (const job of all.filter((one) => one.go && one.state === 'new' && !one.board).slice(0, Math.max(0, room))) { did(job, 'Begins by itself, because the role was approved'); queue(job, true); }
      }
    },
    start(list) { for (const job of list) if (['new', 'paused', 'stop', 'you'].includes(job.state) && !job.board && hands.get(job.person) !== job) queue(job); },
    // Stops at once, in the middle of a form too. What stands in the form stays, and Go on fills in the rest.
    pause(list) {
      for (const job of list) {
        if (hands.get(job.person) === job) { job.stopped = true; job.lines.forEach((one) => one.close()); }
        else if (job.state === 'queue') set(job, 'paused', 'Stopped before it began');
      }
    },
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
    show: (job) => front(job),
    note: did,
    tab: inTab,
    // Somebody looks at this form from another device (look.js). end: closes that look.
    watched(job, by, on, end) {
      if (on) job.watch.set(by, end); else job.watch.delete(by);
      did(job, by + (on ? ' looks at this form live' : ' has closed the live look'));
    },
    busy: (person) => hands.has(person) || mine(person).some((job) => ['ask', 'you', 'ready', 'queue'].includes(job.state)),
  };
}
