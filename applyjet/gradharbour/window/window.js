// The ApplyJet app in its own window on a computer of the team (../docs/APPLYJET-APP.md of the website). The app is the website's own (staff-app.js, packed by server/pack-computers.mjs). Here stands what
// only a computer has: the program behind the window (desk.py), which asks GradHarbour with this computer's key and in the name of its person, the forms that are filled in here
// (work.js, form.js), and the customers' own browsers.
import { atRest } from '/newer.js';
import { button, calm, chip, el, firstName, line, note, round, sheet, sure, timeWords, toast } from '/staff-app-kit.js';
import { MORE, startApp } from '/staff-app.js';
import { connectGmail, gmailWords } from '/staff-app-gmail.js';
import { doing } from '/staff-app-board.js';
import { formView } from '/form.js';
import { link } from '/link.js';
import { mindSheet } from '/mind.js';
import { thisComputer } from '/computer.js';
import { qr } from '/qr.js';
import { rehearsal } from '/practice.js';
import { ask, heard, office } from '/work.js';

let now = { people: [], sites: [], slots: 3, most: 4, day: null }, app = null, over = '', mails = [], side = '', planned = false, hear = () => {}, hearDay = () => {};
let rests = false, far = false; // Pause: pressed in practice, and pressed for this computer in Operations or on a phone. Pressed here, this computer's day says it
// side: what stands beside the app, which is narrow then: '', 'form', or the customer whose browser was opened by hand.
const nameOf = (id) => now.people.find((one) => one.id === id)?.name || app?.customer(id)?.name || '';
const changed = () => { if (planned) return; planned = true; setTimeout(async () => { await calm(); planned = false; hear(); view.draw(); }, 80); }; // never under a finger
const desk = office({ changed, slots: () => now.slots, most: () => now.most, aside: () => now.aside, sent: (job) => view.sent(job) });
const operations = link(desk, { names: nameOf, practice: () => Boolean(now.practice), changed });
const made = rehearsal(desk, () => now.people, changed, () => rests);
const paused = () => rests || far || now.day?.state === 'paused';
const here = thisComputer({ state: () => now, heard: (computer) => { now.computer = computer; changed(); }, renew: () => free() && startAgain() });
let greeted = false; // whoever pasted the line sees "This computer" first, once
const greet = () => { here.draw(); if (now.computer?.welcome && !greeted) { greeted = true; here.open(); } };
const matchOf = (job) => (now.practice ? job.id : job.role);

async function load(path = 'state', data) {
  now = await ask(path, data);
  greet(); hearMail(); signedIn().catch(() => {});
  desk.roles(now.people); desk.hold(paused());
  if (now.practice) made.flow(); else if (!now.newer && !paused()) { desk.itself(now.people); desk.read(now.people.flatMap((one) => (one.reads || []).map((role) => ({ ...role, person: one.id })))); } else desk.read([]); // the new version begins it, and after Pause it begins with Start
  // The browser that somebody opened by hand is closed again: the app has the whole screen.
  if (side && side !== 'form' && !now.people.some((one) => one.id === side && one.open.hand)) await whole();
  if (now.newer) { renewal ||= setInterval(renew, 5000); renew(); }
  changed();
}
// A new version came in. The window starts again with it by itself, on the same page, as soon as no form is under way, nothing stands beside the app and nobody is in the middle of something.
let renewal = 0;
const free = () => !side && desk.all().every((job) => ['new', 'sent'].includes(job.state));
function renew() { if (free() && atRest()) startAgain().catch(() => {}); }
const startAgain = () => ask('renew', { at: location.hash });

