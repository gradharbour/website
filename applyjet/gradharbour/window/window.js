// What the ApplyJet window shows, and its buttons. The work itself stands in work.js, the program behind it is desk.py.
import { ask, heard, office } from '/work.js';
import { link } from '/link.js';
import { mindDialog } from '/mind.js';

const $ = (id) => document.getElementById(id);
export const make = (tag, more = {}, ...inside) => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(more)) {
    if (value === undefined || value === null || value === false && !name.startsWith('aria-')) continue;
    if (name === 'on') node.addEventListener(tag === 'form' ? 'submit' : 'click', value); else if (name === 'text') node.textContent = value; else node.setAttribute(name, value === true && !name.startsWith('aria-') ? '' : String(value));
  }
  node.append(...inside.flat().filter((one) => one !== null && one !== undefined && one !== false));
  return node;
};
export const button = (text, look, on, more = {}) => make('button', { type: 'button', class: look, on, text, ...more });
const many = (count, one, several = one + 's') => count + ' ' + (count === 1 ? one : several);
const day = (text) => new Date(text + 'T12:00').toLocaleDateString('en-IE', { day: 'numeric', month: 'short' });

let now = { people: [], sites: [], slots: 3 }, chosen = null, opened = null, asking = null, mails = [], over = '', told;
const NAMES = { new: ['Not started', ''], queue: ['Waits', ''], work: ['Working', 'work'], ask: ['Question', 'warn'], you: ['Your turn', 'warn'], ready: ['Submit it', 'warn'], paused: ['Stopped', ''], stop: ['Look here', 'stop'], sent: ['Sent', 'good'] };
const NEEDS = ['ask', 'you', 'ready', 'stop'];

function toast(text) {
  clearTimeout(told);
  $('toast').textContent = text; $('toast').hidden = !text;
  told = setTimeout(() => { $('toast').hidden = true; }, 7000);
}
const press = (work) => async (event) => {
  const it = event?.currentTarget;
  if (it) it.disabled = true;
  try { await work(event); } catch (error) { toast(error.message); } finally { if (it) it.disabled = false; draw(); }
};

// Where a customer's Chrome opens: beside this window, each customer a little further down.
function box(person) {
  const n = Math.max(0, now.people.findIndex((one) => one.id === person)) % 6, left = Math.min(screenX + outerWidth, Math.max(0, (screen.availWidth || 1400) - 700));
  return [Math.round(left + n * 28), Math.round((screen.availTop || 0) + n * 28), Math.round(Math.max(680, (screen.availWidth || 1400) - left - 170)), Math.round(Math.max(520, (screen.availHeight || 900) - 170))];
}
const desk = office({ changed: () => draw(), box, slots: () => now.slots });
const operations = link(desk, { names: (id) => now.people.find((one) => one.id === id)?.name || '', practice: () => Boolean(now.practice), changed: () => draw() });
// For the tests: the forms as they stand, and somebody who answers.
window.applyjet = { jobs: () => desk.all(), answer: (job, said) => desk.answer(job, job.asks.map((one) => ({ ask: one, answer: said[one.question] ?? 'Yes' }))) };

async function load(path = 'state', data) {
  now = await ask(path, data);
  desk.roles(now.people);
  if (!now.newer) desk.itself(now.people); // the new version begins it
  if (chosen && !now.people.some((one) => one.id === chosen)) chosen = null;
  // A new version came in: with no form under way the window starts again by itself.
  if (now.newer && desk.all().every((job) => ['new', 'sent'].includes(job.state))) await ask('renew', {});
  draw();
}

