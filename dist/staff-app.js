// The ApplyJet app (docs/APPLYJET-APP.md): every customer with the five services on one screen, what waits for a person, and the forms live. The same files run in two places:
// on the website at /staff/app, for a phone, a tablet or any browser (staff-app-web.js), and in the window on a computer of the team (applyjet/gradharbour/window). What differs
// stands in the host: { here, logo, api(method, path, body), file(path), open(url, customer), operations(place), engine, forms, tools, mark?, notes?, person?, install?, signIn? }.
import { button, calm, copy, el, firstName, icon, moves, place, round, sheet, stands, timeWords, toast } from '/staff-app-kit.js';
import { board, canWork, doing, factsWait, SERVICES } from '/staff-app-board.js';
import { live } from '/staff-app-live.js';
import { person, TABS } from '/staff-app-person.js';
import { rooms } from '/staff-app-rooms.js';
import { turn } from '/staff-app-turn.js';

// The app asks for news every few seconds, a question that costs next to nothing (server/app-board.mjs, appPulse), and reads its numbers again when something moved. So a press on one
// device is on every other one within seconds. While nothing moves they are read every five minutes, and what was before today every half hour.
const NEWS = 5000, CALM = 15000, UNUSED = 120000, WHOLE = 300000, PAST = 1800000;
// The places in Operations that the app leads to, for its address after the "#".
const part = encodeURIComponent, PLACES = { home: () => '', customers: () => 'customers', computers: () => 'computers', alerts: () => 'your-alerts', customer: (id) => 'customers?customer=' + part(id), cv: (id, role) => `customers?customer=${part(id)}&tab=resume&job=${part(role)}`,
  details: (id) => `customers?customer=${part(id)}&tab=details`, services: (id) => `customers?customer=${part(id)}&tab=services`, account: (id) => `customers?customer=${part(id)}&tab=account`, template: (id) => `customers?customer=${part(id)}&tab=resume`, live: (form) => 'apply-queue?live=' + part(form), templates: () => 'control?view=rules&page=templates', prompts: () => 'control?view=rules', outreach: (view) => (view ? 'hiring-contacts?view=' + view : 'control?view=outreach') };
const ADDRESS = /^#(?:c\/([^/]+)(?:\/(\w+))?|(turn|live|rooms|customers))$/, FORM = /^#form\/([\w-]+)$/; // nothing: the rooms, where the work is seen. #form/<id>: one form, from an alert