// ---------- GradHarbour ----------
const BEGINS = /^(?:apply-queue\/[^/]+\/(?:decide|gone)|applydesk\/window|app\/rooms)$/; // after these a form may begin, or is not wanted any more: at once, not at the next look
async function api(method, path, body) {
  if (now.practice) return made.answer(method, path, body);
  const said = await ask('as', { method, path, body }), here = method === 'GET' && said.computers?.find((one) => one.name === now.name);
  // Somebody paused this computer from another place, or let it work again. The program that writes the CVs hears it at once as well.
  if (here && far !== (here.works === 'paused')) { far = !far; engine.wake(); load().catch(() => {}); }
  // The same when GradHarbour says that something moved: somebody approved a role on a phone, or in Operations.
  if (method === 'GET' ? path.startsWith('app/pulse') && said.moved : BEGINS.test(path)) load('refresh', {}).catch(() => {});
  return said;
}

// ---------- The screen ----------
async function whole() { side = ''; await ask('place', { how: 'whole' }).catch(() => {}); changed(); }
// A page in the customer's own browser, beside the app: a job page, a LinkedIn profile, their Gmail. Every customer has their own, so no account is ever mixed up with another.
async function byHand(person, what) {
  if (!now.people.some((one) => one.id === person)) throw new Error('No service runs for ' + (nameOf(person) || 'this customer') + ', so there is no browser for them here.');
  await view.close(false);
  const { box } = await ask('place', { how: 'beside' });
  await ask('hand', { person, ...(box ? { box } : {}), ...what });
  if (box) { side = person; changed(); }
}

// ---------- The forms ----------
const forms = {
  list: () => desk.all().filter((job) => job.state !== 'new').map((job) => ({ id: job.id, state: job.state, customer: job.person, match: matchOf(job), person: nameOf(job.person), company: job.company, role: job.title, note: job.note, reason: job.reason, practice: false })),
  async show(form, item) {
    // form.form is the number of its line in GradHarbour, never the role.
    const match = form?.match || item?.id, job = desk.all().find((one) => one.id === form?.id) || desk.all().find((one) => matchOf(one) === match);
    if (job) return view.open(job, item);
    // It stands on another computer of the team: a person sees it live from Operations, as from a phone.
    if (form?.id && form.agent && form.agent !== now.name) return app.operations('live', form.id);
    // Its page is gone, as after a restart of this window: it goes back into the line, and the next computer that is free, mostly this one, opens it and fills it in again (roomsAgain).
    if (now.practice || !match) throw new Error('This form is not open any more.');
    await app.api('PUT', 'app/rooms', { again: match });
    app.wake(); app.changed(); toast('Its page was closed. It opens again now and is filled in.');
  },
  picture: (form) => { const job = desk.all().find((one) => one.id === form.id); return job ? desk.picture(job) : null; },
  changed: (told) => { hear = told; },
};
const view = formView({ desk, person: (id) => ({ name: nameOf(id), email: now.people.find((one) => one.id === id)?.email || '' }), practice: () => now.practice, turn: () => app?.turn, byHand,
  beside: (on) => { side = on ? 'form' : ''; changed(); }, whole });

// ---------- What this computer does ----------
// The program that runs all day writes the CVs, this window fills in the forms. One line says what goes on, and Pause and Start are for both.
const engine = {
  now(data) {
    // After Pause it says so at once: what was filled in just then stops, and a form that somebody starts by hand has a Stop of its own.
    if (paused()) return { state: 'paused', text: far ? 'Paused in Operations' : 'Paused' };
    const { day } = now, fills = desk.all().filter((job) => job.state === 'work').length;
    if (day?.state === 'works') {
      const lines = day.lines?.length ? day.lines : [day], first = lines.find((one) => one.customer) || lines[0], name = first.customer && nameOf(first.customer);
      return { state: 'works', text: (name ? firstName(name) + ': ' : '') + doing(first) + (lines.length > 1 ? ', and ' + (lines.length - 1) + ' more' : '') };
    }
    if (fills) return { state: 'works', text: 'Fills in ' + (fills === 1 ? 'a form' : fills + ' forms') };
    if (!now.practice && (!day || day.state === 'off')) return data.computers.some((one) => one.on && one.name !== now.name) ? null : { state: 'off', text: 'Stands still' };
    // What stops the writing is said under the bar: a person does something (amber), or it is on its way.
    const stops = here.strip();
    if (stops) return stops[1] === 'warn' ? { state: 'needs', text: 'Needs you' } : { state: 'waits', text: 'Gets ready' };
    if (now.practice) return { state: 'waits', text: 'Ready' };
    const next = data.computers.find((one) => one.name === now.name)?.next;
    return { state: 'waits', text: day.text || 'Ready' + (next ? ', next look ' + timeWords(next) : '') };
  },
  // The forms stop in the moment in which the bar says so.
  async pause() { if (now.practice) { rests = true; desk.hold(true); } else await ask('day', { what: 'pause' }); await load(); },
  async start() {
    // This computer's key may not change who works (server/app-person.mjs).
    if (far) { await ask('operations', { place: 'computers' }); throw new Error('This computer was paused in Operations or on a phone. Let it work again there: the page is open in your browser.'); }
    if (now.practice) rests = false; else await ask('day', { what: 'start' });
    await load();
  },
  wake: () => { if (!now.practice) ask('day', { what: 'wake' }).catch(() => {}); },
  changed: (told) => { hearDay = told; },
};