// ---------- The customers ----------
function peopleList() {
  const list = now.people.map((person) => {
    const jobs = desk.jobs(person.id), sent = jobs.filter((job) => job.state === 'sent').length, needs = jobs.filter((job) => NEEDS.includes(job.state)).length, works = jobs.some((job) => ['work', 'queue'].includes(job.state));
    const signed = Object.keys(person.sites).length;
    const words = [jobs.length ? sent + ' of ' + jobs.length + ' sent' : null, signed ? 'signed in to ' + many(signed, 'site') : 'not signed in anywhere yet'].filter(Boolean).join(' · ');
    return make('button', { type: 'button', class: 'person', 'aria-current': person.id === chosen, on: () => { chosen = person.id; opened = null; $('one').scrollTop = 0; draw(); } },
      make('span', { class: 'face', text: person.name.split(/\s+/).map((word) => word[0]).slice(0, 2).join('').toUpperCase(), 'aria-hidden': 'true' }), make('b', { text: person.name }),
      needs ? make('span', { class: 'chip warn', text: many(needs, 'for you', 'for you') }) : works ? make('span', { class: 'chip work', text: 'Working' }) : person.open ? make('span', { class: 'chip', text: 'Open' }) : null,
      make('span', { class: 'small', text: words[0].toUpperCase() + words.slice(1) }));
  });
  $('people').replaceChildren(make('h1', { text: 'Customers' }), ...list, ...(list.length ? [] : [make('div', { class: 'card empty' }, make('h2', { text: 'Nobody here yet' }), make('p', { text: 'Customers with a running service appear here by themselves.' }))]),
    ...(now.practice ? [] : [make('div', { class: 'card' }, make('div', { class: 'row' }, make('div', {}, make('b', { text: 'Practice' }), make('div', { class: 'small', text: 'Made-up customers and employers. Try everything: nothing is sent to anybody.' })),
      button('Open', 'soft', press(async () => { await ask('practice', {}); toast('Practice opens in a window of its own.'); }), { 'aria-label': 'Open practice' })))]));
}

// ---------- One customer ----------
function accounts(person) {
  const rows = now.sites.map((site) => {
    const since = person.sites[site.key];
    return make('div', { class: 'row' }, make('div', {}, make('b', { text: site.label }), make('div', { class: 'small', text: since ? 'Signed in since ' + day(since) : 'Not signed in yet' })),
      button(since ? 'Not any more' : 'I am signed in', 'link', press(() => ask('signed', { person: person.id, site: site.key, yes: !since })), { 'aria-label': (since ? 'Not signed in any more: ' : 'I am signed in: ') + site.label }),
      button('Open', 'soft', press(() => byHand(person, { site: site.key })), { 'aria-label': 'Open ' + site.label }));
  });
  return make('div', { class: 'card' }, make('h2', { text: 'Accounts' }), make('p', { class: 'small', text: 'Open a site, sign in once, and say yes when Chrome offers to save the password. ' + person.name.split(' ')[0] + ' has a browser of their own, so the next time you are still signed in.' }), rows);
}
async function byHand(person, what) {
  if (desk.busy(person.id) && person.open === 'work') throw new Error('A form of ' + person.name + ' is under way in this browser. Finish or stop it first.');
  await ask('hand', { person: person.id, box: box(person.id), ...what });
}

