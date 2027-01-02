// The ApplyJet app on the website, at /staff/app: for a phone, a tablet or any browser. It asks the server as the person who is logged in here. The forms stand on the computers of the
// team; this page sees them live and lends them a hand (staff-live-look.js, server/window-link.mjs).
import { round, sheet, el, button, toast } from '/staff-app-kit.js';
import { MORE, startApp } from '/staff-app.js';
import { release } from '/newer.js';
import { installWindow } from '/staff-app-install.js'; // from the start: the browser says only then that it can install these pages

async function api(method, path, body) {
  let answer;
  try { answer = await fetch('/api/staff/' + path, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' }); } catch { throw new Error('No connection. Is this device online?'); }
  release(answer.headers.get('x-site-build')); // a newer one than this page is from: it loads itself again when nobody uses it
  const said = await answer.json().catch(() => ({}));
  if (!answer.ok) throw Object.assign(new Error(said.error || 'That did not work. Try again.'), { status: answer.status, code: said.code });
  return said;
}
// A browser opens a new tab only after a press. After a word (staff-app-voice.js) a button for it appears instead.
const outside = (url) => { if (navigator.userActivation?.isActive === false) dispatchEvent(new CustomEvent('gh:outside', { detail: url })); else window.open(url, '_blank', 'noopener'); };
const operations = (place) => outside('/staff' + (place && '#' + place));

let list = [], tell = () => {};
const readForms = () => api('GET', 'window').then(({ forms }) => { list = forms.map(({ form, ...rest }) => ({ ...rest, customer: rest.customerId, match: rest.matchId })); tell(); }, () => {}); // without its number on that computer (form)
let readCv = null; // staff-app.js lends the reader of the app
const forms = { reader: (read) => { readCv = read; }, list: () => list.filter((form) => form.on), read: readForms, changed: (hear) => { tell = hear; }, // read: the app hears that a form changed (staff-app.js, news)
  show: async (form, item) => {
    const known = list.find((one) => [form?.form, form?.id].includes(one.id)), match = form?.match || item?.id;
    if (known && known.on !== false) return (await import('/staff-live-look.js')).liveLook(known, readForms, known.cv && readCv ? () => readCv({ id: known.match, customer: known.customer, company: known.company, role: known.role, cv: known.cv, score: '–', kind: 'decide' }) : null);
    // No computer has its page any more: it goes back into the line, and the next one that is free fills it in again (roomsAgain).
    if (!match) throw new Error('This form is not open any more.');
    await api('PUT', 'app/rooms', { again: match });
    toast('Its page was closed. A computer opens it again and fills it in.'); tell();
  } };

// What somebody says to the app ("make the summary shorter"): a computer of the team answers (server/app-wishes.mjs). It always ends with an answer: a fault is a reason too.
// The server keeps each question open for a moment, so it is heard as soon as it is there.
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
async function wish(one) {
  if (one.what === 'ready') return { state: 'done' }; // on a computer it starts the AI while the person still speaks. From here nobody knows yet which computer it will be
  try {
    const { id, ...no } = await api('POST', 'app/wish', one);
    for (const end = Date.now() + 75000; id;) {
      const said = await api('GET', 'app/wish/' + id).catch((error) => { if (error.status && error.status < 500 || Date.now() > end) throw error; });
      if (said && said.state !== 'waits') return said;
      await pause(said ? 100 : 700); // no answer at all: the connection was gone for a moment
    }
    return no;
  } catch (error) { return { state: 'no', why: error.message }; }
}

// The computers of the team, from here: every one that this person may change.
const works = (app, value) => Promise.all(app.data.computers.filter((one) => one.on).map((one) => api('PATCH', 'computers/' + encodeURIComponent(one.name), { works: value })));
const engine = { pause: (app) => works(app, 'paused'), start: (app) => works(app, 'auto') };
const tools = { list: (app) => round('more', 'More', () => { const box = sheet('More', [['Install', 'On this device, or on a computer that writes CVs', app.install], ...MORE(app), ['Operations', 'Everything else: services, access, settings', 'home'], ['Your alerts', 'How this device tells you that a form waits', 'alerts'], ['Computers', 'What each one of the team does, and may do', 'computers']]
  .map(([title, text, page]) => el('div', { class: 'line' }, el('div', { class: 'grow' }, el('b', { text: title }), el('span', { class: 'small', text })), button('Open', 'soft', async () => { box.close(); if (typeof page === 'function') await page(); else app.operations(page); }, { 'aria-label': 'Open ' + title })))); }) };

// A link such as /staff/app#form/<id> keeps its place through the log-in (login.js).
try {
  const place = sessionStorage.getItem('gh-place-app');
  sessionStorage.removeItem('gh-place-app');
  if (place && !location.hash) history.replaceState(null, '', location.pathname + place);
} catch { /* this browser keeps nothing: the first page opens */ }

readForms();
startApp({ here: 'web', logo: '/apple-touch-icon.png', api, file: (path) => '/api/staff/' + path, open: outside, operations, engine, forms, tools, wish, install: installWindow, signIn: () => { location.href = '/login?area=app' + location.hash; } });