// ---------- What is said under the bar ----------
function notes() {
  return [
    over && [over, 'stop'],
    now.chrome === false && ['There is no Google Chrome on this computer. Install it from google.com/chrome.', 'stop'],
    now.trouble && [now.trouble, 'warn'],
    operations.state().on === false && ['Operations does not see these forms just now: ' + operations.state().why, 'warn'],
    // Whoever sits here always sees that somebody looks, whichever customer is open.
    ...desk.all().flatMap((job) => [...job.watch].map(([by, end]) => [by + ' looks at the form of ' + job.company + ' live', 'seen', button('End it', 'soft', () => end(), { 'aria-label': 'End the live look of ' + by })])),
    here.strip(),
    now.newer && ['A new version is here. It starts by itself when no form is under way and nobody uses this window.', 'news', button('Start it now', 'main', startAgain)],
    ...mails.map((mail) => ['Practice email from ' + mail.company + ': your code is ' + mail.code, 'news', button('Done', 'soft', () => { mails = mails.filter((one) => one !== mail); changed(); })]),
    ...mailNotes(),
  ].filter(Boolean);
}

// ---------- Gmail ----------
// Every customer's Gmail stays signed in, in their own browser. Who is signed in says the title of its window (mails.py): a person signs in once, and here it stands by itself.
let signs = null, hearMail = () => {}; // signs: { id, address, connect } the Gmail that somebody signs in to just now
const mailOf = (id) => now.people.find((one) => one.id === id)?.mail || null;
const mail = {
  of: mailOf, busy: () => Boolean(now.mailing), check: () => ask('mails', {}), changed: (told) => { hearMail = told; },
  async open(id, address) {
    await byHand(id, { site: 'job-email' });
    signs = mailOf(id)?.is === 'in' ? null : { id, address };
    changed();
  },
};
// Signed in: the next step is the yes at Google, so that GradHarbour reads the answers and codes also when this computer is off.
async function signedIn() {
  if (!signs || signs.connect || mailOf(signs.id)?.is !== 'in') return;
  const mine = signs, one = await app.api('GET', 'app/gmail').then(({ ready, customers }) => ready && customers.find((each) => each.id === mine.id), () => null), left = one && !['connected', 'silent'].includes(one.state) && (!one.code || one.code === 'soon');
  if (signs !== mine) return;
  toast('Signed in as ' + mine.address + '. It stays signed in on this computer.');
  signs = left ? { ...mine, connect: true } : null; changed();
}
function mailNotes() {
  const lost = now.people.filter((one) => ['out', 'other'].includes(one.mail?.is) && one.id !== signs?.id), done = button('Done', 'link', () => { signs = null; changed(); }, { 'aria-label': 'Close this' });
  return [signs && (signs.connect ? ['Let GradHarbour read the answers and codes of ' + firstName(nameOf(signs.id)) + ' by itself, day and night?', 'news', button('Connect', 'main', () => { const { id } = signs; signs = null; changed(); return connectGmail(app, id); }, { 'aria-label': 'Connect the Gmail' }), done]
    : ['Sign in to Gmail as ' + signs.address + ', once.', 'news', ...gmailWords(app, signs.id, signs.address), done]),
  lost.length && ['Gmail wants a new sign-in: ' + lost.map((one) => firstName(one.name)).join(', ') + '.', 'warn', button('Show', 'soft', () => app.gmail(), { 'aria-label': 'Show the Gmail accounts' })]];
}