// ---------- CV and prompts ----------
// What the AI writes by for this customer. It is changed in Operations, by a person who is logged in there. Who comes back from it sees what counts now.
const written = new Map();
function writes(person) {
  const kept = written.get(person.id) || { at: 0 };
  written.set(person.id, kept);
  if (!kept.going && Date.now() - kept.at > 300000) {
    kept.going = true;
    ask('writing', { person: person.id }).then((said) => { kept.said = said; kept.error = ''; }, (error) => { kept.error = error.message; }).finally(() => { kept.going = false; kept.at = Date.now(); draw(); });
  }
  return kept;
}
const again = () => { for (const one of written.values()) one.at = 0; draw(); };
const plain = (text) => text.replace(/\{(\w+)\}/g, (all, word) => '[' + word.replaceAll('_', ' ') + ']');
const linesOf = (text) => plain(text).split('\n').map((line) => (line.startsWith('- ') ? make('li', { text: line.slice(2) }) : make('li', { class: 'part' }, make('b', { text: line }))));
function writing(person) {
  const { said, error } = writes(person), first = person.name.split(' ')[0];
  const go = (text, page, name) => button(text, 'soft', press(async () => { await ask('operations', { person: person.id, page }); toast('It is open in your browser.'); }), { 'aria-label': name });
  const row = (name, text, act) => make('div', { class: 'row' }, make('div', {}, make('b', { text: name }), make('div', { class: 'small', text })), act);
  const fold = (part, title, lines) => make('details', { 'data-part': part }, make('summary', { text: title }), make('ul', { class: 'list' }, lines));
  const card = (...inside) => make('div', { class: 'card writing' }, make('h2', { text: 'CV and prompts' }), make('p', { class: 'small', text: 'What the AI writes by. You change it in Operations.' }), inside);
  if (!said) return card(make('div', { class: 'row small', text: error || 'Loading…' }));
  const { template, prompts } = said, own = prompts.filter((one) => one.number), page = now.practice ? 'templates' : 'customer';
  return card(row('CV template: ' + template.name, template.mine ? 'Chosen for ' + first : 'The one for everybody', go('Change', page, 'Change the CV template')),
    row('Inspiration CV', 'The look of a CV you like, and how it is written, as a template.', go('Add', page, 'Add an inspiration CV')),
    row('Prompts', own.length ? 'Changed by the team: ' + own.map((one) => one.label).join(', ') : 'The standard ones', go('Change', 'prompts', 'Change the prompts')),
    template.style ? fold('style', 'How the CV is written', linesOf(template.style.replace(/^(?!- )/gm, '- '))) : null,
    fold('prompts', 'Read the prompts (' + prompts.length + ')', prompts.flatMap((one) => [make('li', { class: 'title' }, make('b', { text: one.label }), make('span', { class: 'chip', text: one.number ? 'Version ' + one.number : 'Standard' })), ...linesOf(one.text)])));
}