// The first rows of "More", on a computer and on the website.
export const MORE = (app) => [['What runs by itself', 'Every automation, and when it ran last', app.auto], ['Gmail accounts', 'Which are read by themselves, and who is signed in', app.gmail]];
// born: hears of the app before its first numbers are there.
export function startApp(host, born = () => {}) {
  // An answer changes the page: never under a finger.
  const api = async (...asked) => { try { return await host.api(...asked); } finally { await calm(); } };
  const app = { here: host.here, data: null, api, file: host.file, open: host.open, operations: (page, ...about) => host.operations(PLACES[page](...about)), forms: host.forms, copy, extra: (one) => host.person?.(app, one) || [], wish: host.wish,
    customer: (id) => app.data?.customers.find((one) => one.id === id),
    go(id, tab = 'jobs') { location.hash = id ? `#c/${encodeURIComponent(id)}/${tab}` : '#customers'; },
    back: () => { location.hash = from; },
    // A form that is open on a computer. What it asks is answered here when it stands somewhere else, all the rest is done in the form itself.
    // Two windows that are opened now and then, so they are loaded then.
    mail: host.mail, whole: host.whole, gmail: async () => (await import('/staff-app-gmail.js')).gmailWindow(app, host.mail), auto: async () => (await import('/staff-app-auto.js')).autoWindow(app, app),
    install: host.install && (() => { host.install(app); }), // on the website alone: on a computer the app is installed
    form: (form) => (form.state === 'ask' && app.here !== 'computer' ? parts.turn.answer({ id: form.match, customer: form.customer, company: form.company, role: form.role, kind: 'ask', form }) : app.forms.show(form)),
    presses: 0, wake: () => host.engine.wake?.(), badge: () => drawDock(),
    look: () => read(), changed: () => { app.presses += 1; return read(); }, // changed: somebody pressed something, and what a tab has read is old
    // What still stands in the way is said in full, with the way to it. told: the caller says it (the tab "HR emails").
    // shown(): the same for a part that has numbers of its own (the rooms).
    async turnOn(one, on, told = false, shown = () => {}) {
      const path = `candidates/${encodeURIComponent(one.id)}/autopilot`, { autopilot } = await api('GET', path);
      if (on && !told && autopilot.state !== 'running' && autopilot.missing.length) {
        const [first] = autopilot.missing, box = sheet(firstName(one.name) + ' cannot start yet', autopilot.missing.map((text) => el('p', { text })), el('div', { class: 'acts' },
          button('Put it right in Operations', 'main', () => { box.close(); app.operations(/ profile/.test(first) ? 'details' : /service|Support/.test(first) ? 'services' : 'customer', one.id); }, { sign: 'open' })));
        return box.classList.add('small-sheet');
      }
      await api('PUT', path, { version: autopilot.version, action: on ? 'start' : 'pause' });
      // The switch shows its new place in the moment in which that is said. The one that was pressed is closed until everything is read again, and a press on it would be lost without a word.
      const now = app.customer(one.id)?.jobs;
      if (now) { Object.assign(now, { on, paused: on ? null : now.paused }); draw(); }
      shown();
      toast(!on ? 'Off. Nothing more is done for ' + firstName(one.name) + '.' : factsWait((app.customer(one.id) || one).cv || {}) ? 'On. It begins as soon as the facts of their CV are confirmed.' : 'On. The computer works for ' + firstName(one.name) + ' now.');
      await read();
    },
    async cap(one, dailyCap) {
      const path = `candidates/${encodeURIComponent(one.id)}/autopilot`, { autopilot } = await api('GET', path);
      await api('PUT', path, { version: autopilot.version, action: 'cap', dailyCap }); toast('Saved: up to ' + dailyCap + ' CVs a day.'); await read();
    },
    async run(list) {
      if (!list.length) throw new Error('Nobody can be worked for now. Switch a customer on, or confirm the facts that wait.');
      await api('POST', 'engine/orders', { customers: list.map((one) => one.id), kind: 'run' }); app.wake();
      await read(); toast(app.soon('It starts now.')); // read first: a computer that was paused goes on since this press
    },
    // What a press says that orders work from a computer: now, or what it waits for.
    soon(now) {
      const all = new Set(app.data.computers.map(stands));
      return all.has('on') ? now : all.has('rests') ? 'Ordered. It goes on when the AI is free again.' : all.has('needs') ? 'Ordered. It waits until the computer can write.' : all.has('paused') ? 'Ordered. It starts when the computer goes on.' : 'Ordered. It starts as soon as a computer is on.';
    },
    give(one, key) {
      const box = sheet(SERVICES[key][3] + ' for ' + firstName(one.name), el('p', { text: 'This service is not booked for ' + one.name + '. Give it in Operations, and it appears here at once.' }), el('div', { class: 'acts' }, button('Give it in Operations', 'main', () => { box.close(); app.operations('services', one.id); })));
      box.classList.add('small-sheet');
    } };
  born(app);
  const parts = { customers: board(app), rooms: rooms(app), turn: turn(app), live: live(app) }, one = person(app);
  let from = '#customers'; // where the page of a customer was opened from
  app.turn = parts.turn;
  // Voice control (docs/VOICE.md): a microphone in the bar, wherever this browser can turn speech into words. Its file is read when the app stands, or with the first press.
  let speech = null;
  const listener = () => (speech ??= import('/staff-app-voice.js').then(({ voice }) => voice(app, ear), (error) => { speech = null; throw error; }));
  const ear = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition ? round('mic', 'Voice control', async () => (await listener()).press(), { class: 'btn round soft ear', title: 'Voice control (V)', 'aria-pressed': 'false' }) : null;

  // ---------- The frame ----------
  const word = el('div', { class: 'doing', role: 'status' }), tools = el('div', { class: 'acts' }), dock = el('nav', { class: 'dock', 'aria-label': 'Parts' }), trouble = el('div', { class: 'trouble', role: 'alert', hidden: true }), notes = el('div', { class: 'notes', role: 'status' });
  const side = el('aside', { class: 'side' }, parts.turn.node, parts.live.node);
  const views = el('nav', { class: 'views', 'aria-label': 'Pages' }), halls = el('main', { class: 'halls' }, parts.customers.node, one.node, parts.rooms.node, side);
  document.body.append(el('header', { class: 'top' }, el('img', { src: host.logo, alt: '' }), el('strong', { text: 'ApplyJet' }), host.mark || null, views, word, el('span', { class: 'grow' }), tools), trouble, notes, halls, dock);
  const where = () => { const [, id, tab, part] = ADDRESS.exec(location.hash) || []; return { id: id ? decodeURIComponent(id) : '', tab: TABS.includes(tab) ? tab : 'jobs', part: part || (id ? 'customers' : 'rooms') }; };

  // What the computers do, in one line, and the one large button for it.
  function stateOf(data) {
    const own = host.engine.now?.(data);
    if (own) return own;
    const works = data.customers.filter(({ jobs }) => jobs.now), on = data.computers.filter((tool) => tool.on), next = on.map((tool) => tool.works === 'auto' && tool.next).filter(Boolean).sort()[0];
    // Pause counts from the press on. What the computer has in hand stands here as work a little longer, until it says itself that it stopped.
    if (on.length && on.every((tool) => tool.works === 'paused')) return { state: 'paused', text: works.length ? 'Pauses now' : 'Paused' };
    if (works.length) return { state: 'works', text: firstName(works[0].name) + ': ' + doing(works[0].jobs.now) + (works.length > 1 ? ', and ' + (works.length - 1) + ' more' : '') };
    if (!on.length) return { state: 'off', text: data.computers.length ? 'No computer is on' : 'No computer yet' };
    // On is not enough: where nobody is logged in to an AI no CV is written, and that must not look like "Ready".
    if (!on.some((one) => stands(one) === 'on')) {
      const needs = on.filter((one) => stands(one) === 'needs'), until = on.map((one) => one.stops?.until).filter(Boolean).sort()[0];
      return needs.length ? { state: 'needs', text: needs.length === 1 ? needs[0].label + ' needs you' : needs.length + ' computers need you' } : { state: 'rests', text: 'Rests' + (until ? ' until ' + timeWords(until) : ': the AI is at its limit') };
    }
    return { state: 'waits', text: 'Ready' + (next ? ', next look ' + timeWords(next) : '') };
  }
  function drawTop() {
    // A computer that stands still is started here, on that computer. From another device a run is ordered, and the first computer that is on takes it.
    const now = stateOf(app.data), tone = { works: 'work', waits: 'good', paused: 'warn', needs: 'warn', rests: 'warn', off: '' }[now.state], still = now.state === 'paused' || (now.state === 'off' && host.here === 'computer'), go = still ? 'Start' : 'Run now';
    place(word, now, () => [el('i', { class: 'pulse ' + tone }), el('span', { text: now.text })]);
    place(tools, [now.state, host.tools?.key?.()], () => [ear, host.tools?.list(app) || [], now.state === 'works' ? button('Pause', 'soft', async () => { await host.engine.pause(app); await read(); }, { sign: 'pause', 'aria-label': 'Pause' })
      : button(go, 'main', async () => { if (still) await host.engine.start(app); await app.run(app.data.customers.filter((one) => canWork(one) && !one.jobs.now)); }, { sign: 'play', 'aria-label': go })]);
  }
  // From the website: what has to be done on a computer that is on and can not write, while no other one can. The window on a computer says it for its own (computer.js).
  const stuck = () => { const all = host.here === 'web' && app.data?.computers || []; return all.some((one) => stands(one) === 'on') ? [] : all.filter((one) => stands(one) === 'needs').slice(0, 2).map((one) => [one.label + ' writes no CVs now. ' + one.stops.text.replace(/\.?$/, '.'), 'warn']); };
  function drawNotes() {
    const said = [...host.notes?.() || [], ...stuck()];
    place(notes, said.map(([text, tone, ...acts]) => [text, tone, acts.map((act) => act.textContent)]), () => said.map(([text, tone, ...acts]) => el('div', { class: 'said ' + tone }, el('p', { text }), acts)));
  }
  function drawDock() {
    const { part } = where(), counts = { turn: parts.turn.count(), live: parts.live.count() };
    place(views, part === 'rooms', () => [['rooms', 'Rooms'], ['customers', 'Customers']].map(([key, text]) => el('button', { type: 'button', 'aria-current': (key === 'rooms') === (part === 'rooms') ? 'page' : null, on: () => { location.hash = '#' + key; } }, text)));
    place(dock, [part, counts], () => [['rooms', 'rooms', 'Rooms'], ['customers', 'people', 'Customers'], ['turn', 'hand', 'Your turn'], ['live', 'live', 'Live']].map(([key, sign, text]) => el('button', { type: 'button', 'aria-current': key === part ? 'true' : null, on: () => { location.hash = '#' + key; } },
      icon(sign), text, counts[key] ? el('i', { class: 'count ' + (key === 'turn' ? 'warn' : ''), text: String(counts[key]) }) : null)));
    document.title = (counts.turn ? '(' + counts.turn + ') ' : '') + 'ApplyJet';
  }
  function draw() {
    drawNotes();
    if (!app.data) return;
    const { id, tab, part } = where(), known = app.customer(id);
    moves(); app.shown = known ? id : ''; halls.dataset.show = part;
    if (!known) from = '#' + part;
    for (const [key, { node }] of Object.entries(parts)) node.classList.toggle('here', key === part && !(key === 'customers' && known));
    one.node.classList.toggle('here', part === 'customers' && Boolean(known)); parts.customers.node.hidden = Boolean(known);
    drawTop(); parts.customers.draw(); parts.turn.draw(); parts.live.draw(); parts.rooms.draw(); one.draw(id, tab); drawDock();
  }

  // ---------- News ----------
  let going = null, again = false, timer = 0, wholeAt = 0, pastAt = 0, used = Date.now(), asking = false, forms = '';
  const wrong = (error) => { trouble.hidden = false; trouble.textContent = error.message; if (error.status === 401) host.signIn?.(); };
  // Only today was read: the days before it, and what is counted from them, stay as they are known. False: a new day has begun.
  function onto(data, known) {
    if (data.day !== known.day) return false;
    const before = new Map(known.customers.map((one) => [one.id, one])), by = {};
    for (const { id, jobs, cv } of data.customers) {
      const old = before.get(id);
      jobs.week = (old?.jobs.week || 0) + jobs.sent - (old?.jobs.sent || 0); cv.week = (old?.cv.week || 0) + cv.today - (old?.cv.today || 0); cv.score = old?.cv.score ?? null;
      if (jobs.sent) by[id] = jobs.sent;
    }
    data.days = [...known.days.slice(0, -1), { day: data.day, sent: Object.values(by).reduce((sum, count) => sum + count, 0), by }];
    return true;
  }
  async function numbers() {
    const at = Date.now(), known = app.data, today = known && at - pastAt < PAST ? await api('GET', 'app?part=now') : null;
    if (today && onto(today, known)) app.data = today; else { app.data = await api('GET', 'app'); pastAt = at; }
    wholeAt = at;
  }
  async function read() {
    if (going) { again = true; return going; }
    going = (async () => { do { again = false; try { await numbers(); trouble.hidden = true; } catch (error) { wrong(error); } } while (again); })();
    try { await going; } finally { going = null; }
    draw(); plan();
  }
  // The small question. What a computer does just now goes straight onto the screen; when something else moved, everything is read again.
  async function news() {
    if (asking || going) return;
    asking = true;
    try {
      const said = await api('GET', 'app/pulse?since=' + app.data.news), runs = new Map(said.runs.map(({ id, ...run }) => [id, run]));
      trouble.hidden = true;
      for (const one of app.data.customers) one.jobs.now = runs.get(one.id) || null;
      app.data.computers = said.computers;
      if (forms !== said.forms) { forms = said.forms; host.forms.read?.(); }
      if (said.moved || Date.now() - wholeAt > WHOLE) { await read(); parts.rooms.open(); } else { draw(); parts.rooms.runs(runs); }
    } catch (error) { wrong(error); }
    asking = false; plan();
  }
  function plan() {
    clearTimeout(timer);
    if (!document.hidden) timer = setTimeout(() => (app.data ? news() : read()), app.data && Date.now() - used > UNUSED && !app.data.customers.some(({ jobs }) => jobs.now || jobs.asked) ? CALM : NEWS);
  }
  for (const name of ['pointerdown', 'keydown', 'wheel', 'focus']) addEventListener(name, () => { const rest = Date.now() - used > UNUSED; used = Date.now(); if (rest) plan(); }, { passive: true, capture: true });
  for (const name of ['online', 'pageshow']) addEventListener(name, () => app.data && news());
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(timer); else if (app.data) news(); else read(); });
  // From an alert: this one form, at once. Its address is used up, so going back or loading again does not open it a second time.
  async function arrive() {
    const id = FORM.exec(location.hash)?.[1];
    if (!id) return;
    history.replaceState(null, '', '#turn'); draw();
    try {
      await host.forms.read?.();
      const form = host.forms.list().find((one) => one.id === id);
      if (!form || form.state === 'sent') throw new Error('This form does not wait any more. It was sent or closed.');
      await app.form(form);
    } catch (error) { toast(error.message, 'stop'); }
  }
  addEventListener('hashchange', () => { if (FORM.test(location.hash)) return arrive(); draw(); if (where().part === 'rooms') parts.rooms.open(); });
  host.forms.reader?.((one) => parts.turn.read(one));
  host.forms.changed(async () => { await calm(); draw(); });
  host.engine.changed?.(async () => { await calm(); if (app.data) drawTop(); });
  if (ear) setTimeout(() => listener().catch(() => {}), 1500); // from now on the key V works
  return read().then(arrive).then(() => app);
}