// ---------- The browser of a customer ----------
function browser(one) {
  const mine = () => now.people.find((person) => person.id === one.id), first = firstName(one.name), box = el('div'), window_ = sheet('The browser of ' + first, el('p', { class: 'small', text: first + ' has a browser of their own on this computer. Sign in once: it stays signed in, and no other customer’s accounts are in it.' }), box);
  const paint = () => {
    const person = mine();
    if (!person) return void box.replaceChildren(note('No service runs for this customer any more.'));
    box.replaceChildren(...now.sites.map((site) => { const since = person.sites[site.key]; return line(site.label, since ? 'Signed in since ' + new Date(since + 'T12:00').toLocaleDateString('en-IE', { day: 'numeric', month: 'short' }) : 'Not signed in yet',
      button(since ? 'Not any more' : 'I am signed in', 'link', async () => { await ask('signed', { person: one.id, site: site.key, yes: !since }); await load(); paint(); }, { 'aria-label': (since ? 'Not signed in any more: ' : 'I am signed in: ') + site.label }),
      button('Open', 'soft', async () => { if (site.key === 'job-email') await mail.open(one.id, person.email); else await byHand(one.id, { site: site.key }); window_.close(); }, { 'aria-label': 'Open ' + site.label })); }),
    line('Close it', person.open.hand ? 'It is open now. Closing keeps every account signed in.' : 'It is closed.', button('Close', 'soft', async () => { await ask('shut', { person: one.id, use: 'hand' }); await load(); paint(); }, { disabled: !person.open.hand, 'aria-label': 'Close the browser' })),
    line('Sign out everywhere here', 'Deletes this browser from this computer: accounts, saved passwords and all.', button('Delete', 'bad', async () => {
      if (!await sure('Delete the browser of ' + first + '?', 'Every account in it is signed out on this computer, and its forms close. Nothing changes at the sites themselves.', 'Delete', 'bad')) return;
      desk.pause(desk.jobs(one.id)); await ask('forget', { person: one.id }); await load(); paint(); toast('Deleted.');
    }, { disabled: !person.kept, 'aria-label': 'Delete the browser' })));
  };
  paint();
}