function question(job, one, n) {
  const id = 'q' + n, field = (node) => make('label', { class: 'ask' }, make('span', { text: one.question }), node), last = asking?.[one.key];
  const keep = (value) => { asking = { ...asking, [one.key]: value }; };
  const picks = (words, type) => {
    const node = make('fieldset', { class: 'ask' }, make('legend', { text: one.question }), words.map((word) => {
      const tick = make('input', { type, name: id, value: word, checked: (last || '').split('\n').includes(word) });
      tick.addEventListener('change', () => keep([...node.querySelectorAll('input:checked')].map((x) => x.value).join('\n')));
      return make('label', { class: 'pick' }, tick, make('span', { text: word }));
    }));
    return node;
  };
  if (one.kind === 'tick') return picks(['Yes', 'No'], 'radio');
  if (one.kind === 'consent') return picks(['Yes'], 'checkbox');
  if (one.kind === 'choices') return picks(one.options, 'checkbox');
  if (one.kind === 'choice' && one.options.length <= 6) return picks(one.options, 'radio');
  const node = one.kind === 'choice' ? make('select', {}, make('option', { value: '', text: 'Choose' }), one.options.map((word) => make('option', { value: word, text: word, selected: word === last })))
    : one.kind === 'long' ? make('textarea', { rows: 4, maxlength: 4000 }) : make('input', { type: one.kind === 'date' ? 'date' : 'text', inputmode: one.kind === 'number' ? 'decimal' : null, maxlength: 400 });
  if (one.kind !== 'choice') node.value = last || '';
  node.addEventListener('input', () => keep(node.value));
  return make('div', { class: 'ask' }, make('fieldset', {}, field(node)));
}
function inside(job, person) {
  const again = (text = 'Go on') => button(text, 'main', () => desk.start([job])), show = button('Show it', 'soft', press(() => desk.show(job))), halt = button('Stop', 'soft', () => desk.pause([job]));
  const acts = { new: [again('Start')], queue: [halt], work: [show, halt], you: job.reason === 'board' ? [button('Open it by hand', 'main', press(() => byHand(person, { role: job.role })))] : ['by-hand', 'look'].includes(job.reason) ? [again(), show] : [show, halt],
    ready: [button('Show it, I press Submit', 'main', press(() => desk.show(job)))], paused: [again()], stop: [again()], sent: [], ask: [] }[job.state];
  const typed = [...job.typed.values()], who = { AI: 'the AI, from the facts', you: 'you', Operations: 'somebody in Operations', details: 'the saved details' };
  return make('div', { class: 'inner' }, make('p', { class: 'say', text: job.note || 'The form is filled in while you watch. You press Submit.' }), job.help ? make('p', { class: 'small', text: job.help }) : null,
    job.state === 'ask' ? make('form', { on: (event) => {
      event.preventDefault();
      const answers = job.asks.map((one) => ({ ask: one, answer: String(asking?.[one.key] || '').trim() }));
      if (answers.some((one) => !one.answer)) return toast('Every question needs an answer.');
      asking = null; desk.answer(job, answers);
    } }, job.asks.map((one, n) => question(job, one, n)), make('div', { class: 'acts' }, make('button', { class: 'main', text: 'Fill it in' }), show)) : make('div', { class: 'acts' }, acts),
    typed.length ? make('details', { 'data-part': 'typed' }, make('summary', { text: 'What it filled in (' + typed.length + ')' }), make('ul', { class: 'list' }, typed.map((one) => make('li', {}, make('b', { text: one.value.length > 240 ? one.value.slice(0, 240) + '…' : one.value }), make('div', { class: 'small', text: one.label + ' · from ' + who[one.by] + (one.proof ? ': “' + one.proof + '”' : '') }))))) : null,
    job.steps.length ? make('details', { 'data-part': 'steps' }, make('summary', { text: 'Step by step (' + job.steps.length + ')' }), make('ul', { class: 'list' }, job.steps.map((one) => make('li', {}, make('span', { class: 'small', text: one.at.toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + '  ' }), one.text)))) : null);
}
// No form yet: what comes first, with a button to its place in Operations (windowNext in server/window-link.mjs).
function firstSteps(person) {
  const { next } = person, name = person.name.split(' ')[0];
  if (!next) return make('div', { class: 'card empty' }, make('h2', { text: 'No form is ready yet' }), make('p', { text: 'When the CV of a role is written and you approve it in Operations, it stands here with a button to start.' }));
  let first = true;
  const step = (title, done, text, page) => {
    const open = page && button('Open', first ? 'main' : 'soft', press(async () => { await ask('operations', { person: person.id, page }); toast('It is open in your browser.'); }), { 'aria-label': title + ': open it in Operations' });
    if (open) first = false;
    return make('div', { class: 'row', 'data-done': done ? 'yes' : 'no' }, make('span', { class: 'tick', 'aria-hidden': 'true', text: done ? '✓' : '' }), make('div', {}, make('b', { text: title }), make('div', { class: 'small', text })), open || null);
  };
  // Nothing is approved without its CV, and no CV is written before the facts are confirmed.
  const facts = next.facts === 'confirmed', none = next.write ?? 0, waiting = next.decide - none, coming = none + next.cv, written = waiting + next.ready;
  return make('div', { class: 'card steps' }, make('h2', { text: 'What comes first' }), make('p', { class: 'small', text: 'When all four are done, the form of each role is filled in by itself. You read it and press Submit.' }),
    step('Facts for the CV', facts, facts ? 'Confirmed' : next.facts === 'check' ? 'Read them once and press Confirm. The CVs are written after that.' : 'Not there yet. They are made from the customer’s own CV and details.', !facts && 'facts'),
    step('CVs', written && !next.low, next.low ? many(next.low, 'approved CV scores', 'approved CVs score') + ' under 85 on ATS Hound. Nothing is sent with it: ask for a better one.' : !written && !coming ? 'No role is waiting. New ones are found by themselves.' : (written ? many(written, 'CV') + ' written' + (coming ? ', ' + coming + ' to come' : '') : many(coming, 'CV') + ' to come') + (!coming ? '' : facts ? '. They are written by themselves.' : ' when the facts are confirmed'), next.low && 'roles'),
    step('Approve the roles', next.ready, [waiting && many(waiting, 'role waits', 'roles wait') + ' for Approve or Decline', next.ready && many(next.ready, 'role') + ' approved'].filter(Boolean).join('. ') || 'You approve each role when its CV is there.', waiting && 'roles'),
    step('Real forms', next.on, next.on ? 'Switched on for ' + name : 'Switched off. An owner of GradHarbour switches them on for ' + name + '.', !next.on && 'switch'),
    next.board ? make('p', { class: 'small', text: many(next.board, 'role is', 'roles are') + ' on a job site such as LinkedIn. A person applies there by hand, from the Apply queue.' }) : null);
}
function applications(person) {
  const jobs = desk.jobs(person.id);
  if (!jobs.length) return [firstSteps(person)];
  const sent = jobs.filter((job) => job.state === 'sent').length, meter = make('div', { class: 'meter', role: 'img', 'aria-label': sent + ' of ' + jobs.length + ' sent' }, make('i'));
  meter.firstChild.style.setProperty('--done', sent / jobs.length);
  const order = ['ask', 'you', 'ready', 'stop', 'work', 'paused', 'queue', 'new', 'sent'];
  return [make('div', { class: 'card' }, make('h2', { text: 'Applications' }), meter, make('p', { class: 'small', text: sent + ' of ' + jobs.length + ' sent' })),
    ...[...jobs].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state)).map((job) => {
      const open = opened === job.id;
      return make('article', { class: 'job', 'data-job': job.id }, make('button', { type: 'button', class: 'top', 'aria-expanded': open, on: () => { opened = open ? '' : job.id; draw(); } },
        make('b', { text: job.title }), make('span', { class: 'small', text: job.company + (job.note && !open ? ' · ' + job.note : '') }), make('span', { class: 'chip ' + NAMES[job.state][1], text: NAMES[job.state][0] })), open ? inside(job, person) : null);
    })];
}
let sure = null;
function onePerson() {
  const person = now.people.find((one) => one.id === chosen);
  if (!person) return [make('div', { class: 'card empty' }, make('h2', { text: 'Choose a customer' }), make('p', { text: 'Each one has a browser of their own that stays signed in.' }))];
  const jobs = desk.jobs(person.id), going = jobs.filter((job) => ['work', 'queue'].includes(job.state)), can = jobs.filter((job) => ['new', 'paused', 'stop'].includes(job.state) && !job.board);
  // What waits for a person opens by itself, until somebody closes it.
  if (opened === null || !jobs.some((job) => job.id === opened) && opened !== '') opened = (jobs.find((job) => NEEDS.includes(job.state)) || jobs.find((job) => job.state === 'work'))?.id ?? null;
  const main = going.length ? button('Stop', 'soft', () => desk.pause(jobs)) : can.length ? button(can.length > 1 && can.every((job) => job.state === 'new') ? 'Start all' : 'Go on with ' + can.length, 'main', () => desk.start(can)) : null;
  return [make('div', { class: 'head' }, make('div', {}, make('h1', { text: person.name }), make('p', { class: 'small', text: person.email })), main), ...applications(person), writing(person), accounts(person),
    make('div', { class: 'card' }, make('h2', { text: 'Browser' }), make('div', { class: 'row' }, make('div', {}, make('b', { text: person.open === 'work' ? 'Open, at work' : person.open ? 'Open, by hand' : 'Closed' }), make('div', { class: 'small', text: 'Closing keeps every account signed in.' })),
      button('Close it', 'soft', press(() => { desk.pause(jobs); return ask('shut', { person: person.id }); }), { disabled: !person.open })),
    make('div', { class: 'row' }, make('div', {}, make('b', { text: 'Sign out everywhere here' }), make('div', { class: 'small', text: 'Deletes this browser from this computer: accounts, saved passwords and all.' })),
      sure === person.id ? [button('Keep it', 'soft', () => { sure = null; draw(); }), button('Yes, delete', 'link bad', press(async () => { desk.pause(jobs); await ask('forget', { person: person.id }); sure = null; toast('Deleted.'); }))]
        : button('Delete', 'link bad', () => { sure = person.id; draw(); }, { disabled: !person.kept })))];
}