// ---------- More ----------
const address = () => (now.url || 'https://gradharbour.com') + '/staff/app';
const phone = () => sheet('On your phone', el('div', { class: 'on-phone' }, qr(address()), el('div', {}, el('p', { text: 'Point the camera of your phone at this picture and log in as you do in Operations. You see the same app: every customer, the rooms, and each form live. You can tap and type in it.' }), el('p', { text: 'Without a picture: open Operations on your phone and press ApplyJet at the top.' }),
  el('p', { class: 'small', text: address().replace(/^https?:\/\//, '') }), el('p', { class: 'small', text: 'Tip: put it on the home screen, and switch on "Your alerts" there.' })))).classList.add('small-sheet');
function more() {
  const go = (work) => async () => { box.close(); await work(); };
  const rows = [['This computer', now.computer?.stops ? 'No CVs yet: ' + now.computer.stops : 'What it has, its log-ins and its version', here.open], ...MORE(app).filter(([title]) => !now.practice || title === 'Gmail accounts'), ['Operations', 'Everything else: services, access, settings', () => app.operations('home')], ['Your alerts', 'Email, phone, Telegram: how you hear that a form waits', () => app.operations('alerts')], ['Computers', 'Add a computer of the team', () => app.operations('computers')],
    ['AI for the forms', 'Answers what a form asks. In use: ' + (now.mind?.label || 'Claude'), () => mindSheet(now.mind, now.practice, changed)], !now.practice && ['Practice', 'Made-up customers and employers. Nothing is sent to anybody.', async () => { await ask('practice', {}); toast('Practice opens in a window of its own.'); }]].filter(Boolean);
  const box = sheet('More', rows.map(([title, text, work]) => line(title, text, button('Open', 'soft', go(work), { 'aria-label': 'Open ' + title }))));
}
const tools = { key: () => [Boolean(side), now.practice], list: () => [side ? round('wide', 'Give the app the whole screen', async () => { await view.close(false); await whole(); }) : null, round('phone', 'On your phone', phone), round('more', 'More', more)] };

// ---------- What the program says ----------
async function listen() {
  for (;;) {
    try {
      const answer = await fetch('/events');
      if (!answer.ok) throw new Error();
      over = ''; load().catch(() => {});
      const words = answer.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let rest = ''; ;) {
        const { value, done } = await words.read();
        if (done) break;
        const lines = (rest + value).split('\n'); rest = lines.pop();
        for (const one of lines) {
          const said = JSON.parse(one);
          if (said.t === 'cdp') heard(said.m);
          else if (said.t === 'mail') { mails = [said, ...mails.filter((mail) => mail.company !== said.company)]; changed(); }
          else if (said.t === 'day') {
            const step = (day) => [day?.state, day?.step, day?.customer, day?.lines?.length].join(), other = step(now.day) !== step(said.day), rested = paused();
            now.day = said.day; hearDay();
            if (rested !== paused()) load().catch(() => {});
            if (other) app?.look();
          }
          else if (said.t === 'computer') { now.computer = said.computer; greet(); changed(); }
          else if (said.t === 'moved') { over = 'ApplyJet is open in another window. Close this one.'; changed(); return; }
          else if (said.t === 'state') load().catch((error) => toast(error.message, 'stop'));
        }
      }
    } catch { /* the program has ended, or starts again */ }
    over = 'The program behind this window has ended. Close it and open ApplyJet again.'; changed();
    await new Promise((resolve) => { setTimeout(resolve, 2000); });
  }
}
await load();
app = await startApp({ here: 'computer', logo: '/logo.png', mark: now.practice ? chip('Practice', 'work') : null, api, file: (path) => (now.practice ? made.file(path) : '/as?path=' + encodeURIComponent(path)), open: (url, customer) => (customer ? byHand(customer, { url }) : ask('open', { url })),
  operations: async (place) => { await ask('operations', { place }); toast('It is open in your browser.'); }, engine, forms, tools, notes, mail,
  // What somebody says to the app (wishes.py). It always has an answer: a fault is a reason too.
  whole: (one) => ask('whole', one), // "computer, open Word" (whole.py): not for all of GradHarbour, only for the computer somebody sits at
  wish: (one) => ask('wish', one).catch((error) => ({ state: 'no', why: error.status ? error.message : 'The program behind this window has ended. Open ApplyJet again.' })), person: (_, one) => (now.people.some((person) => person.id === one.id) ? [button('Browser', 'soft', () => browser(one), { sign: 'browser', 'aria-label': 'The browser of ' + one.name })] : []) }, (it) => { app = it; });
document.querySelector('.halls').before(view.node);
// The names of the pages in the bar lead away from a form, also to the page that stands behind it: then the address stays the same, and nothing else would tell the form.
document.querySelector('.views').addEventListener('click', (event) => { if (event.target.closest('button')) view.close(); });
// For the tests: the forms as they stand, and somebody who answers.
window.applyjet = { app, desk, jobs: () => desk.all(), open: (job) => view.open(job), answer: (job, said) => desk.answer(job, job.asks.map((one) => ({ ask: one, answer: said[one.question] ?? 'Yes' }))) };
listen();