// ---------- The whole window ----------
function bars() {
  const note = (text, look, ...acts) => make('div', { class: 'note ' + look }, make('p', { text }), acts);
  $('notes').replaceChildren(...[
    over && note(over, ''),
    !now.chrome && now.chrome !== undefined && note('Chrome is not installed on this computer. Install it from google.com/chrome.', ''),
    now.trouble && note(now.trouble, ''),
    operations.state().on === false && note('Operations does not see these forms just now: ' + operations.state().why, ''),
    // Whoever sits here always sees that somebody looks, whichever customer is open.
    ...desk.all().flatMap((job) => [...job.watch].map(([by, end]) => note(by + ' looks at the form of ' + job.company + ' live', 'mail seen', button('End it', 'soft', () => end(), { 'aria-label': 'End the live look of ' + by })))),
    now.newer && note('A new version of ApplyJet is here. It starts by itself when no form is under way.', 'mail', button('Start it now', 'main', press(() => ask('renew', {})))),
    ...mails.map((mail) => note('Practice email from ' + mail.company + ': your code is ' + mail.code, 'mail', button('Done', 'soft', () => { mails = mails.filter((one) => one !== mail); draw(); }))),
  ].filter(Boolean));
}
// While a button is held down nothing is drawn: the button would be replaced by a new one between press and release, and the press would be lost.
let planned = false, held = false, missed = false;
addEventListener('pointerdown', () => { held = true; }, true);
for (const end of ['pointerup', 'pointercancel', 'blur']) addEventListener(end, () => setTimeout(() => { held = false; if (missed) draw(); }, 60), true); // the click comes right after
function draw() {
  if (planned) return;
  planned = true;
  requestAnimationFrame(() => {
    planned = false;
    missed = held;
    if (held) return;
    document.body.classList.toggle('in', Boolean(chosen));
    $('mode').hidden = !now.practice;
    $('mind-name').textContent = now.mind ? ': ' + now.mind.label : '';
    $('stop-all').hidden = !desk.all().some((job) => ['work', 'queue'].includes(job.state));
    bars();
    // Somebody is writing an answer or has a list open: what is on the screen stays as it is around them.
    const at = document.activeElement, typing = at && $('one').contains(at) && at.matches('input, textarea, select'), kept = [...$('one').querySelectorAll('details[open]')].map((one) => one.dataset.part), high = $('one').scrollTop;
    const places = [...document.querySelectorAll('.list')].map((one) => one.scrollTop);
    peopleList();
    if (typing && desk.all().some((job) => job.id === opened && job.state === 'ask')) return;
    const mark = at && $('one').contains(at) ? at.getAttribute('aria-label') || at.textContent : null;
    $('one').replaceChildren(...onePerson());
    kept.forEach((part) => { const one = $('one').querySelector('details[data-part="' + part + '"]'); if (one) one.open = true; });
    [...document.querySelectorAll('.list')].forEach((one, n) => { one.scrollTop = places[n] || 0; });
    $('one').scrollTop = high;
    if (mark) [...$('one').querySelectorAll('button, summary')].find((one) => (one.getAttribute('aria-label') || one.textContent) === mark)?.focus({ preventScroll: true });
  });
}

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
          else if (said.t === 'mail') { mails = [said, ...mails.filter((mail) => mail.company !== said.company)]; draw(); }
          else if (said.t === 'moved') { over = 'ApplyJet is open in another window. Close this one.'; draw(); return; }
          else load().catch((error) => toast(error.message));
        }
      }
    } catch { /* the program has ended, or starts again */ }
    over = 'The program behind this window has ended. Close it and open ApplyJet again.'; draw();
    await new Promise((resolve) => { setTimeout(resolve, 2000); });
  }
}
$('back').addEventListener('click', () => { chosen = null; draw(); });
$('stop-all').addEventListener('click', () => desk.pause(desk.all()));
$('mind-open').addEventListener('click', () => mindDialog($('mind'), now.mind, now.practice));
// Back from Operations, where somebody did one of the first steps: what is left now?
addEventListener('focus', () => { if (document.querySelector('.steps')) load('refresh', {}).catch(() => {}); });
$('refresh').addEventListener('click', press(() => { again(); return load('refresh', {}); }));
window.addEventListener('focus', again);
listen();
